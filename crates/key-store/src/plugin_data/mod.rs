//! Plugin data (docs/architecture/plugins.md §2.8): JSON only, never a change to a core table.
//!
//! - **Per-item fields:** one JSON value per (plugin, field, item), in `plugin_fields`.
//! - **Collections:** named sets of JSON documents per plugin, in `plugin_records`, each with a
//!   scope: `item` (belongs to one item; exported, synced, merged and deleted with it),
//!   `plugin` (the plugin's own data; exported and synced) or `cache` (rebuildable; stays on
//!   this device and may be dropped at any time).
//! - **Indexes:** `$.a.b` paths declared in the manifest become partial SQLite expression
//!   indexes over `json_extract(data, …)`, built and dropped here, never by plugin SQL.
//!
//! Every call names the plugin with a [`PluginId`] the kernel stamps from the caller's
//! identity; a client never supplies it. Records carry their plugin's data version: reads hand
//! over the record upgraded through the plugin's [`Upgrader`] (written back on the next write,
//! never on read), and [`Store::upgrade_plugin_data_step`] upgrades in bulk when the scheduler
//! has idle time.
use crate::journal::Recorder;
use crate::links::ItemRef;
use crate::{Result, Store, e, new_id, now_ms};
use rusqlite::{Connection, OptionalExtension, params, types::Value};
use serde::{Deserialize, Serialize};
use serde_json::Value as Json;
use std::collections::{BTreeMap, BTreeSet};

pub mod query;
pub mod schema_check;
pub(crate) mod searchable;
pub mod transfer;
#[cfg(test)]
mod tests;

pub use query::{PluginColumn, QueryableField};
pub use transfer::{Bundle, BundleScope, ImportReport};

/// The journal kind of a plugin data deletion (undoable until the entry is compacted).
const DELETE_KIND: &str = "pluginDataDelete";
/// The journal kind of an undoable plugin data write (a field the user set in the inspector).
const WRITE_KIND: &str = "pluginData";
/// Rows written per statement batch on bulk paths.
const PAGE_MAX: u32 = 1000;

// ── Identity ────────────────────────────────────────────────────────────────

/// A plugin id as the kernel stamps it: reverse-DNS, lowercase (`org.example.replications`).
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct PluginId(String);

impl PluginId {
    pub fn new(id: impl Into<String>) -> Result<Self> {
        let id = id.into();
        let parts: Vec<&str> = id.split('.').collect();
        let valid = id.len() <= 128
            && parts.len() >= 2
            && parts.iter().all(|p| {
                p.as_bytes().first().is_some_and(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
                    && p.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
            });
        if valid { Ok(Self(id)) } else { Err(format!("“{id}” is not a plugin id (reverse-DNS, lowercase)")) }
    }
    pub fn as_str(&self) -> &str {
        &self.0
    }
}
impl TryFrom<String> for PluginId {
    type Error = String;
    fn try_from(id: String) -> Result<Self> {
        Self::new(id)
    }
}
impl From<PluginId> for String {
    fn from(id: PluginId) -> Self {
        id.0
    }
}
impl std::fmt::Display for PluginId {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

/// A field or path segment name: a letter, then letters, digits or `_` (at most 64).
pub fn valid_name(name: &str) -> bool {
    name.len() <= 64 && name.as_bytes().first().is_some_and(u8::is_ascii_alphabetic) && name.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
}

/// A collection name, as the manifest schema has it: `^[a-z][a-zA-Z0-9]*$`.
pub fn valid_collection(name: &str) -> bool {
    name.len() <= 64 && name.as_bytes().first().is_some_and(u8::is_ascii_lowercase) && name.bytes().all(|c| c.is_ascii_alphanumeric())
}

/// `$.a.b` member chains only, so they are portable and cheap (key-plugin-api `valid_json_path`).
pub fn valid_json_path(path: &str) -> bool {
    path.strip_prefix("$.").is_some_and(|rest| rest.split('.').all(valid_name))
}

/// A checked identifier quoted as an SQL literal (partial indexes need literals to match).
fn lit(text: &str) -> String {
    format!("'{}'", text.replace('\'', "''"))
}

// ── Declarations (the manifest's `data` section) ────────────────────────────

/// Where a collection's records live, and so how they sync, export and are deleted.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Scope {
    /// Belongs to one item: exported, synced, merged and deleted with it.
    Item,
    /// The plugin's own data: exported and synced. (`workspace` in early manifests.)
    #[serde(alias = "workspace")]
    Plugin,
    /// Rebuildable cache: stays on this device, never synced or exported, may be dropped.
    Cache,
}
impl Scope {
    pub fn as_str(self) -> &'static str {
        match self {
            Scope::Item => "item",
            Scope::Plugin => "plugin",
            Scope::Cache => "cache",
        }
    }
    fn parse(text: &str) -> Self {
        match text {
            "item" => Scope::Item,
            "cache" => Scope::Cache,
            _ => Scope::Plugin,
        }
    }
    /// Whether records in this scope leave the device (export, backup and sync).
    pub fn travels(self) -> bool {
        self != Scope::Cache
    }
}

/// The manifest's `data` section (key-plugin-api `DataDeclaration`), plus `queryable` fields.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Declaration {
    pub version: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub item_fields: Option<ItemFields>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub collections: Vec<Collection>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub upgrade: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quota_bytes: Option<u64>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemFields {
    /// Item kinds the fields may be set on (`source`, `note`, …); any when empty.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub kinds: Vec<String>,
    /// JSON Schema of the per-item object: its `properties` are the fields.
    #[serde(default)]
    pub schema: Json,
    /// Paths start with the field: `$.state`, or `$.state.code` inside it.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub indexes: Vec<JsonIndex>,
    /// Fields shown as properties in filters, columns and search.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub queryable: Vec<QueryableField>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Collection {
    pub name: String,
    pub scope: Scope,
    #[serde(default)]
    pub schema: Json,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub indexes: Vec<JsonIndex>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JsonIndex {
    pub name: String,
    pub paths: Vec<String>,
    #[serde(default)]
    pub unique: bool,
}

/// The item kinds plugin data can belong to, and the table that holds each.
const ITEM_TABLES: &[(&str, &str)] = &[("source", "sources"), ("note", "notes"), ("canvas", "canvases"), ("file", "linked_files"), ("row", "db_rows")];

impl Declaration {
    pub fn validate(&self) -> Result<()> {
        if self.version == 0 {
            return Err("The data version starts at 1".into());
        }
        if self.version > 1 && self.upgrade.as_deref().is_none_or(str::is_empty) {
            return Err("Data past version 1 needs an upgrade function".into());
        }
        if let Some(fields) = &self.item_fields {
            for kind in &fields.kinds {
                if !ITEM_TABLES.iter().any(|(k, _)| k == kind) {
                    return Err(format!("Unknown item kind “{kind}”"));
                }
            }
            let mut names = BTreeSet::new();
            for index in &fields.indexes {
                check_index(index, &mut names)?;
                let first: BTreeSet<&str> = index.paths.iter().filter_map(|p| p[2..].split('.').next()).collect();
                if first.len() != 1 {
                    return Err(format!("Index “{}” must index one field", index.name));
                }
            }
            let mut seen = BTreeSet::new();
            for q in &fields.queryable {
                if !valid_name(&q.field) || !seen.insert(q.field.as_str()) {
                    return Err(format!("Queryable field “{}” is not a valid, unique field name", q.field));
                }
                if !query::FIELD_TYPES.contains(&q.kind.as_str()) {
                    return Err(format!("Queryable field “{}” has unknown type “{}”", q.field, q.kind));
                }
                if q.label.trim().is_empty() {
                    return Err(format!("Queryable field “{}” needs a label", q.field));
                }
            }
        }
        let mut collections = BTreeSet::new();
        for collection in &self.collections {
            if !valid_collection(&collection.name) || !collections.insert(collection.name.as_str()) {
                return Err(format!("“{}” is not a valid, unique collection name", collection.name));
            }
            let mut names = BTreeSet::new();
            for index in &collection.indexes {
                check_index(index, &mut names)?;
            }
        }
        Ok(())
    }

    pub fn collection(&self, name: &str) -> Option<&Collection> {
        self.collections.iter().find(|c| c.name == name)
    }

    /// The schema a field's value must fit: its `properties` entry, or the object's
    /// `additionalProperties`; `None` when the field is not allowed.
    fn field_schema(&self, field: &str) -> Option<Json> {
        let schema = &self.item_fields.as_ref()?.schema;
        if let Some(property) = schema.get("properties").and_then(|p| p.get(field)) {
            return Some(property.clone());
        }
        match schema.get("additionalProperties") {
            Some(Json::Bool(false)) => None,
            Some(extra) => Some(extra.clone()),
            None => Some(Json::Bool(true)),
        }
    }
}

fn check_index<'a>(index: &'a JsonIndex, names: &mut BTreeSet<&'a str>) -> Result<()> {
    if !valid_name(&index.name) || !names.insert(index.name.as_str()) {
        return Err(format!("“{}” is not a valid, unique index name", index.name));
    }
    if index.paths.is_empty() || index.paths.len() > 4 {
        return Err(format!("Index “{}” needs one to four paths", index.name));
    }
    if let Some(path) = index.paths.iter().find(|p| !valid_json_path(p)) {
        return Err(format!("Index path “{path}” is not a $.a.b member chain"));
    }
    Ok(())
}

// ── Upgrades ────────────────────────────────────────────────────────────────

/// Upgrades one record by one version: the plugin's `upgrade` export (WASM or worker), or a
/// first-party plugin's Rust function. The kernel registers one per loaded plugin.
pub trait Upgrader {
    fn upgrade(&self, plugin: &PluginId, from: u32, record: Json) -> Result<Json>;
}
impl<F: Fn(&PluginId, u32, Json) -> Result<Json>> Upgrader for F {
    fn upgrade(&self, plugin: &PluginId, from: u32, record: Json) -> Result<Json> {
        self(plugin, from, record)
    }
}
/// No plugin code loaded: reading an old record fails and says why.
pub struct NoUpgrader;
impl Upgrader for NoUpgrader {
    fn upgrade(&self, plugin: &PluginId, from: u32, _: Json) -> Result<Json> {
        Err(format!("{plugin}'s data at version {from} needs the plugin's upgrade function, which is not loaded"))
    }
}

fn upgrade_from(plugin: &PluginId, upgrader: &dyn Upgrader, stored: u32, current: u32, mut data: Json) -> Result<Json> {
    for from in stored..current {
        data = upgrader.upgrade(plugin, from, data)?;
    }
    Ok(data)
}

// ── Records as handed over ──────────────────────────────────────────────────

/// One stored value as the plugin gets it (key-plugin-api `PluginRecord`): `data` already
/// upgraded to the plugin's current version, `v` the version as stored.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginRecord {
    pub plugin: String,
    /// `None` for per-item fields.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub collection: Option<String>,
    /// The record id, or the field name for per-item fields.
    pub id: String,
    pub scope: Scope,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub item: Option<ItemRef>,
    pub v: u32,
    pub revision: u64,
    pub data: Json,
}

/// A page of records; `cursor` continues it.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordPage {
    pub records: Vec<PluginRecord>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cursor: Option<String>,
}

/// A write to one item's field. `expected_revision`: `Some(0)` only when absent, `Some(n)`
/// only when the stored revision is `n` (optimistic writes), `None` unconditionally.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FieldWrite {
    pub item: ItemRef,
    pub field: String,
    pub data: Json,
    #[serde(default)]
    pub expected_revision: Option<u64>,
}

/// A write to a collection; `id` is made when absent; `item` is required for `item` scope.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordWrite {
    pub collection: String,
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub item: Option<ItemRef>,
    pub data: Json,
    #[serde(default)]
    pub expected_revision: Option<u64>,
}

/// An equality lookup on a declared index: `collection` names a collection's index, `None`
/// the item fields'. `equals` holds one value per indexed path (a prefix is allowed).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DataQuery {
    #[serde(default)]
    pub collection: Option<String>,
    pub index: String,
    pub equals: Vec<Json>,
    #[serde(default)]
    pub limit: Option<u32>,
    #[serde(default)]
    pub cursor: Option<String>,
}

/// One plugin's data and state, for Settings › Plugins, the uninstall sheet and the monitor.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginDataUsage {
    pub plugin: String,
    /// active | dormant | deleted
    pub state: String,
    pub version: u32,
    pub fields: u64,
    pub records: u64,
    pub cache_records: u64,
    pub bytes: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quota_bytes: Option<u64>,
    pub over_quota: bool,
}

/// What `upgrade_plugin_data_step` did; `remaining` counts records still at an older version.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpgradeProgress {
    pub upgraded: u64,
    pub failed: u64,
    /// Values changed since they were read for an ahead-of-time upgrade (left for the next round).
    #[serde(default)]
    pub stale: u64,
    pub remaining: u64,
}

/// Which table a pending upgrade's row is in.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum UpgradeTable {
    Field,
    Record,
}

/// Where the next page of pending upgrades starts: past these rows of each table.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct UpgradeCursor {
    pub field: i64,
    pub record: i64,
}

/// One stored value at an older version, as its runtime gets it to upgrade.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingUpgrade {
    pub table: UpgradeTable,
    pub row: i64,
    /// The version it was written at; the runtime upgrades it one step at a time to `version`.
    pub v: u32,
    pub revision: u64,
    pub data: Json,
}

/// A page of a plugin's values to upgrade, the version they go to and what is left after it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingUpgrades {
    pub plugin: String,
    pub version: u32,
    pub records: Vec<PendingUpgrade>,
    pub next: UpgradeCursor,
    pub remaining: u64,
}

/// What the runtime made of one pending value: the value at the current version, or why not.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpgradedValue {
    pub table: UpgradeTable,
    pub row: i64,
    pub v: u32,
    pub revision: u64,
    #[serde(default)]
    pub data: Option<Json>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// The uninstall sheet's three choices (key-plugin-api `UninstallChoice`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum UninstallChoice {
    /// Data stays, dormant: still exported and synced, reattached on reinstall.
    Keep,
    /// Write the data to a JSON file next to the library, then delete it.
    ExportThenDelete,
    /// Delete now; undoable until the journal entry is compacted.
    Delete,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UninstallReport {
    pub plugin: String,
    pub state: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub entry: Option<crate::JournalEntry>,
}

// ── Internals ───────────────────────────────────────────────────────────────

struct Installed {
    state: String,
    declaration: Declaration,
}

fn installed(db: &Connection, plugin: &PluginId) -> Result<Option<Installed>> {
    let row: Option<(String, String)> = db
        .query_row("SELECT state, declaration FROM plugin_data_plugins WHERE plugin_id = ?", [plugin.as_str()], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()
        .map_err(e)?;
    Ok(match row {
        Some((state, declaration)) => Some(Installed { state, declaration: serde_json::from_str(&declaration).map_err(e)? }),
        None => None,
    })
}

/// The plugin's declaration when it may write (installed and active).
fn writable(db: &Connection, plugin: &PluginId) -> Result<Declaration> {
    match installed(db, plugin)? {
        Some(i) if i.state == "active" => Ok(i.declaration),
        Some(i) => Err(format!("{plugin} is {}: its data is kept but cannot change until it is installed again", i.state)),
        None => Err(format!("{plugin} has not declared any data")),
    }
}

/// The plugin's declaration when its data can be read (active or dormant).
fn readable(db: &Connection, plugin: &PluginId) -> Result<Declaration> {
    match installed(db, plugin)? {
        Some(i) if i.state != "deleted" => Ok(i.declaration),
        Some(_) => Err(format!("{plugin}'s data was deleted")),
        None => Err(format!("{plugin} has not declared any data")),
    }
}

fn item_table(kind: &str) -> Result<&'static str> {
    ITEM_TABLES.iter().find(|(k, _)| *k == kind).map(|(_, t)| *t).ok_or_else(|| format!("Unknown item kind “{kind}”"))
}

fn check_item(db: &Connection, item: &ItemRef, kinds: &[String]) -> Result<()> {
    if item.anchor.is_some() {
        return Err("Plugin data belongs to a whole item, not a place inside one".into());
    }
    if !kinds.is_empty() && !kinds.contains(&item.kind) {
        return Err(format!("This plugin's fields are not for {} items", item.kind));
    }
    let table = item_table(&item.kind)?;
    let found: bool = db.query_row(&format!("SELECT EXISTS(SELECT 1 FROM {table} WHERE id = ?)"), [&item.id], |r| r.get(0)).map_err(e)?;
    if found { Ok(()) } else { Err(format!("No {} with id {}", item.kind, item.id)) }
}

fn check_revision(stored: Option<u64>, expected: Option<u64>) -> Result<()> {
    match expected {
        Some(expected) if stored.unwrap_or(0) != expected => Err(format!(
            "Stale write: the stored revision is {}, not {expected}",
            stored.map_or_else(|| "absent".to_string(), |r| r.to_string())
        )),
        _ => Ok(()),
    }
}

/// The largest single value (one field or record), in bytes of JSON.
pub const MAX_VALUE_BYTES: usize = 1024 * 1024;
/// The hard ceiling on a plugin's data in one workspace when it declares no quota.
pub const DEFAULT_HARD_QUOTA_BYTES: u64 = 64 * 1024 * 1024;
/// The hard ceiling never goes past this, whatever the plugin declares.
pub const MAX_HARD_QUOTA_BYTES: u64 = 512 * 1024 * 1024;

/// Where writes stop (plugins.md §2.8): the declared `quotaBytes` stays soft (writes past it
/// succeed and `plugin.data.list` says so), up to sixteen times it (at least 16 MB); without a
/// declared quota, 64 MB. Never more than 512 MB.
pub fn hard_quota(declaration: &Declaration) -> u64 {
    declaration.quota_bytes.map_or(DEFAULT_HARD_QUOTA_BYTES, |q| q.saturating_mul(16).max(16 * 1024 * 1024)).min(MAX_HARD_QUOTA_BYTES)
}

fn check_size(data: &Json, what: &str) -> Result<String> {
    let text = data.to_string();
    if text.len() > MAX_VALUE_BYTES {
        return Err(format!("quota_exceeded: {what} is {} bytes; one value may take at most {MAX_VALUE_BYTES}", text.len()));
    }
    Ok(text)
}

/// Fails the write (its transaction rolls back) when the plugin's data would pass its hard ceiling.
fn check_quota(db: &Connection, plugin: &PluginId, declaration: &Declaration) -> Result<()> {
    let bytes: i64 = db
        .query_row(
            "SELECT coalesce((SELECT sum(length(data)) FROM plugin_fields WHERE plugin_id = ?1), 0) + coalesce((SELECT sum(length(data)) FROM plugin_records WHERE plugin_id = ?1), 0)",
            params![plugin.as_str()],
            |r| r.get(0),
        )
        .map_err(e)?;
    let limit = hard_quota(declaration);
    if bytes as u64 > limit {
        return Err(format!("quota_exceeded: {plugin}'s data in this workspace would take {bytes} bytes; its limit is {limit}"));
    }
    Ok(())
}

fn check_schema(schema: &Json, data: &Json, what: &str) -> Result<()> {
    match schema_check::violation(schema, data) {
        Some(problem) => Err(format!("{what}: {problem}")),
        None => Ok(()),
    }
}

fn sql_value(value: &Json) -> Value {
    match value {
        Json::Null => Value::Null,
        Json::Bool(b) => Value::Integer(i64::from(*b)),
        Json::Number(n) => n.as_i64().map(Value::Integer).unwrap_or_else(|| Value::Real(n.as_f64().unwrap_or(0.0))),
        Json::String(s) => Value::Text(s.clone()),
        other => Value::Text(other.to_string()),
    }
}

fn item_ref(kind: Option<String>, id: Option<String>) -> Option<ItemRef> {
    Some(ItemRef { kind: kind?, id: id?, anchor: None })
}

/// The columns read for a field row, in this order.
const FIELD_COLUMNS: &str = "field, item_kind, item_id, v, revision, data";
const RECORD_COLUMNS: &str = "collection, id, scope, item_kind, item_id, v, revision, data";

struct Raw {
    collection: Option<String>,
    id: String,
    scope: Scope,
    item: Option<ItemRef>,
    v: u32,
    revision: u64,
    data: String,
}

fn field_row(r: &rusqlite::Row) -> rusqlite::Result<Raw> {
    Ok(Raw { collection: None, id: r.get(0)?, scope: Scope::Item, item: item_ref(r.get(1)?, r.get(2)?), v: r.get(3)?, revision: r.get::<_, i64>(4)? as u64, data: r.get(5)? })
}

fn record_row(r: &rusqlite::Row) -> rusqlite::Result<Raw> {
    Ok(Raw {
        collection: Some(r.get(0)?),
        id: r.get(1)?,
        scope: Scope::parse(&r.get::<_, String>(2)?),
        item: item_ref(r.get(3)?, r.get(4)?),
        v: r.get(5)?,
        revision: r.get::<_, i64>(6)? as u64,
        data: r.get(7)?,
    })
}

impl Raw {
    fn hand_over(self, plugin: &PluginId, current: u32, upgrader: &dyn Upgrader) -> Result<PluginRecord> {
        let data: Json = serde_json::from_str(&self.data).map_err(e)?;
        let data = if self.v < current { upgrade_from(plugin, upgrader, self.v, current, data)? } else { data };
        Ok(PluginRecord { plugin: plugin.to_string(), collection: self.collection, id: self.id, scope: self.scope, item: self.item, v: self.v, revision: self.revision, data })
    }
}

/// The SQL name of an index: stable for one definition, new when the definition changes.
fn index_sql_name(plugin: &PluginId, target: &str, definition: &str) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(format!("{plugin}\u{0}{target}\u{0}{definition}").as_bytes());
    format!("plugin_data_ix_{}", digest[..10].iter().map(|b| format!("{b:02x}")).collect::<String>())
}

/// `json_extract(data, '$…')` for a path below the stored value.
fn extract(sub: &str) -> String {
    format!("json_extract(data, {})", lit(sub))
}

/// The indexes a declaration wants: (sql name, target, index name, CREATE statement).
fn wanted_indexes(plugin: &PluginId, declaration: &Declaration) -> Vec<(String, String, String, String)> {
    let mut out = Vec::new();
    let mut push = |target: String, index: &JsonIndex, table: &str, filter: String, exprs: Vec<String>, tail: &str| {
        let mut columns = exprs;
        if !index.unique {
            columns.push(tail.into());
        }
        let definition = format!("ON {table}({}) WHERE {filter}", columns.join(", "));
        let name = index_sql_name(plugin, &target, &format!("{}{definition}", if index.unique { "UNIQUE " } else { "" }));
        let sql = format!("CREATE {}INDEX IF NOT EXISTS {name} {definition}", if index.unique { "UNIQUE " } else { "" });
        out.push((name, target, index.name.clone(), sql));
    };
    if let Some(fields) = &declaration.item_fields {
        for index in &fields.indexes {
            let (field, _) = split_field_path(&index.paths[0]);
            let exprs = index.paths.iter().map(|p| extract(&split_field_path(p).1)).collect();
            push(format!("fields:{field}"), index, "plugin_fields", format!("plugin_id = {} AND field = {}", lit(plugin.as_str()), lit(&field)), exprs, "item_id");
        }
    }
    for collection in &declaration.collections {
        for index in &collection.indexes {
            let exprs = index.paths.iter().map(|p| extract(p)).collect();
            push(
                format!("records:{}", collection.name),
                index,
                "plugin_records",
                format!("plugin_id = {} AND collection = {}", lit(plugin.as_str()), lit(&collection.name)),
                exprs,
                "id",
            );
        }
    }
    out
}

/// `$.state.code` → (`state`, `$.code`); `$.state` → (`state`, `$`).
fn split_field_path(path: &str) -> (String, String) {
    let rest = &path[2..];
    match rest.split_once('.') {
        Some((field, sub)) => (field.into(), format!("$.{sub}")),
        None => (rest.into(), "$".into()),
    }
}

fn drop_indexes(db: &Connection, plugin: &PluginId, keep: &BTreeSet<String>) -> Result<()> {
    let names: Vec<String> = {
        let mut statement = db.prepare("SELECT sql_name FROM plugin_data_indexes WHERE plugin_id = ?").map_err(e)?;
        let rows = statement.query_map([plugin.as_str()], |r| r.get(0)).map_err(e)?;
        rows.collect::<std::result::Result<_, _>>().map_err(e)?
    };
    for name in names.into_iter().filter(|n| !keep.contains(n)) {
        db.execute_batch(&format!("DROP INDEX IF EXISTS {name}")).map_err(e)?;
        db.execute("DELETE FROM plugin_data_indexes WHERE sql_name = ?", [&name]).map_err(e)?;
    }
    Ok(())
}

fn build_indexes(db: &Connection, plugin: &PluginId, declaration: &Declaration) -> Result<()> {
    let wanted = wanted_indexes(plugin, declaration);
    drop_indexes(db, plugin, &wanted.iter().map(|w| w.0.clone()).collect())?;
    for (name, target, index, sql) in wanted {
        db.execute_batch(&sql).map_err(|error| format!("Index “{index}”: {error}"))?;
        db.execute(
            "INSERT OR REPLACE INTO plugin_data_indexes(sql_name, plugin_id, target, name, definition) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![name, plugin.as_str(), target, index, sql],
        )
        .map_err(e)?;
    }
    Ok(())
}

fn purge_plugin(db: &Connection, plugin: &str) -> Result<()> {
    let id = PluginId(plugin.into());
    drop_indexes(db, &id, &BTreeSet::new())?;
    db.execute("DELETE FROM plugin_fields WHERE plugin_id = ?", [plugin]).map_err(e)?;
    db.execute("DELETE FROM plugin_records WHERE plugin_id = ?", [plugin]).map_err(e)?;
    db.execute("DELETE FROM plugin_data_plugins WHERE plugin_id = ?", [plugin]).map_err(e)?;
    Ok(())
}

/// Deleted plugins whose deletion can no longer be undone (its journal entry is gone).
fn purge_unrecoverable(db: &Connection) -> Result<usize> {
    let gone: Vec<String> = {
        let mut statement = db
            .prepare(&format!(
                "SELECT p.plugin_id FROM plugin_data_plugins p WHERE p.state = 'deleted' AND NOT EXISTS (
                   SELECT 1 FROM journal j WHERE j.kind = '{DELETE_KIND}' AND j.undone = 0 AND instr(j.payload, json_quote(p.plugin_id)) > 0)"
            ))
            .map_err(e)?;
        let rows = statement.query_map([], |r| r.get(0)).map_err(e)?;
        rows.collect::<std::result::Result<_, _>>().map_err(e)?
    };
    for plugin in &gone {
        purge_plugin(db, plugin)?;
    }
    Ok(gone.len())
}

/// Undo or redo changed a plugin's state: an active plugin's indexes are rebuilt from its
/// declaration, anything else has none.
pub(crate) fn after_undo(db: &Connection, plugin: &str) -> Result<()> {
    let id = PluginId::new(plugin)?;
    let installed = installed(db, &id)?;
    // Its searchable fields went in or out of search with it.
    if let Some(i) = &installed {
        searchable::refresh_fields(db, plugin, &searchable::searchable_fields(&i.declaration))?;
    }
    match installed {
        Some(i) if i.state == "active" => build_indexes(db, &id, &i.declaration),
        _ => drop_indexes(db, &id, &BTreeSet::new()),
    }
}

/// Opening the store: data of plugins deleted beyond undo goes for good.
pub(crate) fn on_open(db: &Connection) -> Result<()> {
    purge_unrecoverable(db).map(|_| ())
}

/// A permanently deleted item takes its plugin data with it (`Store::delete`).
pub(crate) fn forget_item(db: &Connection, id: &str) -> Result<()> {
    db.execute("DELETE FROM plugin_fields WHERE item_id = ?", [id]).map_err(e)?;
    db.execute("DELETE FROM plugin_records WHERE item_id = ?", [id]).map_err(e)?;
    Ok(())
}

/// Merging sources: the kept source takes the others' item-scope records, and their fields
/// where it has none of its own. Journaled with the merge, so undo puts them back.
pub(crate) fn merge_items(db: &Connection, recorder: &mut Recorder, keep: &str, others: &[String]) -> Result<()> {
    let all: Vec<String> = std::iter::once(keep.to_string()).chain(others.iter().cloned()).collect();
    recorder.watch_in(db, "plugin_fields", "item_id", &all)?;
    recorder.watch_in(db, "plugin_records", "item_id", &all)?;
    for other in others {
        db.execute(
            "UPDATE plugin_fields SET item_id = ?1, revision = revision + 1, updated_at = ?3
             WHERE item_id = ?2 AND NOT EXISTS (SELECT 1 FROM plugin_fields k WHERE k.plugin_id = plugin_fields.plugin_id AND k.field = plugin_fields.field AND k.item_id = ?1)",
            params![keep, other, now_ms()],
        )
        .map_err(e)?;
        db.execute("DELETE FROM plugin_fields WHERE item_id = ?", [other]).map_err(e)?;
        db.execute("UPDATE plugin_records SET item_id = ?1, revision = revision + 1, updated_at = ?3 WHERE item_id = ?2", params![keep, other, now_ms()]).map_err(e)?;
    }
    Ok(())
}

// ── The store's plugin data API ─────────────────────────────────────────────

impl Store {
    /// Runs a write in one transaction; journaled (undoable) when `undoable` names the label
    /// and the rows to watch.
    fn plugin_write<T>(&self, undoable: Option<(&str, &str, Vec<Value>, &str, Vec<Value>)>, op: impl FnOnce(&Connection) -> Result<T>) -> Result<T> {
        match undoable {
            Some((label, fields, field_values, records, record_values)) => Ok(self
                .journaled(WRITE_KIND, label, &[], |db, recorder| {
                    if !fields.is_empty() {
                        recorder.watch(db, "plugin_fields", fields, field_values)?;
                    }
                    if !records.is_empty() {
                        recorder.watch(db, "plugin_records", records, record_values)?;
                    }
                    op(db)
                })?
                .0),
            None => {
                let db = self.db()?;
                let tx = db.unchecked_transaction().map_err(e)?;
                let out = op(&tx)?;
                tx.commit().map_err(e)?;
                Ok(out)
            }
        }
    }

    /// Records a plugin's declaration (its manifest's `data`) and builds its indexes. The
    /// kernel calls it when the plugin is enabled; a dormant plugin's data is reattached, a
    /// deleted plugin's leftovers are purged first. Collections and fields it no longer
    /// declares keep their data.
    pub fn declare_plugin_data(&self, plugin: &PluginId, declaration: &Declaration) -> Result<PluginDataUsage> {
        declaration.validate()?;
        {
            let db = self.db()?;
            let tx = db.unchecked_transaction().map_err(e)?;
            let searched_before = searchable::indexed_fields(&tx, plugin)?;
            if let Some(previous) = installed(&tx, plugin)? {
                if previous.state == "deleted" {
                    purge_plugin(&tx, plugin.as_str())?;
                } else {
                    let stored: Option<u32> = tx
                        .query_row(
                            "SELECT max(v) FROM (SELECT max(v) v FROM plugin_fields WHERE plugin_id = ?1 UNION ALL SELECT max(v) FROM plugin_records WHERE plugin_id = ?1)",
                            [plugin.as_str()],
                            |r| r.get(0),
                        )
                        .map_err(e)?;
                    if let Some(stored) = stored.filter(|v| *v > declaration.version) {
                        return Err(format!("{plugin}'s data is at version {stored}; this version of the plugin reads up to {}", declaration.version));
                    }
                    for collection in &declaration.collections {
                        let Some(before) = previous.declaration.collection(&collection.name) else { continue };
                        if before.scope == collection.scope {
                            continue;
                        }
                        if before.scope == Scope::Item || collection.scope == Scope::Item {
                            let rows: bool = tx
                                .query_row("SELECT EXISTS(SELECT 1 FROM plugin_records WHERE plugin_id = ? AND collection = ?)", params![plugin.as_str(), collection.name], |r| r.get(0))
                                .map_err(e)?;
                            if rows {
                                return Err(format!("Collection “{}” cannot move into or out of item scope while it holds records", collection.name));
                            }
                        }
                        tx.execute(
                            "UPDATE plugin_records SET scope = ?3 WHERE plugin_id = ?1 AND collection = ?2",
                            params![plugin.as_str(), collection.name, collection.scope.as_str()],
                        )
                        .map_err(e)?;
                    }
                }
            }
            tx.execute(
                "INSERT INTO plugin_data_plugins(plugin_id, version, declaration, state, updated_at) VALUES (?1, ?2, ?3, 'active', ?4)
                 ON CONFLICT(plugin_id) DO UPDATE SET version = excluded.version, declaration = excluded.declaration, state = 'active', updated_at = excluded.updated_at",
                params![plugin.as_str(), declaration.version, serde_json::to_string(declaration).map_err(e)?, now_ms()],
            )
            .map_err(e)?;
            build_indexes(&tx, plugin, declaration)?;
            searchable::refresh_changed(&tx, plugin.as_str(), &searched_before, &searchable::searchable_fields(declaration))?;
            tx.commit().map_err(e)?;
        }
        self.plugin_data_usage_of(plugin)
    }

    /// The declaration the store holds for a plugin (any state).
    pub fn plugin_data_declaration(&self, plugin: &PluginId) -> Result<Option<(String, Declaration)>> {
        Ok(installed(&*self.read()?, plugin)?.map(|i| (i.state, i.declaration)))
    }

    // ── Per-item fields ──

    /// One field on one item, upgraded to the plugin's current version.
    pub fn plugin_field(&self, plugin: &PluginId, item_id: &str, field: &str, upgrader: &dyn Upgrader) -> Result<Option<PluginRecord>> {
        let db = self.read()?;
        let declaration = readable(&db, plugin)?;
        let raw = db
            .query_row(
                &format!("SELECT {FIELD_COLUMNS} FROM plugin_fields WHERE plugin_id = ?1 AND field = ?2 AND item_id = ?3"),
                params![plugin.as_str(), field, item_id],
                field_row,
            )
            .optional()
            .map_err(e)?;
        raw.map(|r| r.hand_over(plugin, declaration.version, upgrader)).transpose()
    }

    /// All of a plugin's fields on one item.
    pub fn plugin_fields_of(&self, plugin: &PluginId, item_id: &str, upgrader: &dyn Upgrader) -> Result<Vec<PluginRecord>> {
        let db = self.read()?;
        let declaration = readable(&db, plugin)?;
        let mut statement = db.prepare(&format!("SELECT {FIELD_COLUMNS} FROM plugin_fields WHERE item_id = ?1 AND plugin_id = ?2 ORDER BY field")).map_err(e)?;
        let rows = statement.query_map(params![item_id, plugin.as_str()], field_row).map_err(e)?.collect::<std::result::Result<Vec<_>, _>>().map_err(e)?;
        rows.into_iter().map(|r| r.hand_over(plugin, declaration.version, upgrader)).collect()
    }

    /// Sets fields on items in one transaction (optimistic per write). `undoable` journals
    /// the change, for edits the user made (an inspector field), not a plugin's own writes.
    /// Returns the new revisions in order.
    pub fn set_plugin_fields(&self, plugin: &PluginId, writes: &[FieldWrite], undoable: bool) -> Result<Vec<u64>> {
        if writes.is_empty() {
            return Ok(vec![]);
        }
        let watch = undoable.then(|| {
            let marks = vec!["(?, ?)"; writes.len()].join(", ");
            let values = writes.iter().flat_map(|w| [Value::Text(w.field.clone()), Value::Text(w.item.id.clone())]).collect::<Vec<_>>();
            let mut all = vec![Value::Text(plugin.to_string())];
            all.extend(values);
            (format!("plugin_id = ? AND (field, item_id) IN (VALUES {marks})"), all)
        });
        let label = if writes.len() == 1 { format!("Set {}", writes[0].field) } else { format!("Set {} plugin fields", writes.len()) };
        let (condition, values) = watch.clone().unwrap_or_default();
        self.plugin_write(undoable.then_some((label.as_str(), condition.as_str(), values, "", vec![])), |db| {
            let declaration = writable(db, plugin)?;
            let fields = declaration.item_fields.as_ref().ok_or_else(|| format!("{plugin} declares no item fields"))?;
            let now = now_ms();
            let mut read = db.prepare_cached("SELECT revision FROM plugin_fields WHERE plugin_id = ?1 AND field = ?2 AND item_id = ?3").map_err(e)?;
            let mut write = db
                .prepare_cached(
                    "INSERT INTO plugin_fields(plugin_id, field, item_id, item_kind, v, revision, data, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                     ON CONFLICT(plugin_id, field, item_id) DO UPDATE SET item_kind = excluded.item_kind, v = excluded.v, revision = excluded.revision, data = excluded.data, updated_at = excluded.updated_at",
                )
                .map_err(e)?;
            let mut revisions = Vec::with_capacity(writes.len());
            let mut checked_items = BTreeSet::new();
            for w in writes {
                if !valid_name(&w.field) {
                    return Err(format!("“{}” is not a field name", w.field));
                }
                let schema = declaration.field_schema(&w.field).ok_or_else(|| format!("{plugin} does not declare the field “{}”", w.field))?;
                check_schema(&schema, &w.data, &w.field)?;
                let text = check_size(&w.data, &w.field)?;
                if checked_items.insert((w.item.kind.clone(), w.item.id.clone())) {
                    check_item(db, &w.item, &fields.kinds)?;
                }
                let stored: Option<i64> = read.query_row(params![plugin.as_str(), w.field, w.item.id], |r| r.get(0)).optional().map_err(e)?;
                let stored = stored.map(|r| r as u64);
                check_revision(stored, w.expected_revision)?;
                let revision = stored.unwrap_or(0) + 1;
                write
                    .execute(params![plugin.as_str(), w.field, w.item.id, w.item.kind, declaration.version, revision as i64, text, now])
                    .map_err(e)?;
                revisions.push(revision);
            }
            check_quota(db, plugin, &declaration)?;
            // Searchable fields on sources: only the sources written are re-indexed.
            let searched = searchable::searchable_fields(&declaration);
            if !searched.is_empty() {
                searchable::refresh_sources(db, writes.iter().filter(|w| w.item.kind == "source" && searched.contains(&w.field)).map(|w| w.item.id.as_str()))?;
            }
            Ok(revisions)
        })
    }

    pub fn set_plugin_field(&self, plugin: &PluginId, write: &FieldWrite, undoable: bool) -> Result<u64> {
        Ok(self.set_plugin_fields(plugin, std::slice::from_ref(write), undoable)?[0])
    }

    /// Removes a field from an item. False when it was not set.
    pub fn delete_plugin_field(&self, plugin: &PluginId, item_id: &str, field: &str, expected_revision: Option<u64>, undoable: bool) -> Result<bool> {
        let values = vec![Value::Text(plugin.to_string()), Value::Text(field.into()), Value::Text(item_id.into())];
        let label = format!("Clear {field}");
        self.plugin_write(undoable.then_some((label.as_str(), "plugin_id = ? AND field = ? AND item_id = ?", values, "", vec![])), |db| {
            let declaration = writable(db, plugin)?;
            let stored: Option<i64> = db
                .query_row("SELECT revision FROM plugin_fields WHERE plugin_id = ?1 AND field = ?2 AND item_id = ?3", params![plugin.as_str(), field, item_id], |r| r.get(0))
                .optional()
                .map_err(e)?;
            check_revision(stored.map(|r| r as u64), expected_revision)?;
            let removed = db.execute("DELETE FROM plugin_fields WHERE plugin_id = ?1 AND field = ?2 AND item_id = ?3", params![plugin.as_str(), field, item_id]).map_err(e)? > 0;
            if removed && searchable::searchable_fields(&declaration).contains(field) {
                searchable::refresh_sources(db, [item_id])?;
            }
            Ok(removed)
        })
    }

    // ── Collections ──

    pub fn plugin_record(&self, plugin: &PluginId, collection: &str, id: &str, upgrader: &dyn Upgrader) -> Result<Option<PluginRecord>> {
        let db = self.read()?;
        let declaration = readable(&db, plugin)?;
        let raw = db
            .query_row(
                &format!("SELECT {RECORD_COLUMNS} FROM plugin_records WHERE plugin_id = ?1 AND collection = ?2 AND id = ?3"),
                params![plugin.as_str(), collection, id],
                record_row,
            )
            .optional()
            .map_err(e)?;
        raw.map(|r| r.hand_over(plugin, declaration.version, upgrader)).transpose()
    }

    /// Puts records into collections in one transaction. Returns the stored records' ids and
    /// revisions in order.
    pub fn put_plugin_records(&self, plugin: &PluginId, writes: &[RecordWrite], undoable: bool) -> Result<Vec<(String, u64)>> {
        if writes.is_empty() {
            return Ok(vec![]);
        }
        // Ids are made before the watch so the journal sees the new rows.
        let writes: Vec<RecordWrite> = writes.iter().map(|w| RecordWrite { id: Some(w.id.clone().unwrap_or_else(new_id)), ..w.clone() }).collect();
        let marks = vec!["(?, ?)"; writes.len()].join(", ");
        let mut values = vec![Value::Text(plugin.to_string())];
        values.extend(writes.iter().flat_map(|w| [Value::Text(w.collection.clone()), Value::Text(w.id.clone().unwrap_or_default())]));
        let condition = format!("plugin_id = ? AND (collection, id) IN (VALUES {marks})");
        let label = if writes.len() == 1 { format!("Save {} record", writes[0].collection) } else { format!("Save {} records", writes.len()) };
        self.plugin_write(undoable.then_some((label.as_str(), "", vec![], condition.as_str(), values)), |db| {
            let declaration = writable(db, plugin)?;
            let now = now_ms();
            let mut read = db.prepare_cached("SELECT revision, item_id FROM plugin_records WHERE plugin_id = ?1 AND collection = ?2 AND id = ?3").map_err(e)?;
            let mut write = db
                .prepare_cached(
                    "INSERT INTO plugin_records(plugin_id, collection, id, scope, item_kind, item_id, v, revision, data, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
                     ON CONFLICT(plugin_id, collection, id) DO UPDATE SET scope = excluded.scope, item_kind = excluded.item_kind, item_id = excluded.item_id,
                       v = excluded.v, revision = excluded.revision, data = excluded.data, updated_at = excluded.updated_at",
                )
                .map_err(e)?;
            let mut out = Vec::with_capacity(writes.len());
            for w in &writes {
                let id = w.id.clone().unwrap_or_default();
                if id.is_empty() || id.len() > 256 {
                    return Err("A record id is 1 to 256 characters".into());
                }
                let collection = declaration.collection(&w.collection).ok_or_else(|| format!("{plugin} does not declare the collection “{}”", w.collection))?;
                match (collection.scope, &w.item) {
                    (Scope::Item, Some(item)) => check_item(db, item, &[])?,
                    (Scope::Item, None) => return Err(format!("Records in “{}” belong to an item: name it", w.collection)),
                    (_, Some(_)) => return Err(format!("Records in “{}” do not belong to an item", w.collection)),
                    (_, None) => {}
                }
                check_schema(&collection.schema, &w.data, &w.collection)?;
                let text = check_size(&w.data, &w.collection)?;
                let stored: Option<(i64, Option<String>)> = read.query_row(params![plugin.as_str(), w.collection, id], |r| Ok((r.get(0)?, r.get(1)?))).optional().map_err(e)?;
                check_revision(stored.as_ref().map(|s| s.0 as u64), w.expected_revision)?;
                let revision = stored.map_or(0, |s| s.0 as u64) + 1;
                write
                    .execute(params![
                        plugin.as_str(),
                        w.collection,
                        id,
                        collection.scope.as_str(),
                        w.item.as_ref().map(|i| i.kind.clone()),
                        w.item.as_ref().map(|i| i.id.clone()),
                        declaration.version,
                        revision as i64,
                        text,
                        now
                    ])
                    .map_err(e)?;
                out.push((id, revision));
            }
            check_quota(db, plugin, &declaration)?;
            Ok(out)
        })
    }

    pub fn put_plugin_record(&self, plugin: &PluginId, write: &RecordWrite, undoable: bool) -> Result<(String, u64)> {
        Ok(self.put_plugin_records(plugin, std::slice::from_ref(write), undoable)?.remove(0))
    }

    pub fn delete_plugin_record(&self, plugin: &PluginId, collection: &str, id: &str, expected_revision: Option<u64>, undoable: bool) -> Result<bool> {
        let values = vec![Value::Text(plugin.to_string()), Value::Text(collection.into()), Value::Text(id.into())];
        let label = format!("Delete {collection} record");
        self.plugin_write(undoable.then_some((label.as_str(), "", vec![], "plugin_id = ? AND collection = ? AND id = ?", values)), |db| {
            writable(db, plugin)?;
            let stored: Option<i64> = db
                .query_row("SELECT revision FROM plugin_records WHERE plugin_id = ?1 AND collection = ?2 AND id = ?3", params![plugin.as_str(), collection, id], |r| r.get(0))
                .optional()
                .map_err(e)?;
            check_revision(stored.map(|r| r as u64), expected_revision)?;
            Ok(db.execute("DELETE FROM plugin_records WHERE plugin_id = ?1 AND collection = ?2 AND id = ?3", params![plugin.as_str(), collection, id]).map_err(e)? > 0)
        })
    }

    /// A collection's records in id order, optionally only one item's.
    pub fn list_plugin_records(&self, plugin: &PluginId, collection: &str, item_id: Option<&str>, limit: Option<u32>, cursor: Option<&str>, upgrader: &dyn Upgrader) -> Result<RecordPage> {
        let db = self.read()?;
        let declaration = readable(&db, plugin)?;
        let limit = limit.unwrap_or(100).clamp(1, PAGE_MAX);
        let mut sql = format!("SELECT {RECORD_COLUMNS} FROM plugin_records WHERE plugin_id = ?1 AND collection = ?2");
        let mut values = vec![Value::Text(plugin.to_string()), Value::Text(collection.into())];
        if let Some(item) = item_id {
            values.push(Value::Text(item.into()));
            sql += &format!(" AND item_id = ?{}", values.len());
        }
        if let Some(cursor) = cursor {
            values.push(Value::Text(cursor.into()));
            sql += &format!(" AND id > ?{}", values.len());
        }
        sql += &format!(" ORDER BY id LIMIT {}", limit + 1);
        let mut statement = db.prepare(&sql).map_err(e)?;
        let rows = statement.query_map(rusqlite::params_from_iter(values), record_row).map_err(e)?.collect::<std::result::Result<Vec<_>, _>>().map_err(e)?;
        page(rows, limit, plugin, declaration.version, upgrader, |r| r.id.clone())
    }

    /// An equality lookup on a declared index, in id order (item id for fields), paged.
    pub fn query_plugin_data(&self, plugin: &PluginId, query: &DataQuery, upgrader: &dyn Upgrader) -> Result<RecordPage> {
        let db = self.read()?;
        let declaration = readable(&db, plugin)?;
        let limit = query.limit.unwrap_or(100).clamp(1, PAGE_MAX);
        let (index, table, filter, columns, order, row): (&JsonIndex, &str, String, &str, &str, fn(&rusqlite::Row) -> rusqlite::Result<Raw>) = match &query.collection {
            Some(name) => {
                let collection = declaration.collection(name).ok_or_else(|| format!("{plugin} does not declare the collection “{name}”"))?;
                let index = collection.indexes.iter().find(|i| i.name == query.index).ok_or_else(|| format!("“{name}” has no index “{}”", query.index))?;
                (index, "plugin_records", format!("plugin_id = {} AND collection = {}", lit(plugin.as_str()), lit(name)), RECORD_COLUMNS, "id", record_row)
            }
            None => {
                let fields = declaration.item_fields.as_ref().ok_or_else(|| format!("{plugin} declares no item fields"))?;
                let index = fields.indexes.iter().find(|i| i.name == query.index).ok_or_else(|| format!("The item fields have no index “{}”", query.index))?;
                let field = split_field_path(&index.paths[0]).0;
                (index, "plugin_fields", format!("plugin_id = {} AND field = {}", lit(plugin.as_str()), lit(&field)), FIELD_COLUMNS, "item_id", field_row)
            }
        };
        if query.equals.is_empty() || query.equals.len() > index.paths.len() {
            return Err(format!("Index “{}” takes one to {} values", index.name, index.paths.len()));
        }
        let mut sql = format!("SELECT {columns} FROM {table} WHERE {filter}");
        let mut values = Vec::new();
        for (path, value) in index.paths.iter().zip(&query.equals) {
            let sub = if query.collection.is_some() { path.clone() } else { split_field_path(path).1 };
            if value.is_null() {
                sql += &format!(" AND {} IS NULL", extract(&sub));
            } else {
                values.push(sql_value(value));
                sql += &format!(" AND {} = ?{}", extract(&sub), values.len());
            }
        }
        if let Some(cursor) = &query.cursor {
            values.push(Value::Text(cursor.clone()));
            sql += &format!(" AND {order} > ?{}", values.len());
        }
        sql += &format!(" ORDER BY {order} LIMIT {}", limit + 1);
        let mut statement = db.prepare(&sql).map_err(e)?;
        let rows = statement.query_map(rusqlite::params_from_iter(values), row).map_err(e)?.collect::<std::result::Result<Vec<_>, _>>().map_err(e)?;
        let by_item = query.collection.is_none();
        page(rows, limit, plugin, declaration.version, upgrader, move |r| if by_item { r.item.as_ref().map(|i| i.id.clone()).unwrap_or_default() } else { r.id.clone() })
    }

    /// Drops a plugin's cache records (all, or one collection's). Never journaled.
    pub fn clear_plugin_cache(&self, plugin: &PluginId, collection: Option<&str>) -> Result<usize> {
        let db = self.db()?;
        match collection {
            Some(name) => db.execute("DELETE FROM plugin_records WHERE plugin_id = ?1 AND collection = ?2 AND scope = 'cache'", params![plugin.as_str(), name]),
            None => db.execute("DELETE FROM plugin_records WHERE plugin_id = ?1 AND scope = 'cache'", [plugin.as_str()]),
        }
        .map_err(e)
    }

    // ── Versions ──

    /// Upgrades up to `limit` records written at an older version and writes them back
    /// (not journaled: an upgrade is not an edit). The scheduler runs this as an idle job
    /// until `remaining` is 0; `plugin` limits it to one plugin. A record the upgrader
    /// rejects stays as it is and is counted in `failed`.
    pub fn upgrade_plugin_data_step(&self, plugin: Option<&PluginId>, upgrader: &dyn Upgrader, limit: usize) -> Result<UpgradeProgress> {
        let db = self.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let plugins: Vec<(String, u32)> = {
            let mut statement = tx.prepare("SELECT plugin_id, version FROM plugin_data_plugins WHERE state = 'active' AND (?1 IS NULL OR plugin_id = ?1)").map_err(e)?;
            let rows = statement.query_map([plugin.map(PluginId::as_str)], |r| Ok((r.get(0)?, r.get(1)?))).map_err(e)?;
            rows.collect::<std::result::Result<_, _>>().map_err(e)?
        };
        let mut progress = UpgradeProgress::default();
        let mut budget = limit;
        let now = now_ms();
        for (id, version) in &plugins {
            let plugin = PluginId(id.clone());
            for (table, key) in [("plugin_fields", "field, item_id"), ("plugin_records", "collection, id")] {
                if budget == 0 {
                    break;
                }
                let rows: Vec<(i64, u32, String)> = {
                    let mut statement = tx.prepare(&format!("SELECT rowid, v, data FROM {table} WHERE plugin_id = ?1 AND v < ?2 ORDER BY {key} LIMIT ?3")).map_err(e)?;
                    let rows = statement.query_map(params![id, version, budget as i64], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).map_err(e)?;
                    rows.collect::<std::result::Result<_, _>>().map_err(e)?
                };
                for (rowid, v, data) in rows {
                    budget -= 1;
                    let data: Json = serde_json::from_str(&data).map_err(e)?;
                    match upgrade_from(&plugin, upgrader, v, *version, data) {
                        Ok(data) => {
                            tx.execute(&format!("UPDATE {table} SET v = ?2, data = ?3, revision = revision + 1, updated_at = ?4 WHERE rowid = ?1"), params![rowid, version, data.to_string(), now])
                                .map_err(e)?;
                            progress.upgraded += 1;
                        }
                        Err(_) => progress.failed += 1,
                    }
                }
            }
        }
        for (id, version) in &plugins {
            progress.remaining += tx
                .query_row(
                    "SELECT (SELECT count(*) FROM plugin_fields WHERE plugin_id = ?1 AND v < ?2) + (SELECT count(*) FROM plugin_records WHERE plugin_id = ?1 AND v < ?2)",
                    params![id, version],
                    |r| r.get::<_, i64>(0),
                )
                .map_err(e)? as u64;
        }
        tx.commit().map_err(e)?;
        Ok(progress)
    }

    /// Up to `limit` of one plugin's values still at an older data version, for its runtime to
    /// upgrade ahead of time (K5 workers, K8 components): each comes with its row, version and
    /// revision, and goes back through `apply_plugin_upgrades`. `after` resumes past the rows a
    /// previous page returned (rows the runtime failed stay behind it).
    pub fn pending_plugin_upgrades(&self, plugin: &PluginId, limit: usize, after: UpgradeCursor) -> Result<PendingUpgrades> {
        let db = self.read()?;
        let declaration = writable(&db, plugin)?;
        let version = declaration.version;
        let mut records = Vec::new();
        let mut next = after;
        for (table, kind, from) in [("plugin_fields", UpgradeTable::Field, after.field), ("plugin_records", UpgradeTable::Record, after.record)] {
            let room = limit.saturating_sub(records.len());
            if room == 0 {
                break;
            }
            let mut statement =
                db.prepare(&format!("SELECT rowid, v, revision, data FROM {table} WHERE plugin_id = ?1 AND v < ?2 AND rowid > ?3 ORDER BY rowid LIMIT ?4")).map_err(e)?;
            let rows = statement
                .query_map(params![plugin.as_str(), version, from, room as i64], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, u32>(1)?, r.get::<_, i64>(2)?, r.get::<_, String>(3)?)))
                .map_err(e)?;
            for row in rows {
                let (row, v, revision, data) = row.map_err(e)?;
                match kind {
                    UpgradeTable::Field => next.field = row,
                    UpgradeTable::Record => next.record = row,
                }
                records.push(PendingUpgrade { table: kind, row, v, revision: revision as u64, data: serde_json::from_str(&data).map_err(e)? });
            }
        }
        let remaining: i64 = db
            .query_row(
                "SELECT (SELECT count(*) FROM plugin_fields WHERE plugin_id = ?1 AND v < ?2 AND rowid > ?3) + (SELECT count(*) FROM plugin_records WHERE plugin_id = ?1 AND v < ?2 AND rowid > ?4)",
                params![plugin.as_str(), version, next.field, next.record],
                |r| r.get(0),
            )
            .map_err(e)?;
        Ok(PendingUpgrades { plugin: plugin.to_string(), version, records, next, remaining: remaining as u64 })
    }

    /// Writes back what the plugin's runtime made of `pending_plugin_upgrades` (not journaled:
    /// an upgrade is not an edit). Each value is stored at `version` only if the row is still
    /// at the version and revision it was read at, the plugin's current version is still
    /// `version`, and the value passes the current schema and size limit; a value changed since
    /// counts as `stale`, any other refusal as `failed`, and both stay as they were.
    pub fn apply_plugin_upgrades(&self, plugin: &PluginId, version: u32, upgraded: &[UpgradedValue]) -> Result<UpgradeProgress> {
        let db = self.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let declaration = writable(&tx, plugin)?;
        if declaration.version != version {
            return Err(format!("{plugin}'s data is now at version {}, not {version}; upgrade again", declaration.version));
        }
        let mut progress = UpgradeProgress::default();
        let now = now_ms();
        for value in upgraded {
            let Some(data) = value.data.as_ref().filter(|_| value.error.is_none()) else {
                progress.failed += 1;
                continue;
            };
            let (table, name_column) = match value.table {
                UpgradeTable::Field => ("plugin_fields", "field"),
                UpgradeTable::Record => ("plugin_records", "collection"),
            };
            let name: Option<String> = tx
                .query_row(
                    &format!("SELECT {name_column} FROM {table} WHERE rowid = ?1 AND plugin_id = ?2 AND v = ?3 AND revision = ?4"),
                    params![value.row, plugin.as_str(), value.v, value.revision as i64],
                    |r| r.get(0),
                )
                .optional()
                .map_err(e)?;
            let Some(name) = name else {
                progress.stale += 1;
                continue;
            };
            let schema = match value.table {
                UpgradeTable::Field => declaration.field_schema(&name),
                UpgradeTable::Record => declaration.collections.iter().find(|c| c.name == name).map(|c| c.schema.clone()),
            };
            let checked = schema.ok_or_else(|| format!("{name} is no longer declared")).and_then(|schema| check_schema(&schema, data, &name)).and_then(|()| check_size(data, &name));
            match checked {
                Ok(text) => {
                    tx.execute(&format!("UPDATE {table} SET v = ?2, data = ?3, revision = revision + 1, updated_at = ?4 WHERE rowid = ?1"), params![value.row, version, text, now]).map_err(e)?;
                    progress.upgraded += 1;
                }
                Err(_) => progress.failed += 1,
            }
        }
        check_quota(&tx, plugin, &declaration)?;
        progress.remaining = tx
            .query_row(
                "SELECT (SELECT count(*) FROM plugin_fields WHERE plugin_id = ?1 AND v < ?2) + (SELECT count(*) FROM plugin_records WHERE plugin_id = ?1 AND v < ?2)",
                params![plugin.as_str(), version],
                |r| r.get::<_, i64>(0),
            )
            .map_err(e)? as u64;
        tx.commit().map_err(e)?;
        Ok(progress)
    }

    // ── State, usage and uninstall ──

    fn plugin_data_usage_of(&self, plugin: &PluginId) -> Result<PluginDataUsage> {
        self.plugin_data_usage()?.into_iter().find(|u| u.plugin == plugin.as_str()).ok_or_else(|| format!("{plugin} has not declared any data"))
    }

    /// Every plugin with data in this workspace, with its state and size.
    pub fn plugin_data_usage(&self) -> Result<Vec<PluginDataUsage>> {
        let db = self.read()?;
        let mut statement = db
            .prepare(
                "SELECT p.plugin_id, p.state, p.version, json_extract(p.declaration, '$.quotaBytes'),
                   (SELECT count(*) FROM plugin_fields f WHERE f.plugin_id = p.plugin_id),
                   (SELECT count(*) FROM plugin_records r WHERE r.plugin_id = p.plugin_id AND r.scope <> 'cache'),
                   (SELECT count(*) FROM plugin_records r WHERE r.plugin_id = p.plugin_id AND r.scope = 'cache'),
                   coalesce((SELECT sum(length(data)) FROM plugin_fields f WHERE f.plugin_id = p.plugin_id), 0)
                     + coalesce((SELECT sum(length(data)) FROM plugin_records r WHERE r.plugin_id = p.plugin_id), 0)
                 FROM plugin_data_plugins p ORDER BY p.plugin_id",
            )
            .map_err(e)?;
        let rows = statement
            .query_map([], |r| {
                let quota: Option<i64> = r.get(3)?;
                let bytes = r.get::<_, i64>(7)? as u64;
                Ok(PluginDataUsage {
                    plugin: r.get(0)?,
                    state: r.get(1)?,
                    version: r.get(2)?,
                    quota_bytes: quota.map(|q| q as u64),
                    fields: r.get::<_, i64>(4)? as u64,
                    records: r.get::<_, i64>(5)? as u64,
                    cache_records: r.get::<_, i64>(6)? as u64,
                    bytes,
                    over_quota: quota.is_some_and(|q| bytes > q as u64),
                })
            })
            .map_err(e)?;
        rows.collect::<std::result::Result<_, _>>().map_err(e)
    }

    /// The uninstall sheet. `Keep` leaves the data dormant (its indexes and cache go);
    /// `ExportThenDelete` writes it to `<library>/Plugin data/<plugin>.json` first; `Delete`
    /// deletes it, undoable until the journal entry is compacted.
    pub fn uninstall_plugin_data(&self, plugin: &PluginId, choice: UninstallChoice) -> Result<UninstallReport> {
        match choice {
            UninstallChoice::Keep => {
                let db = self.db()?;
                let tx = db.unchecked_transaction().map_err(e)?;
                let state = installed(&tx, plugin)?.ok_or_else(|| format!("{plugin} has not declared any data"))?.state;
                if state == "deleted" {
                    return Err(format!("{plugin}'s data was deleted"));
                }
                let searched = searchable::indexed_fields(&tx, plugin)?;
                tx.execute("UPDATE plugin_data_plugins SET state = 'dormant', updated_at = ?2 WHERE plugin_id = ?1", params![plugin.as_str(), now_ms()]).map_err(e)?;
                searchable::refresh_fields(&tx, plugin.as_str(), &searched)?;
                drop_indexes(&tx, plugin, &BTreeSet::new())?;
                tx.execute("DELETE FROM plugin_records WHERE plugin_id = ? AND scope = 'cache'", [plugin.as_str()]).map_err(e)?;
                tx.commit().map_err(e)?;
                Ok(UninstallReport { plugin: plugin.to_string(), state: "dormant".into(), path: None, entry: None })
            }
            UninstallChoice::ExportThenDelete => {
                let bundle = self.export_plugin_data(&BundleScope { plugins: Some(vec![plugin.clone()]), items: None })?;
                let dir = self.root().join("Plugin data");
                std::fs::create_dir_all(&dir).map_err(e)?;
                let stamp = now_ms();
                let path = dir.join(format!("{plugin}-{stamp}.json"));
                let text = serde_json::to_string_pretty(&bundle).map_err(e)?;
                let partial = path.with_extension("json.partial");
                std::fs::write(&partial, text).map_err(e)?;
                std::fs::rename(&partial, &path).map_err(e)?;
                let mut report = self.uninstall_plugin_data(plugin, UninstallChoice::Delete)?;
                report.path = Some(path.display().to_string());
                Ok(report)
            }
            UninstallChoice::Delete => {
                let label = format!("Delete {plugin}'s data");
                let (_, entry) = self.journaled(DELETE_KIND, &label, &[], |db, recorder| {
                    let state = installed(db, plugin)?.ok_or_else(|| format!("{plugin} has not declared any data"))?.state;
                    if state == "deleted" {
                        return Err(format!("{plugin}'s data was already deleted"));
                    }
                    recorder.watch(db, "plugin_data_plugins", "plugin_id = ?", vec![Value::Text(plugin.to_string())])?;
                    let searched = searchable::indexed_fields(db, plugin)?;
                    db.execute("UPDATE plugin_data_plugins SET state = 'deleted', updated_at = ?2 WHERE plugin_id = ?1", params![plugin.as_str(), now_ms()]).map_err(e)?;
                    searchable::refresh_fields(db, plugin.as_str(), &searched)?;
                    drop_indexes(db, plugin, &BTreeSet::new())?;
                    db.execute("DELETE FROM plugin_records WHERE plugin_id = ? AND scope = 'cache'", [plugin.as_str()]).map_err(e)?;
                    Ok(())
                })?;
                Ok(UninstallReport { plugin: plugin.to_string(), state: "deleted".into(), path: None, entry })
            }
        }
    }

    /// Purges the data of plugins whose deletion can no longer be undone, and item data
    /// whose item is gone for good. Maintenance: the scheduler runs it at idle.
    pub fn sweep_plugin_data(&self) -> Result<usize> {
        let db = self.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let mut removed = purge_unrecoverable(&tx)?;
        for (kind, table) in ITEM_TABLES {
            removed += tx
                .execute(&format!("DELETE FROM plugin_fields WHERE item_kind = ?1 AND NOT EXISTS (SELECT 1 FROM {table} t WHERE t.id = plugin_fields.item_id)"), [kind])
                .map_err(e)?;
            removed += tx
                .execute(
                    &format!("DELETE FROM plugin_records WHERE item_kind = ?1 AND item_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM {table} t WHERE t.id = plugin_records.item_id)"),
                    [kind],
                )
                .map_err(e)?;
        }
        tx.commit().map_err(e)?;
        Ok(removed)
    }

    /// The names of the expression indexes built for a plugin (tests and diagnostics).
    pub fn plugin_data_indexes(&self, plugin: &PluginId) -> Result<BTreeMap<String, String>> {
        let db = self.read()?;
        let mut statement = db.prepare("SELECT target || '/' || name, sql_name FROM plugin_data_indexes WHERE plugin_id = ? ORDER BY 1").map_err(e)?;
        let rows = statement.query_map([plugin.as_str()], |r| Ok((r.get(0)?, r.get(1)?))).map_err(e)?;
        rows.collect::<std::result::Result<_, _>>().map_err(e)
    }
}

fn page(mut rows: Vec<Raw>, limit: u32, plugin: &PluginId, version: u32, upgrader: &dyn Upgrader, key: impl Fn(&PluginRecord) -> String) -> Result<RecordPage> {
    let more = rows.len() > limit as usize;
    rows.truncate(limit as usize);
    let records: Vec<PluginRecord> = rows.into_iter().map(|r| r.hand_over(plugin, version, upgrader)).collect::<Result<_>>()?;
    let cursor = if more { records.last().map(&key) } else { None };
    Ok(RecordPage { records, cursor })
}
