// org.key.databases (docs/architecture/plugin-packages.md §31): the workspace's user databases.
// Tables with views (table, list, gallery, board, calendar, timeline), relations, sub-items,
// lookups, rollups and row formulas, auto-add rules and the item view. The host commands keep
// their names (`store_database_*`, `store_item_view`), so the move changes no behaviour.
//
// The tables themselves stay key-store's (`key_store::databases`, migrations 015 and 023): the
// review reads them, links and search index their rows. A database's identity is a workspace
// record of the library's (`kind: "database"`), reached through the host's `library.records`
// seam; change events (`database-changed`, the change generation views compare) through
// `library.events`. The host's own areas ask the package by command through its bridge
// (`crates/key-desktop-host/src/databases.rs`): rows for search, the link picker and backlinks,
// and the review's writes (`library.databases`). While the plugin is off its commands and
// actions are refused, its watcher and sweeps stop, and every table stays on disk, dormant.
use key_plugin::{Host, Instance, Service, Store, arg};
use serde_json::{Value as Json, json};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

mod engine;
pub mod events;

pub use engine::{Lifecycle, Residency};

key_plugin::register! {
    id: "org.key.databases",
    manifest: "../../../manifest.json",
    commands: ["store_database_", "store_item_view"],
    start: Databases::start,
    actions: {
        "database.create" => "store_database_create",
        "database.open" => "store_database_open",
        "database.delete" => "store_database_delete",
        "database.window" => "store_database_window",
        "database.rowIds" => "store_database_row_ids",
        "database.rowPosition" => "store_database_row_position",
        "database.row" => "store_database_row",
        "database.cellRefs" => "store_database_cell_refs",
        "database.resolve" => "store_database_resolve",
        "database.suggestions" => "store_database_suggestions",
        "database.cell.linkMatching" => "store_database_link_matching",
        "database.rankBetween" => "store_database_rank_between",
        "database.operators" => "store_database_operators",
        "database.formula.check" => "store_database_formula_check",
        "database.formula.previewRows" => "store_database_formula_preview",
        "database.rollupFields" => "store_database_rollup_fields",
        "database.apply" => "store_database_apply",
        "library.item.view" => "store_item_view",
        "database.addChoices" => "store_database_add_choices",
        "database.addMatching" => "store_database_add_matching",
        "database.autoAddRules" => "store_database_auto_add_rules",
        "database.removeAutoAdd" => "store_database_remove_auto_add",
        "database.sweep" => "store_database_sweep",
        "database.autoAdd.run" => "store_database_auto_add",
        "database.container.save" => "store_database_container_save",
        "database.container.get" => "store_database_container_get",
        "database.container.addTable" => "store_database_container_add_table",
        "database.tasks.list" => "store_database_tasks",
        "database.type.list" => "store_database_types",
        "database.type.save" => "store_database_type_save",
        "database.type.delete" => "store_database_type_delete",
        "database.typeView.save" => "store_database_type_view_save",
        "database.typeView.window" => "store_database_type_view",
        "database.typeView.setCell" => "store_database_type_view_set_cell",
        "database.template.list" => "store_database_templates",
        "database.template.save" => "store_database_template_save",
        "database.template.delete" => "store_database_template_delete",
    },
}

/// A workspace record as the library keeps it (key-library's `WorkspaceRecord`).
#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceRecord {
    pub id: String,
    pub kind: String,
    pub document_hash: Option<String>,
    pub title: String,
    pub properties: Json,
    pub body: String,
    pub revision: i64,
    pub updated_at: i64,
}

/// A record's id, kind and title (key-library's `WorkspaceRecordSummary`).
#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordSummary {
    pub id: String,
    pub kind: String,
    pub title: String,
}

/// The library's workspace records, as the engine needs them: a database is one.
pub trait Records: Send + Sync {
    fn workspace_record(&self, id: &str) -> Result<Option<WorkspaceRecord>, String>;
    fn save_record(&self, id: Option<&str>, kind: &str, title: &str, properties: &Json, body: &str, expected_revision: Option<i64>) -> Result<WorkspaceRecord, String>;
    /// Visible records among `ids` (trashed documents' records left out).
    fn records_by_id(&self, ids: &[String]) -> Result<Vec<RecordSummary>, String>;
    fn full_records_by_id(&self, ids: &[String], include_body: bool) -> Result<Vec<WorkspaceRecord>, String>;
    /// Records whose title matches `text`: `(id, title)`.
    fn record_titles(&self, text: &str, limit: usize, offset: usize) -> Result<Vec<(String, String)>, String>;
    fn delete_table_record(&self, id: &str) -> Result<bool, String>;
    /// The same records, owned (for work on another thread).
    fn to_arc(&self) -> Arc<dyn Records>;
}

/// Through the host's `library.records` seam.
#[derive(Clone)]
pub struct SeamRecords(pub Service);

impl SeamRecords {
    fn call<T: serde::de::DeserializeOwned>(&self, method: &str, args: Json) -> Result<T, String> {
        let answer = (self.0)(method, &args).map_err(|e| e.message)?;
        serde_json::from_value(answer).map_err(|e| format!("library.records {method}: {e}"))
    }
}

impl Records for SeamRecords {
    fn workspace_record(&self, id: &str) -> Result<Option<WorkspaceRecord>, String> {
        self.call("get", json!({ "id": id }))
    }
    fn save_record(&self, id: Option<&str>, kind: &str, title: &str, properties: &Json, body: &str, expected_revision: Option<i64>) -> Result<WorkspaceRecord, String> {
        self.call("save", json!({ "id": id, "kind": kind, "title": title, "properties": properties, "body": body, "expectedRevision": expected_revision }))
    }
    fn records_by_id(&self, ids: &[String]) -> Result<Vec<RecordSummary>, String> {
        if ids.is_empty() {
            return Ok(Vec::new());
        }
        self.call("byId", json!({ "ids": ids }))
    }
    fn full_records_by_id(&self, ids: &[String], include_body: bool) -> Result<Vec<WorkspaceRecord>, String> {
        if ids.is_empty() {
            return Ok(Vec::new());
        }
        self.call("fullById", json!({ "ids": ids, "includeBody": include_body }))
    }
    fn record_titles(&self, text: &str, limit: usize, offset: usize) -> Result<Vec<(String, String)>, String> {
        self.call("titles", json!({ "text": text, "limit": limit, "offset": offset }))
    }
    fn delete_table_record(&self, id: &str) -> Result<bool, String> {
        self.call("deleteTable", json!({ "id": id }))
    }
    fn to_arc(&self) -> Arc<dyn Records> {
        Arc::new(self.clone())
    }
}

/// The databases plugin in one workspace host.
pub struct Databases {
    store: Store,
    records: Arc<dyn Records>,
    lifecycle: Lifecycle,
    watching: AtomicBool,
    /// The host's `scheduler.jobs` seam: a database tab's residency, for the scheduler's ledger.
    jobs: Option<Service>,
}

impl Databases {
    pub fn new(store: Store, records: Arc<dyn Records>) -> Self {
        Self { store, records, lifecycle: Lifecycle::default(), watching: AtomicBool::new(false), jobs: None }
    }

    pub fn start(host: &Host) -> Result<Arc<dyn Instance>, String> {
        if let Some(seam) = host.service("library.events") {
            events::bind(seam);
        }
        let records = host.service("library.records").ok_or("Databases needs the library's records (library.records)")?;
        let mut databases = Self::new(host.store.clone(), Arc::new(SeamRecords(records)));
        databases.jobs = host.service("scheduler.jobs");
        databases.watch()?;
        Ok(Arc::new(databases))
    }

    /// As the host did when it started: sweep orphaned tables once (idle). Auto-add rules run
    /// as automations (org.key.automations, on the library's changes), and once a day as the
    /// `autoAdd` job.
    fn watch(&self) -> Result<(), String> {
        if self.watching.swap(true, Ordering::AcqRel) {
            return Ok(());
        }
        self.lifecycle.schedule_sweep(self.store.clone(), self.records.clone())
    }

    pub fn lifecycle(&self) -> &Lifecycle {
        &self.lifecycle
    }

    fn run(&self, command: &str, args: &Json) -> Result<Json, String> {
        let store = &self.store;
        let library: &dyn Records = &*self.records;
        let databases = &self.lifecycle;
        match command {
            // Main's host prelude: the instance starts with the host (its watcher and sweep).
            "store_database_watch" => out(()),
            // One rule (its automation's step, after a library change), or every database's
            // rules (the scheduler's daily `autoAdd` job), at idle.
            "store_database_auto_add" => {
                let _idle = key_store::priority::begin(key_store::priority::Class::Idle);
                match (arg::<Option<String>>(args, "databaseId")?, arg::<Option<String>>(args, "ruleId")?) {
                    (Some(id), Some(rule)) => out(databases.run_auto_add_rule(store, library, &id, &rule)?),
                    _ => out(databases.run_auto_add(store, library)?),
                }
            }
            "store_database_container_save" => {
                let id: Option<String> = arg(args, "id")?;
                let title: String = arg(args, "title")?;
                let members: Vec<String> = arg(args, "databases")?;
                out(databases.save_container(store, library, id.as_deref(), &title, &members, arg(args, "expectedRevision")?)?)
            }
            "store_database_container_add_table" => out(databases.add_table(store, library, &arg::<String>(args, "id")?, &arg::<String>(args, "title")?)?),
            "store_database_container_get" => out(databases.container(library, &arg::<String>(args, "id")?)?),
            "store_database_types" => out(key_store::databases::Types(store).list()?),
            "store_database_type_save" => {
                let shared: key_store::databases::SharedType = arg(args, "type")?;
                out(databases.save_type(store, &shared, arg(args, "expectedRevision")?)?)
            }
            "store_database_type_delete" => out(key_store::databases::Types(store).delete(&arg::<String>(args, "id")?)?),
            "store_database_type_view_save" => {
                let id: Option<String> = arg(args, "id")?;
                let spec: Option<key_store::databases::ViewSpec> = arg(args, "view")?;
                out(databases.save_type_view(store, library, id.as_deref(), &arg::<String>(args, "title")?, &arg::<String>(args, "typeId")?, &spec.unwrap_or_default(), arg(args, "expectedRevision")?)?)
            }
            "store_database_type_view" => {
                let view: Option<key_store::databases::ViewSpec> = arg(args, "view")?;
                out(databases.type_view(store, library, &arg::<String>(args, "id")?, view.as_ref(), arg(args, "offset")?, arg(args, "limit")?)?)
            }
            "store_database_type_view_set_cell" => out(databases.type_view_set_cell(store, library, &arg::<String>(args, "rowId")?, &arg::<String>(args, "field")?, arg(args, "value")?)?),
            "store_database_templates" => out(key_store::databases::Templates(store).list()?),
            "store_database_template_save" => {
                let template: key_store::databases::Template = arg(args, "template")?;
                out(key_store::databases::Templates(store).save(&template, arg(args, "expectedRevision")?)?)
            }
            "store_database_template_delete" => out(key_store::databases::Templates(store).delete(&arg::<String>(args, "id")?)?),
            "store_database_tasks" => {
                let filter: key_store::databases::TaskFilter = serde_json::from_value(args.clone()).map_err(|error| error.to_string())?;
                out(databases.tasks(store, library, &filter)?)
            }
            "store_database_sweep" => {
                databases.sweep(store, library)?;
                out(())
            }
            "store_database_formula_check" => {
                let id: String = arg(args, "databaseId")?;
                let formula: String = arg(args, "formula")?;
                let column_id: Option<String> = arg(args, "columnId")?;
                let schema = databases.open(store, library, &id)?.schema;
                out(key_store::databases::RowFormulaPlan::check(&schema, &formula, column_id.as_deref()))
            }
            "store_database_formula_preview" => {
                let id: String = arg(args, "databaseId")?;
                let formula: String = arg(args, "formula")?;
                let rows: Option<Vec<String>> = arg(args, "rowIds")?;
                let limit: Option<usize> = arg(args, "limit")?;
                out(databases.formula_preview(store, library, &id, &formula, &rows.unwrap_or_default(), limit.unwrap_or(5))?)
            }
            "store_database_rollup_fields" => {
                let id: String = arg(args, "databaseId")?;
                let relation: String = arg(args, "relation")?;
                out(databases.rollup_fields(store, library, &id, &relation)?)
            }
            "store_database_suggestions" => {
                let id: String = arg(args, "databaseId")?;
                let search: String = arg(args, "search")?;
                out(databases.suggestions(store, library, &id, &search)?)
            }
            "store_database_link_matching" => {
                let id: String = arg(args, "databaseId")?;
                let row: String = arg(args, "rowId")?;
                let column: String = arg(args, "columnId")?;
                let search: String = arg(args, "search")?;
                let apply: Option<bool> = arg(args, "apply")?;
                out(databases.link_matching(store, library, &id, &row, &column, &search, apply.unwrap_or(false))?)
            }
            "store_database_operators" => {
                let types: Vec<String> = arg(args, "types")?;
                let mut result = serde_json::Map::new();
                for kind in types {
                    let ty = key_store::databases::column_type(&kind).ok_or("Unknown database column type")?;
                    result.insert(kind, json!(ty.operators()));
                }
                out(result)
            }
            "store_database_rank_between" => {
                let left: Option<String> = arg(args, "left")?;
                let right: Option<String> = arg(args, "right")?;
                out(key_store::databases::rank_between(left.as_deref(), right.as_deref())?)
            }
            "store_database_create" => out(databases.create(store, library, &arg::<String>(args, "title")?)?),
            // The review's databases (`library.databases`, through the host): made with their schema.
            "store_database_create_with_schema" => {
                let schema: key_store::databases::Schema = arg(args, "schema")?;
                schema.validate()?;
                let record = databases.create(store, library, &arg::<String>(args, "title")?)?;
                store.save_database_schema(&record.id, &schema)?;
                out(json!({ "id": record.id }))
            }
            "store_database_open" => {
                let opened = databases.open(store, library, &arg::<String>(args, "databaseId")?)?;
                let types = key_store::databases::RowFormulaPlan::result_types(&opened.schema);
                let mut result = serde_json::to_value(opened).map_err(|e| e.to_string())?;
                for column in result["schema"]["columns"].as_array_mut().into_iter().flatten() {
                    if let Some(ty) = column["id"].as_str().and_then(|id| types.get(id)) {
                        if matches!(*ty, "text" | "number" | "date" | "boolean") {
                            column["resultType"] = json!(ty);
                        }
                    }
                }
                Ok(result)
            }
            "store_database_row_position" => {
                let id: String = arg(args, "databaseId")?;
                let view: key_store::databases::ViewSpec = arg(args, "view")?;
                let row_id: String = arg(args, "rowId")?;
                out(databases.row_position(store, library, &id, &view, &row_id)?)
            }
            "store_database_row_ids" => {
                let id: String = arg(args, "databaseId")?;
                let view: key_store::databases::ViewSpec = arg(args, "view")?;
                let offset: usize = arg(args, "offset")?;
                let limit: usize = arg(args, "limit")?;
                let (revision, ids) = databases.row_ids(store, library, &id, &view, offset, limit)?;
                out(json!({"revision": revision, "ids": ids}))
            }
            "store_database_cell_refs" => {
                let id: String = arg(args, "databaseId")?;
                let row: String = arg(args, "rowId")?;
                let column: String = arg(args, "columnId")?;
                let offset: usize = arg(args, "offset")?;
                let limit: usize = arg(args, "limit")?;
                out(databases.cell_refs(store, library, &id, &row, &column, offset, limit)?)
            }
            "store_database_window" => {
                let id: String = arg(args, "databaseId")?;
                let view: key_store::databases::ViewSpec = arg(args, "view")?;
                let offset: usize = arg(args, "offset")?;
                let limit: usize = arg(args, "limit")?;
                let group: Option<String> = arg(args, "group")?;
                let window = if let Some(group) = group {
                    databases.group_window(store, library, &id, &view, &group, offset, limit)?
                } else {
                    databases.window(store, library, &id, &view, offset, limit)?
                };
                out(window)
            }
            "store_database_apply" => {
                let id: String = arg(args, "databaseId")?;
                let base: i64 = arg(args, "baseRevision")?;
                let ops: Vec<key_store::databases::DatabaseOp> = arg(args, "ops")?;
                out(databases.apply(store, library, &id, base, &ops)?)
            }
            // The review's writes (`library.databases`): at the current revision, by a named person.
            "store_database_apply_as" => {
                let id: String = arg(args, "id")?;
                let ops: Vec<key_store::databases::DatabaseOp> = arg(args, "ops")?;
                let actor: Option<String> = arg(args, "actor")?;
                let revision = store.database(&id)?.ok_or_else(|| format!("No database {id}"))?.revision;
                out(databases.apply_by(store, library, &id, revision, &ops, actor.as_deref())?)
            }
            "store_database_residency" => {
                let id: String = arg(args, "databaseId")?;
                let state: Residency = arg(args, "state")?;
                databases.set_residency(library, &id, state)?;
                if let Some(jobs) = &self.jobs {
                    let _ = jobs("residency", &json!({ "plugin": "org.key.databases", "target": id, "state": args["state"] }));
                }
                out(())
            }
            "store_database_delete" => out(databases.delete(store, library, &arg::<String>(args, "databaseId")?)?),
            "store_database_row" => {
                let id: String = arg(args, "databaseId")?;
                out(databases.row(store, library, &id, &arg::<String>(args, "rowId")?, arg::<Option<String>>(args, "viewer")?.as_deref())?)
            }
            "store_item_view" => out(engine::item_view(store, library, &arg::<key_store::ItemRef>(args, "item")?)?),
            "store_database_add_choices" => out(databases.add_choices(store, library, &arg::<String>(args, "databaseId")?, &arg::<key_store::ItemRef>(args, "item")?)?),
            "store_database_add_matching" => {
                let filters: Option<Vec<key_store::Filter>> = arg(args, "filters")?;
                let keep: Option<String> = arg(args, "keepAdding")?;
                out(databases.add_matching(store, library, &arg::<String>(args, "databaseId")?, &arg::<String>(args, "kind")?, &filters.unwrap_or_default(), keep.as_deref())?)
            }
            "store_database_auto_add_rules" => out(databases.auto_add_rules(store, &arg::<String>(args, "databaseId")?)?),
            "store_database_remove_auto_add" => out(databases.remove_auto_add_rule(store, &arg::<String>(args, "databaseId")?, &arg::<String>(args, "ruleId")?)?),
            "store_database_resolve" => out(engine::resolve(store, library, &arg::<Vec<key_store::ItemRef>>(args, "refs")?)?),
            // The host's bridge (its own areas, with database rows while the plugin is on).
            "store_database_links" => out(engine::item_links(store, library, &arg::<String>(args, "kind")?, &arg::<String>(args, "id")?)?),
            "store_database_link_targets" => {
                let text: String = arg(args, "text")?;
                let kinds: Vec<String> = arg(args, "kinds")?;
                let limit: usize = arg(args, "limit")?;
                out(engine::link_targets_with_rows(store, library, &text, &kinds, limit)?)
            }
            "store_database_find_rows" => {
                let text: String = arg(args, "text")?;
                let limit: usize = arg(args, "limit")?;
                out(engine::find_rows(store, library, &text, limit)?)
            }
            // The library's undo and redo replayed rows in any database: drop the snapshots.
            "store_database_journal_stepped" => {
                databases.journal_step(|| Ok::<_, String>(()))?;
                out(())
            }
            other => Err(format!("Databases has no command {other}")),
        }
    }
}

fn out<T: serde::Serialize>(value: T) -> Result<Json, String> {
    serde_json::to_value(value).map_err(|e| e.to_string())
}

impl Instance for Databases {
    fn dispatch(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        (command.starts_with("store_database_") || command == "store_item_view").then(|| self.run(command, args))
    }

    fn stop(&self) {
        events::release();
    }
}

#[cfg(test)]
mod test_records {
    //! The engine's tests open key-library directly (a dev-dependency), as the host does.
    use super::*;

    impl Records for key_library::Library {
        fn workspace_record(&self, id: &str) -> Result<Option<WorkspaceRecord>, String> {
            key_library::Library::workspace_record(self, id).map(|r| r.map(convert))
        }
        fn save_record(&self, id: Option<&str>, kind: &str, title: &str, properties: &Json, body: &str, expected_revision: Option<i64>) -> Result<WorkspaceRecord, String> {
            key_library::Library::save_record(self, id, kind, title, properties, body, expected_revision).map(convert)
        }
        fn records_by_id(&self, ids: &[String]) -> Result<Vec<RecordSummary>, String> {
            Ok(key_library::Library::records_by_id(self, ids)?.into_iter().map(|r| RecordSummary { id: r.id, kind: r.kind, title: r.title }).collect())
        }
        fn full_records_by_id(&self, ids: &[String], include_body: bool) -> Result<Vec<WorkspaceRecord>, String> {
            Ok(key_library::Library::full_records_by_id(self, ids, include_body)?.into_iter().map(convert).collect())
        }
        fn record_titles(&self, text: &str, limit: usize, offset: usize) -> Result<Vec<(String, String)>, String> {
            key_library::Library::record_titles(self, text, limit, offset)
        }
        fn delete_table_record(&self, id: &str) -> Result<bool, String> {
            key_library::Library::delete_table_record(self, id)
        }
        fn to_arc(&self) -> Arc<dyn Records> {
            Arc::new(self.clone())
        }
    }

    fn convert(r: key_library::WorkspaceRecord) -> WorkspaceRecord {
        WorkspaceRecord { id: r.id, kind: r.kind, document_hash: r.document_hash, title: r.title, properties: r.properties, body: r.body, revision: r.revision, updated_at: r.updated_at }
    }
}
