//! The PDF engine: PDFium in a supervised helper process (process.rs), each open document's
//! session, rendering, text, search and the paper analysis. Moved from the desktop host's
//! backend.rs; the host reaches it only through `pdf_engine` (key_store::pdf).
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
        Arc, Mutex,
        mpsc::{self, Receiver, Sender},
    },
    thread,
    time::Instant,
};

pub(crate) fn bounds(value: TextBounds) -> BoundsDto {
    BoundsDto { left: value.left, top: value.top, right: value.right, bottom: value.bottom }
}

#[derive(Serialize, Deserialize)]
pub(crate) enum Request {
    Preprocess {
        id: String,
        bytes: Vec<u8>,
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
        id: String,
        query: String,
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

#[derive(Clone)]
pub(crate) struct NativePdfService {
    sender: mpsc::SyncSender<Request>,
    process_input: process::ProcessInput,
    render_cancellations: Arc<Mutex<HashMap<u64, CancellationSource>>>,
}

impl NativePdfService {
    pub(crate) fn start() -> Self {
        let (sender, receiver) = mpsc::sync_channel(32);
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
                    run_pdfium_owner(receiver)
                } else {
                    process::run_bridge(receiver, worker_input)
                }
            })
            .expect("failed to start the PDFium owner thread");
        Self {
            sender,
            process_input,
            render_cancellations,
        }
    }

    pub(crate) fn request(
        &self,
        make: impl FnOnce(Sender<Result<Reply, String>>) -> Request,
    ) -> Result<Reply, String> {
        let (reply, receiver) = mpsc::channel();
        self.sender
            .send(make(reply))
            .map_err(|_| "native PDFium owner is unavailable".to_owned())?;
        receiver
            .recv()
            .map_err(|_| "native PDFium owner dropped its reply".to_owned())?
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

pub(crate) fn run_pdfium_owner(receiver: Receiver<Request>) {
    let mut engine = PdfiumEngine::new(pdfium_config());
    let mut documents: HashMap<String, NativeDocument> = HashMap::new();
    while let Ok(request) = receiver.recv() {
        match request {
            Request::Preprocess { id, bytes, reply } => {
                let started = Instant::now();
                let result = open_document(&mut engine, id, bytes).and_then(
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
            Request::Search { id, query, reply } => {
                let result = documents
                    .get_mut(&id)
                    .ok_or_else(|| format!("document {id} is not open"))
                    .and_then(|document| search(document, &query))
                    .map(Reply::Search);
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

pub(crate) fn search(document: &mut NativeDocument, query: &str) -> Result<Vec<SearchMatchDto>, String> {
    let query = SearchQuery::new(query).map_err(|error| error.to_string())?;
    let page_count = document.page_count;
    let mut output = Vec::new();
    for page in 0..page_count {
        let remaining = 20_000usize.saturating_sub(output.len());
        if remaining == 0 {
            break;
        }
        let layer = ensure_text(document, page)?;
        let SearchPageOutcome::Complete(results) =
            search_page(page, layer.as_slice(), &query, remaining, || false)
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
