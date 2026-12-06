use super::*;
pub fn rank_between(left: Option<&str>, right: Option<&str>) -> Result<String> {
    const DIGITS: &[u8] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
    fn digits(s: &str) -> Result<Vec<usize>> {
        s.bytes()
            .map(|b| {
                DIGITS
                    .iter()
                    .position(|d| *d == b)
                    .ok_or_else(|| "Invalid rank".into())
            })
            .collect()
    }
    let a = digits(left.unwrap_or(""))?;
    let b = right.map(digits).transpose()?;
    if left.is_some_and(|s| s.is_empty() || s.ends_with('0'))
        || right.is_some_and(|s| s.is_empty() || s.ends_with('0'))
        || left.zip(right).is_some_and(|(a, b)| a >= b)
    {
        return Err("Invalid rank bounds".into());
    }
    let mut out = String::new();
    let mut i = 0;
    let mut upper = b.is_some();
    loop {
        let lo = a.get(i).copied().unwrap_or(0);
        let hi = if upper {
            b.as_ref().and_then(|v| v.get(i)).copied().unwrap_or(61)
        } else {
            61
        };
        if hi > lo + 1 {
            out.push(DIGITS[(lo + hi) / 2] as char);
            return Ok(out);
        }
        out.push(DIGITS[lo] as char);
        if lo < hi {
            upper = false;
        }
        i += 1;
    }
}
pub(super) fn row(r: &rusqlite::Row<'_>) -> rusqlite::Result<DatabaseRow> {
    let kind: Option<String> = r.get(3)?;
    let id: Option<String> = r.get(4)?;
    let cells: String = r.get(5)?;
    let cells = serde_json::from_str(&cells).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(5, rusqlite::types::Type::Text, Box::new(e))
    })?;
    Ok(DatabaseRow {
        id: r.get(0)?,
        database_id: r.get(1)?,
        rank: r.get(2)?,
        subject: kind.zip(id).map(|(kind, id)| ItemRef {
            kind,
            id,
            anchor: None,
        }),
        cells,
        body: r.get(6)?,
        revision: r.get(7)?,
        created_at: r.get(8)?,
        updated_at: r.get(9)?,
        parent_id: r.get(10)?,
    })
}
pub(super) const ROW: &str =
    "id,database_id,rank,subject_kind,subject_id,cells,body,revision,created_at,updated_at,parent_id";

/// A cell edit carries only the value being changed, so edits made from an older
/// view cannot overwrite unrelated cells written in the meantime.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CellEdit {
    pub row_id: String,
    pub column_id: String,
    pub value: Json,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CellEditResult {
    pub revision: i64,
    pub rows: Vec<DatabaseRow>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum DatabaseOp {
    SetCell {
        row_id: String,
        column_id: String,
        value: Json,
    },
    /// One person's entry in a `personCell` column; the others' entries stay.
    SetPersonCell {
        row_id: String,
        column_id: String,
        person: String,
        value: Json,
    },
    AddRow {
        #[serde(default)]
        row_id: Option<String>,
        rank: String,
        #[serde(default)]
        subject: Option<ItemRef>,
        #[serde(default)]
        cells: Map<String, Json>,
        #[serde(default)]
        body: String,
        #[serde(default)]
        parent_id: Option<String>,
    },
    DeleteRow {
        row_id: String,
    },
    /// Binds a row to an item (or unbinds it): a candidate record becomes its library source.
    SetSubject {
        row_id: String,
        #[serde(default)]
        subject: Option<ItemRef>,
    },
    MoveRow {
        row_id: String,
        rank: String,
    },
    SetParent {
        row_id: String,
        #[serde(default)]
        parent_id: Option<String>,
        #[serde(default)]
        after: Option<String>,
    },
    Indent { row_id: String },
    Outdent { row_id: String },
    SetBody {
        row_id: String,
        body: String,
    },
    SetDoneColumn {
        column_id: Option<String>,
    },
    /// Gives a column role (`done`, `due`, `assignee`, `status`) to a column, or clears it.
    SetRole {
        role: String,
        #[serde(default)]
        column_id: Option<String>,
    },
    /// Adopts a shared type (B3), mapping its fields to columns of their type, or stops
    /// adopting one (`None`).
    AdoptType {
        #[serde(default)]
        type_id: Option<String>,
        #[serde(default)]
        fields: std::collections::BTreeMap<String, String>,
    },
    /// Makes a template's rows for each new row of this database (B4), or stops (`None`).
    SetAddTemplate {
        #[serde(default)]
        template_id: Option<String>,
    },
    AddColumn {
        column: Column,
        #[serde(default)]
        index: Option<usize>,
    },
    UpdateColumn {
        column: Column,
    },
    DeleteColumn {
        column_id: String,
    },
    ReorderColumns {
        column_ids: Vec<String>,
    },
    AddView {
        view: Json,
    },
    UpdateView {
        view: Json,
    },
    DeleteView {
        view_id: String,
    },
    /// Attach links to any non-relation column of a row; an empty list removes them.
    SetCellLinks {
        row_id: String,
        column_id: String,
        refs: Vec<ItemRef>,
    },
    /// Add items to a relation cell after the links it has ("add all that match"): links it
    /// already holds keep their place, each item is there once, two-way partners mirror.
    AddCellRefs {
        row_id: String,
        column_id: String,
        refs: Vec<ItemRef>,
    },
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseApplyResult {
    pub revision: i64,
    pub rows: Vec<DatabaseRow>,
    pub deleted_row_ids: Vec<String>,
    pub entry: Option<JournalEntry>,
    #[serde(skip)]
    pub needs_link_repair: bool,
    /// Other databases a two-way relation wrote to, with their new revisions.
    #[serde(skip)]
    pub also_changed: Vec<(String, i64)>,
}
/// What a change did to rows, for `database.changed` (automations' row triggers): the rows it
/// touched, those it created and deleted, and the columns whose cells it wrote (`$body`,
/// `$subject` and `$position` for a row's body, item and place).
pub fn change_summary(ops: &[DatabaseOp], result: &DatabaseApplyResult) -> Json {
    let mut rows: Vec<String> = Vec::new();
    let mut created: Vec<String> = Vec::new();
    let mut columns: Vec<String> = Vec::new();
    let add = |list: &mut Vec<String>, id: &str| {
        if !list.iter().any(|x| x == id) {
            list.push(id.to_string());
        }
    };
    let mut named: Vec<String> = Vec::new();
    for op in ops {
        match op {
            DatabaseOp::SetCell { row_id, column_id, .. } | DatabaseOp::SetPersonCell { row_id, column_id, .. } => {
                add(&mut rows, row_id);
                add(&mut named, row_id);
                add(&mut columns, column_id);
            }
            DatabaseOp::AddRow { row_id, cells, body, .. } => {
                if let Some(id) = row_id {
                    add(&mut rows, id);
                    add(&mut created, id);
                    add(&mut named, id);
                }
                for column in cells.keys() {
                    add(&mut columns, column);
                }
                if !body.is_empty() {
                    add(&mut columns, "$body");
                }
            }
            DatabaseOp::DeleteRow { row_id } => {
                add(&mut rows, row_id);
                add(&mut named, row_id);
            }
            DatabaseOp::SetSubject { row_id, .. } => {
                add(&mut rows, row_id);
                add(&mut named, row_id);
                add(&mut columns, "$subject");
            }
            DatabaseOp::SetBody { row_id, .. } => {
                add(&mut rows, row_id);
                add(&mut named, row_id);
                add(&mut columns, "$body");
            }
            DatabaseOp::MoveRow { row_id, .. } | DatabaseOp::SetParent { row_id, .. } | DatabaseOp::Indent { row_id } | DatabaseOp::Outdent { row_id } => {
                add(&mut rows, row_id);
                add(&mut named, row_id);
                add(&mut columns, "$position");
            }
            _ => {}
        }
    }
    // Rows added without an id of their own: the returned rows no op named.
    for row in &result.rows {
        if !named.contains(&row.id) {
            add(&mut rows, &row.id);
            add(&mut created, &row.id);
        }
    }
    for id in &result.deleted_row_ids {
        add(&mut rows, id);
    }
    serde_json::json!({ "rowIds": rows, "createdRowIds": created, "deletedRowIds": result.deleted_row_ids, "columns": columns })
}

fn audited(column: &Column) -> bool {
    column.config.get("audit").and_then(Json::as_bool) == Some(true)
}

#[allow(clippy::too_many_arguments)]
fn record_history(db: &rusqlite::Connection, database_id: &str, row_id: &str, column_id: &str, person: Option<&str>, actor: Option<&str>, before: Option<&Json>, after: Option<&Json>, at: i64) -> Result<()> {
    if before == after { return Ok(()); }
    let text = |v: Option<&Json>| v.filter(|v| !v.is_null()).map(Json::to_string);
    db.execute("INSERT INTO db_cell_history(database_id,row_id,column_id,person,actor,before,after,at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",
        params![database_id, row_id, column_id, person, actor, text(before), text(after), at]).map_err(e)?;
    Ok(())
}

/// The history's column for rows coming and going: in a database with audited columns, a row
/// added or deleted is recorded under this column id (no column has it), with
/// `{"parent", "cells"}` after it was added or before it was deleted, so an audit trail (and a
/// review's consensus from sub-rows) sees rows as well as cells.
pub const ROW_HISTORY: &str = "$row";

/// One audited cell change (`db_cell_history`), or a row added or deleted (`ROW_HISTORY`).
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CellHistoryEntry {
    pub seq: i64,
    pub row_id: String,
    pub column_id: String,
    pub person: Option<String>,
    pub actor: Option<String>,
    pub before: Json,
    pub after: Json,
    pub at: i64,
}

impl Store {
    /// The audit trail of a database's audited columns, oldest first, optionally for one row
    /// and one column.
    pub fn database_cell_history(&self, database_id: &str, row_id: Option<&str>, column_id: Option<&str>) -> Result<Vec<CellHistoryEntry>> {
        let db = self.read()?;
        let mut statement = db.prepare("SELECT seq,row_id,column_id,person,actor,before,after,at FROM db_cell_history WHERE database_id=?1 AND (?2 IS NULL OR row_id=?2) AND (?3 IS NULL OR column_id=?3) ORDER BY seq").map_err(e)?;
        let parse = |text: Option<String>| text.and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Json::Null);
        let rows = statement.query_map(params![database_id, row_id, column_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get::<_, Option<String>>(5)?, r.get::<_, Option<String>>(6)?, r.get(7)?))).map_err(e)?
            .collect::<std::result::Result<Vec<_>, _>>().map_err(e)?;
        Ok(rows.into_iter().map(|(seq, row_id, column_id, person, actor, before, after, at)| CellHistoryEntry { seq, row_id, column_id, person, actor, before: parse(before), after: parse(after), at }).collect())
    }
}

fn read_row_in(db: &rusqlite::Connection, database_id: &str, id: &str) -> Result<DatabaseRow> {
    db.prepare_cached(&format!("SELECT {ROW} FROM db_rows WHERE database_id=?1 AND id=?2"))
    .map_err(e)?
    .query_row(params![database_id, id], row)
    .optional()
    .map_err(e)?
    .ok_or_else(|| "Unknown database row".into())
}

// Children precede parents, so the immediate parent foreign key remains valid.
fn subtree_ids(db: &rusqlite::Connection, database_id: &str, id: &str) -> Result<Vec<String>> {
    let mut statement = db.prepare("WITH RECURSIVE subtree(id, depth) AS (
        SELECT id, 0 FROM db_rows WHERE database_id=?1 AND id=?2
        UNION ALL SELECT child.id, subtree.depth+1 FROM subtree
          CROSS JOIN db_rows child INDEXED BY db_rows_siblings
          ON child.database_id=?1 AND child.parent_id=subtree.id
      ) SELECT id FROM subtree ORDER BY depth DESC, id").map_err(e)?;
    let ids = statement.query_map(params![database_id, id], |row| row.get(0)).map_err(e)?
        .collect::<std::result::Result<Vec<_>, _>>().map_err(e)?;
    Ok(ids)
}

// Immediate NO ACTION foreign keys are checked at the end of this statement, so
// the complete subtree may be removed together without changing constraint policy.
fn delete_row_set(db: &rusqlite::Connection, database_id: &str, ids: &[String]) -> Result<()> {
    let encoded = serde_json::to_string(ids).map_err(e)?;
    super::relations::delete_row_links_set(db, database_id, &encoded)?;
    db.execute("DELETE FROM db_rows WHERE database_id=?1 AND id IN (SELECT value FROM json_each(?2))", params![database_id, encoded]).map_err(e)?;
    Ok(())
}

fn sibling_rows(db: &rusqlite::Connection, database_id: &str, parent: Option<&str>) -> Result<Vec<(String, String)>> {
    let mut statement = db.prepare("SELECT id,rank FROM db_rows WHERE database_id=?1 AND parent_id IS ?2 ORDER BY rank,id").map_err(e)?;
    let rows = statement.query_map(params![database_id, parent], |r| Ok((r.get(0)?, r.get(1)?))).map_err(e)?
        .collect::<std::result::Result<Vec<_>, _>>().map_err(e)?;
    Ok(rows)
}

fn move_under(
    db: &rusqlite::Connection,
    database_id: &str,
    id: &str,
    parent: Option<&str>,
    after: Option<&str>,
    now: i64,
    changed: &mut std::collections::BTreeSet<String>,
) -> Result<()> {
    read_row_in(db, database_id, id)?;
    if let Some(parent) = parent {
        if subtree_ids(db, database_id, id)?.iter().any(|child| child == parent) {
            return Err("A row cannot be its own ancestor".into());
        }
        read_row_in(db, database_id, parent)?;
    }
    let mut siblings = sibling_rows(db, database_id, parent)?;
    siblings.retain(|(sibling, _)| sibling != id);
    let position = match after {
        Some(after) => siblings.iter().position(|(sibling, _)| sibling == after)
            .map(|index| index + 1).ok_or("The preceding row is not a sibling")?,
        None => 0,
    };
    let left = position.checked_sub(1).map(|index| siblings[index].1.as_str());
    let right = siblings.get(position).map(|row| row.1.as_str());
    if let Ok(rank) = rank_between(left, right) {
        db.execute("UPDATE db_rows SET parent_id=?3,rank=?4,revision=revision+1,updated_at=?5 WHERE database_id=?1 AND id=?2", params![database_id, id, parent, rank, now]).map_err(e)?;
        changed.insert(id.into());
        return Ok(());
    }
    // Existing ranks can coincide. Re-space those siblings when there is no rank
    // strictly between the requested neighbours, preserving their current order.
    siblings.insert(position, (id.into(), String::new()));
    const DIGITS: &[u8] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
    for (index, (sibling, _)) in siblings.iter().enumerate() {
        let mut value = index as u64 * 2 + 1;
        let mut bytes = [b'0'; 10];
        for byte in bytes.iter_mut().rev() {
            *byte = DIGITS[(value % 62) as usize];
            value /= 62;
        }
        if value != 0 { return Err("Too many sibling rows".into()); }
        let rank = String::from_utf8(bytes.to_vec()).map_err(e)?;
        db.execute("UPDATE db_rows SET parent_id=?3,rank=?4,revision=revision+1,updated_at=?5 WHERE database_id=?1 AND id=?2", params![database_id, sibling, parent, rank, now]).map_err(e)?;
        changed.insert(sibling.clone());
    }
    Ok(())
}
fn view_id(view: &Json) -> Result<&str> {
    view.as_object()
        .and_then(|_| view.get("id"))
        .and_then(Json::as_str)
        .filter(|id| !id.is_empty())
        .ok_or_else(|| "Invalid database view".into())
}

fn validate_rollup_targets(db: &rusqlite::Connection, id: &str, schema: &Schema) -> Result<()> {
    for column in schema.columns.iter().filter(|column| column.kind == "rollup") {
        let Some(field) = column.config.get("field").and_then(Json::as_str) else { continue };
        let Some(relation) = column.config.get("relation").and_then(Json::as_str) else { continue };
        let target_id = if matches!(relation, "$parent" | "$subitems") { Some(id) } else {
            schema.columns.iter().find(|item| item.id == relation && item.kind == "relation")
                .and_then(|item| item.config.get("targetDatabase")).and_then(Json::as_str)
        };
        let Some(target_id) = target_id else { continue };
        let target = if target_id == id { Some(schema.clone()) } else {
            let raw: Option<String> = db.query_row("SELECT schema FROM db_databases WHERE id=?1", [target_id], |row| row.get(0)).optional().map_err(e)?;
            raw.map(|value| serde_json::from_str::<Schema>(&value).map_err(e)).transpose()?
        };
        if target.as_ref().is_some_and(|target| super::RowFormulaPlan::rollup_dependent_fields(target).contains(field)) {
            return Err(format!("{} cannot use this field because it reads another rollup. Choose a stored field or a formula that does not use a rollup.", column.name));
        }
    }
    Ok(())
}

/// Unique key columns (`config.unique`) hold no value twice among the database's rows: text
/// compared trimmed and ignoring case, empty cells left out. Checked inside the write's
/// transaction, after its changes, so a refused batch leaves nothing behind.
pub(super) fn check_unique(db: &rusqlite::Connection, database_id: &str) -> Result<()> {
    let schema: String = db.query_row("SELECT schema FROM db_databases WHERE id=?", [database_id], |r| r.get(0)).map_err(e)?;
    let schema: Schema = serde_json::from_str(&schema).map_err(e)?;
    for column in schema.columns.iter().filter(|c| is_unique(c)) {
        let path = format!("$.\"{}\"", column.id.replace('"', "\\\""));
        let found: Option<String> = db
            .query_row(
                "SELECT v FROM (SELECT lower(trim(CAST(json_extract(cells, ?2) AS TEXT))) AS v FROM db_rows WHERE database_id=?1) WHERE v IS NOT NULL AND v<>'' GROUP BY v HAVING count(*)>1 LIMIT 1",
                params![database_id, path],
                |r| r.get(0),
            )
            .optional()
            .map_err(e)?;
        if let Some(value) = found {
            return Err(format!("{} is a unique key: more than one row has “{value}”", column.name));
        }
    }
    Ok(())
}

fn save_schema_in(db: &rusqlite::Connection, id: &str, schema: &Schema) -> Result<i64> {
    let mut settled = schema.clone();
    settled.settle_roles();
    let schema = &settled;
    schema.validate()?;
    validate_rollup_targets(db, id, schema)?;
    let old: String = db
        .query_row("SELECT schema FROM db_databases WHERE id=?", [id], |r| {
            r.get(0)
        })
        .map_err(e)?;
    let old: Schema = serde_json::from_str(&old).map_err(e)?;
    for col in &schema.columns {
        if !old.columns.iter().any(|c| c.id == col.id) {
            let exists: bool = db.query_row("SELECT EXISTS(SELECT 1 FROM db_column_ids WHERE database_id=?1 AND column_id=?2)",params![id,col.id],|r|r.get(0)).map_err(e)?;
            if exists {
                return Err("A deleted column id cannot be reused".into());
            }
            db.execute(
                "INSERT INTO db_column_ids(database_id,column_id) VALUES (?1,?2)",
                params![id, col.id],
            )
            .map_err(e)?;
        }
    }
    // Preserve a value under its former type when no conversion is available.
    let mut relation_rows = HashSet::new();
    for col in &schema.columns {
        if let Some(previous) = old
            .columns
            .iter()
            .find(|c| c.id == col.id && c.kind != col.kind)
        {
            let mut stmt = db
                .prepare("SELECT id,cells FROM db_rows WHERE database_id=?")
                .map_err(e)?;
            let rows: Vec<(String, String)> = stmt
                .query_map([id], |r| Ok((r.get(0)?, r.get(1)?)))
                .map_err(e)?
                .collect::<std::result::Result<_, _>>()
                .map_err(e)?;
            drop(stmt);
            for (row_id, cells) in rows {
                let mut cells: Map<String, Json> = serde_json::from_str(&cells).map_err(e)?;
                let mut saved = cells
                    .remove("$types")
                    .and_then(|v| v.as_object().cloned())
                    .unwrap_or_default();
                let mut types = saved
                    .remove(&col.id)
                    .and_then(|v| v.as_object().cloned())
                    .unwrap_or_default();
                let current = cells.remove(&col.id);
                let restored = types.remove(&col.kind);
                let converted = current.as_ref().and_then(|v| {
                    column_type(&col.kind)
                        .unwrap()
                        .convert(v, &previous.kind, &col.config)
                });
                if converted.is_none() {
                    if let Some(ref value) = current {
                        types.insert(previous.kind.clone(), value.clone());
                    }
                } else {
                    types.remove(&previous.kind);
                }
                let converted = restored.or(converted);
                if let Some(v) = converted {
                    cells.insert(col.id.clone(), v);
                }
                if !types.is_empty() {
                    saved.insert(col.id.clone(), Json::Object(types));
                }
                if !saved.is_empty() {
                    cells.insert("$types".into(), Json::Object(saved));
                }
                db.execute(
                    "UPDATE db_rows SET cells=?2,revision=revision+1,updated_at=?3 WHERE id=?1",
                    params![row_id, Json::Object(cells).to_string(), now_ms()],
                )
                .map_err(e)?;
                if previous.kind == "relation" || col.kind == "relation" {
                    relation_rows.insert(row_id);
                }
            }
        }
    }
    // Column identity is stored on each relation link, so a rename does no link writes.
    // Removing a relation uses the indexed owner part without walking database rows.
    for previous in old
        .columns
        .iter()
        .filter(|column| column.kind == "relation")
    {
        if !schema
            .columns
            .iter()
            .any(|column| column.id == previous.id && column.kind == "relation")
        {
            db.execute(
                "DELETE FROM links WHERE owner_kind='row' AND owner_part=?1 AND from_kind='record' AND from_id=?2",
                params![format!("{id}/{}", previous.id), id],
            )
            .map_err(e)?;
        }
    }
    // A type conversion writes each affected row; keep only those rows' links in sync.
    // Schema-only edits resolve labels and active columns at read time.
    for row_id in relation_rows {
        let row = read_row_in(db, id, &row_id)?;
        super::relations::sync_row(db, id, &row.id, schema, row.subject.as_ref(), &row.cells)?;
    }
    db.execute(
        "UPDATE db_databases SET schema=?2,revision=revision+1,updated_at=?3 WHERE id=?1",
        params![id, serde_json::to_string(schema).map_err(e)?, now_ms()],
    )
    .map_err(e)?;
    let revision = db
        .query_row("SELECT revision FROM db_databases WHERE id=?", [id], |r| {
            r.get(0)
        })
        .map_err(e)?;
    Ok(revision)
}

/// What one database's batch did: its revision, the rows it changed, those it deleted,
/// whether relations changed, and the other databases it wrote.
type Applied = (i64, Vec<DatabaseRow>, Vec<String>, bool, Vec<(String, i64)>);

/// A batch of operations on one database inside a journaled transaction. With `templates`,
/// each new row of a database with an add-template rule (B4) makes the template's rows in the
/// same transaction, journaled with it, so one undo takes back both.
fn apply_ops_in(db: &rusqlite::Connection, recorder: &mut crate::journal::Recorder, database_id: &str, base_revision: i64, ops: &[DatabaseOp], actor: Option<&str>, templates: bool) -> Result<Applied> {
            let (schema_json, revision): (String, i64) = db.query_row("SELECT schema,revision FROM db_databases WHERE id=?", [database_id], |r| Ok((r.get(0)?, r.get(1)?))).map_err(e)?;
            if base_revision < 1 || base_revision > revision { return Err("Invalid database base revision".into()); }
            let mut schema: Schema = serde_json::from_str(&schema_json).map_err(e)?;
            let old_relations: Vec<Column> = schema.columns.iter().filter(|column| column.kind == "relation").cloned().collect();
            let mut deleted = HashSet::new();
            for row_id in ops.iter().filter_map(|op| match op { DatabaseOp::DeleteRow { row_id } => Some(row_id), _ => None }) {
                deleted.extend(subtree_ids(db, database_id, row_id)?);
                deleted.insert(row_id.clone());
            }
            if !deleted.is_empty() {
                // A batch may move a subtree before deleting its new parent.
                // Capture those rows and links before any operation changes them.
                for row_id in ops.iter().filter_map(|op| match op {
                    DatabaseOp::SetParent { row_id, .. } | DatabaseOp::Indent { row_id } | DatabaseOp::Outdent { row_id } => Some(row_id),
                    _ => None,
                }) {
                    deleted.extend(subtree_ids(db, database_id, row_id)?);
                }
                let ids = serde_json::to_string(&deleted).map_err(e)?;
                let anchors = serde_json::to_string(&deleted.iter().map(|id| format!("row:{id}")).collect::<Vec<_>>()).map_err(e)?;
                recorder.watch(db, "db_rows", "database_id=?1 AND id IN (SELECT value FROM json_each(?2))", vec![database_id.to_string().into(), ids.clone().into()])?;
                recorder.watch(db, "links", "(owner_kind='row' AND owner_id IN (SELECT value FROM json_each(?1))) OR (to_kind='record' AND to_id=?2 AND to_anchor IN (SELECT value FROM json_each(?3)))", vec![ids.into(), database_id.to_string().into(), anchors.into()])?;
            }
            watch_cell_edits(db, recorder, database_id, &schema, ops, &deleted)?;
            // The task index (B2): the rows the batch names, or all of it when it adds rows
            // without ids or changes the columns.
            let whole_index = ops.iter().any(|op| matches!(op, DatabaseOp::AddRow { row_id: None, .. } | DatabaseOp::SetDoneColumn { .. } | DatabaseOp::SetRole { .. } | DatabaseOp::AddColumn { .. } | DatabaseOp::UpdateColumn { .. } | DatabaseOp::DeleteColumn { .. }));
            let mut named: Vec<String> = ops.iter().filter_map(op_row).collect();
            named.extend(deleted.iter().cloned());
            super::tasks::watch(db, recorder, database_id, if whole_index { None } else { Some(&named) })?;
            let mut changed = std::collections::BTreeSet::new();
            let mut removed = std::collections::BTreeSet::new();
            let mut added: Vec<String> = Vec::new();
            let mut touched = false;
            let rows_audited = schema.columns.iter().any(audited);
            let now = now_ms();
            let mut pending_two_way: Vec<(String, (String, String), Vec<ItemRef>, Vec<ItemRef>)> = Vec::new();
            let mut also_changed: Vec<(String, i64)> = Vec::new();
            for op in ops {
                if !matches!(op, DatabaseOp::Indent { .. } | DatabaseOp::Outdent { .. }) { touched = true; }
                match op {
                    DatabaseOp::SetCell { row_id, column_id, .. } | DatabaseOp::AddCellRefs { row_id, column_id, .. } => {
                        let col = schema.columns.iter().find(|col| col.id == *column_id).ok_or_else(|| format!("Unknown column: {column_id}"))?;
                        let kind = column_type(&col.kind).ok_or("Unknown column type")?;
                        let mut current = read_row_in(db, database_id, row_id)?;
                        let value = match op {
                            DatabaseOp::AddCellRefs { refs, .. } => {
                                if col.kind != "relation" { return Err(format!("{} is not a relation", col.name)); }
                                let mut list = refs_of(current.cells.get(column_id));
                                for r in refs { if !list.contains(r) { list.push(r.clone()); } }
                                serde_json::to_value(&list).map_err(e)?
                            }
                            DatabaseOp::SetCell { value, .. } => value.clone(),
                            _ => unreachable!(),
                        };
                        let value = &value;
                        if !kind.editable() || !kind.valid(value, &col.config) { return Err(format!("Invalid value for {}", col.name)); }
                        retain_cells(&mut current.cells, &schema);
                        let before = current.cells.get(column_id).cloned();
                        current.cells.insert(column_id.clone(), kind.normalize(value));
                        if audited(col) {
                            record_history(db, database_id, row_id, column_id, None, actor, before.as_ref(), current.cells.get(column_id), now)?;
                        }
                        if let Some(partner) = two_way_partner(col) {
                            let after = current.cells.get(column_id).cloned();
                            pending_two_way.push((row_id.clone(), partner, refs_of(before.as_ref()), refs_of(after.as_ref())));
                        }
                        super::relations::sync_row(db, database_id, row_id, &schema, current.subject.as_ref(), &current.cells)?;
                        db.execute("UPDATE db_rows SET cells=?3,revision=revision+1,updated_at=?4 WHERE database_id=?1 AND id=?2", params![database_id,row_id,Json::Object(current.cells).to_string(),now]).map_err(e)?;
                        changed.insert(row_id.clone());
                    }
                    DatabaseOp::SetPersonCell { row_id, column_id, person, value } => {
                        let col = schema.columns.iter().find(|col| col.id == *column_id).ok_or_else(|| format!("Unknown column: {column_id}"))?;
                        if col.kind != "personCell" || person.is_empty() || person.starts_with('$') { return Err(format!("{} does not take entries per person", col.name)); }
                        let mut current = read_row_in(db, database_id, row_id)?;
                        retain_cells(&mut current.cells, &schema);
                        let before = current.cells.get(column_id).cloned();
                        let after = super::person_cells::set_person_entry(before.as_ref(), person, value);
                        let kind = column_type(&col.kind).ok_or("Unknown column type")?;
                        if !kind.valid(&after, &col.config) { return Err(format!("Invalid value for {}", col.name)); }
                        if after.is_null() { current.cells.remove(column_id); } else { current.cells.insert(column_id.clone(), after); }
                        if audited(col) {
                            let entry = |v: Option<&Json>| v.and_then(|v| v.get(person.as_str())).cloned();
                            record_history(db, database_id, row_id, column_id, Some(person), actor.or(Some(person)), entry(before.as_ref()).as_ref(), entry(current.cells.get(column_id)).as_ref(), now)?;
                        }
                        db.execute("UPDATE db_rows SET cells=?3,revision=revision+1,updated_at=?4 WHERE database_id=?1 AND id=?2", params![database_id,row_id,Json::Object(current.cells).to_string(),now]).map_err(e)?;
                        changed.insert(row_id.clone());
                    }
                    DatabaseOp::AddRow { row_id, rank, subject, cells, body, parent_id } => {
                        rank_between(Some(rank), None)?;
                        if subject.as_ref().is_some_and(|s| s.kind.is_empty() || s.id.is_empty() || s.anchor.is_some()) { return Err("Invalid subject".into()); }
                        let mut clean = Map::new();
                        for (id, value) in cells {
                            let col = schema.columns.iter().find(|c| c.id == *id).ok_or_else(|| format!("Unknown column: {id}"))?;
                            let kind = column_type(&col.kind).ok_or("Unknown column type")?;
                            if !kind.editable() || !kind.valid(value, &col.config) { return Err(format!("Invalid value for {}", col.name)); }
                            clean.insert(id.clone(), kind.normalize(value));
                        }
                        let id = row_id.clone().unwrap_or_else(new_id);
                        for col in schema.columns.iter() {
                            if let (Some(partner), Some(value)) = (two_way_partner(col), clean.get(&col.id)) {
                                pending_two_way.push((id.clone(), partner, Vec::new(), refs_of(Some(value))));
                            }
                        }
                        db.prepare_cached("INSERT INTO db_rows(id,database_id,rank,subject_kind,subject_id,cells,body,created_at,updated_at,parent_id) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?8,?9)").map_err(e)?
                            .execute(params![id,database_id,rank,subject.as_ref().map(|s| &s.kind),subject.as_ref().map(|s| &s.id),Json::Object(clean.clone()).to_string(),body,now,parent_id]).map_err(e)?;
                        if rows_audited {
                            record_history(db, database_id, &id, ROW_HISTORY, None, actor, None, Some(&serde_json::json!({"parent": parent_id, "cells": clean})), now)?;
                        }
                        super::relations::sync_row(db, database_id, &id, &schema, subject.as_ref(), &clean)?;
                        db.prepare_cached("UPDATE links SET broken_at=NULL WHERE to_kind='record' AND to_id=?1 AND to_anchor=?2").map_err(e)?
                            .execute(params![database_id,format!("row:{id}")]).map_err(e)?;
                        removed.remove(&id);
                        added.push(id.clone());
                        changed.insert(id);
                    }
                    DatabaseOp::SetSubject { row_id, subject } => {
                        if subject.as_ref().is_some_and(|s| s.kind.is_empty() || s.id.is_empty() || s.anchor.is_some()) { return Err("Invalid subject".into()); }
                        let current = read_row_in(db, database_id, row_id)?;
                        let taken: Option<String> = match subject {
                            Some(s) => db.query_row("SELECT id FROM db_rows WHERE database_id=?1 AND subject_kind=?2 AND subject_id=?3 AND id<>?4", params![database_id, s.kind, s.id, row_id], |r| r.get(0)).optional().map_err(e)?,
                            None => None,
                        };
                        if taken.is_some() { return Err("Another row is already bound to that item".into()); }
                        db.execute("UPDATE db_rows SET subject_kind=?3,subject_id=?4,revision=revision+1,updated_at=?5 WHERE database_id=?1 AND id=?2", params![database_id,row_id,subject.as_ref().map(|s| &s.kind),subject.as_ref().map(|s| &s.id),now]).map_err(e)?;
                        super::relations::sync_row(db, database_id, row_id, &schema, subject.as_ref(), &current.cells)?;
                        changed.insert(row_id.clone());
                    }
                    DatabaseOp::DeleteRow { row_id } => {
                        if removed.contains(row_id) { continue; }
                        read_row_in(db, database_id, row_id)?;
                        let ids = subtree_ids(db, database_id, row_id)?;
                        for id in &ids {
                            let row = read_row_in(db, database_id, id)?;
                            if rows_audited {
                                record_history(db, database_id, id, ROW_HISTORY, None, actor, Some(&serde_json::json!({"parent": row.parent_id, "cells": row.cells})), None, now)?;
                            }
                            for col in schema.columns.iter() {
                                if let Some(partner) = two_way_partner(col) {
                                    let refs = refs_of(row.cells.get(&col.id));
                                    if !refs.is_empty() { pending_two_way.push((id.clone(), partner, refs, Vec::new())); }
                                }
                            }
                        }
                        delete_row_set(db, database_id, &ids)?;
                        for id in ids { changed.remove(&id); removed.insert(id); }
                    }
                    DatabaseOp::MoveRow { row_id, rank } => {
                        rank_between(Some(rank), None)?;
                        let n = db.execute("UPDATE db_rows SET rank=?3,revision=revision+1,updated_at=?4 WHERE database_id=?1 AND id=?2", params![database_id,row_id,rank,now]).map_err(e)?;
                        if n == 0 { return Err("Unknown database row".into()); }
                        changed.insert(row_id.clone());
                    }
                    DatabaseOp::SetParent { row_id, parent_id, after } => {
                        move_under(db, database_id, row_id, parent_id.as_deref(), after.as_deref(), now, &mut changed)?;
                    }
                    DatabaseOp::Indent { row_id } => {
                        let row = read_row_in(db, database_id, row_id)?;
                        let siblings = sibling_rows(db, database_id, row.parent_id.as_deref())?;
                        if let Some(index) = siblings.iter().position(|(id, _)| id == row_id) {
                            if let Some((previous, _)) = index.checked_sub(1).and_then(|i| siblings.get(i)) {
                                let children = sibling_rows(db, database_id, Some(previous))?;
                                move_under(db, database_id, row_id, Some(previous), children.last().map(|(id, _)| id.as_str()), now, &mut changed)?;
                                touched = true;
                            }
                        }
                    }
                    DatabaseOp::Outdent { row_id } => {
                        let row = read_row_in(db, database_id, row_id)?;
                        if let Some(parent_id) = row.parent_id {
                            let parent = read_row_in(db, database_id, &parent_id)?;
                            move_under(db, database_id, row_id, parent.parent_id.as_deref(), Some(&parent_id), now, &mut changed)?;
                            touched = true;
                        }
                    }
                    DatabaseOp::SetBody { row_id, body } => {
                        let n = db.execute("UPDATE db_rows SET body=?3,revision=revision+1,updated_at=?4 WHERE database_id=?1 AND id=?2", params![database_id,row_id,body,now]).map_err(e)?;
                        if n == 0 { return Err("Unknown database row".into()); }
                        changed.insert(row_id.clone());
                    }
                    DatabaseOp::AddColumn { column, index } => {
                        if schema.columns.iter().any(|col| col.id == column.id) { return Err("Duplicate database column".into()); }
                        let mut column = column.clone();
                        link_two_way(db, database_id, &mut schema, &mut column, None, now, &mut also_changed)?;
                        let column = &column;
                        schema.columns.insert(index.unwrap_or(schema.columns.len()).min(schema.columns.len()), column.clone());
                        if column.kind == "checkbox" && schema.done_column.is_none() { schema.done_column = Some(column.id.clone()); }
                        save_schema_in(db, database_id, &schema)?;
                    }
                    DatabaseOp::UpdateColumn { column } => {
                        let index = schema.columns.iter().position(|col| col.id == column.id).ok_or("Unknown database column")?;
                        let was_checkbox = schema.columns[index].kind == "checkbox";
                        let previous = schema.columns[index].clone();
                        let mut column = column.clone();
                        link_two_way(db, database_id, &mut schema, &mut column, Some(&previous), now, &mut also_changed)?;
                        let column = &column;
                        let index = schema.columns.iter().position(|col| col.id == column.id).ok_or("Unknown database column")?;
                        if column.kind != "checkbox" && schema.done_column.as_deref() == Some(&column.id) { schema.done_column = None; }
                        if column.kind == "checkbox" && !was_checkbox && schema.done_column.is_none() { schema.done_column = Some(column.id.clone()); }
                        schema.columns[index] = column.clone();
                        save_schema_in(db, database_id, &schema)?;
                    }
                    DatabaseOp::DeleteColumn { column_id } => {
                        let index = schema.columns.iter().position(|col| col.id == *column_id).ok_or("Unknown database column")?;
                        let previous = schema.columns[index].clone();
                        unlink_two_way(db, database_id, &mut schema, &previous, now, &mut also_changed)?;
                        let index = schema.columns.iter().position(|col| col.id == *column_id).ok_or("Unknown database column")?;
                        if schema.done_column.as_deref() == Some(column_id) { schema.done_column = None; }
                        schema.columns.remove(index); save_schema_in(db, database_id, &schema)?;
                    }
                    DatabaseOp::SetDoneColumn { column_id } => {
                        schema.done_column = column_id.clone();
                        save_schema_in(db, database_id, &schema)?;
                    }
                    DatabaseOp::SetRole { role, column_id } => {
                        schema.set_role(role, column_id.as_deref())?;
                        save_schema_in(db, database_id, &schema)?;
                    }
                    DatabaseOp::SetAddTemplate { template_id } => {
                        if let Some(id) = template_id {
                            super::templates::read_template(db, id)?.ok_or("No such template")?;
                        }
                        schema.add_template = template_id.clone();
                        save_schema_in(db, database_id, &schema)?;
                    }
                    DatabaseOp::AdoptType { type_id, fields } => {
                        schema.adopts = match type_id {
                            Some(type_id) => {
                                let adoption = Adoption { type_id: type_id.clone(), fields: fields.clone() };
                                super::types::check_adoption(db, &schema, &adoption)?;
                                Some(adoption)
                            }
                            None => None,
                        };
                        save_schema_in(db, database_id, &schema)?;
                    }
                    DatabaseOp::ReorderColumns { column_ids } => {
                        if column_ids.len() != schema.columns.len() || column_ids.iter().collect::<HashSet<_>>().len() != column_ids.len() { return Err("Invalid column order".into()); }
                        let mut reordered = Vec::with_capacity(column_ids.len());
                        for id in column_ids { reordered.push(schema.columns.iter().find(|col| col.id == *id).ok_or("Invalid column order")?.clone()); }
                        schema.columns = reordered; save_schema_in(db, database_id, &schema)?;
                    }
                    DatabaseOp::AddView { view } => {
                        let id = view_id(view)?;
                        if schema.views.iter().any(|old| old.get("id").and_then(Json::as_str) == Some(id)) { return Err("Duplicate database view".into()); }
                        schema.views.push(view.clone()); save_schema_in(db, database_id, &schema)?;
                    }
                    DatabaseOp::UpdateView { view } => {
                        let id = view_id(view)?;
                        let index = schema.views.iter().position(|old| old.get("id").and_then(Json::as_str) == Some(id)).ok_or("Unknown database view")?;
                        schema.views[index] = view.clone(); save_schema_in(db, database_id, &schema)?;
                    }
                    DatabaseOp::DeleteView { view_id } => {
                        let index = schema.views.iter().position(|old| old.get("id").and_then(Json::as_str) == Some(view_id)).ok_or("Unknown database view")?;
                        schema.views.remove(index); save_schema_in(db, database_id, &schema)?;
                    }
                    DatabaseOp::SetCellLinks { row_id, column_id, refs } => {
                        let col = schema.columns.iter().find(|col| col.id == *column_id).ok_or_else(|| format!("Unknown column: {column_id}"))?;
                        if col.kind == "relation" { return Err("A relation column holds its links as its value".into()); }
                        if refs.iter().any(|r| r.kind.trim().is_empty() || r.id.trim().is_empty()) { return Err("Invalid link".into()); }
                        let mut unique: Vec<ItemRef> = Vec::new();
                        for r in refs { if !unique.contains(r) { unique.push(r.clone()); } }
                        let mut current = read_row_in(db, database_id, row_id)?;
                        let mut attached = current.cells.get(CELL_LINKS).and_then(Json::as_object).cloned().unwrap_or_default();
                        attached.insert(column_id.clone(), serde_json::to_value(&unique).map_err(e)?);
                        current.cells.insert(CELL_LINKS.into(), Json::Object(attached));
                        retain_cells(&mut current.cells, &schema);
                        super::relations::sync_row(db, database_id, row_id, &schema, current.subject.as_ref(), &current.cells)?;
                        db.execute("UPDATE db_rows SET cells=?3,revision=revision+1,updated_at=?4 WHERE database_id=?1 AND id=?2", params![database_id,row_id,Json::Object(current.cells).to_string(),now]).map_err(e)?;
                        changed.insert(row_id.clone());
                    }
                }
            }
            // One pass per partner column, so each partner row is written once.
            let mut pairs: Vec<(String, String)> = Vec::new();
            for (_, pair, _, _) in &pending_two_way { if !pairs.contains(pair) { pairs.push(pair.clone()); } }
            for (target, partner) in pairs {
                let changes: Vec<(&str, &[ItemRef], &[ItemRef])> = pending_two_way.iter()
                    .filter(|(row_id, pair, _, after)| pair.0 == target && pair.1 == partner && !(removed.contains(row_id) && !after.is_empty()))
                    .map(|(row_id, _, before, after)| (row_id.as_str(), before.as_slice(), after.as_slice()))
                    .collect();
                let mirrored = sync_two_way_many(db, database_id, &target, &partner, &changes, now)?;
                if target == database_id { changed.extend(mirrored.into_iter().filter(|id| !removed.contains(id))); }
                else if !mirrored.is_empty() && !also_changed.iter().any(|(id, _)| *id == target) { also_changed.push((target.clone(), 0)); }
            }
            for (id, revision) in &mut also_changed {
                if id == database_id { continue; }
                db.execute("UPDATE db_databases SET revision=revision+1,updated_at=?2 WHERE id=?1", params![&*id, now]).map_err(e)?;
                *revision = db.query_row("SELECT revision FROM db_databases WHERE id=?", [&*id], |r| r.get(0)).map_err(e)?;
            }
            also_changed.retain(|(id, _)| id != database_id);
            // B4: each new row makes its database's template, in this transaction. The made rows
            // and the new row's links are journaled, so one undo takes back what was made.
            if templates && let Some(template) = schema.add_template.clone() {
                for row_id in &added {
                    let parent = read_row_in(db, database_id, row_id)?.cells;
                    let Some((target, revision, made)) = super::templates::ops_for(db, &template, database_id, &schema, row_id, &parent)? else { continue };
                    let ids = serde_json::to_string(&made.iter().filter_map(op_row).collect::<Vec<_>>()).map_err(e)?;
                    recorder.watch(db, "db_rows", "database_id=?1 AND id IN (SELECT value FROM json_each(?2))", vec![target.clone().into(), ids.clone().into()])?;
                    recorder.watch(db, "links", "owner_kind='row' AND owner_id IN (SELECT value FROM json_each(?1))", vec![ids.into()])?;
                    recorder.watch(db, "db_rows", "database_id=?1 AND id=?2", vec![database_id.to_string().into(), row_id.clone().into()])?;
                    recorder.watch(db, "links", "owner_kind='row' AND owner_id=?1", vec![row_id.clone().into()])?;
                    let (target_revision, made_rows, _, _, others) = apply_ops_in(db, recorder, &target, revision, &made, actor, false)?;
                    if target == database_id {
                        changed.extend(made_rows.into_iter().map(|r| r.id));
                    } else {
                        also_changed.retain(|(id, _)| *id != target);
                        also_changed.push((target.clone(), target_revision));
                    }
                    for (other, other_revision) in others {
                        if other != database_id && !also_changed.iter().any(|(id, _)| *id == other) {
                            also_changed.push((other, other_revision));
                        }
                    }
                }
            }
            if touched { check_unique(db, database_id)?; }
            if touched {
                named.extend(changed.iter().cloned());
                named.extend(removed.iter().cloned());
                super::tasks::sync(db, database_id, if whole_index { None } else { Some(&named) })?;
            }
            if touched { db.execute("UPDATE db_databases SET revision=revision+1,updated_at=?2 WHERE id=?1", params![database_id,now]).map_err(e)?; }
            let revision = db.query_row("SELECT revision FROM db_databases WHERE id=?", [database_id], |r|r.get(0)).map_err(e)?;
            let rows = changed.into_iter().map(|id| read_row_in(db, database_id, &id)).collect::<Result<Vec<_>>>()?;
            let new_relations: Vec<Column> = schema.columns.iter().filter(|column| column.kind == "relation").cloned().collect();
            Ok((revision, rows, removed.into_iter().collect(), old_relations != new_relations, also_changed))
}
/// The row an operation names, if any.
fn op_row(op: &DatabaseOp) -> Option<String> {
    match op {
        DatabaseOp::SetCell { row_id, .. } | DatabaseOp::SetPersonCell { row_id, .. } | DatabaseOp::DeleteRow { row_id } | DatabaseOp::SetSubject { row_id, .. }
        | DatabaseOp::MoveRow { row_id, .. } | DatabaseOp::SetParent { row_id, .. } | DatabaseOp::Indent { row_id } | DatabaseOp::Outdent { row_id }
        | DatabaseOp::SetBody { row_id, .. } | DatabaseOp::SetCellLinks { row_id, .. } | DatabaseOp::AddCellRefs { row_id, .. } => Some(row_id.clone()),
        DatabaseOp::AddRow { row_id, .. } => row_id.clone(),
        _ => None,
    }
}
/// A two-way relation column's partner: (target database, partner column).
/// Cell edits are undoable: the journal watches the edited rows and their links, and the
/// rows a two-way relation edit mirrors into (in this database or its partner), so one undo
/// puts both sides back. Rows the batch deletes are watched already.
fn watch_cell_edits(db: &rusqlite::Connection, recorder: &mut crate::journal::Recorder, database_id: &str, schema: &Schema, ops: &[DatabaseOp], deleted: &HashSet<String>) -> Result<()> {
    let mut rows: std::collections::BTreeMap<String, std::collections::BTreeSet<String>> = Default::default();
    for op in ops {
        let (row_id, column_id, value) = match op {
            DatabaseOp::SetCell { row_id, column_id, value } => (row_id, column_id, Some(refs_of(Some(value)))),
            DatabaseOp::AddCellRefs { row_id, column_id, refs } => (row_id, column_id, Some(refs.clone())),
            DatabaseOp::SetCellLinks { row_id, column_id, .. } | DatabaseOp::SetPersonCell { row_id, column_id, .. } => (row_id, column_id, None),
            _ => continue,
        };
        if deleted.contains(row_id) { continue; }
        rows.entry(database_id.to_string()).or_default().insert(row_id.clone());
        let Some((target, _)) = schema.columns.iter().find(|c| c.id == *column_id).and_then(two_way_partner) else { continue };
        let current: Option<String> = db.query_row("SELECT cells FROM db_rows WHERE database_id=?1 AND id=?2", params![database_id, row_id], |r| r.get(0)).optional().map_err(e)?;
        let current: Map<String, Json> = current.and_then(|c| serde_json::from_str(&c).ok()).unwrap_or_default();
        let mut ends = refs_of(current.get(column_id));
        ends.extend(value.unwrap_or_default());
        for end in ends {
            if end.kind != "record" || end.id != target { continue; }
            if let Some(id) = end.anchor.as_deref().and_then(|a| a.strip_prefix("row:")) {
                if !(target == database_id && deleted.contains(id)) { rows.entry(target.clone()).or_default().insert(id.to_string()); }
            }
        }
    }
    for (database, ids) in rows {
        let ids = serde_json::to_string(&ids).map_err(e)?;
        recorder.watch(db, "db_rows", "database_id=?1 AND id IN (SELECT value FROM json_each(?2))", vec![database.into(), ids.clone().into()])?;
        recorder.watch(db, "links", "owner_kind='row' AND owner_id IN (SELECT value FROM json_each(?1))", vec![ids.into()])?;
    }
    Ok(())
}
fn two_way_partner(col: &Column) -> Option<(String, String)> {
    if col.kind != "relation" { return None; }
    let target = col.config.get("targetDatabase")?.as_str()?;
    let partner = col.config.get("twoWay")?.as_str()?;
    Some((target.to_string(), partner.to_string()))
}
/// Row search follows a row's text cells only when they change: a row whose relations alone
/// changed (a two-way partner gaining back-references in a paste) leaves its search entries
/// and the full-text index alone. Replaces migration 017's trigger, which reindexed every write.
pub(crate) fn ensure_row_search_trigger(db: &rusqlite::Connection) -> Result<()> {
    let current: Option<String> = db.query_row("SELECT sql FROM sqlite_master WHERE type='trigger' AND name='db_row_search_update'", [], |r| r.get(0)).optional().map_err(e)?;
    if current.as_deref().is_some_and(|sql| sql.contains("json_group_array")) { return Ok(()); }
    db.execute_batch("DROP TRIGGER IF EXISTS db_row_search_update;
        CREATE TRIGGER db_row_search_update AFTER UPDATE OF cells ON db_rows
        WHEN (SELECT json_group_array(json_array(key, value)) FROM json_each(old.cells) WHERE type='text')
          IS NOT (SELECT json_group_array(json_array(key, value)) FROM json_each(new.cells) WHERE type='text')
        BEGIN
          DELETE FROM db_row_search_cells WHERE row_id=old.id;
          INSERT INTO db_row_search_cells(row_id, column_id, text)
            SELECT new.id, key, value FROM json_each(new.cells) WHERE type='text';
        END;").map_err(e)
}
/// Whether a stored ref is `r` (as `ItemRef` equality reads it), without parsing it.
fn json_ref_is(value: &Json, r: &ItemRef) -> bool {
    value.get("kind").and_then(Json::as_str) == Some(r.kind.as_str())
        && value.get("id").and_then(Json::as_str) == Some(r.id.as_str())
        && value.get("anchor").and_then(Json::as_str) == r.anchor.as_deref()
}
fn refs_of(value: Option<&Json>) -> Vec<ItemRef> {
    value.and_then(Json::as_array).map(|refs| refs.iter().filter_map(|v| serde_json::from_value(v.clone()).ok()).collect()).unwrap_or_default()
}
fn schema_in(db: &rusqlite::Connection, id: &str) -> Result<Schema> {
    let text: String = db.query_row("SELECT schema FROM db_databases WHERE id=?", [id], |r| r.get(0)).optional().map_err(e)?.ok_or("Unknown target database")?;
    serde_json::from_str(&text).map_err(e)
}
fn write_schema_raw(db: &rusqlite::Connection, id: &str, schema: &Schema, now: i64) -> Result<()> {
    db.execute("UPDATE db_databases SET schema=?2,updated_at=?3 WHERE id=?1", params![id, serde_json::to_string(schema).map_err(e)?, now]).map_err(e)?;
    Ok(())
}
/// Mirror a relation edit into the partner column: rows newly linked gain a link back,
/// rows unlinked lose theirs. Returns the target rows it wrote.
#[allow(clippy::too_many_arguments)]
fn sync_two_way(db: &rusqlite::Connection, database_id: &str, row_id: &str, target: &str, partner: &str, before: &[ItemRef], after: &[ItemRef], now: i64) -> Result<Vec<String>> {
    sync_two_way_many(db, database_id, target, partner, &[(row_id, before, after)], now)
}
/// Mirror many rows' relation changes into one partner column. Each partner row is read and
/// written once, whatever number of rows point at it (a big paste or import would otherwise
/// rewrite a popular row, and all its links, once per row that names it).
fn sync_two_way_many(db: &rusqlite::Connection, database_id: &str, target: &str, partner: &str, changes: &[(&str, &[ItemRef], &[ItemRef])], now: i64) -> Result<Vec<String>> {
    let target_row = |r: &ItemRef| (r.kind == "record" && r.id == target).then(|| r.anchor.as_deref().and_then(|a| a.strip_prefix("row:")).map(str::to_owned)).flatten();
    // Per partner row, in order: which row's back-reference to add or drop.
    let mut order: Vec<String> = Vec::new();
    let mut edits: std::collections::HashMap<String, Vec<(ItemRef, bool)>> = std::collections::HashMap::new();
    for (row_id, before, after) in changes {
        let added = after.iter().filter(|r| !before.contains(r)).filter_map(target_row);
        let dropped = before.iter().filter(|r| !after.contains(r)).filter_map(target_row);
        let back = ItemRef::new("record", database_id, Some(&format!("row:{row_id}")));
        for (id, add) in added.map(|id| (id, true)).chain(dropped.map(|id| (id, false))) {
            if id == *row_id && target == database_id && partner.is_empty() { continue; }
            edits.entry(id.clone()).or_insert_with(|| { order.push(id.clone()); Vec::new() }).push((back.clone(), add));
        }
    }
    if order.is_empty() { return Ok(Vec::new()); }
    let schema = schema_in(db, target)?;
    if !schema.columns.iter().any(|c| c.id == partner && c.kind == "relation") { return Ok(Vec::new()); }
    let mut written = Vec::new();
    for id in order {
        let Some(mut row) = db.prepare_cached(&format!("SELECT {ROW} FROM db_rows WHERE database_id=?1 AND id=?2")).map_err(e)?
            .query_row(params![target, id], row).optional().map_err(e)? else { continue };
        let edits = &edits[&id];
        let mut added: Vec<ItemRef> = Vec::new();
        let dropped = edits.iter().any(|(_, add)| !add);
        if dropped {
            let mut refs = refs_of(row.cells.get(partner));
            let mut dirty = false;
            for (back, add) in edits {
                let has = refs.contains(back);
                if *add == has { continue; }
                if *add { refs.push(back.clone()); } else { refs.retain(|r| r != back); }
                dirty = true;
            }
            if !dirty { continue; }
            row.cells.insert(partner.to_string(), serde_json::to_value(&refs).map_err(e)?);
        } else {
            // Only additions (a bulk paste): compare in place and append, without turning a
            // long list of back-references into refs and back.
            let mut list = match row.cells.remove(partner) { Some(Json::Array(list)) => list, _ => Vec::new() };
            for (back, _) in edits {
                if list.iter().any(|v| json_ref_is(v, back)) { continue; }
                list.push(serde_json::to_value(back).map_err(e)?);
                added.push(back.clone());
            }
            row.cells.insert(partner.to_string(), Json::Array(list));
            if added.is_empty() { continue; }
        }
        // Only added at the end: just the new links (a row many point at isn't rewritten).
        if dropped || !super::relations::append_row_links(db, target, &id, &schema, row.subject.as_ref(), &row.cells, partner, &added)? {
            super::relations::sync_row(db, target, &id, &schema, row.subject.as_ref(), &row.cells)?;
        }
        db.prepare_cached("UPDATE db_rows SET cells=?3,revision=revision+1,updated_at=?4 WHERE database_id=?1 AND id=?2").map_err(e)?
            .execute(params![target, id, Json::Object(row.cells).to_string(), now]).map_err(e)?;
        written.push(id);
    }
    Ok(written)
}
/// `config.twoWay: true` on a relation limited to a database asks for a partner column there
/// (named by `config.reverseName`); the store creates it and points both at each other.
/// Turning it off makes both one-way again. Existing values are mirrored into a new partner.
fn link_two_way(db: &rusqlite::Connection, database_id: &str, schema: &mut Schema, column: &mut Column, previous: Option<&Column>, now: i64, also: &mut Vec<(String, i64)>) -> Result<()> {
    let wants = column.config.get("twoWay").and_then(Json::as_bool);
    let had = previous.and_then(two_way_partner);
    if wants == Some(false) || column.kind != "relation" {
        if let Some(previous) = previous { unlink_two_way(db, database_id, schema, previous, now, also)?; }
        if let Some(config) = column.config.as_object_mut() { config.remove("twoWay"); config.remove("reverseName"); }
        return Ok(());
    }
    if wants != Some(true) {
        // Keep an existing partner unless the target changed.
        if let (Some((target, partner)), Some(config)) = (had, column.config.as_object_mut()) {
            if config.get("targetDatabase").and_then(Json::as_str) == Some(target.as_str()) { config.insert("twoWay".into(), Json::String(partner)); }
            else if let Some(previous) = previous { unlink_two_way(db, database_id, schema, previous, now, also)?; }
        }
        return Ok(());
    }
    if let Some((_, partner)) = had { column.config["twoWay"] = Json::String(partner); return Ok(()); }
    let target = column.config.get("targetDatabase").and_then(Json::as_str).ok_or("A two-way relation needs a target database")?.to_string();
    let name = column.config.get("reverseName").and_then(Json::as_str).filter(|n| !n.trim().is_empty()).unwrap_or("Linked from").to_string();
    let partner_id = format!("rel-{}", new_id());
    let partner = Column { id: partner_id.clone(), name, kind: "relation".into(), config: serde_json::json!({"targetDatabase": database_id, "kinds": ["record"], "twoWay": column.id}) };
    let config = column.config.as_object_mut().ok_or("Invalid relation config")?;
    config.remove("reverseName");
    config.insert("twoWay".into(), Json::String(partner_id.clone()));
    if target == database_id {
        schema.columns.push(partner);
    } else {
        let mut other = schema_in(db, &target)?;
        other.columns.push(partner);
        other.validate()?;
        db.execute("INSERT OR IGNORE INTO db_column_ids(database_id,column_id) VALUES (?1,?2)", params![target, partner_id]).map_err(e)?;
        write_schema_raw(db, &target, &other, now)?;
        if !also.iter().any(|(id, _)| *id == target) { also.push((target.clone(), 0)); }
    }
    // Mirror the values the column already holds.
    if previous.is_some() {
        let mut stmt = db.prepare("SELECT id,cells FROM db_rows WHERE database_id=?").map_err(e)?;
        let rows: Vec<(String, String)> = stmt.query_map([database_id], |r| Ok((r.get(0)?, r.get(1)?))).map_err(e)?.collect::<std::result::Result<_, _>>().map_err(e)?;
        drop(stmt);
        if target == database_id {
            // The partner joins this schema at save; store it now so the mirror can find it.
            let mut staged = schema.clone();
            if let Some(index) = staged.columns.iter().position(|c| c.id == column.id) { staged.columns[index] = column.clone(); }
            write_schema_raw(db, database_id, &staged, now)?;
            db.execute("INSERT OR IGNORE INTO db_column_ids(database_id,column_id) VALUES (?1,?2)", params![database_id, partner_id]).map_err(e)?;
        }
        for (row_id, cells) in rows {
            let cells: Map<String, Json> = serde_json::from_str(&cells).map_err(e)?;
            let refs = refs_of(cells.get(&column.id));
            sync_two_way(db, database_id, &row_id, &target, &partner_id, &[], &refs, now)?;
        }
    }
    Ok(())
}
fn unlink_two_way(db: &rusqlite::Connection, database_id: &str, schema: &mut Schema, column: &Column, now: i64, also: &mut Vec<(String, i64)>) -> Result<()> {
    let Some((target, partner)) = two_way_partner(column) else { return Ok(()) };
    let clear = |schema: &mut Schema| {
        if let Some(col) = schema.columns.iter_mut().find(|c| c.id == partner) {
            if let Some(config) = col.config.as_object_mut() { config.remove("twoWay"); }
        }
    };
    if target == database_id { clear(schema); return Ok(()); }
    let Ok(mut other) = schema_in(db, &target) else { return Ok(()) };
    clear(&mut other);
    write_schema_raw(db, &target, &other, now)?;
    if !also.iter().any(|(id, _)| *id == target) { also.push((target, 0)); }
    Ok(())
}

impl Store {
    /// All schema identities, including those whose workspace record is missing.
    /// Points a table at its container, or at none (B1). Not an undo step: the container
    /// record is the change the person made; this keeps the table's side in step. Answers the
    /// new revision, or `None` when nothing changed.
    pub fn set_database_container(&self, id: &str, container: Option<&str>) -> Result<Option<i64>> {
        let db = self.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let Some(text) = tx.query_row("SELECT schema FROM db_databases WHERE id=?", [id], |r| r.get::<_, String>(0)).optional().map_err(e)? else { return Ok(None) };
        let mut schema: Schema = serde_json::from_str(&text).map_err(e)?;
        if schema.container.as_deref() == container {
            return Ok(None);
        }
        schema.container = container.map(str::to_string);
        tx.execute("UPDATE db_databases SET schema=?2,revision=revision+1,updated_at=?3 WHERE id=?1", params![id, serde_json::to_string(&schema).map_err(e)?, now_ms()]).map_err(e)?;
        let revision = tx.query_row("SELECT revision FROM db_databases WHERE id=?", [id], |r| r.get(0)).map_err(e)?;
        tx.commit().map_err(e)?;
        Ok(Some(revision))
    }

    pub fn database_ids(&self) -> Result<Vec<String>> {
        let db = self.read()?;
        let mut stmt = db
            .prepare("SELECT id FROM db_databases ORDER BY id")
            .map_err(e)?;
        let ids = stmt
            .query_map([], |r| r.get(0))
            .map_err(e)?
            .collect::<std::result::Result<Vec<_>, _>>()
            .map_err(e)?;
        Ok(ids)
    }
    /// Merge cell edits against the rows as they exist under the writer lock.
    /// The base may be older, but cannot refer to a revision that never existed.
    pub fn apply_database_cells(
        &self,
        database_id: &str,
        base_revision: i64,
        edits: &[CellEdit],
    ) -> Result<CellEditResult> {
        let db = self.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let (schema, revision): (String, i64) = tx
            .query_row(
                "SELECT schema,revision FROM db_databases WHERE id=?",
                [database_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .map_err(e)?;
        if base_revision < 1 || base_revision > revision {
            return Err("Invalid database base revision".into());
        }
        let schema: Schema = serde_json::from_str(&schema).map_err(e)?;
        let mut rows = Vec::<DatabaseRow>::new();
        let mut positions = std::collections::HashMap::<String, usize>::new();
        for edit in edits {
            let col = schema
                .columns
                .iter()
                .find(|c| c.id == edit.column_id)
                .ok_or_else(|| format!("Unknown column: {}", edit.column_id))?;
            let kind = column_type(&col.kind).ok_or("Unknown column type")?;
            if !kind.editable() || !kind.valid(&edit.value, &col.config) {
                return Err(format!("Invalid value for {}", col.name));
            }
            let pos = if let Some(pos) = positions.get(&edit.row_id) {
                *pos
            } else {
                let current = tx
                    .query_row(
                        &format!("SELECT {ROW} FROM db_rows WHERE database_id=?1 AND id=?2"),
                        params![database_id, edit.row_id],
                        row,
                    )
                    .optional()
                    .map_err(e)?
                    .ok_or("Unknown database row")?;
                let pos = rows.len();
                rows.push(current);
                positions.insert(edit.row_id.clone(), pos);
                pos
            };
            retain_cells(&mut rows[pos].cells, &schema);
            rows[pos]
                .cells
                .insert(edit.column_id.clone(), kind.normalize(&edit.value));
        }
        let now = now_ms();
        for current in &mut rows {
            super::relations::sync_row(
                &tx,
                database_id,
                &current.id,
                &schema,
                current.subject.as_ref(),
                &current.cells,
            )?;
            tx.execute(
                "UPDATE db_rows SET cells=?3,revision=revision+1,updated_at=?4 WHERE database_id=?1 AND id=?2",
                params![database_id, current.id, Json::Object(current.cells.clone()).to_string(), now],
            ).map_err(e)?;
            current.revision += 1;
            current.updated_at = now;
        }
        if !rows.is_empty() {
            check_unique(&tx, database_id)?;
            super::tasks::sync(&tx, database_id, Some(&rows.iter().map(|r| r.id.clone()).collect::<Vec<_>>()))?;
        }
        let revision = if rows.is_empty() {
            revision
        } else {
            tx.execute(
                "UPDATE db_databases SET revision=revision+1,updated_at=?2 WHERE id=?1",
                params![database_id, now],
            )
            .map_err(e)?;
            revision + 1
        };
        tx.commit().map_err(e)?;
        Ok(CellEditResult { revision, rows })
    }
    /// Apply a batch under one journaled writer transaction. Row deletion is undoable.
    pub fn apply_database_ops(
        &self,
        database_id: &str,
        base_revision: i64,
        ops: &[DatabaseOp],
    ) -> Result<DatabaseApplyResult> {
        self.apply_database_ops_by(database_id, base_revision, ops, None)
    }

    /// `apply_database_ops`, naming who made the change for audited columns' history.
    pub fn apply_database_ops_by(
        &self,
        database_id: &str,
        base_revision: i64,
        ops: &[DatabaseOp],
        actor: Option<&str>,
    ) -> Result<DatabaseApplyResult> {
        // A big batch (a paste, an import) keeps its pages in memory instead of spilling them
        // mid-transaction, and leaves the WAL's checkpoint to a background pass after it.
        let bulk = ops.len() >= crate::BULK_OPS;
        let applied = self.journaled("database-row", "Edit database", &[], |db, recorder| {
            if bulk { crate::bulk_write_begin(db)?; }
            apply_ops_in(db, recorder, database_id, base_revision, ops, actor, true)
        });
        if bulk { self.bulk_write_end(); }
        let ((revision, rows, deleted_row_ids, needs_link_repair, also_changed), entry) = applied?;
        Ok(DatabaseApplyResult {
            revision,
            rows,
            deleted_row_ids,
            entry,
            needs_link_repair,
            also_changed,
        })
    }
    /// Resync legacy row links in small idle-priority transactions.
    pub fn repair_database_links(&self, database_id: &str) -> Result<()> {
        let mut after = String::new();
        loop {
            crate::priority::yield_if_needed();
            let db = self.db()?;
            let tx = db.unchecked_transaction().map_err(e)?;
            let schema: Option<String> = tx
                .query_row(
                    "SELECT schema FROM db_databases WHERE id=?1",
                    [database_id],
                    |r| r.get(0),
                )
                .optional()
                .map_err(e)?;
            let Some(schema) = schema else {
                tx.commit().map_err(e)?;
                break;
            };
            let schema: Schema = serde_json::from_str(&schema).map_err(e)?;
            let mut statement = tx.prepare("SELECT DISTINCT l.owner_id FROM links l INDEXED BY links_owner_part JOIN db_rows r ON r.id=l.owner_id WHERE l.owner_kind='row' AND l.owner_part IS NULL AND r.database_id=?1 AND l.owner_id>?2 AND NOT (r.subject_id IS NOT NULL AND l.seq=0) ORDER BY l.owner_id LIMIT 16").map_err(e)?;
            let rows = statement
                .query_map(params![database_id, after], |r| r.get::<_, String>(0))
                .map_err(e)?
                .collect::<std::result::Result<Vec<_>, _>>()
                .map_err(e)?;
            drop(statement);
            if rows.is_empty() {
                tx.commit().map_err(e)?;
                break;
            }
            for id in &rows {
                let (kind, subject_id, cells): (Option<String>, Option<String>, String) = tx.query_row(
                    "SELECT subject_kind,subject_id,cells FROM db_rows WHERE database_id=?1 AND id=?2",
                    params![database_id, id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                ).map_err(e)?;
                let subject = kind.zip(subject_id).map(|(kind, id)| ItemRef {
                    kind,
                    id,
                    anchor: None,
                });
                let cells: Map<String, Json> = serde_json::from_str(&cells).map_err(e)?;
                super::relations::sync_row(
                    &tx,
                    database_id,
                    id,
                    &schema,
                    subject.as_ref(),
                    &cells,
                )?;
            }
            after = rows.last().unwrap().clone();
            tx.commit().map_err(e)?;
        }
        Ok(())
    }
    pub fn database(&self, id: &str) -> Result<Option<Database>> {
        let db = self.read()?;
        let found: Option<(String, i64, i64)> = db
            .query_row(
                "SELECT schema,revision,updated_at FROM db_databases WHERE id=?",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()
            .map_err(e)?;
        found
            .map(|(schema, revision, updated_at)| {
                Ok(Database {
                    id: id.into(),
                    schema: serde_json::from_str(&schema).map_err(e)?,
                    revision,
                    updated_at,
                })
            })
            .transpose()
    }
    pub fn create_database(&self, id: &str, schema: &Schema) -> Result<Database> {
        let mut adopted = schema.clone();
        adopted.adopt_roles();
        let schema = &adopted;
        schema.validate()?;
        if id.is_empty() {
            return Err("Invalid database id".into());
        }
        let db = self.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        validate_rollup_targets(&tx, id, schema)?;
        let now = now_ms();
        tx.execute(
            "INSERT INTO db_databases(id,schema,updated_at) VALUES (?1,?2,?3)",
            params![id, serde_json::to_string(schema).map_err(e)?, now],
        )
        .map_err(e)?;
        for col in &schema.columns {
            tx.execute(
                "INSERT INTO db_column_ids(database_id,column_id) VALUES (?1,?2)",
                params![id, col.id],
            )
            .map_err(e)?;
        }
        tx.commit().map_err(e)?;
        Ok(Database {
            id: id.into(),
            schema: schema.clone(),
            revision: 1,
            updated_at: now,
        })
    }
    pub fn save_database_schema(&self, id: &str, schema: &Schema) -> Result<i64> {
        let db = self.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let revision = save_schema_in(&tx, id, schema)?;
        tx.commit().map_err(e)?;
        Ok(revision)
    }
    pub fn database_row(&self, database_id: &str, id: &str) -> Result<Option<DatabaseRow>> {
        let db = self.read()?;
        db.query_row(
            &format!("SELECT {ROW} FROM db_rows WHERE database_id=?1 AND id=?2"),
            params![database_id, id],
            row,
        )
        .optional()
        .map_err(e)
    }
    pub fn save_database_row(
        &self,
        database_id: &str,
        id: Option<&str>,
        rank: &str,
        subject: Option<&ItemRef>,
        cells: &Map<String, Json>,
        body: &str,
    ) -> Result<DatabaseRow> {
        rank_between(Some(rank), None)?;
        if subject.is_some_and(|s| s.kind.is_empty() || s.id.is_empty() || s.anchor.is_some()) {
            return Err("Invalid subject".into());
        }
        let db = self.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let schema: String = tx
            .query_row(
                "SELECT schema FROM db_databases WHERE id=?",
                [database_id],
                |r| r.get(0),
            )
            .map_err(e)?;
        let schema: Schema = serde_json::from_str(&schema).map_err(e)?;
        let mut clean = Map::new();
        for col in &schema.columns {
            if let Some(v) = cells.get(&col.id) {
                if !column_type(&col.kind).unwrap().editable()
                    || !column_type(&col.kind).unwrap().valid(v, &col.config)
                {
                    return Err(format!("Invalid value for {}", col.name));
                }
                clean.insert(col.id.clone(), column_type(&col.kind).unwrap().normalize(v));
            }
        }
        let id = id.map(str::to_owned).unwrap_or_else(new_id);
        let now = now_ms();
        let existing: Option<String> = tx
            .query_row(
                "SELECT cells FROM db_rows WHERE id=?1 AND database_id=?2",
                params![id, database_id],
                |r| r.get(0),
            )
            .optional()
            .map_err(e)?;
        if let Some(existing) = existing {
            let previous: Map<String, Json> = serde_json::from_str(&existing).map_err(e)?;
            if let Some(mut saved) = previous.get("$types").and_then(Json::as_object).cloned() {
                saved.retain(|k, _| schema.columns.iter().any(|c| c.id == *k));
                if !saved.is_empty() {
                    clean.insert("$types".into(), Json::Object(saved));
                }
            }
            if let Some(links) = previous.get(CELL_LINKS) {
                clean.insert(CELL_LINKS.into(), links.clone());
                retain_cells(&mut clean, &schema);
            }
        }
        tx.execute("INSERT INTO db_rows(id,database_id,rank,subject_kind,subject_id,cells,body,created_at,updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?8) ON CONFLICT(id) DO UPDATE SET rank=excluded.rank,subject_kind=excluded.subject_kind,subject_id=excluded.subject_id,cells=excluded.cells,body=excluded.body,revision=db_rows.revision+1,updated_at=excluded.updated_at WHERE db_rows.database_id=excluded.database_id",params![id,database_id,rank,subject.map(|s| &s.kind),subject.map(|s| &s.id),Json::Object(clean.clone()).to_string(),body,now]).map_err(e)?;
        super::relations::sync_row(&tx, database_id, &id, &schema, subject, &clean)?;
        super::tasks::sync(&tx, database_id, Some(std::slice::from_ref(&id)))?;
        tx.execute(
            "UPDATE links SET broken_at=NULL WHERE to_kind='record' AND to_id=?1 AND to_anchor=?2",
            params![database_id, format!("row:{id}")],
        )
        .map_err(e)?;
        tx.execute(
            "UPDATE db_databases SET revision=revision+1,updated_at=?2 WHERE id=?1",
            params![database_id, now],
        )
        .map_err(e)?;
        let result = tx
            .query_row(
                &format!("SELECT {ROW} FROM db_rows WHERE database_id=?1 AND id=?2"),
                params![database_id, id],
                row,
            )
            .map_err(e)?;
        tx.commit().map_err(e)?;
        Ok(result)
    }
    pub fn delete_database_row(&self, database_id: &str, id: &str) -> Result<Option<JournalEntry>> {
        let (_, entry) =
            self.journaled("database-row", "Delete database row", &[], |db, rec| {
                let ids = subtree_ids(db, database_id, id)?;
                if ids.is_empty() { return Ok(()); }
                let encoded = serde_json::to_string(&ids).map_err(e)?;
                let anchors = serde_json::to_string(&ids.iter().map(|id| format!("row:{id}")).collect::<Vec<_>>()).map_err(e)?;
                rec.watch(
                    db,
                    "db_rows",
                    "database_id=?1 AND id IN (SELECT value FROM json_each(?2))",
                    vec![database_id.to_string().into(), encoded.clone().into()],
                )?;
                rec.watch(db, "links", "(owner_kind='row' AND owner_id IN (SELECT value FROM json_each(?1))) OR (to_kind='record' AND to_id=?2 AND to_anchor IN (SELECT value FROM json_each(?3)))", vec![encoded.into(), database_id.to_string().into(), anchors.into()])?;
                super::tasks::watch(db, rec, database_id, Some(&ids))?;
                delete_row_set(db, database_id, &ids)?;
                super::tasks::sync(db, database_id, Some(&ids))?;
                db.execute("UPDATE db_databases SET revision=revision+1,updated_at=?2 WHERE id=?1", params![database_id, now_ms()]).map_err(e)?;
                Ok(())
            })?;
        Ok(entry)
    }
    pub fn delete_database(&self, id: &str) -> Result<bool> {
        let db = self.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let exists: bool = tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM db_databases WHERE id=?)",
                [id],
                |r| r.get(0),
            )
            .map_err(e)?;
        if !exists {
            tx.commit().map_err(e)?;
            return Ok(false);
        }
        tx.execute("DELETE FROM links WHERE owner_kind='row' AND owner_id IN (SELECT id FROM db_rows WHERE database_id=?)", [id]).map_err(e)?;
        crate::links::break_links_to(&tx, "record", id)?;
        super::tasks::forget_database(&tx, id)?;
        let deleted = tx
            .execute("DELETE FROM db_databases WHERE id=?", [id])
            .map_err(e)?
            > 0;
        tx.commit().map_err(e)?;
        Ok(deleted)
    }
}
