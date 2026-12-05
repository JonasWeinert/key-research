//! The PDF engine: PDFium in a supervised helper process (process.rs), each open document's
//! session, rendering, text, search and the paper analysis. Moved from the desktop host's
//! backend.rs; the host reaches it only through `pdf_engine` (key_store::pdf).
//!
//! One PDFium owner serves everyone, so its queue has two lanes ([`RequestQueue`]): the
//! reader's requests (its pages, text and find) go before background work (the indexer, the
//! reference worker), which still moves: a background request that has waited
//! [`BACKGROUND_AGING`] goes next. A find in a document stops when a newer one in the same
//! document arrives, or when the reader's request is superseded (`$supersede`), between pages.
use crate::process;
use key_pdf_core::{
    PdfLink, PdfLinkTarget, PixelRect, RasterSize, ScientificAnalysis, ScientificAnalyzer,
    SearchPageOutcome, SearchQuery, TextBounds, TextChar, TextLayer, TileKey, search_page,
};
use key_pdf_runtime::{
    CancellationSource, CancellationToken, ColorMode, DemandIntent, DemandPriority,
    DocumentSession, DocumentSessionManager, EngineDocument, PdfEngine, TextDemandPurpose,
};
use key_pdfium::{PdfiumDocumentSource, PdfiumEngine, PdfiumEngineDocument, PdfiumLibraryConfig};
use key_store::pdf::*;
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, VecDeque},
    env,
    fs::File,
    io::BufWriter,
    path::{Path, PathBuf},
    sync::{
        Arc, Condvar, Mutex,
        atomic::{AtomicU64, Ordering},
        mpsc::{self, Sender},
    },
    thread,
    time::{Duration, Instant},
};

pub(crate) fn bounds(value: TextBounds) -> BoundsDto {
    BoundsDto { left: value.left, top: value.top, right: value.right, bottom: value.bottom }
}

#[derive(Serialize, Deserialize)]
pub(crate) enum Request {
    Preprocess {
        id: String,
        bytes: Vec<u8>,
        /// The bytes spooled to a file by the bridge (process.rs), so they cross to the helper
        /// process as a path rather than as a JSON array several times their size.
        #[serde(default)]
        path: Option<PathBuf>,
        #[serde(skip, default = "process::discard_reply")]
        reply: Sender<Result<Reply, String>>,
    },
    OpenFile {
        id: String,
        path: PathBuf,
        #[serde(skip, default = "process::discard_reply")]
        reply: Sender<Result<Reply, String>>,
    },
    OpenBytes {
        id: String,
        bytes: Vec<u8>,
        #[serde(skip, default = "process::discard_reply")]
        reply: Sender<Result<Reply, String>>,
    },
    Render {
        request_id: u64,
        id: String,
        page: usize,
        width: u32,
        height: u32,
        x: u32,
        y: u32,
        rect_width: u32,
        rect_height: u32,
        #[serde(skip)]
        cancellation: CancellationSource,
        #[serde(skip, default = "process::discard_reply")]
        reply: Sender<Result<Reply, String>>,
    },
    Text {
        id: String,
        page: usize,
        #[serde(skip, default = "process::discard_reply")]
        reply: Sender<Result<Reply, String>>,
    },
    Search {
        /// Cancellation's id in the helper process (render ids and these never meet: search
        /// ids carry bit 62).
        #[serde(default)]
        request_id: u64,
        id: String,
        query: String,
        #[serde(skip)]
        cancellation: CancellationSource,
        #[serde(skip, default = "process::discard_reply")]
        reply: Sender<Result<Reply, String>>,
    },
    Hibernate {
        id: String,
        #[serde(skip, default = "process::discard_reply")]
        reply: Sender<Result<Reply, String>>,
    },
    Close {
        id: String,
        #[serde(skip, default = "process::discard_reply")]
        reply: Sender<Result<Reply, String>>,
    },
}

#[derive(Serialize, Deserialize)]
pub(crate) enum Reply {
    Preprocessing(PaperPreprocessingDto),
    Document(DocumentDto),
    Pixels(Vec<u8>),
    Text(TextPageDto),
    Search(Vec<SearchMatchDto>),
    Hibernated,
    Closed,
}

pub(crate) struct NativeDocument {
    document: Option<PdfiumEngineDocument>,
    page_count: usize,
    session: DocumentSession,
    text_cache: HashMap<usize, TextLayer>,
    text_cache_order: VecDeque<usize>,
    text_cache_limit: usize,
}

/// Who is asking: the reader (its pages, text and find, and a user action) or background work.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Lane {
    Reader,
    Background,
}

impl Lane {
    /// The lane of a `pdf_engine` request, by the asking thread's class: a user action or the
    /// focused view (the reader's companion, reading mode) is the reader's; on-screen rows and
    /// background work (the indexer, which asks at visible at best) are background.
    pub(crate) fn of_current_thread() -> Self {
        if key_store::priority::current() <= key_store::priority::Class::Foreground { Lane::Reader } else { Lane::Background }
    }
}

/// Requests waiting per lane before a sender waits (as the channel's bound was).
const LANE_CAPACITY: usize = 32;
/// A background request waiting this long goes before the reader's next one, so a long
/// stretch of scrolling never stops indexing.
pub(crate) const BACKGROUND_AGING: Duration = Duration::from_millis(1_000);

#[derive(Default)]
struct Lanes {
    reader: VecDeque<Request>,
    background: VecDeque<(Instant, Request)>,
    closed: bool,
}

/// The PDFium owner's queue: two lanes, the reader's first (see the module's note).
#[derive(Default)]
pub(crate) struct RequestQueue {
    lanes: Mutex<Lanes>,
    ready: Condvar,
    space: Condvar,
}

impl RequestQueue {
    /// Queues `request`, waiting while its lane is full; false once the queue is closed.
    pub(crate) fn push(&self, lane: Lane, request: Request) -> bool {
        let mut lanes = self.lanes.lock().unwrap_or_else(|e| e.into_inner());
        loop {
            if lanes.closed {
                return false;
            }
            let length = match lane {
                Lane::Reader => lanes.reader.len(),
                Lane::Background => lanes.background.len(),
            };
            if length < LANE_CAPACITY {
                break;
            }
            lanes = self.space.wait(lanes).unwrap_or_else(|e| e.into_inner());
        }
        match lane {
            Lane::Reader => lanes.reader.push_back(request),
            Lane::Background => lanes.background.push_back((Instant::now(), request)),
        }
        drop(lanes);
        self.ready.notify_one();
        true
    }

    /// The next request: the reader's first, unless background work has waited
    /// [`BACKGROUND_AGING`]; `None` once closed and empty.
    pub(crate) fn pop(&self) -> Option<Request> {
        self.pop_within(None).unwrap_or(None)
    }

    /// As [`RequestQueue::pop`], waiting at most `wait` (`None`: as long as it takes):
    /// `Err(Quiet)` when nothing came in that time.
    pub(crate) fn pop_within(&self, wait: Option<Duration>) -> Result<Option<Request>, Quiet> {
        let deadline = wait.map(|wait| Instant::now() + wait);
        let mut lanes = self.lanes.lock().unwrap_or_else(|e| e.into_inner());
        loop {
            let aged = lanes.background.front().is_some_and(|(at, _)| at.elapsed() >= BACKGROUND_AGING);
            let next = if aged || lanes.reader.is_empty() { lanes.background.pop_front().map(|(_, r)| r) } else { lanes.reader.pop_front() };
            if let Some(request) = next {
                drop(lanes);
                self.space.notify_all();
                return Ok(Some(request));
            }
            if lanes.closed {
                return Ok(None);
            }
            lanes = match deadline {
                None => self.ready.wait(lanes).unwrap_or_else(|e| e.into_inner()),
                Some(deadline) => {
                    let left = deadline.saturating_duration_since(Instant::now());
                    if left.is_zero() {
                        return Err(Quiet);
                    }
                    self.ready.wait_timeout(lanes, left).unwrap_or_else(|e| e.into_inner()).0
                }
            };
        }
    }

    pub(crate) fn close(&self) {
        self.lanes.lock().unwrap_or_else(|e| e.into_inner()).closed = true;
        self.ready.notify_all();
        self.space.notify_all();
    }

    /// The requests as they come, until the queue closes.
    pub(crate) fn drain(self: Arc<Self>) -> impl Iterator<Item = Request> {
        std::iter::from_fn(move || self.pop())
    }
}

/// Nothing came while [`RequestQueue::pop_within`] waited.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct Quiet;

/// Closes the queue when the last handle on the service goes, so its owner thread ends.
struct QueueHandle(Arc<RequestQueue>);

impl Drop for QueueHandle {
    fn drop(&mut self) {
        self.0.close();
    }
}

/// Ids for finds' cancellations in the helper process (bit 62 set: never a render's).
static SEARCH_IDS: AtomicU64 = AtomicU64::new(1 << 62);

#[derive(Clone)]
pub(crate) struct NativePdfService {
    queue: Arc<QueueHandle>,
    process_input: process::ProcessInput,
    render_cancellations: Arc<Mutex<HashMap<u64, CancellationSource>>>,
    /// The find running or waiting per document; a newer one cancels it.
    searches: Arc<Mutex<HashMap<String, (u64, CancellationSource)>>>,
}

impl NativePdfService {
    pub(crate) fn start() -> Self {
        let queue = Arc::new(RequestQueue::default());
        let bridge_queue = queue.clone();
        let process_input = Arc::new(Mutex::new(None));
        let worker_input = process_input.clone();
        let render_cancellations = Arc::new(Mutex::new(HashMap::new()));
        thread::Builder::new()
            .name("key-interactive-pdf-bridge".to_owned())
            .spawn(move || {
                // It serves the reader's pages; the indexer's requests come one page at a time.
                key_store::priority::set_thread_class(key_store::priority::Class::Interactive);
                // Tests (whose executable is a test runner, not the host) keep PDFium in this
                // process; the app always isolates it in the helper process.
                if env::var_os("KEY_PDF_ENGINE_IN_PROCESS").is_some() {
                    run_pdfium_owner(bridge_queue.drain())
                } else {
                    process::run_bridge(&bridge_queue, worker_input)
                }
            })
            .expect("failed to start the PDFium owner thread");
        Self {
            queue: Arc::new(QueueHandle(queue)),
            process_input,
            render_cancellations,
            searches: Arc::default(),
        }
    }

    /// A request in the reader's lane (the reader's own commands).
    pub(crate) fn request(
        &self,
        make: impl FnOnce(Sender<Result<Reply, String>>) -> Request,
    ) -> Result<Reply, String> {
        self.request_in(Lane::Reader, make)
    }

    pub(crate) fn request_in(
        &self,
        lane: Lane,
        make: impl FnOnce(Sender<Result<Reply, String>>) -> Request,
    ) -> Result<Reply, String> {
        let (reply, receiver) = mpsc::channel();
        if !self.queue.0.push(lane, make(reply)) {
            return Err("native PDFium owner is unavailable".to_owned());
        }
        receiver
            .recv()
            .map_err(|_| "native PDFium owner dropped its reply".to_owned())?
    }

    /// Finds `query` in document `id`. A newer find in the same document cancels this one, and
    /// so does the asking request being superseded (key_store::cancel: the reader's
    /// `$supersede`): it stops between pages, or before it starts if it still waits.
    pub(crate) fn search(&self, lane: Lane, id: String, query: String) -> Result<Reply, String> {
        let request_id = SEARCH_IDS.fetch_add(1, Ordering::Relaxed);
        let cancellation = CancellationSource::new();
        let older = self.searches.lock().unwrap_or_else(|e| e.into_inner()).insert(id.clone(), (request_id, cancellation.clone()));
        if let Some((older_id, older)) = older {
            older.cancel();
            process::cancel(&self.process_input, older_id);
        }
        let (reply, receiver) = mpsc::channel();
        let request = Request::Search { request_id, id: id.clone(), query, cancellation: cancellation.clone(), reply };
        let result = if self.queue.0.push(lane, request) {
            loop {
                match receiver.recv_timeout(Duration::from_millis(20)) {
                    Ok(result) => break result,
                    Err(mpsc::RecvTimeoutError::Disconnected) => break Err("native PDFium owner dropped its reply".to_owned()),
                    Err(mpsc::RecvTimeoutError::Timeout) if key_store::cancel::requested() => {
                        cancellation.cancel();
                        process::cancel(&self.process_input, request_id);
                        break Err(key_store::cancel::SUPERSEDED.to_owned());
                    }
                    Err(mpsc::RecvTimeoutError::Timeout) => {}
                }
            }
        } else {
            Err("native PDFium owner is unavailable".to_owned())
        };
        let mut searches = self.searches.lock().unwrap_or_else(|e| e.into_inner());
        if searches.get(&id).is_some_and(|(current, _)| *current == request_id) {
            searches.remove(&id);
        }
        result
    }

    pub(crate) fn render_cancellation(&self, request_id: u64) -> CancellationSource {
        self.render_cancellations
            .lock()
            .expect("render cancellation registry is poisoned")
            .entry(request_id)
            .or_default()
            .clone()
    }

    pub(crate) fn cancel_render(&self, request_id: u64) {
        self.render_cancellation(request_id).cancel();
        process::cancel(&self.process_input, request_id);
    }

    pub(crate) fn finish_render(&self, request_id: u64) {
        self.render_cancellations
            .lock()
            .expect("render cancellation registry is poisoned")
            .remove(&request_id);
    }
}

pub(crate) fn pdfium_config() -> PdfiumLibraryConfig {
    let mut candidates = Vec::new();
    if let Some(path) = env::var_os("PDFIUM_DYNAMIC_LIB_PATH") {
        candidates.push(PathBuf::from(path));
    }
    if let Ok(executable) = env::current_exe()
        && let Some(macos_directory) = executable.parent()
    {
        candidates.push(macos_directory.join("../Frameworks"));
    }
    candidates.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../../vendor/pdfium/lib"));
    PdfiumLibraryConfig::new(candidates).with_system_fallback(true)
}

pub(crate) fn run_pdfium_owner(requests: impl IntoIterator<Item = Request>) {
    let mut engine = PdfiumEngine::new(pdfium_config());
    let mut documents: HashMap<String, NativeDocument> = HashMap::new();
    for request in requests {
        match request {
            Request::Preprocess { id, bytes, path, reply } => {
                let started = Instant::now();
                let source = match path {
                    Some(path) => PdfiumDocumentSource::file(path),
                    None => PdfiumDocumentSource::bytes(bytes),
                };
                let result = open_document_source(&mut engine, id, source).and_then(
                    |(id, mut document, descriptor)| {
                        document.text_cache_limit = 12;
                        let analysis = analyze_paper(&mut document)?;
                        let output = preprocessing_dto(
                            descriptor,
                            analysis,
                            started.elapsed().as_secs_f64() * 1_000.0,
                        );
                        documents.insert(id, document);
                        Ok(Reply::Preprocessing(output))
                    },
                );
                let _ = reply.send(result);
            }
            Request::OpenFile { id, path, reply } => {
                let result =
                    open_document_source(&mut engine, id, PdfiumDocumentSource::file(path)).map(
                        |(id, document, dto)| {
                            documents.insert(id, document);
                            Reply::Document(dto)
                        },
                    );
                let _ = reply.send(result);
            }
            Request::OpenBytes { id, bytes, reply } => {
                let result = open_document(&mut engine, id, bytes).map(|(id, document, dto)| {
                    documents.insert(id, document);
                    Reply::Document(dto)
                });
                let _ = reply.send(result);
            }
            Request::Render {
                request_id,
                id,
                page,
                width,
                height,
                x,
                y,
                rect_width,
                rect_height,
                cancellation,
                reply,
            } => {
                let result = if cancellation.is_cancelled() {
                    Err(format!("render request {request_id} was cancelled"))
                } else {
                    documents
                        .get_mut(&id)
                        .ok_or_else(|| format!("document {id} is not open"))
                        .and_then(|document| {
                            render(
                                document,
                                page,
                                width,
                                height,
                                PixelRect {
                                    x,
                                    y,
                                    width: rect_width,
                                    height: rect_height,
                                },
                                &cancellation.token(),
                            )
                        })
                        .map(Reply::Pixels)
                };
                let _ = reply.send(result);
            }
            Request::Text { id, page, reply } => {
                let result = documents
                    .get_mut(&id)
                    .ok_or_else(|| format!("document {id} is not open"))
                    .and_then(|document| text_page(document, page))
                    .map(Reply::Text);
                let _ = reply.send(result);
            }
            Request::Search { id, query, cancellation, reply, .. } => {
                let result = if cancellation.is_cancelled() {
                    Err(SEARCH_CANCELLED.to_owned())
                } else {
                    documents
                        .get_mut(&id)
                        .ok_or_else(|| format!("document {id} is not open"))
                        .and_then(|document| search(document, &query, &cancellation.token()))
                        .map(Reply::Search)
                };
                let _ = reply.send(result);
            }
            Request::Hibernate { id, reply } => {
                let result = documents
                    .get_mut(&id)
                    .ok_or_else(|| format!("document {id} is not open"))
                    .map(|document| {
                        document.document = None;
                        document.text_cache.clear();
                        document.text_cache_order.clear();
                        document.session.cancel();
                        Reply::Hibernated
                    });
                let _ = reply.send(result);
            }
            Request::Close { id, reply } => {
                if let Some(document) = documents.remove(&id) {
                    document.session.cancel();
                }
                let _ = reply.send(Ok(Reply::Closed));
            }
        }
    }
}

pub(crate) fn open_document(
    engine: &mut PdfiumEngine,
    id: String,
    bytes: Vec<u8>,
) -> Result<(String, NativeDocument, DocumentDto), String> {
    open_document_source(engine, id, PdfiumDocumentSource::bytes(bytes))
}
pub(crate) fn open_document_source(
    engine: &mut PdfiumEngine,
    id: String,
    source: PdfiumDocumentSource,
) -> Result<(String, NativeDocument, DocumentDto), String> {
    let mut sessions = DocumentSessionManager::new();
    let session = sessions.begin().map_err(|error| error.to_string())?;
    let document = engine
        .open(source, &session.cancellation())
        .map_err(|error| error.to_string())?;
    let descriptor = document.descriptor();
    let page_count = descriptor.page_count();
    let dto = DocumentDto {
        id: id.clone(),
        title: descriptor.title().map(ToOwned::to_owned),
        pages: descriptor
            .pages()
            .iter()
            .enumerate()
            .map(|(index, page)| PageDto {
                index,
                width: page.width,
                height: page.height,
            })
            .collect(),
        toc: descriptor
            .table_of_contents()
            .iter()
            .map(|entry| TocDto {
                title: entry.title.clone(),
                page: entry.page,
                depth: entry.depth,
                destination_y: entry.destination_y,
            })
            .collect(),
        links: descriptor.links().iter().map(link_dto).collect(),
        metadata: descriptor.metadata().iter().map(|value| value.to_string()).collect(),
    };
    Ok((
        id,
        NativeDocument {
            document: Some(document),
            page_count,
            session,
            text_cache: HashMap::new(),
            text_cache_order: VecDeque::new(),
            text_cache_limit: 12,
        },
        dto,
    ))
}

fn link_dto(link: &PdfLink) -> LinkDto {
    LinkDto {
        id: link.id,
        page: link.page,
        bounds: bounds(link.bounds),
        target: match &link.target {
            PdfLinkTarget::Internal {
                page,
                x_fraction,
                y_fraction,
            } => LinkTargetDto::Internal {
                page: *page,
                x_fraction: *x_fraction,
                y_fraction: *y_fraction,
            },
            PdfLinkTarget::External { url } => LinkTargetDto::External { url: url.clone() },
        },
    }
}

pub(crate) fn analyze_paper(document: &mut NativeDocument) -> Result<ScientificAnalysis, String> {
    let descriptor = document
        .document
        .as_ref()
        .ok_or_else(|| "document is hibernated".to_owned())?
        .descriptor();
    let mut analyzer = ScientificAnalyzer::new(descriptor.page_count(), descriptor.links());
    let page_order = analyzer.page_order().to_vec();
    for page in page_order {
        let text = ensure_text(document, page)?.clone();
        analyzer.ingest_page(page, &text);
    }
    Ok(analyzer.finish())
}

pub(crate) fn preprocessing_dto(
    document: DocumentDto,
    analysis: ScientificAnalysis,
    processing_ms: f64,
) -> PaperPreprocessingDto {
    let signals = analysis.signals;
    PaperPreprocessingDto {
        document,
        is_scientific: analysis.is_scientific,
        synthetic_links: analysis.synthetic_links.iter().map(link_dto).collect(),
        citations: analysis
            .citations
            .into_iter()
            .enumerate()
            .map(|(index, citation)| ScientificCitationDto {
                id: format!(
                    "{}:{}:{}:{}",
                    citation.page, citation.start, citation.end, index
                ),
                page: citation.page,
                start: citation.start,
                end: citation.end,
                bounds: bounds(citation.bounds),
                source: citation.source,
                numbers: citation.numbers,
            })
            .collect(),
        references: analysis
            .references
            .into_iter()
            .map(|reference| ScientificReferenceDto {
                number: reference.number,
                page: reference.page,
                x_fraction: reference.x_fraction,
                y_fraction: reference.y_fraction,
                // Keep the analyzer's link/reference graph intact. Some
                // multi-column PDFs place post-reference headings later in
                // extracted text order, causing only the final preview string
                // to absorb boilerplate. Trimming at serialization avoids
                // corrupting classification or valid numbered references.
                text: trim_reference_preview(&reference.text),
                text_runs: reference.text_runs.into_iter().map(bounds).collect(),
                metadata: None,
                metadata_error: None,
            })
            .collect(),
        signals: ScientificSignalsDto {
            reference_entries: signals.reference_entries,
            doi_entries: signals.doi_entries,
            bracket_citations: signals.bracket_citations,
            superscript_citations: signals.superscript_citations,
            author_year_citations: signals.author_year_citations,
            concentrated_internal_links: signals.concentrated_internal_links,
        },
        processing_ms,
    }
}

fn trim_reference_preview(text: &str) -> String {
    const HEADINGS: &[&str] = &[
        "acknowledgements",
        "acknowledgments",
        "author contributions",
        "competing interests",
        "additional information",
        "publisher’s note",
        "publisher's note",
    ];
    let lower = text.to_ascii_lowercase();
    let end = HEADINGS
        .iter()
        .filter_map(|heading| lower.find(heading))
        .filter(|index| *index > 24)
        .min()
        .unwrap_or(text.len());
    text[..end].trim().to_owned()
}

fn render(
    document: &mut NativeDocument,
    page: usize,
    width: u32,
    height: u32,
    rect: PixelRect,
    operation_cancellation: &CancellationToken,
) -> Result<Vec<u8>, String> {
    if u64::from(rect.width) * u64::from(rect.height) * 4 > 32 * 1024 * 1024 {
        return Err("Native render exceeds the 32 MiB tile budget".into());
    }
    let demand = document
        .session
        .render_demand(
            TileKey {
                page,
                raster: RasterSize { width, height },
                column: rect.x,
                row: rect.y,
            },
            rect,
            rect,
            ColorMode::Original,
            DemandPriority::INTERACTIVE,
            DemandIntent::Interactive,
        )
        .map_err(|error| error.to_string())?;
    let image = document
        .document
        .as_mut()
        .ok_or_else(|| "document is hibernated and cannot render".to_owned())?
        .render(
            &demand,
            &document
                .session
                .cancellation()
                .combined(operation_cancellation),
        )
        .map_err(|error| error.to_string())?;
    Ok(image.pixels().to_vec())
}

pub(crate) fn ensure_text(document: &mut NativeDocument, page: usize) -> Result<&TextLayer, String> {
    if !document.text_cache.contains_key(&page) {
        let demand = document
            .session
            .text_demand(
                page,
                TextDemandPurpose::Search,
                DemandPriority::INTERACTIVE,
                DemandIntent::Explicit,
            )
            .map_err(|error| error.to_string())?;
        let layer = document
            .document
            .as_mut()
            .ok_or_else(|| format!("text page {page} was not cached before document hibernation"))?
            .extract_text(&demand, &document.session.cancellation())
            .map_err(|error| error.to_string())?;
        document.text_cache.insert(page, layer);
        document.text_cache_order.retain(|cached| *cached != page);
        document.text_cache_order.push_back(page);
        while document.text_cache.len() > document.text_cache_limit {
            let Some(evicted) = document.text_cache_order.pop_front() else {
                break;
            };
            if evicted != page {
                document.text_cache.remove(&evicted);
            }
        }
    } else {
        document.text_cache_order.retain(|cached| *cached != page);
        document.text_cache_order.push_back(page);
    }
    Ok(document
        .text_cache
        .get(&page)
        .expect("text cache was inserted"))
}

pub(crate) fn text_page(document: &mut NativeDocument, page: usize) -> Result<TextPageDto, String> {
    let layer = ensure_text(document, page)?;
    Ok(TextPageDto {
        page,
        text: layer
            .as_slice()
            .iter()
            .map(|character| character.value)
            .collect(),
        characters: layer
            .as_slice()
            .iter()
            .map(|character| TextCharacterDto {
                value: character.value.to_string(),
                bounds: character.bounds.map(bounds),
            })
            .collect(),
    })
}

/// What a find a newer one replaced answers.
pub(crate) const SEARCH_CANCELLED: &str = "search was cancelled";

pub(crate) fn search(document: &mut NativeDocument, query: &str, cancellation: &CancellationToken) -> Result<Vec<SearchMatchDto>, String> {
    let query = SearchQuery::new(query).map_err(|error| error.to_string())?;
    let page_count = document.page_count;
    let mut output = Vec::new();
    for page in 0..page_count {
        if cancellation.is_cancelled() {
            return Err(SEARCH_CANCELLED.to_owned());
        }
        let remaining = 20_000usize.saturating_sub(output.len());
        if remaining == 0 {
            break;
        }
        let layer = ensure_text(document, page)?;
        let SearchPageOutcome::Complete(results) =
            search_page(page, layer.as_slice(), &query, remaining, || cancellation.is_cancelled())
        else {
            return Err(SEARCH_CANCELLED.to_owned());
        };
        output.extend(results.matches.into_iter().map(|result| SearchMatchDto {
            page: result.id.page,
            start: result.id.start,
            end: result.id.end,
            preview: result.preview,
            bounds: result.highlight_runs.into_iter().map(bounds).collect(),
        }));
    }
    Ok(output)
}

pub(crate) fn preprocess_file_to_sidecar(input: &Path, output: &Path) -> Result<(), String> {
    let bytes = std::fs::read(input)
        .map_err(|error| format!("failed to read {}: {error}", input.display()))?;
    let mut engine = PdfiumEngine::new(pdfium_config());
    let id = input
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("paper.pdf")
        .to_owned();
    let started = Instant::now();
    let (_, mut document, descriptor) = open_document(&mut engine, id, bytes)?;
    document.text_cache_limit = 12;
    let analysis = analyze_paper(&mut document)?;
    let mut analysis = preprocessing_dto(descriptor, analysis, 0.0);
    analysis.processing_ms = started.elapsed().as_secs_f64() * 1_000.0;
    let text_pages = (0..document.page_count)
        .map(|page| text_page(&mut document, page))
        .collect::<Result<Vec<_>, _>>()?;
    if let Some(parent) = output.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|error| format!("failed to create {}: {error}", parent.display()))?;
    }
    let temporary = output.with_extension("json.partial");
    let writer = BufWriter::new(
        File::create(&temporary)
            .map_err(|error| format!("failed to create {}: {error}", temporary.display()))?,
    );
    serde_json::to_writer(
        writer,
        &DiskPreprocessingSidecar {
            analysis,
            text_pages,
        },
    )
    .map_err(|error| error.to_string())?;
    std::fs::rename(&temporary, output).map_err(|error| {
        format!(
            "failed to move {} to {}: {error}",
            temporary.display(),
            output.display()
        )
    })?;
    Ok(())
}

/// Turns a reader's own text into a text layer (its characters, with their bounds).
fn text_layer_from_dto(page: &TextPageDto) -> TextLayer {
    page.characters
        .iter()
        .filter_map(|character| {
            let mut values = character.value.chars();
            let value = values.next()?;
            Some(TextChar {
                value,
                bounds: character.bounds.map(|bounds| TextBounds {
                    left: bounds.left,
                    top: bounds.top,
                    right: bounds.right,
                    bottom: bounds.bottom,
                }),
            })
        })
        .collect::<Vec<_>>()
        .into()
}

/// Searches pages of text the caller holds (a disposable reader's cached pages), as
/// [`search`] does an open document's.
pub(crate) fn search_pages(pages: &[TextPageDto], query: &str) -> Result<Vec<SearchMatchDto>, String> {
    let query = SearchQuery::new(query).map_err(|error| error.to_string())?;
    let mut output = Vec::new();
    for page in pages {
        let remaining = 20_000usize.saturating_sub(output.len());
        if remaining == 0 {
            break;
        }
        let layer = text_layer_from_dto(page);
        let SearchPageOutcome::Complete(results) =
            search_page(page.page, layer.as_slice(), &query, remaining, || false)
        else {
            return Err("search was cancelled".to_owned());
        };
        output.extend(results.matches.into_iter().map(|result| SearchMatchDto {
            page: result.id.page,
            start: result.id.start,
            end: result.id.end,
            preview: result.preview,
            bounds: result.highlight_runs.into_iter().map(bounds).collect(),
        }));
    }
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(id: &str) -> Request {
        Request::Text { id: id.into(), page: 0, reply: process::discard_reply() }
    }

    fn order(queue: &RequestQueue, n: usize) -> Vec<String> {
        (0..n)
            .map(|_| match queue.pop().unwrap() {
                Request::Text { id, .. } => id,
                _ => unreachable!(),
            })
            .collect()
    }

    #[test]
    fn the_readers_requests_go_before_the_indexers() {
        let queue = RequestQueue::default();
        queue.push(Lane::Background, text("index 1"));
        queue.push(Lane::Background, text("index 2"));
        queue.push(Lane::Reader, text("reader 1"));
        queue.push(Lane::Reader, text("reader 2"));
        assert_eq!(order(&queue, 4), ["reader 1", "reader 2", "index 1", "index 2"]);
        // Background work that has waited goes next, so scrolling never stops indexing.
        queue.push(Lane::Background, text("index 3"));
        std::thread::sleep(BACKGROUND_AGING + Duration::from_millis(20));
        queue.push(Lane::Reader, text("reader 3"));
        assert_eq!(order(&queue, 2), ["index 3", "reader 3"]);
        // Closed: what is queued still runs, then the owner ends.
        queue.push(Lane::Reader, text("last"));
        queue.close();
        assert!(!queue.push(Lane::Reader, text("refused")));
        assert_eq!(order(&queue, 1), ["last"]);
        assert!(queue.pop().is_none());
    }

    #[test]
    fn a_quiet_queue_says_so_after_the_wait_so_the_helper_process_can_end() {
        let queue = RequestQueue::default();
        let started = Instant::now();
        assert_eq!(queue.pop_within(Some(Duration::from_millis(40))).err(), Some(Quiet));
        assert!(started.elapsed() >= Duration::from_millis(40));
        queue.push(Lane::Reader, text("after"));
        assert!(matches!(queue.pop_within(Some(Duration::from_millis(40))), Ok(Some(Request::Text { .. }))));
        queue.close();
        assert!(matches!(queue.pop_within(Some(Duration::from_millis(40))), Ok(None)));
    }

    #[test]
    fn the_indexer_asks_in_the_background_lane_and_a_user_action_in_the_readers() {
        use key_store::priority::{Class, with_class};
        assert_eq!(with_class(Class::Interactive, Lane::of_current_thread), Lane::Reader);
        assert_eq!(with_class(Class::Foreground, Lane::of_current_thread), Lane::Reader);
        assert_eq!(with_class(Class::Visible, Lane::of_current_thread), Lane::Background);
        assert_eq!(with_class(Class::Background, Lane::of_current_thread), Lane::Background);
    }

    /// A service whose PDFium owner (in this process) starts only when the test says.
    fn held_service() -> (NativePdfService, Arc<RequestQueue>) {
        let queue = Arc::new(RequestQueue::default());
        let service = NativePdfService {
            queue: Arc::new(QueueHandle(queue.clone())),
            process_input: Arc::new(Mutex::new(None)),
            render_cancellations: Arc::default(),
            searches: Arc::default(),
        };
        (service, queue)
    }

    fn queued(queue: &RequestQueue) -> usize {
        let lanes = queue.lanes.lock().unwrap();
        lanes.reader.len() + lanes.background.len()
    }

    fn wait_for(queue: &RequestQueue, n: usize) {
        let started = Instant::now();
        while queued(queue) < n {
            assert!(started.elapsed() < Duration::from_secs(5));
            std::thread::sleep(Duration::from_millis(2));
        }
    }

    /// PDFium is used from one thread at a time in this process (as its owner thread does).
    static PDFIUM: Mutex<()> = Mutex::new(());

    fn fixture() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../../tests/fixtures/PUBMED_16226083.pdf")
    }

    #[test]
    fn a_newer_find_cancels_the_older_one_and_a_superseded_find_stops() {
        let _pdfium = PDFIUM.lock().unwrap_or_else(|e| e.into_inner());
        let (service, queue) = held_service();
        let open = {
            let service = service.clone();
            thread::spawn(move || service.request(|reply| Request::OpenFile { id: "doc".into(), path: fixture(), reply }))
        };
        wait_for(&queue, 1);
        let older = {
            let service = service.clone();
            thread::spawn(move || service.search(Lane::Reader, "doc".into(), "the".into()))
        };
        wait_for(&queue, 2);
        let newer = {
            let service = service.clone();
            thread::spawn(move || service.search(Lane::Reader, "doc".into(), "malaria".into()))
        };
        wait_for(&queue, 3);
        // A find whose request the reader superseded ($supersede) answers at once.
        let token = key_store::cancel::Token::new();
        let superseded = {
            let (service, token) = (service.clone(), token.clone());
            thread::spawn(move || key_store::cancel::run(&token, || service.search(Lane::Reader, "other".into(), "x".into())))
        };
        wait_for(&queue, 4);
        token.cancel();
        assert_eq!(superseded.join().unwrap().err().as_deref(), Some(key_store::cancel::SUPERSEDED));
        // The owner starts: the older find never runs, the newer one does.
        let owner = thread::spawn({
            let queue = queue.clone();
            move || run_pdfium_owner(queue.drain())
        });
        assert!(matches!(open.join().unwrap(), Ok(Reply::Document(_))));
        assert_eq!(older.join().unwrap().err().as_deref(), Some(SEARCH_CANCELLED));
        assert!(matches!(newer.join().unwrap(), Ok(Reply::Search(_))));
        drop(service);
        owner.join().unwrap();
    }

    #[test]
    fn a_spooled_paper_is_analysed_from_its_file_and_closes_with_nothing_left() {
        let _pdfium = PDFIUM.lock().unwrap_or_else(|e| e.into_inner());
        let queue = Arc::new(RequestQueue::default());
        let owner = thread::spawn({
            let queue = queue.clone();
            move || run_pdfium_owner(queue.drain())
        });
        let ask = |make: &dyn Fn(Sender<Result<Reply, String>>) -> Request| {
            let (reply, receiver) = mpsc::channel();
            assert!(queue.push(Lane::Background, make(reply)));
            receiver.recv().unwrap()
        };
        let analysed = ask(&|reply| Request::Preprocess { id: "paper".into(), bytes: Vec::new(), path: Some(fixture()), reply });
        let Ok(Reply::Preprocessing(analysis)) = analysed else { panic!("analysed from the file") };
        assert!(!analysis.document.pages.is_empty());
        assert!(matches!(ask(&|reply| Request::Text { id: "paper".into(), page: 0, reply }), Ok(Reply::Text(_))));
        assert!(matches!(ask(&|reply| Request::Close { id: "paper".into(), reply }), Ok(Reply::Closed)));
        assert!(ask(&|reply| Request::Text { id: "paper".into(), page: 0, reply }).is_err());
        queue.close();
        owner.join().unwrap();
    }

    #[test]
    fn the_helpers_memory_is_measured_for_its_ceiling() {
        let bytes = process::footprint_bytes(std::process::id()).expect("footprint");
        assert!(bytes > 1024 * 1024 && bytes < 64 * 1024 * 1024 * 1024);
    }

    #[test]
    fn a_find_stops_between_pages_once_cancelled() {
        let _pdfium = PDFIUM.lock().unwrap_or_else(|e| e.into_inner());
        let mut engine = PdfiumEngine::new(pdfium_config());
        let (_, mut document, _) = open_document_source(&mut engine, "doc".into(), PdfiumDocumentSource::file(fixture())).unwrap();
        let cancellation = CancellationSource::new();
        assert!(!search(&mut document, "the", &cancellation.token()).unwrap().is_empty());
        cancellation.cancel();
        assert_eq!(search(&mut document, "the", &cancellation.token()).unwrap_err(), SEARCH_CANCELLED);
    }
}
