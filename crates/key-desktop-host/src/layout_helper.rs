// Layout analysis for indexing and reading mode, in a helper process: PDFium and the layout model
// run outside the host (org.key.pdf's `--key-layout-helper` and `--key-layout-regions`,
// plugins/org.key.pdf/crates/key-pdf/src/layout.rs) so a crash or a runaway document cannot take
// the library down. The host starts it from its own executable and supervises it with the kernel
// scheduler's `helper::supervise`: a stall or the time limit ends it, its stderr's end is kept,
// and background analysis is frozen (SIGSTOP) while the person reads and resumed after.
// The helper writes the document's blocks (reading order, kind, geometry, sentences) and its
// Markdown as JSON; the indexer turns them into passages.
use key_reflow::Layout;
use key_reflow::reflow_regions::FoundRegions;
use key_scheduler::helper::{HelperError, Watch, supervise};
use std::{
    env,
    path::{Path, PathBuf},
    process::Command,
    time::Duration,
};

const FLAG: &str = "--key-layout-helper";
const REGIONS_FLAG: &str = "--key-layout-regions";
/// A document that takes longer than this (frozen time not counted) falls back to plain PDF text.
const TIMEOUT: Duration = Duration::from_secs(600);
/// No page done for this long ends the helper.
const STALL: Duration = Duration::from_secs(300);

/// The layout model's file in the shared models folder (key-models).
pub const MODEL_FILE: &str = "model_fp16.onnx";

/// The layout model: `KEY_LAYOUT_MODEL` (a developer's own copy), else the downloaded one
/// in the shared models folder, else a copy a developer put next to the extraction crate
/// (org.key.pdf's opendataloader-pdf-rs/models, gitignored). None until it has been
/// downloaded: analysis then runs without it.
pub fn model_path() -> Option<PathBuf> {
    let developer = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../plugins/org.key.pdf/crates/opendataloader-pdf-rs/models").join(MODEL_FILE);
    env::var_os("KEY_LAYOUT_MODEL")
        .map(PathBuf::from)
        .into_iter()
        .chain(key_models::Models::from_env().file(key_models::LAYOUT, MODEL_FILE))
        .chain([developer])
        .find(|path| path.is_file())
}

/// The helper writes "phase done total" here per page; the host polls it for progress.
const PROGRESS_ENV: &str = "KEY_LAYOUT_PROGRESS";
/// The priority class the helper runs at (key-store's priority.rs).
const CLASS_ENV: &str = "KEY_LAYOUT_CLASS";

/// The helper's command at the caller's class: half the cores at most for the document the user
/// opened; bulk indexing fewer still (one on small machines), and at a lower QoS.
fn command(flag: &str) -> Result<(Command, key_store::priority::Class), String> {
    let mut command = Command::new(env::current_exe().map_err(|e| e.to_string())?);
    command.arg(flag);
    let class = key_store::priority::current();
    let threads = if class <= key_store::priority::Class::Foreground {
        std::thread::available_parallelism().map(|n| (n.get() / 2).clamp(1, 4)).unwrap_or(2)
    } else {
        key_store::priority::background_threads()
    };
    command.env("KEY_LAYOUT_THREADS", threads.to_string());
    command.env(CLASS_ENV, class.name());
    Ok((command, class))
}

/// Background analysis gives way while the person reads (key-scheduler's reading signal).
fn freezes(class: key_store::priority::Class) -> bool {
    class >= key_store::priority::Class::Background && key_store::priority::reading()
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
    let (mut command, class) = command(FLAG)?;
    command.arg(path).arg(output.path());
    if model {
        if let Some(model) = model_path() {
            command.arg("--model").arg(model);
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
    let freeze = || freezes(class);
    supervise(command, Watch { stall: STALL, limit: Some(TIMEOUT), progress: &mut marker, stop: &|| None, freeze: &freeze, tick: &mut || {}, poll: Duration::from_millis(100) }).map_err(failure)?;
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
    let (mut command, class) = command(REGIONS_FLAG)?;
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
    let freeze = || freezes(class);
    let result = supervise(command, Watch { stall: STALL, limit: Some(TIMEOUT), progress: &mut marker, stop: &|| None, freeze: &freeze, tick: &mut tick, poll: Duration::from_millis(120) });
    let mut seen = done.get();
    read(&mut seen);
    result.map(|_| ()).map_err(failure)
}
