// org.key.ocr: text recognition for scanned PDFs, the `ocr.engine` seam's provider (crates/
// key-plugin-api seam.rs, owned by org.key.pdf). A page PDFium finds no text on is drawn off
// screen through the host's `pdf.text` seam (`render`), read by macOS Vision (the first engine,
// on the computer, with no download) or else Tesseract (an on-demand engine, F8, run through the
// kernel's process.run), and its words become the page's character sequence in the shape of
// PDFium's page text (key_store::ocr, by file hash and page). Indexing chunks those pages
// (key-index `with_recognised`), the reader shows, selects and finds them (`pdf.ocr.text`), and
// annotations anchor to them (`reanchor::with_ocr`). Nothing changes how the page is drawn.
//
// It runs when asked (`pdf.ocr`, the reader's offer and the palette's Recognize Text) and, in
// the background while the computer is idle, for PDFs whose analysis found no text (`no_text`,
// the `recognizeScans` job: one PDF per run, Vision only, so nothing is downloaded unasked).
pub mod image;
pub mod recognized;
pub mod tesseract;
#[cfg(target_os = "macos")]
pub mod vision;

use key_models::Models;
use key_plugin::{Host, Instance, Service, Store};
use key_process::{LocalProcess, Process, ProcessRequest};
use key_store::reanchor::PageChars;
use recognized::{Line, page_chars};
use serde_json::{Value as Json, json};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

key_plugin::register! {
    id: "org.key.ocr",
    manifest: "../../../manifest.json",
    commands: ["ocr_recognize", "ocr_text", "ocr_cancel", "ocr_engines", "ocr_sweep"],
    start: Ocr::start,
    actions: {
        "pdf.ocr" => "ocr_recognize",
        "pdf.ocr.text" => "ocr_text",
        "pdf.ocr.cancel" => "ocr_cancel",
        "pdf.ocr.engines" => "ocr_engines",
        "pdf.ocr.sweep" => "ocr_sweep",
    },
}

/// A run of an engine's program, stopped when the recognition is cancelled.
pub struct Run<'a> {
    process: &'a LocalProcess,
    cancelled: &'a AtomicBool,
    current: &'a Mutex<Option<String>>,
}

impl Run<'_> {
    pub fn cancelled(&self) -> bool {
        self.cancelled.load(Ordering::Relaxed)
    }

    /// Runs a program through process.run to the end: its exit code and output.
    pub fn program(&self, request: &ProcessRequest) -> Result<(i32, String), String> {
        let id = self.process.start(request)?;
        *self.current.lock().map_err(|_| "lock")? = Some(id.clone());
        let mut out = String::new();
        let result = loop {
            if self.cancelled() {
                let _ = self.process.cancel(&id);
                break Err(CANCELLED.to_string());
            }
            match self.process.poll(&id) {
                Ok(poll) => {
                    out.push_str(&poll.output);
                    if poll.done {
                        break Ok((poll.exit_code.unwrap_or(-1), std::mem::take(&mut out)));
                    }
                }
                Err(_) => break Err(CANCELLED.to_string()),
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        };
        *self.current.lock().map_err(|_| "lock")? = None;
        result
    }
}

const CANCELLED: &str = "Text recognition was stopped";

/// An engine on the `ocr.engine` seam: the lines of text in a page image.
pub trait Engine: Send + Sync {
    fn id(&self) -> &'static str;
    /// Whether it can run on this computer now (without downloading anything).
    fn ready(&self) -> bool;
    /// Whether it reads one of `languages` (BCP 47); any when none are named.
    fn reads(&self, languages: &[String]) -> bool;
    fn recognize(&self, image: &Path, width: u32, height: u32, languages: &[String], run: &Run) -> Result<Vec<Line>, String>;
}

/// macOS Vision.
#[cfg(target_os = "macos")]
pub struct VisionEngine;

#[cfg(target_os = "macos")]
impl Engine for VisionEngine {
    fn id(&self) -> &'static str {
        "vision"
    }
    fn ready(&self) -> bool {
        vision::available()
    }
    fn reads(&self, languages: &[String]) -> bool {
        let supported = vision::supported_languages();
        languages.is_empty() || languages.iter().any(|l| supported.iter().any(|s| s.eq_ignore_ascii_case(l) || s.split('-').next().is_some_and(|b| b.eq_ignore_ascii_case(l))))
    }
    fn recognize(&self, image: &Path, _: u32, _: u32, languages: &[String], _: &Run) -> Result<Vec<Line>, String> {
        vision::recognize(image, languages)
    }
}

/// Tesseract through process.run.
pub struct TesseractEngine(pub Arc<dyn tesseract::Resolver>);

impl Engine for TesseractEngine {
    fn id(&self) -> &'static str {
        "tesseract"
    }
    fn ready(&self) -> bool {
        tesseract::installed().is_some() || Models::from_env().engine_path(key_models::OCR_ENGINE).is_some()
    }
    fn reads(&self, _: &[String]) -> bool {
        true
    }
    fn recognize(&self, image: &Path, width: u32, height: u32, languages: &[String], run: &Run) -> Result<Vec<Line>, String> {
        let program = self.0.tesseract()?;
        let work = image.parent().ok_or("No work folder")?;
        let out = work.join("page");
        let mut request = ProcessRequest { argv: tesseract::argv(&program, image, &out, languages), cwd: work.to_path_buf(), ..Default::default() };
        if let Some(data) = &program.tessdata {
            request.env.push(("TESSDATA_PREFIX".into(), data.to_string_lossy().into_owned()));
        }
        let (code, output) = run.program(&request)?;
        let tsv = std::fs::read_to_string(out.with_extension("tsv")).map_err(|_| format!("Tesseract could not read the page: {}", output.trim().lines().last().unwrap_or("no output")))?;
        if code != 0 {
            return Err(format!("Tesseract could not read the page: {}", output.trim().lines().last().unwrap_or("no output")));
        }
        Ok(tesseract::parse_tsv(&tsv, width, height))
    }
}

/// The engines in the order they are tried: Vision first on macOS, Tesseract as the fallback.
pub fn default_engines() -> Vec<Arc<dyn Engine>> {
    let mut engines: Vec<Arc<dyn Engine>> = Vec::new();
    #[cfg(target_os = "macos")]
    engines.push(Arc::new(VisionEngine));
    engines.push(Arc::new(TesseractEngine(Arc::new(tesseract::StoreResolver(Models::from_env())))));
    engines
}

/// The engine for a run: the one named, else the first that is ready and reads the languages
/// asked for, else the first that is ready.
pub fn pick<'a>(engines: &'a [Arc<dyn Engine>], name: Option<&str>, languages: &[String]) -> Result<&'a Arc<dyn Engine>, String> {
    if let Some(name) = name {
        return engines.iter().find(|e| e.id() == name).ok_or_else(|| format!("Unknown text recognition engine {name}"));
    }
    engines
        .iter()
        .find(|e| e.ready() && e.reads(languages))
        .or_else(|| engines.iter().find(|e| e.ready()))
        .ok_or_else(|| "Text recognition needs macOS Vision or Tesseract on this computer".to_string())
}

/// The plugin in one workspace host.
pub struct Ocr {
    store: Store,
    /// The host's `pdf.text`: opens a PDF, reads and draws its pages.
    text: Option<Service>,
    /// The host's `library.indexer`: what was recognised is indexed next.
    indexer: Option<Service>,
    engines: Vec<Arc<dyn Engine>>,
    process: LocalProcess,
    /// Source id → its recognition's stop flag and the program it runs.
    running: Mutex<HashMap<String, (Arc<AtomicBool>, Arc<Mutex<Option<String>>>)>>,
}

fn arg<T: serde::de::DeserializeOwned>(args: &Json, key: &str) -> Result<T, String> {
    serde_json::from_value(args.get(key).cloned().unwrap_or(Json::Null)).map_err(|e| format!("Invalid {key}: {e}"))
}

impl Ocr {
    pub fn new(store: Store, text: Option<Service>, indexer: Option<Service>, engines: Vec<Arc<dyn Engine>>) -> Self {
        Self { store, text, indexer, engines, process: LocalProcess::new(), running: Mutex::new(HashMap::new()) }
    }

    pub fn start(host: &Host) -> Result<Arc<dyn Instance>, String> {
        Ok(Arc::new(Self::new(host.store.clone(), host.service("pdf.text"), host.service("library.indexer"), default_engines())))
    }

    fn call(&self, method: &str, args: Json) -> Result<Json, String> {
        let text = self.text.as_ref().ok_or("This host reads no PDFs")?;
        text(method, &args).map_err(|e| e.message)
    }

    /// `pdf.ocr`: recognises the text of a PDF source's pages (those named, else those with no
    /// text of their own) and keeps it; the source is indexed again.
    pub fn recognize(&self, args: &Json) -> Result<Json, String> {
        let id: String = arg(args, "source")?;
        let wanted: Option<Vec<usize>> = arg(args, "pages")?;
        let languages: Vec<String> = arg::<Option<Vec<String>>>(args, "languages")?.unwrap_or_default();
        let engine = pick(&self.engines, arg::<Option<String>>(args, "engine")?.as_deref(), &languages)?.clone();
        let source = self.store.source(&id)?.ok_or("Source not found")?;
        if source.kind != "pdf" {
            return Err("Only PDF sources have pages to recognise".into());
        }
        let path = source.file_path().filter(|p| p.is_file()).ok_or("This source has no PDF in the library")?;
        let hash = source.file_hash().ok_or("This PDF has not been read yet; try again once it has")?.to_string();
        let (cancelled, current) = {
            let mut running = self.running.lock().map_err(|_| "lock")?;
            if running.contains_key(&id) {
                return Err("This PDF's text is being recognised".into());
            }
            let entry = (Arc::new(AtomicBool::new(false)), Arc::new(Mutex::new(None)));
            running.insert(id.clone(), entry.clone());
            entry
        };
        let work = std::env::temp_dir().join(format!("key-ocr-{}-{}", std::process::id(), id.chars().filter(|c| c.is_ascii_alphanumeric()).collect::<String>()));
        let run = Run { process: &self.process, cancelled: &cancelled, current: &current };
        let result = std::fs::create_dir_all(&work).map_err(|e| e.to_string()).and_then(|()| self.read_pages(&path, wanted.as_deref(), engine.as_ref(), &languages, &work, &run));
        let _ = std::fs::remove_dir_all(&work);
        self.running.lock().map_err(|_| "lock")?.remove(&id);
        let pages = result?;
        self.store.set_ocr_pages(&hash, engine.id(), &languages, &pages)?;
        let recognised: Vec<usize> = pages.iter().filter(|p| key_store::ocr::has_text(p)).map(|p| p.page).collect();
        let characters: usize = pages.iter().map(|p| p.chars.iter().filter(|(v, _)| !v.trim().is_empty()).count()).sum();
        // Indexed again, first: the recognised pages become its passages.
        if !recognised.is_empty() {
            self.store.set_index_status(&id, "pending", None, 0, 0)?;
            if let Some(indexer) = &self.indexer {
                let _ = indexer("prioritize", &json!({ "keys": [format!("source:{id}")] }));
                let _ = indexer("wake", &json!({}));
            }
        }
        Ok(json!({ "source": id, "hash": hash, "engine": engine.id(), "pages": recognised, "read": pages.len(), "characters": characters }))
    }

    fn read_pages(&self, path: &Path, wanted: Option<&[usize]>, engine: &dyn Engine, languages: &[String], work: &Path, run: &Run) -> Result<Vec<PageChars>, String> {
        let open = self.call("open", json!({ "path": path }))?;
        let doc = open["id"].as_str().ok_or("Unexpected PDF open reply")?.to_string();
        let result = (|| {
            let count = open["pages"].as_u64().unwrap_or(0) as usize;
            let sizes: Vec<[f32; 2]> = serde_json::from_value(open["sizes"].clone()).unwrap_or_default();
            let mut out = Vec::new();
            for page in 0..count {
                if run.cancelled() {
                    return Err(CANCELLED.to_string());
                }
                match wanted {
                    Some(wanted) if !wanted.contains(&page) => continue,
                    Some(_) => {}
                    // Only pages without text of their own: born-digital pages keep PDFium's.
                    None => {
                        let own = self.call("page", json!({ "id": doc, "page": page })).ok().and_then(|v| PageChars::from_seam(&v));
                        if own.as_ref().is_some_and(key_store::ocr::has_text) {
                            continue;
                        }
                    }
                }
                let (width, height) = image::raster(sizes.get(page).copied().unwrap_or([612.0, 792.0]));
                let drawn = self.call("render", json!({ "id": doc, "page": page, "width": width, "height": height }))?;
                let raw = PathBuf::from(drawn["path"].as_str().ok_or("Unexpected PDF render reply")?);
                let pixels = std::fs::read(&raw).map_err(|e| e.to_string());
                let _ = std::fs::remove_file(&raw);
                let image = work.join(format!("page-{page}.bmp"));
                image::write_bmp(&pixels?, width, height, &image)?;
                let lines = engine.recognize(&image, width, height, languages, run)?;
                let _ = std::fs::remove_file(&image);
                out.push(page_chars(page, &lines));
            }
            Ok(out)
        })();
        let _ = self.call("close", json!({ "id": doc }));
        result
    }

    /// `pdf.ocr.text`: the recognised pages of a source's PDF (or of the file `hash`), as the
    /// reader's `NativeTextPage`s.
    pub fn text(&self, args: &Json) -> Result<Json, String> {
        let hash = match arg::<Option<String>>(args, "hash")? {
            Some(hash) => hash,
            None => {
                let id: String = arg(args, "source")?;
                let source = self.store.source(&id)?.ok_or("Source not found")?;
                let Some(hash) = source.file_hash() else { return Ok(json!({ "pages": [] })) };
                hash.to_string()
            }
        };
        let pages = self.store.ocr_pages(&hash)?;
        let engine = pages.first().map(|p| p.engine.clone());
        let pages: Vec<Json> = pages.iter().filter(|p| key_store::ocr::has_text(&p.text)).map(|p| p.to_native()).collect();
        Ok(json!({ "hash": hash, "engine": engine, "pages": pages }))
    }

    fn cancel(&self, args: &Json) -> Result<Json, String> {
        let id: String = arg(args, "source")?;
        let run = self.running.lock().map_err(|_| "lock")?.get(&id).cloned();
        if let Some((flag, current)) = &run {
            flag.store(true, Ordering::Relaxed);
            if let Some(program) = current.lock().map_err(|_| "lock")?.as_ref() {
                let _ = self.process.cancel(program);
            }
        }
        Ok(json!({ "cancelled": run.is_some() }))
    }

    /// The `recognizeScans` job: the newest PDF whose analysis found no text and that no engine
    /// has tried, read with an engine that needs no download (Vision). Its file is marked tried
    /// even when nothing was found, so it is not taken up again.
    pub fn sweep(&self) -> Result<Json, String> {
        let Some(engine) = self.engines.iter().find(|e| e.id() != "tesseract" && e.ready()) else {
            return Ok(json!({ "recognised": null, "nextRunInMs": 3_600_000 }));
        };
        let Some(id) = self.store.sources_awaiting_ocr(1)?.into_iter().next() else {
            return Ok(json!({ "recognised": null }));
        };
        match self.recognize(&json!({ "source": id, "engine": engine.id() })) {
            Ok(done) => Ok(json!({ "recognised": done })),
            Err(error) => {
                // Tried: the person can still ask for it from the reader.
                if let Some(hash) = self.store.source(&id)?.and_then(|s| s.file_hash().map(str::to_string)) {
                    self.store.set_ocr_pages(&hash, engine.id(), &[], &[PageChars { page: 0, chars: Vec::new() }])?;
                }
                Ok(json!({ "recognised": null, "source": id, "error": error }))
            }
        }
    }

    fn engines(&self) -> Json {
        let models = Models::from_env();
        #[cfg(target_os = "macos")]
        let languages = vision::supported_languages();
        #[cfg(not(target_os = "macos"))]
        let languages: Vec<String> = Vec::new();
        json!({
            "engines": self.engines.iter().map(|e| json!({ "id": e.id(), "ready": e.ready() })).collect::<Vec<_>>(),
            "tesseract": models.status(key_models::OCR_ENGINE).ok(),
            "languages": languages,
        })
    }
}

impl Instance for Ocr {
    fn dispatch(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        Some(match command {
            "ocr_recognize" => self.recognize(args),
            "ocr_text" => self.text(args),
            "ocr_cancel" => self.cancel(args),
            "ocr_engines" => Ok(self.engines()),
            "ocr_sweep" => self.sweep(),
            _ => return None,
        })
    }

    fn busy(&self) -> bool {
        self.running.lock().is_ok_and(|r| !r.is_empty())
    }

    fn stop(&self) {
        if let Ok(running) = self.running.lock() {
            for (flag, _) in running.values() {
                flag.store(true, Ordering::Relaxed);
            }
        }
    }
}
