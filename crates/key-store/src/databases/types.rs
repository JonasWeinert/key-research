//! Shared types (B3): a type names fields (key, name, column type) that databases adopt by
//! mapping each field to one of their columns (`Schema::adopts`). A view of a type shows the
//! rows of every database that adopts it, through the same `ViewSpec` code as one database,
//! over a schema made from the type; an edit goes back to the row's own database.
//! Types are plugin records of org.key.databases (collection `types`).
use super::views::{SnapshotRow, TableSnapshot, snapshot_row};
use super::{Adoption, Column, Database, Schema, column_type};
use crate::plugin_data::{NoUpgrader, RecordWrite};
use crate::{Result, Store, e};
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json};
use std::collections::BTreeMap;

pub const TYPES: &str = "types";
/// The title every type has: each database's title column.
pub const TITLE: &str = "title";

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TypeField {
    pub key: String,
    pub name: String,
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default)]
    pub config: Json,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedType {
    #[serde(default)]
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub fields: Vec<TypeField>,
    #[serde(default)]
    pub revision: u64,
}

impl SharedType {
    fn validate(&self) -> Result<()> {
        if self.name.trim().is_empty() {
            return Err("A type needs a name".into());
        }
        let mut keys = std::collections::BTreeSet::new();
        for field in &self.fields {
            let valid = !field.key.is_empty() && field.key.len() <= 64 && field.key.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
            if !valid || field.key == TITLE || !keys.insert(field.key.as_str()) {
                return Err(format!("“{}” is not a valid, unique field key", field.key));
            }
            if field.name.trim().is_empty() {
                return Err(format!("Field “{}” needs a name", field.key));
            }
            if !column_type(&field.kind).is_some_and(|t| t.editable()) || field.kind == "title" {
                return Err(format!("A field cannot be of type {}", field.kind));
            }
        }
        Ok(())
    }
}

/// A type as stored, read inside a transaction (adoption checks it).
pub(crate) fn read_type(db: &Connection, id: &str) -> Result<Option<SharedType>> {
    let found: Option<(String, i64)> = db
        .query_row("SELECT data,revision FROM plugin_records WHERE plugin_id='org.key.databases' AND collection='types' AND id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()
        .map_err(e)?;
    found.map(|(data, revision)| Ok(SharedType { id: id.into(), revision: revision as u64, ..serde_json::from_str(&data).map_err(e)? })).transpose()
}

/// Checks an adoption against its type and the schema's columns: each field maps to a column
/// of the field's type.
pub(crate) fn check_adoption(db: &Connection, schema: &Schema, adoption: &Adoption) -> Result<()> {
    let shared = read_type(db, &adoption.type_id)?.ok_or("No such type")?;
    for (key, column_id) in &adoption.fields {
        let field = shared.fields.iter().find(|f| f.key == *key).ok_or_else(|| format!("{} has no field “{key}”", shared.name))?;
        let column = schema.columns.iter().find(|c| c.id == *column_id).ok_or("Unknown database column")?;
        if column.kind != field.kind {
            return Err(format!("{} is not a {} column, as {} is", column.name, field.kind, field.name));
        }
    }
    Ok(())
}

/// The shared types, and views over the rows of the databases that adopt one.
pub struct Types<'a>(pub &'a Store);

impl Types<'_> {
    pub fn list(&self) -> Result<Vec<SharedType>> {
        super::tasks::declare(self.0)?;
        let mut out = Vec::new();
        let mut cursor: Option<String> = None;
        loop {
            let page = self.0.list_plugin_records(&super::tasks::plugin(), TYPES, None, Some(200), cursor.as_deref(), &NoUpgrader)?;
            out.extend(page.records.into_iter().filter_map(|r| serde_json::from_value::<SharedType>(r.data).ok().map(|t| SharedType { id: r.id, revision: r.revision, ..t })));
            match page.cursor {
                Some(next) => cursor = Some(next),
                None => break,
            }
        }
        out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()).then(a.id.cmp(&b.id)));
        Ok(out)
    }

    pub fn get(&self, id: &str) -> Result<Option<SharedType>> {
        super::tasks::declare(self.0)?;
        read_type(&*self.0.read()?, id)
    }

    /// Creates a type (no id) or updates one (give the revision it was read at). Adopting
    /// databases lose the mappings of fields that went or changed type.
    pub fn save(&self, shared: &SharedType, expected_revision: Option<u64>) -> Result<SharedType> {
        shared.validate()?;
        super::tasks::declare(self.0)?;
        let data = serde_json::json!({ "name": shared.name.trim(), "fields": shared.fields });
        let write = RecordWrite { collection: TYPES.into(), id: (!shared.id.is_empty()).then(|| shared.id.clone()), item: None, data, expected_revision };
        let (id, _) = self.0.put_plugin_record(&super::tasks::plugin(), &write, true)?;
        for database in self.adopters(&id)? {
            let Some(found) = self.0.database(&database)? else { continue };
            let Some(adoption) = &found.schema.adopts else { continue };
            let kept: BTreeMap<String, String> = adoption
                .fields
                .iter()
                .filter(|(key, column)| shared.fields.iter().any(|f| f.key == **key && found.schema.columns.iter().any(|c| c.id == **column && c.kind == f.kind)))
                .map(|(k, v)| (k.clone(), v.clone()))
                .collect();
            if kept != adoption.fields {
                let op = super::DatabaseOp::AdoptType { type_id: Some(id.clone()), fields: kept };
                self.0.apply_database_ops(&database, found.revision, &[op])?;
            }
        }
        self.get(&id)?.ok_or_else(|| "The type was not saved".into())
    }

    /// Deletes a type no database adopts.
    pub fn delete(&self, id: &str) -> Result<bool> {
        let adopters = self.adopters(id)?;
        if !adopters.is_empty() {
            return Err(format!("{} database(s) use this type: change them first", adopters.len()));
        }
        super::tasks::declare(self.0)?;
        self.0.delete_plugin_record(&super::tasks::plugin(), TYPES, id, None, true)
    }

    /// The databases that adopt a type, in id order.
    pub fn adopters(&self, id: &str) -> Result<Vec<String>> {
        let db = self.0.read()?;
        let mut statement = db.prepare("SELECT id FROM db_databases WHERE json_extract(schema,'$.adopts.type')=?1 ORDER BY id").map_err(e)?;
        statement.query_map([id], |r| r.get(0)).map_err(e)?.collect::<std::result::Result<_, _>>().map_err(e)
    }

    /// Every adopting database's rows as one snapshot over the type's schema (the title, then
    /// the fields), with each row's database. Read in one transaction.
    pub fn snapshot(&self, id: &str) -> Result<(TableSnapshot, BTreeMap<String, String>)> {
        let shared = self.get(id)?.ok_or("No such type")?;
        let mut columns = vec![Column { id: TITLE.into(), name: "Name".into(), kind: "title".into(), config: Json::Object(Map::new()) }];
        columns.extend(shared.fields.iter().map(|f| Column { id: f.key.clone(), name: f.name.clone(), kind: f.kind.clone(), config: f.config.clone() }));
        let schema = Schema { columns, title_column: TITLE.into(), done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None, views: vec![] };
        let db = self.0.read()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let mut statement = tx.prepare("SELECT id,schema,revision,updated_at FROM db_databases WHERE json_extract(schema,'$.adopts.type')=?1 ORDER BY id").map_err(e)?;
        let adopters: Vec<(String, String, i64, i64)> = statement.query_map([id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).map_err(e)?.collect::<std::result::Result<_, _>>().map_err(e)?;
        let mut rows: Vec<SnapshotRow> = Vec::new();
        let mut owners = BTreeMap::new();
        // The view's revision moves when the type or any adopting database changes.
        let mut revision = shared.revision as i64;
        let mut updated_at = 0;
        let mut read = tx.prepare("SELECT id,rank,subject_kind,subject_id,cells,revision,created_at,updated_at,parent_id FROM db_rows WHERE database_id=?1 ORDER BY rank,id").map_err(e)?;
        for (database, text, database_revision, database_updated) in adopters {
            let own: Schema = serde_json::from_str(&text).map_err(e)?;
            let Some(adoption) = own.adopts.as_ref() else { continue };
            revision += database_revision;
            updated_at = updated_at.max(database_updated);
            let found = read.query_map([&database], snapshot_row).map_err(e)?.collect::<std::result::Result<Vec<_>, _>>().map_err(e)?;
            for mut row in found {
                let mut cells = Map::new();
                if let Some(title) = row.cells.get(&own.title_column) {
                    cells.insert(TITLE.into(), title.clone());
                }
                for field in &shared.fields {
                    let column = adoption.fields.get(&field.key).and_then(|c| own.columns.iter().find(|col| col.id == *c && col.kind == field.kind));
                    if let Some(value) = column.and_then(|c| row.cells.get(&c.id)) {
                        cells.insert(field.key.clone(), value.clone());
                    }
                }
                row.cells = cells;
                // One flat list: nesting stays each database's own.
                row.parent_id = None;
                owners.insert(row.id.clone(), database.clone());
                rows.push(row);
            }
        }
        drop(read);
        drop(statement);
        tx.commit().map_err(e)?;
        let database = Database { id: format!("type:{id}"), schema, revision, updated_at };
        Ok((Store::snapshot_of_rows(database, rows), owners))
    }

    /// The op that writes a type's field of a row in its own database, and that database.
    pub fn cell_op(&self, row_id: &str, field: &str, value: Json) -> Result<(String, i64, super::DatabaseOp)> {
        let db = self.0.read()?;
        let (database, text, revision): (String, String, i64) = db
            .query_row("SELECT d.id,d.schema,d.revision FROM db_rows r JOIN db_databases d ON d.id=r.database_id WHERE r.id=?1", [row_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .optional()
            .map_err(e)?
            .ok_or("No such row")?;
        let schema: Schema = serde_json::from_str(&text).map_err(e)?;
        let column = if field == TITLE {
            schema.title_column.clone()
        } else {
            schema.adopts.as_ref().and_then(|a| a.fields.get(field)).cloned().ok_or("This row's database has no column for that field")?
        };
        Ok((database, revision, super::DatabaseOp::SetCell { row_id: row_id.into(), column_id: column, value }))
    }
}
