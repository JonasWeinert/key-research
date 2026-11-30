// org.key.fill (docs/architecture/plugin-packages.md): fills a property on many sources, from an
// AI model or a rule, always as proposals the user reviews (engine.rs), and keeps each filled
// cell's provenance, out-of-date and edited marks (cells.rs). Its tables live in the workspace
// database (`ensure_schema`, made when the plugin first runs in a workspace, kept while it is
// off); it writes property values and journals reviews through key-store's plugin store.
//
// The host commands here are what the typed `fill.*` actions run (manifest.json): recipes and
// their gallery and sharing, what a run would send and cost, the requests main's driver sends
// to the AI provider and the answers it hands back, review and undo, and the cells. Through the
// host's seams it wakes the library's indexer after it changed values (`library.indexer`) and
// books the tokens a run used to this plugin on the kernel's ledger (`scheduler.usage`).
pub mod cells;
pub mod engine;

use engine::{Recipe, starter_recipes};
use key_plugin::{Host, Instance, Service, arg};
use key_store::{Result as StoreResult, Store};
use serde_json::{Map, Value as Json, json};
use std::{
    collections::HashSet,
    ops::Deref,
    sync::{Arc, Mutex, OnceLock},
};

key_plugin::register! {
    id: "org.key.fill",
    manifest: "../../../manifest.json",
    commands: ["store_fill_"],
    start: FillPlugin::start,
    actions: {
        "fill.recipe.list" => "store_fill_recipes",
        "fill.recipe.starters" => "store_fill_starters",
        "fill.recipe.save" => "store_fill_recipe_save",
        "fill.recipe.delete" => "store_fill_recipe_delete",
        "fill.recipe.export" => "store_fill_recipe_export",
        "fill.recipe.import" => "store_fill_recipe_import",
        "fill.recipe.validate" => "store_fill_validate",
        "fill.estimate" => "store_fill_estimate",
        "fill.run.create" => "store_fill_run_create",
        "fill.run.next" => "store_fill_run_next",
        "fill.run.answer" => "store_fill_run_answer",
        "fill.run.status" => "store_fill_run_status",
        "fill.run.list" => "store_fill_runs",
        "fill.run.get" => "store_fill_run",
        "fill.run.passages" => "store_fill_run_passages",
        "fill.run.review" => "store_fill_review",
        "fill.run.undo" => "store_fill_run_undo",
        "fill.run.delete" => "store_fill_run_delete",
        "fill.autoCandidates" => "store_fill_auto_candidates",
        "fill.sync" => "store_fill_sync",
        "fill.marks" => "store_fill_marks",
        "fill.sourceCells" => "store_fill_source_cells",
        "fill.cell.get" => "store_fill_cell",
        "fill.cell.useAnswer" => "store_fill_cell_use_answer",
        "fill.cell.keep" => "store_fill_cell_keep",
        "fill.againIds" => "store_fill_again_ids",
    },
}

/// The fill engine over one workspace store (`store.fill()`).
pub struct Fill<'a>(pub &'a Store);

impl Deref for Fill<'_> {
    type Target = Store;
    fn deref(&self) -> &Store {
        self.0
    }
}

impl Fill<'_> {
    /// Follows properties renamed in the library since fill last looked.
    pub fn follow_renames(&self) -> StoreResult<()> {
        let db = self.writer()?;
        let tx = db.unchecked_transaction().map_err(key_store::plugin_store::error)?;
        cells::follow_renames(&tx)?;
        tx.commit().map_err(key_store::plugin_store::error)
    }
}

/// `store.fill()`: the fill engine, its tables made the first time in each workspace.
pub trait FillStore {
    fn fill(&self) -> Fill<'_>;
}

impl FillStore for Store {
    fn fill(&self) -> Fill<'_> {
        static READY: OnceLock<Mutex<HashSet<std::path::PathBuf>>> = OnceLock::new();
        let mut ready = READY.get_or_init(Default::default).lock().unwrap_or_else(|e| e.into_inner());
        if !ready.contains(self.root()) {
            let made = self.writer().and_then(|db| engine::ensure_schema(&db));
            if made.is_ok() {
                ready.insert(self.root().to_path_buf());
            }
        }
        Fill(self)
    }
}

fn json_output<T: serde::Serialize>(value: T) -> Result<Json, String> {
    serde_json::to_value(value).map_err(|e| e.to_string())
}

/// The plugin in one workspace host.
pub struct FillPlugin {
    store: Store,
    indexer: Option<Service>,
    usage: Option<Service>,
}

impl FillPlugin {
    pub fn start(host: &Host) -> Result<Arc<dyn Instance>, String> {
        Ok(Arc::new(Self::new(host)))
    }

    pub fn new(host: &Host) -> Self {
        Self { store: host.store.clone(), indexer: host.service("library.indexer"), usage: host.service("scheduler.usage") }
    }

    /// Values changed: the library's indexer picks them up.
    fn changed(&self) {
        if let Some(indexer) = &self.indexer {
            let _ = indexer("wake", &Json::Null);
        }
    }

    /// Tokens an AI answer used, booked to this plugin.
    fn book(&self, tokens: u64) {
        if let Some(usage) = &self.usage {
            let _ = usage("record", &json!({ "plugin": "org.key.fill", "tokens": tokens }));
        }
    }

    /// Runs one of fill's host commands; `None` when it is not one.
    pub fn run(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        let fill = self.store.fill();
        let store = &fill;
        // Properties renamed while fill was not looking (or was off) are followed first.
        if let Err(error) = fill.follow_renames() {
            return Some(Err(error));
        }
        let run = || arg::<String>(args, "runId");
        // The sources: given ids, else a collection's or the whole library's.
        let ids = || -> Result<Vec<String>, String> {
            let given: Option<Vec<String>> = arg(args, "ids")?;
            match given.filter(|ids| !ids.is_empty()) {
                Some(ids) => Ok(ids),
                None if arg::<Option<bool>>(args, "all")?.unwrap_or(false) => store.fill_scope_ids(None),
                None => match arg::<Option<String>>(args, "collectionId")? {
                    Some(collection) => store.fill_scope_ids(Some(&collection)),
                    None => Ok(Vec::new()),
                },
            }
        };
    Some(match command {
            "store_fill_recipes" => (|| json_output(store.fill_recipes()?))(),
            "store_fill_starters" => json_output(starter_recipes()),
            "store_fill_recipe_save" => (|| json_output(store.save_fill_recipe(arg::<Recipe>(args, "recipe")?)?))(),
            "store_fill_recipe_delete" => (|| json_output(store.delete_fill_recipe(&arg::<String>(args, "id")?)?))(),
            "store_fill_recipe_export" => (|| {
                let recipe = arg::<Recipe>(args, "recipe")?.validate()?;
                json_output(json!({ "text": serde_json::to_string_pretty(&Fill::export_fill_recipe(&recipe)).map_err(|e| e.to_string())? }))
            })(),
            "store_fill_recipe_import" => (|| json_output(Fill::import_fill_recipe(&arg::<String>(args, "text")?)?))(),
            "store_fill_validate" => (|| json_output(arg::<Recipe>(args, "recipe")?.validate()?))(),
            "store_fill_estimate" => (|| json_output(store.fill_estimate_again(arg::<Recipe>(args, "recipe")?, &ids()?, arg::<Option<bool>>(args, "again")?.unwrap_or(false))?))(),
            "store_fill_run_create" => (|| {
                let provider: Option<String> = arg(args, "provider")?;
                let model: Option<String> = arg(args, "model")?;
                let summary = store.fill_run_create_again(
                    arg::<Recipe>(args, "recipe")?,
                    &ids()?,
                    arg::<Option<bool>>(args, "sample")?.unwrap_or(false),
                    arg::<Option<bool>>(args, "auto")?.unwrap_or(false),
                    arg::<Option<bool>>(args, "again")?.unwrap_or(false),
                    provider.as_deref(),
                    model.as_deref(),
                )?;
                json_output(summary)
            })(),
            "store_fill_run_next" => (|| {
                let out = store.fill_run_next(&run()?, arg::<Option<usize>>(args, "max")?.unwrap_or(4))?;
                self.changed();
                json_output(out)
            })(),
            "store_fill_run_answer" => (|| {
                let content: Option<String> = arg(args, "content")?;
                let error: Option<String> = arg(args, "error")?;
                let tokens = (arg::<Option<i64>>(args, "tokensIn")?.unwrap_or(0), arg::<Option<i64>>(args, "tokensOut")?.unwrap_or(0));
                let out = store.fill_run_answer(&run()?, &arg::<String>(args, "sourceId")?, content.as_deref(), error.as_deref(), tokens)?;
                self.book((tokens.0.max(0) + tokens.1.max(0)) as u64);
                self.changed();
                json_output(out)
            })(),
            "store_fill_run_status" => (|| json_output(store.fill_run_set_status(&run()?, &arg::<String>(args, "status")?)?))(),
            "store_fill_runs" => (|| json_output(store.fill_runs(arg::<Option<usize>>(args, "limit")?.unwrap_or(20))?))(),
            "store_fill_run" => (|| json_output(store.fill_run(&run()?, arg::<Option<usize>>(args, "offset")?.unwrap_or(0), arg::<Option<usize>>(args, "limit")?.unwrap_or(200), arg::<Option<bool>>(args, "passages")?.unwrap_or(false))?))(),
            "store_fill_run_passages" => (|| json_output(store.fill_run_passages(&run()?, &arg::<String>(args, "sourceId")?)?))(),
            "store_fill_review" => (|| {
                let out = store.fill_review(
                    &run()?,
                    &arg::<Option<Vec<String>>>(args, "accept")?.unwrap_or_default(),
                    &arg::<Option<Vec<String>>>(args, "reject")?.unwrap_or_default(),
                    &arg::<Option<Map<String, Json>>>(args, "edits")?.unwrap_or_default(),
                    arg::<Option<bool>>(args, "all")?.unwrap_or(false),
                )?;
                self.changed();
                json_output(out)
            })(),
            "store_fill_run_undo" => (|| {
                let out = store.fill_run_undo(&run()?)?;
                self.changed();
                json_output(out)
            })(),
            "store_fill_run_delete" => (|| json_output(store.fill_run_delete(&run()?)?))(),
            "store_fill_auto_candidates" => (|| {
                json_output(store.fill_auto_candidates_settled(arg::<Option<usize>>(args, "limit")?.unwrap_or(50), arg::<Option<i64>>(args, "settleMs")?.unwrap_or(20_000).max(0))?)
            })(),
            // Filled cells: out of date and edited marks, one cell's record, its actions.
            "store_fill_sync" => (|| json_output(store.fill_sync()?))(),
            "store_fill_marks" => (|| json_output(store.fill_marks()?))(),
            "store_fill_source_cells" => (|| json_output(store.fill_source_cells(&arg::<String>(args, "id")?)?))(),
            "store_fill_cell" => (|| json_output(store.fill_cell(&arg::<String>(args, "id")?, &arg::<String>(args, "property")?)?))(),
            "store_fill_cell_use_answer" => (|| {
                let out = store.fill_cell_use_answer(&arg::<String>(args, "id")?, &arg::<String>(args, "property")?)?;
                self.changed();
                json_output(out)
            })(),
            "store_fill_cell_keep" => (|| json_output(store.fill_cell_keep(&arg::<String>(args, "id")?, &arg::<String>(args, "property")?)?))(),
            "store_fill_again_ids" => (|| {
                let given: Vec<String> = arg::<Option<Vec<String>>>(args, "ids")?.unwrap_or_default();
                json_output(store.fill_again_ids(&arg::<String>(args, "recipeId")?, &given, arg::<Option<bool>>(args, "includeEdited")?.unwrap_or(false))?)
            })(),
            _ => return None,
        })
    }
}

impl Instance for FillPlugin {
    fn dispatch(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        self.run(command, args)
    }
}
