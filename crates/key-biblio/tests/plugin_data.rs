// Plugin data of scope `item` travels with its source through CSL-JSON (plugins.md §2.8):
// written under `custom.keyPluginData`, imported with the new source, kept dormant until the
// plugin is installed. Cache data stays behind.
use key_biblio::export::{self, ExportOptions, Scope};
use key_biblio::import::{self, ImportOptions};
use key_biblio::{Format, parse};
use key_store::plugin_data::{Declaration, FieldWrite, NoUpgrader, PluginId, RecordWrite};
use key_store::{ItemRef, SourceInput, Store};
use serde_json::{Value as Json, json};

#[test]
fn csl_json_carries_item_plugin_data_both_ways() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let input: SourceInput = serde_json::from_value(json!({"kind":"reference","itemType":"article","title":"Replicated finding","year":2020,"indexStatus":"metadata"})).unwrap();
    let id = store.insert_source(input).unwrap().id;
    let plugin = PluginId::new("org.example.replications").unwrap();
    let declaration: Declaration = serde_json::from_value(json!({
        "version": 1,
        "itemFields": {"schema": {"type":"object"}},
        "collections": [{"name":"checks","scope":"item","schema":{}}, {"name":"lookups","scope":"cache","schema":{}}]
    }))
    .unwrap();
    store.declare_plugin_data(&plugin, &declaration).unwrap();
    let item = ItemRef { kind: "source".into(), id: id.clone(), anchor: None };
    store.set_plugin_field(&plugin, &FieldWrite { item: item.clone(), field: "state".into(), data: json!("failed"), expected_revision: None }, false).unwrap();
    store.put_plugin_record(&plugin, &RecordWrite { collection: "checks".into(), id: Some("c1".into()), item: Some(item), data: json!({"by":"x"}), expected_revision: None }, false).unwrap();
    store.put_plugin_record(&plugin, &RecordWrite { collection: "lookups".into(), id: Some("l1".into()), item: None, data: json!({}), expected_revision: None }, false).unwrap();

    let (text, count) = export::export(&store, &Scope { ids: Some(vec![id.clone()]), collection_id: None }, Format::CslJson, &ExportOptions::default()).unwrap();
    assert_eq!(count, 1);
    let written: Json = serde_json::from_str(&text).unwrap();
    let carried = &written[0]["custom"]["keyPluginData"]["org.example.replications"];
    assert_eq!(carried["fields"]["state"]["data"], "failed");
    assert_eq!(carried["records"][0]["id"], "c1");
    assert!(!text.contains("l1"), "cache data stayed behind");

    // Into another library: the plugin is not installed there yet.
    let other_dir = tempfile::tempdir().unwrap();
    let other = Store::open(other_dir.path()).unwrap();
    let parsed = parse(&text, Format::CslJson, &|_, _| {}).unwrap();
    assert!(parsed.records[0].plugin_data.is_some());
    let report = import::run(&other, parsed, &ImportOptions::default(), "test", &|_| {}, &|_, _| Ok(())).unwrap();
    assert!(report.warnings.is_empty(), "{:?}", report.warnings);
    let new_id = other.list_sources(&Default::default()).unwrap().items[0].id.clone();
    assert_eq!(other.plugin_data_usage().unwrap()[0].state, "dormant");
    assert_eq!(other.plugin_field(&plugin, &new_id, "state", &NoUpgrader).unwrap().unwrap().data, json!("failed"));
    assert_eq!(other.plugin_record(&plugin, "checks", "c1", &NoUpgrader).unwrap().unwrap().item.unwrap().id, new_id);
    // The carried data does not become a kept CSL variable.
    assert!(other.source(&new_id).unwrap().unwrap().properties.keys().all(|k| k != "csl.custom"));
    // Installing the plugin reattaches it.
    other.declare_plugin_data(&plugin, &declaration).unwrap();
    assert_eq!(other.plugin_data_usage().unwrap()[0].state, "active");
}
