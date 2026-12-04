//! Plugin data (plugins.md §2.8), owned by the kernel (`org.key.kernel`, store integrity).
//!
//! Two kinds of action:
//! - **A plugin's own data** (`plugin.data.field.*`, `plugin.data.record.*`, `plugin.data.query`,
//!   `plugin.data.cache.clear`, `plugin.data.declare`): the plugin is the caller. Its id is never
//!   a parameter; the kernel stamps it from the caller's identity ([`PluginCaller`],
//!   [`crate::prepare_as`]) and the call fails without one.
//! - **The user's and the kernel's view of all plugins' data** (`plugin.data.list`, uninstall,
//!   export, import, columns, upgrade and sweep): the plugin is a target, named explicitly.
use crate::desktop::{Definition, input, spec};
use serde::Deserialize;
use serde_json::{Value, json};

/// The plugin a call runs as, stamped by main or the kernel from the caller's identity:
/// reverse-DNS, lowercase (`org.example.replications`).
#[derive(Clone, Debug, PartialEq, Eq, Deserialize, serde::Serialize)]
#[serde(try_from = "String", into = "String")]
pub struct PluginCaller(String);
impl PluginCaller {
    pub fn new(id: impl Into<String>) -> Result<Self, String> {
        let id = id.into();
        let parts: Vec<&str> = id.split('.').collect();
        let valid = id.len() <= 128
            && parts.len() >= 2
            && parts.iter().all(|p| {
                p.as_bytes().first().is_some_and(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
                    && p.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
            });
        if valid {
            Ok(Self(id))
        } else {
            Err(format!("“{id}” is not a plugin id"))
        }
    }
    pub fn as_str(&self) -> &str {
        &self.0
    }
}
impl TryFrom<String> for PluginCaller {
    type Error = String;
    fn try_from(id: String) -> Result<Self, String> {
        Self::new(id)
    }
}
impl From<PluginCaller> for String {
    fn from(id: PluginCaller) -> Self {
        id.0
    }
}

/// Where the stamped caller goes in the prepared host arguments. Parameters are closed
/// envelopes (`deny_unknown_fields`), so a client cannot supply it.
pub const CALLER_ARG: &str = "callerPlugin";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[allow(dead_code)]
pub struct Item {
    pub kind: String,
    pub id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum UninstallChoice {
    Keep,
    ExportThenDelete,
}

input!(Declare, declare, "store_plugin_data_declare", { data: Value, });
input!(FieldGet, field_get, "store_plugin_field_get", { item: Item, field: String, });
input!(FieldList, field_list, "store_plugin_field_list", { item: Item, });
input!(FieldSet, field_set, "store_plugin_field_set", { item: Item, field: String, data: Value, expected_revision: Option<u64>, undoable: Option<bool>, });
input!(FieldSetMany, field_set_many, "store_plugin_field_set_many", { writes: Vec<Value>, undoable: Option<bool>, });
input!(FieldDelete, field_delete, "store_plugin_field_delete", { item: Item, field: String, expected_revision: Option<u64>, undoable: Option<bool>, });
input!(RecordGet, record_get, "store_plugin_record_get", { collection: String, id: String, });
input!(RecordPut, record_put, "store_plugin_record_put", { collection: String, id: Option<String>, item: Option<Item>, data: Value, expected_revision: Option<u64>, undoable: Option<bool>, });
input!(RecordPutMany, record_put_many, "store_plugin_record_put_many", { writes: Vec<Value>, undoable: Option<bool>, });
input!(RecordDelete, record_delete, "store_plugin_record_delete", { collection: String, id: String, expected_revision: Option<u64>, undoable: Option<bool>, });
input!(RecordList, record_list, "store_plugin_record_list", { collection: String, item_id: Option<String>, limit: Option<u32>, cursor: Option<String>, });
input!(Query, query, "store_plugin_data_query", { collection: Option<String>, index: String, equals: Vec<Value>, limit: Option<u32>, cursor: Option<String>, });
input!(CacheClear, cache_clear, "store_plugin_cache_clear", { collection: Option<String>, });
input!(List, list, "store_plugin_data_list", {});
input!(Uninstall, uninstall, "store_plugin_data_uninstall", { plugin: PluginCaller, choice: UninstallChoice, });
input!(Delete, delete, "store_plugin_data_delete", { plugin: PluginCaller, });
input!(Export, export, "store_plugin_data_export", { plugins: Option<Vec<PluginCaller>>, item_ids: Option<Vec<String>>, });
input!(Import, import, "store_plugin_data_import", { bundle: Value, item_ids: Option<std::collections::HashMap<String, String>>, });
input!(Columns, columns, "store_plugin_columns", {});
input!(ColumnValues, column_values, "store_plugin_column_values", { ids: Vec<String>, keys: Vec<String>, });
input!(UpgradeStep, upgrade_step, "store_plugin_data_upgrade_step", { plugin: Option<PluginCaller>, limit: Option<u32>, });
input!(Sweep, sweep, "store_plugin_data_sweep", {});

/// Actions that run as the calling plugin: the kernel must stamp the caller.
pub const PLUGIN_CALLER: &[&str] = &[
    "plugin.data.declare",
    "plugin.data.field.get",
    "plugin.data.field.list",
    "plugin.data.field.set",
    "plugin.data.field.setMany",
    "plugin.data.field.delete",
    "plugin.data.record.get",
    "plugin.data.record.put",
    "plugin.data.record.putMany",
    "plugin.data.record.delete",
    "plugin.data.record.list",
    "plugin.data.query",
    "plugin.data.cache.clear",
];

/// Whether `name` runs as the calling plugin.
pub fn needs_plugin_caller(name: &str) -> bool {
    PLUGIN_CALLER.contains(&name)
}

const AS_CALLER: &str = " A plugin calling it acts on its own data and leaves plugin out (the kernel names it). An API, MCP, CLI or agent client names the plugin; its grant must cover that plugin's namespace. Field and record data are the plugin's own JSON.";

pub(crate) fn definitions() -> Vec<Definition> {
    let s = json!({"type":"string"});
    let opt_s = json!({"type":["string","null"]});
    let opt_b = json!({"type":["boolean","null"]});
    let revision = json!({"type":["integer","null"],"minimum":0});
    let limit = json!({"type":["integer","null"],"minimum":1,"maximum":1000});
    let item = json!({"type":"object","properties":{"kind":{"type":"string","enum":["source","note","canvas","file","row"]},"id":s},"required":["kind","id"],"additionalProperties":false});
    let plugin = json!({"type":"string","pattern":"^[a-z0-9][a-z0-9-]*(\\.[a-z0-9][a-z0-9-]*)+$"});
    let record = json!({"type":"object","properties":{"plugin":s,"collection":s,"id":s,"scope":{"type":"string","enum":["item","plugin","cache"]},"item":{"type":"object"},"v":{"type":"integer"},"revision":{"type":"integer"},"data":{}},"required":["plugin","id","scope","v","revision","data"]});
    let opt_record = json!({"anyOf":[record, {"type":"null"}]});
    let page = json!({"type":"object","properties":{"records":{"type":"array","items":record},"cursor":opt_s},"required":["records"]});
    let usage = json!({"type":"object","properties":{"plugin":s,"state":{"type":"string","enum":["active","dormant","deleted"]},"version":{"type":"integer"},"fields":{"type":"integer"},"records":{"type":"integer"},"cacheRecords":{"type":"integer"},"bytes":{"type":"integer"},"quotaBytes":{"type":["integer","null"]},"overQuota":{"type":"boolean"}},"required":["plugin","state","version","fields","records","cacheRecords","bytes","overQuota"]});
    let written = json!({"type":"object","properties":{"id":s,"revision":{"type":"integer"}},"required":["id","revision"]});
    let report = json!({"type":"object","properties":{"plugin":s,"state":s,"path":opt_s,"entry":{"type":["object","null"]}},"required":["plugin","state"]});
    let object = json!({"type":"object"});
    let named = json!({"anyOf":[plugin.clone(), {"type":"null"}],"description":"The plugin whose data this is: a client names it; a plugin leaves it out."});
    let def = |name: &str, title: &str, description: String, mutates: bool, mut properties: Value, required: &[&str], result: Value, command: &'static str, prepare: fn(Value) -> Result<crate::PreparedCall, String>| Definition {
        spec: {
            if needs_plugin_caller(name) {
                properties["plugin"] = named.clone();
            }
            spec(name, title, &description, mutates, properties, required, result)
        },
        command,
        prepare,
    };
    let own = |text: &str| format!("{text}{AS_CALLER}");
    vec![
        def("plugin.data.declare", "Declare plugin data", own("Record the plugin's data declaration (its manifest's data section: version, item fields, collections, indexes, queryable fields) and build its JSON-path indexes. The kernel calls it when the plugin is enabled; a dormant plugin's data is reattached."), true, json!({"data":object}), &["data"], usage.clone(), "store_plugin_data_declare", declare),
        def("plugin.data.field.get", "Read a plugin field", own("Read one of the plugin's fields on an item, upgraded to the plugin's current data version; null when unset."), false, json!({"item":item,"field":s}), &["item", "field"], opt_record.clone(), "store_plugin_field_get", field_get),
        def("plugin.data.field.list", "Read an item's plugin fields", own("Read all of the plugin's fields on an item."), false, json!({"item":item}), &["item"], json!({"type":"array","items":record}), "store_plugin_field_list", field_list),
        def("plugin.data.field.set", "Set a plugin field", own("Set one of the plugin's declared fields on an item, checked against its schema. expectedRevision makes it optimistic (0: only when unset). undoable journals it as the user's edit. Returns the new revision."), true, json!({"item":item,"field":s,"data":{},"expectedRevision":revision,"undoable":opt_b}), &["item", "field", "data"], json!({"type":"integer"}), "store_plugin_field_set", field_set),
        def("plugin.data.field.setMany", "Set plugin fields", own("Set many fields in one transaction: writes are {item, field, data, expectedRevision?}. Returns the new revisions in order."), true, json!({"writes":{"type":"array","items":{"type":"object"}},"undoable":opt_b}), &["writes"], json!({"type":"array","items":{"type":"integer"}}), "store_plugin_field_set_many", field_set_many),
        def("plugin.data.field.delete", "Clear a plugin field", own("Remove one of the plugin's fields from an item; false when it was not set."), true, json!({"item":item,"field":s,"expectedRevision":revision,"undoable":opt_b}), &["item", "field"], json!({"type":"boolean"}), "store_plugin_field_delete", field_delete),
        def("plugin.data.record.get", "Read a plugin record", own("Read one record of one of the plugin's collections, upgraded; null when absent."), false, json!({"collection":s,"id":s}), &["collection", "id"], opt_record, "store_plugin_record_get", record_get),
        def("plugin.data.record.put", "Save a plugin record", own("Save a record into a declared collection, checked against its schema; the id is made when absent, item is required for item-scope collections. Returns its id and revision."), true, json!({"collection":s,"id":opt_s,"item":{"anyOf":[item, {"type":"null"}]},"data":{},"expectedRevision":revision,"undoable":opt_b}), &["collection", "data"], written.clone(), "store_plugin_record_put", record_put),
        def("plugin.data.record.putMany", "Save plugin records", own("Save many records in one transaction: writes are {collection, id?, item?, data, expectedRevision?}."), true, json!({"writes":{"type":"array","items":{"type":"object"}},"undoable":opt_b}), &["writes"], json!({"type":"array","items":written}), "store_plugin_record_put_many", record_put_many),
        def("plugin.data.record.delete", "Delete a plugin record", own("Delete one record; false when it was absent."), true, json!({"collection":s,"id":s,"expectedRevision":revision,"undoable":opt_b}), &["collection", "id"], json!({"type":"boolean"}), "store_plugin_record_delete", record_delete),
        def("plugin.data.record.list", "List plugin records", own("A collection's records in id order (only one item's with itemId), paged with cursor."), false, json!({"collection":s,"itemId":opt_s,"limit":limit,"cursor":opt_s}), &["collection"], page.clone(), "store_plugin_record_list", record_list),
        def("plugin.data.query", "Query plugin data", own("Equality lookup on a declared index: a collection's, or the item fields' when collection is null; one value per indexed path (a prefix is allowed). Paged with cursor."), false, json!({"collection":opt_s,"index":s,"equals":{"type":"array","minItems":1},"limit":limit,"cursor":opt_s}), &["index", "equals"], page, "store_plugin_data_query", query),
        def("plugin.data.cache.clear", "Clear plugin cache", own("Drop the plugin's cache records (one collection's, or all); they are rebuildable. Returns how many."), true, json!({"collection":opt_s}), &[], json!({"type":"integer"}), "store_plugin_cache_clear", cache_clear),
        def("plugin.data.list", "List plugin data", "Every plugin with data in the workspace: state (active, dormant, deleted), data version, counts, size and soft quota.".into(), false, json!({}), &[], json!({"type":"array","items":usage}), "store_plugin_data_list", list),
        def("plugin.data.uninstall", "Keep or export plugin data", "The uninstall sheet's first two choices for an explicit plugin: keep (default; the data stays dormant, still exported and synced, and is reattached on reinstall) or exportThenDelete (write a JSON file into the library's Plugin data folder, then delete, undoably). Delete alone is plugin.data.delete.".into(), true, json!({"plugin":plugin,"choice":{"type":"string","enum":["keep","exportThenDelete"]}}), &["plugin", "choice"], report.clone(), "store_plugin_data_uninstall", uninstall),
        def("plugin.data.delete", "Delete plugin data", "Delete an explicit plugin's data in this workspace (the uninstall sheet's Delete). Undoable from history until the journal entry is compacted; then it is gone for good.".into(), true, json!({"plugin":plugin}), &["plugin"], report, "store_plugin_data_delete", delete),
        def("plugin.data.export", "Export plugin data", "Plugin data as a JSON bundle (format key.pluginData): explicit plugins or all, and with itemIds only those items' data. Cache data is never included.".into(), false, json!({"plugins":{"type":["array","null"],"items":plugin},"itemIds":{"type":["array","null"],"items":s}}), &[], object.clone(), "store_plugin_data_export", export),
        def("plugin.data.import", "Import plugin data", "Take a key.pluginData bundle in. itemIds maps the bundle's item ids to this library's; data for items not here is skipped, and plugins not installed are kept dormant.".into(), true, json!({"bundle":object,"itemIds":{"type":["object","null"],"additionalProperties":s}}), &["bundle"], object.clone(), "store_plugin_data_import", import),
        def("plugin.data.columns", "List plugin columns", "The installed plugins' queryable fields: key (a plugin filter's key; plugin:<key> sorts and groups), plugin, field, label, type and options.".into(), false, json!({}), &[], json!({"type":"array","items":object}), "store_plugin_columns", columns),
        def("plugin.data.columnValues", "Read plugin columns", "For explicit item ids, the values of explicit plugin column keys they have.".into(), false, json!({"ids":{"type":"array","items":s},"keys":{"type":"array","items":s}}), &["ids", "keys"], object.clone(), "store_plugin_column_values", column_values),
        def("plugin.data.upgrade.step", "Upgrade plugin data", "The scheduler's idle job: upgrade up to limit records still at an older data version (one plugin's, or all), with the loaded plugins' upgrade functions. Returns upgraded, failed and remaining.".into(), true, json!({"plugin":{"anyOf":[plugin, {"type":"null"}]},"limit":limit}), &[], object.clone(), "store_plugin_data_upgrade_step", upgrade_step),
        def("plugin.data.sweep", "Sweep plugin data", "Maintenance: purge deleted plugins' data once their deletion can no longer be undone, and item data whose item is gone. Returns how many rows went.".into(), true, json!({}), &[], json!({"type":"integer"}), "store_plugin_data_sweep", sweep),
    ]
}
