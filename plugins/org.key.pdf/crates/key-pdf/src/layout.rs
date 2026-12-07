//! The layout helper process: the PDF's layout read by opendataloader-pdf (reading order, kinds,
//! headings, lists, tables, equations, figures, references) with the layout model when one is
//! given, run from the host's executable so a crash or a runaway document cannot take the host
//! down. The host starts and supervises it (crates/key-desktop-host/src/layout_helper.rs, under
//! key-scheduler's `helper::supervise`) and reads what it writes:
//!
//! - `--key-layout-helper INPUT OUTPUT [--model PATH [--model-pages N]]`: the document's blocks,
//!   pages and Markdown as key-reflow's `Layout` (JSON), and "phase done total" per page in the
//!   file `KEY_LAYOUT_PROGRESS` names. With `--model-pages N` the model reads at most N chosen
//!   pages (the first, the bibliography's, those with tables or figures; every page of a
//!   document that short) and the rules assemble the rest; each page records which it was.
//! - `--key-layout-regions INPUT OUTPUT MODEL PAGES`: the layout model alone on the listed pages
//!   (one-based, comma-separated), one `FoundRegions` JSON line per page as it is done (reading
//!   mode's figures and tables).
//!
//! `KEY_LAYOUT_CLASS` is the priority class of the work that asked (key-store's priority.rs);
//! background work also lowers the whole process (nice 10), and the host starts background
//! helpers with their QoS clamped to utility (`taskpolicy -c utility`), which is what reaches
//! the layout model's threads. A helper started for the person whose document they moved on
//! from is told so through the file `KEY_LAYOUT_CLASS_FILE` names (looked at per page): it
//! lowers itself as far as a running process can (nice 10, its worker thread to utility), and
//! the host freezes it while the person reads.
use key_reflow::reflow_regions::FoundRegions;
use key_reflow::{Layout, LayoutBlock, LayoutPage, LayoutSentence};
use opendataloader_pdf::{
    ConvertOptions,
    model::{BBox, Block, Page},
};
use std::{
    env,
    ffi::OsStr,
    path::{Path, PathBuf},
};

const FLAG: &str = "--key-layout-helper";
const REGIONS_FLAG: &str = "--key-layout-regions";
const PROGRESS_ENV: &str = "KEY_LAYOUT_PROGRESS";
const CLASS_ENV: &str = "KEY_LAYOUT_CLASS";
const CLASS_FILE_ENV: &str = "KEY_LAYOUT_CLASS_FILE";
static PROGRESS_FILE: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();
/// This helper was lowered already (started as background work, or demoted since).
static LOWERED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

fn write_progress(phase: &str, done: usize, total: usize) {
    if let Some(file) = PROGRESS_FILE.get() {
        let _ = std::fs::write(file, format!("{phase} {done} {total}"));
    }
    follow_class();
}

/// Lowers this helper once the host says its document became background work (the person
/// opened another one). A running process cannot clamp its own QoS: it lowers its niceness and
/// the calling thread's QoS; the host freezes it while the person reads.
fn follow_class() {
    use std::sync::atomic::Ordering;
    if LOWERED.load(Ordering::Relaxed) {
        return;
    }
    let Some(file) = env::var_os(CLASS_FILE_ENV) else { return };
    let class = std::fs::read_to_string(file).ok().and_then(|name| key_store::priority::Class::parse(name.trim()));
    if class.is_some_and(|class| class >= key_store::priority::Class::Background) && !LOWERED.swap(true, Ordering::Relaxed) {
        set_process_nice(std::process::id(), 10);
        key_store::priority::set_thread_class(key_store::priority::Class::Background);
    }
}

/// Runs the worker at the class that asked, on a thread with a generous stack (PDFium recurses
/// into deep structure trees). A thread's QoS is not passed on to the threads it starts
/// (measured: they run at the default QoS), so the worker sets it again; the threads the
/// layout model starts follow only the process's clamp, which the host sets for background
/// helpers at spawn.
fn at_class(work: impl FnOnce() -> Result<(), String> + Send + 'static) -> i32 {
    let class = env::var(CLASS_ENV).ok().as_deref().and_then(key_store::priority::Class::parse);
    if let Some(class) = class {
        key_store::priority::set_thread_class(class);
        if class >= key_store::priority::Class::Background {
            set_process_nice(std::process::id(), 10);
            LOWERED.store(true, std::sync::atomic::Ordering::Relaxed);
        }
    }
    let worker = std::thread::Builder::new().stack_size(64 << 20).spawn(move || {
        if let Some(class) = class {
            key_store::priority::set_thread_class(class);
        }
        work()
    });
    match worker.map_err(|e| e.to_string()).and_then(|w| w.join().map_err(|_| "layout helper panicked".to_string())) {
        Ok(Ok(())) => 0,
        Ok(Err(error)) | Err(error) => {
            eprintln!("{error}");
            1
        }
    }
}

/// The helper's entry (key-pdf's `helper`): None when this process is not a layout helper.
pub fn maybe_run() -> Option<i32> {
    let mut arguments = env::args_os().skip(1);
    let first = arguments.next();
    if first.as_deref() == Some(OsStr::new(REGIONS_FLAG)) {
        let (Some(input), Some(output), Some(model), Some(pages)) = (arguments.next(), arguments.next(), arguments.next(), arguments.next()) else {
            eprintln!("usage: {REGIONS_FLAG} INPUT OUTPUT MODEL PAGES");
            return Some(2);
        };
        return Some(at_class(move || run_regions(Path::new(&input), Path::new(&output), Path::new(&model), &pages.to_string_lossy())));
    }
    if first.as_deref() != Some(OsStr::new(FLAG)) {
        return None;
    }
    let input = arguments.next().map(PathBuf::from);
    let output = arguments.next().map(PathBuf::from);
    let model = match (arguments.next(), arguments.next()) {
        (Some(flag), Some(path)) if flag == "--model" => Some(PathBuf::from(path)),
        _ => None,
    };
    let budget = match (arguments.next(), arguments.next()) {
        (Some(flag), Some(count)) if flag == "--model-pages" => count.to_string_lossy().parse::<usize>().ok(),
        _ => None,
    };
    let (Some(input), Some(output)) = (input, output) else {
        eprintln!("usage: {FLAG} INPUT OUTPUT [--model PATH [--model-pages N]]");
        return Some(2);
    };
    Some(at_class(move || run(&input, &output, model, budget)))
}

fn run_regions(input: &Path, output: &Path, model: &Path, pages: &str) -> Result<(), String> {
    use std::io::Write;
    let pages: Vec<usize> = pages.split(',').filter_map(|p| p.trim().parse().ok()).collect();
    let mut file = std::fs::OpenOptions::new().append(true).create(true).open(output).map_err(|e| e.to_string())?;
    let mut failure = None;
    opendataloader_pdf::onnx_layout::detect_pages(input, None, &pages, model, |found| {
        let page = found.number as i64 - 1;
        let regions = found
            .detections
            .iter()
            .filter_map(|d| {
                let role = opendataloader_pdf::onnx_layout::accepted_role(d)?;
                key_reflow::reflow_regions::region_of(page, role, [d.bbox.x, d.bbox.y, d.bbox.width, d.bbox.height], found.width, found.height)
            })
            .collect();
        let line = serde_json::to_string(&FoundRegions { page, regions }).unwrap_or_default();
        follow_class();
        if let Err(e) = writeln!(file, "{line}").and_then(|_| file.flush()) {
            failure = Some(e.to_string());
        }
    })
    .map_err(|e| format!("{e:#}"))?;
    failure.map_or(Ok(()), Err)
}

fn run(input: &Path, output: &Path, model: Option<PathBuf>, budget: Option<usize>) -> Result<(), String> {
    if let Some(file) = env::var_os(PROGRESS_ENV) {
        let _ = PROGRESS_FILE.set(PathBuf::from(file));
        opendataloader_pdf::set_progress_hook(write_progress);
    }
    let mut options = ConvertOptions::default();
    options.onnx_model = model;
    if let Some(budget) = budget {
        options.model_pages = opendataloader_pdf::ModelPages::Selected { budget };
    }
    // Rotated pages are analysed upright, then their geometry is turned back.
    let normalized = tempfile::NamedTempFile::new().map_err(|e| e.to_string())?;
    let rotations = opendataloader_pdf::extract::normalize_page_rotations(input, normalized.path()).map_err(|e| format!("{e:#}"))?;
    let path = if rotations.iter().any(|r| *r != 0) { normalized.path() } else { input };
    let document = opendataloader_pdf::convert(path, &options).map_err(|e| format!("{e:#}"))?;
    // The engine an analysis records: PDFs read by an older model are re-read once V4 is in.
    let engine = match document.layout_model.as_deref() {
        Some("pp-doclayoutv4") => "layout-v4",
        Some(_) => "layout-onnx",
        None => "layout",
    };
    let markdown = opendataloader_pdf::to_markdown(&document);
    let mut blocks = Vec::new();
    let mut pages = Vec::new();
    for page in &document.pages {
        let rotation = rotations.get(page.number.saturating_sub(1)).copied().unwrap_or(0);
        blocks.extend(page_blocks(page, rotation));
        let mut geometry = page_geometry(page, rotation);
        geometry.model = document.layout_model_pages.contains(&page.number);
        pages.push(geometry);
    }
    let front = document.front_matter.as_ref().map(|f| key_reflow::FrontMatter {
        title: f.title.clone(),
        authors: f.authors.clone(),
        affiliations: f.affiliations.clone(),
        corresponding: f.corresponding.clone(),
        abstract_text: f.abstract_text.clone(),
        keywords: f.keywords.clone(),
    });
    let layout = Layout { engine: engine.into(), page_count: document.number_of_pages, markdown, blocks, pages, front };
    std::fs::write(output, serde_json::to_vec(&layout).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

fn page_blocks(page: &Page, rotation: u16) -> Vec<LayoutBlock> {
    let rect = |b: BBox| rotate(quantize(b, page.width, page.height), rotation);
    page.blocks
        .iter()
        .enumerate()
        .map(|(index, block)| LayoutBlock {
            page: page.number.saturating_sub(1) as i64,
            kind: kind(block).into(),
            text: block_text(block),
            bounds: rect(block.bbox()),
            sentences: page
                .sentences
                .iter()
                .filter(|s| s.block_index == index)
                .map(|s| LayoutSentence { text: s.text.clone(), rects: s.rects.iter().map(|r| rect(*r)).collect() })
                .collect(),
            level: match block {
                Block::Heading { level, .. } => Some(*level),
                _ => None,
            },
            ..Default::default()
        })
        .collect()
}

/// The page's size and its pictures (raster images and figures the PDF's tags mark), for reading mode.
fn page_geometry(page: &Page, rotation: u16) -> LayoutPage {
    let rect = |b: BBox| rotate(quantize(b, page.width, page.height), rotation);
    let figures = page.semantic_regions.iter().filter(|r| matches!(r.role.as_str(), "Figure" | "Chart" | "Diagram")).map(|r| r.bbox);
    let (width, height) = if rotation % 180 == 90 { (page.height, page.width) } else { (page.width, page.height) };
    LayoutPage {
        page: page.number.saturating_sub(1) as i64,
        width,
        height,
        images: page.images.iter().copied().chain(figures).map(rect).collect(),
        model: false,
    }
}

/// A block's text; a reference or endnote list keeps one entry per line (reading mode lists them).
fn block_text(block: &Block) -> String {
    let lines = |items: Vec<(Option<&str>, &str)>| items.into_iter().map(|(label, text)| label.map_or(text.to_string(), |l| format!("{l} {text}"))).collect::<Vec<_>>().join("\n");
    match block {
        Block::ReferenceList { items, .. } => lines(items.iter().map(|i| (i.label.as_deref().filter(|l| !i.text.starts_with(*l)), i.text.as_str())).collect()),
        Block::EndnoteList { items, .. } => lines(items.iter().map(|i| (None, i.text.as_str())).collect()),
        _ => block.text(),
    }
}

fn kind(block: &Block) -> &'static str {
    match block {
        Block::Paragraph { .. } => "paragraph",
        Block::Heading { .. } => "heading",
        Block::Table { .. } => "table",
        Block::List { .. } => "list",
        Block::Equation { .. } => "equation",
        Block::Algorithm { .. } => "algorithm",
        Block::Header { .. } => "header",
        Block::Footer { .. } => "footer",
        Block::PageNumber { .. } => "page_number",
        Block::ReferenceList { .. } => "reference_list",
        Block::Footnote { .. } => "footnote",
        Block::EndnoteList { .. } => "endnote_list",
    }
}

/// [x, y, width, height] on a 0..65535 page scale.
fn quantize(b: BBox, width: f32, height: f32) -> [u16; 4] {
    let q = |v: f32| (v.clamp(0.0, 1.0) * u16::MAX as f32).round() as u16;
    let (w, h) = (width.max(1.0), height.max(1.0));
    let (x, y) = (q(b.x / w), q(b.y / h));
    [x, y, q(b.right() / w).saturating_sub(x), q(b.bottom() / h).saturating_sub(y)]
}

fn rotate([x, y, width, height]: [u16; 4], rotation: u16) -> [u16; 4] {
    let right = x.saturating_add(width);
    let bottom = y.saturating_add(height);
    match rotation {
        90 => [u16::MAX - bottom, x, height, width],
        180 => [u16::MAX - right, u16::MAX - bottom, width, height],
        270 => [y, u16::MAX - right, height, width],
        _ => [x, y, width, height],
    }
}

/// Lowers this helper's priority (`setpriority`), so analysis gives way to the person's work.
fn set_process_nice(pid: u32, nice: i32) -> bool {
    #[cfg(unix)]
    {
        unsafe extern "C" {
            fn setpriority(which: i32, who: u32, prio: i32) -> i32;
        }
        const PRIO_PROCESS: i32 = 0;
        // SAFETY: plain system call on a process id; no pointers.
        unsafe { setpriority(PRIO_PROCESS, pid, nice) == 0 }
    }
    #[cfg(not(unix))]
    {
        let _ = (pid, nice);
        false
    }
}
