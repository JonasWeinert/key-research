use super::*;
use crate::LinkInput;
use rusqlite::Connection;

pub(super) fn sync_row(
    db: &Connection,
    database_id: &str,
    row_id: &str,
    schema: &Schema,
    subject: Option<&ItemRef>,
    cells: &Map<String, Json>,
) -> Result<()> {
    let from = ItemRef::new("record", database_id, Some(&format!("row:{row_id}")));
    let mut links = Vec::new();
    let mut owner_parts: Vec<Option<String>> = Vec::new();
    if let Some(subject) = subject {
        links.push(LinkInput {
            from: from.clone(),
            to: subject.clone(),
            label: Some("Subject".into()),
            context: None,
        });
        owner_parts.push(None);
    }
    for col in schema.columns.iter().filter(|c| c.kind == "relation") {
        if let Some(values) = cells.get(&col.id).and_then(Json::as_array) {
            for value in values {
                let to: ItemRef = serde_json::from_value(value.clone()).map_err(e)?;
                links.push(LinkInput {
                    from: from.clone(),
                    to,
                    label: None,
                    context: None,
                });
                owner_parts.push(Some(format!("{database_id}/{}", col.id)));
            }
        }
    }
    if let Some(Json::Object(attached)) = cells.get(CELL_LINKS) {
        for (column, values) in attached {
            if !schema.columns.iter().any(|c| c.id == *column) {
                continue;
            }
            for value in values.as_array().into_iter().flatten() {
                let Ok(to) = serde_json::from_value::<ItemRef>(value.clone()) else { continue };
                links.push(LinkInput { from: from.clone(), to, label: None, context: None });
                owner_parts.push(Some(format!("{database_id}/{column}")));
            }
        }
    }
    crate::links::write_links(db, &ItemRef::new("row", row_id, None), &links)?;
    let parts = serde_json::to_string(&owner_parts).map_err(e)?;
    db.prepare_cached("UPDATE links SET owner_part=json_extract(?2, '$[' || seq || ']') WHERE owner_kind='row' AND owner_id=?1 AND owner_part IS NOT json_extract(?2, '$[' || seq || ']')").map_err(e)?
        .execute(params![row_id, parts]).map_err(e)?;
    Ok(())
}

/// `sync_row` for a row whose only change is `added` refs at the end of relation `column`, when
/// those links come last in the row's links (no later relation holds any, no links on other
/// columns) and the row's links are as `sync_row` wrote them. Writes just the new links and
/// answers true; answers false (writing nothing) when it can't tell, for `sync_row` to do.
pub(super) fn append_row_links(
    db: &Connection,
    database_id: &str,
    row_id: &str,
    schema: &Schema,
    subject: Option<&ItemRef>,
    cells: &Map<String, Json>,
    column: &str,
    added: &[ItemRef],
) -> Result<bool> {
    if added.is_empty() {
        return Ok(true);
    }
    if cells.get(CELL_LINKS).is_some_and(|v| v.as_object().is_some_and(|m| !m.is_empty())) {
        return Ok(false);
    }
    let len = |id: &str| cells.get(id).and_then(Json::as_array).map_or(0, Vec::len);
    let relations: Vec<&Column> = schema.columns.iter().filter(|c| c.kind == "relation").collect();
    let Some(at) = relations.iter().position(|c| c.id == column) else { return Ok(false) };
    if relations[at + 1..].iter().any(|c| len(&c.id) > 0) {
        return Ok(false);
    }
    let before = usize::from(subject.is_some()) + relations.iter().map(|c| len(&c.id)).sum::<usize>() - added.len();
    let (count, last): (i64, Option<i64>) = db
        .prepare_cached("SELECT count(*), max(seq) FROM links WHERE owner_kind='row' AND owner_id=?1")
        .map_err(e)?
        .query_row([row_id], |r| Ok((r.get(0)?, r.get(1)?)))
        .map_err(e)?;
    if count != before as i64 || last.map_or(0, |n| n + 1) != before as i64 {
        return Ok(false);
    }
    let from = ItemRef::new("record", database_id, Some(&format!("row:{row_id}")));
    let links: Vec<LinkInput> = added.iter().map(|to| LinkInput { from: from.clone(), to: to.clone(), label: None, context: None }).collect();
    crate::links::append_links(db, &ItemRef::new("row", row_id, None), before, &links, Some(&format!("{database_id}/{column}")))?;
    Ok(true)
}

pub(super) fn delete_row_links(db: &Connection, database_id: &str, row_id: &str) -> Result<()> {
    delete_row_links_set(db, database_id, &serde_json::to_string(&[row_id]).map_err(e)?)
}

/// A subtree is one set operation; per-row prepare/execute work dominates large deletes.
pub(super) fn delete_row_links_set(db: &Connection, database_id: &str, ids_json: &str) -> Result<()> {
    db.execute("DELETE FROM links WHERE owner_kind='row' AND owner_id IN (SELECT value FROM json_each(?1))", [ids_json]).map_err(e)?;
    db.execute("UPDATE links SET broken_at=?3 WHERE to_kind='record' AND to_id=?1 AND to_anchor IN (SELECT 'row:' || value FROM json_each(?2)) AND broken_at IS NULL", params![database_id, ids_json, now_ms()]).map_err(e)?;
    Ok(())
}

pub(super) fn refs_in_row(row: &SnapshotRow, schema: &Schema) -> Vec<ItemRef> {
    let mut refs = row.subject.iter().cloned().collect::<Vec<_>>();
    for id in ["$parent", "$subitems"] {
        if let Some(values) = row.cells.get(id).and_then(|v| v.as_array().or_else(|| v.get("refs").and_then(Json::as_array))) {
            refs.extend(values.iter().filter_map(|v| serde_json::from_value(v.clone()).ok()));
        }
    }
    for col in schema.columns.iter().filter(|c| c.kind == "relation") {
        if let Some(values) = row.cells.get(&col.id).and_then(|v| v.as_array().or_else(|| v.get("refs").and_then(Json::as_array))) {
            refs.extend(
                values
                    .iter()
                    .filter_map(|v| serde_json::from_value(v.clone()).ok()),
            );
        }
    }
    if let Some(Json::Object(attached)) = row.cells.get(CELL_LINKS) {
        for values in attached.values() {
            refs.extend(values.as_array().into_iter().flatten().filter_map(|v| serde_json::from_value(v.clone()).ok()));
        }
    }
    refs
}

/// Read source fields for all bound rows in a single query; lookup values only live in memory.
pub(super) fn fill_lookups(
    db: &Connection,
    schema: &Schema,
    rows: &mut [SnapshotRow],
) -> Result<()> {
    fill_plugin_fields(db, schema, rows)?;
    let columns: Vec<_> = schema
        .columns
        .iter()
        .filter(|c| c.kind == "lookup")
        .collect();
    if columns.is_empty() {
        return Ok(());
    }
    let ids: Vec<_> = rows
        .iter()
        .filter_map(|r| r.subject.as_ref())
        .filter(|s| s.kind == "source")
        .map(|s| &s.id)
        .collect();
    let mut statement = db.prepare("SELECT * FROM sources WHERE id IN (SELECT value FROM json_each(?1)) AND trashed_at IS NULL").map_err(e)?;
    let names: Vec<String> = statement
        .column_names()
        .iter()
        .map(|s| s.to_string())
        .collect();
    let mut query = statement
        .query([serde_json::to_string(&ids).map_err(e)?])
        .map_err(e)?;
    let mut subjects = std::collections::HashMap::new();
    while let Some(row) = query.next().map_err(e)? {
        let id: String = row.get("id").map_err(e)?;
        let mut fields = Map::new();
        for (key, sql) in crate::TEXT_FIELDS.iter().chain(crate::NUMBER_FIELDS.iter()) {
            if let Some(i) = names.iter().position(|n| n == sql) {
                let value = match row.get_ref(i).map_err(e)? {
                    rusqlite::types::ValueRef::Null => Json::Null,
                    rusqlite::types::ValueRef::Integer(n) => Json::from(n),
                    rusqlite::types::ValueRef::Real(n) => Json::from(n),
                    rusqlite::types::ValueRef::Text(s) => {
                        Json::String(String::from_utf8_lossy(s).into())
                    }
                    rusqlite::types::ValueRef::Blob(_) => Json::Null,
                };
                fields.insert((*key).into(), value);
            }
        }
        for key in ["creators", "properties", "tags"] {
            let text: String = row.get(key).map_err(e)?;
            fields.insert(key.into(), serde_json::from_str(&text).map_err(e)?);
        }
        fields.insert("kind".into(), Json::String(row.get("kind").map_err(e)?));
        subjects.insert(("source".to_string(), id), fields);
    }
    drop(query);
    drop(statement);
    let note_ids: Vec<_> = rows
        .iter()
        .filter_map(|r| r.subject.as_ref())
        .filter(|s| s.kind == "note")
        .map(|s| &s.id)
        .collect();
    if !note_ids.is_empty() {
        let mut statement=db.prepare("SELECT id,title,fields,properties FROM notes WHERE id IN (SELECT value FROM json_each(?))").map_err(e)?;
        let mut query = statement
            .query([serde_json::to_string(&note_ids).map_err(e)?])
            .map_err(e)?;
        while let Some(row) = query.next().map_err(e)? {
            let id: String = row.get(0).map_err(e)?;
            let title: String = row.get(1).map_err(e)?;
            let fields_text: String = row.get(2).map_err(e)?;
            let properties: String = row.get(3).map_err(e)?;
            let mut fields: Map<String, Json> = serde_json::from_str(&fields_text).map_err(e)?;
            fields.insert("title".into(), Json::String(title));
            fields.insert(
                "properties".into(),
                serde_json::from_str(&properties).map_err(e)?,
            );
            subjects.insert(("note".to_string(), id), fields);
        }
    }
    let canvas_ids: Vec<_> = rows
        .iter()
        .filter_map(|r| r.subject.as_ref())
        .filter(|s| s.kind == "canvas")
        .map(|s| &s.id)
        .collect();
    if !canvas_ids.is_empty() {
        let mut statement = db
            .prepare("SELECT id,title FROM canvases WHERE id IN (SELECT value FROM json_each(?))")
            .map_err(e)?;
        let mut query = statement
            .query([serde_json::to_string(&canvas_ids).map_err(e)?])
            .map_err(e)?;
        while let Some(row) = query.next().map_err(e)? {
            let id: String = row.get(0).map_err(e)?;
            let title: String = row.get(1).map_err(e)?;
            let mut fields = Map::new();
            fields.insert("title".into(), Json::String(title));
            subjects.insert(("canvas".to_string(), id), fields);
        }
    }
    // The other store-owned subjects expose their columns by camelCase name.
    for (kind, table) in [
        ("person", "people"),
        ("venue", "venues"),
        ("topic", "topics"),
        ("file", "linked_files"),
    ] {
        let ids: Vec<_> = rows
            .iter()
            .filter_map(|r| r.subject.as_ref())
            .filter(|s| s.kind == kind)
            .map(|s| &s.id)
            .collect();
        if ids.is_empty() {
            continue;
        }
        let present = if kind == "file" {
            " AND missing_at IS NULL"
        } else {
            ""
        };
        let mut statement = db
            .prepare(&format!(
                "SELECT * FROM {table} WHERE id IN (SELECT value FROM json_each(?)){present}"
            ))
            .map_err(e)?;
        let names: Vec<String> = statement
            .column_names()
            .iter()
            .map(|n| n.to_string())
            .collect();
        let mut query = statement
            .query([serde_json::to_string(&ids).map_err(e)?])
            .map_err(e)?;
        while let Some(row) = query.next().map_err(e)? {
            let id: String = row.get("id").map_err(e)?;
            let mut fields = Map::new();
            for (i, name) in names.iter().enumerate() {
                let mut key = String::new();
                let mut upper = false;
                for ch in name.chars() {
                    if ch == '_' {
                        upper = true;
                    } else if upper {
                        key.extend(ch.to_uppercase());
                        upper = false;
                    } else {
                        key.push(ch);
                    }
                }
                let value = match row.get_ref(i).map_err(e)? {
                    rusqlite::types::ValueRef::Null => Json::Null,
                    rusqlite::types::ValueRef::Integer(n) => Json::from(n),
                    rusqlite::types::ValueRef::Real(n) => Json::from(n),
                    rusqlite::types::ValueRef::Text(s) => {
                        Json::String(String::from_utf8_lossy(s).into())
                    }
                    rusqlite::types::ValueRef::Blob(_) => continue,
                };
                fields.insert(key, value);
            }
            subjects.insert((kind.to_string(), id), fields);
        }
    }
    for row in rows {
        let Some(subject) = row.subject.as_ref() else {
            continue;
        };
        let Some(fields) = subjects.get(&(subject.kind.clone(), subject.id.clone())) else {
            continue;
        };
        for col in &columns {
            let value = if let Some(property) = col.config.get("property").and_then(Json::as_str) {
                fields.get("properties").and_then(|p| p.get(property))
            } else {
                col.config
                    .get("field")
                    .and_then(Json::as_str)
                    .and_then(|field| fields.get(field))
            };
            if let Some(value) = value {
                row.cells.insert(col.id.clone(), value.clone());
            }
        }
    }
    Ok(())
}

/// Plugin field columns: each row's subject's value of the named plugin field, read for all
/// rows in one query per column. Kept while the plugin is off (dormant); gone once deleted.
fn fill_plugin_fields(db: &Connection, schema: &Schema, rows: &mut [SnapshotRow]) -> Result<()> {
    let columns: Vec<(&Column, crate::plugin_data::PluginId, String)> = schema
        .columns
        .iter()
        .filter(|c| c.kind == "pluginField")
        .filter_map(|c| {
            let (plugin, field) = crate::plugin_data::query::split_key(c.config.get("key")?.as_str()?)?;
            Some((c, plugin, field))
        })
        .collect();
    if columns.is_empty() {
        return Ok(());
    }
    let ids: Vec<&str> = rows.iter().filter_map(|r| r.subject.as_ref()).map(|s| s.id.as_str()).collect();
    if ids.is_empty() {
        return Ok(());
    }
    let ids = serde_json::to_string(&ids).map_err(e)?;
    let mut statement = db
        .prepare_cached(
            "SELECT pf.item_id, pf.data FROM plugin_fields pf JOIN plugin_data_plugins p ON p.plugin_id = pf.plugin_id AND p.state != 'deleted'
             WHERE pf.plugin_id = ?1 AND pf.field = ?2 AND pf.item_id IN (SELECT value FROM json_each(?3))",
        )
        .map_err(e)?;
    for (column, plugin, field) in columns {
        let mut values = std::collections::HashMap::new();
        let mut query = statement.query(rusqlite::params![plugin.as_str(), field, ids]).map_err(e)?;
        while let Some(row) = query.next().map_err(e)? {
            let item: String = row.get(0).map_err(e)?;
            let data: String = row.get(1).map_err(e)?;
            values.insert(item, serde_json::from_str::<Json>(&data).map_err(e)?);
        }
        for row in rows.iter_mut() {
            match row.subject.as_ref().and_then(|s| values.get(&s.id)) {
                Some(value) => {
                    row.cells.insert(column.id.clone(), value.clone());
                }
                None => {
                    row.cells.remove(&column.id);
                }
            }
        }
    }
    Ok(())
}
