//! The review's databases are ordinary Key databases. Writes go through `Databases`: in a
//! workspace host the `library.databases` seam (the database becomes a library item, open
//! views refresh, `database.changed` fires); in tests and headless tools the store itself.
use key_plugin::Service;
use key_store::Store;
use key_store::databases::{DatabaseApplyResult, DatabaseOp, DatabaseRow, Schema, SnapshotRow, ViewSpec};
use serde_json::{Value as Json, json};

pub trait Databases: Send + Sync {
    /// A new database with this schema; answers its id.
    fn create(&self, title: &str, schema: &Schema) -> Result<String, String>;
    /// Applies ops at the database's current revision, naming who made the change.
    fn apply(&self, id: &str, ops: &[DatabaseOp], actor: Option<&str>) -> Result<DatabaseApplyResult, String>;
    fn store(&self) -> &Store;

    fn schema(&self, id: &str) -> Result<Schema, String> {
        Ok(self.store().database(id)?.ok_or_else(|| format!("No database {id}"))?.schema)
    }
    fn row(&self, database: &str, row: &str) -> Result<DatabaseRow, String> {
        self.store().database_row(database, row)?.ok_or_else(|| format!("No row {row}"))
    }
    /// Every row (formula columns computed; formulas reading the row's library item see none).
    fn rows(&self, id: &str) -> Result<Vec<SnapshotRow>, String> {
        self.window(id, &ViewSpec::default(), 0, usize::MAX).map(|(rows, _)| rows)
    }
    /// Every row as the database page shows it: formulas reading the row's library item and
    /// rollups across relations computed by the host's resolver. Without a host (tests, the
    /// CLI) the store's own: rollups first (formulas may read them), formulas without library
    /// items.
    fn computed_rows(&self, id: &str) -> Result<Vec<SnapshotRow>, String> {
        let store = self.store();
        let mut snapshot = store.database_snapshot_unresolved(id)?;
        let mut window = snapshot.window_with_formulas(&ViewSpec::default(), 0, usize::MAX, 1, |schema, rows| {
            store.hydrate_database_rollups(schema, rows)?;
            Ok(vec![key_store::databases::SubjectFormulaFields::new(); rows.len()])
        })?;
        store.hydrate_database_rollups(&self.schema(id)?, &mut window.rows)?;
        Ok(window.rows)
    }
    /// A window of a view and its total.
    fn window(&self, id: &str, spec: &ViewSpec, offset: usize, limit: usize) -> Result<(Vec<SnapshotRow>, usize), String> {
        let mut snapshot = self.store().database_snapshot_unresolved(id)?;
        let window = snapshot.window_with_formulas(spec, offset, limit, 1, |_, rows| Ok(vec![key_store::databases::SubjectFormulaFields::new(); rows.len()]))?;
        Ok((window.rows, window.total))
    }
}

/// Straight to the store: databases without a library item (tests, the CLI's offline tools).
pub struct StoreDatabases(pub Store);

impl Databases for StoreDatabases {
    fn create(&self, _title: &str, schema: &Schema) -> Result<String, String> {
        let id = key_store::new_id();
        self.0.create_database(&id, schema)?;
        Ok(id)
    }
    fn apply(&self, id: &str, ops: &[DatabaseOp], actor: Option<&str>) -> Result<DatabaseApplyResult, String> {
        let revision = self.0.database(id)?.ok_or_else(|| format!("No database {id}"))?.revision;
        Ok(self.0.apply_database_ops_by(id, revision, ops, actor)?)
    }
    fn store(&self) -> &Store {
        &self.0
    }
}

/// Through the host's `library.databases` seam.
pub struct SeamDatabases {
    pub store: Store,
    pub seam: Service,
}

impl Databases for SeamDatabases {
    fn create(&self, title: &str, schema: &Schema) -> Result<String, String> {
        let answer = (self.seam)("create", &json!({ "title": title, "schema": schema })).map_err(|e| e.message)?;
        answer["id"].as_str().map(str::to_string).ok_or_else(|| "library.databases answered no id".into())
    }
    fn apply(&self, id: &str, ops: &[DatabaseOp], actor: Option<&str>) -> Result<DatabaseApplyResult, String> {
        let answer = (self.seam)("apply", &json!({ "id": id, "ops": ops, "actor": actor })).map_err(|e| e.message)?;
        serde_json::from_value(answer).map_err(|e| e.to_string())
    }
    fn store(&self) -> &Store {
        &self.store
    }
    fn computed_rows(&self, id: &str) -> Result<Vec<SnapshotRow>, String> {
        let answer = (self.seam)("window", &json!({ "databaseId": id, "view": ViewSpec::default(), "offset": 0, "limit": u32::MAX }));
        match answer {
            Ok(window) => serde_json::from_value(window["rows"].clone()).map_err(|e| e.to_string()),
            // A host without the method (an older package): as the store computes them.
            Err(e) if e.message.contains("has no method") => StoreDatabases(self.store.clone()).computed_rows(id),
            Err(e) => Err(e.message),
        }
    }
}

/// A rank after `last` (rows are appended in order).
pub fn next_rank(last: &mut Option<String>) -> Result<String, String> {
    let next = key_store::databases::rank_between(last.as_deref(), None)?;
    *last = Some(next.clone());
    Ok(next)
}

/// The last rank in a database, to append after it.
pub fn last_rank(rows: &[SnapshotRow]) -> Option<String> {
    rows.iter().map(|r| r.rank.clone()).max()
}

/// A column, as databases store it.
pub fn column(id: &str, name: &str, kind: &str, config: Json) -> key_store::databases::Column {
    key_store::databases::Column { id: id.into(), name: name.into(), kind: kind.into(), config }
}

/// Select options from `(id, label)` pairs.
pub fn options(pairs: &[(&str, &str)]) -> Json {
    Json::Array(pairs.iter().map(|(id, label)| json!({ "id": id, "label": label })).collect())
}

pub fn text(cells: &serde_json::Map<String, Json>, id: &str) -> String {
    cells.get(id).and_then(Json::as_str).unwrap_or("").to_string()
}

pub fn set(row: &str, column: &str, value: Json) -> DatabaseOp {
    DatabaseOp::SetCell { row_id: row.into(), column_id: column.into(), value }
}
