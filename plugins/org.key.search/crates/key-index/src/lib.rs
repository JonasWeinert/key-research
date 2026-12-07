// Background indexing for a key-store workspace. Sources are hashed, their text is
// extracted (PDF pages through the host's PDFium service, HTML snapshots, plain
// text), cut into overlapping chunks that keep page geometry for highlighting,
// and embedded with EmbeddingGemma 2 when the model is available. A source counts as indexed
// and is keyword-searchable once its text is in; vectors come after, on a lane of their own:
// at once for what the person opened or selected, else from the back-fill at background
// class, in batches, beside bulk reading (one request in flight while text is read).
//
// Scheduling: documents are read one after another (more while the Mac lends capacity). What the
// user is working with goes first (opened in the reader, then selected, then on
// screen); everything else follows files-before-references, smallest first.
//
// PDFs are read in two passes. Bulk indexing runs layout analysis without the layout model
// (reading order, sections, page furniture; tens of pages a second, a small helper), so a
// PDF is searchable within seconds. The layout model (about 1 GB and under a second a page)
// then refines it on a lane of its own (`refine_lane`): fewest pages first, only once bulk
// indexing has nothing left and while the Mac lends idle capacity, one document at a time.
// Passages the refinement keeps word for word keep their vectors. What the person opens is
// analysed with the model at once, as before.
//
// Notes are cut into passages as they are saved (cheap, so keyword search is current);
// their vectors follow through the same back-fill once a note has been left alone.
//
// Files in indexed linked folders are read between sources, a few per round, opened ones
// first (`prioritize` with `file:<id>`); their vectors also come from the back-fill.
// Documents (Word, OpenDocument, RTF) are read through the host's extraction (key-office-host)
// by heading: a document being edited (autosaved every few seconds) waits until it has been
// left alone for `DOCUMENT_SETTLE`; bytes that did not change are not read again; and
// passages whose text did not change keep their vectors, so an edit re-embeds only the
// passages of the sections it touched.
mod chunk;
mod layout;
mod loader;
pub mod meter;
mod note;
use key_reflow::html_align;
pub use chunk::{PageText, TextChar, chunk_pages, page_lines};
pub use layout::{Layout, LayoutBlock, LayoutPage, LayoutSentence, chunk_layout};
pub use key_store::note_links::{note_links, parse_href};
pub use loader::{Loader, wait_for_turn};
pub use note::chunk_note;

use key_embed::{Embedder, ModelDir};
use key_store::{
    ChunkInput, Evidence, EvidenceLine, EvidencePage, Identification, LinkedFile, Note, Source, Store, document_doi, plausible_title, push_title, tagged_values,
    title_candidates,
};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, VecDeque},
    io::Read,
    path::Path,
    sync::{
        Arc, Condvar, Mutex, OnceLock,
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    thread,
    time::{Duration, Instant},
};

pub type Result<T> = std::result::Result<T, String>;
use key_store::priority::{self, Class};

/// The class a document is indexed at: what the user opened or selected is foreground work,
/// rows on screen visible work, the rest background.
pub fn job_class(priority: Option<Priority>) -> Class {
    match priority {
        Some(Priority::Opened | Priority::Selected) => Class::Foreground,
        Some(Priority::Visible) => Class::Visible,
        None => Class::Background,
    }
}

/// A checkpoint for long steps of indexing (between pages): pauses background documents
/// while a user action runs.
pub fn checkpoint() {
    priority::yield_if_needed();
}

/// The longest a user action (not reading) holds one bulk embedding batch back.
const BULK_PRESSURE_WAIT: Duration = Duration::from_secs(2);

/// Bulk embedding's turn, before every batch it sends: none while the person scrolls, zooms
/// or types (the host's reading signal: the scheduler opens one-second slices in a long
/// scroll, so bulk work never starves), and briefly while a user action runs.
fn bulk_turn() {
    wait_for_turn(priority::reading, || priority::pressure_above(Class::Background), BULK_PRESSURE_WAIT, Duration::from_millis(20));
}

/// Page text for a PDF on disk. Implemented by the host, which owns PDFium.
/// `progress(done, total)` is called as pages are read.
pub trait PdfText: Send + Sync + 'static {
    fn pages(&self, path: &Path, hash: &str, progress: &dyn Fn(usize, usize)) -> Result<Vec<PageText>>;
    /// Layout analysis (blocks in reading order, Markdown), with the layout model when
    /// `model` is set. `None` when the host has none; errors fall back to `pages`.
    fn layout(&self, _path: &Path, _hash: &str, _model: bool) -> Result<Option<Layout>> {
        Ok(None)
    }
    /// `layout`, reporting `progress(phase, done, total)` per page as it goes: phase
    /// "layout" reads the page geometry, "layout-model" runs the layout model.
    fn layout_with_progress(&self, path: &Path, hash: &str, model: bool, _progress: &dyn Fn(&str, usize, usize)) -> Result<Option<Layout>> {
        self.layout(path, hash, model)
    }
    /// `layout_with_progress` for a job whose class can change while it runs: `class` says what
    /// it is now (the person opened another document: the analysis becomes background work,
    /// lowered and frozen while they read, without losing what it has done).
    fn layout_with_class(&self, path: &Path, hash: &str, model: bool, progress: &dyn Fn(&str, usize, usize), _class: &(dyn Fn() -> Class + Sync)) -> Result<Option<Layout>> {
        self.layout_with_progress(path, hash, model, progress)
    }
    /// Whether the layout model is on disk. When it is, bulk indexing reads PDFs without it
    /// first and the model refines them later; when it is not, `layout` with `model` set asks
    /// for it and reads the PDF without it meanwhile.
    fn layout_model_ready(&self) -> bool {
        false
    }
    /// The document information and the text of the first pages and the last, for
    /// identifying an added PDF. `None` when the host cannot read them.
    fn document_info(&self, _path: &Path) -> Result<Option<DocumentInfo>> {
        Ok(None)
    }
    /// A Word, OpenDocument or RTF document's text by heading (key-office-host's extraction).
    /// `None` when the host cannot read documents.
    fn document_text(&self, _path: &Path) -> Result<Option<DocumentText>> {
        Ok(None)
    }
}

/// A document's text by section, as `key-office-host --extract` prints it.
#[derive(Clone, Debug, Default, serde::Deserialize)]
#[serde(default)]
pub struct DocumentText {
    /// The document's title property (a deck without one says `null`).
    #[serde(deserialize_with = "null_as_empty")]
    pub title: String,
    pub sections: Vec<DocumentSection>,
}

fn null_as_empty<'de, D: serde::Deserializer<'de>>(d: D) -> std::result::Result<String, D::Error> {
    Ok(<Option<String> as serde::Deserialize>::deserialize(d)?.unwrap_or_default())
}

/// The text under one heading (the first section, before any heading, has no anchor), or one
/// slide of a deck (anchor `slide:<key>`, its title as the heading, its speaker notes).
#[derive(Clone, Debug, Default, serde::Deserialize)]
#[serde(default)]
pub struct DocumentSection {
    /// `heading:<slug>`, `slide:<key>`, or empty before the first heading.
    pub anchor: String,
    pub heading: String,
    pub level: u32,
    pub paragraphs: Vec<String>,
    /// A slide's speaker notes.
    pub notes: Vec<String>,
}

/// A document's passages: each heading (kind "heading", for the link picker), then its
/// paragraphs grouped as for text files, all carrying the heading's anchor in `section` so a
/// search hit opens the document there. A deck's slides are its sections: every slide is in the
/// picker (by its title, else "Slide n"), and its body and speaker notes are its passages.
pub fn chunk_document(document: &DocumentText) -> Vec<ChunkInput> {
    let mut out = Vec::new();
    let mut slides = 0;
    for section in &document.sections {
        let anchor = Some(section.anchor.clone()).filter(|a| !a.is_empty());
        let slide = section.anchor.starts_with("slide:");
        slides += usize::from(slide);
        let heading = section.heading.trim();
        let label = if heading.is_empty() && slide { format!("Slide {slides}") } else { heading.to_string() };
        if anchor.is_some() && !label.is_empty() {
            out.push(ChunkInput { text: label, kind: Some("heading".into()), section: anchor.clone(), ..Default::default() });
        }
        let text = section.paragraphs.iter().chain(&section.notes).map(|p| p.trim()).filter(|p| !p.is_empty()).collect::<Vec<_>>().join("\n\n");
        if text.is_empty() {
            continue;
        }
        let mut chunks = chunk_pages(&[PageText::plain(text.clone())]);
        // A short section is still found (passages of other files need some length).
        if chunks.is_empty() && text.chars().filter(|c| c.is_alphanumeric()).count() >= 3 {
            chunks.push(ChunkInput { text, ..Default::default() });
        }
        for mut chunk in chunks {
            chunk.kind = Some("paragraph".into());
            chunk.section = anchor.clone();
            out.push(chunk);
        }
    }
    out
}

/// What a PDF says about itself (see `PdfText::document_info`).
#[derive(Clone, Debug, Default)]
pub struct DocumentInfo {
    /// The document information title.
    pub title: Option<String>,
    /// All document information values.
    pub metadata: Vec<String>,
    /// The first two pages and the last.
    pub pages: Vec<PageText>,
    pub page_count: usize,
}

/// Why a source jumps the queue, strongest first.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Priority {
    Visible,
    Selected,
    Opened,
}
impl Priority {
    pub fn parse(reason: &str) -> Option<Self> {
        match reason {
            "visible" => Some(Self::Visible),
            "selected" => Some(Self::Selected),
            "opened" => Some(Self::Opened),
            _ => None,
        }
    }
    /// How long a request stays in force: rows scroll away, selections change.
    fn lifetime(self) -> Duration {
        Duration::from_secs(match self {
            Self::Visible => 120,
            Self::Selected => 600,
            Self::Opened => 3600,
        })
    }
}

/// One source moving through a stage.
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    pub id: String,
    pub title: String,
    pub kind: String,
    /// opening | identifying | analysing | reading | chunking | embedding
    pub stage: String,
    /// Pages read, or passages embedded, so far.
    pub done: u64,
    pub total: u64,
    pub priority: Option<Priority>,
    /// Within `analysing`: "layout" (page geometry) or "layout-model"; `done`/`total` are
    /// that pass's pages, and `step` of `steps` says which pass it is.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub phase: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub step: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub steps: Option<u8>,
}

/// What indexing is doing right now, for progress displays.
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Activity {
    pub paused: bool,
    /// Bulk indexing is held back by the power policy (on battery, Low Power Mode); what
    /// the user opens or selects is still indexed.
    pub held: bool,
    pub reading: Option<Job>,
    pub embedding: Option<Job>,
    pub up_next: Vec<Job>,
    /// Sources finished since indexing last went idle, and that batch's size.
    pub batch_done: u64,
    pub batch_total: u64,
    /// Recent average time per source, once a few have finished.
    pub seconds_per_source: Option<f64>,
    /// Passages waiting for vectors (indexed before the search model was ready).
    pub vectors_pending: u64,
}

#[derive(Default)]
struct Live {
    reading: Option<Job>,
    embedding: Option<Job>,
    batch_done: u64,
    finishes: VecDeque<Instant>,
}

#[derive(Default)]
struct Signal {
    wake: Mutex<bool>,
    condvar: Condvar,
}

/// One indexing worker per workspace store.
#[derive(Clone)]
pub struct Indexer {
    store: Store,
    models: ModelDir,
    /// The search model, loaded on a thread of its own (searches never wait for it).
    embedder: Arc<Loader<Embedder>>,
    /// A thread is bringing a lost search server back.
    reconnecting: Arc<AtomicBool>,
    signal: Arc<Signal>,
    paused: Arc<AtomicBool>,
    /// Held by the host's power policy: only prioritised sources are indexed.
    held: Arc<AtomicBool>,
    busy: Arc<AtomicBool>,
    finished: Arc<Mutex<Vec<String>>>,
    live: Arc<Mutex<Live>>,
    priorities: Arc<Mutex<HashMap<String, (Priority, Instant)>>>,
    /// Run the layout model during layout analysis (on by default).
    layout_model: Arc<AtomicBool>,
    /// Embed passages for semantic search (on by default). Off (`KEY_INDEX_EMBEDDINGS=0`),
    /// sources are still analysed and keyword-indexed, but no model is loaded or fetched.
    embeddings: Arc<AtomicBool>,
    /// Sources being indexed now, by either lane.
    working: Arc<Mutex<std::collections::HashSet<String>>>,
    /// The opened-document lane: a document the user opens while bulk indexing reads another
    /// one is indexed at once beside it instead of after it.
    opened_lane: Arc<AtomicBool>,
    pdf: Arc<Mutex<Option<Arc<dyn PdfText>>>>,
    /// Search was turned off: the workers end after the step they are on.
    stopped: Arc<AtomicBool>,
    /// Extra bulk readers running now (idle borrowing, `meter::width`).
    wide: Arc<std::sync::atomic::AtomicUsize>,
    /// Wakes the refinement lane (`refine_lane`), which waits apart from the bulk loop.
    refine_signal: Arc<Signal>,
    /// PDFs the layout model could not refine this session (not tried again until restart).
    refine_failed: Arc<Mutex<std::collections::HashSet<String>>>,
    /// When indexing started: bulk work waits `start_delay` after it, refinement `REFINE_AFTER`.
    started: Instant,
}

impl Indexer {
    pub fn start(store: Store, models: ModelDir, pdf: Arc<dyn PdfText>) -> Self {
        let indexer = Self {
            working: Arc::default(),
            opened_lane: Arc::default(),
            pdf: Arc::new(Mutex::new(Some(pdf.clone()))),
            store,
            models,
            embedder: Arc::default(),
            reconnecting: Arc::default(),
            signal: Arc::default(),
            paused: Arc::default(),
            held: Arc::default(),
            busy: Arc::default(),
            finished: Arc::default(),
            live: Arc::default(),
            priorities: Arc::default(),
            layout_model: Arc::new(AtomicBool::new(true)),
            embeddings: Arc::new(AtomicBool::new(std::env::var("KEY_INDEX_EMBEDDINGS").map_or(true, |v| v != "0"))),
            stopped: Arc::default(),
            wide: Arc::default(),
            refine_signal: Arc::default(),
            refine_failed: Arc::default(),
            started: Instant::now(),
        };
        let worker = indexer.clone();
        let refine_pdf = pdf.clone();
        thread::Builder::new()
            .name("key-index".into())
            .spawn(move || worker.run(pdf))
            .expect("spawn indexer");
        let refiner = indexer.clone();
        thread::Builder::new()
            .name("key-index-refine".into())
            .spawn(move || refiner.refine_lane(refine_pdf))
            .expect("spawn layout refinement");
        indexer
    }

    /// Ends indexing (Search turned off, or the host exiting): the workers stop after the step
    /// they are on, the search model is let go and its servers end. What was indexed stays.
    pub fn stop(&self) {
        self.stopped.store(true, Ordering::SeqCst);
        if self.paused.swap(false, Ordering::SeqCst) {
            meter::paused_changed(false);
        }
        self.wake();
        self.unload_embedder();
        key_embed::shutdown();
    }

    pub fn is_stopped(&self) -> bool {
        self.stopped.load(Ordering::SeqCst)
    }

    pub fn wake(&self) {
        for signal in [&self.signal, &self.refine_signal] {
            if let Ok(mut wake) = signal.wake.lock() {
                *wake = true;
                signal.condvar.notify_all();
            }
        }
    }
    pub fn set_paused(&self, paused: bool) {
        // Pausing also ends a background run of the layout model at once (meter).
        if self.paused.swap(paused, Ordering::SeqCst) != paused {
            meter::paused_changed(paused);
        }
        self.wake();
    }
    /// Whether layout analysis uses the layout model; applies to sources analysed from now on.
    pub fn set_layout_model(&self, enabled: bool) {
        self.layout_model.store(enabled, Ordering::SeqCst);
    }
    pub fn layout_model(&self) -> bool {
        self.layout_model.load(Ordering::SeqCst)
    }
    pub fn is_paused(&self) -> bool {
        self.paused.load(Ordering::SeqCst)
    }
    /// Holds back bulk indexing and back-fill (the power policy); sources the user opens,
    /// selects or has on screen are still indexed.
    pub fn set_held(&self, held: bool) {
        if self.held.swap(held, Ordering::SeqCst) != held {
            self.wake();
        }
    }
    pub fn is_held(&self) -> bool {
        self.held.load(Ordering::SeqCst)
    }
    pub fn is_busy(&self) -> bool {
        self.busy.load(Ordering::SeqCst)
    }

    /// Moves sources ahead in the queue. A stronger reason is never downgraded by a weaker one.
    pub fn prioritize(&self, ids: &[String], priority: Priority) {
        let Ok(mut wanted) = self.priorities.lock() else { return };
        let now = Instant::now();
        for id in ids {
            let entry = wanted.entry(id.clone()).or_insert((priority, now));
            if priority >= entry.0 || entry.1.elapsed() > entry.0.lifetime() {
                *entry = (priority, now);
            }
        }
        drop(wanted);
        self.wake();
        if priority == Priority::Opened {
            self.start_opened_lane();
        }
    }

    /// The person closed these documents: what they opened stops being theirs to wait for, so
    /// its work (a run of the layout model included) becomes background work, which the host
    /// ends while the Mac does not lend idle capacity. A selection or a visible row stays.
    pub fn closed(&self, ids: &[String]) {
        let Ok(mut wanted) = self.priorities.lock() else { return };
        for id in ids {
            if wanted.get(id).is_some_and(|(priority, _)| *priority == Priority::Opened) {
                wanted.remove(id);
            }
        }
    }

    /// Claims a source for indexing; false when a lane already has it.
    fn claim(&self, id: &str) -> bool {
        self.working.lock().map(|mut w| w.insert(id.to_string())).unwrap_or(false)
    }
    fn release(&self, id: &str) {
        if let Ok(mut working) = self.working.lock() {
            working.remove(id);
        }
    }
    fn working(&self) -> Vec<String> {
        self.working.lock().map(|w| w.iter().cloned().collect()).unwrap_or_default()
    }

    /// While bulk indexing is busy with another document, indexes the opened ones on a lane
    /// of their own at foreground priority (one lane at most).
    /// An opened PDF the fast pass read is refined by the layout model on this lane too, at
    /// once (whether or not bulk indexing is busy).
    fn start_opened_lane(&self) {
        let Some(pdf) = self.pdf.lock().ok().and_then(|p| p.clone()) else { return };
        if (!self.is_busy() && self.next_opened_refinement(pdf.as_ref()).is_none()) || self.is_paused() || self.opened_lane.swap(true, Ordering::SeqCst) {
            return;
        }
        let lane = self.clone();
        let spawned = thread::Builder::new().name("key-index-opened".into()).spawn(move || {
            priority::set_thread_class(Class::Foreground);
            let mut meter = meter::ThreadMeter::start();
            while let Some((id, refine)) = lane.next_opened(pdf.as_ref()) {
                meter.book();
                if refine {
                    lane.refine_one(&id, pdf.as_ref());
                } else if let Err(error) = lane.index(&id, pdf.as_ref()) {
                    let _ = lane.store.set_index_status(&id, "failed", Some(&error), 0, 0);
                }
                lane.release(&id);
                lane.wake();
            }
            lane.opened_lane.store(false, Ordering::SeqCst);
        });
        if spawned.is_err() {
            self.opened_lane.store(false, Ordering::SeqCst);
        }
    }

    /// The next opened source no lane has, claimed; `true` when it is a refinement.
    fn next_opened(&self, pdf: &dyn PdfText) -> Option<(String, bool)> {
        if let Some((id, _)) = self.queue(1, &self.working()).into_iter().find(|(_, p)| *p == Some(Priority::Opened)) {
            if self.claim(&id) {
                return Some((id, false));
            }
        }
        let id = self.next_opened_refinement(pdf)?;
        self.claim(&id).then_some((id, true))
    }

    /// An opened PDF (the newest first) the layout model has yet to refine, when it can. A
    /// long one (over `OPENED_REFINE_PAGES`) waits for the idle refinement instead: minutes of
    /// the model at the person's priority would cost more than its structure gives them now.
    fn next_opened_refinement(&self, pdf: &dyn PdfText) -> Option<String> {
        if !self.layout_model() || !pdf.layout_model_ready() {
            return None;
        }
        let working = self.working();
        let failed = self.refine_failed.lock().map(|f| f.clone()).unwrap_or_default();
        let mut opened: Vec<(String, Instant)> = self
            .priorities
            .lock()
            .ok()?
            .iter()
            .filter(|(id, (p, at))| *p == Priority::Opened && at.elapsed() <= p.lifetime() && !id.starts_with(FILE_PREFIX))
            .map(|(id, (_, at))| (id.clone(), *at))
            .collect();
        opened.sort_by(|a, b| b.1.cmp(&a.1));
        opened
            .into_iter()
            .map(|(id, _)| id)
            .find(|id| {
                !working.contains(id)
                    && !failed.contains(id)
                    && self.store.needs_refinement(id).unwrap_or(false)
                    && self.store.source(id).ok().flatten().and_then(|s| s.fields.get("pageCount").and_then(|v| v.as_u64())).is_some_and(|pages| pages <= OPENED_REFINE_PAGES)
            })
    }

    /// The stage `id` is in right now (reading before embedding), if it is being indexed.
    pub fn job(&self, id: &str) -> Option<Job> {
        let live = self.live.lock().ok()?;
        [&live.reading, &live.embedding].into_iter().flatten().find(|job| job.id == id).cloned()
    }

    pub fn activity(&self) -> Activity {
        let (reading, embedding, batch_done, seconds_per_source) = match self.live.lock() {
            Ok(live) => {
                let pace = (live.finishes.len() >= 3).then(|| {
                    let span = live.finishes.back().unwrap().duration_since(*live.finishes.front().unwrap());
                    span.as_secs_f64() / (live.finishes.len() - 1) as f64
                });
                (live.reading.clone(), live.embedding.clone(), live.batch_done, pace)
            }
            Err(_) => Default::default(),
        };
        let queued = self.store.index_queue_len().unwrap_or(0).max(0) as u64;
        let busy = [&reading, &embedding].into_iter().flatten().map(|j| j.id.as_str()).collect::<Vec<_>>();
        let up_next = self
            .queue(6, &busy.iter().map(|s| s.to_string()).collect::<Vec<_>>())
            .into_iter()
            .take(5)
            .filter_map(|(id, priority)| {
                let source = self.store.source(&id).ok()??;
                Some(Job { title: source.title().to_string(), kind: source.kind.clone(), stage: "queued".into(), priority, id, ..Default::default() })
            })
            .collect();
        Activity {
            paused: self.paused.load(Ordering::SeqCst),
            held: self.is_held(),
            reading,
            embedding,
            up_next,
            batch_done,
            batch_total: if queued > 0 { batch_done + queued } else { 0 },
            seconds_per_source,
            vectors_pending: self.store.unembedded_chunks().unwrap_or(0).max(0) as u64,
        }
    }

    /// The next source the bulk loop takes: held (on battery), only one the user asked for.
    fn next_source(&self, skip: &[String]) -> Option<String> {
        let held = self.is_held();
        self.queue(1, skip).into_iter().next().filter(|(_, p)| !held || p.is_some()).map(|(id, _)| id)
    }

    /// The next sources to index: requested ones first, then the store's order.
    fn queue(&self, limit: usize, skip: &[String]) -> Vec<(String, Option<Priority>)> {
        let mut out: Vec<(String, Option<Priority>)> = Vec::new();
        if let Ok(mut wanted) = self.priorities.lock() {
            wanted.retain(|_, (priority, at)| at.elapsed() <= priority.lifetime());
            let mut ranked: Vec<(String, Priority, Instant)> = wanted.iter().map(|(id, (p, at))| (id.clone(), *p, *at)).collect();
            ranked.sort_by(|a, b| b.1.cmp(&a.1).then(b.2.cmp(&a.2)));
            for (id, priority, _) in ranked {
                if out.len() == limit {
                    break;
                }
                if skip.contains(&id) || id.starts_with(FILE_PREFIX) {
                    continue;
                }
                match self.store.source(&id) {
                    Ok(Some(s)) if s.trashed_at.is_none() && matches!(s.index_status.as_str(), "pending" | "indexing") => {
                        if !settling(&s) {
                            out.push((id, Some(priority)))
                        }
                    }
                    // Already indexed (or gone): the request is spent.
                    _ => {
                        wanted.remove(&id);
                    }
                }
            }
        }
        if out.len() < limit {
            let rest = self.store.pending_sources(limit + skip.len() + out.len() + 8, false).unwrap_or_default();
            for id in rest {
                if out.len() == limit {
                    break;
                }
                if !skip.contains(&id) && !out.iter().any(|(o, _)| *o == id) && !self.store.source(&id).ok().flatten().is_some_and(|s| settling(&s)) {
                    out.push((id, None));
                }
            }
        }
        out
    }

    fn priority_of(&self, id: &str) -> Option<Priority> {
        self.priorities.lock().ok()?.get(id).map(|(p, _)| *p)
    }

    /// The class `id`'s work runs at now: foreground while it is the document the person opened
    /// last (or selected last, with nothing opened since), visible while its row is on screen,
    /// else background: they moved on, so its analysis and vectors give way like bulk work.
    pub fn current_class(&self, id: &str) -> Class {
        let Ok(wanted) = self.priorities.lock() else { return Class::Background };
        let Some(&(priority, at)) = wanted.get(id).filter(|(p, at)| at.elapsed() <= p.lifetime()) else { return Class::Background };
        let overtaken = |by: &[Priority]| {
            wanted.iter().any(|(other, (p, t))| other != id && !other.starts_with(FILE_PREFIX) && *t > at && by.contains(p) && t.elapsed() <= p.lifetime())
        };
        match priority {
            Priority::Opened if overtaken(&[Priority::Opened]) => Class::Background,
            Priority::Selected if overtaken(&[Priority::Opened, Priority::Selected]) => Class::Background,
            priority => job_class(Some(priority)),
        }
    }
    pub fn model_status(&self) -> key_embed::ModelStatus {
        self.models.status()
    }

    /// Whether the search model went unused for `key_embed::SEARCH_IDLE` (by any host), or is
    /// not loaded: what the ledger's idle unload waits for.
    pub fn embedder_idle(&self) -> bool {
        self.embedder.get().is_none_or(|e| e.idle_for(key_embed::SEARCH_IDLE))
    }

    /// Stops the search model (its files were removed); it starts again when next needed.
    pub fn unload_embedder(&self) {
        self.embedder.clear();
    }

    /// The loaded embedder, or `None` at once while it is not there yet: its loading starts
    /// (once the files exist) on a thread of its own, and the indexer wakes when it is ready.
    pub fn embedder(&self) -> Option<Arc<Embedder>> {
        if !self.embeddings.load(Ordering::SeqCst) {
            return None;
        }
        if !self.models.is_ready() {
            // First need: fetch the model in the background (if the user allows automatic
            // downloads); passages keep their place and get vectors once it is here.
            let signal = self.clone();
            self.models.request(false, Some(Box::new(move || {
                let _ = signal.embedder();
                signal.wake();
            })));
            return None;
        }
        if self.embedder.get().is_none() && !self.embedder.loading() {
            key_embed::trace("loading the search model");
        }
        let models = self.models.clone();
        let signal = self.clone();
        self.embedder.get_or_start(move || Embedder::load(&models), move || signal.wake())
    }

    /// Cuts a note into passages and records its links. Unchanged passages keep their
    /// vectors; the rest are embedded by the back-fill once the note settles.
    pub fn index_note(&self, note: &Note) -> Result<()> {
        let title = note.title.trim();
        let markdown = if title.is_empty() { note.body.clone() } else { format!("{title}\n\n{}", note.body) };
        self.store.replace_note_links(&note.id, note.updated_at, &note_links(&note.id, &note.body))?;
        self.store.replace_note_chunks(&note.id, note.updated_at, &chunk_note(&markdown))
    }

    /// Notes saved without passing through `index_note` (imports, older libraries).
    fn index_stale_notes(&self) {
        for note in self.store.stale_notes(50).unwrap_or_default() {
            if let Err(error) = self.index_note(&note) {
                eprintln!("Key note indexing for {}: {error}", note.id);
            }
        }
    }

    /// Reads a few changed files of indexed linked folders: opened ones first, then the most
    /// recently changed. Answers whether any were read, so the loop comes back for more.
    fn index_linked_files(&self, pdf: &dyn PdfText) -> bool {
        let wanted: Vec<String> = self
            .priorities
            .lock()
            .map(|p| p.keys().filter_map(|id| id.strip_prefix(FILE_PREFIX).map(String::from)).collect())
            .unwrap_or_default();
        let settled = key_store::now_ms() - DOCUMENT_SETTLE.as_millis() as i64;
        let files = self.store.stale_linked_files_settled(LINKED_FILES_PER_ROUND, &wanted, settled).unwrap_or_default();
        for file in &files {
            let job = Job { id: format!("{FILE_PREFIX}{}", file.id), title: file.name.clone(), kind: "file".into(), stage: "reading".into(), ..Default::default() };
            self.set_reading(Some(job));
            // A document saved again with the same bytes (or only touched) is still current.
            let hash = (file.kind == "document").then(|| file_hash(Path::new(&file.abs_path)).ok()).flatten();
            let unchanged = hash.as_deref().is_some_and(|hash| {
                file.indexed_hash.as_deref() == Some(hash) && self.store.mark_file_unchanged(&file.id, file.mtime, hash).unwrap_or(false)
            });
            if !unchanged {
                let (chunks, error) = match linked_chunks(file, pdf) {
                    Ok(chunks) => (chunks, None),
                    Err(error) => (Vec::new(), Some(error)),
                };
                if let Err(error) = self.store.replace_file_chunks_hashed(&file.id, file.mtime, hash.as_deref(), &chunks, error.as_deref()) {
                    eprintln!("Key linked file indexing for {}: {error}", file.abs_path);
                }
            }
            if let Ok(mut wanted) = self.priorities.lock() {
                wanted.remove(&format!("{FILE_PREFIX}{}", file.id));
            }
        }
        self.set_reading(None);
        !files.is_empty()
    }

    /// A person's query as a vector, or `None` at once when the model is not ready and after
    /// `key_embed::QUERY_TIMEOUT` when the server is slow: the search then goes by keywords,
    /// and the next one has vectors again.
    pub fn embed_query(&self, text: &str) -> Option<Vec<f32>> {
        let embedder = self.embedder()?;
        match embedder.embed_query_within(text, key_embed::QUERY_TIMEOUT) {
            Ok(vector) => Some(vector),
            Err(_) => {
                // The server may have gone (it exits with the host that started it, and stops
                // after `key_embed::SEARCH_IDLE` unused): bring it back.
                key_embed::trace("a query found no search server");
                self.reconnect(embedder);
                None
            }
        }
    }

    /// Brings the shared server back on a thread of its own, once at a time.
    fn reconnect(&self, embedder: Arc<Embedder>) {
        if self.reconnecting.swap(true, Ordering::SeqCst) {
            return;
        }
        let flag = self.reconnecting.clone();
        let spawned = thread::Builder::new().name("key-search-model".into()).spawn(move || {
            if let Err(error) = embedder.reconnect() {
                eprintln!("Key search model: {error}");
            }
            flag.store(false, Ordering::SeqCst);
        });
        if spawned.is_err() {
            self.reconnecting.store(false, Ordering::SeqCst);
        }
    }

    /// A search field got focus: the search model starts now (if it is not running), so the
    /// query typed next has vectors. Never waits; keyword results do not need it.
    pub fn warm_search_model(&self) {
        key_embed::trace("warm: a search field got focus");
        if let Some(embedder) = self.embedder() {
            self.reconnect(embedder);
        }
    }

    /// An idle round's wait, cut short to when the next edited document has settled
    /// ([`DOCUMENT_SETTLE`]), so an edit reaches search soon after the writing pauses.
    fn idle_wait(&self, longest: Duration) -> Duration {
        let now = key_store::now_ms();
        let settled = now - DOCUMENT_SETTLE.as_millis() as i64;
        match self.store.next_settling_document(settled) {
            Ok(Some(written)) => Duration::from_millis((written - settled).max(0) as u64 + 100).min(longest),
            _ => longest,
        }
    }

    fn wait(&self, timeout: Duration) {
        wait_on(&self.signal, timeout);
    }

    fn run(self, pdf: Arc<dyn PdfText>) {
        // The search model is not started here: a host may run only for a background sync. A
        // search field's focus (`warm_search_model`), a query or vector work starts it.
        // The app comes up first: bulk indexing starts a few seconds after it, unless the
        // person opens or selects something that is not indexed yet.
        let delay = start_delay();
        while self.started.elapsed() < delay && !self.is_stopped() && !self.has_urgent_work() {
            self.wait(delay.saturating_sub(self.started.elapsed()));
        }
        // Two stages: extraction of the next documents overlaps embedding of the current one.
        let (sender, receiver) = mpsc::sync_channel::<Prepared>(2);
        let embedding = self.clone();
        thread::Builder::new()
            .name("key-embed".into())
            .spawn(move || embedding.embed_stage(receiver))
            .expect("spawn embedder");
        let mut in_flight: Vec<String> = Vec::new();
        let mut meter = meter::ThreadMeter::start();
        loop {
            meter.book();
            if self.is_stopped() {
                return;
            }
            // Between documents: bulk indexing makes way for what the user is doing.
            priority::set_thread_class(Class::Background);
            priority::yield_if_needed();
            if self.paused.load(Ordering::SeqCst) {
                self.wait(Duration::from_secs(30));
                continue;
            }
            if let Ok(done) = self.finished.lock().map(|mut done| std::mem::take(&mut *done)) {
                in_flight.retain(|id| !done.contains(id));
            }
            let held = self.is_held();
            self.index_stale_notes();
            // A library from before the keyword index's stems gets them a batch per round.
            let stemming = !held
                && !self.store.backfill_stems(STEM_BATCH).unwrap_or_else(|error| {
                    eprintln!("Key stem index: {error}");
                    true
                });
            let read_files = (!held && self.index_linked_files(pdf.as_ref())) || stemming;
            let mut skip = self.working();
            skip.extend(in_flight.iter().cloned());
            let next = self.next_source(&skip);
            if next.as_ref().is_some_and(|id| !self.claim(id)) {
                continue;
            }
            let Some(id) = next else {
                if read_files {
                    continue;
                }
                if in_flight.is_empty() {
                    self.busy.store(false, Ordering::SeqCst);
                    if let Ok(mut live) = self.live.lock() {
                        *live = Live::default();
                    }
                    // The bulk embedding server goes once it has been idle a minute, the shared
                    // search server after `SEARCH_IDLE` without queries or work from any host.
                    if let Some(embedder) = self.embedder.get() {
                        embedder.stop_bulk_server_if_idle(Duration::from_secs(60));
                        embedder.stop_server_if_idle(key_embed::SEARCH_IDLE);
                    }
                    // Idle: older PDFs are identified in the background (this thread is at
                    // background class), one at a time with a pause between, so anything new
                    // or wanted goes first.
                    let started = Instant::now();
                    if !held && self.backfill_identify(pdf.as_ref()) {
                        self.wait(backfill_pause(started.elapsed()));
                        continue;
                    }
                }
                // While a model server of this host runs, the round comes back sooner, so the
                // server stops close to its idle time rather than up to a minute after.
                let serving = self.embedder.get().is_some_and(|e| e.has_bulk_server() || e.has_own_server());
                self.wait(self.idle_wait(Duration::from_secs(if !in_flight.is_empty() { 2 } else if serving { 15 } else { 60 })));
                continue;
            };
            self.busy.store(true, Ordering::SeqCst);
            // Bulk references without a file (all that is left once the files are read): their
            // abstracts go in batches, one transaction each, not one source at a time.
            if self.priority_of(&id).is_none() && self.store.source(&id).ok().flatten().is_some_and(|s| s.file_path().is_none()) {
                self.release(&id);
                match self.store.index_metadata_only(METADATA_BATCH, &skip) {
                    Ok(done) => {
                        if let Ok(mut live) = self.live.lock() {
                            live.batch_done += done as u64;
                        }
                        if done > 0 {
                            continue;
                        }
                    }
                    Err(error) => eprintln!("Key indexing of references: {error}"),
                }
                if !self.claim(&id) {
                    continue;
                }
            }
            // While the Mac lends spare capacity, more documents are read beside this one.
            if !held {
                self.widen(&sender, &pdf);
            }
            // The document the user opened is read as foreground work (its layout helper too).
            priority::set_thread_class(job_class(self.priority_of(&id)));
            match self.prepare(&id, pdf.as_ref()) {
                Ok(Some(prepared)) => {
                    in_flight.push(id);
                    if sender.send(prepared).is_err() {
                        return;
                    }
                }
                Ok(None) => self.release(&id),
                Err(error) => {
                    let _ = self.store.set_index_status(&id, "failed", Some(&error), 0, 0);
                    self.release(&id);
                }
            }
        }
    }

    /// Starts extra bulk readers up to the width idle borrowing lends (`meter::width`). Each
    /// reads one document at a time at background class and ends when the width shrinks,
    /// indexing is paused, held or stopped, or nothing is left to read.
    fn widen(&self, sender: &mpsc::SyncSender<Prepared>, pdf: &Arc<dyn PdfText>) {
        let width = meter::width();
        while self.wide.load(Ordering::SeqCst) + 1 < width {
            let slot = self.wide.fetch_add(1, Ordering::SeqCst) + 1;
            let (reader, sender, pdf) = (self.clone(), sender.clone(), pdf.clone());
            let spawned = thread::Builder::new().name(format!("key-index-wide-{slot}")).spawn(move || {
                let mut meter = meter::ThreadMeter::start();
                loop {
                    meter.book();
                    priority::set_thread_class(Class::Background);
                    priority::yield_if_needed();
                    if reader.is_stopped() || reader.is_paused() || reader.is_held() || meter::width() <= slot {
                        break;
                    }
                    let Some(id) = reader.next_source(&reader.working()) else { break };
                    if !reader.claim(&id) {
                        continue;
                    }
                    priority::set_thread_class(job_class(reader.priority_of(&id)));
                    match reader.prepare(&id, pdf.as_ref()) {
                        Ok(Some(prepared)) => {
                            if sender.send(prepared).is_err() {
                                break;
                            }
                        }
                        Ok(None) => reader.release(&id),
                        Err(error) => {
                            let _ = reader.store.set_index_status(&id, "failed", Some(&error), 0, 0);
                            reader.release(&id);
                        }
                    }
                }
                reader.wide.fetch_sub(1, Ordering::SeqCst);
            });
            if spawned.is_err() {
                self.wide.fetch_sub(1, Ordering::SeqCst);
                return;
            }
        }
    }

    /// Extra bulk readers running now.
    pub fn wide_readers(&self) -> usize {
        self.wide.load(Ordering::SeqCst)
    }

    /// Something the person opened or selected waits for indexing.
    fn has_urgent_work(&self) -> bool {
        self.queue(1, &[]).first().is_some_and(|(_, p)| matches!(p, Some(Priority::Opened | Priority::Selected)))
    }

    /// Whether background refinement may run now: the layout model is on and on disk, bulk
    /// indexing has nothing left, the app has been up a while, and (unless `KEY_LAYOUT_REFINE`
    /// says `always` or `off`) the Mac lends idle capacity.
    fn may_refine(&self, pdf: &dyn PdfText) -> bool {
        let mode = std::env::var("KEY_LAYOUT_REFINE").unwrap_or_default();
        if mode == "off" || self.is_stopped() || self.is_paused() || self.is_held() || !self.layout_model() {
            return false;
        }
        if self.started.elapsed() < refine_after() || !meter::background_model_allowed() {
            return false;
        }
        !self.is_busy() && self.next_source(&self.working()).is_none() && pdf.layout_model_ready()
    }

    /// The layout model's refinement of PDFs the fast pass read, one at a time at background
    /// class (its helper lowered and frozen while the person reads), fewest pages first. It
    /// waits while bulk indexing has work, and runs only while the Mac lends idle capacity, so
    /// the model's memory is held only while it works and never while the person does.
    fn refine_lane(self, pdf: Arc<dyn PdfText>) {
        let mut meter = meter::ThreadMeter::start();
        loop {
            meter.book();
            priority::set_thread_class(Class::Background);
            if self.is_stopped() {
                return;
            }
            let next = if self.may_refine(pdf.as_ref()) { self.next_refinement() } else { None };
            let Some(id) = next else {
                wait_on(&self.refine_signal, Duration::from_secs(15));
                continue;
            };
            if !self.claim(&id) {
                continue;
            }
            priority::yield_if_needed();
            self.refine_one(&id, pdf.as_ref());
            self.release(&id);
            self.wake();
        }
    }

    /// The next PDF to refine no lane has and that did not fail this session.
    fn next_refinement(&self) -> Option<String> {
        let working = self.working();
        let failed = self.refine_failed.lock().map(|f| f.clone()).unwrap_or_default();
        self.store
            .sources_to_refine(working.len() + failed.len() + 4)
            .unwrap_or_default()
            .into_iter()
            .find(|id| !working.contains(id) && !failed.contains(id))
    }

    /// Refines one PDF; a failure is remembered so it is not tried again this session (its
    /// fast-pass passages stay).
    fn refine_one(&self, id: &str, pdf: &dyn PdfText) {
        if let Err(error) = self.refine(id, pdf) {
            // Put off (the person came back, indexing was paused): tried again later, not failed.
            if error.to_string().contains(meter::PUT_OFF) {
                return;
            }
            eprintln!("Key layout refinement for {id}: {error}");
            if let Ok(mut failed) = self.refine_failed.lock() {
                failed.insert(id.to_string());
            }
        }
    }

    /// The layout model's reading of a PDF the fast pass read: its passages, structure and
    /// Markdown are replaced; passages kept word for word keep their vectors (the rest get
    /// theirs from the back-fill); its references stay unless its bibliography reads differently.
    fn refine(&self, id: &str, pdf: &dyn PdfText) -> Result<()> {
        let Some(source) = self.store.source(id)? else { return Ok(()) };
        if !self.store.needs_refinement(id)? {
            return Ok(());
        }
        let path = source.file_path().filter(|p| p.is_file()).ok_or("the file is missing")?;
        let hash = file_hash(&path)?;
        if source.file_hash() != Some(hash.as_str()) {
            return Err("the file changed since it was read".into());
        }
        let class = || self.current_class(id);
        // What the person opened shows its progress; idle refinement stays out of the way.
        let shown = class() < Class::Background;
        let job = Job { id: id.to_string(), title: source.title().to_string(), kind: source.kind.clone(), stage: "analysing".into(), priority: self.priority_of(id), ..Default::default() };
        let progress = |phase: &str, done: usize, total: usize| {
            if shown {
                self.set_reading(Some(Job { done: done as u64, total: total as u64, phase: Some(phase.to_string()), step: Some(1), steps: Some(1), ..job.clone() }));
            }
        };
        let layout = pdf.layout_with_class(&path, &hash, true, &progress, &class);
        if shown {
            self.set_reading(None);
        }
        // Read without the model instead: the person moved on while it ran and the host put the
        // model off (`layout_helper`); it is refined later, not failed.
        let layout = layout?.filter(|l| l.engine != "layout").ok_or(meter::PUT_OFF)?;
        // Another reading may have replaced the fast pass meanwhile (the file was read again).
        if !self.store.needs_refinement(id)? {
            return Ok(());
        }
        let body = with_recognised(&self.store, &hash, chunk_layout(&layout.blocks))?;
        let status = if body.is_empty() { "no_text" } else { "ready" };
        let mut chunks: Vec<ChunkInput> = abstract_chunk(&source).into_iter().chain(body).collect();
        let vectors = self.store.chunk_vectors_by_text(id)?;
        for chunk in &mut chunks {
            chunk.embedding = vectors.get(&chunk.text).cloned();
        }
        let before = self.store.structure(id)?.and_then(|s| serde_json::from_str::<Layout>(&s.layout).ok());
        let same_references = before.is_some_and(|b| reference_text(&b.blocks) == reference_text(&layout.blocks));
        self.store.replace_chunks(id, &chunks)?;
        self.store.set_structure(id, &hash, &layout.engine, &serde_json::to_string(&layout).map_err(|e| e.to_string())?)?;
        self.fill_from_first_page(id);
        if let Err(error) = html_align::apply_html_hint(&self.store, id) {
            eprintln!("Key: the web page could not be aligned to the PDF of {id}: {error}");
        }
        if same_references {
            self.store.set_analysis_keeping_references(id, &layout.engine, Some(&layout.markdown))?;
        } else {
            self.store.set_analysis(id, &layout.engine, Some(&layout.markdown), status == "ready")?;
        }
        self.store.set_index_status(id, status, None, chunks.len() as i64, chunks.len() as i64)
    }

    fn embed_stage(self, receiver: mpsc::Receiver<Prepared>) {
        priority::set_thread_class(Class::Background);
        let mut meter = meter::ThreadMeter::start();
        loop {
            meter.book();
            match receiver.recv_timeout(Duration::from_secs(3)) {
                Ok(prepared) => self.embed_prepared(prepared),
                Err(mpsc::RecvTimeoutError::Timeout) => {}
                Err(mpsc::RecvTimeoutError::Disconnected) => return,
            }
            // The vector lane: passages without vectors get theirs in batches. It runs beside
            // bulk reading too (one request in flight while text is read, so the reader keeps
            // its pace and the GPU does not sit idle through it); documents the reader prepares
            // meanwhile are taken in turn, and one the person opened stops the lane and goes
            // first.
            while self.lane_open() && self.backfill_vectors(&receiver) {}
            if self.is_stopped() {
                return;
            }
        }
    }

    fn finish(&self, id: String) {
        if let Ok(mut live) = self.live.lock() {
            live.batch_done += 1;
            live.finishes.push_back(Instant::now());
            while live.finishes.len() > 20 {
                live.finishes.pop_front();
            }
        }
        self.release(&id);
        if let Ok(mut done) = self.finished.lock() {
            done.push(id);
        }
        self.wake();
    }

    fn set_reading(&self, job: Option<Job>) {
        if let Ok(mut live) = self.live.lock() {
            live.reading = job;
        }
    }

    fn embed_prepared(&self, prepared: Prepared) {
        let id = prepared.id.clone();
        if let Err(error) = self.embed(prepared) {
            let _ = self.store.set_index_status(&id, "failed", Some(&error), 0, 0);
        }
        self.finish(id);
    }

    /// Whether the vector lane may go on: not stopped, paused or held. Text still to read
    /// (`is_busy`) narrows it to one request in flight (`lane_depth_reading`).
    fn lane_open(&self) -> bool {
        !self.is_stopped() && !self.paused.load(Ordering::SeqCst) && !self.is_held() && (lane_depth_reading() > 0 || !self.is_busy())
    }

    /// The vector lane: passages without vectors (bulk-indexed sources, or any indexed before
    /// the model was ready) get theirs at background class through the bulk server, in one
    /// pass over what waits. `LANE_DEPTH` requests are in flight, so the model never sits idle
    /// while a batch is read, a reply is parsed or vectors are stored: each request reads its
    /// own next batch (past the last one taken, so nothing is read twice) and the vectors are
    /// written by this thread, `LANE_WRITE` to a transaction. Every request still waits for
    /// its turn (`bulk_turn`); while text is read only one is in flight (`lane_depth_reading`),
    /// and no new one starts once the lane must stop: on pause or hold, or when a document the person opened is ready to embed
    /// (it goes first). Answers whether it should run again at once.
    fn backfill_vectors(&self, receiver: &mpsc::Receiver<Prepared>) -> bool {
        // Nothing waits for a vector: the model is not asked for (it may have stopped unused).
        let Ok(first) = self.store.chunks_without_vectors_after(0, LANE_BATCH) else { return false };
        if first.is_empty() {
            return false;
        }
        // Not up yet: its loading started, and the next quiet round asks again.
        let Some(embedder) = self.embedder() else { return false };
        struct Shared {
            /// The next batch to embed (the first is read above) and the last passage taken.
            next: Option<Vec<(i64, String, String)>>,
            after: i64,
            failed: bool,
        }
        let after = first.last().map_or(0, |(id, _, _)| *id);
        let shared = Mutex::new(Shared { next: Some(first), after, failed: false });
        let halt = AtomicBool::new(false);
        let (results, done) = mpsc::channel::<Vec<(i64, Vec<f32>)>>();
        let mut pending: Vec<(i64, Vec<f32>)> = Vec::new();
        let mut written = 0usize;
        let mut prepared: Option<Prepared> = None;
        let write = |pending: &mut Vec<(i64, Vec<f32>)>| -> bool {
            if pending.is_empty() {
                return true;
            }
            let result = self.store.set_chunk_vectors(pending);
            pending.clear();
            if let Err(error) = &result {
                eprintln!("Key embedding: storing vectors: {error}");
            }
            result.is_ok()
        };
        let take = || -> Option<Vec<(i64, String, String)>> {
            let mut shared = shared.lock().ok()?;
            if shared.failed || halt.load(Ordering::SeqCst) {
                return None;
            }
            if let Some(rows) = shared.next.take() {
                return Some(rows);
            }
            let rows = self.store.chunks_without_vectors_after(shared.after, LANE_BATCH).ok().filter(|rows| !rows.is_empty())?;
            shared.after = rows.last().map_or(shared.after, |(id, _, _)| *id);
            Some(rows)
        };
        thread::scope(|scope| {
            for lane in 0..LANE_DEPTH {
                let (results, take, shared, halt, embedder) = (results.clone(), &take, &shared, &halt, &embedder);
                scope.spawn(move || {
                    priority::set_thread_class(Class::Background);
                    let mut meter = meter::ThreadMeter::start();
                    loop {
                        // While text is read, only the first request runs.
                        while lane >= lane_depth_reading() && self.is_busy() && !halt.load(Ordering::SeqCst) {
                            thread::sleep(Duration::from_millis(250));
                        }
                        let Some(rows) = take() else { break };
                        let items: Vec<(&str, &str)> = rows.iter().map(|(_, title, text)| (title.as_str(), text.as_str())).collect();
                        let sent = Instant::now();
                        let embedded = embedder.embed_bulk_gated(&items, &bulk_turn);
                        let took = sent.elapsed();
                        match embedded {
                            Ok(vectors) => {
                                if results.send(rows.iter().map(|(id, _, _)| *id).zip(vectors).collect()).is_err() {
                                    break;
                                }
                            }
                            Err(error) => {
                                eprintln!("Key embedding: {error}");
                                if let Ok(mut shared) = shared.lock() {
                                    shared.failed = true;
                                }
                                halt.store(true, Ordering::SeqCst);
                                break;
                            }
                        }
                        // While text is read, a pause half as long as the request after each one:
                        // the lane takes about two thirds of the GPU's time and the reader keeps its pace.
                        if self.is_busy() {
                            let until = Instant::now() + (took / 2).min(Duration::from_secs(1));
                            while Instant::now() < until && !halt.load(Ordering::SeqCst) {
                                thread::sleep(Duration::from_millis(20).min(until.saturating_duration_since(Instant::now())));
                            }
                        }
                        meter.book();
                    }
                });
            }
            drop(results);
            loop {
                // Short while text is read: the reader's hand-off holds two documents.
                let tick = if self.is_busy() { 40 } else { 250 };
                match done.recv_timeout(Duration::from_millis(tick)) {
                    Ok(vectors) => {
                        written += vectors.len();
                        pending.extend(vectors);
                        if pending.len() >= LANE_WRITE && !write(&mut pending) {
                            halt.store(true, Ordering::SeqCst);
                        }
                    }
                    Err(mpsc::RecvTimeoutError::Timeout) => {}
                    Err(mpsc::RecvTimeoutError::Disconnected) => break,
                }
                if !halt.load(Ordering::SeqCst) && !self.lane_open() {
                    halt.store(true, Ordering::SeqCst);
                }
                // Documents the reader prepared: one read in bulk is marked indexed here (its
                // passages join this lane's queue). One the person opened: the lane winds down
                // (the requests in flight finish) and it is embedded next.
                while prepared.is_none() {
                    let Ok(next) = receiver.try_recv() else { break };
                    if self.current_class(&next.id) > Class::Foreground {
                        self.embed_prepared(next);
                    } else {
                        prepared = Some(next);
                        halt.store(true, Ordering::SeqCst);
                    }
                }
            }
        });
        let stored = write(&mut pending);
        let opened = prepared.is_some();
        if let Some(prepared) = prepared {
            let id = prepared.id.clone();
            if let Err(error) = self.embed(prepared) {
                let _ = self.store.set_index_status(&id, "failed", Some(&error), 0, 0);
            }
            self.finish(id);
        }
        let failed = shared.lock().map_or(true, |s| s.failed);
        if written > 0 || failed {
            key_embed::trace(&format!("vector lane: {written} vectors{}", if failed { ", stopped on an error" } else { "" }));
        }
        stored && !failed && (written > 0 || opened)
    }

    /// Indexes one source synchronously (both stages).
    pub fn index(&self, id: &str, pdf: &dyn PdfText) -> Result<()> {
        match self.prepare(id, pdf)? {
            Some(prepared) => self.embed(prepared),
            None => Ok(()),
        }
    }

    /// Stage one: hash, extract and chunk. Chunks are saved so keyword search works at once.
    fn prepare(&self, id: &str, pdf: &dyn PdfText) -> Result<Option<Prepared>> {
        let result = self.prepare_inner(id, pdf);
        self.set_reading(None);
        result
    }

    fn prepare_inner(&self, id: &str, pdf: &dyn PdfText) -> Result<Option<Prepared>> {
        let Some(source) = self.store.source(id)? else { return Ok(None) };
        self.store.set_index_status(id, "indexing", None, 0, 0)?;
        let job = Job {
            id: id.to_string(),
            title: source.title().to_string(),
            kind: source.kind.clone(),
            stage: "opening".into(),
            priority: self.priority_of(id),
            ..Default::default()
        };
        self.set_reading(Some(job.clone()));
        let mut chunks = abstract_chunk(&source).into_iter().collect::<Vec<_>>();
        let mut status = "ready";
        let mut analysis = None;
        if let Some(path) = source.file_path() {
            if !path.is_file() {
                self.store.replace_chunks(id, &chunks)?;
                self.store.set_index_status(id, "missing", Some("The linked file was moved or deleted"), 0, 0)?;
                return Ok(None);
            }
            let hash = file_hash(&path)?;
            // An added PDF that carries the DOI of a reference already in the library joins
            // it; that reference is indexed next in its place.
            if source.kind == "pdf" && self.identify(&source, &path, &hash, pdf, &job)? {
                return Ok(None);
            }
            let mut patch = serde_json::Map::new();
            if source.file_hash() != Some(hash.as_str()) {
                patch.insert("fileHash".into(), serde_json::Value::from(hash.clone()));
                // A document edited in Key (or elsewhere) changes size with its content.
                if let Ok(meta) = std::fs::metadata(&path) {
                    patch.insert("fileSize".into(), serde_json::Value::from(meta.len()));
                }
            }
            // PDFs go through layout analysis (reading order, sections, no page furniture);
            // plain PDF text is the fallback when it is unavailable or fails.
            let mut analysed = None;
            // The same file analysed elsewhere already (a web PDF read before it was added).
            let carried = if source.kind == "pdf" { self.store.take_carried_analysis(&hash)? } else { None };
            if carried.is_none() && source.kind == "pdf" {
                self.set_reading(Some(Job { stage: "analysing".into(), ..job.clone() }));
                // Bulk work reads without the layout model first (fast, small); the model
                // refines it later (`refine_lane`). What the person opened, selected or has on
                // screen gets the model at once. Without the model on disk, asking for it
                // fetches it and reads the PDF without it meanwhile.
                let model = self.layout_model() && (self.current_class(id) < Class::Background || !pdf.layout_model_ready());
                let steps = if model { 2 } else { 1 };
                let class = || self.current_class(id);
                let progress = |phase: &str, done: usize, total: usize| {
                    // The layout model runs first (its memory is freed before the pages are read).
                    let step = if phase == "layout-model" || steps == 1 { 1 } else { 2 };
                    self.set_reading(Some(Job {
                        stage: "analysing".into(),
                        done: done as u64,
                        total: total as u64,
                        phase: Some(phase.to_string()),
                        step: Some(step),
                        steps: Some(steps.max(step)),
                        ..job.clone()
                    }))
                };
                match pdf.layout_with_class(&path, &hash, model, &progress, &class) {
                    Ok(layout) => analysed = layout,
                    Err(error) => eprintln!("Key layout analysis for {id} fell back to PDF text: {error}"),
                }
            }
            if let Some(layout) = &analysed {
                self.identify_by_heading(&source, &hash, layout)?;
            }
            // The structure stays for reading mode (reflow.rs); a fresh read without it drops an old one.
            // A carried-over analysis brings the structure the scratch library stored with it.
            if let Some((engine, layout)) = if carried.is_some() { self.store.take_carried_structure(&hash)? } else { None } {
                self.store.set_structure(id, &hash, &engine, &layout)?;
            }
            if source.kind == "pdf" && carried.is_none() {
                match &analysed {
                    Some(layout) => self.store.set_structure(id, &hash, &layout.engine, &serde_json::to_string(layout).map_err(|e| e.to_string())?)?,
                    None => self.store.clear_structure(id)?,
                }
            }
            // The publisher's page Find PDF landed on, waiting for this PDF: its structure folds in.
            if source.kind == "pdf" {
                self.fill_from_first_page(id);
                if let Err(error) = html_align::apply_html_hint(&self.store, id) {
                    eprintln!("Key: the web page could not be aligned to the PDF of {id}: {error}");
                }
            }
            let (body, page_count, engine, markdown) = match (carried, analysed) {
                (Some(carried), _) => {
                    let pages = carried.page_count.unwrap_or_else(|| carried.chunks.iter().filter_map(|c| c.page).max().map_or(0, |p| p + 1)) as usize;
                    (carried.chunks, pages, carried.engine, carried.markdown)
                }
                (None, Some(layout)) => {
                    self.set_reading(Some(Job { stage: "chunking".into(), done: layout.page_count as u64, total: layout.page_count as u64, ..job.clone() }));
                    (chunk_layout(&layout.blocks), layout.page_count, layout.engine, Some(layout.markdown))
                }
                // A Word, OpenDocument or RTF file of the library: by heading, like a document
                // of a linked folder, so a hit or a link opens it at its section.
                (None, None) if is_document_source(&source, &path) => {
                    let body = match pdf.document_text(&path)? {
                        Some(document) => chunk_document(&document),
                        None => return Err("Documents can't be read by this copy of Key".into()),
                    };
                    self.set_reading(Some(Job { stage: "chunking".into(), done: 1, total: 1, ..job.clone() }));
                    (body, 0, "document".to_string(), None)
                }
                // An EPUB book: its chapters as org.key.epub read them (key_store::extracted), by
                // section like a document; none until the plugin has read the file, which then
                // has it indexed again.
                (None, None) if source.kind == "epub" => {
                    let body = match self.store.extracted_text(&hash)? {
                        Some((_, document)) => chunk_document(&serde_json::from_value(document).map_err(|e| e.to_string())?),
                        None => Vec::new(),
                    };
                    (body, 0, "epub".to_string(), None)
                }
                (None, None) => {
                    let pages = match source.kind.as_str() {
                        "pdf" => pdf.pages(&path, &hash, &|done, total| {
                            self.set_reading(Some(Job { stage: "reading".into(), done: done as u64, total: total as u64, ..job.clone() }))
                        })?,
                        "web" | "file" if is_text_like(&path, source.field("mime")) => vec![PageText::plain(read_text(&path)?)],
                        _ => Vec::new(),
                    };
                    self.set_reading(Some(Job { stage: "chunking".into(), done: pages.len() as u64, total: pages.len() as u64, ..job.clone() }));
                    let engine = if source.kind == "pdf" { "pdfium" } else { "text" };
                    (chunk_pages(&pages), pages.len(), engine.to_string(), None)
                }
            };
            // A scanned PDF's pages: the text OCR recognised in them (key_store::ocr).
            let body = if source.kind == "pdf" { with_recognised(&self.store, &hash, body)? } else { body };
            if source.kind == "pdf" {
                patch.insert("pageCount".into(), serde_json::Value::from(page_count));
            }
            if !patch.is_empty() {
                self.store.update_source(id, &patch)?;
            }
            if body.is_empty() && (matches!(source.kind.as_str(), "pdf" | "web") || is_document_source(&source, &path)) {
                status = "no_text";
            }
            chunks.extend(body);
            analysis = Some((engine, markdown, source.kind == "pdf"));
        }
        self.store.replace_chunks(id, &chunks)?;
        // A saved web page's references come from its HTML (the shell stores them as "html"):
        // indexing its text again keeps them.
        let html_references = source.kind == "web" && self.store.analysis(id)?.is_some_and(|a| a.engine == "html");
        if let Some((engine, markdown, references)) = analysis.filter(|_| !html_references) {
            self.store.set_analysis(id, &engine, markdown.as_deref(), references && status == "ready")?;
        }
        self.store.set_index_status(id, "indexing", None, 0, chunks.len() as i64)?;
        Ok(Some(Prepared { id: id.to_string(), title: source.title().to_string(), kind: source.kind.clone(), chunks, status }))
    }

    /// Identifies an added PDF once per file (see key_store::identify): a DOI it carries is
    /// attached (which queues the metadata lookup), or the PDF joins a metadata-only source
    /// with that DOI (answers true); without one, the titles to search for are kept and a
    /// title lookup is queued when the source has little metadata of its own.
    fn identify(&self, source: &Source, path: &Path, hash: &str, pdf: &dyn PdfText, job: &Job) -> Result<bool> {
        let known = ["doi", "pmid", "openalexId"].iter().any(|f| source.field(f).is_some_and(|v| !v.trim().is_empty()));
        let mut record = self.store.identification(&source.id)?.unwrap_or_default();
        if known || record.hash.as_deref() == Some(hash) {
            return Ok(false);
        }
        self.set_reading(Some(Job { stage: "identifying".into(), ..job.clone() }));
        let info = match pdf.document_info(path) {
            Ok(Some(info)) => info,
            Ok(None) => return Ok(false),
            Err(error) => {
                eprintln!("Key identification of {}: {error}", source.id);
                return Ok(false);
            }
        };
        let pages: Vec<EvidencePage> = info
            .pages
            .iter()
            .enumerate()
            .map(|(order, page)| EvidencePage {
                index: page.page.map_or(order, |p| p.max(0) as usize),
                lines: page_lines(page).into_iter().map(|(text, size)| EvidenceLine { text, size }).collect(),
            })
            .collect();
        let evidence = Evidence { tagged: tagged_values(&head_and_tail(path)), metadata: info.metadata, title: info.title, pages, page_count: info.page_count };
        record.hash = Some(hash.to_string());
        record.first_page = evidence.pages.iter().find(|p| p.index == 0).map(|p| p.text().chars().take(4000).collect());
        match document_doi(&evidence) {
            Some(found) => {
                record.via = Some(found.via.to_string());
                record.doi = Some(found.doi.clone());
                record.alternates = found.alternates;
                record.titles.clear();
                self.store.set_identification(&source.id, &record)?;
                if let Some(reference) = self.store.file_less_source_for(&source.id, None, Some(&found.doi))? {
                    self.store.adopt_file(&reference, &source.id)?;
                    return Ok(true);
                }
                let mut patch = serde_json::Map::new();
                patch.insert("doi".into(), serde_json::Value::from(found.doi));
                self.store.update_source(&source.id, &patch)?;
            }
            None => {
                record.titles = title_candidates(&evidence, record.placeholder.as_deref());
                self.store.set_identification(&source.id, &record)?;
                if !record.titles.is_empty() && thin(source, &record) {
                    self.store.queue_lookup(&source.id)?;
                }
            }
        }
        Ok(false)
    }

    /// The background pass over PDFs in the library from before they were identified on
    /// arrival (or never matched): identifies one (as `identify` does for an added PDF) and
    /// queues a background lookup by its DOI or titles, behind every other lookup. Answers
    /// whether one was taken.
    fn backfill_identify(&self, pdf: &dyn PdfText) -> bool {
        let Ok(Some(id)) = self.store.next_backfill_identification() else { return false };
        if let Err(error) = self.backfill_one(&id, pdf) {
            eprintln!("Key identification backfill of {id}: {error}");
        }
        self.set_reading(None);
        // Marked whatever happened, so a file that cannot be read is not taken again.
        if self.store.source(&id).ok().flatten().is_some() {
            let _ = self.store.mark_backfilled(&id);
        }
        true
    }

    fn backfill_one(&self, id: &str, pdf: &dyn PdfText) -> Result<()> {
        let Some(source) = self.store.source(id)? else { return Ok(()) };
        let Some(path) = source.file_path().filter(|p| p.is_file()) else { return Ok(()) };
        let hash = file_hash(&path)?;
        // Identified before and its identifier since removed: the user's edit stands.
        if self.store.identification(id)?.is_some_and(|r| r.hash.as_deref() == Some(hash.as_str()) && (r.doi.is_some() || r.via.is_some())) {
            return Ok(());
        }
        // Added before file-name titles were recorded: a title that is still the file's name
        // may give way to the work's, as for a PDF added now.
        let mut record = self.store.identification(id)?.unwrap_or_default();
        let stem = path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
        if record.placeholder.is_none() && !source.title().trim().is_empty() && key_store::name_key(source.title()) == key_store::name_key(&stem) {
            record.placeholder = Some(source.title().to_string());
            self.store.set_identification(id, &record)?;
        }
        let job = Job { id: id.to_string(), title: source.title().to_string(), kind: source.kind.clone(), stage: "identifying".into(), ..Default::default() };
        // Joined a reference: that one is indexed again and gets its own lookup.
        if self.identify(&source, &path, &hash, pdf, &job)? {
            return Ok(());
        }
        let Some(source) = self.store.source(id)? else { return Ok(()) };
        let record = self.store.identification(id)?.unwrap_or_default();
        let has_doi = source.field("doi").is_some_and(|d| !d.trim().is_empty());
        let own_title = plausible_title(source.title(), record.placeholder.as_deref()).is_some();
        if has_doi || !record.titles.is_empty() || own_title {
            self.store.queue_backfill_lookup(id)?;
        }
        Ok(())
    }

    /// Empty fields the PDF's first page can fill, once no lookup is pending
    /// (`Store::fill_from_first_page`).
    fn fill_from_first_page(&self, id: &str) {
        if let Err(error) = self.store.fill_from_first_page(id) {
            eprintln!("Key: filling {id} from its first page: {error}");
        }
    }

    /// The first heading layout analysis found on the first page is the best title to
    /// search for, when the PDF carried no DOI.
    fn identify_by_heading(&self, source: &Source, hash: &str, layout: &Layout) -> Result<()> {
        let Some(mut record) = self.store.identification(&source.id)? else { return Ok(()) };
        if record.hash.as_deref() != Some(hash) || record.doi.is_some() || record.via.is_some() {
            return Ok(());
        }
        let heading = layout
            .blocks
            .iter()
            .take_while(|b| b.page == 0)
            .filter(|b| b.kind == "heading")
            .find_map(|b| plausible_title(&b.text, record.placeholder.as_deref()));
        let Some(heading) = heading else { return Ok(()) };
        let had = !record.titles.is_empty();
        let mut titles = vec![heading];
        for title in std::mem::take(&mut record.titles) {
            push_title(&mut titles, title);
        }
        record.titles = titles;
        self.store.set_identification(&source.id, &record)?;
        if !had && thin(source, &record) {
            self.store.queue_lookup(&source.id)?;
        }
        Ok(())
    }

    /// Stage two: mark the source indexed, then its vectors. Text comes first: once its
    /// passages are saved (stage one) the source is ready and keyword-searchable. Vectors follow
    /// on their own lane: at once, at its class, for what the person opened or selected; for
    /// everything else from the vector back-fill (`backfill_vectors`), at background class and
    /// in batches, beside bulk reading. Hybrid search goes by keywords for a source
    /// without vectors yet.
    fn embed(&self, prepared: Prepared) -> Result<()> {
        let result = self.embed_inner(prepared);
        if let Ok(mut live) = self.live.lock() {
            live.embedding = None;
        }
        result
    }

    fn embed_inner(&self, prepared: Prepared) -> Result<()> {
        let total = prepared.chunks.len() as i64;
        self.store.set_index_status(&prepared.id, prepared.status, None, total, total)?;
        if total == 0 || self.current_class(&prepared.id) > Class::Foreground {
            return Ok(());
        }
        // Not loaded yet: the back-fill gives it vectors once the model is up.
        let Some(embedder) = self.embedder() else { return Ok(()) };
        self.embed_source(&prepared, &embedder)
    }

    /// Vectors for one source's passages that have none, 32 at a time, as long as it stays the
    /// person's (a source they moved on from leaves the rest to the back-fill).
    fn embed_source(&self, prepared: &Prepared, embedder: &Embedder) -> Result<()> {
        let mut job = Job {
            id: prepared.id.clone(),
            title: prepared.title.clone(),
            kind: prepared.kind.clone(),
            stage: "embedding".into(),
            total: prepared.chunks.len() as u64,
            priority: self.priority_of(&prepared.id),
            ..Default::default()
        };
        job.done = job.total.saturating_sub(self.store.source_chunks_without_vectors(&prepared.id, usize::MAX >> 1)?.len() as u64);
        loop {
            let class = self.current_class(&prepared.id);
            if class > Class::Foreground || self.is_stopped() {
                return Ok(());
            }
            let batch = self.store.source_chunks_without_vectors(&prepared.id, 32)?;
            if batch.is_empty() {
                return Ok(());
            }
            if let Ok(mut live) = self.live.lock() {
                live.embedding = Some(job.clone());
            }
            priority::with_class(class, priority::yield_if_needed);
            let items: Vec<(&str, &str)> = batch.iter().map(|(_, text)| (prepared.title.as_str(), text.as_str())).collect();
            let vectors = embedder.embed_documents(&items)?;
            let pairs: Vec<(i64, Vec<f32>)> = batch.iter().map(|(id, _)| *id).zip(vectors).collect();
            self.store.set_chunk_vectors(&pairs)?;
            job.done += pairs.len() as u64;
        }
    }
}

/// References without a file indexed per transaction (`Store::index_metadata_only`).
const METADATA_BATCH: usize = 200;

/// The longest PDF the layout model refines at once when the person opens it.
const OPENED_REFINE_PAGES: u64 = 100;

/// Waits on `signal` up to `timeout`, or until woken.
fn wait_on(signal: &Signal, timeout: Duration) {
    if let Ok(guard) = signal.wake.lock() {
        if let Ok((mut guard, _)) = signal.condvar.wait_timeout_while(guard, timeout, |wake| !*wake) {
            *guard = false;
        }
    }
}

/// How long after start bulk indexing waits (`KEY_INDEX_START_DELAY_MS`, default 4 s), so the
/// app comes up first.
fn start_delay() -> Duration {
    Duration::from_millis(std::env::var("KEY_INDEX_START_DELAY_MS").ok().and_then(|v| v.parse().ok()).unwrap_or(4_000))
}

/// How long after start the layout model's refinement may begin (`KEY_LAYOUT_REFINE_AFTER_MS`,
/// default 60 s), so a warm start never brings the model up.
fn refine_after() -> Duration {
    Duration::from_millis(std::env::var("KEY_LAYOUT_REFINE_AFTER_MS").ok().and_then(|v| v.parse().ok()).unwrap_or(60_000))
}

/// A layout's bibliography, as text: refinement keeps the references found when it is unchanged.
fn reference_text(blocks: &[LayoutBlock]) -> Vec<String> {
    blocks.iter().filter(|b| b.kind == "reference_list").map(|b| b.text.split_whitespace().collect::<Vec<_>>().join(" ")).collect()
}

struct Prepared {
    id: String,
    title: String,
    kind: String,
    chunks: Vec<ChunkInput>,
    status: &'static str,
}

/// A source with little metadata of its own: its title still the file name, or no authors
/// and no year. Only these are looked up by title.
fn thin(source: &Source, record: &Identification) -> bool {
    record.placeholder.as_deref().is_some_and(|p| p == source.title()) || (source.creators.is_empty() && source.fields.get("year").is_none_or(|y| y.is_null()))
}

/// The start and end of a file, where its XMP packet and document information sit.
fn head_and_tail(path: &Path) -> Vec<u8> {
    const WHOLE: u64 = 32 << 20;
    const PART: usize = 4 << 20;
    let Ok(mut file) = std::fs::File::open(path) else { return Vec::new() };
    let size = file.metadata().map(|m| m.len()).unwrap_or(0);
    let mut bytes = Vec::new();
    if size <= WHOLE {
        let _ = file.read_to_end(&mut bytes);
        return bytes;
    }
    use std::io::{Seek, SeekFrom};
    let mut head = vec![0; PART];
    let read = file.read(&mut head).unwrap_or(0);
    head.truncate(read);
    let mut tail = Vec::new();
    if file.seek(SeekFrom::End(-(PART as i64))).is_ok() {
        let _ = file.read_to_end(&mut tail);
    }
    head.extend(tail);
    head
}

/// Title + abstract as one chunk, so metadata-only references are semantically searchable.
/// A source whose file is a Word, OpenDocument or RTF document (read through key-office-host).
fn is_document_source(source: &Source, path: &Path) -> bool {
    source.kind == "file" && path.file_name().and_then(|n| n.to_str()).is_some_and(|n| key_store::file_kind(n) == "document")
}

/// A library document saved moments ago (open in Key and being edited, so autosaved every few
/// seconds): it is read once the writing has paused for `DOCUMENT_SETTLE`.
fn settling(source: &Source) -> bool {
    let Some(path) = source.file_path().filter(|p| is_document_source(source, p)) else { return false };
    let modified = std::fs::metadata(&path).and_then(|m| m.modified()).ok();
    modified.and_then(|m| m.elapsed().ok()).is_some_and(|age| age < DOCUMENT_SETTLE)
}

fn abstract_chunk(source: &Source) -> Option<ChunkInput> {
    let text = source.field("abstract")?.trim();
    (!text.is_empty()).then(|| ChunkInput { text: text.to_string(), ..Default::default() })
}

const FILE_PREFIX: &str = "file:";
const LINKED_FILES_PER_ROUND: usize = 8;
/// Passages given their stems per round while an older library catches up (key_store::stem).
const STEM_BATCH: usize = 2000;
/// How long a document is left alone before it is read: an open document autosaves every few
/// seconds while it is edited, and is read once the writing pauses.
const DOCUMENT_SETTLE: Duration = Duration::from_secs(20);
/// The vector lane's passages per request to the bulk server, requests in flight (one is
/// embedded while the next is read and sent, so the model never waits on Key) and vectors per
/// write transaction (`backfill_vectors`).
const LANE_BATCH: usize = 64;
const LANE_DEPTH: usize = 2;
/// Requests in flight while bulk reading still has text to read: one, so the GPU works through
/// the text pass while the reader keeps its pace. `KEY_VECTOR_LANE_READING_DEPTH=0` holds the
/// lane until the text is in (for measuring the difference).
fn lane_depth_reading() -> usize {
    static DEPTH: OnceLock<usize> = OnceLock::new();
    *DEPTH.get_or_init(|| std::env::var("KEY_VECTOR_LANE_READING_DEPTH").ok().and_then(|v| v.parse().ok()).unwrap_or(1).min(LANE_DEPTH))
}
const LANE_WRITE: usize = 512;
/// Between two older PDFs identified in the background (cut short by new work): nine times
/// as long as the last one took, so the pass holds at most a tenth of a core, within 250 ms
/// and 2 s. Most PDFs were identified on arrival and only need their file's hash; at a fixed
/// 2 s, 3,000 of them kept the pass (and its writes) going for well over an hour.
fn backfill_pause(took: Duration) -> Duration {
    (took * 9).clamp(Duration::from_millis(250), Duration::from_secs(2))
}

/// A linked file's passages: Markdown by blocks like a note, text as paragraphs, PDFs by page,
/// documents by heading.
/// A PDF's passages with the text OCR recognised (key_store::ocr, org.key.ocr) on the pages
/// that have none of their own: a scanned PDF is searched like any other, and its passages
/// carry the recognised lines' places, so a hit opens at them.
pub fn with_recognised(store: &Store, hash: &str, mut body: Vec<ChunkInput>) -> Result<Vec<ChunkInput>> {
    let recognised = store.ocr_pages(hash)?;
    if recognised.is_empty() {
        return Ok(body);
    }
    let read: std::collections::HashSet<i64> = body.iter().filter(|c| !c.text.trim().is_empty()).filter_map(|c| c.page).collect();
    let pages: Vec<PageText> = recognised
        .into_iter()
        .filter(|p| !read.contains(&(p.text.page as i64)))
        .map(|p| PageText { page: Some(p.text.page as i64), chars: p.text.chars.into_iter().map(|(value, bounds)| TextChar { value, bounds }).collect() })
        .collect();
    body.extend(chunk_pages(&pages));
    body.sort_by_key(|c| c.page.unwrap_or(i64::MAX));
    Ok(body)
}

fn linked_chunks(file: &LinkedFile, pdf: &dyn PdfText) -> Result<Vec<ChunkInput>> {
    let path = Path::new(&file.abs_path);
    match file.kind.as_str() {
        "document" => match pdf.document_text(path)? {
            Some(document) => Ok(chunk_document(&document)),
            None => Err("Documents can't be read by this copy of Key".into()),
        },
        "pdf" => {
            let hash = file.hash.clone().unwrap_or_default();
            Ok(chunk_pages(&pdf.pages(path, &hash, &|_, _| {})?))
        }
        "markdown" | "text" => {
            let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
            if bytes.iter().take(8192).any(|b| *b == 0) {
                return Err("Not a text file".into());
            }
            let text = String::from_utf8_lossy(&bytes);
            if file.kind == "markdown" {
                Ok(chunk_note(&format!("{}\n\n{text}", file.name)))
            } else {
                let extension = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
                let text = if matches!(extension.as_str(), "html" | "htm") { chunk::html_text(&text) } else { text.into_owned() };
                Ok(chunk_pages(&[PageText::plain(text)]))
            }
        }
        _ => Ok(Vec::new()),
    }
}

pub fn file_hash(path: &Path) -> Result<String> {
    let mut file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 1 << 20];
    loop {
        let read = file.read(&mut buffer).map_err(|e| e.to_string())?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(hasher.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

fn is_text_like(path: &Path, mime: Option<&str>) -> bool {
    let extension = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    mime.is_some_and(|m| m.starts_with("text/")) || matches!(extension.as_str(), "html" | "htm" | "txt" | "md" | "markdown")
}

fn read_text(path: &Path) -> Result<String> {
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&bytes).to_string();
    let extension = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    Ok(if matches!(extension.as_str(), "html" | "htm") { chunk::html_text(&text) } else { text })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn documents_are_cut_by_heading_and_an_edit_keeps_other_sections_passages() {
        let doc = |methods: &str| DocumentText {
            title: "Thesis".into(),
            sections: vec![
                DocumentSection { anchor: String::new(), heading: String::new(), level: 0, paragraphs: vec!["A preface.".into()], ..Default::default() },
                DocumentSection { anchor: "heading:methods".into(), heading: "Methods".into(), level: 1, paragraphs: vec![methods.into(), "".into()], ..Default::default() },
                DocumentSection { anchor: "heading:results".into(), heading: "Results".into(), level: 1, paragraphs: vec!["Nets worked.".into()], ..Default::default() },
            ],
        };
        let chunks = chunk_document(&doc("We sampled villages."));
        let shape: Vec<(Option<&str>, Option<&str>, &str)> = chunks.iter().map(|c| (c.kind.as_deref(), c.section.as_deref(), c.text.as_str())).collect();
        assert_eq!(
            shape,
            [
                (Some("paragraph"), None, "A preface."),
                (Some("heading"), Some("heading:methods"), "Methods"),
                (Some("paragraph"), Some("heading:methods"), "We sampled villages."),
                (Some("heading"), Some("heading:results"), "Results"),
                (Some("paragraph"), Some("heading:results"), "Nets worked."),
            ]
        );
        // An edit in Methods leaves the other passages' text, so they keep their vectors.
        let edited = chunk_document(&doc("We sampled forty villages."));
        let changed: Vec<&str> = edited.iter().filter(|c| !chunks.iter().any(|o| o.text == c.text)).map(|c| c.text.as_str()).collect();
        assert_eq!(changed, ["We sampled forty villages."]);
    }

    #[test]
    fn decks_are_cut_by_slide_with_notes_and_every_slide_in_the_picker() {
        // As `key-office-host --extract` prints a deck: one section per slide.
        let deck: DocumentText = serde_json::from_value(serde_json::json!({
            "title": null,
            "sections": [
                {"anchor": "slide:256", "heading": "Malaria in Kenya", "level": 1, "paragraphs": ["Bed nets cut cases."], "notes": ["Say the 2019 figure."], "hidden": false},
                {"anchor": "slide:257", "heading": "", "level": 1, "paragraphs": [], "notes": [], "hidden": false},
            ],
        }))
        .unwrap();
        let chunks = chunk_document(&deck);
        let shape: Vec<(Option<&str>, Option<&str>, String)> = chunks.iter().map(|c| (c.kind.as_deref(), c.section.as_deref(), c.text.clone())).collect();
        assert_eq!(
            shape,
            [
                (Some("heading"), Some("slide:256"), "Malaria in Kenya".to_string()),
                (Some("paragraph"), Some("slide:256"), "Bed nets cut cases. Say the 2019 figure.".to_string()),
                (Some("heading"), Some("slide:257"), "Slide 2".to_string()),
            ]
        );
    }

    /// An indexer without its worker threads, to inspect scheduling.
    fn idle(store: &Store, models: &Path) -> Indexer {
        Indexer {
            store: store.clone(),
            models: ModelDir::new(models),
            embedder: Arc::default(),
            reconnecting: Arc::default(),
            signal: Arc::default(),
            paused: Arc::default(),
            held: Arc::default(),
            busy: Arc::default(),
            finished: Arc::default(),
            live: Arc::default(),
            priorities: Arc::default(),
            layout_model: Arc::new(AtomicBool::new(true)),
            // No model downloads from unit tests.
            embeddings: Arc::new(AtomicBool::new(false)),
            working: Arc::default(),
            opened_lane: Arc::default(),
            pdf: Arc::default(),
            stopped: Arc::default(),
            wide: Arc::default(),
            refine_signal: Arc::default(),
            refine_failed: Arc::default(),
            started: Instant::now(),
        }
    }

    #[test]
    fn an_opened_document_is_claimed_once_and_ahead_of_bulk_work() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let add = |title: &str| {
            let input = serde_json::from_value(serde_json::json!({"kind": "reference", "title": title, "indexStatus": "pending"})).unwrap();
            store.insert_source(input).unwrap().id
        };
        let (bulk, opened) = (add("Bulk"), add("Opened"));
        let indexer = idle(&store, dir.path());
        // Bulk indexing has the first one; the user opens the second.
        assert!(indexer.claim(&bulk));
        indexer.prioritize(std::slice::from_ref(&opened), Priority::Opened);
        assert_eq!(indexer.next_opened(&NoPdf), Some((opened.clone(), false)));
        // Neither lane takes what the other has.
        assert_eq!(indexer.next_opened(&NoPdf), None);
        assert!(!indexer.claim(&opened));
        assert_eq!(job_class(indexer.priority_of(&opened)), Class::Foreground);
        assert_eq!(job_class(indexer.priority_of(&bulk)), Class::Background);
    }

    #[test]
    fn an_opened_documents_work_becomes_background_once_the_person_moves_on() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let indexer = idle(&store, dir.path());
        let ids = |id: &str| vec![id.to_string()];
        indexer.prioritize(&ids("a"), Priority::Opened);
        assert_eq!(indexer.current_class("a"), Class::Foreground);
        assert_eq!(indexer.current_class("never-asked"), Class::Background);
        // Selecting rows in the library does not take the open document's place…
        thread::sleep(Duration::from_millis(2));
        indexer.prioritize(&ids("s"), Priority::Selected);
        assert_eq!(indexer.current_class("a"), Class::Foreground);
        assert_eq!(indexer.current_class("s"), Class::Foreground);
        indexer.prioritize(&ids("v"), Priority::Visible);
        assert_eq!(indexer.current_class("v"), Class::Visible);
        // …opening another one does: the first one's analysis and vectors give way.
        thread::sleep(Duration::from_millis(2));
        indexer.prioritize(&ids("b"), Priority::Opened);
        assert_eq!(indexer.current_class("a"), Class::Background);
        assert_eq!(indexer.current_class("s"), Class::Background);
        assert_eq!(indexer.current_class("b"), Class::Foreground);
        // Opened again, it goes first again.
        thread::sleep(Duration::from_millis(2));
        indexer.prioritize(&ids("a"), Priority::Opened);
        assert_eq!(indexer.current_class("a"), Class::Foreground);
        assert_eq!(indexer.current_class("b"), Class::Background);
        // Closed: its work is background work at once; a visible row keeps its class.
        indexer.closed(&[String::from("a"), String::from("v")]);
        assert_eq!(indexer.current_class("a"), Class::Background);
        assert_eq!(indexer.current_class("v"), Class::Visible);
    }

    #[test]
    fn a_running_layout_follows_the_documents_class() {
        // A layout reader that asks for the class as a host's polling loop does.
        struct Watching(std::sync::Mutex<Vec<Class>>);
        impl PdfText for Watching {
            fn pages(&self, _: &Path, _: &str, _: &dyn Fn(usize, usize)) -> Result<Vec<PageText>> {
                Ok(Vec::new())
            }
            fn layout_with_class(&self, _: &Path, _: &str, _: bool, _: &dyn Fn(&str, usize, usize), class: &(dyn Fn() -> Class + Sync)) -> Result<Option<Layout>> {
                self.0.lock().unwrap().push(class());
                Ok(None)
            }
        }
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let indexer = idle(&store, dir.path());
        indexer.prioritize(&["a".to_string()], Priority::Opened);
        let pdf = Watching(Default::default());
        let class = || indexer.current_class("a");
        pdf.layout_with_class(Path::new("/a.pdf"), "h", true, &|_, _, _| {}, &class).unwrap();
        thread::sleep(Duration::from_millis(2));
        indexer.prioritize(&["b".to_string()], Priority::Opened);
        pdf.layout_with_class(Path::new("/a.pdf"), "h", true, &|_, _, _| {}, &class).unwrap();
        assert_eq!(*pdf.0.lock().unwrap(), [Class::Foreground, Class::Background]);
    }

    #[test]
    fn what_the_user_works_with_goes_first() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let add = |title: &str| {
            let input = serde_json::from_value(serde_json::json!({"kind": "reference", "title": title, "indexStatus": "pending"})).unwrap();
            let id = store.insert_source(input).unwrap().id;
            thread::sleep(Duration::from_millis(5));
            id
        };
        let (old, middle, new) = (add("old"), add("middle"), add("new"));
        let indexer = idle(&store, dir.path());
        let order = |indexer: &Indexer| indexer.queue(3, &[]).into_iter().map(|(id, p)| (id, p)).collect::<Vec<_>>();

        // Default: newest first.
        assert_eq!(order(&indexer)[0].0, new);
        // A selected row, then an opened one, move ahead in that order.
        indexer.prioritize(&[old.clone()], Priority::Selected);
        indexer.prioritize(&[middle.clone()], Priority::Opened);
        assert_eq!(order(&indexer), vec![(middle.clone(), Some(Priority::Opened)), (old.clone(), Some(Priority::Selected)), (new.clone(), None)]);
        // Scrolling past never downgrades a stronger request.
        indexer.prioritize(&[middle.clone()], Priority::Visible);
        assert_eq!(order(&indexer)[0].1, Some(Priority::Opened));
        // Once indexed, the request is spent.
        store.set_index_status(&middle, "ready", None, 1, 1).unwrap();
        assert_eq!(order(&indexer)[0].0, old);
        assert!(indexer.priority_of(&middle).is_none());
    }

    #[test]
    fn saving_a_note_records_its_links_and_edits_replace_them() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let indexer = idle(&store, dir.path());
        let input = serde_json::from_value(serde_json::json!({"kind": "pdf", "title": "Palma 2022"})).unwrap();
        let paper = store.insert_source(input).unwrap();
        let note = store.save_note(None, None, "Reading", &format!("See [Palma](key://source/{}) on income.", paper.id), None).unwrap();
        indexer.index_note(&note).unwrap();
        let back = store.item_links("source", &paper.id).unwrap().backlinks;
        assert_eq!(back.len(), 1);
        assert_eq!(back[0].from.title, "Reading");
        assert_eq!(back[0].context.as_deref(), Some("See Palma on income."));

        thread::sleep(Duration::from_millis(2));
        let note = store.save_note(Some(&note.id), None, "Reading", "No more links.", None).unwrap();
        indexer.index_note(&note).unwrap();
        assert!(store.item_links("source", &paper.id).unwrap().backlinks.is_empty());
    }

    struct NoPdf;
    impl PdfText for NoPdf {
        fn pages(&self, _: &Path, _: &str, _: &dyn Fn(usize, usize)) -> Result<Vec<PageText>> {
            Err("no PDFs here".into())
        }
    }

    #[test]
    fn files_of_indexed_linked_folders_become_searchable_passages() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        std::fs::write(outside.path().join("field notes.md"), "# Visit\n\nThe clinic hands out bed nets.").unwrap();
        std::fs::write(outside.path().join("scan.pdf"), "%PDF").unwrap();
        let store = Store::open(dir.path().join(".key")).unwrap();
        let indexer = idle(&store, dir.path());
        let folder = store.link_folder(outside.path()).unwrap();
        store.sync_linked_folder(&folder.id, &[]).unwrap();
        assert!(!indexer.index_linked_files(&NoPdf), "not indexed: nothing to read");
        store.set_linked_folder(&folder.id, None, Some(true)).unwrap();
        assert!(indexer.index_linked_files(&NoPdf));
        // Read once; the PDF that failed is not retried until it changes.
        assert!(!indexer.index_linked_files(&NoPdf));
        let found = store.search(&key_store::SearchQuery { text: "bed nets".into(), ..Default::default() }, None).unwrap();
        assert_eq!(found.files.len(), 1);
        assert_eq!(found.files[0].name, "field notes.md");
        let folders = store.linked_folders().unwrap();
        assert_eq!((folders[0].indexed_files, folders[0].pending_files), (1, 0));
    }

    #[test]
    fn an_idle_round_wakes_when_a_just_written_document_has_settled() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path().join(".key")).unwrap();
        let indexer = idle(&store, dir.path());
        let folder = store.link_folder(outside.path()).unwrap();
        store.set_linked_folder(&folder.id, None, Some(true)).unwrap();
        let minute = Duration::from_secs(60);
        assert_eq!(indexer.idle_wait(minute), minute, "nothing settling: the full wait");
        std::fs::write(outside.path().join("Talk.docx"), "PK").unwrap();
        store.sync_linked_folder(&folder.id, &[]).unwrap();
        // Just written: not read yet, and the wait ends about when the writing has paused.
        assert!(!indexer.index_linked_files(&NoPdf));
        let wait = indexer.idle_wait(minute);
        assert!(wait <= DOCUMENT_SETTLE + Duration::from_millis(200) && wait + Duration::from_secs(5) >= DOCUMENT_SETTLE, "{wait:?}");
        assert_eq!(indexer.idle_wait(Duration::from_secs(2)), Duration::from_secs(2), "never longer than asked");
    }

    /// A PDF whose first page and last page are given as text.
    struct Paper(&'static str, &'static str);
    impl PdfText for Paper {
        fn pages(&self, _: &Path, _: &str, _: &dyn Fn(usize, usize)) -> Result<Vec<PageText>> {
            Ok(vec![PageText { page: Some(0), ..PageText::plain(self.0.into()) }])
        }
        fn document_info(&self, _: &Path) -> Result<Option<DocumentInfo>> {
            let page = |index: i64, text: &str| PageText { page: Some(index), ..PageText::plain(text.into()) };
            Ok(Some(DocumentInfo { title: Some("Untitled".into()), metadata: vec![], pages: vec![page(0, self.0), page(5, self.1)], page_count: 6 }))
        }
    }

    /// A PDF whose layout reads one paragraph without the model, and two with it (the model
    /// splits off a table); it records whether the model was asked for.
    struct Layered(Mutex<Vec<bool>>);
    impl PdfText for Layered {
        fn pages(&self, _: &Path, _: &str, _: &dyn Fn(usize, usize)) -> Result<Vec<PageText>> {
            Ok(Vec::new())
        }
        fn layout_with_class(&self, _: &Path, _: &str, model: bool, _: &dyn Fn(&str, usize, usize), _: &(dyn Fn() -> Class + Sync)) -> Result<Option<Layout>> {
            self.0.lock().unwrap().push(model);
            let block = |kind: &str, text: &str| LayoutBlock { page: 0, kind: kind.into(), text: text.into(), bounds: [1, 2, 3, 4], ..Default::default() };
            let mut blocks = vec![block("paragraph", "Income and health move together."), block("reference_list", "[1] Someone. A paper.")];
            if model {
                blocks.push(block("table", "Year Income 2020 10"));
            }
            Ok(Some(Layout { engine: if model { "layout-v4" } else { "layout" }.into(), page_count: 1, markdown: "# Paper".into(), blocks, pages: Vec::new(), front: None }))
        }
        fn layout_model_ready(&self) -> bool {
            true
        }
    }

    #[test]
    fn a_bulk_source_is_ready_after_its_text_and_its_passages_wait_on_the_vector_lane() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path().join(".key")).unwrap();
        let indexer = idle(&store, dir.path());
        let pdf = Layered(Mutex::default());
        let source = add_pdf(&store, dir.path(), "Income and health");
        let prepared = priority::with_class(Class::Background, || indexer.prepare(&source.id, &pdf)).unwrap().unwrap();
        // Read, not yet indexed: its passages are not the vector lane's yet.
        assert!(store.chunks_without_vectors(10).unwrap().is_empty());
        let started = Instant::now();
        indexer.embed(prepared).unwrap();
        // Indexed at once, with no wait for the search model…
        assert!(started.elapsed() < Duration::from_secs(5));
        assert_eq!(store.source(&source.id).unwrap().unwrap().index_status, "ready");
        // …and every passage waits for its vector on the lane.
        let own = store.source_chunks_without_vectors(&source.id, 100).unwrap();
        assert!(!own.is_empty());
        let lane: Vec<i64> = store.chunks_without_vectors(10).unwrap().into_iter().map(|(id, _, _)| id).collect();
        assert_eq!(lane, own.iter().map(|(id, _)| *id).collect::<Vec<_>>());
        // A vector stored takes it off both.
        store.set_chunk_vectors(&[(own[0].0, vec![0.5; key_store::EMBEDDING_DIMENSIONS])]).unwrap();
        assert_eq!(store.source_chunks_without_vectors(&source.id, 100).unwrap().len(), own.len() - 1);
        assert_eq!(store.chunks_without_vectors(10).unwrap().len(), own.len() - 1);
    }

    /// An EPUB book's passages are the text org.key.epub kept for it (key_store::extracted), by
    /// section; before it is kept the book has none.
    #[test]
    fn an_epub_book_is_chunked_from_its_extracted_sections() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path().join(".key")).unwrap();
        let indexer = idle(&store, dir.path());
        let path = dir.path().join("Book.epub");
        std::fs::write(&path, "PK book").unwrap();
        let input = serde_json::from_value(serde_json::json!({"kind": "epub", "title": "Book", "filePath": path, "indexStatus": "pending"})).unwrap();
        let source = store.insert_source(input).unwrap();
        indexer.prepare(&source.id, &NoPdf).unwrap();
        assert!(store.source_chunks_without_vectors(&source.id, 10).unwrap().is_empty());
        let hash = file_hash(&path).unwrap();
        let document = serde_json::json!({"title": "Book", "sections": [
            {"anchor": "heading:c0", "heading": "Lighthouses", "level": 1, "paragraphs": ["Keepers lived on the rocks for months at a time."]},
        ]});
        store.set_extracted_text(&hash, "epub", &document).unwrap();
        let prepared = indexer.prepare(&source.id, &NoPdf).unwrap().unwrap();
        let shape: Vec<(Option<&str>, Option<&str>)> = prepared.chunks.iter().map(|c| (c.kind.as_deref(), c.section.as_deref())).collect();
        assert_eq!(shape, [(Some("heading"), Some("heading:c0")), (Some("paragraph"), Some("heading:c0"))]);
        assert_eq!(prepared.status, "ready");
    }

    /// The vector lane runs beside bulk reading (one request in flight while text is read) and
    /// stops on pause or hold; the identification backfill's pause follows what a PDF cost.
    #[test]
    fn the_vector_lane_runs_beside_bulk_reading_and_the_backfill_paces_itself() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path().join(".key")).unwrap();
        let indexer = idle(&store, dir.path());
        indexer.busy.store(true, Ordering::SeqCst);
        assert_eq!(lane_depth_reading(), 1);
        assert!(indexer.lane_open(), "text still to read no longer holds the lane");
        indexer.set_held(true);
        assert!(!indexer.lane_open());
        indexer.set_held(false);
        indexer.paused.store(true, Ordering::SeqCst);
        assert!(!indexer.lane_open());
        assert_eq!(backfill_pause(Duration::from_millis(3)), Duration::from_millis(250));
        assert_eq!(backfill_pause(Duration::from_millis(100)), Duration::from_millis(900));
        assert_eq!(backfill_pause(Duration::from_secs(1)), Duration::from_secs(2));
    }

    #[test]
    fn bulk_pdfs_are_searchable_from_a_fast_pass_and_the_layout_model_refines_them_later() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path().join(".key")).unwrap();
        let indexer = idle(&store, dir.path());
        let pdf = Layered(Mutex::default());
        let source = add_pdf(&store, dir.path(), "Income and health");
        // Bulk work: no model, searchable at once.
        let prepared = priority::with_class(Class::Background, || indexer.prepare(&source.id, &pdf)).unwrap().unwrap();
        indexer.embed(prepared).unwrap();
        assert_eq!(*pdf.0.lock().unwrap(), [false]);
        assert_eq!(store.source(&source.id).unwrap().unwrap().index_status, "ready");
        assert_eq!(store.structure(&source.id).unwrap().unwrap().engine, "layout");
        assert_eq!(store.sources_to_refine(10).unwrap(), [source.id.clone()]);
        // A vector the fast pass's passage got.
        let chunk = store.chunks_without_vectors(10).unwrap().into_iter().find(|(_, _, text)| text.contains("Income")).unwrap();
        store.set_chunk_vectors(&[(chunk.0, vec![0.5; key_store::EMBEDDING_DIMENSIONS])]).unwrap();
        store.set_analysis(&source.id, "layout", Some("# Paper"), true).unwrap();
        store.set_references_status(&source.id, "done", None, 1, 1).unwrap();
        // The refinement: the model runs, the kept passage keeps its vector, the new one waits for its own.
        indexer.refine(&source.id, &pdf).unwrap();
        assert_eq!(*pdf.0.lock().unwrap(), [false, true]);
        assert_eq!(store.structure(&source.id).unwrap().unwrap().engine, "layout-v4");
        assert!(store.sources_to_refine(10).unwrap().is_empty() && !store.needs_refinement(&source.id).unwrap());
        let vectors = store.chunk_vectors_by_text(&source.id).unwrap();
        assert_eq!(vectors.len(), 1);
        assert!(vectors.contains_key("Income and health move together."));
        let waiting: Vec<String> = store.chunks_without_vectors(10).unwrap().into_iter().map(|(_, _, t)| t).collect();
        assert_eq!(waiting, ["Year Income 2020 10"]);
        let analysis = store.analysis(&source.id).unwrap().unwrap();
        assert_eq!((analysis.engine.as_str(), analysis.references_status.as_str()), ("layout-v4", "done"), "the same bibliography keeps its references");
        assert_eq!(store.source(&source.id).unwrap().unwrap().index_status, "ready");
        // What the person opens gets the model at once.
        let opened = add_pdf(&store, dir.path(), "Opened");
        indexer.prioritize(std::slice::from_ref(&opened.id), Priority::Opened);
        priority::with_class(Class::Foreground, || indexer.prepare(&opened.id, &pdf)).unwrap();
        assert_eq!(pdf.0.lock().unwrap().last(), Some(&true));
    }

    /// Throughput of metadata-only sources (abstracts): `cargo test --release -- --ignored metadata_throughput --nocapture`.
    #[test]
    #[ignore]
    fn metadata_throughput() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path().join(".key")).unwrap();
        let n: usize = std::env::var("N").ok().and_then(|v| v.parse().ok()).unwrap_or(3000);
        for i in 0..n {
            let input = serde_json::from_value(serde_json::json!({"kind": "reference", "title": format!("Paper {i}"), "abstract": "Income and health move together in many countries over many years. ".repeat(6), "indexStatus": "pending"})).unwrap();
            store.insert_source(input).unwrap();
        }
        let t = Instant::now();
        for _ in 0..50 {
            store.pending_sources(9, false).unwrap();
        }
        eprintln!("pending_sources: {:.2} ms a call", t.elapsed().as_secs_f64() * 1000.0 / 50.0);
        if std::env::var("QUEUE_ONLY").is_ok() {
            return;
        }
        unsafe { std::env::set_var("KEY_INDEX_START_DELAY_MS", "0") };
        let started = Instant::now();
        let indexer = Indexer::start(store.clone(), ModelDir::new(dir.path()), Arc::new(NoPdf));
        indexer.set_layout_model(false);
        while store.pending_sources(1, false).unwrap().len() > 0 && started.elapsed() < Duration::from_secs(300) {
            thread::sleep(Duration::from_millis(200));
        }
        let secs = started.elapsed().as_secs_f64();
        eprintln!("{n} metadata sources in {secs:.1}s = {:.0}/s", n as f64 / secs);
        indexer.stop();
    }

    #[test]
    fn references_are_indexed_in_batches_like_one_by_one() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path().join(".key")).unwrap();
        let add = |title: &str, abstract_text: &str| {
            let input = serde_json::from_value(serde_json::json!({"kind": "reference", "title": title, "abstract": abstract_text, "indexStatus": "pending"})).unwrap();
            store.insert_source(input).unwrap().id
        };
        let (one, two, empty) = (add("One", "Income and health move together."), add("Two", "Schooling and wages."), add("Three", "  "));
        let indexer = idle(&store, dir.path());
        indexer.index(&one, &NoPdf).unwrap();
        let single = store.chunks_without_vectors(10).unwrap();
        assert_eq!(store.index_metadata_only(10, &[]).unwrap(), 2);
        for id in [&one, &two, &empty] {
            assert_eq!(store.source(id).unwrap().unwrap().index_status, "ready");
        }
        let texts: Vec<String> = store.chunks_without_vectors(10).unwrap().into_iter().map(|(_, _, t)| t).collect();
        assert_eq!(single.len(), 1);
        assert_eq!(texts, ["Income and health move together.", "Schooling and wages."]);
        assert!(store.pending_sources(10, false).unwrap().is_empty());
    }

    #[test]
    fn small_files_are_indexed_before_big_ones() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path().join(".key")).unwrap();
        let add = |name: &str, size: u64| {
            let input = serde_json::from_value(serde_json::json!({"kind": "pdf", "title": name, "filePath": dir.path().join(name), "fileSize": size, "indexStatus": "pending"})).unwrap();
            store.insert_source(input).unwrap().id
        };
        let book = add("book", 900_000);
        let article = add("article", 40_000);
        let scan = add("scan", 550_000);
        let reference = store.insert_source(serde_json::from_value(serde_json::json!({"kind": "reference", "title": "r", "indexStatus": "pending"})).unwrap()).unwrap().id;
        assert_eq!(store.pending_sources(10, false).unwrap(), [article, scan, book, reference]);
    }

    fn add_pdf(store: &Store, dir: &Path, name: &str) -> Source {
        let path = dir.join(format!("{name}.pdf"));
        std::fs::write(&path, format!("%PDF-1.7 {name}")).unwrap();
        let input = serde_json::from_value(serde_json::json!({"kind": "pdf", "title": name, "filePath": path, "indexStatus": "pending"})).unwrap();
        let source = store.insert_source(input).unwrap();
        store.set_identification(&source.id, &Identification { placeholder: Some(name.into()), ..Default::default() }).unwrap();
        source
    }

    /// A scanned PDF: PDFium finds no text on its one page.
    struct Scanned;
    impl PdfText for Scanned {
        fn pages(&self, _: &Path, _: &str, _: &dyn Fn(usize, usize)) -> Result<Vec<PageText>> {
            Ok(vec![PageText { page: Some(0), chars: vec![TextChar { value: " ".into(), bounds: None }] }])
        }
    }

    #[test]
    fn a_scanned_pdf_is_no_text_until_ocr_recognises_it_and_then_search_finds_its_words() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path().join(".key")).unwrap();
        let indexer = idle(&store, dir.path());
        let source = add_pdf(&store, dir.path(), "Scan");
        let prepared = indexer.prepare(&source.id, &Scanned).unwrap().unwrap();
        indexer.embed(prepared).unwrap();
        // The analysis status that offers OCR.
        assert_eq!(store.source(&source.id).unwrap().unwrap().index_status, "no_text");
        // OCR recognised the page (two lines, one Chinese): indexed again, its words are found.
        let hash = file_hash(&source.file_path().unwrap()).unwrap();
        let line = |text: &str, top: f32| text.chars().enumerate().map(|(i, c)| (c.to_string(), Some([0.1 + i as f32 * 0.01, top, 0.11 + i as f32 * 0.01, top + 0.02]))).collect::<Vec<_>>();
        let chars = line("Malaria incidence fell.", 0.1).into_iter().chain([("\n".to_string(), None)]).chain(line("疟疾发病率下降", 0.2)).collect();
        store.set_ocr_pages(&hash, "vision", &[], &[key_store::reanchor::PageChars { page: 0, chars }]).unwrap();
        let prepared = indexer.prepare(&source.id, &Scanned).unwrap().unwrap();
        indexer.embed(prepared).unwrap();
        assert_eq!(store.source(&source.id).unwrap().unwrap().index_status, "ready");
        let query = key_store::SearchQuery { text: "malaria incidence".into(), mode: Some("keyword".into()), ..Default::default() };
        let hits = store.search(&query, None).unwrap().hits;
        let hit = hits.iter().find(|h| h.source_id == source.id).expect("search finds the recognised text");
        assert!(hit.passages.iter().any(|p| p.page == Some(0) && p.text.contains("Malaria")), "{:?}", hit.passages);
        let chunks = store.source_chunks_without_vectors(&source.id, 10).unwrap();
        assert!(chunks.iter().any(|(_, text)| text.contains("疟疾发病率下降")), "{chunks:?}");
    }

    #[test]
    fn an_added_pdf_gets_the_doi_it_carries_once() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path().join(".key")).unwrap();
        let indexer = idle(&store, dir.path());
        let paper = Paper("Utility of a Deep-Learning Algorithm\nJAMA Cardiol. 2021;6(6):624-632. doi:10.1001/jamacardio.2021.0185", "References\n1. doi:10.1000/cited");
        let source = add_pdf(&store, dir.path(), "PUBMED 33599681");
        indexer.prepare(&source.id, &paper).unwrap();
        let identified = store.source(&source.id).unwrap().unwrap();
        assert_eq!(identified.field("doi"), Some("10.1001/jamacardio.2021.0185"));
        assert_eq!(identified.field("enrichStatus"), Some("pending"), "the metadata lookup is queued");
        assert_eq!(identified.field("identifiedBy"), Some("page"));
        // Indexed again (the same file): not identified again, the user's DOI edit stands.
        let mut patch = serde_json::Map::new();
        patch.insert("doi".into(), serde_json::json!(""));
        store.update_source(&source.id, &patch).unwrap();
        indexer.prepare(&source.id, &paper).unwrap();
        assert_eq!(store.source(&source.id).unwrap().unwrap().field("doi"), None);
    }

    #[test]
    fn an_added_pdf_joins_the_reference_with_its_doi() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path().join(".key")).unwrap();
        let indexer = idle(&store, dir.path());
        let input = serde_json::from_value(serde_json::json!({"kind": "reference", "title": "Falls in memory care", "doi": "10.2196/17551"})).unwrap();
        let reference = store.insert_source(input).unwrap();
        let source = add_pdf(&store, dir.path(), "PUBMED 34137723");
        let paper = Paper("Original Paper\nReduction of Time on the Ground", "Please cite as:\nBayen E\ndoi: 10.2196/17551\nPMID:");
        assert!(indexer.prepare(&source.id, &paper).unwrap().is_none());
        assert!(store.source(&source.id).unwrap().is_none());
        let joined = store.source(&reference.id).unwrap().unwrap();
        assert_eq!((joined.kind.as_str(), joined.index_status.as_str(), joined.title()), ("pdf", "pending", "Falls in memory care"));
        assert!(joined.file_path().is_some_and(|p| p.ends_with("PUBMED 34137723.pdf")));
    }

    #[test]
    fn a_pdf_without_a_doi_is_looked_up_by_its_title_only_when_its_metadata_is_thin() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path().join(".key")).unwrap();
        let indexer = idle(&store, dir.path());
        let paper = Paper("Synthetic Scientific Paper About Things\nPrior work established the first result", "References\n1. doi:10.1000/one\n2. doi:10.1000/two");
        let source = add_pdf(&store, dir.path(), "scientific unlinked");
        indexer.prepare(&source.id, &paper).unwrap();
        let looked = store.source(&source.id).unwrap().unwrap();
        assert_eq!(looked.field("doi"), None, "reference DOIs are not the document's");
        assert_eq!(looked.field("enrichStatus"), Some("pending"));
        assert_eq!(store.identification(&source.id).unwrap().unwrap().titles, vec!["Synthetic Scientific Paper About Things"]);
        // Titled and dated by the user (or Zotero): identification queues no title search.
        let other = add_pdf(&store, dir.path(), "zotero item");
        let mut patch = serde_json::Map::new();
        patch.insert("title".into(), serde_json::json!("A curated title"));
        patch.insert("year".into(), serde_json::json!(2020));
        store.update_source(&other.id, &patch).unwrap();
        indexer.prepare(&other.id, &paper).unwrap();
        assert_eq!(store.source(&other.id).unwrap().unwrap().field("enrichStatus"), None);
        // A title and an author of its own: the store looks it up by them when they are
        // written (key_store's QUEUE_TITLE_LOOKUP), whatever identification finds.
        let authored = add_pdf(&store, dir.path(), "authored item");
        let mut patch = serde_json::Map::new();
        patch.insert("title".into(), serde_json::json!("A curated title"));
        patch.insert("creators".into(), serde_json::json!([{"family": "Doe"}]));
        store.update_source(&authored.id, &patch).unwrap();
        assert_eq!(store.source(&authored.id).unwrap().unwrap().field("enrichStatus"), Some("pending"));
    }

    /// A PDF already in the library, indexed before identification existed.
    fn older_pdf(store: &Store, dir: &Path, name: &str, fields: serde_json::Value) -> Source {
        let path = dir.join(format!("{name}.pdf"));
        std::fs::write(&path, format!("%PDF-1.7 {name}")).unwrap();
        let mut input = serde_json::json!({"kind": "pdf", "title": name, "filePath": path, "indexStatus": "ready"});
        input.as_object_mut().unwrap().extend(fields.as_object().unwrap().clone());
        store.insert_source(serde_json::from_value(input).unwrap()).unwrap()
    }

    #[test]
    fn older_pdfs_are_identified_in_the_background_once_and_looked_up_last() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path().join(".key")).unwrap();
        let indexer = idle(&store, dir.path());
        let carries = Paper("Utility of a Deep-Learning Algorithm\nJAMA Cardiol. 2021;6(6):624-632. doi:10.1001/jamacardio.2021.0185", "End");
        let jama = older_pdf(&store, dir.path(), "jama", serde_json::json!({}));
        assert_eq!(store.backfill_status().unwrap(), key_store::BackfillStatus { identify: 1, lookup: 0 });
        assert!(indexer.backfill_identify(&carries));
        let s = store.source(&jama.id).unwrap().unwrap();
        assert_eq!(s.field("doi"), Some("10.1001/jamacardio.2021.0185"));
        assert_eq!(s.field("enrichStatus"), Some("backfill"), "behind every other lookup");
        assert_eq!(store.identification(&jama.id).unwrap().unwrap().placeholder.as_deref(), Some("jama"), "the file-name title may be replaced");
        assert!(store.next_enrichment(true, &[]).unwrap().is_none());
        assert_eq!(store.next_backfill_enrichment().unwrap().unwrap().id, jama.id);
        assert_eq!(store.backfill_status().unwrap(), key_store::BackfillStatus { identify: 0, lookup: 1 });
        assert!(!indexer.backfill_identify(&carries), "nothing else to do");

        // Without a DOI: looked up by its title, even with authors of its own; tried once.
        let paper = Paper("Synthetic Scientific Paper About Things\nPrior work established the first result", "References\n1. doi:10.1000/one");
        // Written with a title and an author, it was queued for the store's title lookup; the
        // backfill takes it once that found nothing.
        let curated = older_pdf(&store, dir.path(), "curated", serde_json::json!({"title": "A curated title", "creators": [{"family": "Doe"}]}));
        assert_eq!(store.source(&curated.id).unwrap().unwrap().field("enrichStatus"), Some("pending"));
        assert!(!indexer.backfill_identify(&paper), "not while its own lookup waits");
        store.enrichment_failed(&curated.id, "not_found", "none", None).unwrap();
        assert!(indexer.backfill_identify(&paper));
        assert_eq!(store.source(&curated.id).unwrap().unwrap().field("enrichStatus"), Some("backfill"));
        assert_eq!(store.source(&curated.id).unwrap().unwrap().title(), "A curated title");
        assert_eq!(store.identification(&curated.id).unwrap().unwrap().placeholder, None, "the user's title stays");
        store.enrichment_failed(&curated.id, "not_found", "none", None).unwrap();
        assert!(!indexer.backfill_identify(&paper), "the version stamp stops a retry");

        // A DOI the user removed from an identified PDF is not looked for again.
        let mut patch = serde_json::Map::new();
        patch.insert("doi".into(), serde_json::json!(""));
        store.update_source(&jama.id, &patch).unwrap();
        let mut record = store.identification(&jama.id).unwrap().unwrap();
        record.backfill = None;
        store.set_identification(&jama.id, &record).unwrap();
        assert!(indexer.backfill_identify(&carries));
        let s = store.source(&jama.id).unwrap().unwrap();
        assert_eq!((s.field("doi"), s.field("enrichStatus")), (None, None));

        // Paused, the indexer's loop takes none (the loop checks before it gets here).
        indexer.set_paused(true);
        assert!(indexer.is_paused());
    }

    #[test]
    fn held_on_battery_only_what_the_user_asked_for_is_indexed() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("library")).unwrap();
        let indexer = idle(&store, &dir.path().join("models"));
        let mut ids = Vec::new();
        for title in ["One", "Two"] {
            let mut fields = serde_json::Map::new();
            fields.insert("title".into(), serde_json::json!(title));
            let source = store.insert_source(key_store::SourceInput { kind: "reference".into(), fields, ..Default::default() }).unwrap();
            store.set_index_status(&source.id, "pending", None, 0, 0).unwrap();
            ids.push(source.id);
        }
        assert!(indexer.next_source(&[]).is_some(), "bulk indexing takes the next source");
        indexer.set_held(true);
        assert!(indexer.activity().held);
        assert_eq!(indexer.next_source(&[]), None, "held: nobody asked for these");
        indexer.prioritize(std::slice::from_ref(&ids[1]), Priority::Opened);
        assert_eq!(indexer.next_source(&[]), Some(ids[1].clone()), "an opened source still goes ahead");
        indexer.set_held(false);
        assert!(indexer.next_source(&[ids[1].clone()]).is_some());
    }
}
