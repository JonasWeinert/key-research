// Plugin data (plugins.md §2.8, key-store plugin_data): the `plugin.data.*` actions' commands.
// A plugin's own calls carry `callerPlugin`, which key-actions inserts from the identity main
// or the kernel stamps on the request (`$plugin`); a client cannot supply it. Target calls
// (uninstall, export, columns, …) name the plugin as `plugin`.
use super::{json_output, library_store::Library};
use crate::ipc::{Output, arg};
use key_actions::plugin_data::CALLER_ARG;
use key_store::ItemRef;
use key_store::plugin_data::{Bundle, BundleScope, DataQuery, Declaration, FieldWrite, NoUpgrader, PluginId, RecordWrite, UninstallChoice, UpgradeCursor, UpgradedValue, Upgrader};
use serde_json::{Value as Json, json};
use std::collections::HashMap;

/// Reads never run plugin code in this host: plugins run in their own runtimes (K5 workers in
/// main's pool, K8 components in the plugin host). Main upgrades a plugin's old values ahead of
/// time through its runtime (`store_plugin_data_upgrade_pending` → the plugin's `upgrade`
/// export → `store_plugin_data_upgrade_apply`) before the plugin's first data call in a
/// workspace and at idle, so a read that still meets an old value fails with a clear message.
fn upgrader() -> &'static dyn Upgrader {
    &NoUpgrader
}

fn caller(args: &Json) -> Result<PluginId, String> {
    let id = args.get(CALLER_ARG).and_then(Json::as_str).ok_or("This action runs as a plugin, and no plugin called it")?;
    PluginId::new(id)
}

fn item(args: &Json) -> Result<ItemRef, String> {
    arg(args, "item")
}

pub fn dispatch(library: &Library, command: &str, args: &Json) -> Option<Result<Output, String>> {
    let store = &library.store;
    let undoable = || arg::<Option<bool>>(args, "undoable").map(Option::unwrap_or_default);
    let result = match command {
        "store_plugin_data_declare" => (|| {
            let declaration: Declaration = arg(args, "data")?;
            json_output(store.declare_plugin_data(&caller(args)?, &declaration)?)
        })(),
        "store_plugin_field_get" => (|| json_output(store.plugin_field(&caller(args)?, &item(args)?.id, &arg::<String>(args, "field")?, upgrader())?))(),
        "store_plugin_field_list" => (|| json_output(store.plugin_fields_of(&caller(args)?, &item(args)?.id, upgrader())?))(),
        "store_plugin_field_set" => (|| {
            let write = FieldWrite { item: item(args)?, field: arg(args, "field")?, data: args.get("data").cloned().unwrap_or(Json::Null), expected_revision: arg(args, "expectedRevision")? };
            json_output(store.set_plugin_field(&caller(args)?, &write, undoable()?)?)
        })(),
        "store_plugin_field_set_many" => (|| json_output(store.set_plugin_fields(&caller(args)?, &arg::<Vec<FieldWrite>>(args, "writes")?, undoable()?)?))(),
        "store_plugin_field_delete" => (|| {
            json_output(store.delete_plugin_field(&caller(args)?, &item(args)?.id, &arg::<String>(args, "field")?, arg(args, "expectedRevision")?, undoable()?)?)
        })(),
        "store_plugin_record_get" => (|| json_output(store.plugin_record(&caller(args)?, &arg::<String>(args, "collection")?, &arg::<String>(args, "id")?, upgrader())?))(),
        "store_plugin_record_put" => (|| {
            let write = RecordWrite {
                collection: arg(args, "collection")?,
                id: arg(args, "id")?,
                item: arg(args, "item")?,
                data: args.get("data").cloned().unwrap_or(Json::Null),
                expected_revision: arg(args, "expectedRevision")?,
            };
            let (id, revision) = store.put_plugin_record(&caller(args)?, &write, undoable()?)?;
            json_output(json!({ "id": id, "revision": revision }))
        })(),
        "store_plugin_record_put_many" => (|| {
            let written = store.put_plugin_records(&caller(args)?, &arg::<Vec<RecordWrite>>(args, "writes")?, undoable()?)?;
            json_output(written.into_iter().map(|(id, revision)| json!({ "id": id, "revision": revision })).collect::<Vec<_>>())
        })(),
        "store_plugin_record_delete" => (|| {
            json_output(store.delete_plugin_record(&caller(args)?, &arg::<String>(args, "collection")?, &arg::<String>(args, "id")?, arg(args, "expectedRevision")?, undoable()?)?)
        })(),
        "store_plugin_record_list" => (|| {
            let item: Option<String> = arg(args, "itemId")?;
            let cursor: Option<String> = arg(args, "cursor")?;
            json_output(store.list_plugin_records(&caller(args)?, &arg::<String>(args, "collection")?, item.as_deref(), arg(args, "limit")?, cursor.as_deref(), upgrader())?)
        })(),
        "store_plugin_data_query" => (|| {
            let mut query: Json = args.clone();
            if let Some(object) = query.as_object_mut() {
                object.remove(CALLER_ARG);
            }
            let query: DataQuery = serde_json::from_value(query).map_err(|e| e.to_string())?;
            json_output(store.query_plugin_data(&caller(args)?, &query, upgrader())?)
        })(),
        "store_plugin_cache_clear" => (|| json_output(store.clear_plugin_cache(&caller(args)?, arg::<Option<String>>(args, "collection")?.as_deref())?))(),
        "store_plugin_data_list" => store.plugin_data_usage().and_then(json_output),
        "store_plugin_data_uninstall" => (|| {
            let plugin: PluginId = arg(args, "plugin")?;
            let choice = match arg::<String>(args, "choice")?.as_str() {
                "keep" => UninstallChoice::Keep,
                "exportThenDelete" => UninstallChoice::ExportThenDelete,
                other => return Err(format!("Unknown choice “{other}”")),
            };
            json_output(store.uninstall_plugin_data(&plugin, choice)?)
        })(),
        "store_plugin_data_delete" => (|| json_output(store.uninstall_plugin_data(&arg::<PluginId>(args, "plugin")?, UninstallChoice::Delete)?))(),
        "store_plugin_data_export" => (|| json_output(store.export_plugin_data(&BundleScope { plugins: arg(args, "plugins")?, items: arg(args, "itemIds")? })?))(),
        "store_plugin_data_import" => (|| {
            let bundle: Bundle = arg(args, "bundle")?;
            let ids: HashMap<String, String> = arg::<Option<HashMap<String, String>>>(args, "itemIds")?.unwrap_or_default();
            json_output(store.import_plugin_data(&bundle, &ids)?)
        })(),
        "store_plugin_columns" => store.plugin_columns().and_then(json_output),
        "store_plugin_column_values" => (|| json_output(store.plugin_column_values(&arg::<Vec<String>>(args, "ids")?, &arg::<Vec<String>>(args, "keys")?)?))(),
        "store_plugin_data_upgrade_step" => (|| {
            let plugin: Option<PluginId> = arg(args, "plugin")?;
            let limit = arg::<Option<u32>>(args, "limit")?.unwrap_or(200) as usize;
            json_output(store.upgrade_plugin_data_step(plugin.as_ref(), upgrader(), limit)?)
        })(),
        // Ahead-of-time upgrades by the plugin's runtime (main/plugin-runtime/upgrades.ts).
        "store_plugin_data_upgrade_pending" => (|| {
            let limit = arg::<Option<u32>>(args, "limit")?.unwrap_or(100).clamp(1, 500) as usize;
            let after: Option<UpgradeCursor> = arg(args, "after")?;
            json_output(store.pending_plugin_upgrades(&arg::<PluginId>(args, "plugin")?, limit, after.unwrap_or_default())?)
        })(),
        "store_plugin_data_upgrade_apply" => (|| {
            let values: Vec<UpgradedValue> = arg(args, "values")?;
            json_output(store.apply_plugin_upgrades(&arg::<PluginId>(args, "plugin")?, arg(args, "version")?, &values)?)
        })(),
        "store_plugin_data_sweep" => store.sweep_plugin_data().and_then(json_output),
        _ => return None,
    };
    Some(result)
}
