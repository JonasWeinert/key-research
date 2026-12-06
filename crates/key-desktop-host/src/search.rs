// The host's bridge to org.key.search (plugins/org.key.search, docs/architecture/plugin-packages.md
// §29). Indexing is the package's: its instance runs the indexer (key-index) and answers the
// searches. The library's own areas tell it what changed and what the person opened through
// this bridge, by command, and read whether it is working; while Search is off every call is a
// no-op (nothing is read, embedded or analysed, and the index stays on disk, dormant) and the
// answers are the plain ones an idle indexer gives.
//
// The other way, the package reaches the host through seams: `pdf.text` (PDFium's page text,
// layout analysis and the office engine's document text, `text_seam`) and `library.search`
// (the search everywhere's workspace pages and database rows, the library's status and the
// reference worker, `library_seam`).
use key_plugin::{Plugins, Service, ServiceError};
use serde_json::{Value as Json, json};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock, Weak};

use super::{NativePdfService, Reply, Request, TextPageDto};

pub const SEARCH: &str = "org.key.search";

/// The library's handle on indexing: the search package's commands, through the host's packages.
#[derive(Clone)]
pub struct SearchIndex {
    packages: Arc<OnceLock<Weak<Plugins>>>,
}

impl SearchIndex {
    pub fn new(packages: Arc<OnceLock<Weak<Plugins>>>) -> Self {
        Self { packages }
    }

    fn plugins(&self) -> Option<Arc<Plugins>> {
        self.packages.get().and_then(Weak::upgrade)
    }

    fn ask(&self, command: &str, args: &Json) -> Option<Json> {
        let plugins = self.plugins()?;
        if !plugins.is_enabled(SEARCH) {
            return None;
        }
        plugins.dispatch(command, args)?.ok()
    }

    /// Something to read: new or changed sources, notes, files. Starts indexing with the host.
    pub fn wake(&self) {
        self.ask("search_index_wake", &Json::Null);
    }

    /// What the person works with goes first (`reason`: opened, selected, visible; `keys`
    /// source ids, `file:<id>` or `source:<id>`).
    pub fn prioritize(&self, keys: &[String], reason: &str) {
        self.ask("store_index_priority", &json!({ "ids": keys, "reason": reason }));
    }

    /// The person closed these sources' readers: their indexing is no longer theirs to wait for.
    pub fn closed(&self, ids: &[String]) {
        self.ask("search_index_closed", &json!({ "ids": ids }));
    }

    /// `{busy, paused, held, layoutModel}`; `None` while Search is off.
    fn state(&self) -> Option<Json> {
        self.ask("search_index_state", &Json::Null)
    }

    pub fn is_busy(&self) -> bool {
        self.state().is_some_and(|s| s["busy"] == true)
    }

    pub fn is_paused(&self) -> bool {
        self.state().is_some_and(|s| s["paused"] == true)
    }

    /// Whether layout analysis uses the layout model: Search's option, else the app's setting.
    pub fn layout_model(&self) -> bool {
        self.state().and_then(|s| s["layoutModel"].as_bool()).unwrap_or_else(layout_model_default)
    }

    /// The power policy and the scheduler hold bulk indexing back.
    pub fn set_held(&self, held: bool) {
        self.ask("search_index_hold", &json!({ "held": held }));
    }

    /// A note just saved: its passages (Search's). Its links are the library's (`index_note_links`).
    pub fn index_note(&self, id: &str) {
        self.ask("search_index_note", &json!({ "id": id }));
    }

    /// A model arrived (`search_model_ready`) or was removed: the indexer loads or drops it.
    pub fn model_ready(&self, id: &str) {
        self.ask("search_model_ready", &json!({ "id": id }));
    }

    pub fn model_removed(&self, id: &str) {
        self.ask("search_model_removed", &json!({ "id": id }));
    }

    /// Indexing's part of `store_status` (`model`, `busy`, `activity`, `vectors`); `None` while off.
    pub fn status(&self) -> Option<Json> {
        self.ask("search_index_activity", &Json::Null)
    }
}

/// The app's layout-model setting (Settings), which Search starts from.
pub fn layout_model_default() -> bool {
    std::env::var("KEY_LAYOUT_MODEL_ENABLED").map_or(true, |v| v != "0")
}

/// A note's links (`[[` mentions, source cards, quotes, citations) are the library's: recorded
/// whenever a note is saved, Search on or off.
pub fn index_note_links(store: &key_store::Store, note: &key_store::Note) -> Result<(), String> {
    store.replace_note_links(&note.id, note.updated_at, &key_store::note_links::note_links(&note.id, &note.body))
}

/// Layout progress per file, for Search's job progress while the layout helper runs.
fn layout_progress() -> &'static Mutex<std::collections::HashMap<PathBuf, (String, usize, usize)>> {
    static PROGRESS: OnceLock<Mutex<std::collections::HashMap<PathBuf, (String, usize, usize)>>> = OnceLock::new();
    PROGRESS.get_or_init(Default::default)
}

fn page_text(page: usize, text: TextPageDto) -> Json {
    let chars: Vec<Json> = text.characters.into_iter().map(|c| json!({ "bounds": c.bounds.map(|b| [b.left, b.top, b.right, b.bottom]), "value": c.value })).collect();
    json!({ "page": page, "chars": chars })
}

fn path_arg(args: &Json) -> Result<PathBuf, ServiceError> {
    args["path"].as_str().map(PathBuf::from).ok_or_else(|| ServiceError::from("Name a file".to_string()))
}

fn to_json<T: serde::Serialize>(value: T) -> Result<Json, ServiceError> {
    serde_json::to_value(value).map_err(|e| ServiceError::from(e.to_string()))
}

/// An engine request of the indexer's: in the PDF engine's background lane (the reader's pages
/// go first), also for the document the person opened (indexed at foreground), since its own
/// pages in the reader matter more than its index.
fn indexing(native: &NativePdfService, request: Request) -> Result<Reply, String> {
    use key_store::priority::{Class, current, with_class};
    with_class(current().max(Class::Visible), || native.request(request))
}

/// `pdf.text`: what Search reads files with. PDFs page by page through the host's PDFium service
/// (`open`, `page`, `close`; `render` draws a page off screen for text recognition), their layout through the layout helper (`layout`, with
/// `layoutProgress` while it runs and `layoutClass` when the document's class changes; the
/// first need of the layout model asks for it, and `layoutModelReady` says whether it is on
/// disk), the first
/// and last pages and document information for identifying a PDF (`documentInfo`), and Word,
/// OpenDocument and RTF documents' text by heading through the office engine (`documentText`).
pub(super) fn text_seam(native: NativePdfService, request_layout: Arc<dyn Fn() + Send + Sync>) -> Service {
    Arc::new(move |method: &str, args: &Json| match method {
        "open" => {
            static NEXT: AtomicU64 = AtomicU64::new(1);
            let id = format!("index:{}", NEXT.fetch_add(1, Ordering::Relaxed));
            let path = path_arg(args)?;
            let Reply::Document(document) = indexing(&native, Request::OpenFile { id: id.clone(), path }).map_err(ServiceError::from)? else {
                return Err(ServiceError::from("Unexpected PDF open reply".to_string()));
            };
            // The contents (PDFium's outline), for splitting a book into chapters; page sizes for OCR.
            let sizes: Vec<[f32; 2]> = document.pages.iter().map(|p| [p.width, p.height]).collect();
            Ok(json!({ "id": id, "pages": document.pages.len(), "sizes": sizes, "title": document.title, "metadata": document.metadata, "toc": document.toc }))
        }
        // A page of the open PDF as pixels for text recognition (org.key.ocr): BGRA,
        // premultiplied, written to a file of the host's own choosing in the temp folder, which
        // the caller reads and deletes. Off screen; the reader draws with PDF.js.
        "render" => {
            let id = args["id"].as_str().ok_or_else(|| ServiceError::from("Name the open PDF".to_string()))?.to_string();
            let page = args["page"].as_u64().ok_or_else(|| ServiceError::from("Name a page".to_string()))? as usize;
            let dimension = |key: &str| args[key].as_u64().filter(|v| (1..=8192).contains(v)).map(|v| v as u32).ok_or_else(|| ServiceError::from(format!("Name a {key} up to 8192 pixels")));
            let (width, height) = (dimension("width")?, dimension("height")?);
            let Reply::Pixels(pixels) = indexing(&native, Request::Render { id, page, width, height }).map_err(ServiceError::from)? else {
                return Err(ServiceError::from("Unexpected PDF render reply".to_string()));
            };
            static NEXT: AtomicU64 = AtomicU64::new(1);
            let path = std::env::temp_dir().join(format!("key-page-{}-{}.bgra", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
            std::fs::write(&path, &pixels).map_err(|e| ServiceError::from(e.to_string()))?;
            Ok(json!({ "path": path, "width": width, "height": height, "format": "bgra-premultiplied" }))
        }
        "page" => {
            let id = args["id"].as_str().ok_or_else(|| ServiceError::from("Name the open PDF".to_string()))?.to_string();
            let page = args["page"].as_u64().ok_or_else(|| ServiceError::from("Name a page".to_string()))? as usize;
            match indexing(&native, Request::Text { id, page }).map_err(ServiceError::from)? {
                Reply::Text(text) => Ok(page_text(page, text)),
                _ => Ok(Json::Null),
            }
        }
        "close" => {
            let id = args["id"].as_str().ok_or_else(|| ServiceError::from("Name the open PDF".to_string()))?.to_string();
            let _ = indexing(&native, Request::Close { id });
            Ok(Json::Null)
        }
        "layout" => {
            let path = path_arg(args)?;
            let model = args["model"].as_bool().unwrap_or(true);
            // First need of the layout model: this PDF is read without it now and analysed
            // again once it has downloaded.
            if model && crate::layout_helper::model_path().is_none() {
                request_layout();
            }
            let key = path.clone();
            let result = crate::layout_helper::analyze_with_progress(&path, model, &|phase: &str, done: usize, total: usize| {
                if let Ok(mut progress) = layout_progress().lock() {
                    progress.insert(key.clone(), (phase.to_string(), done, total));
                }
            });
            if let Ok(mut progress) = layout_progress().lock() {
                progress.remove(&path);
            }
            to_json(result.map_err(ServiceError::from)?)
        }
        // The document's class changed while its layout runs (the person opened another one):
        // its helper becomes background work, or the person's again (layout_helper::set_class).
        "layoutClass" => {
            let path = path_arg(args)?;
            let class = args["class"].as_str().and_then(key_store::priority::Class::parse).ok_or_else(|| ServiceError::from("Name a class".to_string()))?;
            crate::layout_helper::set_class(&path, class);
            Ok(Json::Null)
        }
        // Whether the layout model is on disk: bulk indexing then reads PDFs without it first
        // and the model refines them later.
        "layoutModelReady" => Ok(Json::Bool(crate::layout_helper::model_path().is_some())),
        "layoutProgress" => {
            let path = path_arg(args)?;
            let progress = layout_progress().lock().ok().and_then(|p| p.get(&path).cloned());
            Ok(progress.map_or(Json::Null, |(phase, done, total)| json!({ "phase": phase, "done": done, "total": total })))
        }
        "documentInfo" => {
            static NEXT: AtomicU64 = AtomicU64::new(1);
            let id = format!("identify:{}", NEXT.fetch_add(1, Ordering::Relaxed));
            let path = path_arg(args)?;
            let Reply::Document(document) = indexing(&native, Request::OpenFile { id: id.clone(), path }).map_err(ServiceError::from)? else {
                return Err(ServiceError::from("Unexpected PDF open reply".to_string()));
            };
            let total = document.pages.len();
            let mut wanted: Vec<usize> = [0, 1, total.saturating_sub(1)].into_iter().filter(|p| *p < total).collect();
            wanted.dedup();
            let mut pages = Vec::new();
            for page in wanted {
                if let Ok(Reply::Text(text)) = indexing(&native, Request::Text { id: id.clone(), page }) {
                    pages.push(page_text(page, text));
                }
            }
            let _ = indexing(&native, Request::Close { id });
            Ok(json!({ "title": document.title, "metadata": document.metadata, "pages": pages, "pageCount": total }))
        }
        "documentText" => {
            let path = path_arg(args)?;
            let Some(executable) = super::library_store::docx_host() else { return Ok(Json::Null) };
            let text = super::library_store::extract_document(&executable, &path, std::time::Duration::from_secs(120)).map_err(ServiceError::from)?;
            Ok(text)
        }
        other => Err(ServiceError::from(format!("pdf.text has no method {other}"))),
    })
}

/// The pieces of the search everywhere and of indexing that are the library's.
pub struct LibrarySearch {
    pub library: Arc<super::library_store::Library>,
    /// The workspace's pages (key-library).
    pub pages: key_library::Library,
    /// org.key.databases, for the rows that match (none while it is off; databases.rs).
    pub databases: super::databases::Packages,
}

impl LibrarySearch {
    /// The search everywhere (key-store find.rs): library items plus the workspace's pages and
    /// database rows, ranked and merged with the passages that match `vector` by meaning.
    fn find(&self, query: &key_store::find::FindQuery, vector: Option<&[f32]>) -> Result<Json, String> {
        let text = query.text.trim().to_string();
        let pages = query.kinds.as_ref().is_none_or(|k| k.iter().any(|k| k == "record")) && !(query.counted && !query.filters.is_empty());
        let records: Vec<key_store::find::PageRecord> = if pages {
            let limit = query.limit.unwrap_or(10).clamp(1, 200);
            self.pages
                .records(None, Some(text.as_str()).filter(|t| !t.is_empty()), limit, 0)
                .unwrap_or_default()
                .into_iter()
                .map(|r| key_store::find::PageRecord { id: r.id, kind: r.kind, title: r.title })
                .collect()
        } else {
            Vec::new()
        };
        let rows = if pages {
            match self.databases.get().and_then(std::sync::Weak::upgrade) {
                Some(plugins) => super::databases::find_rows(&plugins, &text, query.limit.unwrap_or(if query.counted { 10 } else { 8 }).clamp(1, 200))?,
                None => Vec::new(),
            }
        } else {
            Vec::new()
        };
        serde_json::to_value(self.library.store.find_with_database_rows(query, &records, &rows, vector)?).map_err(|e| e.to_string())
    }
}

/// `library.search`: `find` (the search everywhere over the library with the workspace's pages
/// and database rows, given the query's vector), `status` (the library's part of the status
/// bar: counts, references, lookups, the older PDFs' backfill, power, every on-device model)
/// and `focusReferences` (a reanalysed source's references are looked up first).
pub fn library_seam(search: Arc<LibrarySearch>) -> Service {
    Arc::new(move |method: &str, args: &Json| match method {
        "find" => {
            let query: key_store::find::FindQuery = serde_json::from_value(args["query"].clone()).map_err(|e| ServiceError::from(e.to_string()))?;
            let vector: Option<Vec<f32>> = serde_json::from_value(args["vector"].clone()).map_err(|e| ServiceError::from(e.to_string()))?;
            search.find(&query, vector.as_deref()).map_err(ServiceError::from)
        }
        "status" => search.library.status_parts().map_err(ServiceError::from),
        // A project's documents by content hash (the older library keeps project membership),
        // for the library's search narrowed to a project (`global_search*`).
        "projectHashes" => {
            let project = args["projectId"].as_str().ok_or_else(|| ServiceError::from("Name a project".to_string()))?;
            let hashes = super::legacy_library::project_hashes(&search.pages, project).map_err(ServiceError::from)?;
            Ok(Json::from(hashes.into_iter().collect::<Vec<_>>()))
        }
        "focusReferences" => {
            let id = args["id"].as_str().ok_or_else(|| ServiceError::from("Name a source".to_string()))?;
            search.library.references.focus(id);
            Ok(Json::Null)
        }
        other => Err(ServiceError::from(format!("library.search has no method {other}"))),
    })
}
