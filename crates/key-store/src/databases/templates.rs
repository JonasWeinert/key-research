//! Smart templates (B4): a template names a database and the rows to create there, with cells
//! that may hold placeholders (`{{parent.title}}`, `{{parent.<column>}}`, `{{today}}`,
//! `{{today+3}}`). A database's rule "on a new row, create template T" (`Schema::add_template`)
//! runs inside the same `database.apply` transaction as the new row, so one undo takes back
//! the row and what the template made. The template's `relation` column (a relation in its
//! database, usually two-way to the rule's database) points each made row at the new row;
//! the shared Tasks database is the usual target.
//! Templates are plugin records of org.key.databases (collection `templates`).
use super::{DatabaseOp, Schema, rank_between};
use crate::plugin_data::{NoUpgrader, RecordWrite};
use crate::{Result, Store, e, new_id, now_ms};
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json};

pub const TEMPLATES: &str = "templates";

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplateRow {
    #[serde(default)]
    pub cells: Map<String, Json>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Template {
    #[serde(default)]
    pub id: String,
    pub name: String,
    /// The database the rows go into.
    pub database: String,
    /// A relation column of that database that points each made row at the new row.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub relation: Option<String>,
    #[serde(default)]
    pub rows: Vec<TemplateRow>,
    #[serde(default)]
    pub revision: u64,
}

/// A template as stored, read inside a transaction.
pub(crate) fn read_template(db: &Connection, id: &str) -> Result<Option<Template>> {
    let found: Option<(String, i64)> = db
        .query_row("SELECT data,revision FROM plugin_records WHERE plugin_id='org.key.databases' AND collection='templates' AND id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()
        .map_err(e)?;
    found.map(|(data, revision)| Ok(Template { id: id.into(), revision: revision as u64, ..serde_json::from_str(&data).map_err(e)? })).transpose()
}

fn schema_of(db: &Connection, database: &str) -> Result<Option<(Schema, i64)>> {
    let found: Option<(String, i64)> = db.query_row("SELECT schema,revision FROM db_databases WHERE id=?1", [database], |r| Ok((r.get(0)?, r.get(1)?))).optional().map_err(e)?;
    found.map(|(text, revision)| Ok((serde_json::from_str(&text).map_err(e)?, revision))).transpose()
}

/// Checks a template against its database: its cells name columns there, and its relation
/// column is a relation.
pub(crate) fn check_template(db: &Connection, template: &Template) -> Result<()> {
    if template.name.trim().is_empty() {
        return Err("A template needs a name".into());
    }
    if template.rows.is_empty() || template.rows.len() > 200 {
        return Err("A template makes 1 to 200 rows".into());
    }
    let (schema, _) = schema_of(db, &template.database)?.ok_or("The template's database does not exist")?;
    if let Some(relation) = &template.relation
        && !schema.columns.iter().any(|c| c.id == *relation && c.kind == "relation")
    {
        return Err("The template's link column is not a relation of its database".into());
    }
    for row in &template.rows {
        if let Some(unknown) = row.cells.keys().find(|k| !schema.columns.iter().any(|c| c.id == **k)) {
            return Err(format!("The template names a column its database does not have: {unknown}"));
        }
    }
    Ok(())
}

/// The day a `{{today±N}}` placeholder names, as `YYYY-MM-DD` (UTC days).
fn day(text: &str, today: i64) -> Option<String> {
    let rest = text.strip_prefix("today")?;
    let offset: i64 = if rest.is_empty() { 0 } else { rest.trim().parse().ok()? };
    Some(super::column_types::civil_date(today + offset))
}

/// A placeholder's text for the new row, or `None` when it is not one.
fn placeholder(name: &str, parent: &Map<String, Json>, title_column: &str, today: i64) -> Option<String> {
    let name = name.trim();
    if let Some(date) = day(name, today) {
        return Some(date);
    }
    let column = name.strip_prefix("parent.")?;
    let column = if column == "title" { title_column } else { column };
    Some(match parent.get(column) {
        Some(Json::String(s)) => s.clone(),
        Some(Json::Null) | None => String::new(),
        Some(other) => other.to_string(),
    })
}

/// A template cell for one new row: placeholders in strings (and lists of strings) filled.
pub fn fill(value: &Json, parent: &Map<String, Json>, title_column: &str, today: i64) -> Json {
    match value {
        Json::String(text) => {
            let mut out = String::new();
            let mut rest = text.as_str();
            while let Some(start) = rest.find("{{") {
                let Some(end) = rest[start..].find("}}") else { break };
                let inner = &rest[start + 2..start + end];
                match placeholder(inner, parent, title_column, today) {
                    Some(filled) => {
                        out.push_str(&rest[..start]);
                        out.push_str(&filled);
                    }
                    None => out.push_str(&rest[..start + end + 2]),
                }
                rest = &rest[start + end + 2..];
            }
            out.push_str(rest);
            Json::String(out)
        }
        Json::Array(items) => Json::Array(items.iter().map(|v| fill(v, parent, title_column, today)).collect()),
        other => other.clone(),
    }
}

/// The rows a template makes for a new row of `source`: (target database, its revision, the
/// AddRow ops with ids made here). Empty cells are left out.
pub(crate) fn ops_for(db: &Connection, template_id: &str, source: &str, source_schema: &Schema, row_id: &str, parent: &Map<String, Json>) -> Result<Option<(String, i64, Vec<DatabaseOp>)>> {
    let Some(template) = read_template(db, template_id)? else { return Ok(None) };
    let Some((schema, revision)) = schema_of(db, &template.database)? else { return Ok(None) };
    let today = now_ms().div_euclid(86_400_000);
    let mut last: Option<String> = db.query_row("SELECT max(rank) FROM db_rows WHERE database_id=?1", [&template.database], |r| r.get(0)).map_err(e)?;
    let mut ops = Vec::new();
    for row in &template.rows {
        let mut cells = Map::new();
        for (column, value) in &row.cells {
            let Some(col) = schema.columns.iter().find(|c| c.id == *column) else { continue };
            let filled = fill(value, parent, &source_schema.title_column, today);
            // A value its column cannot hold (a placeholder that is not a date in a date cell)
            // is left out, so the new row is never refused for its template.
            let fits = super::column_type(&col.kind).is_some_and(|t| t.editable() && t.valid(&filled, &col.config));
            if fits && !(filled.is_null() || filled == Json::String(String::new())) {
                cells.insert(column.clone(), filled);
            }
        }
        if let Some(relation) = &template.relation
            && schema.columns.iter().any(|c| c.id == *relation && c.kind == "relation")
        {
            cells.insert(relation.clone(), serde_json::json!([{ "kind": "record", "id": source, "anchor": format!("row:{row_id}") }]));
        }
        let rank = rank_between(last.as_deref(), None)?;
        last = Some(rank.clone());
        ops.push(DatabaseOp::AddRow { row_id: Some(new_id()), rank, subject: None, cells, body: String::new(), parent_id: None });
    }
    Ok(Some((template.database, revision, ops)))
}

/// The templates, and the rule that runs one for each new row of a database.
pub struct Templates<'a>(pub &'a Store);

impl Templates<'_> {
    pub fn list(&self) -> Result<Vec<Template>> {
        super::tasks::declare(self.0)?;
        let mut out = Vec::new();
        let mut cursor: Option<String> = None;
        loop {
            let page = self.0.list_plugin_records(&super::tasks::plugin(), TEMPLATES, None, Some(200), cursor.as_deref(), &NoUpgrader)?;
            out.extend(page.records.into_iter().filter_map(|r| serde_json::from_value::<Template>(r.data).ok().map(|t| Template { id: r.id, revision: r.revision, ..t })));
            match page.cursor {
                Some(next) => cursor = Some(next),
                None => break,
            }
        }
        out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()).then(a.id.cmp(&b.id)));
        Ok(out)
    }

    pub fn get(&self, id: &str) -> Result<Option<Template>> {
        super::tasks::declare(self.0)?;
        read_template(&*self.0.read()?, id)
    }

    /// Creates a template (no id) or updates one (give the revision it was read at).
    pub fn save(&self, template: &Template, expected_revision: Option<u64>) -> Result<Template> {
        check_template(&*self.0.read()?, template)?;
        super::tasks::declare(self.0)?;
        let mut data = serde_json::to_value(template).map_err(e)?;
        if let Some(object) = data.as_object_mut() {
            object.remove("id");
            object.remove("revision");
        }
        let write = RecordWrite { collection: TEMPLATES.into(), id: (!template.id.is_empty()).then(|| template.id.clone()), item: None, data, expected_revision };
        let (id, _) = self.0.put_plugin_record(&super::tasks::plugin(), &write, true)?;
        self.get(&id)?.ok_or_else(|| "The template was not saved".into())
    }

    /// Deletes a template no database's rule runs.
    pub fn delete(&self, id: &str) -> Result<bool> {
        let used: i64 = self.0.read()?.query_row("SELECT count(*) FROM db_databases WHERE json_extract(schema,'$.addTemplate')=?1", [id], |r| r.get(0)).map_err(e)?;
        if used > 0 {
            return Err(format!("{used} database(s) make this template for new rows: change them first"));
        }
        super::tasks::declare(self.0)?;
        self.0.delete_plugin_record(&super::tasks::plugin(), TEMPLATES, id, None, true)
    }
}
