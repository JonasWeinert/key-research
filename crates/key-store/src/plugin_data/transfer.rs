//! Plugin data leaving and entering the library: the JSON bundle that the library backup,
//! the uninstall sheet's export and Key's own export formats carry. Cache data never leaves
//! the device. Records keep their version, so an older bundle is upgraded lazily as usual.
use super::{Declaration, PluginId, Scope, installed};
use crate::links::ItemRef;
use crate::{Result, Store, e, now_ms};
use rusqlite::{OptionalExtension, params, params_from_iter, types::Value};
use serde::{Deserialize, Serialize};
use serde_json::Value as Json;
use std::collections::HashMap;

pub const BUNDLE_FORMAT: &str = "key.pluginData";
pub const BUNDLE_VERSION: u32 = 1;

/// What to export: some plugins (all when `None`) and their item data for some items (all
/// when `None`). With `items` given, only item data is included: the plugin's own records
/// belong to the whole library, not to a selection.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleScope {
    #[serde(default)]
    pub plugins: Option<Vec<PluginId>>,
    #[serde(default)]
    pub items: Option<Vec<String>>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bundle {
    pub format: String,
    pub version: u32,
    pub exported_at: i64,
    pub plugins: Vec<BundlePlugin>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BundlePlugin {
    pub plugin: String,
    /// active | dormant: an import keeps a plugin that is not installed dormant.
    pub state: String,
    pub declaration: Declaration,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub fields: Vec<BundleField>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub records: Vec<BundleRecord>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleField {
    pub item: ItemRef,
    pub field: String,
    pub v: u32,
    pub data: Json,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleRecord {
    pub collection: String,
    pub id: String,
    pub scope: Scope,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub item: Option<ItemRef>,
    pub v: u32,
    pub data: Json,
}

/// What an import did. Data for items not in this library is skipped, as is cache data.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub plugins: usize,
    pub fields: usize,
    pub records: usize,
    pub skipped: usize,
}

impl Store {
    /// The plugin data of a scope as a bundle (never cache, never deleted plugins).
    pub fn export_plugin_data(&self, scope: &BundleScope) -> Result<Bundle> {
        let db = self.read()?;
        let all: Vec<(String, String, String)> = {
            let mut statement = db.prepare("SELECT plugin_id, state, declaration FROM plugin_data_plugins WHERE state <> 'deleted' ORDER BY plugin_id").map_err(e)?;
            let rows = statement.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).map_err(e)?;
            rows.collect::<std::result::Result<_, _>>().map_err(e)?
        };
        let items: Option<Vec<Value>> = scope.items.as_ref().map(|ids| ids.iter().map(|i| Value::Text(i.clone())).collect());
        let mut plugins = Vec::new();
        for (plugin, state, declaration) in all {
            if scope.plugins.as_ref().is_some_and(|wanted| !wanted.iter().any(|p| p.as_str() == plugin)) {
                continue;
            }
            let mut fields = Vec::new();
            let mut records = Vec::new();
            let chunks: Vec<Option<&[Value]>> = match &items {
                Some(ids) => ids.chunks(500).map(Some).collect(),
                None => vec![None],
            };
            for chunk in chunks {
                let (filter, mut values) = match chunk {
                    Some(ids) => (format!(" AND item_id IN ({})", vec!["?"; ids.len()].join(", ")), ids.to_vec()),
                    None => (String::new(), vec![]),
                };
                values.insert(0, Value::Text(plugin.clone()));
                let mut statement = db.prepare(&format!("SELECT item_kind, item_id, field, v, data FROM plugin_fields WHERE plugin_id = ?{filter} ORDER BY item_id, field")).map_err(e)?;
                let rows = statement
                    .query_map(params_from_iter(values.iter()), |r| {
                        Ok(BundleField { item: ItemRef { kind: r.get(0)?, id: r.get(1)?, anchor: None }, field: r.get(2)?, v: r.get(3)?, data: Json::String(r.get(4)?) })
                    })
                    .map_err(e)?;
                for row in rows {
                    let mut field = row.map_err(e)?;
                    field.data = serde_json::from_str(field.data.as_str().unwrap_or("null")).map_err(e)?;
                    fields.push(field);
                }
                let only_items = if chunk.is_some() { " AND scope = 'item'" } else { "" };
                let mut statement = db
                    .prepare(&format!("SELECT collection, id, scope, item_kind, item_id, v, data FROM plugin_records WHERE plugin_id = ? AND scope <> 'cache'{only_items}{filter} ORDER BY collection, id"))
                    .map_err(e)?;
                let rows = statement
                    .query_map(params_from_iter(values.iter()), |r| {
                        Ok(BundleRecord {
                            collection: r.get(0)?,
                            id: r.get(1)?,
                            scope: Scope::parse(&r.get::<_, String>(2)?),
                            item: super::item_ref(r.get(3)?, r.get(4)?),
                            v: r.get(5)?,
                            data: Json::String(r.get(6)?),
                        })
                    })
                    .map_err(e)?;
                for row in rows {
                    let mut record = row.map_err(e)?;
                    record.data = serde_json::from_str(record.data.as_str().unwrap_or("null")).map_err(e)?;
                    records.push(record);
                }
            }
            if scope.items.is_some() && fields.is_empty() && records.is_empty() {
                continue;
            }
            plugins.push(BundlePlugin { plugin, state, declaration: serde_json::from_str(&declaration).map_err(e)?, fields, records });
        }
        Ok(Bundle { format: BUNDLE_FORMAT.into(), version: BUNDLE_VERSION, exported_at: now_ms(), plugins })
    }

    /// The plugin data of some items, by item id, for an export format that carries it per
    /// entry (CSL-JSON's `custom`): `{ plugin: { fields: {field: value}, records: [...] } }`.
    pub fn plugin_data_by_item(&self, ids: &[String]) -> Result<HashMap<String, Json>> {
        let bundle = self.export_plugin_data(&BundleScope { plugins: None, items: Some(ids.to_vec()) })?;
        let mut out: HashMap<String, serde_json::Map<String, Json>> = HashMap::new();
        for plugin in bundle.plugins {
            let mut per_item: HashMap<String, (serde_json::Map<String, Json>, Vec<Json>)> = HashMap::new();
            for field in plugin.fields {
                per_item.entry(field.item.id.clone()).or_default().0.insert(field.field, serde_json::json!({"v": field.v, "data": field.data}));
            }
            for record in plugin.records {
                let Some(item) = record.item.clone() else { continue };
                per_item.entry(item.id).or_default().1.push(serde_json::json!({"collection": record.collection, "id": record.id, "v": record.v, "data": record.data}));
            }
            for (item, (fields, records)) in per_item {
                let mut entry = serde_json::Map::new();
                if !fields.is_empty() {
                    entry.insert("fields".into(), Json::Object(fields));
                }
                if !records.is_empty() {
                    entry.insert("records".into(), Json::Array(records));
                }
                out.entry(item).or_default().insert(plugin.plugin.clone(), Json::Object(entry));
            }
        }
        Ok(out.into_iter().map(|(k, v)| (k, Json::Object(v))).collect())
    }

    /// Takes in one source's plugin data in the shape `plugin_data_by_item` gives it (an
    /// imported CSL-JSON entry's `custom.keyPluginData`). A plugin not installed here is kept
    /// dormant, with a placeholder declaration its install replaces.
    pub fn import_item_plugin_data(&self, item_id: &str, data: &Json) -> Result<ImportReport> {
        let item = ItemRef { kind: "source".into(), id: item_id.into(), anchor: None };
        let object = data.as_object().ok_or("Plugin data should be an object by plugin id")?;
        let mut plugins = Vec::new();
        for (plugin, entry) in object {
            let number = |value: &Json| value.get("v").and_then(Json::as_u64).unwrap_or(1).max(1) as u32;
            let fields: Vec<BundleField> = entry
                .get("fields")
                .and_then(Json::as_object)
                .into_iter()
                .flatten()
                .map(|(field, value)| BundleField { item: item.clone(), field: field.clone(), v: number(value), data: value.get("data").cloned().unwrap_or(Json::Null) })
                .collect();
            let records: Vec<BundleRecord> = entry
                .get("records")
                .and_then(Json::as_array)
                .into_iter()
                .flatten()
                .filter_map(|value| {
                    Some(BundleRecord {
                        collection: value.get("collection")?.as_str()?.into(),
                        id: value.get("id")?.as_str()?.into(),
                        scope: Scope::Item,
                        item: Some(item.clone()),
                        v: number(value),
                        data: value.get("data").cloned().unwrap_or(Json::Null),
                    })
                })
                .collect();
            let version = fields.iter().map(|f| f.v).chain(records.iter().map(|r| r.v)).max().unwrap_or(1);
            let declaration = Declaration { version, upgrade: (version > 1).then(|| "upgrade".into()), ..Default::default() };
            plugins.push(BundlePlugin { plugin: plugin.clone(), state: "dormant".into(), declaration, fields, records });
        }
        self.import_plugin_data(&Bundle { format: BUNDLE_FORMAT.into(), version: BUNDLE_VERSION, exported_at: now_ms(), plugins }, &HashMap::new())
    }

    /// Takes a bundle in. `item_ids` maps the bundle's item ids to this library's (an
    /// import that created new sources); unmapped ids are used as they are. A plugin that
    /// is not installed here is kept dormant with its declaration until it is installed.
    /// Imported values replace what is stored; their revision moves on.
    pub fn import_plugin_data(&self, bundle: &Bundle, item_ids: &HashMap<String, String>) -> Result<ImportReport> {
        if bundle.format != BUNDLE_FORMAT || bundle.version > BUNDLE_VERSION {
            return Err("Not a Key plugin data file this version can read".into());
        }
        let db = self.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let mut report = ImportReport::default();
        let now = now_ms();
        for entry in &bundle.plugins {
            let plugin = PluginId::new(entry.plugin.clone())?;
            entry.declaration.validate()?;
            match installed(&tx, &plugin)? {
                Some(i) if i.state == "deleted" => super::purge_plugin(&tx, plugin.as_str())?,
                Some(_) => {}
                None => {}
            }
            if installed(&tx, &plugin)?.is_none() {
                tx.execute(
                    "INSERT INTO plugin_data_plugins(plugin_id, version, declaration, state, updated_at) VALUES (?1, ?2, ?3, 'dormant', ?4)",
                    params![plugin.as_str(), entry.declaration.version, serde_json::to_string(&entry.declaration).map_err(e)?, now],
                )
                .map_err(e)?;
            }
            report.plugins += 1;
            let map = |item: &ItemRef| -> Result<Option<ItemRef>> {
                let id = item_ids.get(&item.id).cloned().unwrap_or_else(|| item.id.clone());
                let table = super::item_table(&item.kind)?;
                let found: bool = tx.query_row(&format!("SELECT EXISTS(SELECT 1 FROM {table} WHERE id = ?)"), [&id], |r| r.get(0)).map_err(e)?;
                Ok(found.then(|| ItemRef { kind: item.kind.clone(), id, anchor: None }))
            };
            let searched = super::searchable::indexed_fields(&tx, &plugin)?;
            let mut search_rows = Vec::new();
            for field in &entry.fields {
                let Some(item) = map(&field.item)? else {
                    report.skipped += 1;
                    continue;
                };
                let revision: Option<i64> = tx
                    .query_row("SELECT revision FROM plugin_fields WHERE plugin_id = ?1 AND field = ?2 AND item_id = ?3", params![plugin.as_str(), field.field, item.id], |r| r.get(0))
                    .optional()
                    .map_err(e)?;
                tx.execute(
                    "INSERT OR REPLACE INTO plugin_fields(plugin_id, field, item_id, item_kind, v, revision, data, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                    params![plugin.as_str(), field.field, item.id, item.kind, field.v, revision.unwrap_or(0) + 1, field.data.to_string(), now],
                )
                .map_err(e)?;
                report.fields += 1;
                if item.kind == "source" && searched.contains(&field.field) {
                    search_rows.push(item.id);
                }
            }
            super::searchable::refresh_sources(&tx, search_rows.iter().map(String::as_str))?;
            for record in &entry.records {
                if record.scope == Scope::Cache {
                    report.skipped += 1;
                    continue;
                }
                let item = match &record.item {
                    Some(item) => match map(item)? {
                        Some(item) => Some(item),
                        None => {
                            report.skipped += 1;
                            continue;
                        }
                    },
                    None => None,
                };
                if (record.scope == Scope::Item) != item.is_some() {
                    report.skipped += 1;
                    continue;
                }
                let revision: Option<i64> = tx
                    .query_row("SELECT revision FROM plugin_records WHERE plugin_id = ?1 AND collection = ?2 AND id = ?3", params![plugin.as_str(), record.collection, record.id], |r| r.get(0))
                    .optional()
                    .map_err(e)?;
                tx.execute(
                    "INSERT OR REPLACE INTO plugin_records(plugin_id, collection, id, scope, item_kind, item_id, v, revision, data, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                    params![
                        plugin.as_str(),
                        record.collection,
                        record.id,
                        record.scope.as_str(),
                        item.as_ref().map(|i| i.kind.clone()),
                        item.as_ref().map(|i| i.id.clone()),
                        record.v,
                        revision.unwrap_or(0) + 1,
                        record.data.to_string(),
                        now
                    ],
                )
                .map_err(e)?;
                report.records += 1;
            }
        }
        tx.commit().map_err(e)?;
        Ok(report)
    }
}
