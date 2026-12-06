// A plugin field column (`pluginField`): the row's subject's queryable plugin field, read
// from `plugin_fields` when rows load; sorted, filtered and grouped, never stored in the row.
use super::*;
use crate::plugin_data::{Declaration, FieldWrite, PluginId};
use serde_json::json;

fn plugin() -> PluginId {
    PluginId::new("org.example.replications").unwrap()
}

fn schema(key: &str) -> Schema {
    Schema {
        columns: vec![
            Column { id: "t".into(), name: "Title".into(), kind: "title".into(), config: json!({}) },
            Column { id: "s".into(), name: "Score".into(), kind: "pluginField".into(), config: json!({"key": key}) },
        ],
        title_column: "t".into(),
        done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None,
        views: vec![],
    }
}

fn titles(page: &ViewWindow) -> Vec<String> {
    page.rows.iter().map(|r| r.cells["t"].as_str().unwrap().to_string()).collect()
}

#[test]
fn shows_sorts_and_filters_the_subjects_plugin_field() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let declaration: Declaration = serde_json::from_value(json!({
        "version": 1,
        "itemFields": {"kinds": ["source"], "schema": {"type": "object", "properties": {"score": {"type": "number"}}},
                       "queryable": [{"field": "score", "label": "Score", "type": "number"}]}
    }))
    .unwrap();
    store.declare_plugin_data(&plugin(), &declaration).unwrap();
    assert!(store.create_database("bad", &schema("no key")).is_err(), "a column needs a plugin field");
    store.create_database("db", &schema("org.example.replications#score")).unwrap();
    let mut rank = rank_between(None, None).unwrap();
    for (title, score) in [("Low", Some(1)), ("High", Some(9)), ("None", None), ("Mid", Some(4))] {
        let input: crate::SourceInput = serde_json::from_value(json!({"kind": "reference", "title": title, "indexStatus": "metadata"})).unwrap();
        let source = store.insert_source(input).unwrap().id;
        let subject = ItemRef { kind: "source".into(), id: source.clone(), anchor: None };
        store.save_database_row("db", None, &rank, Some(&subject), json!({"t": title}).as_object().unwrap(), "").unwrap();
        rank = rank_between(Some(&rank), None).unwrap();
        if let Some(score) = score {
            store.set_plugin_field(&plugin(), &FieldWrite { item: subject, field: "score".into(), data: json!(score), expected_revision: None }, false).unwrap();
        }
    }
    assert!(!column_type("pluginField").unwrap().editable());
    let mut snapshot = store.database_snapshot("db").unwrap();
    let sorted = ViewSpec { sorts: vec![ViewSort { column: "s".into(), descending: true }], ..Default::default() };
    let page = snapshot.window(&sorted, 0, 10).unwrap();
    assert_eq!(titles(&page), ["High", "Mid", "Low", "None"]);
    assert_eq!(page.rows[0].cells["s"], json!(9));
    let greater = ViewSpec { filter: Some(ViewFilter::Condition { column: "s".into(), op: "greater".into(), value: json!(2) }), ..Default::default() };
    assert_eq!(titles(&snapshot.window(&greater, 0, 10).unwrap()), ["High", "Mid"]);
    let empty = ViewSpec { filter: Some(ViewFilter::Condition { column: "s".into(), op: "empty".into(), value: Json::Null }), ..Default::default() };
    assert_eq!(titles(&snapshot.window(&empty, 0, 10).unwrap()), ["None"]);
    // Never stored in the row itself.
    let db = store.read().unwrap();
    let cells: Vec<String> = db.prepare("SELECT cells FROM db_rows").unwrap().query_map([], |r| r.get(0)).unwrap().map(|r| r.unwrap()).collect();
    assert!(cells.iter().all(|c| !c.contains("\"s\"")), "{cells:?}");
}
