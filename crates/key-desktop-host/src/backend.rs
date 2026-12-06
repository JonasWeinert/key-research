//! Desktop backend orchestration migrated from the Key Tauri shell.
#[path = "pdf_engine.rs"]
mod pdf_engine;
#[path = "scholarly_resolver.rs"]
mod scholarly_resolver;
#[path = "media_fetch.rs"]
mod media_fetch;
#[path = "lookups.rs"]
pub(crate) mod lookups;
#[path = "media_commands.rs"]
pub(crate) mod media_commands;
#[path = "import_collection.rs"]
mod import_collection;
#[path = "browser_preview.rs"]
mod browser_preview;
#[path = "library_store.rs"]
mod library_store;
#[path = "item_facts.rs"]
mod item_facts;
#[path = "search.rs"]
pub(crate) mod search;
/// What org.key.media's host tests reach (plugins/org.key.media/tests/host.rs).
#[cfg(test)]
pub(crate) use library_store::read_captions;
#[path = "linked_folders.rs"]
mod linked_folders;
#[path = "citations.rs"]
mod citations;
#[path = "core_commands.rs"]
mod core_commands;
#[path = "history.rs"]
mod history;
#[path = "workspace_settings.rs"]
mod workspace_settings;
#[path = "plugin_data_commands.rs"]
mod plugin_data_commands;
#[path = "reference_worker.rs"]
mod reference_worker;
#[path = "web_search/mod.rs"]
mod web_search;
#[path = "source_move.rs"]
mod source_move;
#[path = "seams.rs"]
pub(crate) mod seams;
#[path = "plugins.rs"]
pub(crate) mod plugins;
#[path = "databases.rs"]
pub(crate) mod databases;
#[path = "models_commands.rs"]
mod models_commands;
#[path = "formula_worker.rs"]
mod formula_worker;
#[path = "reflow_commands.rs"]
mod reflow_commands;
#[path = "reflow_regions.rs"]
mod reflow_regions;
#[path = "web_reflow_commands.rs"]
mod web_reflow_commands;
#[path = "power.rs"]
mod power;
#[path = "scheduler_host.rs"]
pub(crate) mod scheduler_host;
#[path = "legacy_library.rs"]
pub(crate) mod legacy_library;
// std-B: citation searching, AI use and audit, conduct checks, extraction pilots, contacts.
use crate::ipc;
use crate::ipc::{HostState, Output, arg, json_output};
// org.key.pdf's engine, reached through its `pdf_engine` command (pdf_engine.rs).
use key_store::pdf::{EngineReply as Reply, EngineRequest as Request, *};
use pdf_engine::NativePdfService;
use key_reference::{
    ScholarlyFetcher, ScholarlyMetadata,
    ScholarlyMetadataState, ScholarlySession,
};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    env,
    path::{Path, PathBuf},
    process::Command,
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicU64, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct BenchmarkFixtureDto {
    name: String,
    bytes: Vec<u8>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct CompanionSnapshotDto {
    generation: u64,
    revision: u64,
    analysis_revision: u64,
    stage: String,
    document: DocumentDto,
    analysis: Option<PaperPreprocessingDto>,
    /// Always empty: the native semantic pipeline that filled it was retired (§29).
    semantic: Option<serde_json::Value>,
    document_hash: String,
    semantic_status: String,
    semantic_completed: usize,
    semantic_total: usize,
    semantic_error: Option<String>,
    has_native_text: bool,
    completed_references: usize,
    total_references: usize,
    error: Option<String>,
}

#[derive(Clone)]
struct CompanionRecord {
    generation: u64,
    revision: u64,
    analysis_revision: u64,
    stage: String,
    document: DocumentDto,
    analysis: Option<PaperPreprocessingDto>,
    /// Always empty: the native semantic pipeline that filled it was retired (§29).
    semantic: Option<serde_json::Value>,
    document_hash: String,
    semantic_status: String,
    semantic_completed: usize,
    semantic_total: usize,
    semantic_error: Option<String>,
    text_pages: Vec<TextPageDto>,
    native_text_ready: bool,
    /// Not in the legacy library (a key-store PDF): its analysis lives only in memory.
    in_memory: bool,
    completed_references: usize,
    total_references: usize,
    error: Option<String>,
}

impl CompanionRecord {
    fn snapshot(&self, after_analysis_revision: Option<u64>) -> CompanionSnapshotDto {
        CompanionSnapshotDto {
            generation: self.generation,
            revision: self.revision,
            analysis_revision: self.analysis_revision,
            stage: self.stage.clone(),
            document: self.document.clone(),
            analysis: if after_analysis_revision == Some(self.analysis_revision) {
                None
            } else {
                self.analysis.clone()
            },
            semantic: self.semantic.clone(),
            document_hash: self.document_hash.clone(),
            semantic_status: self.semantic_status.clone(),
            semantic_completed: self.semantic_completed,
            semantic_total: self.semantic_total,
            semantic_error: self.semantic_error.clone(),
            has_native_text: self.native_text_ready,
            completed_references: self.completed_references,
            total_references: self.total_references,
            error: self.error.clone(),
        }
    }
}

/// Runtime storage boundary for staged PDF companions.
///
/// Only lightweight live progress lives in memory; canonical page data is in SQLite.
trait CompanionStorage: Send + Sync {
    fn begin(&self, id: String, document: DocumentDto) -> u64;
    fn snapshot(&self, id: &str) -> Result<CompanionSnapshotDto, String> {
        self.snapshot_since(id, None)
    }
    fn snapshot_since(
        &self,
        id: &str,
        after_analysis_revision: Option<u64>,
    ) -> Result<CompanionSnapshotDto, String>;
    fn list(&self) -> Vec<CompanionSnapshotDto>;
    fn set_document_hash(&self, id: &str, generation: u64, document_hash: String);
    /// Keeps this companion's analysis in memory instead of the legacy library, which
    /// doesn't know the document and would refuse to store it.
    fn keep_in_memory(&self, id: &str, generation: u64);
    fn set_semantic_progress(
        &self,
        id: &str,
        generation: u64,
        status: &str,
        completed: usize,
        total: usize,
    );
    fn install_local_analysis(
        &self,
        id: &str,
        generation: u64,
        analysis: PaperPreprocessingDto,
        text_pages: Vec<TextPageDto>,
    ) -> bool;
    fn update_reference(
        &self,
        id: &str,
        generation: u64,
        reference: ScientificReferenceDto,
    ) -> bool;
    fn finish(&self, id: &str, generation: u64);
    fn fail(&self, id: &str, generation: u64, error: String);
    fn page(&self, id: &str, page: usize) -> Result<TextPageDto, String>;
    fn release(&self, id: &str);
}

#[derive(Default)]
struct MemoryCompanionStorage {
    records: Mutex<HashMap<String, CompanionRecord>>,
    next_generation: AtomicU64,
    library: Option<key_library::Library>,
}

impl MemoryCompanionStorage {
    fn in_memory(&self, id: &str) -> bool {
        self.records.lock().is_ok_and(|records| records.get(id).is_some_and(|r| r.in_memory))
    }
}

impl CompanionStorage for MemoryCompanionStorage {
    fn begin(&self, id: String, document: DocumentDto) -> u64 {
        let generation = self.next_generation.fetch_add(1, Ordering::Relaxed) + 1;
        self.records
            .lock()
            .expect("companion storage is poisoned")
            .insert(
                id,
                CompanionRecord {
                    generation,
                    revision: 1,
                    analysis_revision: 0,
                    stage: "analyzing".to_owned(),
                    document,
                    analysis: None,
                    semantic: None,
                    document_hash: String::new(),
                    semantic_status: "pending".to_owned(),
                    semantic_completed: 0,
                    semantic_total: 0,
                    semantic_error: None,
                    text_pages: Vec::new(),
                    native_text_ready: false,
                    in_memory: false,
                    completed_references: 0,
                    total_references: 0,
                    error: None,
                },
            );
        generation
    }

    fn snapshot_since(
        &self,
        id: &str,
        after_analysis_revision: Option<u64>,
    ) -> Result<CompanionSnapshotDto, String> {
        self.records
            .lock()
            .map_err(|_| "companion storage is poisoned".to_owned())?
            .get(id)
            .map(|r| r.snapshot(after_analysis_revision))
            .ok_or_else(|| format!("companion {id} is unavailable"))
    }

    fn list(&self) -> Vec<CompanionSnapshotDto> {
        self.records
            .lock()
            .map(|records| {
                records
                    .values()
                    .map(|r| r.snapshot(Some(r.analysis_revision)))
                    .collect()
            })
            .unwrap_or_default()
    }

    fn set_document_hash(&self, id: &str, generation: u64, document_hash: String) {
        if let Ok(mut records) = self.records.lock()
            && let Some(record) = records
                .get_mut(id)
                .filter(|record| record.generation == generation)
        {
            record.document_hash = document_hash;
            record.revision += 1;
        }
    }

    fn keep_in_memory(&self, id: &str, generation: u64) {
        if let Ok(mut records) = self.records.lock()
            && let Some(record) = records
                .get_mut(id)
                .filter(|record| record.generation == generation)
        {
            record.in_memory = true;
        }
    }

    fn set_semantic_progress(
        &self,
        id: &str,
        generation: u64,
        status: &str,
        completed: usize,
        total: usize,
    ) {
        if let Ok(mut records) = self.records.lock()
            && let Some(record) = records
                .get_mut(id)
                .filter(|record| record.generation == generation)
        {
            record.semantic_status = status.to_owned();
            record.semantic_completed = completed;
            record.semantic_total = total;
            record.revision += 1;
        }
    }

    fn install_local_analysis(
        &self,
        id: &str,
        generation: u64,
        analysis: PaperPreprocessingDto,
        text_pages: Vec<TextPageDto>,
    ) -> bool {
        let snapshot = match self.snapshot(id) {
            Ok(s) if s.generation == generation => s,
            _ => return false,
        };
        let hash = snapshot.document_hash;
        let in_memory = self.in_memory(id);
        if let Some(library) = self.library.as_ref().filter(|_| !in_memory) {
            let persisted = (|| -> Result<(), String> {
                for page in &text_pages {
                    library.put(
                        &hash,
                        "native-page",
                        "pdfium-v4",
                        &page.page.to_string(),
                        page,
                    )?;
                }
                library.put(&hash, "analysis", "pdfium-v4", "document", &analysis)
            })();
            if let Err(error) = persisted {
                self.fail(id, generation, error);
                return false;
            }
        }
        let Ok(mut records) = self.records.lock() else {
            return false;
        };
        let Some(record) = records
            .get_mut(id)
            .filter(|record| record.generation == generation)
        else {
            return false;
        };
        record.document = analysis.document.clone();
        record.total_references = analysis.references.len();
        record.completed_references = analysis
            .references
            .iter()
            .filter(|reference| reference.metadata.is_some() || reference.metadata_error.is_some())
            .count();
        record.native_text_ready = !text_pages.is_empty()
            || (self.library.is_some() && !in_memory && !analysis.document.pages.is_empty());
        record.analysis = Some(analysis);
        record.analysis_revision += 1;
        if self.library.is_none() || in_memory {
            record.text_pages = text_pages;
        }
        record.stage = if record.total_references == 0 {
            "ready".to_owned()
        } else {
            "enriching".to_owned()
        };
        record.error = None;
        record.revision += 1;
        true
    }

    fn update_reference(
        &self,
        id: &str,
        generation: u64,
        reference: ScientificReferenceDto,
    ) -> bool {
        let Ok(mut records) = self.records.lock() else {
            return false;
        };
        let Some(record) = records
            .get_mut(id)
            .filter(|record| record.generation == generation)
        else {
            return false;
        };
        let Some(target) = record.analysis.as_mut().and_then(|analysis| {
            analysis
                .references
                .iter_mut()
                .find(|candidate| candidate.number == reference.number)
        }) else {
            return false;
        };
        let was_complete = target.metadata.is_some() || target.metadata_error.is_some();
        *target = reference;
        record.analysis_revision += 1;
        let is_complete = target.metadata.is_some() || target.metadata_error.is_some();
        if !was_complete && is_complete {
            record.completed_references += 1;
        }
        record.revision += 1;
        true
    }

    fn finish(&self, id: &str, generation: u64) {
        if let Ok(mut records) = self.records.lock()
            && let Some(record) = records
                .get_mut(id)
                .filter(|record| record.generation == generation)
        {
            record.stage = "ready".to_owned();
            record.revision += 1;
        }
    }

    fn fail(&self, id: &str, generation: u64, error: String) {
        if let Ok(mut records) = self.records.lock()
            && let Some(record) = records
                .get_mut(id)
                .filter(|record| record.generation == generation)
        {
            record.stage = "failed".to_owned();
            record.error = Some(error);
            record.revision += 1;
        }
    }

    fn page(&self, id: &str, page: usize) -> Result<TextPageDto, String> {
        if let Some(library) = self.library.as_ref().filter(|_| !self.in_memory(id)) {
            let hash = self.snapshot(id)?.document_hash;
            return library
                .get(&hash, "native-page", "pdfium-v4", &page.to_string())?
                .ok_or_else(|| format!("PDFium text page {page} is unavailable for {id}"));
        }
        self.records
            .lock()
            .map_err(|_| "companion storage is poisoned".to_owned())?
            .get(id)
            .and_then(|record| record.text_pages.get(page))
            .cloned()
            .ok_or_else(|| format!("PDFium text page {page} is unavailable for {id}"))
    }

    fn release(&self, id: &str) {
        if let Ok(mut records) = self.records.lock() {
            // Closing a tab must not cancel durable indexing. Finished records can
            // be released; active records are tiny and finish independently.
            if records.get(id).is_some_and(|r| {
                matches!(
                    r.semantic_status.as_str(),
                    "ready" | "indexed" | "failed" | "no_text"
                ) && matches!(r.stage.as_str(), "ready" | "failed")
            }) {
                records.remove(id);
            }
        }
    }
}

#[derive(Clone)]
struct CompanionStore {
    storage: Arc<dyn CompanionStorage>,
    reader_ids: Arc<Mutex<std::collections::HashSet<String>>>,
}

impl Default for CompanionStore {
    fn default() -> Self {
        Self {
            storage: Arc::new(MemoryCompanionStorage::default()),
            reader_ids: Arc::default(),
        }
    }
}

/// A work queue in the kernel scheduler's ledger, its background jobs booked to `plugin`
/// (key-scheduler's `queue`): a cap, one job per document and stage, the opened document first,
/// background work waiting while the person reads and under memory or thermal pressure.
pub(crate) struct Booked {
    queue: key_scheduler::queue::WorkQueue,
    plugin: &'static str,
}
impl Booked {
    fn new(name: &str, workers: usize, plugin: &'static str) -> Self {
        let gate: key_scheduler::queue::Gate = Arc::new(|| !scheduler_host::reading());
        let slot: key_scheduler::queue::Slot = Arc::new(|plugin: &str, task: key_scheduler::queue::Task, give_up: &dyn Fn() -> bool| scheduler_host::background_unless(plugin, give_up, task).err());
        Self { queue: key_scheduler::queue::WorkQueue::new(name, workers, gate, slot), plugin }
    }
    pub(crate) fn submit(&self, document: String, stage: &str, priority: i64, task: impl FnOnce() + Send + 'static) {
        self.queue.submit(self.plugin, &document, stage, priority, task);
    }
    pub(crate) fn prioritize(&self, document: &str) {
        self.queue.prioritize(document);
    }
    fn is_idle(&self) -> bool {
        self.queue.is_idle()
    }
}

/// The opened document's reference lookups: above zero, so they run while the person reads,
/// need no ledger slot and take the worker from a refresh waiting for one (below the
/// document's own analysis, 10).
const OPENED_LOOKUPS: i64 = 5;

/// Reference lookups for a reader's analysis and the scholarly cache's refreshes
/// (org.key.metadata's), one at a time.
fn enrichment_scheduler() -> &'static Booked {
    static QUEUE: OnceLock<Booked> = OnceLock::new();
    QUEUE.get_or_init(|| Booked::new("key-reference-lookups", 1, "org.key.metadata"))
}

/// The reader's analysis of an opened PDF (references and citations, org.key.pdf's engine in
/// its own helper process), at most two at once.
fn analysis_scheduler() -> &'static Booked {
    static QUEUE: OnceLock<Booked> = OnceLock::new();
    QUEUE.get_or_init(|| Booked::new("key-reader-analysis", 2, "org.key.pdf"))
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct BenchmarkSidecarDto {
    index: usize,
    name: String,
    path: String,
    bytes: u64,
    elapsed_ms: f64,
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("{:x}", hasher.finalize())
}

/// Reader analysis (references, citations, metadata enrichment) for a PDF that lives in
/// the workspace library. Results stay in the reader companion; only the scholarly
/// metadata cache is shared with the legacy library.
fn begin_store_companion_analysis(
    store: CompanionStore,
    native: NativePdfService,
    library: key_library::Library,
    hash: String,
    path: PathBuf,
    generation: u64,
) {
    // The opened document's: it runs while the person reads (priority above zero).
    analysis_scheduler().submit(hash.clone(), "analysis", 10, move || {
        let bytes = match std::fs::read(&path) {
            Ok(bytes) if bytes.len() <= 64 * 1024 * 1024 => bytes,
            _ => return store.storage.finish(&hash, generation),
        };
        let analysis = match native.analyse(format!("analysis:{hash}"), bytes) {
            Ok(Reply::Preprocessing(analysis)) => analysis,
            _ => return store.storage.finish(&hash, generation),
        };
        let mut references = analysis.references.clone();
        if !store.storage.install_local_analysis(&hash, generation, analysis, Vec::new()) {
            return;
        }
        if references.is_empty() {
            return store.storage.finish(&hash, generation);
        }
        enrichment_scheduler().submit(hash.clone(), "references", OPENED_LOOKUPS, move || {
            // The legacy library only lends its lookup cache: this document isn't in it.
            enrich_reference_metadata_streaming(&store, &library, &hash, generation, &mut references, false);
            store.storage.finish(&hash, generation);
        });
    });
}

/// Reader analysis for a library PDF from what the reference worker stored: nothing is
/// analysed again, and only references still waiting for their lookup are looked up.
fn install_stored_companion_analysis(
    store: CompanionStore,
    library: key_library::Library,
    hash: String,
    generation: u64,
    analysis: PaperPreprocessingDto,
    lookups_pending: bool,
) {
    let mut references = analysis.references.clone();
    if !store.storage.install_local_analysis(&hash, generation, analysis, Vec::new()) {
        return;
    }
    if !lookups_pending || references.is_empty() {
        return store.storage.finish(&hash, generation);
    }
    enrichment_scheduler().submit(hash.clone(), "references", OPENED_LOOKUPS, move || {
        enrich_reference_metadata_streaming(&store, &library, &hash, generation, &mut references, false);
        store.storage.finish(&hash, generation);
    });
}

fn library_import_begin(
    legacy: HostState<'_, key_library::Library>,
    imports: HostState<'_, key_library::Imports>,
    title: String,
    length: u64,
) -> Result<String, String> {
    imports.begin(&legacy, title, length)
}
fn library_import_chunk(
    imports: HostState<'_, key_library::Imports>,
    request: ipc::Request<'_>,
) -> Result<u64, String> {
    let id = request
        .headers()
        .get("x-key-import")
        .and_then(|v| v.to_str().ok())
        .ok_or("missing import ID")?;
    let offset = request
        .headers()
        .get("x-key-offset")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse().ok())
        .ok_or("missing import offset")?;
    match request.body() {
        ipc::InvokeBody::Raw(bytes) => imports.append(id, offset, bytes),
        _ => Err("Import requires binary chunks".into()),
    }
}
fn library_import_finish(
    legacy: HostState<'_, key_library::Library>,
    imports: HostState<'_, key_library::Imports>,
    id: String,
) -> Result<key_library::SourceInfo, String> {
    imports.finish(&legacy, &id)
}
fn library_import_cancel(
    imports: HostState<'_, key_library::Imports>,
    id: String,
) -> Result<(), String> {
    imports.cancel(&id)
}
async fn library_source_info(
    legacy: HostState<'_, key_library::Library>,
    hash: String,
) -> Result<key_library::SourceInfo, String> {
    let library = legacy.inner().clone();
    tokio::task::spawn_blocking(move || {
        library.verify_source(&hash)?;
        library.source_info(&hash)
    })
    .await
    .map_err(|e| e.to_string())?
}
async fn library_source_range(
    legacy: HostState<'_, key_library::Library>,
    hash: String,
    offset: u64,
    length: usize,
) -> Result<ipc::Response, String> {
    let library = legacy.inner().clone();
    tokio::task::spawn_blocking(move || {
        library
            .source_range(&hash, offset, length)
            .map(ipc::Response::new)
    })
    .await
    .map_err(|e| e.to_string())?
}
fn pdfjs_companion_snapshot(
    store: HostState<'_, CompanionStore>,
    id: String,
    after_analysis_revision: Option<u64>,
) -> Result<CompanionSnapshotDto, String> {
    store.storage.snapshot_since(&id, after_analysis_revision)
}

fn pdfjs_companion_list(store: HostState<'_, CompanionStore>) -> Vec<CompanionSnapshotDto> {
    store.storage.list()
}

async fn library_purge(
    legacy: HostState<'_, key_library::Library>,
    store: HostState<'_, CompanionStore>,
    sources: key_store::Store,
    hash: String,
) -> Result<(), String> {
    let library = legacy.inner().clone();
    let readers = store.reader_ids.clone();
    tokio::task::spawn_blocking(move || {
        if readers
            .lock()
            .map_err(|_| "Reader registry poisoned")?
            .contains(&hash)
        {
            return Err("Close this PDF in every pane before permanently deleting it".into());
        }
        let older = library.purge_document(&hash);
        match sources.source_by_hash(&hash)? {
            Some(source) => sources.delete(std::slice::from_ref(&source.id)).map(|_| ()),
            None => older,
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// An edit of the older list's: applied to the key-store source the list shows, and to the
/// older library's row; a hash neither knows fails as the older library says.
fn edit_document(
    legacy: &key_library::Library,
    sources: &key_store::Store,
    hash: &str,
    older: impl FnOnce(&key_library::Library) -> Result<(), String>,
    newer: impl FnOnce(&key_store::Store, &key_store::Source) -> Result<(), String>,
) -> Result<(), String> {
    let result = older(legacy);
    match sources.source_by_hash(hash)? {
        Some(source) => newer(sources, &source),
        None => result,
    }
}

fn library_set_removed(legacy: &key_library::Library, sources: &key_store::Store, hash: String, removed: bool) -> Result<(), String> {
    edit_document(legacy, sources, &hash, |l| l.set_removed(&hash, removed), |s, source| s.trash(std::slice::from_ref(&source.id), removed).map(|_| ()))
}
fn library_set_labels(legacy: &key_library::Library, sources: &key_store::Store, hash: String, tags: Vec<String>, collections: Vec<String>) -> Result<(), String> {
    edit_document(legacy, sources, &hash, |l| l.set_labels(&hash, &tags, &collections), |s, source| {
        s.set_tags(&source.id, &tags)?;
        for collection in s.collections()? {
            let wanted = collections.iter().any(|name| name.eq_ignore_ascii_case(&collection.name));
            if wanted != source.collections.contains(&collection.id) {
                s.set_membership(&collection.id, std::slice::from_ref(&source.id), wanted)?;
            }
        }
        Ok(())
    })
}
fn library_update_metadata(legacy: &key_library::Library, sources: &key_store::Store, hash: String, title: String, year: Option<i64>, authors: Vec<String>) -> Result<(), String> {
    edit_document(legacy, sources, &hash, |l| l.update_metadata(&hash, &title, year, &authors), |s, source| {
        let mut patch = serde_json::Map::new();
        patch.insert("title".into(), serde_json::json!(title));
        patch.insert("year".into(), serde_json::json!(year));
        patch.insert("creators".into(), serde_json::to_value(authors.iter().map(|a| legacy_library::creator(a)).collect::<Vec<_>>()).map_err(|e| e.to_string())?);
        s.update_source(&source.id, &patch).map(|_| ())
    })
}
fn library_annotations(
    legacy: HostState<'_, key_library::Library>,
    hash: String,
) -> Result<Vec<serde_json::Value>, String> {
    legacy.annotations(&hash)
}
fn library_apply_annotations(
    legacy: HostState<'_, key_library::Library>,
    hash: String,
    upserts: Vec<serde_json::Value>,
    deleted: Vec<String>,
) -> Result<(), String> {
    legacy
        .apply_annotations(&hash, &upserts, &deleted)
}
fn library_save_annotations(
    legacy: HostState<'_, key_library::Library>,
    hash: String,
    annotations: Vec<serde_json::Value>,
) -> Result<(), String> {
    legacy.save_annotations(&hash, &annotations)
}
fn library_import_annotations(
    legacy: HostState<'_, key_library::Library>,
    hash: String,
    legacy_id: String,
    annotations: Vec<serde_json::Value>,
) -> Result<(), String> {
    legacy
        .import_annotations(&hash, &legacy_id, &annotations)
}
fn resolve_search_target(
    legacy: HostState<'_, key_library::Library>,
    id: String,
) -> Result<key_library::Passage, String> {
    legacy
        .passage(&id)?
        .ok_or_else(|| "This search passage is no longer available. Search again.".into())
}

fn library_source(
    legacy: HostState<'_, key_library::Library>,
    hash: String,
) -> Result<ipc::Response, String> {
    let bytes = std::fs::read(legacy.source_path(&hash)?).map_err(|e| e.to_string())?;
    if sha256_hex(&bytes) != hash {
        return Err("The saved PDF failed its content hash check".into());
    }
    Ok(ipc::Response::new(bytes))
}

async fn scholarly_lookup_resource(legacy: HostState<'_, key_library::Library>, resource: String) -> Result<ScholarlyMetadataDto, String> {
    let library = legacy.inner().clone();
    tokio::task::spawn_blocking(move || scholarly_resolver::resolve(&library, &resource, true))
        .await.map_err(|error| error.to_string())?
}

fn cached_or_repaired_text_page(
    store: &CompanionStore,
    native: &NativePdfService,
    library: &key_library::Library,
    linked: Option<&Path>,
    id: &str,
    page: usize,
) -> Result<TextPageDto, String> {
    let snapshot = store.storage.snapshot(id)?;
    if page >= snapshot.document.pages.len() {
        return Err("PDF page is out of range".into());
    }
    let hash = snapshot.document_hash;
    if let Some(text) = library.get(&hash, "native-page", "pdfium-v4", &page.to_string())? {
        return Ok(text);
    }
    // A missing/corrupt derived page is recoverable directly from its managed source.
    // Unique handles keep concurrent search and overlay repairs independent.
    static REPAIR_ID: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    let repair_id = format!(
        "repair:{}",
        REPAIR_ID.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
    );
    // Sources in the workspace library are linked files; legacy ones are managed copies.
    let path = match linked {
        Some(path) => path.to_path_buf(),
        None => {
            library.verify_source(&hash)?;
            library.source_path(&hash)?
        }
    };
    native.request(Request::OpenFile {
        id: repair_id.clone(),
        path })?;
    let result = native.request(Request::Text {
        id: repair_id.clone(),
        page });
    let _ = native.request(Request::Close {
        id: repair_id });
    let Reply::Text(text) = result? else {
        return Err("Unexpected PDF text response".into());
    };
    if linked.is_none() {
        library.put(&hash, "native-page", "pdfium-v4", &page.to_string(), &text)?;
    }
    Ok(text)
}

async fn disposable_text_page(
    store: HostState<'_, CompanionStore>,
    native: HostState<'_, NativePdfService>,
    legacy: HostState<'_, key_library::Library>,
    linked: Option<PathBuf>,
    id: String,
    page: usize,
) -> Result<TextPageDto, String> {
    let store = store.inner().clone();
    let native = native.inner().clone();
    let library = legacy.inner().clone();
    tokio::task::spawn_blocking(move || {
        cached_or_repaired_text_page(&store, &native, &library, linked.as_deref(), &id, page)
    })
    .await
    .map_err(|error| error.to_string())?
}

async fn disposable_search(
    store: HostState<'_, CompanionStore>,
    native: HostState<'_, NativePdfService>,
    legacy: HostState<'_, key_library::Library>,
    linked: Option<PathBuf>,
    id: String,
    query: String,
) -> Result<Vec<SearchMatchDto>, String> {
    let store = store.inner().clone();
    let native = native.inner().clone();
    let library = legacy.inner().clone();
    tokio::task::spawn_blocking(move || {
        // The reader's pages (kept or read again from its file), searched by org.key.pdf.
        let count = store.storage.snapshot(&id)?.document.pages.len();
        let pages = (0..count)
            .map(|page| cached_or_repaired_text_page(&store, &native, &library, linked.as_deref(), &id, page))
            .collect::<Result<Vec<_>, _>>()?;
        match native.request(Request::SearchPages { pages, query })? {
            Reply::Search(matches) => Ok(matches),
            _ => Err("Unexpected PDF search reply".into()),
        }
    })
    .await
    .map_err(|error| error.to_string())?
}

fn release_disposable_document(store: HostState<'_, CompanionStore>, id: String) {
    if let Ok(mut readers) = store.reader_ids.lock() {
        readers.remove(&id);
    }
    store.storage.release(&id);
}

pub(crate) fn scholarly_dto(metadata: ScholarlyMetadata) -> ScholarlyMetadataDto {
    {
        ScholarlyMetadataDto {
            source: metadata.source.label().to_owned(),
            sources: metadata
                .sources
                .iter()
                .map(|source| source.label().to_owned())
                .collect(),
            title: metadata.title,
            abstract_text: metadata.abstract_text,
            tldr_text: metadata.tldr_text,
            authors: metadata.authors,
            year: metadata.year,
            journal: metadata.journal,
            journal_short: metadata.journal_short,
            journal_url: metadata.journal_url,
            doi: metadata.doi,
            open_access: metadata.open_access,
            full_text_url: metadata.full_text_url,
            landing_url: metadata.landing_url,
            certainty: metadata
                .certainty
                .map(|certainty| certainty.label().to_owned()),
        }
    }
}

fn enrich_reference_metadata_streaming(
    store: &CompanionStore,
    library: &key_library::Library,
    id: &str,
    generation: u64,
    references: &mut [ScientificReferenceDto],
    persist: bool,
) {
    // A fixed number of coordinators; queued documents never retain a thread per citation.
    let jobs = references.to_vec();
    let next = std::sync::atomic::AtomicUsize::new(0);
    std::thread::scope(|scope| {
        for _ in 0..jobs.len().min(3) {
            let jobs = &jobs;
            let next = &next;
            scope.spawn(move || loop {
                let ordinal = next.fetch_add(1, Ordering::Relaxed);
                let Some(reference) = jobs.get(ordinal) else { break; };
                if !matches!(store.storage.snapshot(id), Ok(s) if s.generation == generation) { break; }
                let mut reference = reference.clone();
                if let Some(metadata) = &reference.metadata {
                    if let Err(error) = scholarly_resolver::seed(library, &reference.text, metadata) {
                        store.storage.fail(id, generation, error); break;
                    }
                }
                match scholarly_resolver::resolve(library, &reference.text, false) {
                    Ok(metadata) => { reference.metadata = Some(metadata); reference.metadata_error = None; }
                    Err(error) => { reference.metadata_error = Some(error); }
                }
                if !matches!(store.storage.snapshot(id), Ok(s) if s.generation == generation) { break; }
                // Commit each citation before publishing progress; restart can reuse its cache entry.
                if persist && let Err(error) = library.store_reference(id, ordinal, &reference) {
                    store.storage.fail(id, generation, error); break;
                }
                store.storage.update_reference(id, generation, reference);
            });
        }
    });
    if let Ok(snapshot) = store.storage.snapshot(id) {
        if snapshot.generation == generation {
            if let Some(analysis) = snapshot.analysis { references.clone_from_slice(&analysis.references); }
        }
    }
}

fn benchmark_fixture() -> Result<Option<BenchmarkFixtureDto>, String> {
    let Some(path) = env::var_os("KEY_BENCHMARK_PDF").map(PathBuf::from) else {
        return Ok(None);
    };
    let name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("benchmark.pdf")
        .to_owned();
    let bytes = std::fs::read(&path).map_err(|error| {
        format!(
            "failed to read benchmark fixture {}: {error}",
            path.display()
        )
    })?;
    Ok(Some(BenchmarkFixtureDto { name, bytes }))
}

fn benchmark_fixture_paths() -> Vec<PathBuf> {
    env::var_os("KEY_BENCHMARK_PDFS")
        .map(|paths| env::split_paths(&paths).collect())
        .unwrap_or_default()
}

pub fn maybe_run_package_helper() -> Option<i32> {
    plugins::first_party().into_iter().find_map(|plugin| plugin.helper.and_then(|helper| helper()))
}

fn benchmark_fixture_names() -> Vec<String> {
    benchmark_fixture_paths()
        .iter()
        .map(|path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("benchmark.pdf")
                .to_owned()
        })
        .collect()
}

fn benchmark_workspace_mode() -> bool {
    env::var_os("KEY_WORKSPACE_BENCHMARK").is_some()
}

fn benchmark_has_single_fixture() -> bool {
    env::var_os("KEY_BENCHMARK_PDF").is_some()
}

async fn benchmark_preprocess_sidecar(index: usize) -> Result<BenchmarkSidecarDto, String> {
    tokio::task::spawn_blocking(move || {
        let paths = benchmark_fixture_paths();
        let input = paths
            .get(index)
            .ok_or_else(|| format!("benchmark fixture {index} does not exist"))?;
        let name = input
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("paper.pdf")
            .to_owned();
        let directory = env::temp_dir().join("key-sidecars");
        let output = directory.join(format!("{index}-{name}.json"));
        let started = Instant::now();
        let status = Command::new(env::current_exe().map_err(|error| error.to_string())?)
            .arg("--key-preprocess-helper")
            .arg(input)
            .arg(&output)
            .status()
            .map_err(|error| format!("failed to launch preprocessing helper: {error}"))?;
        if !status.success() {
            return Err(format!("preprocessing helper exited with {status}"));
        }
        let bytes = std::fs::metadata(&output)
            .map_err(|error| error.to_string())?
            .len();
        Ok(BenchmarkSidecarDto {
            index,
            name,
            path: output.to_string_lossy().into_owned(),
            bytes,
            elapsed_ms: started.elapsed().as_secs_f64() * 1_000.0,
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

fn benchmark_fixture_at(index: usize) -> Result<Option<BenchmarkFixtureDto>, String> {
    let paths = benchmark_fixture_paths();
    let Some(path) = paths.get(index) else {
        return Ok(None);
    };
    let name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("benchmark.pdf")
        .to_owned();
    let bytes = std::fs::read(path).map_err(|error| {
        format!(
            "failed to read benchmark fixture {}: {error}",
            path.display()
        )
    })?;
    Ok(Some(BenchmarkFixtureDto { name, bytes }))
}

fn benchmark_phase(name: String) {
    eprintln!("[key-benchmark-phase] {name}");
}

fn benchmark_report(payload: serde_json::Value) {
    eprintln!("[key-benchmark-result] {payload}");
}

#[cfg(test)]
mod tests {
    use super::*;

    include!("database_contract_fixture_test.rs");

    #[cfg(target_os = "macos")]
    fn benchmark_resident_bytes() -> u64 {
        #[repr(C)]
        struct TaskInfo {
            virtual_size: u64, resident_size: u64, total_user: u64, total_system: u64,
            threads_user: u64, threads_system: u64, policy: i32, faults: i32, pageins: i32,
            cow_faults: i32, messages_sent: i32, messages_received: i32, syscalls_mach: i32,
            syscalls_unix: i32, csw: i32, threadnum: i32, numrunning: i32, priority: i32,
        }
        #[link(name = "proc")]
        unsafe extern "C" { fn proc_pidinfo(pid: i32, flavor: i32, arg: u64, buffer: *mut std::ffi::c_void, size: i32) -> i32; }
        let mut info = std::mem::MaybeUninit::<TaskInfo>::uninit();
        let size = std::mem::size_of::<TaskInfo>() as i32;
        assert_eq!(unsafe { proc_pidinfo(std::process::id() as i32, 4, 0, info.as_mut_ptr().cast(), size) }, size);
        unsafe { info.assume_init().resident_size }
    }
    #[cfg(target_os = "linux")]
    fn benchmark_resident_bytes() -> u64 {
        let status = std::fs::read_to_string("/proc/self/status").unwrap();
        status.lines().find_map(|line| line.strip_prefix("VmRSS:")).unwrap().split_whitespace().next().unwrap().parse::<u64>().unwrap() * 1024
    }

    #[test]
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    fn database_host_dispatch_performance_50000_rows() {
        const CHILD: &str = "KEY_DATABASE_HOST_BENCH_CHILD";
        if std::env::var_os(CHILD).is_none() {
            let output = std::process::Command::new(std::env::current_exe().unwrap())
                .args(["--exact", "backend::tests::database_host_dispatch_performance_50000_rows", "--nocapture", "--test-threads=1"])
                .env(CHILD, "1").env("KEY_OPENALEX_ENABLED", "0").env("KEY_INDEX_EMBEDDINGS", "0")
                .env("KEY_CONNECTORS_NO_AUTO_CHECK", "1")
                .output().unwrap();
            print!("{}", String::from_utf8_lossy(&output.stdout));
            eprint!("{}", String::from_utf8_lossy(&output.stderr));
            assert!(output.status.success(), "isolated host benchmark failed");
            return;
        }
        use key_store::databases::{Column, Schema};
        let root = tempfile::tempdir().unwrap();
        let store = key_store::Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let record = library.save_record(None, "database", "Benchmark", &serde_json::json!({"table":true}), "", None).unwrap();
        let schema = Schema { columns: vec![
            Column { id:"title".into(), name:"Title".into(), kind:"title".into(), config:serde_json::json!({}) },
            Column { id:"a".into(), name:"First".into(), kind:"relation".into(), config:serde_json::json!({}) },
            Column { id:"b".into(), name:"Second".into(), kind:"relation".into(), config:serde_json::json!({}) },
        ], title_column:"title".into(), done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None, views:vec![] };
        store.create_database(&record.id, &schema).unwrap();
        let sources = (0..3000).map(|i| serde_json::from_value(serde_json::json!({"kind":"web", "title":format!("Source {i}"), "indexStatus":"done"})).unwrap()).collect();
        let ids = store.insert_sources(sources).unwrap();
        assert_eq!(ids.len(), 3000);
        for i in 0..50_000 {
            let refs = |seed: usize, count: usize| (0..count).map(|j| serde_json::json!({"kind":"source", "id":ids[(seed + j) % ids.len()]})).collect::<Vec<_>>();
            let cells = serde_json::json!({"title":format!("Row {i}"), "a":refs(i * 3, i % 3 + 1), "b":refs(i * 3 + 1200, (i + 1) % 3 + 1)});
            store.save_database_row(&record.id, Some(&format!("r{i:05}")), &format!("A{i:05}A"), None, cells.as_object().unwrap(), "").unwrap();
        }
        drop((store, library));
        let host = Host::new(root.path().to_path_buf()).unwrap();
        let runtime = tokio::runtime::Builder::new_multi_thread().worker_threads(2).build().unwrap();
        let headers = http::HeaderMap::new();
        let before = benchmark_resident_bytes();
        let start = std::time::Instant::now();
        let open = runtime.block_on(host.dispatch("store_database_open", &serde_json::json!({"databaseId":record.id}), &[], &headers)).unwrap();
        let open_time = start.elapsed();
        let ipc::Output::Json(open) = open else { panic!("expected JSON open"); };
        assert_eq!(open["rowCount"], 50_000);
        let start_window = std::time::Instant::now();
        let window = runtime.block_on(host.dispatch("store_database_window", &serde_json::json!({"databaseId":record.id,"view":{},"offset":0,"limit":200}), &[], &headers)).unwrap();
        let window_time = start_window.elapsed();
        let after = benchmark_resident_bytes();
        let ipc::Output::Json(window) = window else { panic!("expected JSON window"); };
        assert_eq!(window["total"], 50_000);
        assert_eq!(window["rows"].as_array().unwrap().len(), 200);
        let refs = window["resolvedRefs"].as_array().unwrap();
        assert!(refs.len() >= 200 && refs.iter().all(|end| end["exists"] == true));
        println!("Host dispatch, 50,000 rows x 2 relations ({}): open {open_time:?}, first window {window_time:?}, combined {:?}, {} refs, RSS before {before} bytes, after {after} bytes", if cfg!(debug_assertions) { "debug" } else { "release" }, open_time + window_time, refs.len());
        assert!(open_time + window_time < std::time::Duration::from_secs(20));
    }

    #[test]
    fn documented_database_command_shapes_match_dispatch() {
        const CHILD: &str = "KEY_DATABASE_SHAPES_CHILD";
        if std::env::var_os(CHILD).is_none() {
            let output = std::process::Command::new(std::env::current_exe().unwrap())
                .args(["--exact", "backend::tests::documented_database_command_shapes_match_dispatch", "--nocapture", "--test-threads=1"])
                .env(CHILD, "1").env("KEY_OPENALEX_ENABLED", "0").env("KEY_INDEX_EMBEDDINGS", "0")
                .env("KEY_CONNECTORS_NO_AUTO_CHECK", "1")
                .output().unwrap();
            print!("{}", String::from_utf8_lossy(&output.stdout));
            eprint!("{}", String::from_utf8_lossy(&output.stderr));
            assert!(output.status.success(), "database command shape test failed");
            return;
        }
        let source = include_str!("backend.rs");
        let docs = include_str!("../../../docs/databases.md");
        let commands = source.split('"').filter(|part| part.starts_with("store_database_") && part.len() > "store_database_".len() && part.chars().all(|c| c.is_ascii_lowercase() || c == '_')).collect::<std::collections::HashSet<_>>();
        for command in commands { assert!(docs.contains(&format!("`{command}`")), "missing command {command} in database docs"); }
        for section in ["## Data model and lifecycle", "## Host commands", "## Adding a column type", "## Memory and scheduling", "## Verification and remaining work", "Completed: phase 6c.7", "Open: visual verification"] {
            assert!(docs.contains(section), "missing database documentation: {section}");
        }
        struct EventWriter(std::sync::mpsc::Sender<Vec<u8>>);
        impl std::io::Write for EventWriter {
            fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
                self.0.send(bytes.to_vec()).map_err(std::io::Error::other)?;
                Ok(bytes.len())
            }
            fn flush(&mut self) -> std::io::Result<()> { Ok(()) }
        }
        let (event_send, event_receive) = std::sync::mpsc::channel();
        crate::events::start(std::sync::Arc::new(std::sync::Mutex::new(EventWriter(event_send))));
        let root = tempfile::tempdir().unwrap();
        let host = Host::new(root.path().to_path_buf()).unwrap();
        let runtime = tokio::runtime::Builder::new_multi_thread().worker_threads(2).build().unwrap();
        let headers = http::HeaderMap::new();
        let call = |name: &str, args: serde_json::Value| {
            let result = runtime.block_on(host.dispatch(name, &args, &[], &headers)).unwrap();
            let ipc::Output::Json(value) = result else { panic!("expected JSON for {name}") };
            value
        };
        let created = call("store_database_create", serde_json::json!({"title":"Table"}));
        let rank = call("store_database_rank_between", serde_json::json!({"left":"A","right":"C"}));
        assert_eq!(rank, "B");
        let operators = call("store_database_operators", serde_json::json!({"types":["number","checkbox","date"]}));
        assert!(operators["number"].as_array().unwrap().contains(&serde_json::json!("greater")));
        assert!(!operators["checkbox"].as_array().unwrap().contains(&serde_json::json!("greater")));
        for op in ["onOrAfter", "onOrBefore", "between", "relative"] {
            assert!(operators["date"].as_array().unwrap().contains(&serde_json::json!(op)));
        }
        let id = created["id"].as_str().unwrap();
        assert_eq!(created["kind"], "database");
        assert_eq!(created["properties"]["table"], true);
        for key in ["documentHash", "body", "revision", "updatedAt"] { assert!(created.get(key).is_some(), "missing {key}"); }
        let row = host.library.store.save_database_row(id, None, "A", None, serde_json::json!({"title":"Row"}).as_object().unwrap(), "Body").unwrap();
        let found = call("store_find", serde_json::json!({"text":"Row", "kinds":["record"], "titlesOnly":true}));
        assert!(found["titles"].as_array().unwrap().iter().any(|item| item["id"] == id && item["anchor"] == format!("row:{}", row.id) && item["detail"] == "Table"));
        let targets = call("store_link_targets", serde_json::json!({"text":"Row", "kinds":["record"], "limit":8}));
        assert!(targets.as_array().unwrap().iter().any(|item| item["id"] == id && item["anchor"] == format!("row:{}", row.id) && item["detail"] == "Table"));
        let check = call("store_database_formula_check", serde_json::json!({"databaseId":id, "formula":"1 + 2", "columnId":null}));
        assert_eq!(check["resultType"], "number");
        assert_eq!(check["fields"][0]["id"], "title");
        assert!(check["blocks"].is_object());
        let preview = call("store_database_formula_preview", serde_json::json!({"databaseId":id, "formula":"1 + 2", "rowIds":[row.id]}));
        assert_eq!(preview["rows"][0]["value"], 3);
        assert_eq!(preview["rows"][0]["type"], "number");
        let opened = call("store_database_open", serde_json::json!({"databaseId":id}));
        assert_eq!(opened["rowCount"], 1);
        assert!(opened["schema"].is_object() && opened["revision"].is_i64());
        let rollup_fields = call("store_database_rollup_fields", serde_json::json!({"databaseId":id, "relation":"$subitems"}));
        assert_eq!(rollup_fields["fields"][0], serde_json::json!({"id":"title", "name":"Title", "type":"title", "of":"database"}));
        let suggestions = call("store_database_suggestions", serde_json::json!({"databaseId":id, "search":"Row"}));
        assert_eq!(suggestions["titleColumn"], "title");
        assert_eq!(suggestions["window"]["rows"][0]["id"], row.id);
        assert_eq!(call("store_database_row_position", serde_json::json!({"databaseId":id, "rowId":row.id, "view":{}})), 0);
        assert_eq!(call("store_database_row_ids", serde_json::json!({"databaseId":id, "view":{}, "offset":0, "limit":100})), serde_json::json!({"revision":opened["revision"], "ids":[row.id]}));
        assert!(call("store_database_row_position", serde_json::json!({"databaseId":id, "rowId":"missing", "view":{}})).is_null());
        let window = call("store_database_window", serde_json::json!({"databaseId":id, "view":{}, "offset":0, "limit":10}));
        for key in ["revision", "rows", "groups", "total", "resolvedRefs"] { assert!(window.get(key).is_some(), "missing {key}"); }
        assert_eq!(window["rows"][0]["id"], row.id);
        assert!(window["rows"][0].get("body").is_none());
        let grouped = call("store_database_window", serde_json::json!({"databaseId":id, "view":{"group":"title"}, "group":"row", "offset":0, "limit":1}));
        assert_eq!(grouped["total"], 1);
        assert_eq!(grouped["groups"][0]["key"], "row");
        assert_eq!(grouped["rows"][0]["id"], row.id);
        let missing_group = call("store_database_window", serde_json::json!({"databaseId":id, "view":{"group":"title"}, "group":"other", "offset":0, "limit":1}));
        assert_eq!(missing_group["total"], 0);
        assert!(missing_group["rows"].as_array().unwrap().is_empty());
        let applied = call("store_database_apply", serde_json::json!({"databaseId":id, "baseRevision":opened["revision"], "ops":[{"type":"setCell","rowId":row.id,"columnId":"title","value":"Updated"}]}));
        assert_eq!(applied["rows"][0]["cells"]["title"], "Updated");
        assert_eq!(applied["deletedRowIds"], serde_json::json!([]));
        let frame = event_receive.recv_timeout(std::time::Duration::from_secs(1)).unwrap();
        let event: serde_json::Value = serde_json::from_slice(&frame[4..]).unwrap();
        assert_eq!(event["event"], "database-changed");
        assert_eq!(event["result"]["databaseId"], id);
        assert_eq!(event["result"]["revision"], applied["revision"]);
        let failed = runtime.block_on(host.dispatch("store_database_apply", &serde_json::json!({"databaseId":id, "baseRevision":applied["revision"], "ops":[{"type":"setCell","rowId":row.id,"columnId":"missing","value":"invalid"}]}), &[], &headers));
        assert!(failed.is_err());
        assert!(event_receive.recv_timeout(std::time::Duration::from_millis(50)).is_err());
        let updated = call("store_database_window", serde_json::json!({"databaseId":id, "view":{}, "offset":0, "limit":10}));
        assert_eq!(updated["rows"][0]["cells"]["title"], "Updated");
        let detailed = call("store_database_row", serde_json::json!({"databaseId":id, "rowId":row.id}));
        assert_eq!(detailed["databaseId"], id);
        assert_eq!(detailed["body"], "Body");
        assert!(call("store_database_row", serde_json::json!({"databaseId":id, "rowId":"missing"})).is_null());
        let added = call("store_database_apply", serde_json::json!({"databaseId":id, "baseRevision":applied["revision"], "ops":[{"type":"addColumn", "column":{"id":"f", "name":"Total", "type":"formula", "config":{"formula":"1 + 2"}}}]}));
        let typed = call("store_database_open", serde_json::json!({"databaseId":id}));
        assert_eq!(typed["schema"]["columns"][1]["resultType"], "number");
        assert_eq!(typed["revision"], added["revision"]);
        let invalid = call("store_database_formula_check", serde_json::json!({"databaseId":id, "formula":"1 +", "columnId":"f"}));
        assert_eq!(invalid["ok"], false);
        assert!(invalid["error"]["from"].is_number());
        assert!(invalid["blocks"].is_null());
        let child = call("store_database_apply", serde_json::json!({"databaseId":id, "baseRevision":added["revision"], "ops":[{"type":"addRow", "rowId":"child", "rank":"B", "parentId":row.id}]}));
        assert_eq!(child["rows"][0]["parentId"], row.id);
        let done = call("store_database_apply", serde_json::json!({"databaseId":id, "baseRevision":child["revision"], "ops":[
            {"type":"addColumn", "column":{"id":"done", "name":"Done", "type":"checkbox", "config":{}}},
            {"type":"setCell", "rowId":"child", "columnId":"done", "value":true}
        ]}));
        assert_eq!(call("store_database_open", serde_json::json!({"databaseId":id}))["schema"]["doneColumn"], "done");
        let with_child = call("store_database_window", serde_json::json!({"databaseId":id,"view":{},"offset":0,"limit":10}));
        assert!(with_child["rows"].as_array().unwrap().iter().any(|item| item["id"] == "child" && item["parentId"] == row.id));
        assert!(with_child["rows"].as_array().unwrap().iter().any(|item| item["id"] == row.id && item["childDone"] == 1));
        let cleared = call("store_database_apply", serde_json::json!({"databaseId":id, "baseRevision":done["revision"], "ops":[{"type":"setDoneColumn", "columnId":null}]}));
        let without_done = call("store_database_window", serde_json::json!({"databaseId":id,"view":{},"offset":0,"limit":10}));
        assert!(without_done["rows"].as_array().unwrap().iter().any(|item| item["id"] == row.id && item["childDone"] == 0));
        let outdent = call("store_database_apply", serde_json::json!({"databaseId":id, "baseRevision":cleared["revision"], "ops":[{"type":"outdent", "rowId":"child"}]}));
        assert!(outdent["rows"][0]["parentId"].is_null());
        let subject = host.library.store.insert_source(serde_json::from_value(serde_json::json!({"kind":"reference", "title":"Bound source"})).unwrap()).unwrap();
        host.library.store.save_database_row(id, Some("bound"), "C", Some(&key_store::ItemRef::new("source", &subject.id, None)), &Default::default(), "").unwrap();
        let links = call("store_links", serde_json::json!({"kind":"source", "id":subject.id}));
        assert!(links["backlinks"].as_array().unwrap().iter().any(|link| link["from"]["title"] == "Table" && link["from"]["anchorLabel"] == "Bound source"));
        assert_eq!(call("store_database_resolve", serde_json::json!({"refs":[]})), serde_json::json!([]));
        assert!(call("store_database_residency", serde_json::json!({"databaseId":id, "state":"putAway"})).is_null());
        assert_eq!(call("store_database_delete", serde_json::json!({"databaseId":id})), true);
    }

    fn document(id: &str) -> DocumentDto {
        DocumentDto {
            id: id.to_owned(),
            title: None,
            pages: Vec::new(),
            toc: Vec::new(),
            links: Vec::new(),
            metadata: Vec::new(),
        }
    }

    #[test]
    fn companion_store_rejects_updates_from_replaced_generations() {
        let storage = MemoryCompanionStorage::default();
        let stale = storage.begin("paper".to_owned(), document("paper"));
        let current = storage.begin("paper".to_owned(), document("paper"));
        let analysis = PaperPreprocessingDto {
            document: document("paper"),
            is_scientific: false,
            synthetic_links: Vec::new(),
            citations: Vec::new(),
            references: Vec::new(),
            signals: ScientificSignalsDto {
                reference_entries: 0,
                doi_entries: 0,
                bracket_citations: 0,
                superscript_citations: 0,
                author_year_citations: 0,
                concentrated_internal_links: 0,
            },
            processing_ms: 1.0,
        };

        assert!(!storage.install_local_analysis("paper", stale, analysis.clone(), Vec::new()));
        assert!(storage.install_local_analysis("paper", current, analysis, Vec::new()));
        assert_eq!(storage.snapshot("paper").unwrap().stage, "ready");
    }
}

pub struct Host {
    root: PathBuf,
    library: Arc<library_store::Library>,
    native: NativePdfService,
    store: CompanionStore,
    /// The older PDF library (key-library): its records, project folders, the scholarly
    /// cache and the documents it brings into key-store (legacy_library.rs).
    legacy: key_library::Library,
    imports: key_library::Imports,
    web: Arc<web_search::WebSearch>,
    /// The plugin packages this host links (plugins.rs, written from their manifests).
    plugins: Arc<key_plugin::Plugins>,
}
impl Host {
    pub fn new(root: PathBuf) -> Result<Self, String> {
        startup_mark("host-new");
        let legacy = key_library::Library::open(&root)?;
        startup_mark("legacy-open");
        if let Err(error) = legacy.finish_purges() {
            legacy.record_maintenance("pending-purge", &error)?;
        }
        // The oldest libraries' manifests become entries waiting for their PDF.
        legacy.adopt_legacy_manifests()?;
        startup_mark("legacy-ready");
        // Background checkpoints (the indexer's, key_store::priority) give way while the person reads.
        key_store::priority::set_reading_signal(scheduler_host::reading);
        // ... and give their ledger slot back where the kernel asks (a click in any window).
        key_store::priority::set_checkpoint(scheduler_host::checkpoint);
        // org.key.pdf's engine, reached through the packages once they exist (bound below).
        let native = NativePdfService::default();
        // The workspace library lives in key-store; the legacy pipeline is kept but no
        // longer resumes processing on start.
        let library = Arc::new(library_store::Library::open(&root, native.clone(), legacy.clone())?);
        startup_mark("store-open");
        let web: Arc<web_search::WebSearch> = Arc::default();
        // Review reads database search runs through the host's packages (org.key.literature's
        // commands), bound once the packages exist.
        let runs_from: Arc<std::sync::OnceLock<std::sync::Weak<key_plugin::Plugins>>> = Arc::default();
        // The review writes its databases through org.key.databases, bound once the packages exist.
        let databases_from: databases::Packages = Arc::default();
        let packages = key_plugin::Host::new(library.store.clone())
            .provide("web.openalex", seams::openalex(web.clone()))
            .provide("web.identifiers", seams::web_identifiers(web.clone()))
            .provide("library.files", seams::library_files(library.clone(), root.clone()))
            .provide("library.add", seams::library_add(web.clone(), library.clone(), root.clone()))
            .provide("library.indexer", seams::indexer(library.indexer.clone(), library.store.clone()))
            .provide("metadata.openalex", seams::metadata_openalex(library.openalex.clone()))
            .provide("library.events", seams::library_events())
            .provide("metadata.scholarAccess", seams::scholar_access(web.clone(), library.openalex.clone()))
            .provide("literature.runs", seams::literature_runs(runs_from.clone()))
            .provide("bibtex.records", seams::bibtex_records(library.packages.clone()))
            // A follow that adds what it brings to a reading list (org.key.feeds → org.key.reading).
            .provide("reading.lists", seams::reading_lists(library.packages.clone()))
            .provide("scheduler.jobs", seams::scheduler_jobs())
            .provide("library.databases", databases::seam(databases_from.clone()))
            .provide("library.records", seams::library_records(legacy.clone()))
            // What the library's Markdown export and source move ask org.key.citations.
            .provide("citations.text", seams::citations_text(library.packages.clone()))
            // Citations in a style for exports that cite (annotation.export, R8).
            .provide("cite.processor", seams::cite_processor(library.packages.clone()))
            .provide("library.import", seams::library_import(library.store.clone(), root.clone(), library.indexer.clone(), library.openalex.clone()))
            .provide("scheduler.usage", seams::usage())
            .provide("workspace.settings", seams::workspace_settings(library.store.clone()))
            // org.key.search reads files and finds across the workspace through these (search.rs).
            .provide("pdf.text", search::text_seam(native.clone(), models_commands::layout_requester(library.store.clone(), library.indexer.clone())))
            .provide("library.search", search::library_seam(Arc::new(search::LibrarySearch { library: library.clone(), pages: legacy.clone(), databases: databases_from.clone() })));
        startup_mark("packages-provided");
        let plugins = Arc::new(key_plugin::Plugins::new(plugins::first_party(), packages));
        startup_mark("plugins-new");
        let _ = runs_from.set(Arc::downgrade(&plugins));
        let _ = databases_from.set(Arc::downgrade(&plugins));
        let _ = library.packages.set(Arc::downgrade(&plugins));
        // The ledger unloading one of these plugins reaches its instance (`Instance::unload`).
        let unload_from = Arc::downgrade(&plugins);
        scheduler_host::on_unload(move |plugin| unload_from.upgrade().is_some_and(|plugins| plugins.unload(plugin)));
        native.bind(&plugins);
        // org.key.search's indexing starts with the host (and nothing while it is off).
        library.indexer.wake();
        // org.key.metadata's worker starts with the host (and nothing while it is off).
        library.openalex.wake();
        let pdfs = library.openalex.clone();
        let _ = web.direct_pdf.set(Box::new(move |url: &str| pdfs.direct_pdf(url)));
        let host = Self {
            root,
            library,
            native,
            store: CompanionStore {
                reader_ids: Arc::default(),
                storage: Arc::new(MemoryCompanionStorage {
                    library: Some(legacy.clone()),
                    ..Default::default()
                }),
            },
            legacy,
            imports: Default::default(),
            web,
            plugins,
        };
        startup_mark("host-built");
        scholarly_resolver::start_retry_worker(host.legacy.clone());
        host.start_legacy_migration();
        host.start_store_upkeep();
        // Item-level facts (`item.created`, `file.attached`, …) follow what each write committed.
        if !cfg!(test) {
            item_facts::start(host.library.store.clone());
        }
        Ok(host)
    }
    /// What `Store::open` leaves for later (a large library's one-time title-lookup marking,
    /// trimming a change log) runs here, in the background after the request loop started.
    fn start_store_upkeep(&self) {
        let library = self.library.clone();
        let _ = thread::Builder::new().name("key-store-upkeep".into()).spawn(move || {
            key_store::priority::set_thread_class(key_store::priority::Class::Background);
            match library.store.maintain_after_open() {
                Ok(0) => {}
                Ok(_) => library.openalex.wake(),
                Err(error) => eprintln!("Key: library upkeep after opening: {error}"),
            }
        });
    }
    /// The older library's documents come into key-store once, and its search index goes once
    /// Search has read them all (legacy_library.rs); checked every minute until it is gone.
    fn start_legacy_migration(&self) {
        let (store, legacy, indexer) = (self.library.store.clone(), self.legacy.clone(), self.library.indexer.clone());
        let _ = thread::Builder::new().name("key-legacy-library".into()).spawn(move || {
            key_store::priority::set_thread_class(key_store::priority::Class::Background);
            match legacy_library::adopt_all(&store, &legacy) {
                Ok(0) => {}
                Ok(adopted) => {
                    eprintln!("Key: {adopted} documents of the older library are in the workspace library now");
                    indexer.wake();
                }
                Err(error) => eprintln!("Key: the older library's documents could not be brought over: {error}"),
            }
            loop {
                match legacy_library::retire_when_indexed(&store, &legacy) {
                    Ok(true) => return,
                    Ok(false) => {}
                    Err(error) => eprintln!("Key: the older search index stays for now: {error}"),
                }
                thread::sleep(Duration::from_secs(60));
            }
        });
    }
    /// Workspace-library commands and reader commands for sources that live in key-store.
    async fn library_dispatch(&self, command: &str, args: &serde_json::Value) -> Option<Result<Output, String>> {
        if command == "store_links" {
            return Some(tokio::task::block_in_place(|| {
                let kind: String = arg(args, "kind")?;
                let id: String = arg(args, "id")?;
                json_output(databases::item_links(&self.plugins, &self.library.store, &kind, &id)?)
            }));
        }
        // The link picker also needs workspace metadata for indexed database rows.
        if command == "store_link_targets" {
            return Some(tokio::task::block_in_place(|| {
                let text: Option<String> = arg(args, "text")?;
                let kinds: Option<Vec<String>> = arg(args, "kinds")?;
                let limit: Option<usize> = arg(args, "limit")?;
                json_output(databases::link_targets(&self.plugins, &self.library.store, &text.unwrap_or_default(), &kinds.unwrap_or_default(), limit.unwrap_or(8))?)
            }));
        }
        if let Some(result) = tokio::task::block_in_place(|| reflow_commands::dispatch(&self.library, &self.native, command, args)) {
            return Some(result);
        }
        if let Some(result) = tokio::task::block_in_place(|| web_reflow_commands::dispatch(&self.library, command, args)) {
            return Some(result);
        }
        // The source move (source_move.rs) is the library's too.
        if command.starts_with("store_") || command.starts_with("source_") {
            let library = &self.library;
            let root = self.root.clone();
            // Imports and searches can take a while; keep them off the async workers.
            return Some(tokio::task::block_in_place(|| library.dispatch(command, args, &root))
                .unwrap_or_else(|| Err(format!("Unknown Key command: {command}"))));
        }
        if let Some(result) = self.library.compat(command, args) {
            return Some(result);
        }
        let hash = || arg::<String>(args, "hash").ok();
        match command {
            "library_source_info" => self.library.source_info(&hash()?),
            "library_source_refresh" => self.library.refresh_file(&hash()?),
            "library_save_view_state" => self.library.save_view_state(&hash()?, args.get("state")),
            "library_source_range" => {
                let offset: u64 = arg(args, "offset").ok()?;
                let length: usize = arg(args, "length").ok()?;
                self.library.source_range(&hash()?, offset, length).map(|r| r.map(Output::Binary))
            }
            "begin_pdfjs_companion_managed" => {
                let hash = hash()?;
                Some(tokio::task::block_in_place(|| self.open_companion(&hash)).and_then(json_output))
            }
            "library_annotations" | "library_apply_annotations" | "library_save_annotations" | "library_import_annotations" => {
                self.library.annotations(command, args)
            }
            "resolve_search_target" => self.library.search_target(&arg::<String>(args, "id").ok()?),
            "library_import_file" => {
                let path: PathBuf = arg(args, "path").ok()?;
                let expected: Option<String> = arg(args, "expectedHash").ok().flatten();
                // `carryFrom`: another library's database folder (the browser's scratch library)
                // that analysed this file already; the indexer takes that analysis over.
                let carry_from: Option<PathBuf> = arg(args, "carryFrom").ok().flatten();
                let library = &self.library;
                let root = self.root.clone();
                let result = tokio::task::block_in_place(|| {
                    if let Some(from) = carry_from.as_ref().filter(|p| p.is_absolute()) {
                        if let Ok(hash) = key_store::file_hash(&path) {
                            if let Err(error) = library.store.carry_analysis(&hash, from) {
                                eprintln!("Key: the analysis could not be carried over: {error}");
                            }
                        }
                    }
                    library.import_file(&path, expected.as_deref(), &root, None)
                });
                library.indexer.wake();
                Some(result.and_then(json_output))
            }
            "library_processing_control" => {
                let source = match legacy_library::source(&self.library.store, &self.legacy, &hash()?) {
                    Ok(source) => source,
                    Err(error) => return Some(Err(error)),
                };
                let action: String = arg(args, "action").ok()?;
                let mapped = match action.as_str() {
                    "pause" => "pause",
                    "resume" => "resume",
                    _ => "retry",
                };
                let args = serde_json::json!({"action": mapped, "ids": [source.id]});
                // Indexing is org.key.search's (a package command), not the library's.
                self.plugins.dispatch("store_index_control", &args).map(|r| r.map(Output::Json))
            }
            _ => None,
        }
    }
    /// The plugin packages this host links (typed actions, catalogue, lifecycle).
    pub fn plugins(&self) -> &key_plugin::Plugins {
        &self.plugins
    }
    /// org.key.pdf's engine as the host's own code asks it (tests).
    #[cfg(test)]
    pub(crate) fn pdf_engine(&self) -> &NativePdfService {
        &self.native
    }
    /// Opens a library PDF in the reader companion (key-store's analysis); an older library's
    /// document is brought into key-store first.
    fn open_companion(&self, hash: &str) -> Result<CompanionSnapshotDto, String> {
        if self.library.reader_source(hash).is_none() {
            if legacy_library::adopt(&self.library.store, &self.legacy, hash)?.is_none() {
                return Err("This PDF is not in the library".into());
            }
            self.library.indexer.wake();
        }
        self.library
            .begin_companion(hash, &self.native, &self.store, self.legacy.clone())
            .unwrap_or_else(|| Err("The PDF's file is unavailable".into()))
    }
    /// A PDF the reader sends by its bytes: kept by the older library's managed copy, brought into
    /// key-store and opened from there.
    fn open_companion_bytes(&self, id: &str, file_name: Option<String>, bytes: &[u8]) -> Result<CompanionSnapshotDto, String> {
        if id != sha256_hex(bytes) {
            return Err("PDF identity does not match its bytes".into());
        }
        if let Ok(existing) = self.store.storage.snapshot(id) {
            self.store.reader_ids.lock().map_err(|_| "Reader registry poisoned")?.insert(id.to_string());
            return Ok(existing);
        }
        let title = file_name.as_deref().map(|n| n.trim_end_matches(".pdf").to_string()).unwrap_or_else(|| "Untitled PDF".into());
        self.legacy.store_source(bytes, &title, 0)?;
        self.open_companion(id)
    }
    pub fn can_suspend(&self) -> bool {
        !self.library.indexer.is_busy()
            && !self.plugins.busy()
            && self.imports.is_empty()
            && self
                .store
                .reader_ids
                .lock()
                .map(|ids| ids.is_empty())
                .unwrap_or(false)
            && analysis_scheduler().is_idle()
            && enrichment_scheduler().is_idle()
    }
    pub fn immediate(
        &self,
        command: &str,
        args: &serde_json::Value,
    ) -> Option<Result<Output, String>> {
        // A package's cancels (manifest `immediate`: a page scrolled past stops rendering, a
        // database search the user moved on from stops while it waits).
        if crate::priority::package_command(command).is_some_and(|(_, facts)| facts.immediate) {
            return self.plugins.dispatch(command, args).map(|r| r.map(Output::Json));
        }
        match command {
            // The person scrolls or zooms a PDF: background work gives way meanwhile.
            "processing_interaction" => Some(json_output(scheduler_host::mark_interaction())),
            // Answered at once, so a search the user moved on from stops while it waits.
            "web_search_cancel" => Some(arg::<String>(args, "requestId").and_then(|id| {
                self.web.cancel(&id);
                json_output(true)
            })),
            "library_prioritize" => Some(arg::<String>(args, "hash").and_then(|hash| json_output(self.prioritize(&hash)))),
            _ => None,
        }
    }
    /// The document the reader shows goes first: its analysis, its lookups and its indexing.
    /// The reader of the PDF with `hash` closed: the indexer stops treating it as opened (off
    /// the thread that reads requests, as `prioritize`).
    fn closed(&self, hash: &str) {
        let (library, hash) = (self.library.clone(), hash.to_string());
        let _ = thread::Builder::new().name("key-closed".into()).spawn(move || {
            if let Ok(Some(source)) = library.store.source_by_hash(&hash) {
                library.indexer.closed(std::slice::from_ref(&source.id));
            }
        });
    }
    fn prioritize(&self, hash: &str) {
        analysis_scheduler().prioritize(hash);
        enrichment_scheduler().prioritize(hash);
        // The database read runs off the thread that reads every request (an immediate
        // command answers at once); the indexer hears of the source a moment later.
        let (library, hash) = (self.library.clone(), hash.to_string());
        let _ = thread::Builder::new().name("key-prioritize".into()).spawn(move || {
            key_store::priority::set_thread_class(key_store::priority::Class::Foreground);
            if let Ok(Some(source)) = library.store.source_by_hash(&hash) {
                library.indexer.prioritize(std::slice::from_ref(&source.id), "opened");
            }
        });
    }
    pub async fn dispatch(
        &self,
        command: &str,
        args: &serde_json::Value,
        binary: &[u8],
        headers: &http::HeaderMap,
    ) -> Result<Output, String> {
        let _generation = crate::events::CommandGeneration::new(command);
        let body = ipc::InvokeBody::Raw(binary.to_vec());
        let request = ipc::Request {
            headers,
            body: &body,
        };
        // A note's image arrives as bytes (pasted or dropped) rather than JSON and is kept by
        // the library's store for the notes (`media/<sha256>.<ext>`), whether Media is on or
        // off. A media source's state (`store_media_save` with `media`) is org.key.media's.
        if command == "store_note_image_save" {
            return self.library.save_media(args, binary, &self.root);
        }
        if command == "file_text_save" && !binary.is_empty() {
            let args = serde_json::from_slice(binary).map_err(|e| e.to_string())?;
            // org.key.files' save, with its text in the binary frame.
            return tokio::task::block_in_place(|| self.plugins.dispatch(command, &args))
                .unwrap_or_else(|| Err(format!("Unknown Key command: {command}")))
                .map(Output::Json);
        }
        if command == "web_clip_save" {
            return tokio::task::block_in_place(|| browser_preview::save(&self.library, &self.web, args).and_then(json_output));
        }
        if command == "web_clip_preview" {
            return tokio::task::block_in_place(|| browser_preview::preview(&self.library.store, &self.web, Some(&self.library.openalex), args).and_then(json_output));
        }
        // A package's `web_*` commands (org.key.access's) are its own, answered below.
        if command.starts_with("web_") && !self.plugins.claims(command) {
            let library = web_search::StoreLibrary { library: &self.library, root: &self.root };
            // Large arguments (every page of a merge) arrive as JSON in the binary frame.
            let large = (!binary.is_empty()).then(|| serde_json::from_slice::<serde_json::Value>(binary)).transpose().map_err(|e| e.to_string())?;
            let args = large.as_ref().unwrap_or(args);
            return tokio::task::block_in_place(|| web_search::dispatch(&self.web, &library, command, args))
                .unwrap_or_else(|| Err(format!("Unknown Key command: {command}")));
        }
        // The plugin packages' commands (plugins.rs); the Inbox's are the library's.
        if command == "plugins_state" {
            let disabled: Vec<String> = serde_json::from_value(args.get("disabled").cloned().unwrap_or_default()).map_err(|e| e.to_string())?;
            self.plugins.set_disabled(&disabled);
            // A plugin turned back on starts its background work again (org.key.metadata); the
            // references' lookups (scholarly_resolver.rs) are its too.
            scholarly_resolver::set_lookups(self.plugins.is_enabled("org.key.metadata"));
            self.library.openalex.wake();
            // org.key.search's indexing too: turned on, it reads what changed while it was off.
            self.library.indexer.wake();
            return Ok(Output::Json(serde_json::json!({ "disabled": disabled })));
        }
        // A package's command may take the request's bytes or answer with bytes (a PDF's pages).
        if let Some(result) = tokio::task::block_in_place(|| self.plugins.call(command, args, binary)) {
            return result.map(|payload| match payload {
                key_plugin::Payload::Json(json) => Output::Json(json),
                key_plugin::Payload::Binary(bytes) => Output::Binary(bytes),
            });
        }
        // The library's undo: a package that keeps its own side of the library's journal (the
        // review's link changes) steps it too, through the `library_journal_step` hook.
        if command == "store_undo" || command == "store_redo" {
            let undo = command == "store_undo";
            return tokio::task::block_in_place(|| {
                let result = (|| {
                    if self.plugins.answers("library_journal_step") {
                        if let Some(result) = self.plugins.dispatch("library_journal_step", &serde_json::json!({ "undo": undo })) {
                            return result.map(Output::Json);
                        }
                    }
                    let entry = if undo { self.library.store.undo()? } else { self.library.store.redo()? };
                    self.library.indexer.wake();
                    self.library.recount_duplicates();
                    json_output(serde_json::json!({ "entry": entry, "state": self.library.store.journal_state(1)? }))
                })();
                // Replay may restore rows in any database, even when it failed part way.
                databases::journal_stepped(&self.plugins);
                result
            });
        }
        // One entry out of order, every entry an agent thread made, or every entry after one (key-store journal.rs).
        if command == "store_undo_entry" || command == "store_undo_actor" || command == "store_history_revert" || command == "store_history_rollback" {
            return tokio::task::block_in_place(|| {
                let result = (|| {
                    let store = &self.library.store;
                    let out = if command == "store_undo_entry" {
                        let entry = store.undo_entry(arg::<i64>(args, "seq")?)?;
                        serde_json::json!({ "entry": entry, "state": store.journal_state(1)? })
                    } else if command == "store_history_revert" {
                        let fields: Option<Vec<String>> = arg(args, "fields")?;
                        let reverted = store.revert_entry(arg::<i64>(args, "seq")?, fields.as_deref(), arg::<Option<bool>>(args, "force")?.unwrap_or(false))?;
                        serde_json::json!({ "entry": reverted.entry, "conflicts": reverted.conflicts, "state": store.journal_state(1)? })
                    } else if command == "store_history_rollback" {
                        let source: Option<String> = arg(args, "sourceId")?;
                        let done = store.rollback(arg::<i64>(args, "seq")?, source.as_deref(), arg::<Option<bool>>(args, "force")?.unwrap_or(false))?;
                        serde_json::json!({ "entry": done.entry, "conflicts": done.conflicts, "undone": done.undone, "outside": done.outside, "state": store.journal_state(1)? })
                    } else {
                        let actor: String = arg(args, "actor")?;
                        if !key_store::journal::valid_actor(&actor) {
                            return Err("actor must be agent:<id>".to_string());
                        }
                        let (undone, skipped) = store.undo_actor(&actor)?;
                        serde_json::json!({ "undone": undone, "skipped": skipped, "state": store.journal_state(1)? })
                    };
                    self.library.indexer.wake();
                    self.library.recount_duplicates();
                    json_output(out)
                })();
                databases::journal_stepped(&self.plugins);
                result
            });
        }
        if let Some(result) = self.library_dispatch(command, args).await {
            return result;
        }
        match command {
            "library_import_begin" => json_output(library_import_begin(
                HostState(&self.legacy),
                HostState(&self.imports),
                arg(args, "title")?,
                arg(args, "length")?,
            )?),
            "library_import_chunk" => {
                json_output(library_import_chunk(HostState(&self.imports), request)?)
            }
            "library_import_finish" => json_output(library_import_finish(
                HostState(&self.legacy),
                HostState(&self.imports),
                arg(args, "id")?,
            )?),
            "library_import_cancel" => json_output(library_import_cancel(
                HostState(&self.imports),
                arg(args, "id")?,
            )?),
            "library_source_info" => {
                json_output(library_source_info(HostState(&self.legacy), arg(args, "hash")?).await?)
            }
            "library_source_range" => Ok(Output::Binary(
                library_source_range(
                    HostState(&self.legacy),
                    arg(args, "hash")?,
                    arg(args, "offset")?,
                    arg(args, "length")?,
                )
                .await?
                .0,
            )),
            "begin_pdfjs_companion_managed" => {
                let hash: String = arg(args, "hash")?;
                json_output(tokio::task::block_in_place(|| self.open_companion(&hash))?)
            }
            "begin_pdfjs_companion_binary" => {
                let id = headers.get("x-key-hash").and_then(|v| v.to_str().ok()).ok_or("missing PDF hash")?.to_owned();
                let name = headers.get("x-key-name").and_then(|v| v.to_str().ok()).and_then(|v| serde_json::from_str::<String>(v).ok());
                json_output(tokio::task::block_in_place(|| self.open_companion_bytes(&id, name, binary))?)
            }
            "begin_pdfjs_companion" => {
                let bytes: Vec<u8> = if !binary.is_empty() { binary.to_vec() } else { arg(args, "bytes")? };
                // `semanticOnnx` asked the retired pipeline for its layout model; the layout model
                // is org.key.search's setting now (Settings › Search).
                json_output(tokio::task::block_in_place(|| self.open_companion_bytes(&arg::<String>(args, "id")?, arg(args, "fileName")?, &bytes))?)
            }
            "pdfjs_companion_snapshot" => json_output(pdfjs_companion_snapshot(
                HostState(&self.store),
                arg(args, "id")?,
                arg(args, "afterAnalysisRevision")?,
            )?),
            "pdfjs_companion_list" => json_output(pdfjs_companion_list(HostState(&self.store))),
            "processing_interaction" => json_output(scheduler_host::mark_interaction()),
            "library_prioritize" => json_output(self.prioritize(&arg::<String>(args, "hash")?)),
            // The older list of documents, read from key-store's sources (legacy_library.rs).
            "semantic_library_page" => json_output(tokio::task::block_in_place(|| legacy_library::page(&self.library.store, &self.legacy, args))?),
            "semantic_library" => json_output(tokio::task::block_in_place(|| legacy_library::list(&self.library.store, &self.legacy, &legacy_library::filter(args)?))?),
            "library_processing_control" => {
                let source = legacy_library::source(&self.library.store, &self.legacy, &arg::<String>(args, "hash")?)?;
                let action: String = arg(args, "action")?;
                let mapped = if action == "pause" || action == "resume" { action.as_str() } else { "retry" };
                self.plugins.dispatch("store_index_control", &serde_json::json!({"action": mapped, "ids": [source.id]})).map(|r| r.map(Output::Json)).unwrap_or_else(|| Err("Search is not available".into()))
            }
            "library_removed_documents" => {
                let mut filter = legacy_library::filter(args)?;
                filter.removed = true;
                json_output(tokio::task::block_in_place(|| legacy_library::list(&self.library.store, &self.legacy, &filter))?)
            }
            "library_purge" => json_output(
                library_purge(
                    HostState(&self.legacy),
                    HostState(&self.store),
                    self.library.store.clone(),
                    arg(args, "hash")?,
                )
                .await?,
            ),
            "library_set_removed" => json_output(library_set_removed(
                &self.legacy,
                &self.library.store,
                arg(args, "hash")?,
                arg(args, "removed")?,
            )?),
            "library_tags" => json_output(self.legacy.library_tags(arg::<Option<usize>>(args,"offset")?.unwrap_or(0),arg::<Option<usize>>(args,"limit")?.unwrap_or(200))?),
            "library_retag" => json_output(self.legacy.library_retag(&arg::<Vec<String>>(args,"from")?,arg::<Option<String>>(args,"to")?.as_deref())?),
            "library_set_labels" => json_output(library_set_labels(
                &self.legacy,
                &self.library.store,
                arg(args, "hash")?,
                arg(args, "tags")?,
                arg(args, "collections")?,
            )?),
            "library_update_metadata" => json_output(library_update_metadata(
                &self.legacy,
                &self.library.store,
                arg(args, "hash")?,
                arg(args, "title")?,
                arg(args, "year")?,
                arg(args, "authors")?,
            )?),
            "library_annotations" => json_output(library_annotations(
                HostState(&self.legacy),
                arg(args, "hash")?,
            )?),
            "library_apply_annotations" => json_output(library_apply_annotations(
                HostState(&self.legacy),
                arg(args, "hash")?,
                arg(args, "upserts")?,
                arg(args, "deleted")?,
            )?),
            "library_save_annotations" => json_output(library_save_annotations(
                HostState(&self.legacy),
                arg(args, "hash")?,
                arg(args, "annotations")?,
            )?),
            "library_import_annotations" => json_output(library_import_annotations(
                HostState(&self.legacy),
                arg(args, "hash")?,
                arg(args, "legacyId")?,
                arg(args, "annotations")?,
            )?),
            "resolve_search_target" => json_output(resolve_search_target(
                HostState(&self.legacy),
                arg(args, "id")?,
            )?),
            "library_source" => Ok(Output::Binary(
                library_source(HostState(&self.legacy), arg(args, "hash")?)?.0,
            )),
            "scholarly_lookup_resource" => {
                let resource: String = arg(args, "resource")?;
                // A book: looked up by its ISBN in Open Library (add by identifier's path).
                if let Some(isbn) = web_search::identifiers::isbn_resource(&resource) {
                    scholarly_resolver::lookups_allowed()?;
                    return tokio::task::block_in_place(|| web_search::identifiers::lookup_isbn(&self.web, &isbn)).map(Output::Json);
                }
                json_output(scholarly_lookup_resource(HostState(&self.legacy), resource).await?)
            }
            "disposable_text_page" => json_output(
                disposable_text_page(
                    HostState(&self.store),
                    HostState(&self.native),
                    HostState(&self.legacy),
                    arg::<String>(args, "id").ok().and_then(|id| self.library.page_path(&id)),
                    arg(args, "id")?,
                    arg(args, "page")?,
                )
                .await?,
            ),
            "disposable_search" => json_output(
                disposable_search(
                    HostState(&self.store),
                    HostState(&self.native),
                    HostState(&self.legacy),
                    arg::<String>(args, "id").ok().and_then(|id| self.library.page_path(&id)),
                    arg(args, "id")?,
                    arg(args, "query")?,
                )
                .await?,
            ),
            "release_disposable_document" => {
                let id: String = arg(args, "id")?;
                self.closed(&id);
                json_output(release_disposable_document(HostState(&self.store), id))
            }
            "benchmark_fixture" => json_output(benchmark_fixture()?),
            "benchmark_fixture_names" => json_output(benchmark_fixture_names()),
            "benchmark_workspace_mode" => json_output(benchmark_workspace_mode()),
            "benchmark_has_single_fixture" => json_output(benchmark_has_single_fixture()),
            "benchmark_preprocess_sidecar" => {
                json_output(benchmark_preprocess_sidecar(arg(args, "index")?).await?)
            }
            "benchmark_fixture_at" => json_output(benchmark_fixture_at(arg(args, "index")?)?),
            "benchmark_phase" => json_output(benchmark_phase(arg(args, "name")?)),
            "benchmark_report" => json_output(benchmark_report(arg(args, "payload")?)),
            "workspace_agent_property" => json_output(self.legacy.agent_property(&arg::<String>(args,"name")?)?),
            "workspace_save_agent_property" => json_output(self.legacy.save_agent_property(&arg::<String>(args,"name")?,&arg::<serde_json::Value>(args,"config")?)?),
            "workspace_fill_known_property" => json_output(self.legacy.fill_known_property(&arg::<Vec<String>>(args,"hashes")?,&arg::<String>(args,"name")?,&arg::<String>(args,"input")?)?),
            "workspace_agent_context" => json_output(self.legacy.agent_context(&arg::<String>(args,"hash")?,&arg::<Vec<String>>(args,"inputs")?)?),
            "workspace_apply_property_proposal" => json_output(self.legacy.apply_property_proposal(&arg::<String>(args,"hash")?,&arg::<String>(args,"name")?,&arg::<serde_json::Value>(args,"value")?,&arg::<serde_json::Value>(args,"expectedValue")?,&arg::<serde_json::Value>(args,"provenance")?)?),
            "workspace_initialize" => json_output(self.legacy.initialize_workspace(
                &arg::<String>(args, "name")?,
                &arg::<PathBuf>(args, "workspaceRoot")?,
            )?),
            "workspace_set_appearance" => json_output(self.legacy.set_workspace_appearance(&arg::<String>(args,"icon")?,&arg::<String>(args,"color")?)?),
            "workspace_rename" => json_output(self.legacy.rename_workspace(&arg::<String>(args,"name")?)?),
            "workspace_info" => json_output(self.legacy.workspace_info()?),
            "workspace_projects" => json_output(self.legacy.projects()?),
            "workspace_create_project" => json_output(
                self.legacy
                    .create_project(&arg::<String>(args, "name")?)?,
            ),
            "workspace_record" => json_output(self.legacy.workspace_record(&arg::<String>(args, "id")?)?),
            "workspace_records" => json_output(self.legacy.records(
                arg::<Option<String>>(args, "projectId")?.as_deref(),
                arg::<Option<String>>(args, "query")?.as_deref(),
                arg::<Option<usize>>(args, "limit")?.unwrap_or(100),
                arg::<Option<usize>>(args, "offset")?.unwrap_or(0),
            )?),
            "workspace_save_record" => json_output(self.legacy.save_record(
                arg::<Option<String>>(args, "id")?.as_deref(),
                &arg::<String>(args, "kind")?,
                &arg::<String>(args, "title")?,
                &arg::<serde_json::Value>(args, "properties")?,
                &arg::<String>(args, "body")?,
                arg(args, "expectedRevision")?,
            )?),
            "workspace_register_file" => json_output(self.legacy.register_workspace_file(
                &arg::<PathBuf>(args, "path")?, &arg::<String>(args, "editor")?, &arg::<String>(args, "title")?
            )?),
            "workspace_set_project_membership" => {
                json_output(self.legacy.set_project_membership(
                    &arg::<String>(args, "projectId")?,
                    &arg::<String>(args, "recordId")?,
                    arg(args, "present")?,
                )?)
            }
            "workspace_link_folder" => json_output(self.legacy.link_folder(
                &arg::<String>(args, "projectId")?,
                &arg::<PathBuf>(args, "path")?,
            )?),
            "workspace_linked_folders" => json_output(self.legacy.linked_folders()?),
            "workspace_scan_linked_folder" => {
                let report = self.legacy.scan_linked_folder(
                    &arg::<String>(args, "id")?,
                    arg::<Option<usize>>(args, "maxEntries")?.unwrap_or(10000),
                )?;
                // A project folder's PDFs are the workspace library's: Search reads them there.
                let mirror = arg::<Option<bool>>(args, "mirrorFolders")?.unwrap_or(false);
                let mut collections = key_store::folder_import::CollectionPaths::new(&self.library.store, None);
                for (index, hash) in report.pdf_hashes.iter().enumerate() {
                    match legacy_library::adopt(&self.library.store, &self.legacy, hash) {
                        // `mirrorFolders`: each PDF joins its folder's collection.
                        Ok(Some(source)) if mirror => {
                            let joined = report.pdf_folders.get(index).map(|folders| {
                                collections.ensure(folders).and_then(|into| self.library.store.set_membership(&into, &[source.id.clone()], true).map(|_| ()))
                            });
                            if let Some(Err(error)) = joined {
                                eprintln!("Key: a project folder's PDF could not join its collection: {error}");
                            }
                        }
                        Ok(_) => {}
                        Err(error) => eprintln!("Key: a project folder's PDF could not be added: {error}"),
                    }
                }
                self.library.indexer.wake();
                json_output(report)
            }
            "host_info" => json_output(
                serde_json::json!({"protocol":1,"backend":"key-rust","binaryLimit":33554432}),
            ),
            _ => Err(format!("Unknown Key command: {command}")),
        }
    }
}

/// Startup timing on stderr with `KEY_HOST_STARTUP_TRACE=1` (milliseconds since the process began).
pub fn startup_mark(name: &str) {
    static START: std::sync::OnceLock<std::time::Instant> = std::sync::OnceLock::new();
    let start = *START.get_or_init(std::time::Instant::now);
    if std::env::var_os("KEY_HOST_STARTUP_TRACE").is_some() {
        eprintln!("Key host startup: {name} {} ms", start.elapsed().as_millis());
    }
}
