// Host side of the workspace library (key-store). Serves the `store_*` commands,
// tells org.key.search what changed (search.rs), and lets the PDF reader
// open, highlight and annotate sources that live in key-store.
use super::{CompanionStore, NativePdfService, Reply, Request, json_output};
use crate::ipc::{Output, arg};
use key_store::{ListQuery, Source, SourceInput, Store};
use serde_json::{Map, Value as Json, json};
use std::{
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
};

pub struct Library {
    pub store: Store,
    /// Indexing is org.key.search's (search.rs): the library tells it what changed and what
    /// the person opened; nothing while Search is off.
    pub indexer: super::search::SearchIndex,
    pub references: super::reference_worker::ReferenceWorker,
    /// org.key.metadata's lookups, icons and PDF addresses (lookups.rs); nothing while it is off.
    pub openalex: super::lookups::Lookups,
    /// The host's plugin packages, bound once they exist: a video imported from its address
    /// takes its page's captions through org.key.media (`store_media_captions_parse`), and
    /// none while Media is off.
    pub packages: std::sync::Arc<std::sync::OnceLock<std::sync::Weak<key_plugin::Plugins>>>,
}

/// Caption text read as cues by org.key.media through the host's packages.
pub fn read_captions(packages: &std::sync::OnceLock<std::sync::Weak<key_plugin::Plugins>>, text: &str) -> Result<Vec<key_store::media::captions::Cue>, String> {
    let plugins = packages.get().and_then(std::sync::Weak::upgrade).ok_or("Media is not ready")?;
    let cues = plugins.dispatch("store_media_captions_parse", &serde_json::json!({ "text": text })).ok_or("Media is not installed")??;
    serde_json::from_value(cues).map_err(|e| e.to_string())
}

/// The office editors' engine (plugins/org.key.office/crates/key-office), which reads documents for the indexer:
/// `KEY_OFFICE_HOST_EXECUTABLE` (Key's main process sets it), else beside this host.
pub fn docx_host() -> Option<PathBuf> {
    let named = std::env::var_os("KEY_OFFICE_HOST_EXECUTABLE").map(PathBuf::from);
    let beside = || std::env::current_exe().ok().and_then(|exe| exe.parent().map(|dir| dir.join("key-office-host")));
    named.filter(|p| p.is_file()).or_else(|| beside().filter(|p| p.is_file()))
}

/// `key-office-host --extract <path>`: the document's text by heading. Runs as its own process
/// (at a lower priority, which it sets itself), so a document that trips the reader never
/// takes the library down; one that takes longer than `timeout` is stopped.
pub fn extract_document(executable: &Path, path: &Path, timeout: std::time::Duration) -> Result<Json, String> {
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
        key_store::priority::yield_if_needed();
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

impl Library {
    pub fn open(root: &Path, native: NativePdfService, cache: key_library::Library) -> Result<Self, String> {
        let store = Store::open(root)?;
        // Indexing is org.key.search's: its instance starts with the host once the packages are
        // bound (backend.rs) and reads files through the host's `pdf.text` seam (search.rs).
        // Lookups are org.key.metadata's: its worker starts with the plugin the same way, and
        // reads this workspace's own lookups choice itself.
        let packages: std::sync::Arc<std::sync::OnceLock<std::sync::Weak<key_plugin::Plugins>>> = Default::default();
        let indexer = super::search::SearchIndex::new(packages.clone());
        super::models_commands::schedule_downloads();
        super::models_commands::resume(&store, &indexer);
        let references = super::reference_worker::ReferenceWorker::start(store.clone(), native, cache);
        let openalex = super::lookups::Lookups::new(packages.clone());
        // Citation keys for new sources are org.key.citations' (its instance's watcher); the
        // automatic Markdown export and the readable mirror are org.key.library's.
        super::formula_worker::start(store.clone());
        Ok(Self { store, indexer, references, openalex, packages })
    }

    /// The library's part of the status (`library.search` `status`): counts, references,
    /// lookups, the older PDFs' backfill, the power policy and every on-device model.
    pub fn status_parts(&self) -> Result<Json, String> {
        let counts = self.store.list_sources(&ListQuery { limit: Some(0), ..Default::default() })?.counts;
        Ok(json!({
            // Every on-device model (layout, search), for progress in the status bar.
            "models": super::models_commands::models().list(),
            "references": self.store.references_activity()?,
            "enrichment": self.store.enrichment_queue(self.openalex.auto())?,
            // Older PDFs identified and looked up in the background.
            "backfill": self.store.backfill_status()?,
            "counts": counts,
            // Bulk indexing held on battery (power.rs).
            "power": super::power::status(self),
        }))
    }

    /// `store_status`: the library's part and, while Search is on, indexing's (`model`, `busy`,
    /// `activity`, `vectors`). Off, nothing is busy and the vectors on disk are counted as kept.
    pub fn status(&self) -> Result<Json, String> {
        let mut status = self.status_parts()?;
        let index = self.indexer.status().unwrap_or_else(|| {
            json!({ "model": null, "busy": false, "activity": null, "vectors": self.store.vector_count().unwrap_or(0) })
        });
        if let (Some(out), Some(index)) = (status.as_object_mut(), index.as_object()) {
            out.extend(index.clone());
        }
        Ok(status)
    }

    /// Sources changed outside the library (an undo, a lookup's edit): its duplicate count runs
    /// again (org.key.library's `store_duplicates_recount`; nothing while it is off).
    pub fn recount_duplicates(&self) {
        if let Some(plugins) = self.packages.get().and_then(std::sync::Weak::upgrade).filter(|p| p.answers("store_duplicates_recount")) {
            let _ = plugins.dispatch("store_duplicates_recount", &json!({}));
        }
    }

    /// Caption text read as cues by org.key.media; refused while it is off or not yet bound.
    pub fn read_captions(&self, text: &str) -> Result<Vec<key_store::media::captions::Cue>, String> {
        read_captions(&self.packages, text)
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
        if let Some(result) = super::media_commands::dispatch_with_fetch(&self.store, command, args, &super::media_fetch::fetch, &|text| self.read_captions(text)) {
            return Some(result.and_then(|value| {
                if matches!(command,"store_source_import_url"|"store_web_clip_import"|"store_web_meta_apply") {self.indexer.wake();if let Some(id)=value.get("id").and_then(Json::as_str){self.openalex.focus(id);}self.openalex.wake();}
                // Sources saved from the web take their site's icon in the background.
                if matches!(command, "store_source_import_url" | "store_web_clip_import") {
                    if let (Some(id), Some(url)) = (value.get("id").and_then(Json::as_str), value.get("url").and_then(Json::as_str).or(args.get("url").and_then(Json::as_str))) {
                        let html = args.get("html").and_then(Json::as_str).map(String::from).or_else(|| args.get("htmlPath").and_then(Json::as_str).and_then(|p| std::fs::read(p).ok()).filter(|b| b.len() <= key_store::web_meta::MAX_HTML_BYTES).map(|b| String::from_utf8_lossy(&b).into_owned()));
                        self.openalex.capture_icon(id, url, html, &Json::Null);
                    }
                }
                json_output(value)
            }));
        }
        let result = match command {
            // Sources, collections and tags as the person works with them (store_sources,
            // store_create, store_update, store_trash, store_tag_*, store_collection*, …) are
            // org.key.library's (plugins/org.key.library/crates/key-library-app).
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
            // Notes' commands (store_notes, store_note, store_note_save, store_note_meta,
            // store_note_delete) are org.key.notes's (plugins/org.key.notes/crates/key-notes).
            "store_page_chunk" => (|| {
                let chunk = self.store.page_chunk(&arg::<String>(args, "sourceId")?, arg::<i64>(args, "page")?)?;
                json_output(chunk.map(|id| id.to_string()))
            })(),
            // Cross-references: what an item links to and what links to it, and the items a
            // link can point at (notes, sources, highlights, canvases).
            "store_links" => (|| json_output(self.store.item_links(&arg::<String>(args, "kind")?, &arg::<String>(args, "id")?)?))(),
            "store_link_targets" => (|| {
                let text: Option<String> = arg(args, "text")?;
                let kinds: Option<Vec<String>> = arg(args, "kinds")?;
                let limit: Option<usize> = arg(args, "limit")?;
                json_output(self.store.link_targets(&text.unwrap_or_default(), &kinds.unwrap_or_default(), limit.unwrap_or(8))?)
            })(),
            // Filters to offer while the user types, counted within the current view.
            "store_suggest" => (|| {
                let text: String = arg(args, "text")?;
                let per_group: Option<usize> = arg(args, "perGroup")?;
                let view: ListQuery = self.parse(args)?;
                json_output(self.store.suggest(&text, &view, per_group.unwrap_or(5))?)
            })(),
            // The library's status for the status bar, Home and Settings, with indexing's part
            // while Search is on (search.rs).
            "store_status" => self.status().and_then(json_output),
            "store_import_files" => (|| {
                let paths: Vec<PathBuf> = arg(args, "paths")?;
                // S4: none named → the workspace's default collection (Workspace Settings › General).
                let collection = super::workspace_settings::import_collection(&self.store, arg(args, "collectionId")?);
                // `mirrorFolders`: a folder among the paths becomes collections, one per folder.
                let mirror: bool = arg::<Option<bool>>(args, "mirrorFolders")?.unwrap_or(false);
                let mut created = Vec::new();
                for path in paths {
                    if mirror && path.is_dir() {
                        let plan = key_store::folder_import::plan_folder(&path, key_store::folder_import::MAX_FOLDER_FILES)?;
                        let mut collections = key_store::folder_import::CollectionPaths::new(&self.store, collection.as_deref());
                        for (folders, file) in &plan.files {
                            let into = collections.ensure(folders)?;
                            match self.import_file(file, None, root, Some(&into)) {
                                Ok(source) => {
                                    // A file already in the library joins the folder's collection too.
                                    if let Some(id) = source.get("id").and_then(Json::as_str) {
                                        self.store.set_membership(&into, &[id.to_string()], true)?;
                                    }
                                    created.push(source)
                                }
                                Err(error) => eprintln!("Key: {} could not be added: {error}", file.display()),
                            }
                        }
                        continue;
                    }
                    created.push(self.import_file(&path, None, root, collection.as_deref())?);
                }
                self.indexer.wake();
                json_output(created)
            })(),
            "store_attach_file" => (|| {
                let id: String = arg(args, "id")?;
                let path: PathBuf = arg(args, "path")?;
                // `keepPrevious`: the file the source had stays as another full text (a saved page
                // when its PDF comes); `carryFrom`: the browser's scratch library analysed it already.
                let keep: bool = arg::<Option<bool>>(args, "keepPrevious")?.unwrap_or(false);
                if let Some(from) = arg::<Option<PathBuf>>(args, "carryFrom")?.filter(|p| p.is_absolute()) {
                    if let Ok(hash) = key_store::file_hash(&path) {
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
                    let hash = key_store::file_hash(&path)?;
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
                    let hash = key_store::file_hash(&path)?;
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
            // now when the PDF's is stored, else when the indexer has stored it (key-reflow html_align.rs).
            "store_structure_hint" => (|| {
                let id: String = arg(args, "id")?;
                let html: String = arg(args, "html")?;
                let url: Option<String> = arg(args, "url")?;
                if html.len() > 40 * 1024 * 1024 {
                    return Err("The page is too large".into());
                }
                self.store.set_html_hint(&id, &html, url.as_deref())?;
                let applied = key_reflow::html_align::apply_html_hint(&self.store, &id)?;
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
            "store_provenance" => arg::<String>(args, "id").and_then(|id| json_output(self.store.property_provenance(&id)?)),
            // Reading status and history are org.key.reading's (plugins/org.key.reading); related
            // items, entity pages, the Inbox, duplicates and merges org.key.library's.
            _ => {
                return super::history::dispatch(self, command, args)
                    .or_else(|| super::linked_folders::dispatch(self, command, args, root))
                    .or_else(|| super::core_commands::dispatch(self, command, args))
                    .or_else(|| super::workspace_settings::dispatch(self, command, args))
                    .or_else(|| super::plugin_data_commands::dispatch(self, command, args))
                    .or_else(|| super::power::dispatch(self, command, args));
            }
        };
        Some(result)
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
        let hash = key_store::file_hash(path)?;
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
            // The workspace's property definitions (`workspace_*attribute*`) are org.key.library's.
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
            // A source's details and property values by hash, and entries, are org.key.library's.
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
        attach_file(&self.store, id, path, root)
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
        stored_path(path, hash, root)
    }

    // ── Reader support ─────────────────────────────────────

    pub fn source_info(&self, hash: &str) -> Option<Result<Output, String>> {
        let (source, path) = self.reader_source(hash)?;
        let size = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        // Where a reader last left it, so it opens there again (also after a restart).
        let view_state = self.store.view_state(&source.id).ok().flatten();
        Some(json_output(json!({"hash": hash, "size": size, "title": source.title(), "viewState": view_state, "path": path.to_string_lossy()})))
    }

    /// The file a reader shows changed on disk (R16): the source takes its new content hash and
    /// size and is read again by the index; the reader then opens it by the new hash (and its
    /// highlights are anchored again, `annotation.reanchor`). `changed: false` when the bytes
    /// are the same (a file touched or saved unchanged).
    pub fn refresh_file(&self, hash: &str) -> Option<Result<Output, String>> {
        let (source, path) = self.reader_source(hash)?;
        Some((|| {
            let current = key_store::file_hash(&path)?;
            if current == hash {
                return json_output(json!({"changed": false, "hash": hash, "sourceId": source.id}));
            }
            let mut patch = Map::new();
            patch.insert("fileHash".into(), Json::from(current.clone()));
            patch.insert("fileSize".into(), Json::from(std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0)));
            self.store.update_source(&source.id, &patch)?;
            self.store.set_index_status(&source.id, "pending", None, 0, 0)?;
            self.indexer.wake();
            json_output(json!({"changed": true, "hash": current, "sourceId": source.id}))
        })())
    }

    /// Keeps a reader's place in the source (`state` is the reader's view state).
    pub fn save_view_state(&self, hash: &str, state: Option<&Json>) -> Option<Result<Output, String>> {
        let source = self.store.source_by_hash(hash).ok()??;
        Some((|| {
            let view: key_store::reading::ViewState = serde_json::from_value(state.cloned().unwrap_or(Json::Null)).map_err(|e| format!("Invalid view state: {e}"))?;
            self.store.set_view_state(&source.id, &view)?;
            json_output(json!({"ok": true}))
        })())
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
        self.indexer.prioritize(std::slice::from_ref(&source.id), "opened");
        self.references.focus(&source.id);
        Some((|| {
            if let Ok(snapshot) = companions.storage.snapshot(hash) {
                companions.reader_ids.lock().map_err(|_| "Reader registry poisoned")?.insert(hash.to_string());
                return Ok(snapshot);
            }
            let Reply::Document(mut document) = native.request(Request::OpenFile { id: hash.to_string(), path: path.clone() })? else {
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

/// Links (or, for downloads, copies) a file to an existing source and re-indexes it: the
/// library's attach, also lent to plugin packages through the `library.import` seam.
pub fn attach_file(store: &Store, id: &str, path: &Path, root: &Path) -> Result<Source, String> {
    let source = store.source(id)?.ok_or("Source not found")?;
    let hash = key_store::file_hash(path)?;
    let stored = stored_path(path, &hash, root)?;
    let (kind, _, mime) = classify(&stored);
    let mut patch = Map::new();
    patch.insert("filePath".into(), Json::from(stored.to_string_lossy().to_string()));
    patch.insert("fileHash".into(), Json::from(hash));
    patch.insert("mime".into(), Json::from(mime));
    patch.insert("fileSize".into(), Json::from(std::fs::metadata(&stored).map(|m| m.len()).unwrap_or(0)));
    if matches!(source.kind.as_str(), "reference" | "web") {
        patch.insert("kind".into(), Json::from(kind));
    }
    let updated = store.update_source(id, &patch)?;
    store.set_index_status(id, "pending", None, 0, 0)?;
    Ok(updated)
}

fn stored_path(path: &Path, hash: &str, root: &Path) -> Result<PathBuf, String> {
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

fn classify(path: &Path) -> (&'static str, &'static str, String) {
    let extension = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    match extension.as_str() {
        "pdf" => ("pdf", "document", "application/pdf".into()),
        "html" | "htm" => ("web", "webpage", "text/html".into()),
        // An EPUB book, read by org.key.epub.
        "epub" => ("epub", "book", "application/epub+zip".into()),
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
