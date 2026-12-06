use super::*;
use super::transfer::BundleRecord;
use crate::{Filter, ListQuery, SourceInput};
use serde_json::json;
use std::collections::HashMap;

fn store() -> (tempfile::TempDir, Store) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    (dir, store)
}

fn source(store: &Store, title: &str) -> String {
    let input: SourceInput = serde_json::from_value(json!({"kind": "reference", "title": title, "indexStatus": "metadata"})).unwrap();
    store.insert_source(input).unwrap().id
}

fn plugin() -> PluginId {
    PluginId::new("org.example.replications").unwrap()
}

fn item(id: &str) -> ItemRef {
    ItemRef { kind: "source".into(), id: id.into(), anchor: None }
}

/// The replications example's data section (docs/architecture/plugin-interfaces), with
/// queryable fields and a plugin-scope and an item-scope collection added.
fn declaration(version: u32) -> Declaration {
    serde_json::from_value(json!({
        "version": version,
        "upgrade": if version > 1 { json!("upgrade-record") } else { json!(null) },
        "itemFields": {
            "kinds": ["source"],
            "schema": {
                "type": "object",
                "additionalProperties": false,
                "properties": { "state": { "type": "string", "enum": ["replicated", "failed", "pending"] }, "checkedAt": { "type": "string" }, "studies": { "type": "array" }, "score": { "type": "number" } }
            },
            "indexes": [{ "name": "byState", "paths": ["$.state"] }],
            "queryable": [
                { "field": "state", "label": "Replication", "type": "select", "options": ["replicated", "failed", "pending"] },
                { "field": "score", "label": "Replication score", "type": "number", "editable": true }
            ]
        },
        "collections": [
            { "name": "lookups", "scope": "cache", "schema": { "type": "object", "properties": { "doi": { "type": "string" } } }, "indexes": [{ "name": "byDoi", "paths": ["$.doi"], "unique": true }] },
            { "name": "studies", "scope": "workspace", "schema": { "type": "object", "required": ["doi"] }, "indexes": [{ "name": "byDoiYear", "paths": ["$.doi", "$.year"] }] },
            { "name": "checks", "scope": "item", "schema": { "type": "object" } }
        ],
        "quotaBytes": 2000
    }))
    .unwrap()
}

fn set(store: &Store, id: &str, field: &str, data: Json) -> u64 {
    store.set_plugin_field(&plugin(), &FieldWrite { item: item(id), field: field.into(), data, expected_revision: None }, false).unwrap()
}

fn plan(store: &Store, sql: &str) -> String {
    let db = store.read().unwrap();
    let mut statement = db.prepare(&format!("EXPLAIN QUERY PLAN {sql}")).unwrap();
    let rows = statement.query_map([], |r| r.get::<_, String>(3)).unwrap();
    rows.map(|r| r.unwrap()).collect::<Vec<_>>().join(" | ")
}

#[test]
fn plugin_ids_and_declarations_are_checked() {
    assert!(PluginId::new("org.example.replications").is_ok());
    for bad in ["Org.example", "single", "org..x", "org.example'; DROP TABLE sources; --", ""] {
        assert!(PluginId::new(bad).is_err(), "{bad}");
    }
    // The example manifest's own data section reads as a declaration (key-plugin-api's shape).
    let manifest: Json = serde_json::from_str(include_str!("../../../../docs/architecture/plugin-interfaces/examples/replications/manifest.json")).unwrap();
    let example: Declaration = serde_json::from_value(manifest["data"].clone()).unwrap();
    example.validate().unwrap();
    assert_eq!(example.collections[0].scope, Scope::Cache);
    assert_eq!(serde_json::from_value::<Scope>(json!("workspace")).unwrap(), Scope::Plugin);

    let mut bad = declaration(1);
    bad.item_fields.as_mut().unwrap().indexes.push(JsonIndex { name: "two".into(), paths: vec!["$.state".into(), "$.score".into()], unique: false });
    assert!(bad.validate().unwrap_err().contains("one field"));
    let mut bad = declaration(1);
    bad.collections[0].indexes[0].paths = vec!["$['doi']".into()];
    assert!(bad.validate().is_err());
    let mut bad = declaration(2);
    bad.upgrade = None;
    assert!(bad.validate().unwrap_err().contains("upgrade"));
}

#[test]
fn fields_and_records_round_trip_with_optimistic_revisions_and_schemas() {
    let (_dir, store) = store();
    let a = source(&store, "A");
    let p = plugin();
    // Nothing is written before the kernel declares the plugin's data.
    assert!(store.set_plugin_field(&p, &FieldWrite { item: item(&a), field: "state".into(), data: json!("failed"), expected_revision: None }, false).is_err());
    store.declare_plugin_data(&p, &declaration(1)).unwrap();

    assert_eq!(set(&store, &a, "state", json!("failed")), 1);
    let got = store.plugin_field(&p, &a, "state", &NoUpgrader).unwrap().unwrap();
    assert_eq!((got.data.clone(), got.v, got.revision, got.scope), (json!("failed"), 1, 1, Scope::Item));
    assert_eq!(got.item, Some(item(&a)));

    // Optimistic: a stale revision fails, the right one wins; Some(0) means "not there yet".
    let stale = FieldWrite { item: item(&a), field: "state".into(), data: json!("replicated"), expected_revision: Some(0) };
    assert!(store.set_plugin_field(&p, &stale, false).unwrap_err().contains("Stale"));
    assert_eq!(store.set_plugin_field(&p, &FieldWrite { expected_revision: Some(1), ..stale }, false).unwrap(), 2);

    // Schema, declared fields and item kinds are enforced.
    assert!(store.set_plugin_field(&p, &FieldWrite { item: item(&a), field: "state".into(), data: json!("maybe"), expected_revision: None }, false).is_err());
    assert!(store.set_plugin_field(&p, &FieldWrite { item: item(&a), field: "other".into(), data: json!(1), expected_revision: None }, false).unwrap_err().contains("does not declare"));
    assert!(store.set_plugin_field(&p, &FieldWrite { item: item("missing"), field: "state".into(), data: json!("failed"), expected_revision: None }, false).is_err());
    let note = ItemRef { kind: "note".into(), id: "x".into(), anchor: None };
    assert!(store.set_plugin_field(&p, &FieldWrite { item: note, field: "state".into(), data: json!("failed"), expected_revision: None }, false).unwrap_err().contains("not for note"));

    set(&store, &a, "score", json!(7.5));
    assert_eq!(store.plugin_fields_of(&p, &a, &NoUpgrader).unwrap().iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), ["score", "state"]);
    assert!(store.delete_plugin_field(&p, &a, "score", Some(1), false).unwrap());
    assert!(!store.delete_plugin_field(&p, &a, "score", None, false).unwrap());

    // Collections: ids are made when absent; scopes decide whether an item is named.
    let (id, revision) = store.put_plugin_record(&p, &RecordWrite { collection: "studies".into(), id: None, item: None, data: json!({"doi": "10.1/x", "year": 2020}), expected_revision: None }, false).unwrap();
    assert_eq!(revision, 1);
    let record = store.plugin_record(&p, "studies", &id, &NoUpgrader).unwrap().unwrap();
    assert_eq!((record.scope, record.data["year"].clone()), (Scope::Plugin, json!(2020)));
    assert!(store.put_plugin_record(&p, &RecordWrite { collection: "studies".into(), id: None, item: None, data: json!({"year": 1}), expected_revision: None }, false).unwrap_err().contains("required"));
    assert!(store.put_plugin_record(&p, &RecordWrite { collection: "checks".into(), id: None, item: None, data: json!({}), expected_revision: None }, false).unwrap_err().contains("belong to an item"));
    assert!(store.put_plugin_record(&p, &RecordWrite { collection: "studies".into(), id: None, item: Some(item(&a)), data: json!({"doi": "d"}), expected_revision: None }, false).is_err());
    assert!(store.put_plugin_record(&p, &RecordWrite { collection: "nope".into(), id: None, item: None, data: json!({}), expected_revision: None }, false).is_err());
    store.put_plugin_record(&p, &RecordWrite { collection: "checks".into(), id: Some("c1".into()), item: Some(item(&a)), data: json!({"ok": true}), expected_revision: None }, false).unwrap();
    for n in 0..5 {
        store.put_plugin_record(&p, &RecordWrite { collection: "checks".into(), id: Some(format!("k{n}")), item: Some(item(&a)), data: json!({"n": n}), expected_revision: None }, false).unwrap();
    }
    let first = store.list_plugin_records(&p, "checks", Some(&a), Some(4), None, &NoUpgrader).unwrap();
    assert_eq!(first.records.len(), 4);
    let rest = store.list_plugin_records(&p, "checks", Some(&a), Some(4), first.cursor.as_deref(), &NoUpgrader).unwrap();
    assert_eq!((rest.records.len(), rest.cursor), (2, None));
    assert!(store.delete_plugin_record(&p, "checks", "c1", Some(1), false).unwrap());

    // Usage and the soft quota: over it, writes still succeed and the usage says so.
    store.put_plugin_record(&p, &RecordWrite { collection: "studies".into(), id: Some("big".into()), item: None, data: json!({"doi": "x".repeat(3000)}), expected_revision: None }, false).unwrap();
    let usage = store.plugin_data_usage().unwrap();
    assert_eq!(usage.len(), 1);
    assert!(usage[0].over_quota);
    assert_eq!((usage[0].fields, usage[0].state.as_str()), (1, "active"));
}

#[test]
fn declared_indexes_are_built_used_by_queries_and_dropped_with_the_declaration() {
    let (_dir, store) = store();
    let p = plugin();
    store.declare_plugin_data(&p, &declaration(1)).unwrap();
    let indexes = store.plugin_data_indexes(&p).unwrap();
    assert_eq!(indexes.keys().cloned().collect::<Vec<_>>(), ["fields:state/byState", "records:lookups/byDoi", "records:studies/byDoiYear"]);

    let ids: Vec<String> = (0..30).map(|n| source(&store, &format!("S{n}"))).collect();
    let writes: Vec<FieldWrite> = ids.iter().enumerate().map(|(n, id)| FieldWrite { item: item(id), field: "state".into(), data: json!(if n % 3 == 0 { "failed" } else { "replicated" }), expected_revision: None }).collect();
    store.set_plugin_fields(&p, &writes, false).unwrap();
    for n in 0..20 {
        store.put_plugin_record(&p, &RecordWrite { collection: "studies".into(), id: Some(format!("s{n:02}")), item: None, data: json!({"doi": format!("10.1/{}", n % 4), "year": 2000 + n % 2}), expected_revision: None }, false).unwrap();
    }

    // Field index: equality lookup, paged by item id.
    let failed = store.query_plugin_data(&p, &DataQuery { collection: None, index: "byState".into(), equals: vec![json!("failed")], limit: Some(6), cursor: None }, &NoUpgrader).unwrap();
    assert_eq!(failed.records.len(), 6);
    let more = store.query_plugin_data(&p, &DataQuery { collection: None, index: "byState".into(), equals: vec![json!("failed")], limit: Some(6), cursor: failed.cursor.clone() }, &NoUpgrader).unwrap();
    assert_eq!((more.records.len(), more.cursor), (4, None));
    assert!(more.records.iter().all(|r| r.data == json!("failed")));
    // Two paths, both given or just the first.
    let both = store.query_plugin_data(&p, &DataQuery { collection: Some("studies".into()), index: "byDoiYear".into(), equals: vec![json!("10.1/1"), json!(2001)], limit: None, cursor: None }, &NoUpgrader).unwrap();
    assert_eq!(both.records.len(), 5);
    let prefix = store.query_plugin_data(&p, &DataQuery { collection: Some("studies".into()), index: "byDoiYear".into(), equals: vec![json!("10.1/2")], limit: None, cursor: None }, &NoUpgrader).unwrap();
    assert_eq!(prefix.records.len(), 5);
    // A unique index rejects a second record with the same value.
    store.put_plugin_record(&p, &RecordWrite { collection: "lookups".into(), id: Some("a".into()), item: None, data: json!({"doi": "same"}), expected_revision: None }, false).unwrap();
    assert!(store.put_plugin_record(&p, &RecordWrite { collection: "lookups".into(), id: Some("b".into()), item: None, data: json!({"doi": "same"}), expected_revision: None }, false).is_err());

    // The planner uses the declared expression indexes for the lookups the store runs.
    let field_plan = plan(&store, "SELECT item_id FROM plugin_fields WHERE plugin_id = 'org.example.replications' AND field = 'state' AND json_extract(data, '$') = 'failed' ORDER BY item_id");
    assert!(field_plan.contains(&indexes["fields:state/byState"]), "{field_plan}");
    assert!(!field_plan.contains("TEMP B-TREE"), "{field_plan}");
    let record_plan = plan(&store, "SELECT id FROM plugin_records WHERE plugin_id = 'org.example.replications' AND collection = 'studies' AND json_extract(data, '$.doi') = '10.1/1' AND json_extract(data, '$.year') = 2001 ORDER BY id");
    assert!(record_plan.contains(&indexes["records:studies/byDoiYear"]), "{record_plan}");

    // A new declaration without an index drops it; a changed one replaces it.
    let mut next = declaration(1);
    next.collections[1].indexes.clear();
    next.collections[0].indexes[0].unique = false;
    store.declare_plugin_data(&p, &next).unwrap();
    let after = store.plugin_data_indexes(&p).unwrap();
    assert_eq!(after.keys().cloned().collect::<Vec<_>>(), ["fields:state/byState", "records:lookups/byDoi"]);
    assert_eq!(after["fields:state/byState"], indexes["fields:state/byState"]);
    assert_ne!(after["records:lookups/byDoi"], indexes["records:lookups/byDoi"]);
    let names: Vec<String> = {
        let db = store.read().unwrap();
        let mut statement = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'plugin_data_ix_%' ORDER BY name").unwrap();
        statement.query_map([], |r| r.get(0)).unwrap().map(|r| r.unwrap()).collect()
    };
    let mut expected: Vec<String> = after.values().cloned().collect();
    expected.sort();
    assert_eq!(names, expected);
}

#[test]
fn old_records_upgrade_lazily_on_read_and_in_bulk_at_idle() {
    let (_dir, store) = store();
    let p = plugin();
    let a = source(&store, "A");
    let b = source(&store, "B");
    store.declare_plugin_data(&p, &declaration(1)).unwrap();
    set(&store, &a, "state", json!("failed"));
    set(&store, &b, "state", json!("pending"));
    store.put_plugin_record(&p, &RecordWrite { collection: "studies".into(), id: Some("s".into()), item: None, data: json!({"doi": "10.1/x"}), expected_revision: None }, false).unwrap();

    // Version 3: 1→2 upper-cases the state, 2→3 marks it.
    store.declare_plugin_data(&p, &declaration(3)).unwrap();
    let calls = std::cell::Cell::new(0);
    let upgrader = |_: &PluginId, from: u32, data: Json| -> Result<Json> {
        calls.set(calls.get() + 1);
        Ok(match (from, data) {
            (1, Json::String(s)) => json!(s.to_uppercase()),
            (2, Json::String(s)) => json!(format!("{s}!")),
            (_, Json::Object(mut o)) => {
                o.insert(format!("v{}", from + 1), json!(true));
                Json::Object(o)
            }
            (_, other) => other,
        })
    };
    let got = store.plugin_field(&p, &a, "state", &upgrader).unwrap().unwrap();
    assert_eq!((got.data, got.v), (json!("FAILED!"), 1));
    assert_eq!(calls.get(), 2);
    // Lazy: reading wrote nothing back.
    assert_eq!(store.plugin_field(&p, &a, "state", &upgrader).unwrap().unwrap().v, 1);
    // Without the plugin's code, an old record cannot be handed over.
    assert!(store.plugin_field(&p, &a, "state", &NoUpgrader).unwrap_err().contains("upgrade function"));
    // A write stores the current version.
    set(&store, &a, "score", json!(1));
    assert_eq!(store.plugin_field(&p, &a, "score", &NoUpgrader).unwrap().unwrap().v, 3);

    // Bulk at idle: in steps, until nothing is left; a failing record is skipped and counted.
    let progress = store.upgrade_plugin_data_step(None, &upgrader, 1).unwrap();
    assert_eq!((progress.upgraded, progress.remaining), (1, 2));
    let failing = |_: &PluginId, _: u32, _: Json| -> Result<Json> { Err("no".into()) };
    let progress = store.upgrade_plugin_data_step(Some(&p), &failing, 10).unwrap();
    assert_eq!((progress.upgraded, progress.failed, progress.remaining), (0, 2, 2));
    let progress = store.upgrade_plugin_data_step(Some(&p), &upgrader, 10).unwrap();
    assert_eq!(progress.remaining, 0);
    assert_eq!(store.plugin_field(&p, &b, "state", &NoUpgrader).unwrap().unwrap().data, json!("PENDING!"));
    let study = store.plugin_record(&p, "studies", "s", &NoUpgrader).unwrap().unwrap();
    assert_eq!((study.v, study.data["v3"].clone()), (3, json!(true)));

    // An older plugin cannot take over newer data.
    assert!(store.declare_plugin_data(&p, &declaration(2)).unwrap_err().contains("version 3"));
}

#[test]
fn a_runtime_upgrades_old_values_ahead_of_time() {
    let (_dir, store) = store();
    let p = plugin();
    let a = source(&store, "A");
    let b = source(&store, "B");
    store.declare_plugin_data(&p, &declaration(1)).unwrap();
    set(&store, &a, "state", json!("failed"));
    set(&store, &b, "state", json!("pending"));
    store.put_plugin_record(&p, &RecordWrite { collection: "studies".into(), id: Some("s".into()), item: None, data: json!({"doi": "10.1/x"}), expected_revision: None }, false).unwrap();
    store.declare_plugin_data(&p, &declaration(2)).unwrap();

    // Pages: the cursor moves past what a page returned.
    let first = store.pending_plugin_upgrades(&p, 2, UpgradeCursor::default()).unwrap();
    assert_eq!((first.version, first.records.len(), first.remaining), (2, 2, 1));
    assert!(first.records.iter().all(|r| r.table == UpgradeTable::Field && r.v == 1));
    let second = store.pending_plugin_upgrades(&p, 10, first.next).unwrap();
    assert_eq!((second.records.len(), second.remaining), (1, 0));
    assert_eq!(second.records[0].table, UpgradeTable::Record);

    // The runtime's answers: one upgraded, one refused by the schema, one it failed.
    let up = |r: &PendingUpgrade, data: Option<Json>| UpgradedValue { table: r.table, row: r.row, v: r.v, revision: r.revision, data, error: None };
    let answers = vec![
        up(&first.records[0], Some(json!("replicated"))),
        up(&first.records[1], Some(json!("not a state"))),
        UpgradedValue { error: Some("the plugin failed".into()), ..up(&second.records[0], None) },
    ];
    // Answers for another version are refused as a whole.
    assert!(store.apply_plugin_upgrades(&p, 3, &answers).unwrap_err().contains("version 2"));
    let progress = store.apply_plugin_upgrades(&p, 2, &answers).unwrap();
    assert_eq!((progress.upgraded, progress.failed, progress.stale, progress.remaining), (1, 2, 0, 2));
    let got = store.plugin_field(&p, &a, "state", &NoUpgrader).unwrap().unwrap();
    assert_eq!((got.data, got.v, got.revision), (json!("replicated"), 2, 2));

    // A value written since it was read is left alone (`stale`).
    let pending = store.pending_plugin_upgrades(&p, 10, UpgradeCursor::default()).unwrap();
    let b_row = pending.records.iter().find(|r| r.table == UpgradeTable::Field).unwrap().clone();
    let study = pending.records.iter().find(|r| r.table == UpgradeTable::Record).unwrap().clone();
    store.put_plugin_record(&p, &RecordWrite { collection: "studies".into(), id: Some("s".into()), item: None, data: json!({"doi": "10.1/y"}), expected_revision: None }, false).unwrap();
    let progress = store.apply_plugin_upgrades(&p, 2, &[up(&b_row, Some(json!("pending"))), up(&study, Some(json!({"doi": "10.1/x", "v2": true})))]).unwrap();
    assert_eq!((progress.upgraded, progress.stale, progress.remaining), (1, 1, 0));
    assert_eq!(store.plugin_record(&p, "studies", "s", &NoUpgrader).unwrap().unwrap().data, json!({"doi": "10.1/y"}));
}

#[test]
fn scopes_decide_what_travels_and_what_follows_the_item() {
    let (_dir, store) = store();
    let p = plugin();
    let a = source(&store, "A");
    let b = source(&store, "B");
    let c = source(&store, "C");
    store.declare_plugin_data(&p, &declaration(1)).unwrap();
    set(&store, &a, "state", json!("failed"));
    set(&store, &b, "state", json!("replicated"));
    set(&store, &b, "score", json!(4));
    store.put_plugin_record(&p, &RecordWrite { collection: "checks".into(), id: Some("b-check".into()), item: Some(item(&b)), data: json!({}), expected_revision: None }, false).unwrap();
    store.put_plugin_record(&p, &RecordWrite { collection: "lookups".into(), id: Some("l".into()), item: None, data: json!({"doi": "x"}), expected_revision: None }, false).unwrap();
    store.put_plugin_record(&p, &RecordWrite { collection: "studies".into(), id: Some("s".into()), item: None, data: json!({"doi": "x"}), expected_revision: None }, false).unwrap();

    // Cache never leaves the device; item data follows a selection; plugin data the library.
    let all = store.export_plugin_data(&BundleScope::default()).unwrap();
    let records: Vec<&str> = all.plugins[0].records.iter().map(|r| r.id.as_str()).collect();
    assert_eq!(records, ["b-check", "s"]);
    let some = store.export_plugin_data(&BundleScope { plugins: None, items: Some(vec![b.clone()]) }).unwrap();
    assert_eq!(some.plugins[0].fields.len(), 2);
    assert_eq!(some.plugins[0].records.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), ["b-check"]);
    assert!(store.export_plugin_data(&BundleScope { plugins: None, items: Some(vec![c.clone()]) }).unwrap().plugins.is_empty());
    let by_item = store.plugin_data_by_item(&[b.clone()]).unwrap();
    assert_eq!(by_item[&b][p.as_str()]["fields"]["score"]["data"], json!(4));

    // The cache can be dropped at any time.
    assert_eq!(store.clear_plugin_cache(&p, None).unwrap(), 1);

    // Trash keeps the data (restore brings it back with the item).
    store.trash_sources(&[a.clone()], true).unwrap();
    assert!(store.plugin_field(&p, &a, "state", &NoUpgrader).unwrap().is_some());

    // A merge moves the other source's fields (where the kept one has none) and records;
    // undo puts them back.
    let merged = store.merge_sources(&crate::duplicates::MergeRequest { keep: c.clone(), others: vec![b.clone()], fields: Default::default() }).unwrap();
    assert!(merged.entry.is_some());
    assert_eq!(store.plugin_field(&p, &c, "score", &NoUpgrader).unwrap().unwrap().data, json!(4));
    assert_eq!(store.list_plugin_records(&p, "checks", Some(&c), None, None, &NoUpgrader).unwrap().records.len(), 1);
    assert!(store.plugin_field(&p, &b, "score", &NoUpgrader).unwrap().is_none());
    store.undo().unwrap();
    assert_eq!(store.plugin_field(&p, &b, "score", &NoUpgrader).unwrap().unwrap().data, json!(4));
    assert!(store.plugin_field(&p, &c, "score", &NoUpgrader).unwrap().is_none());
    assert_eq!(store.list_plugin_records(&p, "checks", Some(&b), None, None, &NoUpgrader).unwrap().records.len(), 1);

    // Deleting an item for good takes its plugin data with it.
    store.delete(&[b.clone()]).unwrap();
    assert!(store.plugin_field(&p, &b, "state", &NoUpgrader).unwrap().is_none());
    assert!(store.plugin_record(&p, "checks", "b-check", &NoUpgrader).unwrap().is_none());
}

#[test]
fn an_undoable_write_is_journaled_and_undone() {
    let (_dir, store) = store();
    let p = plugin();
    let a = source(&store, "A");
    store.declare_plugin_data(&p, &declaration(1)).unwrap();
    set(&store, &a, "state", json!("failed"));
    store.set_plugin_field(&p, &FieldWrite { item: item(&a), field: "state".into(), data: json!("replicated"), expected_revision: None }, true).unwrap();
    assert_eq!(store.journal_state(1).unwrap().entries[0].label, "Set state");
    store.undo().unwrap();
    assert_eq!(store.plugin_field(&p, &a, "state", &NoUpgrader).unwrap().unwrap().data, json!("failed"));
    store.redo().unwrap();
    assert_eq!(store.plugin_field(&p, &a, "state", &NoUpgrader).unwrap().unwrap().data, json!("replicated"));
    // A plugin's own writes do not fill the user's undo history.
    let before = store.journal_state(5).unwrap().entries.len();
    set(&store, &a, "score", json!(2));
    assert_eq!(store.journal_state(5).unwrap().entries.len(), before);
}

#[test]
fn export_and_import_round_trip_into_another_library() {
    let (_dir, store) = store();
    let p = plugin();
    let a = source(&store, "A");
    store.declare_plugin_data(&p, &declaration(1)).unwrap();
    set(&store, &a, "state", json!("failed"));
    store.put_plugin_record(&p, &RecordWrite { collection: "checks".into(), id: Some("ck".into()), item: Some(item(&a)), data: json!({"n": 1}), expected_revision: None }, false).unwrap();
    store.put_plugin_record(&p, &RecordWrite { collection: "studies".into(), id: Some("s".into()), item: None, data: json!({"doi": "10.1/x"}), expected_revision: None }, false).unwrap();
    let bundle = store.export_plugin_data(&BundleScope::default()).unwrap();
    let text = serde_json::to_string(&bundle).unwrap();

    // Another library: the source has a new id there, and the plugin is not installed yet.
    let (_other_dir, other) = self::store();
    let a2 = source(&other, "A");
    let bundle: Bundle = serde_json::from_str(&text).unwrap();
    let report = other.import_plugin_data(&bundle, &HashMap::from([(a.clone(), a2.clone())])).unwrap();
    assert_eq!((report.plugins, report.fields, report.records, report.skipped), (1, 1, 2, 0));
    // Kept dormant until the plugin is installed: readable, not writable, not queryable.
    assert_eq!(other.plugin_data_usage().unwrap()[0].state, "dormant");
    assert_eq!(other.plugin_field(&p, &a2, "state", &NoUpgrader).unwrap().unwrap().data, json!("failed"));
    assert!(other.plugin_columns().unwrap().is_empty());
    other.declare_plugin_data(&p, &declaration(1)).unwrap();
    assert_eq!(other.plugin_columns().unwrap().len(), 2);
    assert_eq!(other.plugin_record(&p, "checks", "ck", &NoUpgrader).unwrap().unwrap().item, Some(item(&a2)));
    // Exporting again gives the same data.
    let again = other.export_plugin_data(&BundleScope::default()).unwrap();
    assert_eq!(again.plugins[0].records, bundle.plugins[0].records.iter().map(|r| BundleRecord { item: r.item.as_ref().map(|_| item(&a2)), ..r.clone() }).collect::<Vec<_>>());
    // Data for items not in the library is skipped; a foreign file is refused.
    let (_third_dir, third) = self::store();
    assert_eq!(third.import_plugin_data(&bundle, &HashMap::new()).unwrap().skipped, 2);
    assert!(third.import_plugin_data(&Bundle { format: "other".into(), ..bundle }, &HashMap::new()).is_err());
}

#[test]
fn uninstall_keeps_exports_or_deletes_undoably() {
    let (dir, store) = store();
    let p = plugin();
    let a = source(&store, "A");
    store.declare_plugin_data(&p, &declaration(1)).unwrap();
    set(&store, &a, "state", json!("failed"));
    store.put_plugin_record(&p, &RecordWrite { collection: "lookups".into(), id: Some("l".into()), item: None, data: json!({"doi": "x"}), expected_revision: None }, false).unwrap();

    // Keep: dormant; indexes and cache go; data stays readable and exportable.
    let kept = store.uninstall_plugin_data(&p, UninstallChoice::Keep).unwrap();
    assert_eq!(kept.state, "dormant");
    assert!(store.plugin_data_indexes(&p).unwrap().is_empty());
    assert!(set_fails(&store, &a));
    assert_eq!(store.plugin_field(&p, &a, "state", &NoUpgrader).unwrap().unwrap().data, json!("failed"));
    assert_eq!(store.export_plugin_data(&BundleScope::default()).unwrap().plugins.len(), 1);
    assert_eq!(store.plugin_data_usage().unwrap()[0].cache_records, 0);
    // Reinstalling reattaches it.
    store.declare_plugin_data(&p, &declaration(1)).unwrap();
    assert_eq!(store.plugin_data_indexes(&p).unwrap().len(), 3);
    set(&store, &a, "score", json!(3));

    // Export, then delete: a JSON file next to the library that imports again.
    let exported = store.uninstall_plugin_data(&p, UninstallChoice::ExportThenDelete).unwrap();
    let path = std::path::PathBuf::from(exported.path.clone().unwrap());
    assert!(path.starts_with(dir.path().join("Plugin data")));
    let bundle: Bundle = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
    assert_eq!(bundle.plugins[0].fields.len(), 2);
    assert_eq!(exported.state, "deleted");
    assert!(store.plugin_field(&p, &a, "state", &NoUpgrader).is_err());
    assert!(store.export_plugin_data(&BundleScope::default()).unwrap().plugins.is_empty());

    // Delete is undoable while its journal entry lasts, indexes and all.
    store.undo().unwrap();
    assert_eq!(store.plugin_field(&p, &a, "state", &NoUpgrader).unwrap().unwrap().data, json!("failed"));
    assert_eq!(store.plugin_data_indexes(&p).unwrap().len(), 3);
    store.redo().unwrap();
    assert!(store.plugin_data_indexes(&p).unwrap().is_empty());
    store.undo().unwrap();
    let deleted = store.uninstall_plugin_data(&p, UninstallChoice::Delete).unwrap();
    assert!(deleted.entry.is_some());
    assert!(store.plugin_columns().unwrap().is_empty());
    // Once the entry is compacted away, the sweep purges the rows for good.
    assert_eq!(store.sweep_plugin_data().unwrap(), 0);
    store.db().unwrap().execute("DELETE FROM journal", []).unwrap();
    assert_eq!(store.sweep_plugin_data().unwrap(), 1);
    assert!(store.plugin_data_usage().unwrap().is_empty());
    let left: i64 = store.read().unwrap().query_row("SELECT (SELECT count(*) FROM plugin_fields) + (SELECT count(*) FROM plugin_records)", [], |r| r.get(0)).unwrap();
    assert_eq!(left, 0);
    // Reinstalling after a delete starts empty.
    store.declare_plugin_data(&p, &declaration(1)).unwrap();
    assert!(store.plugin_field(&p, &a, "state", &NoUpgrader).unwrap().is_none());
}

fn set_fails(store: &Store, id: &str) -> bool {
    store.set_plugin_field(&plugin(), &FieldWrite { item: item(id), field: "state".into(), data: json!("failed"), expected_revision: None }, false).is_err()
}

#[test]
fn queryable_fields_are_properties_in_filters_search_sorting_and_columns() {
    let (_dir, store) = store();
    let p = plugin();
    let ids: Vec<String> = ["One", "Two", "Three", "Four"].iter().map(|t| source(&store, t)).collect();
    store.declare_plugin_data(&p, &declaration(1)).unwrap();
    set(&store, &ids[0], "state", json!("failed"));
    set(&store, &ids[1], "state", json!("replicated"));
    set(&store, &ids[2], "state", json!("failed"));
    for (n, id) in ids.iter().take(3).enumerate() {
        set(&store, id, "score", json!(n as f64 * 2.5));
    }

    let titles = |query: ListQuery| store.list_sources(&query).unwrap().items.iter().map(|s| s.title().to_string()).collect::<Vec<_>>();
    let filter = |op: &str, value: &str, key: &str| Filter { field: "plugin".into(), op: Some(op.into()), value: value.into(), key: Some(key.into()), ..Default::default() };
    let state = "org.example.replications#state";
    let score = "org.example.replications#score";
    assert_eq!(titles(ListQuery { filters: vec![filter("is", "failed", state)], sort: Some("title".into()), ..Default::default() }), ["One", "Three"]);
    assert_eq!(titles(ListQuery { filters: vec![Filter { value_type: Some("number".into()), ..filter("gt", "2", score) }], sort: Some("title".into()), ..Default::default() }), ["Three", "Two"]);
    assert_eq!(titles(ListQuery { filters: vec![filter("empty", "", state)], ..Default::default() }), ["Four"]);
    assert_eq!(titles(ListQuery { filters: vec![Filter { negate: true, ..filter("is", "failed", state) }], sort: Some("title".into()), ..Default::default() }), ["Four", "Two"]);
    // Sorting and grouping by the field.
    let sorted = titles(ListQuery { sorts: vec![crate::SortKey { field: format!("plugin:{score}"), descending: true }], ..Default::default() });
    assert_eq!(&sorted[..3], ["Three", "Two", "One"]);

    // The search bar knows the field by its label, with the values stored so far.
    let known = store.known_names().unwrap();
    let replication = known.properties.iter().find(|k| k.name == "Replication").unwrap();
    assert_eq!(replication.plugin_key.as_deref(), Some(state));
    let read = crate::field_query::read("replication:failed", Some(&known), crate::field_query::today()).unwrap();
    assert_eq!((read.filters[0].field.as_str(), read.filters[0].key.as_deref()), ("plugin", Some(state)));
    let picked: Filter = serde_json::from_value(serde_json::to_value(&read.filters[0]).unwrap()).unwrap();
    assert_eq!(titles(ListQuery { filters: vec![picked], sort: Some("title".into()), ..Default::default() }), ["One", "Three"]);
    let read = crate::field_query::read("\"replication score\">4", Some(&known), crate::field_query::today()).unwrap();
    let picked: Filter = serde_json::from_value(serde_json::to_value(&read.filters[0]).unwrap()).unwrap();
    assert_eq!(titles(ListQuery { filters: vec![picked], ..Default::default() }), ["Three"]);
    let fields = crate::field_query::fields(&known);
    let info = fields.iter().find(|f| f.label == "Replication").unwrap();
    assert_eq!((info.field.as_str(), info.key.as_deref()), ("plugin", Some(state)));

    // Columns: the picker's list and the values for a page of rows.
    let columns = store.plugin_columns().unwrap();
    assert_eq!(columns.iter().map(|c| c.key.as_str()).collect::<Vec<_>>(), [state, score]);
    // Only the score is the person's to change in the inspector.
    assert_eq!(columns.iter().map(|c| c.field.editable).collect::<Vec<_>>(), [false, true]);
    let values = store.plugin_column_values(&ids, &[state.into(), score.into()]).unwrap();
    assert_eq!(values[&ids[1]][state], json!("replicated"));
    assert_eq!(values[&ids[2]][score], json!(5.0));
    assert!(!values.contains_key(&ids[3]));
}

/// Every schema object outside plugin data, as SQLite reports it.
fn core_schema(store: &Store) -> Vec<(String, String, Option<String>)> {
    let db = store.read().unwrap();
    let mut statement = db.prepare("SELECT type, name, sql FROM sqlite_master WHERE tbl_name NOT LIKE 'plugin\\_%' ESCAPE '\\' ORDER BY type, name").unwrap();
    statement.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap().map(|r| r.unwrap()).collect()
}

#[test]
fn no_core_table_changes() {
    // The migration only creates plugin_* tables and indexes on them.
    let sql = include_str!("../migrations/022_plugin_data.sql");
    let statements: Vec<String> = sql.lines().filter(|l| !l.trim_start().starts_with("--")).collect::<Vec<_>>().join("\n").split(';').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect();
    assert!(!statements.is_empty());
    for statement in &statements {
        let upper = statement.to_uppercase();
        assert!(upper.starts_with("CREATE TABLE IF NOT EXISTS PLUGIN_") || (upper.starts_with("CREATE INDEX IF NOT EXISTS PLUGIN_") && upper.contains(" ON PLUGIN_")), "{statement}");
    }
    // A whole plugin data lifecycle leaves every core table, index and trigger as it was.
    let (_dir, store) = store();
    let before = core_schema(&store);
    let p = plugin();
    let a = source(&store, "A");
    store.declare_plugin_data(&p, &declaration(1)).unwrap();
    set(&store, &a, "state", json!("failed"));
    let indexed: Vec<String> = {
        let db = store.read().unwrap();
        let mut statement = db.prepare("SELECT tbl_name FROM sqlite_master WHERE name LIKE 'plugin_data_ix_%'").unwrap();
        statement.query_map([], |r| r.get(0)).unwrap().map(|r| r.unwrap()).collect()
    };
    assert!(!indexed.is_empty() && indexed.iter().all(|t| t == "plugin_fields" || t == "plugin_records"));
    store.uninstall_plugin_data(&p, UninstallChoice::Delete).unwrap();
    store.sweep_plugin_data().unwrap();
    assert_eq!(core_schema(&store), before);
}

/// On a fresh library of 100k sources: writes a field on every one, then times the write, an
/// indexed query, a library filter and an export.
fn time_a_hundred_thousand_items() -> [std::time::Duration; 4] {
    use std::time::Instant;
    let (_dir, store) = store();
    let p = plugin();
    const N: usize = 100_000;
    {
        let db = store.db().unwrap();
        let tx = db.unchecked_transaction().unwrap();
        let mut insert = tx.prepare("INSERT INTO sources(id, kind, title, index_status, added_at, updated_at) VALUES (?1, 'reference', ?2, 'metadata', 0, 0)").unwrap();
        for n in 0..N {
            insert.execute(params![format!("s{n:06}"), format!("Source {n}")]).unwrap();
        }
        drop(insert);
        tx.commit().unwrap();
    }
    store.declare_plugin_data(&p, &declaration(1)).unwrap();

    let start = Instant::now();
    for chunk in (0..N).collect::<Vec<_>>().chunks(5_000) {
        let writes: Vec<FieldWrite> = chunk
            .iter()
            .map(|n| FieldWrite { item: item(&format!("s{n:06}")), field: "state".into(), data: json!(if n % 100 == 0 { "failed" } else { "replicated" }), expected_revision: None })
            .collect();
        store.set_plugin_fields(&p, &writes, false).unwrap();
    }
    let write = start.elapsed();

    let start = Instant::now();
    let mut found = 0;
    let mut cursor = None;
    loop {
        let page = store.query_plugin_data(&p, &DataQuery { collection: None, index: "byState".into(), equals: vec![json!("failed")], limit: Some(500), cursor: cursor.clone() }, &NoUpgrader).unwrap();
        found += page.records.len();
        cursor = page.cursor;
        if cursor.is_none() {
            break;
        }
    }
    let query = start.elapsed();
    assert_eq!(found, N / 100);

    let start = Instant::now();
    let page = store
        .list_sources(&ListQuery {
            filters: vec![Filter { field: "plugin".into(), op: Some("is".into()), value: "failed".into(), key: Some("org.example.replications#state".into()), ..Default::default() }],
            limit: Some(50),
            ..Default::default()
        })
        .unwrap();
    let filter = start.elapsed();
    assert_eq!(page.total, N / 100);

    let start = Instant::now();
    let bundle = store.export_plugin_data(&BundleScope::default()).unwrap();
    let export = start.elapsed();
    assert_eq!(bundle.plugins[0].fields.len(), N);
    [write, query, filter, export]
}

#[test]
#[ignore = "perf: timed, run alone by the merge gate's perf step"]
fn a_hundred_thousand_items_stay_fast() {
    // A warm run, then the best of three, each on a fresh library so the writes stay first
    // writes: parallel tests slow single runs, not the fastest one.
    time_a_hundred_thousand_items();
    let runs: Vec<_> = (0..3).map(|_| time_a_hundred_thousand_items()).collect();
    let best = |i: usize| runs.iter().map(|r| r[i]).min().unwrap();
    let (write, query, filter, export) = (best(0), best(1), best(2), best(3));
    eprintln!("100k items: write {write:?}, indexed query {query:?}, library filter {filter:?}, export {export:?}");
    // Debug-build bounds, generous for a loaded machine; release is far quicker.
    assert!(write.as_secs() < 60, "write {write:?}");
    assert!(query.as_millis() < 2_000, "query {query:?}");
    assert!(filter.as_secs() < 10, "filter {filter:?}");
    assert!(export.as_secs() < 30, "export {export:?}");
}

#[test]
fn writes_stop_at_the_hard_ceiling_and_roll_back() {
    use super::{Declaration, hard_quota, MAX_VALUE_BYTES};
    assert_eq!(hard_quota(&Declaration { quota_bytes: Some(2_000), ..Default::default() }), 16 * 1024 * 1024, "at least 16 MB past a small soft quota");
    assert_eq!(hard_quota(&Declaration { quota_bytes: Some(10 * 1024 * 1024), ..Default::default() }), 160 * 1024 * 1024);
    assert_eq!(hard_quota(&Declaration::default()), 64 * 1024 * 1024);
    assert_eq!(hard_quota(&Declaration { quota_bytes: Some(u64::MAX), ..Default::default() }), 512 * 1024 * 1024);
    let (_dir, store) = store();
    let plugin = PluginId::new("org.example.bulky").unwrap();
    let declaration: Declaration = serde_json::from_value(json!({
        "version": 1, "quotaBytes": 1000,
        "collections": [{"name": "blobs", "scope": "plugin", "schema": {"type": "object"}}]
    }))
    .unwrap();
    store.declare_plugin_data(&plugin, &declaration).unwrap();
    let put = |id: &str, size: usize| store.put_plugin_record(&plugin, &RecordWrite { collection: "blobs".into(), id: Some(id.into()), item: None, data: json!({"b": "x".repeat(size)}), expected_revision: None }, false);
    let too_big = put("one", MAX_VALUE_BYTES + 1).unwrap_err();
    assert!(too_big.starts_with("quota_exceeded: "), "{too_big}");
    // Past the soft quota (1000 bytes) writes still succeed, up to the 16 MB ceiling.
    for i in 0..16 {
        put(&format!("r{i}"), 1_000_000).unwrap();
    }
    let over = put("last", 1_000_000).unwrap_err();
    assert!(over.starts_with("quota_exceeded: "), "{over}");
    assert!(store.plugin_record(&plugin, "blobs", "last", &NoUpgrader).unwrap().is_none(), "the refused write rolled back");
    let usage = store.plugin_data_usage().unwrap();
    assert!(usage.iter().any(|u| u.plugin == "org.example.bulky" && u.over_quota && u.bytes <= 16 * 1024 * 1024));
}

#[test]
fn searchable_fields_feed_keyword_search_one_source_at_a_time() {
    let (_dir, store) = store();
    let a = source(&store, "Plain title one");
    let b = source(&store, "Plain title two");
    let mut searchable = declaration(1);
    {
        let fields = searchable.item_fields.as_mut().unwrap();
        fields.schema["properties"]["verdict"] = json!({ "type": "string" });
        fields.queryable.push(serde_json::from_value(json!({ "field": "verdict", "label": "Verdict", "type": "text", "searchable": true })).unwrap());
    }
    store.declare_plugin_data(&plugin(), &searchable).unwrap();
    let found = |text: &str| -> Vec<String> {
        let query = crate::SearchQuery { text: text.into(), mode: Some("keyword".into()), ..Default::default() };
        store.search(&query, None).unwrap().hits.into_iter().map(|h| h.source_id).collect()
    };
    set(&store, &a, "verdict", json!("Wobbly replications everywhere"));
    // Not searchable: a select field's value stays out of the index.
    set(&store, &b, "state", json!("failed"));
    assert_eq!(found("wobbly"), vec![a.clone()]);
    // Through the stems as well ("replicated" finds "replications").
    assert_eq!(found("replicated"), vec![a.clone()]);
    assert!(found("failed").is_empty());
    let hit = store.search(&crate::SearchQuery { text: "wobbly".into(), mode: Some("keyword".into()), ..Default::default() }, None).unwrap();
    assert_eq!(hit.hits[0].fields.iter().map(|f| f.field.as_str()).collect::<Vec<_>>(), ["plugins"]);
    // Clearing the field takes it out of search.
    store.delete_plugin_field(&plugin(), &a, "verdict", None, false).unwrap();
    assert!(found("wobbly").is_empty());
    // An undoable write and its undo.
    store.set_plugin_field(&plugin(), &FieldWrite { item: item(&b), field: "verdict".into(), data: json!("sturdy"), expected_revision: None }, true).unwrap();
    assert_eq!(found("sturdy"), vec![b.clone()]);
    store.undo().unwrap();
    assert!(found("sturdy").is_empty());
    // A declaration that turns `searchable` off re-indexes only the sources holding the field.
    set(&store, &a, "verdict", json!("Wobbly again"));
    assert_eq!(found("wobbly"), vec![a.clone()]);
    let mut off = searchable.clone();
    off.item_fields.as_mut().unwrap().queryable.last_mut().unwrap().searchable = false;
    store.declare_plugin_data(&plugin(), &off).unwrap();
    assert!(found("wobbly").is_empty());
    store.declare_plugin_data(&plugin(), &searchable).unwrap();
    assert_eq!(found("wobbly"), vec![a.clone()]);
    // A dormant plugin's fields leave search; reinstalling brings them back.
    store.uninstall_plugin_data(&plugin(), UninstallChoice::Keep).unwrap();
    assert!(found("wobbly").is_empty());
    store.declare_plugin_data(&plugin(), &searchable).unwrap();
    assert_eq!(found("wobbly"), vec![a]);
}

/// A library from before searchable plugin fields: `sources_fts` gains its column on open,
/// rows kept, and the sources' stems are refilled without touching the passages'.
#[test]
fn older_search_tables_gain_the_plugins_column_on_open() {
    let dir = tempfile::tempdir().unwrap();
    let id = {
        let store = Store::open(dir.path()).unwrap();
        let id = source(&store, "Predicting outcomes");
        let db = store.db().unwrap();
        db.execute_batch(
            "CREATE VIRTUAL TABLE old_fts USING fts5(title, creators, container, abstract, tags, notes, identifiers, tokenize='unicode61 remove_diacritics 2');
             INSERT INTO old_fts(rowid, title, creators, container, abstract, tags, notes, identifiers) SELECT rowid, title, creators, container, abstract, tags, notes, identifiers FROM sources_fts;
             DROP TABLE sources_fts; ALTER TABLE old_fts RENAME TO sources_fts;
             DROP TABLE sources_stem;
             CREATE VIRTUAL TABLE sources_stem USING fts5(title, creators, container, abstract, tags, notes, identifiers, content='', contentless_delete=1, tokenize='unicode61 remove_diacritics 2');
             INSERT OR REPLACE INTO meta(key, value) VALUES ('stemIndex', '1');",
        )
        .unwrap();
        id
    };
    let store = Store::open(dir.path()).unwrap();
    assert_eq!(crate::stem::phase(&store.read().unwrap()).unwrap(), crate::stem::Phase::SourcesOnly(0));
    let query = crate::SearchQuery { text: "predicting".into(), mode: Some("keyword".into()), ..Default::default() };
    assert_eq!(store.search(&query, None).unwrap().hits[0].source_id, id);
    assert!(store.backfill_stems(100).unwrap());
    assert_eq!(crate::stem::phase(&store.read().unwrap()).unwrap(), crate::stem::Phase::Done);
    let stemmed = crate::SearchQuery { text: "predicted".into(), mode: Some("keyword".into()), ..Default::default() };
    assert_eq!(store.search(&stemmed, None).unwrap().hits[0].source_id, id);
}
