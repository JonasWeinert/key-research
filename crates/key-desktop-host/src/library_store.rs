// Host side of the workspace library (key-store). Serves the `store_*` commands,
// gives the indexer page text through the PDFium owner, and lets the PDF reader
// open, highlight and annotate sources that live in key-store.
use super::{
    CompanionStore, NativePdfService, Reply, Request, TextPageDto, json_output,
};
use crate::ipc::{Output, arg};
use key_index::{Indexer, PageText, PdfText, TextChar};
use key_store::{ListQuery, SearchQuery, Source, SourceInput, Store};
use serde_json::{Map, Value as Json, json};
use std::{
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
};

pub struct Library {
    pub store: Store,
    pub file_environments: key_files::environments::Cache,
    pub file_terminals: key_files::terminal::Terminals,
    pub indexer: Indexer,
    pub references: super::reference_worker::ReferenceWorker,
    pub openalex: super::openalex::OpenAlex,
    /// Duplicate counts and retraction rechecks in the background (hygiene.rs).
    pub hygiene: super::hygiene::Hygiene,
    /// One Zotero import or sync at a time; its progress while it runs.
    zotero: std::sync::Mutex<()>,
    zotero_progress: std::sync::Arc<std::sync::Mutex<Option<key_zotero::Progress>>>,
}

struct HostPdfText(NativePdfService, std::sync::Arc<std::sync::OnceLock<Box<dyn Fn() + Send + Sync>>>);

impl PdfText for HostPdfText {
    fn pages(&self, path: &Path, _hash: &str, progress: &dyn Fn(usize, usize)) -> Result<Vec<PageText>, String> {
        static NEXT: AtomicU64 = AtomicU64::new(1);
        let id = format!("index:{}", NEXT.fetch_add(1, Ordering::Relaxed));
        let Reply::Document(document) = self.0.request(|reply| Request::OpenFile { id: id.clone(), path: path.to_path_buf(), reply })? else {
            return Err("Unexpected PDF open reply".into());
        };
        let mut pages = Vec::with_capacity(document.pages.len());
        let mut result = Ok(());
        let total = document.pages.len();
        for page in 0..total {
            key_index::checkpoint();
            progress(page, total);
            match self.0.request(|reply| Request::Text { id: id.clone(), page, reply }) {
                Ok(Reply::Text(text)) => pages.push(page_text(page, text)),
                Ok(_) => {}
                Err(error) => {
                    result = Err(error);
                    break;
                }
            }
        }
        let _ = self.0.request(|reply| Request::Close { id, reply });
        result.map(|()| pages)
    }
    fn layout(&self, path: &Path, _hash: &str, model: bool) -> Result<Option<key_index::Layout>, String> {
        crate::layout_helper::analyze(path, model).map(Some)
    }
    fn layout_with_progress(&self, path: &Path, _hash: &str, model: bool, progress: &dyn Fn(&str, usize, usize)) -> Result<Option<key_index::Layout>, String> {
        // First need of the layout model: this PDF is read without it now and analysed
        // again once it has downloaded.
        if model && crate::layout_helper::model_path().is_none() {
            if let Some(request) = self.1.get() {
                request();
            }
        }
        crate::layout_helper::analyze_with_progress(path, model, progress).map(Some)
    }
    fn document_info(&self, path: &Path) -> Result<Option<key_index::DocumentInfo>, String> {
        static NEXT: AtomicU64 = AtomicU64::new(1);
        let id = format!("identify:{}", NEXT.fetch_add(1, Ordering::Relaxed));
        let Reply::Document(document) = self.0.request(|reply| Request::OpenFile { id: id.clone(), path: path.to_path_buf(), reply })? else {
            return Err("Unexpected PDF open reply".into());
        };
        let total = document.pages.len();
        let mut wanted: Vec<usize> = [0, 1, total.saturating_sub(1)].into_iter().filter(|p| *p < total).collect();
        wanted.dedup();
        let mut pages = Vec::new();
        for page in wanted {
            if let Ok(Reply::Text(text)) = self.0.request(|reply| Request::Text { id: id.clone(), page, reply }) {
                pages.push(page_text(page, text));
            }
        }
        let _ = self.0.request(|reply| Request::Close { id, reply });
        Ok(Some(key_index::DocumentInfo { title: document.title, metadata: document.metadata, pages, page_count: total }))
    }
    fn document_text(&self, path: &Path) -> Result<Option<key_index::DocumentText>, String> {
        let Some(executable) = docx_host() else { return Ok(None) };
        extract_document(&executable, path, std::time::Duration::from_secs(120)).map(Some)
    }
}

/// The office editors' engine (crates/key-office), which reads documents for the indexer:
/// `KEY_OFFICE_HOST_EXECUTABLE` (Key's main process sets it), else beside this host.
fn docx_host() -> Option<PathBuf> {
    let named = std::env::var_os("KEY_OFFICE_HOST_EXECUTABLE").map(PathBuf::from);
    let beside = || std::env::current_exe().ok().and_then(|exe| exe.parent().map(|dir| dir.join("key-office-host")));
    named.filter(|p| p.is_file()).or_else(|| beside().filter(|p| p.is_file()))
}

/// `key-office-host --extract <path>`: the document's text by heading. Runs as its own process
/// (at a lower priority, which it sets itself), so a document that trips the reader never
/// takes the library down; one that takes longer than `timeout` is stopped.
pub fn extract_document(executable: &Path, path: &Path, timeout: std::time::Duration) -> Result<key_index::DocumentText, String> {
    use std::process::{Command, Stdio};
    let mut child = Command::new(executable)
        .arg("--extract")
        .arg(path)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("The document reader could not start: {e}"))?;
    // Read both pipes while it runs, so a large document never blocks on a full pipe.
    let mut stdout = child.stdout.take().ok_or("No output from the document reader")?;
    let mut stderr = child.stderr.take().ok_or("No output from the document reader")?;
    let out = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = stdout.read_to_end(&mut bytes);
        bytes
    });
    let err = std::thread::spawn(move || {
        let mut text = String::new();
        let _ = stderr.read_to_string(&mut text);
        text
    });
    let started = std::time::Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break status;
        }
        if started.elapsed() > timeout {
            let _ = child.kill();
            let _ = child.wait();
            return Err("The document took too long to read".into());
        }
        key_index::checkpoint();
        std::thread::sleep(std::time::Duration::from_millis(20));
    };
    let bytes = out.join().unwrap_or_default();
    let message = err.join().unwrap_or_default();
    if !status.success() {
        let message = message.trim();
        return Err(if message.is_empty() { "The document could not be read".into() } else { message.chars().take(400).collect() });
    }
    serde_json::from_slice(&bytes).map_err(|e| format!("The document reader's answer could not be read: {e}"))
}

fn page_text(page: usize, text: TextPageDto) -> PageText {
    PageText {
        page: Some(page as i64),
        chars: text
            .characters
            .into_iter()
            .map(|c| TextChar { bounds: c.bounds.map(|b| [b.left, b.top, b.right, b.bottom]), value: c.value })
            .collect(),
    }
}

impl Library {
    pub fn open(root: &Path, native: NativePdfService, cache: key_library::Library) -> Result<Self, String> {
        let store = Store::open(root)?;
        let request_layout = std::sync::Arc::new(std::sync::OnceLock::<Box<dyn Fn() + Send + Sync>>::new());
        let indexer = Indexer::start(store.clone(), key_embed::ModelDir::from_env(), std::sync::Arc::new(HostPdfText(native.clone(), request_layout.clone())));
        // The app turns the layout model off through the environment (Settings).
        indexer.set_layout_model(std::env::var("KEY_LAYOUT_MODEL_ENABLED").map_or(true, |v| v != "0"));
        let _ = request_layout.set(super::models_commands::layout_requester(store.clone(), indexer.clone()));
        super::models_commands::resume(&store, &indexer);
        let references = super::reference_worker::ReferenceWorker::start(store.clone(), native, cache);
        let openalex = super::openalex::OpenAlex::start(store.clone());
        openalex.set_own_auto(super::workspace_settings::own(&store).lookups);
        // Older PDFs are looked up only while indexing is idle, and not while it is paused.
        let gate = indexer.clone();
        openalex.set_backfill_gate(move || !gate.is_paused() && !gate.is_busy());
        super::biblio_commands::start_watcher(store.clone());
        super::export_commands::start_watcher(store.clone());
        super::formula_worker::start(store.clone());
        let idle = indexer.clone();
        let hygiene = super::hygiene::Hygiene::start(store.clone(), openalex.clone(), move || !idle.is_paused() && !idle.is_busy());
        Ok(Self { store, file_terminals: Default::default(), file_environments: Default::default(), indexer, references, openalex, hygiene, zotero: Default::default(), zotero_progress: Default::default() })
    }

    fn zotero_run(&self, options: &key_zotero::ImportOptions, mode: key_zotero::Mode) -> Result<key_zotero::ImportReport, String> {
        let _running = self.zotero.lock().map_err(|e| e.to_string())?;
        let progress = self.zotero_progress.clone();
        let report = key_zotero::run(&self.store, options, mode, &|p| {
            if let Ok(mut current) = progress.lock() {
                *current = Some(p);
            }
        });
        *self.zotero_progress.lock().map_err(|e| e.to_string())? = None;
        self.indexer.wake();
        self.openalex.wake();
        report
    }

    /// One sync through the Key Sync Zotero plugin. A scheduled one is skipped while another
    /// run holds the lock; a forced one (set up, "Sync now") waits for it, so it is never lost.
    fn zotero_plugin_sync(&self, force: bool) -> Result<key_zotero::plugin::Outcome, String> {
        let _running = if force {
            self.zotero.lock().map_err(|e| e.to_string())?
        } else {
            match self.zotero.try_lock() {
                Ok(guard) => guard,
                Err(_) => return Ok(key_zotero::plugin::Outcome::default()),
            }
        };
        let progress = self.zotero_progress.clone();
        let outcome = key_zotero::plugin::sync(&self.store, force, &|p| {
            if let Ok(mut current) = progress.lock() {
                *current = Some(p);
            }
        });
        *self.zotero_progress.lock().map_err(|e| e.to_string())? = None;
        if outcome.as_ref().is_ok_and(|o| o.ran) {
            self.indexer.wake();
            self.openalex.wake();
        }
        outcome
    }

    /// A key-store source the reader knows by content hash (or id, before hashing).
    pub fn reader_source(&self, hash: &str) -> Option<(Source, PathBuf)> {
        let source = self.store.source_by_hash(hash).ok()??;
        let path = source.file_path()?;
        Some((source, path))
    }

    pub fn dispatch(&self, command: &str, args: &Json, root: &Path) -> Option<Result<Output, String>> {
        if let Some(result) = super::models_commands::dispatch(&self.store, &self.indexer, command, args) {
            return Some(result);
        }
        if let Some(result) = super::source_move::dispatch(self, command, args, root) {
            return Some(result);
        }
        if let Some(result) = super::media_commands::dispatch_with_fetch(&self.store, command, args, &super::media_fetch::fetch) {
            return Some(result.and_then(|value| {
                if matches!(command,"store_source_import_url"|"store_web_clip_import"|"store_web_meta_apply"|"store_media_import_file") {self.indexer.wake();if let Some(id)=value.get("id").and_then(Json::as_str){self.openalex.focus(id);}self.openalex.wake();}
                // Sources saved from the web take their site's icon in the background.
                if matches!(command, "store_source_import_url" | "store_web_clip_import") {
                    if let (Some(id), Some(url)) = (value.get("id").and_then(Json::as_str), value.get("url").and_then(Json::as_str).or(args.get("url").and_then(Json::as_str))) {
                        let html = args.get("html").and_then(Json::as_str).map(String::from).or_else(|| args.get("htmlPath").and_then(Json::as_str).and_then(|p| std::fs::read(p).ok()).filter(|b| b.len() <= key_store::web_meta::MAX_HTML_BYTES).map(|b| String::from_utf8_lossy(&b).into_owned()));
                        super::site_icons::capture_later(self.store.clone(), id.to_string(), url.to_string(), html, Vec::new());
                    }
                }
                json_output(value)
            }));
        }
        let result = match command {
            "store_sources" => self.parse::<ListQuery>(args).and_then(|q| json_output(self.store.list_sources(&q)?)),
            "store_summary" => self.store.summary().and_then(|(sources, notes)| json_output(serde_json::json!({ "sources": sources, "notes": notes }))),
            "store_facets" => self.parse::<ListQuery>(args).and_then(|q| json_output(self.store.facets(&q)?)),
            // The library's "N sources selected" panel: counts, shared values and duplicates.
            "store_selection_overview" => arg::<Vec<String>>(args, "ids").and_then(|ids| json_output(self.store.selection_overview(&ids)?)),
            // A source merged into another answers as the one it became.
            "store_source" => arg::<String>(args, "id").and_then(|id| json_output(self.store.source(&self.store.resolve_source_id(&id)?)?)),
            // "Already in library": which of these works the library has, and how it knows.
            "store_match_identifiers" => arg::<Option<Vec<key_store::matching::MatchQuery>>>(args, "works")
                .and_then(|works| json_output(self.store.match_identifiers(&works.unwrap_or_default())?)),
            "store_create" => arg::<SourceInput>(args, "source").and_then(|input| {
                let source = self.store.insert_source(input)?;
                self.indexer.wake();
                self.openalex.wake();
                json_output(source)
            }),
            "store_update" => (|| {
                let id: String = arg(args, "id")?;
                let patch: Map<String, Json> = arg(args, "patch")?;
                // The user's own edits are journaled (undo) and mark the fields as set by hand.
                let source = if arg::<Option<bool>>(args, "byHand")?.unwrap_or(false) {
                    let edit = key_store::BatchEdit { patch, by_hand: true, ..Default::default() };
                    self.store.edit_sources(std::slice::from_ref(&id), &edit, None)?;
                    self.hygiene.wake();
                    self.store.source(&id)?.ok_or("Source not found")?
                } else {
                    self.store.update_source(&id, &patch)?
                };
                self.indexer.wake();
                self.openalex.wake();
                json_output(source)
            })(),
            "store_trash" => (|| json_output(self.store.trash_sources(&arg::<Vec<String>>(args, "ids")?, arg::<Option<bool>>(args, "trashed")?.unwrap_or(true))?.affected))(),
            "store_delete" => arg::<Vec<String>>(args, "ids").and_then(|ids| json_output(self.store.delete(&ids)?)),
            "store_bulk_tag" => (|| {
                let ids: Vec<String> = arg(args, "ids")?;
                let add: Option<Vec<String>> = arg(args, "add")?;
                let remove: Option<Vec<String>> = arg(args, "remove")?;
                let edit = key_store::BatchEdit { tags_add: add.unwrap_or_default(), tags_remove: remove.unwrap_or_default(), by_hand: true, ..Default::default() };
                json_output(self.store.edit_sources(&ids, &edit, None)?.affected)
            })(),
            "store_tag_index" => self.store.tag_index().and_then(json_output),
            "store_tag_apply" => arg::<key_store::TagOperation>(args, "operation").and_then(|op| json_output(self.store.apply_tags(&op)?)),
            // Several tag operations as one journal entry (the tag manager's "Apply" of a plan).
            "store_tag_apply_many" => (|| {
                let ops: Vec<key_store::TagOperation> = arg(args, "operations")?;
                let label: Option<String> = arg(args, "label")?;
                let result = self.store.apply_tag_operations(&ops, label.as_deref())?;
                // `withIndex`: what the manager needs next without a second call: the whole tag
                // index when items changed, or only the tag tree when just the tree did.
                if arg::<Option<bool>>(args, "withIndex")?.unwrap_or(false) {
                    let mut out = serde_json::to_value(&result).map_err(|e| e.to_string())?;
                    if ops.iter().any(|op| !op.replace.is_empty() || op.property.is_some()) {
                        out["index"] = self.store.tag_index()?;
                    } else {
                        out["tree"] = self.store.tag_tree()?;
                    }
                    return json_output(out);
                }
                json_output(result)
            })(),
            "store_tag_restore" => arg::<key_store::TagSnapshot>(args, "snapshot").and_then(|s| json_output(self.store.restore_tags(&s)?)),
            "store_retag" => (|| json_output(self.store.retag(&arg::<Vec<String>>(args, "from")?, &arg::<String>(args, "to")?)?))(),
            "store_collections" => json_output(self.store.collections().unwrap_or_default()),
            "store_collection_create" => (|| {
                let name: String = arg(args, "name")?;
                let parent: Option<String> = arg(args, "parentId")?;
                json_output(self.store.create_collection_undoable(&name, parent.as_deref())?.0)
            })(),
            "store_collection_update" => (|| {
                let id: String = arg(args, "id")?;
                let name: Option<String> = arg(args, "name")?;
                let parent: Option<Option<String>> = args.get("parentId").map(|v| v.as_str().map(String::from));
                self.store.update_collection_undoable(&id, name.as_deref(), parent.as_ref().map(|p| p.as_deref()))?;
                json_output(true)
            })(),
            "store_collection_reorder" => (|| {
                let parent: Option<String> = arg(args, "parentId")?;
                self.store.reorder_collections_undoable(parent.as_deref(), &arg::<Vec<String>>(args, "ids")?)?;
                json_output(true)
            })(),
            // Small JSON settings the renderer keeps per workspace (the sidebar's order and folders).
            "store_ui_get" => arg::<String>(args, "key").and_then(|key| {
                let value = self.store.meta(&format!("ui.{key}"))?;
                json_output(value.and_then(|v| serde_json::from_str::<Json>(&v).ok()))
            }),
            "store_ui_set" => (|| {
                let key: String = arg(args, "key")?;
                let value: Json = arg(args, "value")?;
                self.store.set_meta(&format!("ui.{key}"), &value.to_string())?;
                json_output(true)
            })(),
            "store_collection_delete" => arg::<String>(args, "id").and_then(|id| {
                self.store.delete_collection_undoable(&id)?;
                json_output(())
            }),
            "store_membership" => (|| {
                json_output(
                    self.store
                        .file_sources(&arg::<String>(args, "collectionId")?, &arg::<Vec<String>>(args, "ids")?, arg::<Option<bool>>(args, "present")?.unwrap_or(true))?
                        .affected,
                )
            })(),
            // Without a source: the workspace's standalone notes.
            "store_notes" => arg::<Option<String>>(args, "sourceId").and_then(|id| match id {
                Some(id) => json_output(self.store.notes(&id)?),
                None => json_output(self.store.standalone_notes()?),
            }),
            "store_note" => arg::<String>(args, "id").and_then(|id| json_output(self.store.note(&id)?)),
            "store_page_chunk" => (|| {
                let chunk = self.store.page_chunk(&arg::<String>(args, "sourceId")?, arg::<i64>(args, "page")?)?;
                json_output(chunk.map(|id| id.to_string()))
            })(),
            "store_note_save" => (|| {
                let id: Option<String> = arg(args, "id")?;
                let source: Option<String> = arg(args, "sourceId")?;
                let title: Option<String> = arg(args, "title")?;
                let body: String = arg(args, "body")?;
                let note = self.store.save_note(id.as_deref(), source.as_deref(), &title.unwrap_or_default(), &body, None)?;
                // Searchable as soon as it is saved; a failure leaves it for the indexer to retry.
                if let Err(error) = self.indexer.index_note(&note) {
                    eprintln!("Key note indexing for {}: {error}", note.id);
                }
                json_output(note)
            })(),
            // A note's page metadata: `patch` holds `fields`, `properties` and `appearance`
            // objects, each merged (null removes a key). Never touches the text.
            "store_note_meta" => (|| {
                let id: String = arg(args, "id")?;
                let patch: Map<String, Json> = arg(args, "patch")?;
                json_output(self.store.update_note_meta(&id, &patch)?)
            })(),
            "store_note_delete" => arg::<String>(args, "id").and_then(|id| {
                self.store.delete_note_undoable(&id)?;
                json_output(())
            }),
            // Cross-references: what an item links to and what links to it, and the items a
            // link can point at (notes, sources, highlights, canvases).
            "store_links" => (|| json_output(self.store.item_links(&arg::<String>(args, "kind")?, &arg::<String>(args, "id")?)?))(),
            "store_highlight_uses" => (|| json_output(self.store.highlight_uses(&arg::<String>(args, "sourceId")?, &arg::<String>(args, "highlightId")?)?))(),
            "store_link_targets" => (|| {
                let text: Option<String> = arg(args, "text")?;
                let kinds: Option<Vec<String>> = arg(args, "kinds")?;
                let limit: Option<usize> = arg(args, "limit")?;
                json_output(self.store.link_targets(&text.unwrap_or_default(), &kinds.unwrap_or_default(), limit.unwrap_or(8))?)
            })(),
            "store_canvases" => self.store.canvases().and_then(json_output),
            "store_canvas" => arg::<String>(args, "id").and_then(|id| json_output(self.store.canvas(&id)?)),
            "store_canvas_save" => (|| {
                let id: Option<String> = arg(args, "id")?;
                let title: Option<String> = arg(args, "title")?;
                let doc: Option<Json> = arg(args, "doc")?;
                json_output(self.store.save_canvas(id.as_deref(), title.as_deref(), doc.as_ref())?)
            })(),
            "store_canvas_delete" => arg::<String>(args, "id").and_then(|id| json_output(self.store.delete_canvas(&id)?)),
            // Filters to offer while the user types, counted within the current view.
            "store_suggest" => (|| {
                let text: String = arg(args, "text")?;
                let per_group: Option<usize> = arg(args, "perGroup")?;
                let view: ListQuery = self.parse(args)?;
                json_output(self.store.suggest(&text, &view, per_group.unwrap_or(5))?)
            })(),
            "store_search" => self.parse::<SearchQuery>(args).and_then(|query| {
                // One or two letters are still being typed; meaning needs a real word.
                let letters = query.text.chars().filter(|c| c.is_alphanumeric()).count();
                let wants_vector = query.mode.as_deref() != Some("keyword") && letters >= 3;
                let vector = if wants_vector { self.indexer.embed_query(&query.text) } else { None };
                json_output(self.store.search(&query, vector.as_deref())?)
            }),
            "store_status" => (|| {
                let counts = self.store.list_sources(&ListQuery { limit: Some(0), ..Default::default() })?.counts;
                json_output(json!({
                    "model": self.indexer.model_status(),
                    // Every on-device model (layout, search), for progress in the status bar.
                    "models": super::models_commands::models().list(),
                    "busy": self.indexer.is_busy(),
                    "activity": self.indexer.activity(),
                    "references": self.store.references_activity()?,
                    "enrichment": self.store.enrichment_queue(self.openalex.options().auto)?,
                    // Older PDFs identified and looked up in the background.
                    "backfill": self.store.backfill_status()?,
                    "vectors": self.store.vector_count()?,
                    "counts": counts,
                    // Bulk indexing held on battery (power.rs).
                    "power": super::power::status(self),
                }))
            })(),
            // The renderer reports what the user is working with, so indexing follows them.
            "store_index_priority" => (|| {
                let ids: Vec<String> = arg(args, "ids")?;
                let reason: String = arg(args, "reason")?;
                let priority = key_index::Priority::parse(&reason).ok_or_else(|| format!("Unknown priority {reason}"))?;
                self.indexer.prioritize(&ids, priority);
                json_output(true)
            })(),
            "store_index_control" => (|| {
                let action: String = arg(args, "action")?;
                let ids: Option<Vec<String>> = arg(args, "ids")?;
                match action.as_str() {
                    "pause" => self.indexer.set_paused(true),
                    "resume" => self.indexer.set_paused(false),
                    "retry_failed" => {
                        let count = self.store.retry_failed()?;
                        self.indexer.wake();
                        return json_output(count);
                    }
                    "retry" | "reindex" => {
                        for id in ids.unwrap_or_default() {
                            self.store.set_index_status(&id, "pending", None, 0, 0)?;
                        }
                        self.indexer.wake();
                    }
                    other => return Err(format!("Unknown indexing action {other}")),
                }
                json_output(true)
            })(),
            "store_import_files" => (|| {
                let paths: Vec<PathBuf> = arg(args, "paths")?;
                let collection: Option<String> = arg(args, "collectionId")?;
                let mut created = Vec::new();
                for path in paths {
                    created.push(self.import_file(&path, None, root, collection.as_deref())?);
                }
                self.indexer.wake();
                json_output(created)
            })(),
            "store_import_zotero" => (|| {
                let options: key_zotero::ImportOptions = serde_json::from_value(args.clone()).map_err(|e| e.to_string())?;
                json_output(self.zotero_run(&options, key_zotero::Mode::Import)?)
            })(),
            "store_zotero_location" => json_output(key_zotero::default_data_dir()),
            // The import dialogue: collections with counts, and what the chosen options cover.
            "store_zotero_preview" => (|| {
                let options: key_zotero::ImportOptions = serde_json::from_value(args.clone()).map_err(|e| e.to_string())?;
                json_output(key_zotero::preview(&options)?)
            })(),
            // Every top-level Zotero item, for choosing papers one by one.
            "store_zotero_items" => (|| {
                let options: key_zotero::ImportOptions = serde_json::from_value(args.clone()).map_err(|e| e.to_string())?;
                json_output(key_zotero::items(&options)?)
            })(),
            // Sync through the Key Sync plugin: whether Zotero and the plugin answer, the
            // sync's settings, one sync, and its status.
            "store_zotero_plugin_probe" => json_output(key_zotero::plugin::probe_with(
                Some(&self.store),
                arg::<Option<u16>>(args, "port").ok().flatten(),
                arg::<Option<String>>(args, "token").ok().flatten(),
                &arg::<Option<Vec<PathBuf>>>(args, "tokenFrom").ok().flatten().unwrap_or_default(),
            )),
            "store_zotero_plugin_configure" => (|| {
                let configure: key_zotero::plugin::Configure = serde_json::from_value(args.clone()).map_err(|e| e.to_string())?;
                json_output(key_zotero::plugin::configure(&self.store, configure)?)
            })(),
            // `schedule`: the app's timer asks, and is told when to ask again (`nextMs`);
            // a failure is then an outcome too, so the pace backs off.
            "store_zotero_plugin_sync" => (|| {
                let force = arg::<Option<bool>>(args, "force")?.unwrap_or(false);
                let schedule = arg::<Option<bool>>(args, "schedule")?.unwrap_or(false);
                let root = self.store.root().to_path_buf();
                if force {
                    key_zotero::plugin::reset_delay(&root);
                }
                match self.zotero_plugin_sync(force) {
                    Ok(mut outcome) => {
                        outcome.next_ms = Some(key_zotero::plugin::next_delay(&root, outcome.connection.as_ref(), false));
                        json_output(outcome)
                    }
                    Err(error) => {
                        let next = key_zotero::plugin::next_delay(&root, None, true);
                        if !schedule {
                            return Err(error);
                        }
                        json_output(json!({ "ran": false, "connection": "error", "message": error, "nextMs": next }))
                    }
                }
            })(),
            "store_zotero_plugin_status" => key_zotero::plugin::status(&self.store).and_then(json_output),
            "store_zotero_progress" => self.zotero_progress.lock().map_err(|e| e.to_string()).and_then(|p| json_output(p.clone())),
            "store_zotero_status" => key_zotero::last_run(&self.store).and_then(json_output),
            // Called on a timer while sync is on: cheap unless zotero.sqlite changed.
            "store_zotero_sync" => (|| {
                let force = arg::<Option<bool>>(args, "force")?.unwrap_or(false);
                // The plugin keeps this library in sync instead.
                if key_zotero::plugin::configured(&self.store) {
                    return json_output(json!({ "ran": false, "reason": "plugin" }));
                }
                let Some(options) = key_zotero::last_run(&self.store)?.options else {
                    return json_output(json!({ "ran": false, "reason": "never-imported" }));
                };
                let data_dir = options.data_dir.clone().or_else(key_zotero::default_data_dir).ok_or("No Zotero library found.")?;
                if !force && !key_zotero::changed_since_last_run(&self.store, &data_dir, 4000)? {
                    return json_output(json!({ "ran": false }));
                }
                let Ok(_running) = self.zotero.try_lock() else {
                    return json_output(json!({ "ran": false, "reason": "busy" }));
                };
                drop(_running);
                let report = self.zotero_run(&options, key_zotero::Mode::Sync)?;
                json_output(json!({ "ran": true, "report": report }))
            })(),
            "store_attach_file" => (|| {
                let id: String = arg(args, "id")?;
                let path: PathBuf = arg(args, "path")?;
                // `keepPrevious`: the file the source had stays as another full text (a saved page
                // when its PDF comes); `carryFrom`: the browser's scratch library analysed it already.
                let keep: bool = arg::<Option<bool>>(args, "keepPrevious")?.unwrap_or(false);
                if let Some(from) = arg::<Option<PathBuf>>(args, "carryFrom")?.filter(|p| p.is_absolute()) {
                    if let Ok(hash) = key_index::file_hash(&path) {
                        if let Err(error) = self.store.carry_analysis(&hash, &from) {
                            eprintln!("Key: the analysis could not be carried over: {error}");
                        }
                    }
                }
                let source = if keep { self.attach_keeping(&id, &path, root)? } else { self.attach_file(&id, &path, root)? };
                self.indexer.wake();
                json_output(source)
            })(),
            // Full texts: a PDF, a saved web page or both (key-store full_text.rs).
            "store_full_texts" => arg::<String>(args, "id").and_then(|id| json_output(self.store.full_texts(&id)?)),
            "store_full_text_add" => (|| {
                let id: String = arg(args, "id")?;
                let path: PathBuf = arg(args, "path")?;
                let primary: bool = arg::<Option<bool>>(args, "primary")?.unwrap_or(false);
                let source = self.store.source(&id)?.ok_or("Source not found")?;
                let result = if source.file_path().is_none() || primary {
                    self.attach_keeping(&id, &path, root)?
                } else {
                    let hash = key_index::file_hash(&path)?;
                    let stored = self.stored_path(&path, &hash, root)?;
                    let (_, _, mime) = classify(&stored);
                    let size = std::fs::metadata(&stored).map(|m| m.len() as i64).ok();
                    if source.file_hash() != Some(hash.as_str()) {
                        self.store.add_other_full_text(&id, &hash, &stored.to_string_lossy(), Some(&mime), size)?;
                    }
                    source
                };
                self.indexer.wake();
                json_output(json!({ "source": result, "fullTexts": self.store.full_texts(&id)? }))
            })(),
            // What the browser captured as a source's full text: its PDF, or its page when no
            // PDF came (the article alone when the page has all of it, else the whole page).
            "store_full_text_capture" => (|| {
                let id: String = arg(args, "id")?;
                let kind: String = arg(args, "kind")?;
                let url: String = arg(args, "url")?;
                let reason: Option<String> = arg(args, "reason")?;
                if !(url.starts_with("https://") || url.starts_with("http://")) || url.len() > 16_000 {
                    return Err("The full text's address must be an http(s) address".into());
                }
                if reason.as_ref().is_some_and(|r| r.chars().count() > 300) {
                    return Err("The reason is too long".into());
                }
                let source = self.store.source(&id)?.ok_or("Source not found")?;
                let scratch = std::env::temp_dir().join(format!("key-full-text-{}", key_store::new_id()));
                let cleanup = scopeguard_dir(&scratch);
                let (path, mode) = match kind.as_str() {
                    "pdf" => {
                        let path: PathBuf = arg(args, "path")?;
                        let mut head = [0u8; 5];
                        use std::io::Read;
                        std::fs::File::open(&path).and_then(|mut f| f.read_exact(&mut head)).map_err(|_| "The PDF could not be read")?;
                        if &head != b"%PDF-" {
                            return Err("This file is not a PDF".into());
                        }
                        (path, None)
                    }
                    "page" => {
                        let html = match arg::<Option<String>>(args, "htmlPath")? {
                            Some(file) => {
                                use std::io::Read;
                                let mut bytes = Vec::new();
                                std::fs::File::open(&file).map_err(|e| e.to_string())?.take((key_store::web_meta::MAX_HTML_BYTES + 1) as u64).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
                                if bytes.len() > key_store::web_meta::MAX_HTML_BYTES {
                                    return Err("Page exceeds 8 MiB".into());
                                }
                                String::from_utf8(bytes).map_err(|_| "The page is not UTF-8 HTML")?
                            }
                            None => self.store.html_hint(&id)?.map(|(html, _)| html).ok_or("Key no longer has this page. Open it in the browser, then retry.")?,
                        };
                        let (snapshot, mode) = key_store::media::web_import::page_full_text(&html, &url, source.title())?;
                        std::fs::create_dir_all(&scratch).map_err(|e| e.to_string())?;
                        let path = scratch.join("Page.html");
                        std::fs::write(&path, snapshot).map_err(|e| e.to_string())?;
                        (path, Some(mode))
                    }
                    _ => return Err("A captured full text is a PDF or a page".into()),
                };
                // A PDF becomes the source's full text over a saved page; a page only when the
                // source has none.
                let primary_is_page = source.field("mime").is_some_and(|m| m == "text/html");
                let result = if source.file_path().is_none() || (kind == "pdf" && primary_is_page) {
                    self.attach_keeping(&id, &path, root)?
                } else {
                    let hash = key_index::file_hash(&path)?;
                    let stored = self.stored_path(&path, &hash, root)?;
                    let (_, _, mime) = classify(&stored);
                    let size = std::fs::metadata(&stored).map(|m| m.len() as i64).ok();
                    if source.file_hash() != Some(hash.as_str()) {
                        self.store.add_other_full_text(&id, &hash, &stored.to_string_lossy(), Some(&mime), size)?;
                    }
                    source
                };
                drop(cleanup);
                let capture = json!({"kind": kind, "mode": mode, "url": url, "via": "browser", "reason": reason, "capturedAt": key_store::now_ms()});
                let result = self.store.record_full_text_capture(&result.id, &capture)?;
                if kind == "page" {
                    self.store.clear_html_hint(&id)?;
                }
                self.indexer.wake();
                json_output(json!({ "source": result, "fullTexts": self.store.full_texts(&id)?, "capture": capture }))
            })(),
            "store_full_text_primary" => (|| {
                let id: String = arg(args, "id")?;
                let hash: String = arg(args, "hash")?;
                let other = self.store.full_texts(&id)?.into_iter().find(|f| f.hash == hash && !f.primary).ok_or("That full text is not kept for this source")?;
                let source = self.attach_keeping(&id, Path::new(&other.path), root)?;
                self.store.remove_other_full_text(&id, &hash)?;
                self.indexer.wake();
                json_output(json!({ "source": source, "fullTexts": self.store.full_texts(&id)? }))
            })(),
            "store_full_text_remove" => (|| {
                let id: String = arg(args, "id")?;
                let hash: String = arg(args, "hash")?;
                self.store.remove_other_full_text(&id, &hash)?;
                json_output(json!({ "fullTexts": self.store.full_texts(&id)? }))
            })(),
            // The publisher's page Find PDF landed on: its structure folds into the PDF's layout
            // now when the PDF's is stored, else when the indexer has stored it (key-index html_align.rs).
            "store_structure_hint" => (|| {
                let id: String = arg(args, "id")?;
                let html: String = arg(args, "html")?;
                let url: Option<String> = arg(args, "url")?;
                if html.len() > 40 * 1024 * 1024 {
                    return Err("The page is too large".into());
                }
                self.store.set_html_hint(&id, &html, url.as_deref())?;
                let applied = key_index::html_align::apply_html_hint(&self.store, &id)?;
                json_output(json!({ "applied": applied.is_some(), "pending": applied.is_none(), "alignment": applied }))
            })(),
            "store_structure_alignment" => arg::<String>(args, "id").and_then(|id| {
                let found = self.store.structure_alignment(&id)?;
                json_output(found.map(|a| {
                    let mut report: Json = serde_json::from_str(&a.report).unwrap_or(Json::Null);
                    if let Some(labels) = report.get_mut("labels").and_then(Json::as_array_mut) {
                        labels.truncate(50);
                    }
                    json!({ "fileHash": a.file_hash, "url": a.url, "accepted": a.accepted, "confidence": a.confidence, "alignedAt": a.aligned_at, "report": report })
                }))
            }),
            // Document analysis: how a source was read, its Markdown and its bibliography.
            "store_analysis" => arg::<String>(args, "id").and_then(|id| {
                json_output(json!({
                    "analysis": self.store.analysis(&id)?,
                    "references": self.store.references(&id)?,
                    "citations": self.store.citations(&id)?,
                    "sections": self.store.sections(&id)?,
                    "layoutModel": self.indexer.layout_model(),
                    // missing | downloading | ready | failed: the model may still be on its way.
                    "layoutModelState": super::models_commands::models().status(key_models::LAYOUT).map(|s| s.state).unwrap_or_default(),
                    "indexStatus": self.store.source(&id)?.map(|s| s.index_status),
                    // Where indexing has got with it, while it runs (stage, pages, passages).
                    "job": self.indexer.job(&id),
                }))
            }),
            // A saved web page's reference list, found in its HTML by the shell: stored as the
            // PDF analysis' are, then looked up by the reference worker the same way.
            // Saved web pages: which source a page is, and the fields its metadata fills.
            "store_web_page_find" => (|| {
                let url: String = arg(args, "url")?;
                let doi: Option<String> = arg(args, "doi")?;
                json_output(self.store.find_web_page(&url, doi.as_deref())?)
            })(),
            "store_web_page_apply" => (|| {
                let id: String = arg(args, "id")?;
                let meta: key_store::web_pages::PageMeta = arg(args, "meta")?;
                let captured_at: String = arg(args, "capturedAt")?;
                let mut existing = match arg::<Option<String>>(args, "existingId")? {
                    Some(existing) => self.store.source(&existing)?,
                    None => None,
                };
                // What it was before the page became its file (attaching makes it a web source).
                if let (Some(source), Some(kind)) = (existing.as_mut(), arg::<Option<String>>(args, "existingKind")?) {
                    source.kind = kind;
                }
                let had_file = arg::<Option<bool>>(args, "existingHadFile")?.unwrap_or(false);
                json_output(self.store.apply_web_page(&id, &meta, &captured_at, existing.as_ref(), had_file)?)
            })(),
            "store_web_page_key" => arg::<String>(args, "url").and_then(|url| json_output(key_store::normalize::page_key(&url))),
            "store_web_references" => (|| {
                let id: String = arg(args, "id")?;
                let references: Vec<key_store::ReferenceInput> = arg(args, "references")?;
                let source = self.store.source(&id)?.ok_or("Source not found")?;
                if source.kind != "web" {
                    return Err("Not a saved web page".to_string());
                }
                self.store.set_analysis(&id, "html", None, !references.is_empty())?;
                self.store.replace_references(&id, &references)?;
                self.store
                    .replace_citations(&id, super::reference_worker::CITATIONS_VERSION, !references.is_empty(), None, &[])?;
                self.references.focus(&id);
                json_output(self.store.analysis(&id)?)
            })(),
            "store_markdown" => arg::<String>(args, "id").and_then(|id| json_output(self.store.markdown(&id)?)),
            "store_reanalyze" => arg::<String>(args, "id").and_then(|id| {
                self.store.reanalyze(&id)?;
                self.indexer.prioritize(std::slice::from_ref(&id), key_index::Priority::Opened);
                self.references.focus(&id);
                json_output(true)
            }),
            "store_analysis_options" => (|| {
                if let Some(model) = arg::<Option<bool>>(args, "layoutModel")? {
                    self.indexer.set_layout_model(model);
                }
                let engine = if self.indexer.layout_model() { "layout-onnx" } else { "layout" };
                if arg::<Option<bool>>(args, "reanalyzeOutdated")?.unwrap_or(false) {
                    self.store.reanalyze_outdated(engine)?;
                    self.indexer.wake();
                }
                json_output(json!({ "layoutModel": self.indexer.layout_model(), "outdated": self.store.outdated_analyses(engine)? }))
            })(),
            "store_provenance" => arg::<String>(args, "id").and_then(|id| json_output(self.store.property_provenance(&id)?)),
            // Reading status and history (key-store reading.rs): by id, or by a reader's hash.
            "store_reading" => arg::<String>(args, "id").and_then(|id| json_output(self.store.reading(&self.reading_id(&id)?)?)),
            "store_reading_event" => (|| {
                let id = self.reading_id(&arg::<String>(args, "id")?)?;
                let kind = arg::<Option<String>>(args, "kind")?.unwrap_or_else(|| "page".into());
                json_output(self.store.reading_event(&id, &kind, arg(args, "page")?, arg(args, "pageCount")?)?)
            })(),
            "store_set_reading_status" => (|| {
                // By id, or a reader's content hash.
                let ids = arg::<Vec<String>>(args, "ids")?.iter().map(|id| self.reading_id(id)).collect::<Result<Vec<_>, _>>()?;
                json_output(self.store.set_reading_status(&ids,arg::<Option<String>>(args, "status")?.as_deref())?)
            })(),
            // Related items: linked by hand (journaled), and what the library knows on its own.
            "store_related" => arg::<String>(args, "id").and_then(|id| json_output(self.store.related_sources(&self.store.resolve_source_id(&id)?)?)),
            "store_link_related" => (|| {
                let linked = arg::<Option<bool>>(args, "linked")?.unwrap_or(true);
                json_output(self.store.link_related(&arg::<String>(args, "a")?, &arg::<String>(args, "b")?, linked)?)
            })(),
            _ => {
                return super::openalex::dispatch(self, command, args)
                    .or_else(|| super::hygiene::dispatch(self, command, args))
                    .or_else(|| super::fill_commands::dispatch(self, command, args))
                    .or_else(|| super::linked_folders::dispatch(self, command, args, root))
                    .or_else(|| super::core_commands::dispatch(self, command, args))
                    .or_else(|| super::cite_commands::dispatch(self, command, args))
                    .or_else(|| super::cite_check::dispatch(self, command, args))
                    .or_else(|| super::biblio_commands::dispatch(self, command, args, root))
                    .or_else(|| super::export_commands::dispatch(self, command, args, root))
                    .or_else(|| super::endnote_commands::dispatch(self, command, args))
                    .or_else(|| super::workspace_settings::dispatch(self, command, args))
                    .or_else(|| super::plugin_data_commands::dispatch(self, command, args))
                    .or_else(|| super::power::dispatch(self, command, args));
            }
        };
        Some(result)
    }

    /// A source id from an id or a reader's content hash.
    fn reading_id(&self, id: &str) -> Result<String, String> {
        match self.store.source_by_hash(id)? {
            Some(source) => Ok(source.id),
            None => Err("Source not found".into()),
        }
    }

    fn parse<T: serde::de::DeserializeOwned>(&self, args: &Json) -> Result<T, String> {
        serde_json::from_value(args.clone()).map_err(|e| e.to_string())
    }

    /// Links a file in place. Files in the system temp folder (downloads) are copied
    /// into the workspace so they outlive the download.
    pub fn import_file(&self, path: &Path, expected_hash: Option<&str>, root: &Path, collection: Option<&str>) -> Result<Json, String> {
        if !path.is_file() {
            return Err(format!("{} is not a file", path.display()));
        }
        if expected_hash.is_none() && key_store::media::import::is_media_file(path)? {
            let source=self.store.import_media_file(path,None,json!({"kind":"file-import"}))?;
            if let Some(collection)=collection {self.store.set_membership(collection,std::slice::from_ref(&source.id),true)?;}
            return Ok(json!({"id":source.id,"hash":source.file_hash(),"title":source.title()}));
        }
        let hash = key_index::file_hash(path)?;
        if let Some(expected) = expected_hash {
            if expected != hash {
                return Err("That file's content differs from the original".into());
            }
            if let Some(mut source) = self.store.source_by_hash(expected)? {
                let mut patch = Map::new();
                patch.insert("filePath".into(), Json::from(path.to_string_lossy().to_string()));
                source = self.store.update_source(&source.id, &patch)?;
                self.indexer.wake();
                return Ok(json!({"hash": hash, "id": source.id, "title": source.title()}));
            }
        }
        if let Some(existing) = self.store.source_by_hash(&hash)? {
            if existing.trashed_at.is_some() {
                self.store.trash(std::slice::from_ref(&existing.id), false)?;
            }
            return Ok(json!({"hash": hash, "id": existing.id, "title": existing.title(), "existing": true}));
        }
        let stored = self.stored_path(path, &hash, root)?;
        let (kind, item_type, mime) = classify(&stored);
        let title = path.file_stem().map(|s| s.to_string_lossy().replace(['_', '-'], " ")).unwrap_or_default();
        let mut fields = Map::new();
        fields.insert("title".into(), Json::from(title));
        fields.insert("itemType".into(), Json::from(item_type));
        fields.insert("filePath".into(), Json::from(stored.to_string_lossy().to_string()));
        fields.insert("fileHash".into(), Json::from(hash.clone()));
        fields.insert("mime".into(), Json::from(mime));
        fields.insert("fileSize".into(), Json::from(std::fs::metadata(&stored).map(|m| m.len()).unwrap_or(0)));
        let source = self.store.insert_source(SourceInput {
            kind: kind.into(),
            collections: collection.map(|c| vec![c.to_string()]).unwrap_or_default(),
            fields,
            ..Default::default()
        })?;
        // A PDF is identified while it is indexed; the file-name title gives way to the
        // work's own unless the user renames it first.
        if kind == "pdf" {
            let record = key_store::Identification { placeholder: Some(source.title().to_string()), ..Default::default() };
            self.store.set_identification(&source.id, &record)?;
        }
        Ok(json!({"hash": hash, "id": source.id, "title": source.title()}))
    }

    /// Commands the existing property, agent-fill and tag UI speaks, served from key-store.
    /// Definition and tag commands always use key-store; per-source ones only when the
    /// hash resolves to a key-store source.
    pub fn compat(&self, command: &str, args: &Json) -> Option<Result<Output, String>> {
        let store = &self.store;
        let source = |key: &str| -> Option<Source> { arg::<String>(args, key).ok().and_then(|h| store.source_by_hash(&h).ok().flatten()) };
        Some(match command {
            "workspace_attributes" => store.property_definitions().and_then(json_output),
            "workspace_save_attribute" => (|| {
                store.save_property_definition(&arg::<String>(args, "name")?, &arg::<Json>(args, "config")?)?;
                json_output(())
            })(),
            "workspace_rename_attribute" => (|| json_output(store.rename_property(&arg::<String>(args, "name")?, &arg::<String>(args, "newName")?)?))(),
            "workspace_delete_attribute" => (|| {
                json_output(store.delete_property(&arg::<String>(args, "name")?, arg::<Option<bool>>(args, "deleteValues")?.unwrap_or(false))?)
            })(),
            "workspace_agent_property" => arg::<String>(args, "name").and_then(|name| json_output(store.agent_recipe(&name)?)),
            "workspace_save_agent_property" => (|| {
                store.save_agent_recipe(&arg::<String>(args, "name")?, &arg::<Json>(args, "config")?)?;
                json_output(())
            })(),
            "library_tags" => (|| {
                let offset = arg::<Option<usize>>(args, "offset")?.unwrap_or(0);
                let limit = arg::<Option<usize>>(args, "limit")?.unwrap_or(200).clamp(1, 1000);
                let mut tags = store.facets(&ListQuery::default())?.tags;
                tags.sort_by(|a, b| a.value.to_lowercase().cmp(&b.value.to_lowercase()));
                let total = tags.len();
                let page: Vec<Json> = tags.into_iter().skip(offset).take(limit).map(|t| json!({"name": t.value, "count": t.count})).collect();
                json_output(json!({"tags": page, "total": total}))
            })(),
            "library_retag" => (|| {
                let to: Option<String> = arg(args, "to")?;
                json_output(json!({"affected": store.retag(&arg::<Vec<String>>(args, "from")?, to.as_deref().unwrap_or(""))?}))
            })(),
            "library_metadata_details" => {
                let source = source("hash")?;
                let names: std::collections::HashMap<String, String> =
                    store.collections().unwrap_or_default().into_iter().map(|c| (c.id, c.name)).collect();
                let collections: Vec<String> = source.collections.iter().filter_map(|id| names.get(id).cloned()).collect();
                json_output(json!({"tags": source.tags, "collections": collections, "properties": source.properties}))
            }
            "library_set_property" => {
                let source = source("hash")?;
                (|| {
                    let mut properties = Map::new();
                    properties.insert(arg::<String>(args, "name")?, arg::<Json>(args, "value")?);
                    let mut patch = Map::new();
                    patch.insert("properties".into(), Json::Object(properties));
                    store.update_source(&source.id, &patch)?;
                    json_output(())
                })()
            }
            "workspace_agent_context" => {
                let source = source("hash")?;
                (|| {
                    let inputs: Vec<String> = arg(args, "inputs")?;
                    let mut context = Map::new();
                    for input in inputs.iter().take(16) {
                        let value = match input.as_str() {
                            "title" => json!(source.title()),
                            "authors" => json!(source.creators.iter().map(|c| c.display()).collect::<Vec<_>>()),
                            "year" => source.fields.get("year").cloned().unwrap_or(Json::Null),
                            "pageCount" => source.fields.get("pageCount").cloned().unwrap_or(Json::Null),
                            "abstract" => json!(source.field("abstract").unwrap_or("")),
                            "pdfText" => json!(store.leading_text(&source.id, 32768)?),
                            _ => return Err("Unknown input".into()),
                        };
                        context.insert(input.clone(), value);
                    }
                    json_output(Json::Object(context))
                })()
            }
            "workspace_apply_property_proposal" => {
                let source = source("hash")?;
                (|| {
                    store.apply_property_proposal(
                        &source.id,
                        &arg::<String>(args, "name")?,
                        &arg::<Json>(args, "value")?,
                        &arg::<Json>(args, "expectedValue")?,
                        &arg::<Json>(args, "provenance")?,
                    )?;
                    json_output(())
                })()
            }
            "workspace_fill_known_property" => (|| {
                // Deterministic copy of known metadata; existing values are kept.
                let name: String = arg(args, "name")?;
                let input: String = arg(args, "input")?;
                let (mut filled, mut skipped) = (0, 0);
                for hash in arg::<Vec<String>>(args, "hashes")?.iter().take(100) {
                    let Some(source) = store.source_by_hash(hash)? else {
                        skipped += 1;
                        continue;
                    };
                    let value = match input.as_str() {
                        "title" => json!(source.title()),
                        "authors" => json!(source.creators.iter().map(|c| c.display()).collect::<Vec<_>>().join("; ")),
                        "year" => source.fields.get("year").cloned().unwrap_or(Json::Null),
                        "pageCount" => source.fields.get("pageCount").cloned().unwrap_or(Json::Null),
                        _ => return Err("Only known document metadata can be copied".into()),
                    };
                    let current = source.properties.get(&name);
                    if value.is_null() || value == json!("") || current.is_some_and(|v| !v.is_null() && v != &json!("")) {
                        skipped += 1;
                        continue;
                    }
                    let mut properties = Map::new();
                    properties.insert(name.clone(), value);
                    let mut patch = Map::new();
                    patch.insert("properties".into(), Json::Object(properties));
                    store.update_source(&source.id, &patch)?;
                    filled += 1;
                }
                json_output(json!({"filled": filled, "skipped": skipped, "method": "Known metadata copied; no AI inference"}))
            })(),
            _ => return None,
        })
    }

    /// Links (or, for downloads, copies) a file to an existing source and re-indexes it.
    pub fn attach_file(&self, id: &str, path: &Path, root: &Path) -> Result<Source, String> {
        let source = self.store.source(id)?.ok_or("Source not found")?;
        let hash = key_index::file_hash(path)?;
        let stored = self.stored_path(path, &hash, root)?;
        let (kind, _, mime) = classify(&stored);
        let mut patch = Map::new();
        patch.insert("filePath".into(), Json::from(stored.to_string_lossy().to_string()));
        patch.insert("fileHash".into(), Json::from(hash));
        patch.insert("mime".into(), Json::from(mime));
        patch.insert("fileSize".into(), Json::from(std::fs::metadata(&stored).map(|m| m.len()).unwrap_or(0)));
        if matches!(source.kind.as_str(), "reference" | "web") {
            patch.insert("kind".into(), Json::from(kind));
        }
        let updated = self.store.update_source(id, &patch)?;
        self.store.set_index_status(id, "pending", None, 0, 0)?;
        Ok(updated)
    }

    /// Attaches a file as the source's primary full text; the file it had (a PDF or a saved page)
    /// stays as another one of its full texts.
    pub fn attach_keeping(&self, id: &str, path: &Path, root: &Path) -> Result<Source, String> {
        let before = self.store.source(id)?.ok_or("Source not found")?;
        let mut updated = self.attach_file(id, path, root)?;
        // A PDF and a saved page swap: the source is the kind of its primary full text.
        if matches!(before.kind.as_str(), "pdf" | "web") {
            let kind = updated.file_path().map(|p| classify(&p).0).unwrap_or("reference");
            if matches!(kind, "pdf" | "web") && kind != updated.kind {
                let mut patch = Map::new();
                patch.insert("kind".into(), Json::from(kind));
                updated = self.store.update_source(id, &patch)?;
            }
        }
        if let (Some(old_path), Some(old_hash)) = (before.file_path(), before.file_hash()) {
            if updated.file_hash() != Some(old_hash) && old_path.is_file() {
                let mime = before.field("mime").map(String::from).unwrap_or_else(|| classify(&old_path).2.to_string());
                let size = before.fields.get("fileSize").and_then(Json::as_i64);
                self.store.add_other_full_text(id, old_hash, &old_path.to_string_lossy(), Some(&mime), size)?;
            }
        }
        if let Some(hash) = updated.file_hash() {
            self.store.remove_other_full_text(id, hash)?;
        }
        Ok(updated)
    }

    /// Files from the system temp folder (downloads) are copied into the workspace.
    /// Keeps an image a note shows in the workspace's `media` folder, named by its content,
    /// and answers the path notes reference it by (relative, so the workspace can move).
    pub fn save_media(&self, args: &Json, bytes: &[u8], root: &Path) -> Result<Output, String> {
        let name: Option<String> = arg(args, "name")?;
        let mime: Option<String> = arg(args, "mime")?;
        let path: Option<PathBuf> = arg(args, "path")?;
        let data = match (&path, bytes.is_empty()) {
            (_, false) => bytes.to_vec(),
            (Some(path), true) => std::fs::read(path).map_err(|e| format!("Couldn't read {}: {e}", path.display()))?,
            (None, true) => return Err("No image to save".into()),
        };
        let from_name = name.as_deref().map(Path::new).or(path.as_deref()).and_then(|p| p.extension()).and_then(|e| e.to_str());
        let extension = media_extension(from_name, mime.as_deref(), &data).ok_or("Not an image Key can show")?;
        use sha2::Digest;
        let hash: String = sha2::Sha256::digest(&data).iter().map(|b| format!("{b:02x}")).collect();
        let file = format!("{hash}.{extension}");
        let directory = root.join("media");
        std::fs::create_dir_all(&directory).map_err(|e| e.to_string())?;
        let target = directory.join(&file);
        if !target.is_file() {
            // Written aside first, so a half-written file is never shown.
            let partial = directory.join(format!(".{file}.partial"));
            std::fs::write(&partial, &data).map_err(|e| e.to_string())?;
            std::fs::rename(&partial, &target).map_err(|e| e.to_string())?;
        }
        json_output(json!({"src": format!("media/{file}"), "size": data.len()}))
    }

    fn stored_path(&self, path: &Path, hash: &str, root: &Path) -> Result<PathBuf, String> {
        let temporary = path.starts_with(std::env::temp_dir()) || path.to_string_lossy().contains("/T/");
        if !temporary {
            return Ok(path.to_path_buf());
        }
        let directory = root.join("files");
        std::fs::create_dir_all(&directory).map_err(|e| e.to_string())?;
        let extension = path.extension().and_then(|e| e.to_str()).unwrap_or("bin");
        let target = directory.join(format!("{hash}.{extension}"));
        std::fs::copy(path, &target).map_err(|e| e.to_string())?;
        Ok(target)
    }

    // ── Reader support ─────────────────────────────────────

    pub fn source_info(&self, hash: &str) -> Option<Result<Output, String>> {
        let (source, path) = self.reader_source(hash)?;
        let size = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        Some(json_output(json!({"hash": hash, "size": size, "title": source.title()})))
    }

    pub fn source_range(&self, hash: &str, offset: u64, length: usize) -> Option<Result<Vec<u8>, String>> {
        let (_, path) = self.reader_source(hash)?;
        Some((|| {
            let mut file = std::fs::File::open(&path).map_err(|e| format!("The linked file is unavailable: {e}"))?;
            file.seek(SeekFrom::Start(offset)).map_err(|e| e.to_string())?;
            let mut buffer = vec![0; length.min(32 * 1024 * 1024)];
            let mut filled = 0;
            while filled < buffer.len() {
                let read = file.read(&mut buffer[filled..]).map_err(|e| e.to_string())?;
                if read == 0 {
                    break;
                }
                filled += read;
            }
            buffer.truncate(filled);
            Ok(buffer)
        })())
    }

    /// Opens a key-store PDF in the reader companion without the legacy analysis pipeline.
    pub fn begin_companion(
        &self,
        hash: &str,
        native: &NativePdfService,
        companions: &CompanionStore,
        legacy: key_library::Library,
    ) -> Option<Result<super::CompanionSnapshotDto, String>> {
        let (source, path) = self.reader_source(hash)?;
        // An open document's analysis goes first.
        self.indexer.prioritize(std::slice::from_ref(&source.id), key_index::Priority::Opened);
        self.references.focus(&source.id);
        Some((|| {
            if let Ok(snapshot) = companions.storage.snapshot(hash) {
                companions.reader_ids.lock().map_err(|_| "Reader registry poisoned")?.insert(hash.to_string());
                return Ok(snapshot);
            }
            let Reply::Document(mut document) = native.request(|reply| Request::OpenFile { id: hash.to_string(), path: path.clone(), reply })? else {
                return Err("Unexpected open reply".into());
            };
            if document.title.as_deref().unwrap_or("").is_empty() {
                document.title = Some(source.title().to_string());
            }
            let pages = document.pages.len();
            let stored = super::reference_worker::stored_analysis(&self.store, &source.id, &document);
            let generation = companions.storage.begin(hash.to_string(), document);
            companions.storage.set_document_hash(hash, generation, hash.to_string());
            companions.storage.keep_in_memory(hash, generation);
            let chunks = source.indexed_chunks.max(0) as usize;
            companions.storage.set_semantic_progress(hash, generation, "indexed", chunks, chunks.max(pages));
            // References and citations for the reader; very long documents skip it so the
            // shared PDF engine stays responsive.
            if let Some((analysis, lookups_pending)) = stored {
                super::install_stored_companion_analysis(companions.clone(), legacy, hash.to_string(), generation, analysis, lookups_pending);
            } else if pages <= 150 {
                super::begin_store_companion_analysis(companions.clone(), native.clone(), legacy, hash.to_string(), path, generation);
            } else {
                companions.storage.finish(hash, generation);
            }
            companions.reader_ids.lock().map_err(|_| "Reader registry poisoned")?.insert(hash.to_string());
            companions.storage.snapshot(hash)
        })())
    }

    pub fn page_path(&self, hash: &str) -> Option<PathBuf> {
        self.reader_source(hash).map(|(_, path)| path)
    }

    pub fn annotations(&self, command: &str, args: &Json) -> Option<Result<Output, String>> {
        let hash: String = arg(args, "hash").ok()?;
        let source = self.store.source_by_hash(&hash).ok()??;
        Some(match command {
            "library_annotations" => self.store.annotations(&source.id).and_then(json_output),
            "library_apply_annotations" => (|| {
                let upserts: Vec<Json> = arg(args, "upserts")?;
                let deleted: Vec<String> = arg(args, "deleted")?;
                self.store.apply_annotations(&source.id, &upserts, &deleted)?;
                json_output(())
            })(),
            "library_save_annotations" | "library_import_annotations" => (|| {
                let annotations: Vec<Json> = arg(args, "annotations")?;
                self.store.replace_annotations(&source.id, &annotations)?;
                json_output(())
            })(),
            _ => return None,
        })
    }

    pub fn search_target(&self, id: &str) -> Option<Result<Output, String>> {
        let chunk: i64 = id.parse().ok()?;
        Some(match self.store.passage(chunk) {
            Ok(Some(passage)) => json_output(passage),
            Ok(None) => Err("This search passage is no longer available. Search again.".into()),
            Err(error) => Err(error),
        })
    }
}

/// Removes a scratch folder when dropped.
struct ScratchDir(PathBuf);
impl Drop for ScratchDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}
fn scopeguard_dir(path: &Path) -> ScratchDir {
    ScratchDir(path.to_path_buf())
}

fn classify(path: &Path) -> (&'static str, &'static str, String) {
    let extension = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    match extension.as_str() {
        "pdf" => ("pdf", "document", "application/pdf".into()),
        "html" | "htm" => ("web", "webpage", "text/html".into()),
        "mp4" | "mov" | "m4v" | "webm" | "mkv" => ("video", "video", format!("video/{extension}")),
        "mp3" | "m4a" | "wav" | "aac" | "flac" | "ogg" => ("audio", "audio", format!("audio/{extension}")),
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "heic" | "tif" | "tiff" => ("image", "image", format!("image/{extension}")),
        "txt" | "md" => ("file", "document", "text/plain".into()),
        _ => ("file", "document", "application/octet-stream".into()),
    }
}

/// The extension a note image is stored under: from its name or type, else its first bytes.
fn media_extension(name: Option<&str>, mime: Option<&str>, data: &[u8]) -> Option<&'static str> {
    const KNOWN: [&str; 8] = ["png", "jpg", "gif", "webp", "svg", "avif", "bmp", "heic"];
    let normal = |e: &str| match e.to_ascii_lowercase().as_str() {
        "jpeg" | "jpg" => Some("jpg"),
        other => KNOWN.iter().copied().find(|k| *k == other),
    };
    if let Some(found) = name.and_then(normal) {
        return Some(found);
    }
    if let Some(found) = mime.and_then(|m| m.strip_prefix("image/")).map(|m| m.trim_end_matches("+xml")).and_then(normal) {
        return Some(found);
    }
    match data {
        [0x89, b'P', b'N', b'G', ..] => Some("png"),
        [0xFF, 0xD8, 0xFF, ..] => Some("jpg"),
        [b'G', b'I', b'F', b'8', ..] => Some("gif"),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => Some("webp"),
        _ => None,
    }
}

#[cfg(test)]
mod media_tests {
    use super::media_extension;

    #[test]
    fn picks_the_extension_from_name_type_or_bytes() {
        assert_eq!(media_extension(Some("JPEG"), None, b""), Some("jpg"));
        assert_eq!(media_extension(None, Some("image/svg+xml"), b""), Some("svg"));
        assert_eq!(media_extension(Some("exe"), Some("text/plain"), b"\x89PNG\r\n"), Some("png"));
        assert_eq!(media_extension(None, None, b"hello"), None);
    }
}
