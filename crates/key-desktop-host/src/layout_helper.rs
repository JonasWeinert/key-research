// Layout analysis for indexing and reading mode, in a helper process: PDFium and the layout model
// run outside the host (org.key.pdf's `--key-layout-helper` and `--key-layout-regions`,
// plugins/org.key.pdf/crates/key-pdf/src/layout.rs) so a crash or a runaway document cannot take
// the library down. The host starts it from its own executable and supervises it with the kernel
// scheduler's `helper::supervise`: a stall or the time limit ends it, its stderr's end is kept,
// and background analysis is frozen (SIGSTOP) while the person reads and resumed after.
// The helper writes the document's blocks (reading order, kind, geometry, sentences) and its
// Markdown as JSON; the indexer turns them into passages.
//
// A helper analyses one document and exits, so the layout model is loaded only while a document
// is analysed with it and its memory goes back at once (bulk indexing reads without the model
// first; key-index's refinement lane brings the model in only while the Mac lends idle capacity).
// A helper with the layout model holds about 1 GB, so few of those run at once: one for what the person
// is looking at (the opened document, reading mode's pages near the reader) and one for
// background work (bulk indexing, reading mode's far pages); a third waits for its slot. A
// document the person moved on from (`set_class`) becomes background work while it runs:
// lowered, frozen while they read, and the only background helper that runs (bulk analysis
// started earlier is frozen until it is done), so nothing it did is lost. Background helpers
// start with their QoS clamped to utility (`taskpolicy`): a child process does not inherit the
// QoS of the thread that starts it, and the layout model's threads would run at the default.
//
// The layout model as background work (key-index's refinement lane, or a document the person
// moved on from while the model read it) runs only while key-index's meter allows it: the Mac
// lends idle capacity and no indexing is paused (`meter::background_model_allowed`). The moment
// that ends (the person is back at the Mac), its helper is ended so its memory goes back at
// once: a refinement is tried again later, a demoted document is read again at once without
// the model (seconds) and refined later. A second background helper is ended the same way
// rather than frozen with the model in memory. While lending, a refinement helper keeps its
// utility clamp and gets half the performance cores at most.
use key_reflow::Layout;
use key_reflow::reflow_regions::FoundRegions;
use key_scheduler::helper::{HelperError, Watch, supervise};
use key_store::priority::Class;
use std::{
    env,
    path::{Path, PathBuf},
    process::Command,
    sync::{Condvar, Mutex},
    time::Duration,
};

const FLAG: &str = "--key-layout-helper";
const REGIONS_FLAG: &str = "--key-layout-regions";
/// A document that takes longer than this (frozen time not counted) falls back to plain PDF text.
const TIMEOUT: Duration = Duration::from_secs(600);
/// No page done for this long ends the helper.
const STALL: Duration = Duration::from_secs(300);

/// The layout model's file in the shared models folder (key-models): PP-DocLayoutV4 int8.
pub const MODEL_FILE: &str = "model_int8.onnx";
/// The files an older Key downloaded (PP-DocLayoutV3, fp32 then fp16): used until the V4 file
/// is in, so a machine that had the model keeps layout analysis meanwhile. The converter reads
/// both (opendataloader-pdf-rs's `onnx_layout` tells them apart by their outputs).
const RETIRED_MODEL_FILES: [&str; 2] = ["model_fp32.onnx", "model_fp16.onnx"];

/// The layout model: `KEY_LAYOUT_MODEL` (a developer's own copy), else the downloaded one
/// in the shared models folder, else a copy a developer put next to the extraction crate
/// (org.key.pdf's opendataloader-pdf-rs/models, gitignored), else an older Key's V3 download.
/// None until one is there: analysis then runs without it.
pub fn model_path() -> Option<PathBuf> {
    let developer = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../plugins/org.key.pdf/crates/opendataloader-pdf-rs/models").join(MODEL_FILE);
    let models = key_models::Models::from_env();
    env::var_os("KEY_LAYOUT_MODEL")
        .map(PathBuf::from)
        .into_iter()
        .chain(models.file(key_models::LAYOUT, MODEL_FILE))
        .chain([developer])
        .chain(models.retired_layout_file(&RETIRED_MODEL_FILES))
        .find(|path| path.is_file())
}

/// The helper writes "phase done total" here per page; the host polls it for progress.
const PROGRESS_ENV: &str = "KEY_LAYOUT_PROGRESS";
/// The priority class the helper runs at (key-store's priority.rs).
const CLASS_ENV: &str = "KEY_LAYOUT_CLASS";
/// A file the host writes a new class to while the helper runs (a document the person moved on
/// from becomes background work); the helper looks at it per page.
const CLASS_FILE_ENV: &str = "KEY_LAYOUT_CLASS_FILE";

/// `taskpolicy` (macOS), to start background helpers with their QoS clamped to utility.
fn taskpolicy() -> Option<&'static Path> {
    let path = Path::new("/usr/sbin/taskpolicy");
    (cfg!(target_os = "macos") && path.is_file()).then_some(path)
}

/// Work for the person (opened, selected, on screen) as against background work.
fn foreground(class: Class) -> bool {
    class < Class::Background
}

/// Background work while the ledger lends idle capacity (the person is away, the Mac on power,
/// cool, with memory to spare): the layout model's refinement may then use the performance
/// cores, as the person's own document does.
fn borrowing(class: Class) -> bool {
    !foreground(class) && key_search::meter::lending()
}

/// The Mac's performance cores (all cores where it does not say).
fn performance_cores() -> usize {
    static CORES: std::sync::OnceLock<usize> = std::sync::OnceLock::new();
    *CORES.get_or_init(|| {
        let all = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(2);
        if !cfg!(target_os = "macos") {
            return all;
        }
        Command::new("/usr/sbin/sysctl")
            .args(["-n", "hw.perflevel0.physicalcpu"])
            .output()
            .ok()
            .and_then(|out| String::from_utf8(out.stdout).ok())
            .and_then(|text| text.trim().parse::<usize>().ok())
            .filter(|n| *n > 0)
            .map_or(all, |n| n.min(all))
    })
}

/// The layout model's threads while background work borrows idle capacity: half the
/// performance cores, at most 4.
fn borrowed_threads() -> usize {
    (performance_cores() / 2).clamp(1, 4)
}

/// The layout model's page budget for background work (key-index's refinement lane): it reads
/// the first page, the bibliography and pages with tables or figures, every page of a document
/// this short; the rules assemble the rest. The document the person opened gets every page.
const BACKGROUND_MODEL_PAGES: usize = 12;

/// The helper's command at `class`: the performance cores for the document the user opened;
/// background work clamped to utility QoS, with half the performance cores while the Mac lends
/// idle capacity and fewer still otherwise (one on small machines).
fn command(flag: &str, class: Class, class_file: &Path) -> Result<Command, String> {
    let exe = env::current_exe().map_err(|e| e.to_string())?;
    let mut command = match taskpolicy().filter(|_| !foreground(class)) {
        Some(taskpolicy) => {
            // `taskpolicy` execs the helper: the supervisor's pid is the helper's.
            let mut command = Command::new(taskpolicy);
            command.args(["-c", "utility"]).arg(exe);
            command
        }
        None => Command::new(exe),
    };
    command.arg(flag);
    let threads = if foreground(class) {
        // The efficiency cores slow the layout model down (8 threads beat 12 on an M2 Max).
        performance_cores().clamp(1, 8)
    } else if borrowing(class) {
        borrowed_threads()
    } else {
        key_store::priority::background_threads()
    };
    command.env("KEY_LAYOUT_THREADS", threads.to_string());
    command.env(CLASS_ENV, class.name());
    command.env(CLASS_FILE_ENV, class_file);
    Ok(command)
}

// ── How many run at once ────────────────────────────────────

struct Running {
    id: u64,
    path: PathBuf,
    class: Class,
    /// Started for the person, then they moved on.
    demoted: bool,
    class_file: PathBuf,
}

#[derive(Default)]
struct Table {
    running: Vec<Running>,
    next: u64,
}

impl Table {
    /// Whether a helper of `class` may start: one for the person's work and one for
    /// background work run at once (a document demoted while it runs counts as background).
    fn fits(&self, class: Class) -> bool {
        !self.running.iter().any(|r| foreground(r.class) == foreground(class))
    }

    fn add(&mut self, path: &Path, class: Class, class_file: &Path) -> u64 {
        self.next += 1;
        self.running.push(Running { id: self.next, path: path.to_path_buf(), class, demoted: false, class_file: class_file.to_path_buf() });
        self.next
    }

    /// Records `path`'s new class; answers the class files to tell.
    fn set_class(&mut self, path: &Path, class: Class) -> Vec<PathBuf> {
        let mut files = Vec::new();
        for running in self.running.iter_mut().filter(|r| r.path == path && r.class != class) {
            if foreground(running.class) && !foreground(class) {
                running.demoted = true;
            } else if foreground(class) {
                running.demoted = false;
            }
            running.class = class;
            files.push(running.class_file.clone());
        }
        files
    }

    /// Whether helper `id` is frozen now: background work while the person reads, and every
    /// background helper but one (a demoted document's first, then the oldest).
    fn frozen(&self, id: u64, reading: bool) -> bool {
        let Some(me) = self.running.iter().find(|r| r.id == id) else { return false };
        if foreground(me.class) {
            return false;
        }
        if reading {
            return true;
        }
        let runner = self.running.iter().filter(|r| !foreground(r.class)).min_by_key(|r| (!r.demoted, r.id)).map(|r| r.id);
        runner != Some(id)
    }

    /// Whether helper `id`'s background run of the layout model ends now ([`put_off`]):
    /// `allowed` is whether the meter allows the model in the background.
    fn put_off(&self, id: u64, allowed: bool) -> bool {
        let Some(me) = self.running.iter().find(|r| r.id == id) else { return false };
        !foreground(me.class) && (!allowed || self.frozen(id, false))
    }
}

fn table() -> &'static (Mutex<Table>, Condvar) {
    static TABLE: std::sync::OnceLock<(Mutex<Table>, Condvar)> = std::sync::OnceLock::new();
    TABLE.get_or_init(Default::default)
}

/// A helper's place among those running; dropping it frees the slot.
struct Slot(u64);

impl Drop for Slot {
    fn drop(&mut self) {
        let (lock, changed) = table();
        if let Ok(mut table) = lock.lock() {
            table.running.retain(|r| r.id != self.0);
        }
        changed.notify_all();
    }
}

/// Waits for a slot of `class`'s kind ([`Table::fits`]).
fn admit(path: &Path, class: Class, class_file: &Path) -> Slot {
    let (lock, changed) = table();
    let mut table = lock.lock().unwrap_or_else(|e| e.into_inner());
    while !table.fits(class) {
        table = changed.wait(table).unwrap_or_else(|e| e.into_inner());
    }
    Slot(table.add(path, class, class_file))
}

/// The document at `path` changed class while its helper runs (the indexer says so through
/// `pdf.text`'s `layoutClass`: the person opened another one, or this one again). Moving from
/// the person's work to background work demotes it: the helper lowers itself (its class file),
/// freezes while they read and runs as the one background helper, and its slot for the
/// person's work is free for the next document.
pub fn set_class(path: &Path, class: Class) {
    let (lock, changed) = table();
    let files = match lock.lock() {
        Ok(mut table) => table.set_class(path, class),
        Err(_) => return,
    };
    for file in files {
        let _ = std::fs::write(file, class.name());
    }
    changed.notify_all();
}

/// Whether the background run of the layout model in helper `id` is put off now: it is
/// background work (started as such or demoted) and the meter no longer allows the model in the
/// background, or another background helper runs first (rather than freezing it, model loaded).
fn put_off(id: u64) -> bool {
    let allowed = key_search::meter::background_model_allowed();
    table().0.lock().is_ok_and(|table| table.put_off(id, allowed))
}

fn freezes(id: u64) -> bool {
    let reading = key_store::priority::reading();
    table().0.lock().is_ok_and(|table| table.frozen(id, reading))
}

fn failure(error: HelperError) -> String {
    match error {
        HelperError::Stalled | HelperError::TimedOut => "layout analysis took too long".into(),
        HelperError::Failed { detail, .. } => format!("layout helper failed: {}", detail.trim().lines().last().unwrap_or("no output")),
        other => format!("layout helper: {other}"),
    }
}

/// Analyses one PDF in a helper process, calling `progress(phase, done, total)` as the helper
/// reports pages.
pub fn analyze_with_progress(path: &Path, model: bool, progress: &dyn Fn(&str, usize, usize)) -> Result<Layout, String> {
    let output = tempfile::NamedTempFile::new().map_err(|e| e.to_string())?;
    let progress_file = tempfile::NamedTempFile::new().map_err(|e| e.to_string())?;
    let class_file = tempfile::NamedTempFile::new().map_err(|e| e.to_string())?;
    let class = key_store::priority::current();
    let model = model.then(model_path).flatten();
    // Background work never starts the model when it would be put off at once.
    if model.is_some() && !foreground(class) && !key_search::meter::background_model_allowed() {
        return Err(key_search::meter::PUT_OFF.into());
    }
    // Only helpers with the layout model are heavy (about 1 GB); without it a helper is small
    // and quick (tens of pages a second), so it takes no slot and waits for none, and bulk
    // indexing's fast pass never queues behind a refinement.
    let slot = model.is_some().then(|| admit(path, class, class_file.path()));
    let mut command = command(FLAG, class, class_file.path())?;
    command.arg(path).arg(output.path());
    if let Some(model) = &model {
        command.arg("--model").arg(model);
        if !foreground(class) {
            command.arg("--model-pages").arg(BACKGROUND_MODEL_PAGES.to_string());
        }
    }
    command.env(PROGRESS_ENV, progress_file.path());
    let mut last = String::new();
    let mut marker = || {
        let line = std::fs::read_to_string(progress_file.path()).ok()?;
        if line != last {
            let mut parts = line.split_whitespace();
            if let (Some(phase), Some(Ok(done)), Some(Ok(total))) = (parts.next(), parts.next().map(str::parse::<usize>), parts.next().map(str::parse::<usize>)) {
                progress(phase, done, total);
            }
            last = line.clone();
        }
        Some(line)
    };
    // A helper without a slot is frozen like other background work while the person reads.
    let freeze = || match &slot {
        Some(slot) => freezes(slot.0),
        None => !foreground(class) && key_store::priority::reading(),
    };
    let stop = || slot.as_ref().filter(|slot| put_off(slot.0)).map(|_| key_search::meter::PUT_OFF.to_string());
    let result = supervise(command, Watch { stall: STALL, limit: Some(TIMEOUT), progress: &mut marker, stop: &stop, freeze: &freeze, tick: &mut || {}, poll: Duration::from_millis(100) });
    drop(slot);
    match result {
        // A refinement is tried again later; a document the person moved on from is read
        // again now without the model (seconds, no slot) and refined later.
        Err(HelperError::Stopped(_)) if foreground(class) => {
            return key_store::priority::with_class(Class::Background, || analyze_with_progress(path, false, progress));
        }
        Err(HelperError::Stopped(reason)) => return Err(reason),
        other => other.map_err(failure)?,
    };
    let bytes = std::fs::read(output.path()).map_err(|e| e.to_string())?;
    serde_json::from_slice(&bytes).map_err(|e| e.to_string())
}

/// One page's figures and tables as the layout model sees them (reading mode), zero-based page.
pub type PageRegions = FoundRegions;

/// Runs the layout model alone (no text extraction) on `pages` (zero-based, in this order) in a
/// helper process at the caller's priority class, handing each page's regions over as it is done.
pub fn regions(path: &Path, model: &Path, pages: &[i64], mut each: impl FnMut(PageRegions)) -> Result<(), String> {
    let output = tempfile::NamedTempFile::new().map_err(|e| e.to_string())?;
    let list = pages.iter().map(|p| (p + 1).to_string()).collect::<Vec<_>>().join(",");
    let class_file = tempfile::NamedTempFile::new().map_err(|e| e.to_string())?;
    let class = key_store::priority::current();
    let slot = admit(path, class, class_file.path());
    let mut command = command(REGIONS_FLAG, class, class_file.path())?;
    command.arg(path).arg(output.path()).arg(model).arg(list);
    let mut read = |seen: &mut usize| {
        let text = std::fs::read_to_string(output.path()).unwrap_or_default();
        // Whole lines only: the helper may be writing the next.
        for line in text.split_inclusive('\n').filter(|l| l.ends_with('\n')).skip(*seen) {
            *seen += 1;
            if let Ok(page) = serde_json::from_str::<PageRegions>(line.trim()) {
                each(page);
            }
        }
    };
    let done = std::cell::Cell::new(0usize);
    let mut marker = || Some(done.get().to_string());
    let mut tick = || {
        let mut count = done.get();
        read(&mut count);
        done.set(count);
    };
    let freeze = || freezes(slot.0);
    let result = supervise(command, Watch { stall: STALL, limit: Some(TIMEOUT), progress: &mut marker, stop: &|| None, freeze: &freeze, tick: &mut tick, poll: Duration::from_millis(120) });
    drop(slot);
    let mut seen = done.get();
    read(&mut seen);
    result.map(|_| ()).map_err(failure)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_helper_for_the_person_and_one_for_background_work() {
        let mut table = Table::default();
        let file = Path::new("/tmp/class");
        let bulk = table.add(Path::new("/bulk.pdf"), Class::Background, file);
        // A second background helper (reading mode's far pages, another bulk document) waits.
        assert!(!table.fits(Class::Background));
        assert!(!table.fits(Class::Idle));
        // The opened document's starts beside it; a second opened one waits for it.
        assert!(table.fits(Class::Foreground));
        let opened = table.add(Path::new("/opened.pdf"), Class::Foreground, file);
        assert!(!table.fits(Class::Visible));
        // Background work freezes while the person reads; theirs never does.
        assert!(table.frozen(bulk, true) && !table.frozen(bulk, false));
        assert!(!table.frozen(opened, true));
        table.running.retain(|r| r.id != bulk);
        assert!(table.fits(Class::Background));
    }

    #[test]
    fn a_document_the_person_moved_on_from_becomes_background_work_without_losing_its_place() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("class");
        let mut table = Table::default();
        let bulk = table.add(Path::new("/bulk.pdf"), Class::Background, &dir.path().join("bulk"));
        let first = table.add(Path::new("/first.pdf"), Class::Foreground, &file);
        // They open another document: the first one's helper keeps running as background work…
        assert_eq!(table.set_class(Path::new("/first.pdf"), Class::Background), vec![file.clone()]);
        assert!(table.frozen(first, true), "frozen while they read");
        // …the only background helper that runs (bulk analysis waits, frozen, keeping its work)…
        assert!(!table.frozen(first, false));
        assert!(table.frozen(bulk, false));
        // …and the next opened document gets its slot at once; new bulk work waits.
        assert!(table.fits(Class::Foreground));
        assert!(!table.fits(Class::Background));
        // Done: the bulk helper runs again.
        table.running.retain(|r| r.id != first);
        assert!(!table.frozen(bulk, false));
        // Unchanged classes tell nobody.
        assert!(table.set_class(Path::new("/bulk.pdf"), Class::Background).is_empty());
    }

    #[test]
    fn background_helpers_start_clamped_to_utility_qos() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("class");
        let background = command(FLAG, Class::Background, &file).unwrap();
        let opened = command(FLAG, Class::Foreground, &file).unwrap();
        let args = |c: &Command| c.get_args().map(|a| a.to_string_lossy().into_owned()).collect::<Vec<_>>();
        if taskpolicy().is_some() {
            assert_eq!(background.get_program(), "/usr/sbin/taskpolicy");
            assert_eq!(args(&background)[..2], ["-c", "utility"]);
            assert_eq!(args(&background).last().map(String::as_str), Some(FLAG));
        }
        assert_eq!(args(&opened), [FLAG]);
        // While the Mac lends idle capacity the refinement keeps its clamp, with half the
        // performance cores at most.
        key_search::meter::set_width(2);
        let borrowed = command(FLAG, Class::Background, &file).unwrap();
        key_search::meter::set_width(1);
        if taskpolicy().is_some() {
            assert_eq!(borrowed.get_program(), "/usr/sbin/taskpolicy");
        }
        let threads = borrowed.get_envs().find(|(k, _)| *k == "KEY_LAYOUT_THREADS").and_then(|(_, v)| v).and_then(|v| v.to_str()).and_then(|v| v.parse::<usize>().ok());
        assert!(threads.is_some_and(|t| t >= 1 && t <= 4 && t <= performance_cores().div_ceil(2)), "{threads:?}");
    }

    #[test]
    fn background_runs_of_the_model_end_when_the_mac_stops_lending_or_another_runs_first() {
        let file = Path::new("/tmp/class");
        let mut table = Table::default();
        let refine = table.add(Path::new("/refine.pdf"), Class::Background, file);
        assert!(!table.put_off(refine, true), "runs while the Mac lends");
        assert!(table.put_off(refine, false), "ends when the person is back");
        // The person's own document is never put off.
        let opened = table.add(Path::new("/opened.pdf"), Class::Foreground, file);
        assert!(!table.put_off(opened, false));
        // They move on: their document becomes the background runner, and the refinement,
        // which would sit frozen with the model loaded, ends instead.
        table.set_class(Path::new("/opened.pdf"), Class::Background);
        assert!(table.put_off(refine, true));
        assert!(!table.put_off(opened, true));
        assert!(table.put_off(opened, false));
    }
}
