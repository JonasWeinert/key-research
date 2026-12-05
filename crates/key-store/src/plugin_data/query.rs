//! Plugin fields as properties: the fields a manifest declares `queryable` appear in the
//! search bar's field syntax, in filters, as sort and group keys and as table columns,
//! through the same machinery as the workspace's own properties. A filter names one with
//! `field: "plugin"` and `key: "<plugin id>#<field>"`; a sort with `plugin:<plugin id>#<field>`.
use super::{PluginId, lit, valid_name};
use crate::smart_query::KnownProperty;
use crate::{Result, Store, e};
use rusqlite::{Connection, params_from_iter, types::Value};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json};
use std::collections::HashMap;

/// The property types a queryable field can have (the workspace's property types).
pub const FIELD_TYPES: &[&str] = &["text", "number", "date", "checkbox", "select", "multiselect", "url"];

/// A field shown as a property, declared in `data.itemFields.queryable`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryableField {
    pub field: String,
    /// What filters, columns and the search bar call it.
    pub label: String,
    /// text | number | date | checkbox | select | multiselect | url
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub options: Vec<String>,
    /// Its text is fed into the sources' keyword index (`sources_fts`).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub searchable: bool,
    /// The person may change it in the inspector; otherwise only the plugin writes it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub editable: bool,
}

/// A queryable field as the UI lists it: the filter key, its plugin and its declaration.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginColumn {
    /// `<plugin id>#<field>`: a filter's `key`, and `plugin:<key>` sorts and groups.
    pub key: String,
    pub plugin: String,
    #[serde(flatten)]
    pub field: QueryableField,
}

/// `<plugin id>#<field>` back into its parts, checked.
pub fn split_key(key: &str) -> Option<(PluginId, String)> {
    let (plugin, field) = key.split_once('#')?;
    let plugin = PluginId::new(plugin).ok()?;
    valid_name(field).then(|| (plugin, field.to_string()))
}

pub fn key_of(plugin: &str, field: &str) -> String {
    format!("{plugin}#{field}")
}

/// The SQL value of a plugin field on source `s` (as `formula::property_sql` is for a
/// property): scalars as SQL values, lists and objects as JSON text. NULL for a bad key.
pub fn field_sql(key: &str) -> String {
    match split_key(key) {
        Some((plugin, field)) => format!(
            "(SELECT json_extract(pf.data, '$') FROM plugin_fields pf WHERE pf.plugin_id = {} AND pf.field = {} AND pf.item_id = s.id)",
            lit(plugin.as_str()),
            lit(&field)
        ),
        None => "NULL".into(),
    }
}

fn queryable(db: &Connection) -> Result<Vec<PluginColumn>> {
    let mut statement = db
        .prepare("SELECT plugin_id, json_extract(declaration, '$.itemFields.queryable') FROM plugin_data_plugins WHERE state = 'active' ORDER BY plugin_id")
        .map_err(e)?;
    let rows: Vec<(String, Option<String>)> = statement.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).map_err(e)?.collect::<std::result::Result<_, _>>().map_err(e)?;
    let mut out = Vec::new();
    for (plugin, fields) in rows {
        let fields: Vec<QueryableField> = fields.map(|f| serde_json::from_str(&f)).transpose().map_err(e)?.unwrap_or_default();
        out.extend(fields.into_iter().map(|field| PluginColumn { key: key_of(&plugin, &field.field), plugin: plugin.clone(), field }));
    }
    Ok(out)
}

/// Queryable fields as known properties, for the search bar and the filter menus. Each
/// carries its plugin, so a filter it makes is a `plugin` filter. Select options include
/// the values stored so far.
pub(crate) fn known_properties(db: &Connection) -> Result<Vec<KnownProperty>> {
    let mut out = Vec::new();
    for column in queryable(db)? {
        let mut options = column.field.options.clone();
        if matches!(column.field.kind.as_str(), "select" | "multiselect") {
            let sql = "SELECT DISTINCT CAST(j.value AS TEXT) FROM plugin_fields pf,
                         json_each(CASE WHEN json_type(pf.data) = 'array' THEN pf.data ELSE json_array(json_extract(pf.data, '$')) END) j
                       WHERE pf.plugin_id = ?1 AND pf.field = ?2 AND j.value IS NOT NULL LIMIT 200";
            let mut statement = db.prepare(sql).map_err(e)?;
            for value in statement.query_map([&column.plugin, &column.field.field], |r| r.get::<_, String>(0)).map_err(e)?.filter_map(|r| r.ok()) {
                if !options.contains(&value) {
                    options.push(value);
                }
            }
        }
        out.push(KnownProperty { name: column.field.label.clone(), kind: column.field.kind.clone(), options, result_type: None, plugin_key: Some(column.key.clone()) });
    }
    Ok(out)
}

impl Store {
    /// Every queryable plugin field of the installed plugins, for filter menus and the
    /// table's column picker.
    pub fn plugin_columns(&self) -> Result<Vec<PluginColumn>> {
        queryable(&*self.read()?)
    }

    /// Column values: for each item id, the named plugin fields it has (`key → value`).
    pub fn plugin_column_values(&self, ids: &[String], keys: &[String]) -> Result<HashMap<String, Map<String, Json>>> {
        let db = self.read()?;
        let mut out: HashMap<String, Map<String, Json>> = HashMap::new();
        let parts: Vec<(String, PluginId, String)> = keys.iter().filter_map(|k| split_key(k).map(|(p, f)| (k.clone(), p, f))).collect();
        for (key, plugin, field) in &parts {
            for chunk in ids.chunks(500) {
                let marks = vec!["?"; chunk.len()].join(", ");
                let sql = format!("SELECT item_id, data FROM plugin_fields WHERE plugin_id = ? AND field = ? AND item_id IN ({marks})");
                let mut values = vec![Value::Text(plugin.to_string()), Value::Text(field.clone())];
                values.extend(chunk.iter().map(|i| Value::Text(i.clone())));
                let mut statement = db.prepare(&sql).map_err(e)?;
                let rows = statement.query_map(params_from_iter(values), |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).map_err(e)?;
                for row in rows {
                    let (item, data) = row.map_err(e)?;
                    out.entry(item).or_default().insert(key.clone(), serde_json::from_str(&data).map_err(e)?);
                }
            }
        }
        Ok(out)
    }
}
