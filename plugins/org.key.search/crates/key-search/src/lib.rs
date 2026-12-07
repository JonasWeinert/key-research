// org.key.search (docs/architecture/plugin-packages.md §29): indexing and searching a workspace.
// Its instance runs the indexer (key-index: text, passages with page geometry, layout analysis
// and its references, identification of added PDFs, EmbeddingGemma vectors through key-embed)
// and answers the library's search (`store_search`), the search everywhere (`store_find`,
// `library.find`), indexing's status and control (`search.index.*`) and a source's analysis
// (`search.analysis.*`). The host commands keep their names, so the move changes no behaviour.
//
// It reads files through the host's `pdf.text` seam (PDFium's page text, the layout helper, the
// office engine's document text: text.rs), and finds across the workspace's pages and database
// rows, reads the library's status and focuses the reference worker through `library.search`.
// The query engine and its ranking over the store's passages (key-store search.rs, find.rs) and
// the passages and vectors themselves stay key-store's: media, notes and links share them.
//
// Turned off, its commands and actions are refused, the indexer stops after the step it is on
// and lets the search model go, and the index stays on disk, dormant. Turned on again, the
// indexer starts with the next command (the host wakes it) and reads what changed meanwhile.
use key_index::{Indexer, Priority};
/// Indexing's CPU meter and the width idle borrowing lends it (the host reports and sets them).
pub use key_index::meter;
use key_plugin::{Host, Instance, Service, arg};
use key_store::{SearchQuery, Store};
use serde_json::{Value as Json, json};
use std::sync::Arc;

mod library_search;
mod text;

key_plugin::register! {
    id: "org.key.search",
    manifest: "../../../manifest.json",
    commands: ["store_search", "store_find", "store_index_", "store_analysis", "store_analysis_options", "store_markdown", "store_reanalyze", "search_", "global_search", "global_search_page"],
    start: Search::start,
    actions: {
        "library.find" => "store_find",
        "search.index.status" => "search_index_status",
        "search.index.control" => "store_index_control",
        "search.index.prioritize" => "store_index_priority",
        "search.index.run" => "search_index_run",
        "search.analysis.options" => "store_analysis_options",
        "search.analysis.get" => "store_analysis",
        "search.analysis.markdown" => "store_markdown",
        "search.analysis.rerun" => "store_reanalyze",
    },
}

/// The engine a PDF read by the layout model (V4) records; V3 readings count as outdated.
const LAYOUT_ENGINE: &str = "layout-v4";

/// The search plugin in one workspace host.
pub struct Search {
    store: Store,
    indexer: Indexer,
    /// The host's `library.search` seam.
    library: Option<Service>,
    /// `global_search_page`'s kept searches.
    sessions: library_search::Sessions,
}

impl Search {
    pub fn start(host: &Host) -> Result<Arc<dyn Instance>, String> {
        let text = host.service("pdf.text");
        Ok(Arc::new(Self::new(host.store.clone(), text, host.service("library.search"))))
    }

    /// The instance over a store, reading files through `text` (none: text files only).
    pub fn new(store: Store, text: Option<Service>, library: Option<Service>) -> Self {
        let indexer = Indexer::start(store.clone(), key_embed::ModelDir::from_env(), Arc::new(text::SeamText(text)));
        // The app turns the layout model off through the environment (Settings).
        indexer.set_layout_model(std::env::var("KEY_LAYOUT_MODEL_ENABLED").map_or(true, |v| v != "0"));
        Self { store, indexer, library, sessions: Default::default() }
    }

    fn library(&self, method: &str, args: &Json) -> Result<Json, String> {
        let library = self.library.as_ref().ok_or("The library cannot be searched here")?;
        library(method, args).map_err(|e| e.message)
    }

    /// The query's vector, for searching by meaning: one or two letters are still being typed;
    /// meaning needs a real word.
    fn vector(&self, text: &str) -> Option<Vec<f32>> {
        (text.chars().filter(|c| c.is_alphanumeric()).count() >= 3).then(|| self.indexer.embed_query(text)).flatten()
    }

    /// Indexing's part of the status: the search model, whether it is working and on what.
    fn activity(&self) -> Result<Json, String> {
        Ok(json!({
            "model": self.indexer.model_status(),
            "busy": self.indexer.is_busy(),
            "activity": self.indexer.activity(),
            "vectors": self.store.vector_count()?,
        }))
    }

    fn run(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        let result = match command {
            // The library's search: passages by words and by meaning.
            "store_search" => (|| {
                let query: SearchQuery = serde_json::from_value(args.clone()).map_err(|e| e.to_string())?;
                let vector = if query.mode.as_deref() != Some("keyword") { self.vector(&query.text) } else { None };
                json(self.store.search(&query, vector.as_deref())?)
            })(),
            // The search everywhere: library items, the workspace's pages and rows, by meaning too.
            "store_find" => (|| {
                let query: key_store::find::FindQuery = serde_json::from_value(args.clone()).map_err(|e| e.to_string())?;
                let full = query.phase.as_deref() != Some("titles") && !query.titles_only;
                let vector = if full { self.vector(query.text.trim()) } else { None };
                self.library("find", &json!({ "query": args, "vector": vector }))
            })(),
            // The library's passage search under its older names (library_search.rs).
            "global_search" | "global_search_page" => (|| {
                let text: String = arg(args, "query")?;
                let filter: library_search::Filter = arg::<Option<library_search::Filter>>(args, "filter")?.unwrap_or_default();
                let projects = |project: &str| -> Result<Vec<String>, String> {
                    serde_json::from_value(self.library("projectHashes", &json!({ "projectId": project }))?).map_err(|e| e.to_string())
                };
                let run = |limit: usize| library_search::search(&self.store, &text, &filter, limit, self.vector(text.trim()).as_deref(), &projects);
                if command == "global_search" {
                    let limit = arg::<Option<usize>>(args, "limit")?.unwrap_or(20).clamp(1, 100);
                    return json(run(limit)?);
                }
                let cursor: Option<String> = arg(args, "cursor")?;
                json(self.sessions.page(cursor.as_deref(), || run(library_search::PAGED_LIMIT))?)
            })(),
            "search_index_status" => (|| {
                let mut status = self.library("status", &Json::Null)?;
                if let (Some(out), Json::Object(index)) = (status.as_object_mut(), self.activity()?) {
                    out.extend(index);
                }
                Ok(status)
            })(),
            "search_index_activity" => self.activity(),
            "search_index_state" => Ok(json!({
                "busy": self.indexer.is_busy(),
                "paused": self.indexer.is_paused(),
                "held": self.indexer.is_held(),
                "layoutModel": self.indexer.layout_model(),
            })),
            // The host: the person closed these documents (their reader went away).
            "search_index_closed" => (|| {
                let ids: Vec<String> = arg(args, "ids")?;
                self.indexer.closed(&ids);
                Ok(json!(true))
            })(),
            // The renderer reports what the person is working with, so indexing follows them.
            "store_index_priority" => (|| {
                let ids: Vec<String> = arg(args, "ids")?;
                let reason: String = arg(args, "reason")?;
                let priority = Priority::parse(&reason).ok_or_else(|| format!("Unknown priority {reason}"))?;
                self.indexer.prioritize(&ids, priority);
                Ok(json!(true))
            })(),
            "store_index_control" => (|| {
                let action: String = arg(args, "action")?;
                let ids: Option<Vec<String>> = arg(args, "ids")?;
                match action.as_str() {
                    "pause" => self.indexer.set_paused(true),
                    "resume" => self.indexer.set_paused(false),
                    // A search field got focus: the search model starts if it is not running.
                    "warm" => self.indexer.warm_search_model(),
                    "retry_failed" => {
                        let count = self.store.retry_failed()?;
                        self.indexer.wake();
                        return Ok(json!(count));
                    }
                    "retry" | "reindex" => {
                        for id in ids.unwrap_or_default() {
                            self.store.set_index_status(&id, "pending", None, 0, 0)?;
                        }
                        self.indexer.wake();
                    }
                    other => return Err(format!("Unknown indexing action {other}")),
                }
                Ok(json!(true))
            })(),
            // The kernel's `index` job: a sweep for anything left to read.
            "search_index_run" | "search_index_wake" => {
                self.indexer.wake();
                Ok(Json::Null)
            }
            "search_index_hold" => {
                self.indexer.set_held(args["held"].as_bool().unwrap_or(false));
                Ok(Json::Null)
            }
            // A note just saved: its passages at once (its links are the library's).
            "search_index_note" => (|| {
                let id: String = arg(args, "id")?;
                let note = self.store.note(&id)?.ok_or_else(|| format!("No note {id}"))?;
                self.indexer.index_note(&note)?;
                Ok(Json::Null)
            })(),
            "search_model_ready" => {
                let _ = self.indexer.embedder();
                self.indexer.wake();
                Ok(Json::Null)
            }
            "search_model_removed" => {
                self.indexer.unload_embedder();
                Ok(Json::Null)
            }
            // Document analysis: how a source was read, its Markdown and its bibliography.
            "store_analysis" => (|| {
                let id: String = arg(args, "id")?;
                Ok(json!({
                    "analysis": self.store.analysis(&id)?,
                    "references": self.store.references(&id)?,
                    "citations": self.store.citations(&id)?,
                    "sections": self.store.sections(&id)?,
                    "layoutModel": self.indexer.layout_model(),
                    // missing | downloading | ready | failed: the model may still be on its way.
                    "layoutModelState": key_models::Models::from_env().status(key_models::LAYOUT).map(|s| s.state).unwrap_or_default(),
                    "indexStatus": self.store.source(&id)?.map(|s| s.index_status),
                    // Where indexing has got with it, while it runs (stage, pages, passages).
                    "job": self.indexer.job(&id),
                }))
            })(),
            "store_markdown" => arg::<String>(args, "id").and_then(|id| json(self.store.markdown(&id)?)),
            "store_reanalyze" => (|| {
                let id: String = arg(args, "id")?;
                self.store.reanalyze(&id)?;
                self.indexer.prioritize(std::slice::from_ref(&id), Priority::Opened);
                let _ = self.library("focusReferences", &json!({ "id": id }));
                Ok(json!(true))
            })(),
            "store_analysis_options" => (|| {
                if let Some(model) = arg::<Option<bool>>(args, "layoutModel")? {
                    self.indexer.set_layout_model(model);
                }
                let engine = if self.indexer.layout_model() { LAYOUT_ENGINE } else { "layout" };
                if arg::<Option<bool>>(args, "reanalyzeOutdated")?.unwrap_or(false) {
                    self.store.reanalyze_outdated(engine)?;
                    self.indexer.wake();
                }
                Ok(json!({ "layoutModel": self.indexer.layout_model(), "outdated": self.store.outdated_analyses(engine)? }))
            })(),
            _ => return None,
        };
        Some(result)
    }
}

fn json<T: serde::Serialize>(value: T) -> Result<Json, String> {
    serde_json::to_value(value).map_err(|e| e.to_string())
}

impl Instance for Search {
    fn dispatch(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        self.run(command, args)
    }

    fn busy(&self) -> bool {
        self.indexer.is_busy()
    }

    fn stop(&self) {
        self.indexer.stop();
    }

    /// Unloaded by the ledger while idle: the search model goes (it loads again for the next
    /// search or document). Never while indexing runs, nor while the model was used in the last
    /// `key_embed::SEARCH_IDLE` by this host or another (its server may be the one they use);
    /// the indexer's idle round stops it once that has passed.
    fn unload(&self) -> bool {
        if self.indexer.is_busy() || !self.indexer.embedder_idle() {
            return false;
        }
        self.indexer.unload_embedder();
        true
    }
}
