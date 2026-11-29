// User databases: schemas and rows in the library store. The workspace record is the
// database's identity; this module does not open the workspace database.
use crate::{ItemRef, JournalEntry, Result, Store, e, new_id, now_ms};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json};
use std::cmp::Ordering;
use std::collections::HashSet;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Column {
    pub id: String,
    pub name: String,
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default)]
    pub config: Json,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Schema {
    pub columns: Vec<Column>,
    pub title_column: String,
    #[serde(default)]
    pub views: Vec<Json>,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Database {
    pub id: String,
    pub schema: Schema,
    pub revision: i64,
    pub updated_at: i64,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseRow {
    pub id: String,
    pub database_id: String,
    pub rank: String,
    pub subject: Option<ItemRef>,
    pub cells: Map<String, Json>,
    pub body: String,
    pub revision: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

/// Behavior shared by the stored column types. Null is the empty value for every type.
pub trait ColumnType: Sync {
    fn valid(&self, value: &Json, config: &Json) -> bool;
    fn compare(&self, a: &Json, b: &Json, config: &Json) -> Ordering;
    fn operators(&self) -> &'static [&'static str] {
        &["is", "isNot", "empty", "notEmpty"]
    }
    fn matches(&self, value: &Json, op: &str, expected: &Json, config: &Json) -> bool {
        match op {
            "is" => self.compare(value, expected, config) == Ordering::Equal,
            "isNot" => self.compare(value, expected, config) != Ordering::Equal,
            "empty" => empty(value),
            "notEmpty" => !empty(value),
            "contains" if value.is_array() && expected.is_string() => value
                .as_array()
                .is_some_and(|values| values.contains(expected)),
            "contains" => self
                .text(value, config)
                .to_lowercase()
                .contains(&self.text(expected, config).to_lowercase()),
            "greater" => {
                !empty(value) && self.compare(value, expected, config) == Ordering::Greater
            }
            "less" => !empty(value) && self.compare(value, expected, config) == Ordering::Less,
            _ => false,
        }
    }
    fn group(&self, value: &Json, _config: &Json) -> Json {
        value.clone()
    }
    fn text(&self, value: &Json, _config: &Json) -> String {
        match value {
            Json::String(s) => s.clone(),
            Json::Null => String::new(),
            v => v.to_string(),
        }
    }
    fn convert(&self, value: &Json, _from: &str, config: &Json) -> Option<Json> {
        if self.valid(value, config) {
            Some(value.clone())
        } else {
            None
        }
    }
}
fn empty(v: &Json) -> bool {
    v.is_null() || v.as_str() == Some("") || v.as_array().is_some_and(Vec::is_empty)
}
fn cmp(a: &Json, b: &Json) -> Ordering {
    match (a, b) {
        (Json::Null, Json::Null) => Ordering::Equal,
        (Json::Null, _) => Ordering::Less,
        (_, Json::Null) => Ordering::Greater,
        (Json::Number(a), Json::Number(b)) => a
            .as_f64()
            .partial_cmp(&b.as_f64())
            .unwrap_or(Ordering::Equal),
        (Json::Bool(a), Json::Bool(b)) => a.cmp(b),
        (Json::String(a), Json::String(b)) => a.to_lowercase().cmp(&b.to_lowercase()),
        _ => a.to_string().cmp(&b.to_string()),
    }
}
const BASIC: &[&str] = &["is", "isNot", "empty", "notEmpty"];
const TEXT_OPS: &[&str] = &["is", "isNot", "empty", "notEmpty", "contains"];
const ORDERED: &[&str] = &["is", "isNot", "empty", "notEmpty", "greater", "less"];
macro_rules! kind {
    ($name:ident, $valid:expr, $ops:expr) => {
        struct $name;
        impl ColumnType for $name {
            fn valid(&self, value: &Json, config: &Json) -> bool {
                value.is_null() || ($valid)(value, config)
            }
            fn compare(&self, a: &Json, b: &Json, _: &Json) -> Ordering {
                if stringify!($name) == "Date" {
                    cmp(a.get("start").unwrap_or(a), b.get("start").unwrap_or(b))
                } else {
                    cmp(a, b)
                }
            }
            fn operators(&self) -> &'static [&'static str] {
                $ops
            }
            fn text(&self, value: &Json, config: &Json) -> String {
                if matches!(stringify!($name), "Select" | "MultiSelect") {
                    let label = |id: &str| {
                        config
                            .get("options")
                            .and_then(Json::as_array)
                            .and_then(|opts| {
                                opts.iter()
                                    .find(|o| o.get("id").and_then(Json::as_str) == Some(id))
                            })
                            .and_then(|o| o.get("name").or_else(|| o.get("label")))
                            .and_then(Json::as_str)
                            .unwrap_or(id)
                            .to_string()
                    };
                    if let Some(id) = value.as_str() {
                        label(id)
                    } else if let Some(ids) = value.as_array() {
                        ids.iter()
                            .filter_map(Json::as_str)
                            .map(label)
                            .collect::<Vec<_>>()
                            .join(" ")
                    } else {
                        String::new()
                    }
                } else if let Some(s) = value.as_str() {
                    s.into()
                } else if value.is_null() {
                    String::new()
                } else {
                    value.to_string()
                }
            }
            fn convert(&self, value: &Json, _: &str, config: &Json) -> Option<Json> {
                if self.valid(value, config) {
                    return Some(value.clone());
                }
                let converted = match stringify!($name) {
                    "Text" | "Title" | "Url" if value.is_number() || value.is_boolean() => {
                        Json::String(value.to_string())
                    }
                    "Number" => value
                        .as_str()
                        .and_then(|s| s.trim().parse::<f64>().ok())
                        .and_then(serde_json::Number::from_f64)
                        .map(Json::Number)?,
                    _ => return None,
                };
                self.valid(&converted, config).then_some(converted)
            }
        }
    };
}
kind!(Title, |v: &Json, _: &Json| v.is_string(), TEXT_OPS);
kind!(Text, |v: &Json, _: &Json| v.is_string(), TEXT_OPS);
kind!(Url, |v: &Json, _: &Json| v.is_string(), TEXT_OPS);
kind!(Number, |v: &Json, _: &Json| v.is_number(), ORDERED);
kind!(Checkbox, |v: &Json, _: &Json| v.is_boolean(), BASIC);
kind!(
    Date,
    |v: &Json, _: &Json| v.is_string()
        || v.as_object()
            .is_some_and(|o| o.get("start").is_some_and(Json::is_string)
                && o.get("end").is_none_or(|v| v.is_null() || v.is_string())),
    ORDERED
);
kind!(Select, |v: &Json, c: &Json| option(v, c), BASIC);
kind!(
    MultiSelect,
    |v: &Json, c: &Json| v.as_array().is_some_and(|a| a.iter().all(|v| option(v, c))),
    TEXT_OPS
);
kind!(
    CreatedAt,
    |v: &Json, _: &Json| v.is_i64() || v.is_u64(),
    ORDERED
);
kind!(
    UpdatedAt,
    |v: &Json, _: &Json| v.is_i64() || v.is_u64(),
    ORDERED
);
fn option(v: &Json, config: &Json) -> bool {
    v.as_str().is_some_and(|id| {
        config
            .get("options")
            .and_then(Json::as_array)
            .is_some_and(|options| {
                options
                    .iter()
                    .any(|o| o.get("id").and_then(Json::as_str) == Some(id))
            })
    })
}
pub fn column_type(kind: &str) -> Option<&'static dyn ColumnType> {
    match kind {
        "title" => Some(&Title),
        "text" => Some(&Text),
        "url" => Some(&Url),
        "number" => Some(&Number),
        "checkbox" => Some(&Checkbox),
        "date" => Some(&Date),
        "select" => Some(&Select),
        "multiSelect" => Some(&MultiSelect),
        "createdAt" => Some(&CreatedAt),
        "updatedAt" => Some(&UpdatedAt),
        _ => None,
    }
}
impl Schema {
    pub fn validate(&self) -> Result<()> {
        let mut ids = HashSet::new();
        for c in &self.columns {
            if c.id.is_empty()
                || c.id.starts_with('$')
                || c.name.trim().is_empty()
                || !ids.insert(&c.id)
                || column_type(&c.kind).is_none()
            {
                return Err("Invalid database column".into());
            }
        }
        if !self
            .columns
            .iter()
            .any(|c| c.id == self.title_column && c.kind == "title")
        {
            return Err("A database needs a title column".into());
        }
        Ok(())
    }
}
/// Lexicographic fractional index between two generated ranks. Never ends in the lowest digit.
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
fn row(r: &rusqlite::Row<'_>) -> rusqlite::Result<DatabaseRow> {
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
    })
}
const ROW: &str =
    "id,database_id,rank,subject_kind,subject_id,cells,body,revision,created_at,updated_at";
impl Store {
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
        schema.validate()?;
        if id.is_empty() {
            return Err("Invalid database id".into());
        }
        let db = self.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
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
        schema.validate()?;
        let db = self.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let old: String = tx
            .query_row("SELECT schema FROM db_databases WHERE id=?", [id], |r| {
                r.get(0)
            })
            .map_err(e)?;
        let old: Schema = serde_json::from_str(&old).map_err(e)?;
        for col in &schema.columns {
            if !old.columns.iter().any(|c| c.id == col.id) {
                let exists: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM db_column_ids WHERE database_id=?1 AND column_id=?2)",params![id,col.id],|r|r.get(0)).map_err(e)?;
                if exists {
                    return Err("A deleted column id cannot be reused".into());
                }
                tx.execute(
                    "INSERT INTO db_column_ids(database_id,column_id) VALUES (?1,?2)",
                    params![id, col.id],
                )
                .map_err(e)?;
            }
        }
        // Preserve a value under its former type when no conversion is available.
        for col in &schema.columns {
            if let Some(previous) = old
                .columns
                .iter()
                .find(|c| c.id == col.id && c.kind != col.kind)
            {
                let mut stmt = tx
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
                    tx.execute(
                        "UPDATE db_rows SET cells=?2,revision=revision+1,updated_at=?3 WHERE id=?1",
                        params![row_id, Json::Object(cells).to_string(), now_ms()],
                    )
                    .map_err(e)?;
                }
            }
        }
        tx.execute(
            "UPDATE db_databases SET schema=?2,revision=revision+1,updated_at=?3 WHERE id=?1",
            params![id, serde_json::to_string(schema).map_err(e)?, now_ms()],
        )
        .map_err(e)?;
        let revision = tx
            .query_row("SELECT revision FROM db_databases WHERE id=?", [id], |r| {
                r.get(0)
            })
            .map_err(e)?;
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
                if matches!(col.kind.as_str(), "createdAt" | "updatedAt")
                    || !column_type(&col.kind).unwrap().valid(v, &col.config)
                {
                    return Err(format!("Invalid value for {}", col.name));
                }
                clean.insert(col.id.clone(), v.clone());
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
        }
        tx.execute("INSERT INTO db_rows(id,database_id,rank,subject_kind,subject_id,cells,body,created_at,updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?8) ON CONFLICT(id) DO UPDATE SET rank=excluded.rank,subject_kind=excluded.subject_kind,subject_id=excluded.subject_id,cells=excluded.cells,body=excluded.body,revision=db_rows.revision+1,updated_at=excluded.updated_at WHERE db_rows.database_id=excluded.database_id",params![id,database_id,rank,subject.map(|s| &s.kind),subject.map(|s| &s.id),Json::Object(clean).to_string(),body,now]).map_err(e)?;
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
                rec.watch(
                    db,
                    "db_rows",
                    "database_id=? AND id=?",
                    vec![database_id.to_string().into(), id.to_string().into()],
                )?;
                let n = db
                    .execute(
                        "DELETE FROM db_rows WHERE database_id=?1 AND id=?2",
                        params![database_id, id],
                    )
                    .map_err(e)?;
                if n > 0 {
                    db.execute(
                        "UPDATE db_databases SET revision=revision+1,updated_at=?2 WHERE id=?1",
                        params![database_id, now_ms()],
                    )
                    .map_err(e)?;
                }
                Ok(())
            })?;
        Ok(entry)
    }
    pub fn delete_database(&self, id: &str) -> Result<bool> {
        let db = self.db()?;
        Ok(db
            .execute("DELETE FROM db_databases WHERE id=?", [id])
            .map_err(e)?
            > 0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn schema() -> Schema {
        Schema {
            columns: vec![
                Column {
                    id: "title".into(),
                    name: "Name".into(),
                    kind: "title".into(),
                    config: json!({}),
                },
                Column {
                    id: "n".into(),
                    name: "Number".into(),
                    kind: "number".into(),
                    config: json!({}),
                },
            ],
            title_column: "title".into(),
            views: vec![],
        }
    }
    #[test]
    fn registry_checks_values_and_converts_supported_types() {
        let config = json!({"options":[{"id":"a","name":"Ready","color":"blue"}]});
        assert!(column_type("select").unwrap().valid(&json!("a"), &config));
        assert!(
            !column_type("select")
                .unwrap()
                .valid(&json!("missing"), &config)
        );
        assert_eq!(
            column_type("select").unwrap().text(&json!("a"), &config),
            "Ready"
        );
        assert!(
            column_type("multiSelect")
                .unwrap()
                .valid(&json!(["a"]), &config)
        );
        assert!(
            !column_type("checkbox")
                .unwrap()
                .valid(&json!(1), &json!({}))
        );
        assert_eq!(
            column_type("number")
                .unwrap()
                .convert(&json!("42"), "text", &json!({})),
            Some(json!(42.0))
        );
        assert_eq!(
            column_type("number")
                .unwrap()
                .convert(&json!("bad"), "text", &json!({})),
            None
        );
    }
    #[test]
    fn conversion_keeps_the_latest_value() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let mut schema = schema();
        store.create_database("db", &schema).unwrap();
        let row = store
            .save_database_row(
                "db",
                None,
                &rank_between(None, None).unwrap(),
                None,
                json!({"n":42}).as_object().unwrap(),
                "",
            )
            .unwrap();
        schema.columns[1].kind = "text".into();
        store.save_database_schema("db", &schema).unwrap();
        let current = store.database_row("db", &row.id).unwrap().unwrap();
        assert_eq!(current.cells["n"], json!("42"));
        store
            .save_database_row(
                "db",
                Some(&row.id),
                &row.rank,
                None,
                json!({"n":"56"}).as_object().unwrap(),
                "",
            )
            .unwrap();
        schema.columns[1].kind = "number".into();
        store.save_database_schema("db", &schema).unwrap();
        assert_eq!(
            store.database_row("db", &row.id).unwrap().unwrap().cells["n"],
            json!(56.0)
        );
    }
    #[test]
    fn ranks_stay_between_bounds() {
        let mut right = rank_between(None, None).unwrap();
        for _ in 0..100 {
            let next = rank_between(None, Some(&right)).unwrap();
            assert!(next < right);
            right = next;
        }
        let mut left = rank_between(None, None).unwrap();
        for _ in 0..100 {
            let next = rank_between(Some(&left), None).unwrap();
            assert!(next > left);
            left = next;
        }
        assert!(rank_between(Some("z"), Some("a")).is_err());
    }
    #[test]
    fn rows_schema_types_and_undo() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let mut schema = schema();
        store.create_database("db", &schema).unwrap();
        let cells = json!({"title":"A","n":42}).as_object().unwrap().clone();
        let row = store
            .save_database_row(
                "db",
                None,
                &rank_between(None, None).unwrap(),
                None,
                &cells,
                "body",
            )
            .unwrap();
        assert_eq!(store.database_row("db", &row.id).unwrap().unwrap(), row);
        assert!(
            store
                .save_database_row(
                    "db",
                    Some(&row.id),
                    &row.rank,
                    None,
                    json!({"n":"bad"}).as_object().unwrap(),
                    ""
                )
                .is_err()
        );
        schema.columns[1].kind = "checkbox".into();
        store.save_database_schema("db", &schema).unwrap();
        assert!(
            !store
                .database_row("db", &row.id)
                .unwrap()
                .unwrap()
                .cells
                .contains_key("n")
        );
        schema.columns[1].kind = "number".into();
        store.save_database_schema("db", &schema).unwrap();
        assert_eq!(
            store.database_row("db", &row.id).unwrap().unwrap().cells["n"],
            json!(42)
        );
        store.delete_database_row("db", &row.id).unwrap().unwrap();
        assert!(store.database_row("db", &row.id).unwrap().is_none());
        let rev = store.database("db").unwrap().unwrap().revision;
        store.undo().unwrap();
        assert!(store.database("db").unwrap().unwrap().revision > rev);
        assert_eq!(
            store.database_row("db", &row.id).unwrap().unwrap().body,
            "body"
        );
        store.redo().unwrap();
        assert!(store.database_row("db", &row.id).unwrap().is_none());
        schema.columns.pop();
        store.save_database_schema("db", &schema).unwrap();
        schema.columns.push(Column {
            id: "n".into(),
            name: "New".into(),
            kind: "number".into(),
            config: json!({}),
        });
        assert!(store.save_database_schema("db", &schema).is_err());
    }
}

/// A row in an open database; bodies are read only when a row page is opened.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotRow {
    pub id: String,
    pub rank: String,
    pub subject: Option<ItemRef>,
    pub cells: Map<String, Json>,
    pub revision: i64,
    pub created_at: i64,
    pub updated_at: i64,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ViewFilter {
    All {
        filters: Vec<ViewFilter>,
    },
    Any {
        filters: Vec<ViewFilter>,
    },
    Not {
        filter: Box<ViewFilter>,
    },
    Condition {
        column: String,
        op: String,
        value: Json,
    },
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ViewSort {
    pub column: String,
    #[serde(default)]
    pub descending: bool,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ViewSpec {
    #[serde(default)]
    pub filter: Option<ViewFilter>,
    #[serde(default)]
    pub sorts: Vec<ViewSort>,
    #[serde(default)]
    pub group: Option<String>,
    #[serde(default)]
    pub search: String,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct ViewGroup {
    pub value: Json,
    pub count: usize,
    pub offset: usize,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ViewWindow {
    pub rows: Vec<SnapshotRow>,
    pub groups: Vec<ViewGroup>,
    pub total: usize,
}
#[derive(Clone)]
struct ViewIndex {
    positions: Vec<usize>,
    groups: Vec<ViewGroup>,
}
/// In-memory rows and cached view indexes. The cache is cleared whenever rows change.
pub struct TableSnapshot {
    pub database: Database,
    rows: Vec<SnapshotRow>,
    cache: std::collections::HashMap<String, ViewIndex>,
}
fn snapshot_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<SnapshotRow> {
    let kind: Option<String> = r.get(2)?;
    let id: Option<String> = r.get(3)?;
    let text: String = r.get(4)?;
    let cells = serde_json::from_str(&text).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(4, rusqlite::types::Type::Text, Box::new(e))
    })?;
    Ok(SnapshotRow {
        id: r.get(0)?,
        rank: r.get(1)?,
        subject: kind.zip(id).map(|(kind, id)| ItemRef {
            kind,
            id,
            anchor: None,
        }),
        cells,
        revision: r.get(5)?,
        created_at: r.get(6)?,
        updated_at: r.get(7)?,
    })
}
impl Store {
    /// One ordered query reads all row metadata and cells, without bodies.
    pub fn database_snapshot(&self, id: &str) -> Result<TableSnapshot> {
        let db = self.read()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let (schema, revision, updated_at): (String, i64, i64) = tx
            .query_row(
                "SELECT schema,revision,updated_at FROM db_databases WHERE id=?",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .map_err(e)?;
        let database = Database {
            id: id.into(),
            schema: serde_json::from_str(&schema).map_err(e)?,
            revision,
            updated_at,
        };
        let mut stmt=tx.prepare("SELECT id,rank,subject_kind,subject_id,cells,revision,created_at,updated_at FROM db_rows WHERE database_id=? ORDER BY rank,id").map_err(e)?;
        let rows = stmt
            .query_map([id], snapshot_row)
            .map_err(e)?
            .collect::<std::result::Result<Vec<_>, _>>()
            .map_err(e)?;
        drop(stmt);
        tx.commit().map_err(e)?;
        Ok(TableSnapshot {
            database,
            rows,
            cache: Default::default(),
        })
    }
}
impl TableSnapshot {
    pub fn len(&self) -> usize {
        self.rows.len()
    }
    pub fn is_empty(&self) -> bool {
        self.rows.is_empty()
    }
    fn column(&self, id: &str) -> Result<&Column> {
        self.database
            .schema
            .columns
            .iter()
            .find(|c| c.id == id)
            .ok_or_else(|| format!("Unknown column: {id}"))
    }
    fn value(row: &SnapshotRow, col: &Column) -> Json {
        match col.kind.as_str() {
            "createdAt" => Json::from(row.created_at),
            "updatedAt" => Json::from(row.updated_at),
            _ => row.cells.get(&col.id).cloned().unwrap_or(Json::Null),
        }
    }
    fn check_filter(&self, filter: &ViewFilter) -> Result<()> {
        match filter {
            ViewFilter::All { filters } | ViewFilter::Any { filters } => {
                for f in filters {
                    self.check_filter(f)?;
                }
                Ok(())
            }
            ViewFilter::Not { filter } => self.check_filter(filter),
            ViewFilter::Condition { column, op, value } => {
                let col = self.column(column)?;
                let ty = column_type(&col.kind).ok_or("Unknown column type")?;
                if !ty.operators().contains(&op.as_str())
                    || (!matches!(op.as_str(), "empty" | "notEmpty")
                        && !(if col.kind == "multiSelect" && op == "contains" {
                            option(value, &col.config)
                        } else {
                            ty.valid(value, &col.config)
                        }))
                {
                    return Err("Invalid filter".into());
                }
                Ok(())
            }
        }
    }
    fn matches(&self, row: &SnapshotRow, filter: &ViewFilter) -> bool {
        match filter {
            ViewFilter::All { filters } => filters.iter().all(|f| self.matches(row, f)),
            ViewFilter::Any { filters } => filters.iter().any(|f| self.matches(row, f)),
            ViewFilter::Not { filter } => !self.matches(row, filter),
            ViewFilter::Condition { column, op, value } => {
                let col = self.column(column).unwrap();
                column_type(&col.kind).unwrap().matches(
                    &Self::value(row, col),
                    op,
                    value,
                    &col.config,
                )
            }
        }
    }
    fn index(&self, spec: &ViewSpec) -> Result<ViewIndex> {
        if let Some(f) = &spec.filter {
            self.check_filter(f)?;
        }
        let sorts = spec
            .sorts
            .iter()
            .map(|s| Ok((self.column(&s.column)?, s.descending)))
            .collect::<Result<Vec<_>>>()?;
        let group = spec.group.as_ref().map(|id| self.column(id)).transpose()?;
        let search = spec.search.trim().to_lowercase();
        let mut positions: Vec<usize> = self
            .rows
            .iter()
            .enumerate()
            .filter(|(_, row)| {
                spec.filter.as_ref().is_none_or(|f| self.matches(row, f))
                    && (search.is_empty()
                        || self.database.schema.columns.iter().any(|col| {
                            column_type(&col.kind)
                                .unwrap()
                                .text(&Self::value(row, col), &col.config)
                                .to_lowercase()
                                .contains(&search)
                        }))
            })
            .map(|(i, _)| i)
            .collect();
        if group.is_some() || !sorts.is_empty() {
            positions.sort_by(|a, b| {
                let a = &self.rows[*a];
                let b = &self.rows[*b];
                if let Some(col) = group {
                    let order = column_type(&col.kind).unwrap().compare(
                        &Self::value(a, col),
                        &Self::value(b, col),
                        &col.config,
                    );
                    if order != Ordering::Equal {
                        return order;
                    }
                }
                for (col, descending) in &sorts {
                    let order = column_type(&col.kind).unwrap().compare(
                        &Self::value(a, col),
                        &Self::value(b, col),
                        &col.config,
                    );
                    if order != Ordering::Equal {
                        return if *descending { order.reverse() } else { order };
                    }
                }
                a.rank.cmp(&b.rank).then_with(|| a.id.cmp(&b.id))
            });
        }
        let mut groups: Vec<ViewGroup> = Vec::new();
        if let Some(col) = group {
            let ty = column_type(&col.kind).unwrap();
            for (offset, i) in positions.iter().enumerate() {
                let value = ty.group(&Self::value(&self.rows[*i], col), &col.config);
                if let Some(last) = groups
                    .last_mut()
                    .filter(|g| ty.compare(&g.value, &value, &col.config) == Ordering::Equal)
                {
                    last.count += 1;
                } else {
                    groups.push(ViewGroup {
                        value,
                        count: 1,
                        offset,
                    });
                }
            }
        }
        Ok(ViewIndex { positions, groups })
    }
    /// A window is independent of the representation of the cached view index.
    pub fn window(&mut self, spec: &ViewSpec, offset: usize, limit: usize) -> Result<ViewWindow> {
        let key = serde_json::to_string(spec).map_err(e)?;
        if !self.cache.contains_key(&key) {
            let index = self.index(spec)?;
            self.cache.insert(key.clone(), index);
        }
        let index = &self.cache[&key];
        let total = index.positions.len();
        let rows = index
            .positions
            .iter()
            .skip(offset)
            .take(limit)
            .map(|i| self.rows[*i].clone())
            .collect();
        Ok(ViewWindow {
            rows,
            groups: index.groups.clone(),
            total,
        })
    }
    /// Writes a cell before changing the snapshot, so a failed write cannot corrupt it.
    pub fn set_cell(
        &mut self,
        store: &Store,
        row_id: &str,
        column: &str,
        value: Json,
    ) -> Result<()> {
        let col = self.column(column)?;
        if matches!(col.kind.as_str(), "createdAt" | "updatedAt")
            || !column_type(&col.kind).unwrap().valid(&value, &col.config)
        {
            return Err("Invalid cell value".into());
        }
        let pos = self
            .rows
            .iter()
            .position(|r| r.id == row_id)
            .ok_or("Unknown database row")?;
        let db = store.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let revision: i64 = tx
            .query_row(
                "SELECT revision FROM db_databases WHERE id=?",
                [&self.database.id],
                |r| r.get(0),
            )
            .map_err(e)?;
        if revision != self.database.revision {
            return Err("Database snapshot is stale".into());
        }
        let current = tx
            .query_row(
                &format!("SELECT {ROW} FROM db_rows WHERE database_id=?1 AND id=?2"),
                params![self.database.id, row_id],
                row,
            )
            .map_err(e)?;
        if current.revision != self.rows[pos].revision {
            return Err("Database snapshot is stale".into());
        }
        let mut cells = current.cells;
        cells.retain(|id, _| {
            id == "$types" || self.database.schema.columns.iter().any(|c| c.id == *id)
        });
        cells.insert(column.into(), value);
        let now = now_ms();
        tx.execute("UPDATE db_rows SET cells=?3,revision=revision+1,updated_at=?4 WHERE database_id=?1 AND id=?2",params![self.database.id,row_id,Json::Object(cells.clone()).to_string(),now]).map_err(e)?;
        tx.execute(
            "UPDATE db_databases SET revision=revision+1,updated_at=?2 WHERE id=?1",
            params![self.database.id, now],
        )
        .map_err(e)?;
        tx.commit().map_err(e)?;
        let row = &mut self.rows[pos];
        row.cells = cells;
        row.revision += 1;
        row.updated_at = now;
        self.database.revision += 1;
        self.database.updated_at = now;
        self.cache.clear();
        Ok(())
    }
    /// Adds a free row and inserts it into the snapshot's manual order.
    pub fn add_row(
        &mut self,
        store: &Store,
        rank: &str,
        cells: &Map<String, Json>,
        body: &str,
    ) -> Result<SnapshotRow> {
        rank_between(Some(rank), None)?;
        for (id, value) in cells {
            let col = self.column(id)?;
            if matches!(col.kind.as_str(), "createdAt" | "updatedAt")
                || !column_type(&col.kind).unwrap().valid(value, &col.config)
            {
                return Err("Invalid cell value".into());
            }
        }
        let db = store.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let revision: i64 = tx
            .query_row(
                "SELECT revision FROM db_databases WHERE id=?",
                [&self.database.id],
                |r| r.get(0),
            )
            .map_err(e)?;
        if revision != self.database.revision {
            return Err("Database snapshot is stale".into());
        }
        let id = new_id();
        let now = now_ms();
        tx.execute("INSERT INTO db_rows(id,database_id,rank,cells,body,created_at,updated_at) VALUES (?1,?2,?3,?4,?5,?6,?6)",params![id,self.database.id,rank,Json::Object(cells.clone()).to_string(),body,now]).map_err(e)?;
        tx.execute(
            "UPDATE db_databases SET revision=revision+1,updated_at=?2 WHERE id=?1",
            params![self.database.id, now],
        )
        .map_err(e)?;
        tx.commit().map_err(e)?;
        let row = SnapshotRow {
            id,
            rank: rank.into(),
            subject: None,
            cells: cells.clone(),
            revision: 1,
            created_at: now,
            updated_at: now,
        };
        let pos = self
            .rows
            .partition_point(|r| (&r.rank, &r.id) < (&row.rank, &row.id));
        self.rows.insert(pos, row.clone());
        self.database.revision += 1;
        self.database.updated_at = now;
        self.cache.clear();
        Ok(row)
    }
    /// Moves a row in manual order; sorted views remain sorted by their columns.
    pub fn move_row(&mut self, store: &Store, row_id: &str, rank: &str) -> Result<()> {
        rank_between(Some(rank), None)?;
        let pos = self
            .rows
            .iter()
            .position(|r| r.id == row_id)
            .ok_or("Unknown database row")?;
        let db = store.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let revision: i64 = tx
            .query_row(
                "SELECT revision FROM db_databases WHERE id=?",
                [&self.database.id],
                |r| r.get(0),
            )
            .map_err(e)?;
        if revision != self.database.revision {
            return Err("Database snapshot is stale".into());
        }
        let now = now_ms();
        tx.execute("UPDATE db_rows SET rank=?3,revision=revision+1,updated_at=?4 WHERE database_id=?1 AND id=?2",params![self.database.id,row_id,rank,now]).map_err(e)?;
        tx.execute(
            "UPDATE db_databases SET revision=revision+1,updated_at=?2 WHERE id=?1",
            params![self.database.id, now],
        )
        .map_err(e)?;
        tx.commit().map_err(e)?;
        let mut row = self.rows.remove(pos);
        row.rank = rank.into();
        row.revision += 1;
        row.updated_at = now;
        let pos = self
            .rows
            .partition_point(|r| (&r.rank, &r.id) < (&row.rank, &row.id));
        self.rows.insert(pos, row);
        self.database.revision += 1;
        self.database.updated_at = now;
        self.cache.clear();
        Ok(())
    }
    /// Deletes a row through the library journal and removes it from the open snapshot.
    pub fn delete_row(&mut self, store: &Store, row_id: &str) -> Result<Option<JournalEntry>> {
        let pos = self
            .rows
            .iter()
            .position(|r| r.id == row_id)
            .ok_or("Unknown database row")?;
        let now = now_ms();
        let (_, entry) =
            store.journaled("database-row", "Delete database row", &[], |db, rec| {
                let revision: i64 = db
                    .query_row(
                        "SELECT revision FROM db_databases WHERE id=?",
                        [&self.database.id],
                        |r| r.get(0),
                    )
                    .map_err(e)?;
                if revision != self.database.revision {
                    return Err("Database snapshot is stale".into());
                }
                rec.watch(
                    db,
                    "db_rows",
                    "database_id=? AND id=?",
                    vec![self.database.id.clone().into(), row_id.to_string().into()],
                )?;
                let n = db
                    .execute(
                        "DELETE FROM db_rows WHERE database_id=?1 AND id=?2",
                        params![self.database.id, row_id],
                    )
                    .map_err(e)?;
                if n == 0 {
                    return Err("Unknown database row".into());
                }
                db.execute(
                    "UPDATE db_databases SET revision=revision+1,updated_at=?2 WHERE id=?1",
                    params![self.database.id, now],
                )
                .map_err(e)?;
                Ok(())
            })?;
        self.rows.remove(pos);
        self.database.revision += 1;
        self.database.updated_at = now;
        self.cache.clear();
        Ok(entry)
    }
}

#[cfg(test)]
mod view_tests {
    use super::*;
    use serde_json::json;
    use std::time::{Duration, Instant};
    fn schema() -> Schema {
        Schema {
            columns: vec![
                Column {
                    id: "title".into(),
                    name: "Name".into(),
                    kind: "title".into(),
                    config: json!({}),
                },
                Column {
                    id: "n".into(),
                    name: "Number".into(),
                    kind: "number".into(),
                    config: json!({}),
                },
                Column {
                    id: "done".into(),
                    name: "Done".into(),
                    kind: "checkbox".into(),
                    config: json!({}),
                },
            ],
            title_column: "title".into(),
            views: vec![],
        }
    }
    #[test]
    fn views_filter_sort_group_search_and_update() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        store.create_database("db", &schema()).unwrap();
        let mut rank = rank_between(None, None).unwrap();
        for (title, n, done) in [("Alpha", 3, true), ("Beta", 1, false), ("Gamma", 2, true)] {
            store
                .save_database_row(
                    "db",
                    None,
                    &rank,
                    None,
                    json!({"title":title,"n":n,"done":done})
                        .as_object()
                        .unwrap(),
                    "body",
                )
                .unwrap();
            rank = rank_between(Some(&rank), None).unwrap();
        }
        let mut snapshot = store.database_snapshot("db").unwrap();
        let spec = ViewSpec {
            filter: Some(ViewFilter::All {
                filters: vec![
                    ViewFilter::Condition {
                        column: "n".into(),
                        op: "greater".into(),
                        value: json!(1),
                    },
                    ViewFilter::Not {
                        filter: Box::new(ViewFilter::Condition {
                            column: "title".into(),
                            op: "is".into(),
                            value: json!("missing"),
                        }),
                    },
                ],
            }),
            sorts: vec![ViewSort {
                column: "n".into(),
                descending: true,
            }],
            group: Some("done".into()),
            search: String::new(),
        };
        let page = snapshot.window(&spec, 0, 1).unwrap();
        assert_eq!(page.total, 2);
        assert_eq!(page.rows[0].cells["title"], "Alpha");
        assert_eq!(
            page.groups,
            vec![ViewGroup {
                value: json!(true),
                count: 2,
                offset: 0
            }]
        );
        let id = page.rows[0].id.clone();
        snapshot.set_cell(&store, &id, "n", json!(0)).unwrap();
        let page = snapshot.window(&spec, 0, 20).unwrap();
        assert_eq!(page.total, 1);
        assert_eq!(page.rows[0].cells["title"], "Gamma");
        assert_eq!(store.database_row("db", &id).unwrap().unwrap().body, "body");
        let search = ViewSpec {
            search: "bet".into(),
            ..Default::default()
        };
        assert_eq!(
            snapshot.window(&search, 0, 20).unwrap().rows[0].cells["title"],
            "Beta"
        );
        let any = ViewSpec {
            filter: Some(ViewFilter::Any {
                filters: vec![
                    ViewFilter::Condition {
                        column: "done".into(),
                        op: "is".into(),
                        value: json!(false),
                    },
                    ViewFilter::Condition {
                        column: "n".into(),
                        op: "is".into(),
                        value: json!(0),
                    },
                ],
            }),
            ..Default::default()
        };
        assert_eq!(snapshot.window(&any, 0, 20).unwrap().total, 2);
        assert!(
            snapshot
                .window(
                    &ViewSpec {
                        sorts: vec![ViewSort {
                            column: "missing".into(),
                            descending: false
                        }],
                        ..Default::default()
                    },
                    0,
                    1
                )
                .is_err()
        );
        let mut other = store.database_snapshot("db").unwrap();
        snapshot
            .set_cell(&store, &id, "title", json!("Changed"))
            .unwrap();
        assert!(other.set_cell(&store, &id, "n", json!(9)).is_err());
        assert_eq!(
            store.database_row("db", &id).unwrap().unwrap().cells["title"],
            json!("Changed")
        );
    }
    #[test]
    fn snapshot_row_edits_write_through_and_invalidate_views() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        store.create_database("db", &schema()).unwrap();
        let mut snapshot = store.database_snapshot("db").unwrap();
        let rank = rank_between(None, None).unwrap();
        let a = snapshot
            .add_row(
                &store,
                &rank,
                json!({"title":"A","n":2}).as_object().unwrap(),
                "body",
            )
            .unwrap();
        let next = rank_between(Some(&rank), None).unwrap();
        let b = snapshot
            .add_row(
                &store,
                &next,
                json!({"title":"B","n":1}).as_object().unwrap(),
                "",
            )
            .unwrap();
        let spec = ViewSpec::default();
        assert_eq!(snapshot.window(&spec, 0, 10).unwrap().rows[0].id, a.id);
        snapshot
            .move_row(&store, &b.id, &rank_between(None, Some(&rank)).unwrap())
            .unwrap();
        assert_eq!(snapshot.window(&spec, 0, 10).unwrap().rows[0].id, b.id);
        snapshot.delete_row(&store, &a.id).unwrap().unwrap();
        assert_eq!(snapshot.window(&spec, 0, 10).unwrap().total, 1);
        store.undo().unwrap();
        assert_eq!(
            store.database_row("db", &a.id).unwrap().unwrap().body,
            "body"
        );
        assert!(snapshot.move_row(&store, &b.id, &rank).is_err());
        assert_eq!(store.database_snapshot("db").unwrap().len(), 2);
    }
    #[test]
    fn snapshot_performance_50000_rows() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let mut schema = schema();
        for i in 0..9 {
            schema.columns.push(Column {
                id: format!("c{i}"),
                name: format!("Column {i}"),
                kind: "text".into(),
                config: json!({}),
            });
        }
        store.create_database("performance", &schema).unwrap();
        {
            let db = store.db().unwrap();
            let tx = db.unchecked_transaction().unwrap();
            let mut stmt=tx.prepare("INSERT INTO db_rows(id,database_id,rank,cells,created_at,updated_at) VALUES (?1,'performance',?2,?3,0,0)").unwrap();
            for i in 0..50_000 {
                let mut cells =
                    json!({"title":format!("Row {i}"),"n":(i*7919)%50_000,"done":i%2==0})
                        .as_object()
                        .unwrap()
                        .clone();
                for j in 0..9 {
                    cells.insert(format!("c{j}"), json!(format!("value {}", i % 100)));
                }
                stmt.execute(params![
                    format!("r{i}"),
                    format!("{i:08}"),
                    Json::Object(cells).to_string()
                ])
                .unwrap();
            }
            drop(stmt);
            tx.commit().unwrap();
        }
        let start = Instant::now();
        let mut snapshot = store.database_snapshot("performance").unwrap();
        let load = start.elapsed();
        assert_eq!(snapshot.len(), 50_000);
        let sort = ViewSpec {
            sorts: vec![ViewSort {
                column: "n".into(),
                descending: false,
            }],
            ..Default::default()
        };
        let start = Instant::now();
        let sorted = snapshot.window(&sort, 0, 200).unwrap();
        let sort_time = start.elapsed();
        assert_eq!(sorted.rows[0].cells["n"], 0);
        let filter = ViewSpec {
            filter: Some(ViewFilter::Condition {
                column: "n".into(),
                op: "greater".into(),
                value: json!(25_000),
            }),
            ..Default::default()
        };
        let start = Instant::now();
        let filtered = snapshot.window(&filter, 0, 200).unwrap();
        let filter_time = start.elapsed();
        assert_eq!(filtered.total, 24_999);
        let start = Instant::now();
        let page = snapshot.window(&sort, 20_000, 200).unwrap();
        let window = start.elapsed();
        assert_eq!(page.rows.len(), 200);
        println!(
            "50,000 rows x 12 columns (debug): load {load:?}, sort {sort_time:?}, filter {filter_time:?}, cached window {window:?}"
        );
        assert!(load < Duration::from_secs(5));
        assert!(sort_time < Duration::from_secs(3));
        assert!(filter_time < Duration::from_secs(3));
        assert!(window < Duration::from_millis(200));
    }
}
