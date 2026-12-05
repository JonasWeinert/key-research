//! Plugin fields in keyword search: the text of a queryable field declared `searchable` goes
//! into the source's `plugins` column of `sources_fts` (and its stems), written by
//! `refresh_fts`. Kept current one source at a time: a write refreshes only the sources it
//! touched; a declaration that turns `searchable` on or off, an uninstall or an undo refreshes
//! only the sources holding those fields. Nothing here rebuilds the whole index.
use super::{Declaration, PluginId, installed};
use crate::{Result, e, refresh_fts};
use rusqlite::{Connection, params_from_iter, types::Value};
use std::collections::BTreeSet;

/// The fields a declaration feeds into search.
pub(crate) fn searchable_fields(declaration: &Declaration) -> BTreeSet<String> {
    declaration.item_fields.iter().flat_map(|f| f.queryable.iter()).filter(|q| q.searchable).map(|q| q.field.clone()).collect()
}

/// The searchable fields of a plugin as search reads them now: none unless it is active.
pub(crate) fn indexed_fields(db: &Connection, plugin: &PluginId) -> Result<BTreeSet<String>> {
    Ok(match installed(db, plugin)? {
        Some(i) if i.state == "active" => searchable_fields(&i.declaration),
        _ => BTreeSet::new(),
    })
}

/// Rewrites the search rows of these sources (ids of other kinds are passed over).
pub(crate) fn refresh_sources<'a>(db: &Connection, ids: impl IntoIterator<Item = &'a str>) -> Result<()> {
    let ids: BTreeSet<&str> = ids.into_iter().collect();
    let mut exists = db.prepare_cached("SELECT EXISTS(SELECT 1 FROM sources WHERE id = ?)").map_err(e)?;
    for id in ids {
        if exists.query_row([id], |r| r.get::<_, bool>(0)).map_err(e)? {
            refresh_fts(db, id)?;
        }
    }
    Ok(())
}

/// Rewrites the search rows of the sources that hold any of these fields of a plugin.
pub(crate) fn refresh_fields(db: &Connection, plugin: &str, fields: &BTreeSet<String>) -> Result<()> {
    if fields.is_empty() {
        return Ok(());
    }
    let marks = vec!["?"; fields.len()].join(", ");
    let ids: Vec<String> = {
        let mut statement = db
            .prepare(&format!("SELECT DISTINCT pf.item_id FROM plugin_fields pf JOIN sources s ON s.id = pf.item_id WHERE pf.plugin_id = ? AND pf.field IN ({marks})"))
            .map_err(e)?;
        let mut values = vec![Value::Text(plugin.into())];
        values.extend(fields.iter().map(|f| Value::Text(f.clone())));
        let rows = statement.query_map(params_from_iter(values), |r| r.get(0)).map_err(e)?;
        rows.collect::<std::result::Result<_, _>>().map_err(e)?
    };
    for id in &ids {
        refresh_fts(db, id)?;
    }
    Ok(())
}

/// A plugin's searchable fields changed (a new declaration, an uninstall, an undo): the
/// sources holding a field that went in or out of search are rewritten.
pub(crate) fn refresh_changed(db: &Connection, plugin: &str, before: &BTreeSet<String>, after: &BTreeSet<String>) -> Result<()> {
    let changed: BTreeSet<String> = before.symmetric_difference(after).cloned().collect();
    refresh_fields(db, plugin, &changed)
}

/// Undo or redo put plugin field rows back: their sources are rewritten when the field is
/// searchable.
pub(crate) fn after_field_rows(db: &Connection, rows: &[(String, String, String)]) -> Result<()> {
    let mut cache: std::collections::BTreeMap<String, BTreeSet<String>> = Default::default();
    let mut ids = Vec::new();
    for (plugin, field, item) in rows {
        if !cache.contains_key(plugin) {
            let fields = match PluginId::new(plugin.clone()) {
                Ok(id) => indexed_fields(db, &id)?,
                Err(_) => BTreeSet::new(),
            };
            cache.insert(plugin.clone(), fields);
        }
        if cache[plugin].contains(field) {
            ids.push(item.as_str());
        }
    }
    refresh_sources(db, ids)
}

/// Libraries from before plugin fields were searchable: `sources_fts` gains its `plugins`
/// column (copied over row by row in SQL, no re-reading of sources) and the sources' stems
/// are refilled in the background (`Store::backfill_stems`). Runs once.
pub(crate) fn ensure_schema(db: &Connection) -> Result<()> {
    let has: bool = db.query_row("SELECT count(*) > 0 FROM pragma_table_info('sources_fts') WHERE name = 'plugins'", [], |r| r.get(0)).map_err(e)?;
    if has {
        return Ok(());
    }
    let tx = db.unchecked_transaction().map_err(e)?;
    tx.execute_batch(
        "DROP TABLE IF EXISTS sources_fts_next;
         CREATE VIRTUAL TABLE sources_fts_next USING fts5(
           title, creators, container, abstract, tags, notes, identifiers, plugins,
           tokenize='unicode61 remove_diacritics 2'
         );
         INSERT INTO sources_fts_next(rowid, title, creators, container, abstract, tags, notes, identifiers, plugins)
           SELECT rowid, title, creators, container, abstract, tags, notes, identifiers, '' FROM sources_fts;
         DROP TABLE sources_fts;
         ALTER TABLE sources_fts_next RENAME TO sources_fts;
         DROP TABLE IF EXISTS sources_stem;
         CREATE VIRTUAL TABLE sources_stem USING fts5(title, creators, container, abstract, tags, notes, identifiers, plugins, content='', contentless_delete=1, tokenize='unicode61 remove_diacritics 2');",
    )
    .map_err(e)?;
    let any: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM sources)", [], |r| r.get(0)).map_err(e)?;
    if any {
        crate::stem::restem_sources(&tx)?;
    }
    tx.commit().map_err(e)
}
