//! Plugin data is JSON, never schema changes to core tables (user decision, 2026-11-30):
//! per-item fields, per-plugin collections, and JSON-path indexes declared in the manifest.
//! Records carry versions and are upgraded lazily; plugin data syncs and exports with its item.
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DataDeclaration {
    /// The current record version. Older records are upgraded when read.
    pub version: u32,
    /// JSON stored on items under this plugin's id. Limited to these item kinds when given.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub item_fields: Option<ItemFields>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub collections: Vec<Collection>,
    /// The exported function (WASM) or module export (worker) that upgrades one record by one
    /// version: `upgrade(fromVersion, record) -> record`. Required once `version > 1`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub upgrade: Option<String>,
    /// Soft quota across all of the plugin's data in one workspace, in bytes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quota_bytes: Option<u64>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ItemFields {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub kinds: Vec<String>,
    /// JSON Schema of the per-item object.
    pub schema: Value,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub indexes: Vec<JsonIndex>,
    /// Fields shown as properties in Key's filters, table columns and search.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub queryable: Vec<QueryableField>,
}

/// A per-item field the library can filter, sort, group and show as a column, as it does a
/// property. Filters name it `<plugin id>#<field>`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct QueryableField {
    #[schemars(regex(pattern = r"^[A-Za-z][A-Za-z0-9_]*$"))]
    pub field: String,
    /// What filters, columns and the search bar call it.
    pub label: String,
    #[serde(rename = "type")]
    pub kind: QueryableType,
    /// Choices for `select` and `multiselect`; stored values are offered too.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub options: Vec<String>,
    /// Feed the field's text into the library's keyword search, so a search for its words
    /// finds the item. Off by default.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub searchable: bool,
    /// The person may change it in the inspector (a `plugin.data.field.set` with `undoable`).
    /// Read-only there by default: only the plugin writes it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub editable: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum QueryableType {
    Text,
    Number,
    Date,
    Checkbox,
    Select,
    Multiselect,
    Url,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Collection {
    #[schemars(regex(pattern = r"^[a-z][a-zA-Z0-9]*$"))]
    pub name: String,
    pub scope: DataScope,
    /// JSON Schema of one record.
    pub schema: Value,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub indexes: Vec<JsonIndex>,
}

/// Where a record lives, and so how it syncs, exports and is deleted.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum DataScope {
    /// Belongs to one item: exported, synced, trashed and restored with it.
    Item,
    /// The plugin's own data in the workspace: exported and synced. (`workspace` in early
    /// sketches, still read.)
    #[serde(alias = "workspace")]
    Plugin,
    /// Rebuildable cache only: stays on this device, never synced or exported, and may be
    /// dropped at any time. Anything that cannot be rebuilt uses `item` or `plugin`.
    Cache,
}

/// The kernel creates an expression index over `json_extract(data, path)` for each path.
/// Paths are restricted to `$.a.b` member chains so they are portable and cheap.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct JsonIndex {
    pub name: String,
    pub paths: Vec<String>,
    #[serde(default)]
    pub unique: bool,
}

pub fn valid_json_path(path: &str) -> bool {
    let Some(rest) = path.strip_prefix("$.") else {
        return false;
    };
    rest.split('.').all(|part| {
        part.as_bytes().first().is_some_and(u8::is_ascii_alphabetic)
            && part.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
    })
}

/// One stored record as the kernel hands it to the plugin (already upgraded).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PluginRecord {
    pub plugin: String,
    /// `None` for per-item fields.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub collection: Option<String>,
    pub id: String,
    /// The owning item for `item` scope and per-item fields.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub item: Option<String>,
    /// The record version as stored; the kernel upgrades before handing it over and writes the
    /// upgraded record back on the next write, never on read.
    pub v: u32,
    /// Monotonic store revision for optimistic writes.
    pub revision: u64,
    pub data: Value,
}

/// What happens to a plugin's data when the user removes it. The sheet offers all three.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum UninstallChoice {
    /// Default. Data stays, dormant and still exported and synced; reinstalling reattaches it.
    Keep,
    /// Write a JSON export next to the library, then delete.
    ExportThenDelete,
    /// Delete now (undoable until the journal is compacted, like other deletions).
    Delete,
}
