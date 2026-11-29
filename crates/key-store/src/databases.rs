// User databases: schemas and rows in the library store. The workspace record is the
// database's identity; this module does not open the workspace database.
use crate::{e, new_id, now_ms, ItemRef, JournalEntry, Result, Store};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json};
use std::collections::HashSet;
use std::cmp::Ordering;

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
    fn operators(&self) -> &'static [&'static str] { &["is", "isNot", "empty", "notEmpty"] }
    fn matches(&self, value: &Json, op: &str, expected: &Json, config: &Json) -> bool {
        match op {
            "is" => self.compare(value, expected, config) == Ordering::Equal,
            "isNot" => self.compare(value, expected, config) != Ordering::Equal,
            "empty" => empty(value), "notEmpty" => !empty(value),
            "contains" => self.text(value, config).to_lowercase().contains(&self.text(expected, config).to_lowercase()),
            "greater" => !empty(value) && self.compare(value, expected, config) == Ordering::Greater,
            "less" => !empty(value) && self.compare(value, expected, config) == Ordering::Less,
            _ => false,
        }
    }
    fn group(&self, value: &Json, _config: &Json) -> Json { value.clone() }
    fn text(&self, value: &Json, _config: &Json) -> String {
        match value { Json::String(s) => s.clone(), Json::Null => String::new(), v => v.to_string() }
    }
    fn convert(&self, value: &Json, _from: &str, config: &Json) -> Option<Json> {
        if self.valid(value, config) { Some(value.clone()) } else { None }
    }
}
fn empty(v: &Json) -> bool { v.is_null() || v.as_str() == Some("") || v.as_array().is_some_and(Vec::is_empty) }
fn cmp(a: &Json, b: &Json) -> Ordering {
    match (a, b) {
        (Json::Null, Json::Null) => Ordering::Equal, (Json::Null, _) => Ordering::Less, (_, Json::Null) => Ordering::Greater,
        (Json::Number(a), Json::Number(b)) => a.as_f64().partial_cmp(&b.as_f64()).unwrap_or(Ordering::Equal),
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
            fn valid(&self, value: &Json, config: &Json) -> bool { value.is_null() || ($valid)(value, config) }
            fn compare(&self, a: &Json, b: &Json, _: &Json) -> Ordering { cmp(a,b) }
            fn operators(&self) -> &'static [&'static str] { $ops }
        }
    }
}
kind!(Title, |v: &Json, _: &Json| v.is_string(), TEXT_OPS);
kind!(Text, |v: &Json, _: &Json| v.is_string(), TEXT_OPS);
kind!(Url, |v: &Json, _: &Json| v.is_string(), TEXT_OPS);
kind!(Number, |v: &Json, _: &Json| v.is_number(), ORDERED);
kind!(Checkbox, |v: &Json, _: &Json| v.is_boolean(), BASIC);
kind!(Date, |v: &Json, _: &Json| v.is_string() || v.as_object().is_some_and(|o| o.get("start").is_some_and(Json::is_string) && o.get("end").is_none_or(|v| v.is_null() || v.is_string())), ORDERED);
kind!(Select, |v: &Json, c: &Json| option(v, c), BASIC);
kind!(MultiSelect, |v: &Json, c: &Json| v.as_array().is_some_and(|a| a.iter().all(|v| option(v,c))), TEXT_OPS);
kind!(CreatedAt, |v: &Json, _: &Json| v.is_i64() || v.is_u64(), ORDERED);
kind!(UpdatedAt, |v: &Json, _: &Json| v.is_i64() || v.is_u64(), ORDERED);
fn option(v: &Json, config: &Json) -> bool {
    v.as_str().is_some_and(|id| config.get("options").and_then(Json::as_array).is_some_and(|options| options.iter().any(|o| o.get("id").and_then(Json::as_str) == Some(id))))
}
pub fn column_type(kind: &str) -> Option<&'static dyn ColumnType> {
    match kind { "title" => Some(&Title), "text" => Some(&Text), "url" => Some(&Url), "number" => Some(&Number), "checkbox" => Some(&Checkbox), "date" => Some(&Date), "select" => Some(&Select), "multiSelect" => Some(&MultiSelect), "createdAt" => Some(&CreatedAt), "updatedAt" => Some(&UpdatedAt), _ => None }
}
impl Schema {
    pub fn validate(&self) -> Result<()> {
        let mut ids = HashSet::new();
        for c in &self.columns {
            if c.id.is_empty() || c.id.starts_with('$') || c.name.trim().is_empty() || !ids.insert(&c.id) || column_type(&c.kind).is_none() { return Err("Invalid database column".into()); }
        }
        if !self.columns.iter().any(|c| c.id == self.title_column && c.kind == "title") { return Err("A database needs a title column".into()); }
        Ok(())
    }
}
/// Lexicographic fractional index between two generated ranks. Never ends in the lowest digit.
pub fn rank_between(left: Option<&str>, right: Option<&str>) -> Result<String> {
    const DIGITS: &[u8] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
    fn digits(s: &str) -> Result<Vec<usize>> { s.bytes().map(|b| DIGITS.iter().position(|d| *d == b).ok_or_else(|| "Invalid rank".into())).collect() }
    let a = digits(left.unwrap_or(""))?; let b = right.map(digits).transpose()?;
    if left.is_some_and(|s| s.is_empty() || s.ends_with('0')) || right.is_some_and(|s| s.is_empty() || s.ends_with('0')) || left.zip(right).is_some_and(|(a,b)| a >= b) { return Err("Invalid rank bounds".into()); }
    let mut out = String::new(); let mut i = 0; let mut upper = b.is_some();
    loop {
        let lo = a.get(i).copied().unwrap_or(0);
        let hi = if upper { b.as_ref().and_then(|v| v.get(i)).copied().unwrap_or(61) } else { 61 };
        if hi > lo + 1 { out.push(DIGITS[(lo+hi)/2] as char); return Ok(out); }
        out.push(DIGITS[lo] as char);
        if lo < hi { upper = false; }
        i += 1;
    }
}
fn row(r: &rusqlite::Row<'_>) -> rusqlite::Result<DatabaseRow> {
    let kind: Option<String> = r.get(3)?; let id: Option<String> = r.get(4)?;
    let cells: String = r.get(5)?;
    let cells = serde_json::from_str(&cells).map_err(|e| rusqlite::Error::FromSqlConversionFailure(5, rusqlite::types::Type::Text, Box::new(e)))?;
    Ok(DatabaseRow { id:r.get(0)?, database_id:r.get(1)?, rank:r.get(2)?, subject: kind.zip(id).map(|(kind,id)| ItemRef { kind,id,anchor:None }), cells, body:r.get(6)?, revision:r.get(7)?, created_at:r.get(8)?, updated_at:r.get(9)? })
}
const ROW: &str = "id,database_id,rank,subject_kind,subject_id,cells,body,revision,created_at,updated_at";
impl Store {
    pub fn database(&self, id: &str) -> Result<Option<Database>> {
        let db = self.read()?;
        let found: Option<(String,i64,i64)> = db.query_row("SELECT schema,revision,updated_at FROM db_databases WHERE id=?", [id], |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional().map_err(e)?;
        found.map(|(schema,revision,updated_at)| Ok(Database { id:id.into(), schema:serde_json::from_str(&schema).map_err(e)?, revision, updated_at })).transpose()
    }
    pub fn create_database(&self, id: &str, schema: &Schema) -> Result<Database> {
        schema.validate()?;
        if id.is_empty() { return Err("Invalid database id".into()); }
        let db = self.db()?; let tx = db.unchecked_transaction().map_err(e)?; let now = now_ms();
        tx.execute("INSERT INTO db_databases(id,schema,updated_at) VALUES (?1,?2,?3)", params![id,serde_json::to_string(schema).map_err(e)?,now]).map_err(e)?;
        for col in &schema.columns { tx.execute("INSERT INTO db_column_ids(database_id,column_id) VALUES (?1,?2)",params![id,col.id]).map_err(e)?; }
        tx.commit().map_err(e)?;
        Ok(Database { id:id.into(),schema:schema.clone(),revision:1,updated_at:now })
    }
    pub fn save_database_schema(&self, id: &str, schema: &Schema) -> Result<i64> {
        schema.validate()?;
        let db = self.db()?; let tx = db.unchecked_transaction().map_err(e)?;
        let old: String = tx.query_row("SELECT schema FROM db_databases WHERE id=?", [id], |r| r.get(0)).map_err(e)?;
        let old: Schema = serde_json::from_str(&old).map_err(e)?;
        for col in &schema.columns {
            if !old.columns.iter().any(|c| c.id == col.id) {
                let exists: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM db_column_ids WHERE database_id=?1 AND column_id=?2)",params![id,col.id],|r|r.get(0)).map_err(e)?;
                if exists { return Err("A deleted column id cannot be reused".into()); }
                tx.execute("INSERT INTO db_column_ids(database_id,column_id) VALUES (?1,?2)",params![id,col.id]).map_err(e)?;
            }
        }
        // Preserve a value under its former type when no conversion is available.
        for col in &schema.columns {
            if let Some(previous) = old.columns.iter().find(|c| c.id == col.id && c.kind != col.kind) {
                let mut stmt = tx.prepare("SELECT id,cells FROM db_rows WHERE database_id=?").map_err(e)?;
                let rows: Vec<(String,String)> = stmt.query_map([id], |r| Ok((r.get(0)?,r.get(1)?))).map_err(e)?.collect::<std::result::Result<_,_>>().map_err(e)?;
                drop(stmt);
                for (row_id, cells) in rows {
                    let mut cells: Map<String,Json> = serde_json::from_str(&cells).map_err(e)?;
                    let mut saved = cells.remove("$types").and_then(|v| v.as_object().cloned()).unwrap_or_default();
                    let mut types = saved.remove(&col.id).and_then(|v| v.as_object().cloned()).unwrap_or_default();
                    let current = cells.remove(&col.id);
                    let restored = types.remove(&col.kind);
                    if let Some(ref value) = current { types.insert(previous.kind.clone(), value.clone()); }
                    let converted = restored.or_else(|| current.as_ref().and_then(|v| column_type(&col.kind).unwrap().convert(v,&previous.kind,&col.config)));
                    if let Some(v) = converted { cells.insert(col.id.clone(),v); }
                    if !types.is_empty() { saved.insert(col.id.clone(),Json::Object(types)); }
                    if !saved.is_empty() { cells.insert("$types".into(),Json::Object(saved)); }
                    tx.execute("UPDATE db_rows SET cells=?2,revision=revision+1,updated_at=?3 WHERE id=?1",params![row_id,Json::Object(cells).to_string(),now_ms()]).map_err(e)?;
                }
            }
        }
        tx.execute("UPDATE db_databases SET schema=?2,revision=revision+1,updated_at=?3 WHERE id=?1",params![id,serde_json::to_string(schema).map_err(e)?,now_ms()]).map_err(e)?;
        let revision = tx.query_row("SELECT revision FROM db_databases WHERE id=?",[id],|r| r.get(0)).map_err(e)?;
        tx.commit().map_err(e)?; Ok(revision)
    }
    pub fn database_row(&self, database_id: &str, id: &str) -> Result<Option<DatabaseRow>> {
        let db=self.read()?; db.query_row(&format!("SELECT {ROW} FROM db_rows WHERE database_id=?1 AND id=?2"),params![database_id,id],row).optional().map_err(e)
    }
    pub fn save_database_row(&self, database_id: &str, id: Option<&str>, rank: &str, subject: Option<&ItemRef>, cells: &Map<String,Json>, body: &str) -> Result<DatabaseRow> {
        rank_between(Some(rank),None)?;
        if subject.is_some_and(|s| s.kind.is_empty() || s.id.is_empty() || s.anchor.is_some()) { return Err("Invalid subject".into()); }
        let db=self.db()?; let tx=db.unchecked_transaction().map_err(e)?;
        let schema: String=tx.query_row("SELECT schema FROM db_databases WHERE id=?",[database_id],|r|r.get(0)).map_err(e)?;
        let schema: Schema=serde_json::from_str(&schema).map_err(e)?;
        let mut clean=Map::new();
        for col in &schema.columns { if let Some(v)=cells.get(&col.id) { if matches!(col.kind.as_str(),"createdAt"|"updatedAt") || !column_type(&col.kind).unwrap().valid(v,&col.config) { return Err(format!("Invalid value for {}",col.name)); } clean.insert(col.id.clone(),v.clone()); } }
        let id=id.map(str::to_owned).unwrap_or_else(new_id); let now=now_ms();
        let existing: Option<String> = tx.query_row("SELECT cells FROM db_rows WHERE id=?1 AND database_id=?2",params![id,database_id],|r|r.get(0)).optional().map_err(e)?;
        if let Some(existing)=existing { let previous: Map<String,Json>=serde_json::from_str(&existing).map_err(e)?; if let Some(mut saved)=previous.get("$types").and_then(Json::as_object).cloned() { saved.retain(|k,_| schema.columns.iter().any(|c| c.id==*k)); if !saved.is_empty(){clean.insert("$types".into(),Json::Object(saved));} } }
        tx.execute("INSERT INTO db_rows(id,database_id,rank,subject_kind,subject_id,cells,body,created_at,updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?8) ON CONFLICT(id) DO UPDATE SET rank=excluded.rank,subject_kind=excluded.subject_kind,subject_id=excluded.subject_id,cells=excluded.cells,body=excluded.body,revision=db_rows.revision+1,updated_at=excluded.updated_at WHERE db_rows.database_id=excluded.database_id",params![id,database_id,rank,subject.map(|s| &s.kind),subject.map(|s| &s.id),Json::Object(clean).to_string(),body,now]).map_err(e)?;
        tx.execute("UPDATE db_databases SET revision=revision+1,updated_at=?2 WHERE id=?1",params![database_id,now]).map_err(e)?;
        let result=tx.query_row(&format!("SELECT {ROW} FROM db_rows WHERE database_id=?1 AND id=?2"),params![database_id,id],row).map_err(e)?; tx.commit().map_err(e)?; Ok(result)
    }
    pub fn delete_database_row(&self, database_id: &str, id: &str) -> Result<Option<JournalEntry>> {
        let (_,entry)=self.journaled("database-row","Delete database row",&[],|db,rec| {
            rec.watch(db,"db_rows","database_id=? AND id=?",vec![database_id.to_string().into(),id.to_string().into()])?;
            let n=db.execute("DELETE FROM db_rows WHERE database_id=?1 AND id=?2",params![database_id,id]).map_err(e)?;
            if n>0 { db.execute("UPDATE db_databases SET revision=revision+1,updated_at=?2 WHERE id=?1",params![database_id,now_ms()]).map_err(e)?; }
            Ok(())
        })?; Ok(entry)
    }
    pub fn delete_database(&self, id: &str) -> Result<bool> { let db=self.db()?; Ok(db.execute("DELETE FROM db_databases WHERE id=?",[id]).map_err(e)?>0) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn schema() -> Schema { Schema { columns: vec![Column { id:"title".into(),name:"Name".into(),kind:"title".into(),config:json!({}) },Column { id:"n".into(),name:"Number".into(),kind:"number".into(),config:json!({}) }], title_column:"title".into(),views:vec![] } }
    #[test]
    fn ranks_stay_between_bounds() {
        let mut right=rank_between(None,None).unwrap();
        for _ in 0..100 { let next=rank_between(None,Some(&right)).unwrap(); assert!(next<right); right=next; }
        let mut left=rank_between(None,None).unwrap();
        for _ in 0..100 { let next=rank_between(Some(&left),None).unwrap(); assert!(next>left); left=next; }
        assert!(rank_between(Some("z"),Some("a")).is_err());
    }
    #[test]
    fn rows_schema_types_and_undo() {
        let dir=tempfile::tempdir().unwrap(); let store=Store::open(dir.path()).unwrap();
        let mut schema=schema(); store.create_database("db",&schema).unwrap();
        let cells=json!({"title":"A","n":42}).as_object().unwrap().clone();
        let row=store.save_database_row("db",None,&rank_between(None,None).unwrap(),None,&cells,"body").unwrap();
        assert_eq!(store.database_row("db",&row.id).unwrap().unwrap(),row);
        assert!(store.save_database_row("db",Some(&row.id),&row.rank,None,json!({"n":"bad"}).as_object().unwrap(),"").is_err());
        schema.columns[1].kind="checkbox".into(); store.save_database_schema("db",&schema).unwrap();
        assert!(!store.database_row("db",&row.id).unwrap().unwrap().cells.contains_key("n"));
        schema.columns[1].kind="number".into(); store.save_database_schema("db",&schema).unwrap();
        assert_eq!(store.database_row("db",&row.id).unwrap().unwrap().cells["n"],json!(42));
        store.delete_database_row("db",&row.id).unwrap().unwrap(); assert!(store.database_row("db",&row.id).unwrap().is_none());
        let rev=store.database("db").unwrap().unwrap().revision;
        store.undo().unwrap(); assert!(store.database("db").unwrap().unwrap().revision>rev); assert_eq!(store.database_row("db",&row.id).unwrap().unwrap().body,"body");
        store.redo().unwrap(); assert!(store.database_row("db",&row.id).unwrap().is_none());
        schema.columns.pop(); store.save_database_schema("db",&schema).unwrap();
        schema.columns.push(Column { id:"n".into(),name:"New".into(),kind:"number".into(),config:json!({}) });
        assert!(store.save_database_schema("db",&schema).is_err());
    }
}

