// A plugin's column type (`plugin`): JSON cells of the plugin's declared shape, sorted,
// filtered and grouped on its sort path, kept whether the plugin is on or off.
use super::*;
use serde_json::json;

fn config() -> Json {
    json!({
        "plugin": "com.example.replications",
        "type": "replication",
        "title": "Replication",
        "value": {"type": "object", "properties": {"state": {"type": "string", "enum": ["ok", "failed", "pending"]}, "score": {"type": "number"}}, "required": ["state"], "additionalProperties": false},
        "sortPath": "$.score",
    })
}
fn schema() -> Schema {
    Schema {
        columns: vec![
            Column { id: "t".into(), name: "Title".into(), kind: "title".into(), config: json!({}) },
            Column { id: "r".into(), name: "Replication".into(), kind: "plugin".into(), config: config() },
        ],
        title_column: "t".into(),
        done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None,
        views: vec![],
    }
}
fn add(store: &Store, rank: &mut String, title: &str, value: Json) -> String {
    let row = store.save_database_row("db", None, rank, None, json!({"t": title, "r": value}).as_object().unwrap(), "").unwrap();
    *rank = rank_between(Some(rank), None).unwrap();
    row.id
}
fn titles(page: &ViewWindow) -> Vec<String> {
    page.rows.iter().map(|r| r.cells["t"].as_str().unwrap().to_string()).collect()
}

#[test]
fn values_follow_the_declared_schema_and_size() {
    let ty = column_type("plugin").unwrap();
    assert!(ty.editable());
    assert!(ty.valid(&Json::Null, &config()));
    assert!(ty.valid(&json!({"state": "ok", "score": 3}), &config()));
    assert!(!ty.valid(&json!({"state": "maybe"}), &config()));
    assert!(!ty.valid(&json!({"score": 1}), &config()));
    assert!(!ty.valid(&json!({"state": "ok", "extra": 1}), &config()));
    // Without a schema any JSON fits, up to the size limit.
    let open = json!({"plugin": "p.q", "type": "x", "title": "X"});
    assert!(ty.valid(&json!([1, 2, {"a": "b"}]), &open));
    assert!(!ty.valid(&json!("x".repeat(PLUGIN_CELL_MAX_BYTES)), &open));
    assert_eq!(ty.text(&json!({"state": "ok", "score": 3}), &config()), "3");
    assert_eq!(ty.text(&json!({"state": "ok"}), &config()), "");
    assert_eq!(ty.text(&json!({"a": 1}), &open), r#"{"a":1}"#);
}

#[test]
fn the_store_refuses_cells_outside_the_schema() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    store.create_database("db", &schema()).unwrap();
    let mut rank = rank_between(None, None).unwrap();
    assert!(store.save_database_row("db", None, &rank, None, json!({"t": "A", "r": {"state": "maybe"}}).as_object().unwrap(), "").is_err());
    let id = add(&store, &mut rank, "A", json!({"state": "ok", "score": 2}));
    let mut snapshot = store.database_snapshot("db").unwrap();
    assert!(snapshot.set_cell(&store, &id, "r", json!({"state": "nope"})).is_err());
    snapshot.set_cell(&store, &id, "r", json!({"state": "failed", "score": 9})).unwrap();
    assert_eq!(store.database_row("db", &id).unwrap().unwrap().cells["r"], json!({"state": "failed", "score": 9}));
}

#[test]
fn sorts_filters_and_groups_on_the_sort_path() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    store.create_database("db", &schema()).unwrap();
    let mut rank = rank_between(None, None).unwrap();
    add(&store, &mut rank, "Low", json!({"state": "ok", "score": 1}));
    add(&store, &mut rank, "High", json!({"state": "failed", "score": 7}));
    add(&store, &mut rank, "Mid", json!({"state": "ok", "score": 4}));
    add(&store, &mut rank, "None", Json::Null);
    let mut snapshot = store.database_snapshot("db").unwrap();
    let sorted = ViewSpec { sorts: vec![ViewSort { column: "r".into(), descending: true }], ..Default::default() };
    // Descending by score; the empty cell sorts last.
    assert_eq!(titles(&snapshot.window(&sorted, 0, 10).unwrap()), ["High", "Mid", "Low", "None"]);
    let greater = ViewSpec {
        filter: Some(ViewFilter::Condition { column: "r".into(), op: "greater".into(), value: json!(2) }),
        sorts: vec![ViewSort { column: "r".into(), descending: false }],
        ..Default::default()
    };
    assert_eq!(titles(&snapshot.window(&greater, 0, 10).unwrap()), ["Mid", "High"]);
    let empty = ViewSpec { filter: Some(ViewFilter::Condition { column: "r".into(), op: "empty".into(), value: Json::Null }), ..Default::default() };
    assert_eq!(titles(&snapshot.window(&empty, 0, 10).unwrap()), ["None"]);
    let grouped = ViewSpec { group: Some("r".into()), ..Default::default() };
    assert_eq!(snapshot.window(&grouped, 0, 10).unwrap().groups.len(), 4);
}

#[test]
fn converts_to_text_and_back_and_keeps_values_while_the_plugin_is_off() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let mut schema = schema();
    store.create_database("db", &schema).unwrap();
    let mut rank = rank_between(None, None).unwrap();
    let id = add(&store, &mut rank, "A", json!({"state": "ok", "score": 2}));
    // Whether the plugin is on is not the store's: the column and its JSON stay as written.
    assert_eq!(store.database("db").unwrap().unwrap().schema.columns[1].kind, "plugin");
    assert_eq!(store.database_row("db", &id).unwrap().unwrap().cells["r"], json!({"state": "ok", "score": 2}));
    schema.columns[1].kind = "text".into();
    schema.columns[1].config = json!({});
    store.save_database_schema("db", &schema).unwrap();
    // The text is the value's JSON; compared as JSON, since its key order follows serde_json's
    // features (a workspace build that turns on `preserve_order` keeps the written order).
    let text = store.database_row("db", &id).unwrap().unwrap().cells["r"].as_str().unwrap().to_string();
    assert_eq!(serde_json::from_str::<Json>(&text).unwrap(), json!({"state": "ok", "score": 2}));
    schema.columns[1].kind = "plugin".into();
    schema.columns[1].config = config();
    store.save_database_schema("db", &schema).unwrap();
    assert_eq!(store.database_row("db", &id).unwrap().unwrap().cells["r"], json!({"state": "ok", "score": 2}));
    // Text that does not fit is not converted (the store keeps it aside, not dropped).
    let ty = column_type("plugin").unwrap();
    assert_eq!(ty.convert(&json!("free text"), "text", &config()), None);
    assert_eq!(ty.convert(&json!(r#"{"state":"pending"}"#), "text", &config()), Some(json!({"state": "pending"})));
}
