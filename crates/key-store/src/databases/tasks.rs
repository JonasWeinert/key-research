//! The global task index (B2): every row of a database with a `done` role is a task, kept as
//! a plugin record of org.key.databases (collection `tasks`, one record per row, owned by the
//! row) with JSON-path indexes on done, due and assignee. Database writes keep it in step in
//! their own transaction, and journaled writes watch it, so one undo puts both back.
//! Later, note checkboxes and review assignments feed the same index.
use super::{Schema, store::ROW, store::row};
use crate::journal::Recorder;
use crate::plugin_data::{Declaration, NoUpgrader, PluginId, RecordWrite};
use crate::{Result, Store, e, now_ms};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json, json};

pub const PLUGIN: &str = "org.key.databases";
pub const COLLECTION: &str = "tasks";
/// Marks an index built from every database (`plugin` scope, one record).
const STATE: &str = "taskIndex";
/// The condition naming the index's records, as literals so the partial indexes apply.
const RECORDS: &str = "plugin_id='org.key.databases' AND collection='tasks'";

/// One task as the Tasks view lists it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub database_id: String,
    pub row_id: String,
    pub title: String,
    pub done: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub due: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub assignee: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub assignees: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
}

/// Which tasks to list: open ones by default, optionally one assignee's or those due by a date.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskFilter {
    #[serde(default)]
    pub include_done: bool,
    #[serde(default)]
    pub assignee: Option<String>,
    /// `YYYY-MM-DD`: tasks due on or before it.
    #[serde(default)]
    pub due_by: Option<String>,
    #[serde(default)]
    pub database_id: Option<String>,
    #[serde(default)]
    pub limit: Option<u32>,
}

/// org.key.databases' `data` section (its manifest says the same): the task index and the
/// shared types (B3).
pub fn declaration() -> Declaration {
    serde_json::from_value(json!({ "version": 1, "collections": [
        { "name": COLLECTION, "scope": "item", "schema": { "type": "object", "required": ["database", "done"] }, "indexes": [
            { "name": "done", "paths": ["$.done", "$.due"] },
            { "name": "due", "paths": ["$.due"] },
            { "name": "assignee", "paths": ["$.assignee", "$.done"] },
            { "name": "database", "paths": ["$.database"] }
        ] },
        { "name": STATE, "scope": "plugin", "schema": { "type": "object" } },
        { "name": "types", "scope": "plugin", "schema": { "type": "object", "required": ["name", "fields"] } },
        { "name": "templates", "scope": "plugin", "schema": { "type": "object", "required": ["name", "database", "rows"] } }
    ] }))
    .expect("the databases' data declaration")
}

/// Declares org.key.databases' data when it differs from what the store holds.
pub(crate) fn declare(store: &Store) -> Result<()> {
    let current = store.plugin_data_declaration(&plugin())?;
    if current.as_ref().is_none_or(|(state, d)| state != "active" || *d != declaration()) {
        store.declare_plugin_data(&plugin(), &declaration())?;
    }
    Ok(())
}

pub(crate) fn plugin() -> PluginId {
    PluginId::new(PLUGIN).expect("the databases plugin's id")
}

/// The index is kept only once org.key.databases declared its data and it is active.
fn indexed(db: &Connection) -> Result<Option<i64>> {
    db.query_row("SELECT version FROM plugin_data_plugins WHERE plugin_id=?1 AND state='active' AND declaration LIKE '%\"tasks\"%'", [PLUGIN], |r| r.get(0)).optional().map_err(e)
}

/// The text of a cell as a task shows it: strings as they are, lists by their first entry.
fn texts(value: Option<&Json>) -> Vec<String> {
    fn one(v: &Json) -> Option<String> {
        match v {
            Json::String(s) if !s.trim().is_empty() => Some(s.trim().to_string()),
            Json::Number(n) => Some(n.to_string()),
            Json::Object(o) => o.get("title").or_else(|| o.get("name")).or_else(|| o.get("label")).or_else(|| o.get("id")).and_then(one),
            _ => None,
        }
    }
    match value {
        Some(Json::Array(list)) => list.iter().filter_map(one).collect(),
        // A person cell holds one entry per person.
        Some(Json::Object(o)) if !o.contains_key("id") && !o.contains_key("title") => o.keys().cloned().collect(),
        Some(v) => one(v).into_iter().collect(),
        None => vec![],
    }
}

/// A row's record in the index, or `None` when its database has no `done` role.
fn record(schema: &Schema, database_id: &str, cells: &Map<String, Json>) -> Option<Json> {
    let done = schema.roles.done.as_deref()?;
    let cell = |role: Option<&String>| role.and_then(|c| cells.get(c.as_str())).filter(|v| !v.is_null());
    let assignees = texts(cell(schema.roles.assignee.as_ref()));
    let due = cell(schema.roles.due.as_ref()).and_then(Json::as_str).map(str::to_string);
    let status = texts(cell(schema.roles.status.as_ref())).into_iter().next();
    let title = texts(cells.get(&schema.title_column)).into_iter().next().unwrap_or_default();
    Some(json!({
        "database": database_id,
        "title": title,
        "done": cells.get(done).and_then(Json::as_bool).unwrap_or(false),
        "due": due,
        "assignee": assignees.first(),
        "assignees": assignees,
        "status": status,
    }))
}

/// Brings the index in step with a database's rows: the named ones, or all of them (`None`).
/// Rows that are gone, or a database without a `done` role, lose their records.
pub(crate) fn sync(db: &Connection, database_id: &str, rows: Option<&[String]>) -> Result<()> {
    let Some(version) = indexed(db)? else { return Ok(()) };
    let schema: Option<String> = db.query_row("SELECT schema FROM db_databases WHERE id=?1", [database_id], |r| r.get(0)).optional().map_err(e)?;
    let Some(schema) = schema else { return forget_database(db, database_id) };
    let schema: Schema = serde_json::from_str(&schema).map_err(e)?;
    let ids: Vec<String> = match rows {
        Some(ids) => ids.to_vec(),
        None => {
            let mut statement = db.prepare(&format!("SELECT item_id FROM plugin_records WHERE {RECORDS} AND json_extract(data,'$.database')=?1 UNION SELECT id FROM db_rows WHERE database_id=?1")).map_err(e)?;
            statement.query_map([database_id], |r| r.get(0)).map_err(e)?.collect::<std::result::Result<_, _>>().map_err(e)?
        }
    };
    let now = now_ms();
    let mut read = db.prepare_cached(&format!("SELECT {ROW} FROM db_rows WHERE database_id=?1 AND id=?2")).map_err(e)?;
    let mut stored = db.prepare_cached(&format!("SELECT revision,data FROM plugin_records WHERE {RECORDS} AND id=?1")).map_err(e)?;
    for id in &ids {
        let wanted = read.query_row(params![database_id, id], row).optional().map_err(e)?.and_then(|r| record(&schema, database_id, &r.cells));
        let current: Option<(i64, String)> = stored.query_row([id], |r| Ok((r.get(0)?, r.get(1)?))).optional().map_err(e)?;
        match (wanted, current) {
            (None, None) => {}
            (None, Some(_)) => {
                db.execute(&format!("DELETE FROM plugin_records WHERE {RECORDS} AND id=?1"), [id]).map_err(e)?;
            }
            (Some(data), current) => {
                if current.as_ref().is_some_and(|(_, text)| serde_json::from_str::<Json>(text).ok().as_ref() == Some(&data)) {
                    continue;
                }
                db.execute(
                    "INSERT INTO plugin_records(plugin_id,collection,id,scope,item_kind,item_id,v,revision,data,updated_at) VALUES (?1,?2,?3,'item','row',?3,?4,?5,?6,?7)
                     ON CONFLICT(plugin_id,collection,id) DO UPDATE SET v=excluded.v,revision=excluded.revision,data=excluded.data,updated_at=excluded.updated_at",
                    params![PLUGIN, COLLECTION, id, version, current.map_or(0, |c| c.0) + 1, data.to_string(), now],
                )
                .map_err(e)?;
            }
        }
    }
    Ok(())
}

/// Drops a deleted database's tasks.
pub(crate) fn forget_database(db: &Connection, database_id: &str) -> Result<()> {
    db.execute(&format!("DELETE FROM plugin_records WHERE {RECORDS} AND json_extract(data,'$.database')=?1"), [database_id]).map_err(e)?;
    Ok(())
}

/// Journals the index records a database write may change: the named rows', or all the
/// database's (`None`, for writes that add rows or change the columns).
pub(crate) fn watch(db: &Connection, recorder: &mut Recorder, database_id: &str, rows: Option<&[String]>) -> Result<()> {
    if indexed(db)?.is_none() {
        return Ok(());
    }
    match rows {
        None => recorder.watch(db, "plugin_records", &format!("{RECORDS} AND json_extract(data,'$.database')=?1"), vec![database_id.to_string().into()]),
        Some(ids) => {
            let ids = serde_json::to_string(ids).map_err(e)?;
            recorder.watch(db, "plugin_records", &format!("{RECORDS} AND id IN (SELECT value FROM json_each(?1))"), vec![ids.into()])
        }
    }
}

/// The task index as the Tasks view and `database.tasks` read it.
pub struct Tasks<'a>(pub &'a Store);

impl Tasks<'_> {
    /// Declares the data when it differs, and builds the index from every database once.
    pub fn ensure(&self) -> Result<()> {
        declare(self.0)?;
        if self.0.plugin_record(&plugin(), STATE, "built", &NoUpgrader)?.is_none() {
            self.rebuild()?;
        }
        Ok(())
    }

    /// Builds the index again from every database's rows.
    pub fn rebuild(&self) -> Result<usize> {
        let ids: Vec<String> = {
            let db = self.0.read()?;
            let mut statement = db.prepare("SELECT id FROM db_databases ORDER BY id").map_err(e)?;
            statement.query_map([], |r| r.get(0)).map_err(e)?.collect::<std::result::Result<_, _>>().map_err(e)?
        };
        for id in &ids {
            crate::priority::yield_if_needed();
            let db = self.0.db()?;
            let tx = db.unchecked_transaction().map_err(e)?;
            sync(&tx, id, None)?;
            tx.commit().map_err(e)?;
        }
        // Records of databases that are gone.
        {
            let db = self.0.db()?;
            db.execute(&format!("DELETE FROM plugin_records WHERE {RECORDS} AND json_extract(data,'$.database') NOT IN (SELECT id FROM db_databases)"), []).map_err(e)?;
        }
        let write = RecordWrite { collection: STATE.into(), id: Some("built".into()), item: None, data: json!({ "version": 1 }), expected_revision: None };
        self.0.put_plugin_records(&plugin(), &[write], false)?;
        Ok(ids.len())
    }

    /// Tasks across every database: open ones first by due date (undated last), then done.
    pub fn list(&self, filter: &TaskFilter) -> Result<Vec<Task>> {
        self.ensure()?;
        let db = self.0.read()?;
        let mut sql = format!("SELECT id,data FROM plugin_records WHERE {RECORDS}");
        let mut values: Vec<rusqlite::types::Value> = Vec::new();
        if !filter.include_done {
            sql += " AND json_extract(data,'$.done')=0";
        }
        if let Some(assignee) = &filter.assignee {
            values.push(assignee.clone().into());
            sql += &format!(" AND json_extract(data,'$.assignee')=?{}", values.len());
        }
        if let Some(due) = &filter.due_by {
            values.push(due.clone().into());
            sql += &format!(" AND json_extract(data,'$.due')<=?{}", values.len());
        }
        if let Some(database) = &filter.database_id {
            values.push(database.clone().into());
            sql += &format!(" AND json_extract(data,'$.database')=?{}", values.len());
        }
        sql += &format!(
            " ORDER BY json_extract(data,'$.done'), json_extract(data,'$.due') IS NULL, json_extract(data,'$.due'), lower(json_extract(data,'$.title')), id LIMIT {}",
            filter.limit.unwrap_or(500).clamp(1, 5000)
        );
        let mut statement = db.prepare(&sql).map_err(e)?;
        let rows = statement.query_map(rusqlite::params_from_iter(values), |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).map_err(e)?;
        let mut out = Vec::new();
        for item in rows {
            let (row_id, data) = item.map_err(e)?;
            let data: Json = serde_json::from_str(&data).map_err(e)?;
            let text = |key: &str| data.get(key).and_then(Json::as_str).map(str::to_string);
            out.push(Task {
                database_id: text("database").unwrap_or_default(),
                row_id,
                title: text("title").unwrap_or_default(),
                done: data.get("done").and_then(Json::as_bool).unwrap_or(false),
                due: text("due"),
                assignee: text("assignee"),
                assignees: serde_json::from_value(data.get("assignees").cloned().unwrap_or_default()).unwrap_or_default(),
                status: text("status"),
            });
        }
        Ok(out)
    }
}
