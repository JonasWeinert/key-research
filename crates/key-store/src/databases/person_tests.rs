// Person cells, blind views, the audit trail and windows over a large database.
use super::*;
use serde_json::json;

fn open() -> (tempfile::TempDir, Store) {
    let root = tempfile::tempdir().unwrap();
    let store = Store::open(root.path()).unwrap();
    (root, store)
}

fn schema() -> Schema {
    serde_json::from_value(json!({"columns":[
        {"id":"title","name":"Title","type":"title","config":{}},
        {"id":"year","name":"Year","type":"number","config":{}},
        {"id":"stage","name":"Stage","type":"select","config":{"options":[{"id":"screening","label":"Screening"},{"id":"included","label":"Included"}]}},
        {"id":"tiab","name":"Screening","type":"personCell","config":{"options":[{"id":"in","label":"Include"},{"id":"out","label":"Exclude"}],"blind":true,"required":2,"revealTo":["lead"],"audit":true}},
        {"id":"final","name":"Final","type":"select","config":{"options":[{"id":"in","label":"Include"},{"id":"out","label":"Exclude"}],"audit":true}}
    ],"titleColumn":"title","views":[]})).unwrap()
}

fn ops(value: serde_json::Value) -> Vec<DatabaseOp> {
    serde_json::from_value(value).unwrap()
}

#[test]
fn person_entries_are_written_one_at_a_time_and_audited() {
    let (_root, store) = open();
    store.create_database("db", &schema()).unwrap();
    let r = store.apply_database_ops("db", 1, &ops(json!([{"type":"addRow","rowId":"r1","rank":"a","cells":{"title":"Trial"}}]))).unwrap();
    let r = store.apply_database_ops_by("db", r.revision, &ops(json!([{"type":"setPersonCell","rowId":"r1","columnId":"tiab","person":"ann","value":"in"}])), None).unwrap();
    let r = store.apply_database_ops_by("db", r.revision, &ops(json!([{"type":"setPersonCell","rowId":"r1","columnId":"tiab","person":"bob","value":"out"}])), None).unwrap();
    let row = store.database_row("db", "r1").unwrap().unwrap();
    assert_eq!(row.cells["tiab"], json!({"ann":"in","bob":"out"}));
    assert_eq!(person_cell_state(&row.cells["tiab"], 2), PersonCellState::Conflict);
    let r = store.apply_database_ops_by("db", r.revision, &ops(json!([{"type":"setCell","rowId":"r1","columnId":"final","value":"in"}])), Some("lead")).unwrap();
    // A value outside the options and a person cell written whole through another person are refused.
    assert!(store.apply_database_ops("db", r.revision, &ops(json!([{"type":"setPersonCell","rowId":"r1","columnId":"tiab","person":"ann","value":"maybe"}]))).is_err());
    assert!(store.apply_database_ops("db", r.revision, &ops(json!([{"type":"setPersonCell","rowId":"r1","columnId":"final","person":"ann","value":"in"}]))).is_err());
    // An unchanged write leaves no history.
    store.apply_database_ops_by("db", r.revision, &ops(json!([{"type":"setPersonCell","rowId":"r1","columnId":"tiab","person":"ann","value":"in"}])), None).unwrap();
    let history = store.database_cell_history("db", Some("r1"), None).unwrap();
    let summary: Vec<_> = history.iter().map(|h| (h.column_id.as_str(), h.person.as_deref(), h.actor.as_deref(), h.before.clone(), h.after.clone())).collect();
    assert_eq!(summary, vec![
        // The row's arrival, then its cells.
        (ROW_HISTORY, None, None, Json::Null, json!({"parent": null, "cells": {"title": "Trial"}})),
        ("tiab", Some("ann"), Some("ann"), Json::Null, json!("in")),
        ("tiab", Some("bob"), Some("bob"), Json::Null, json!("out")),
        ("final", None, Some("lead"), Json::Null, json!("in")),
    ]);
    assert_eq!(store.database_cell_history("db", None, Some("final")).unwrap().len(), 1);
    // Unaudited columns leave no trail.
    let r = store.database("db").unwrap().unwrap();
    store.apply_database_ops("db", r.revision, &ops(json!([{"type":"setCell","rowId":"r1","columnId":"year","value":2001}]))).unwrap();
    assert_eq!(store.database_cell_history("db", Some("r1"), Some("year")).unwrap().len(), 0);
}

#[test]
fn a_viewer_sees_only_their_entries_and_cannot_filter_others() {
    let (_root, store) = open();
    store.create_database("db", &schema()).unwrap();
    store.apply_database_ops("db", 1, &ops(json!([
        {"type":"addRow","rowId":"r1","rank":"a","cells":{"title":"One","tiab":{"ann":"in","bob":"out"}}},
        {"type":"addRow","rowId":"r2","rank":"b","cells":{"title":"Two","tiab":{"ann":"in","bob":"in"}}},
        {"type":"addRow","rowId":"r3","rank":"c","cells":{"title":"Three","tiab":{"bob":"in"}}}
    ]))).unwrap();
    let mut snapshot = store.database_snapshot("db").unwrap();
    let ann = ViewSpec { viewer: Some("ann".into()), ..Default::default() };
    let window = snapshot.window(&ann, 0, 10).unwrap();
    assert_eq!(window.rows[0].cells["tiab"], json!({"ann":"in","$hidden":1}));
    assert_eq!(window.rows[2].cells["tiab"], json!({"$hidden":1}));
    // Ann's queue: records she has not screened.
    let queue = ViewSpec { viewer: Some("ann".into()), filter: Some(ViewFilter::Condition { column: "tiab".into(), op: "notMine".into(), value: json!("ann") }), ..Default::default() };
    let window = snapshot.window(&queue, 0, 10).unwrap();
    assert_eq!(window.rows.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), vec!["r3"]);
    // Filters that would reveal other entries are refused for her, allowed for the lead.
    for op in ["conflict", "agree", "is"] {
        let peek = ViewSpec { viewer: Some("ann".into()), filter: Some(ViewFilter::Condition { column: "tiab".into(), op: op.into(), value: json!("out") }), ..Default::default() };
        assert!(snapshot.window(&peek, 0, 10).is_err(), "{op}");
    }
    let mine_as_other = ViewSpec { viewer: Some("ann".into()), filter: Some(ViewFilter::Condition { column: "tiab".into(), op: "mine".into(), value: json!("bob") }), ..Default::default() };
    assert!(snapshot.window(&mine_as_other, 0, 10).is_err());
    let lead = ViewSpec { viewer: Some("lead".into()), filter: Some(ViewFilter::Condition { column: "tiab".into(), op: "conflict".into(), value: Json::Null }), ..Default::default() };
    let window = snapshot.window(&lead, 0, 10).unwrap();
    assert_eq!(window.rows.len(), 1);
    assert_eq!(window.rows[0].cells["tiab"], json!({"ann":"in","bob":"out"}));
    // No viewer (the owner's own tools, exports): everything, grouped by state.
    let grouped = ViewSpec { group: Some("tiab".into()), ..Default::default() };
    let window = snapshot.window(&grouped, 0, 10).unwrap();
    let groups: Vec<_> = window.groups.iter().map(|g| (g.value.clone(), g.count)).collect();
    assert!(groups.contains(&(json!("conflict"), 1)) && groups.contains(&(json!("agree"), 1)) && groups.contains(&(json!("pending"), 1)), "{groups:?}");
}

/// Imports 12,000 rows into a new database `id` in one apply and pages a viewer's filtered,
/// sorted view; returns how long the import and the paging took.
fn import_and_page_twelve_thousand(store: &Store, id: &str) -> (std::time::Duration, std::time::Duration) {
    store.create_database(id, &schema()).unwrap();
    let n = 12_000;
    let mut rank: Option<String> = None;
    let ranks: Vec<String> = (0..n).map(|_| { let next = rank_between(rank.as_deref(), None).unwrap(); rank = Some(next.clone()); next }).collect();
    let rows: Vec<_> = (0..n).map(|i| json!({"type":"addRow","rowId":format!("r{i:05}"),"rank":ranks[i],
        "cells":{"title":format!("Record {i}"),"year":1990 + (i % 30),"stage":if i % 7 == 0 {"included"} else {"screening"},
                 "tiab": if i % 3 == 0 { json!({"ann":"in"}) } else { Json::Null }}})).collect();
    let started = std::time::Instant::now();
    store.apply_database_ops(id, 1, &ops(Json::Array(rows))).unwrap();
    let imported = started.elapsed();
    let started = std::time::Instant::now();
    let mut snapshot = store.database_snapshot(id).unwrap();
    let spec = ViewSpec {
        viewer: Some("ann".into()),
        filter: Some(ViewFilter::All { filters: vec![
            ViewFilter::Condition { column: "stage".into(), op: "is".into(), value: json!("screening") },
            ViewFilter::Condition { column: "tiab".into(), op: "notMine".into(), value: json!("ann") },
        ] }),
        sorts: vec![ViewSort { column: "year".into(), descending: true }],
        ..Default::default()
    };
    let first = snapshot.window(&spec, 0, 100).unwrap();
    let last = snapshot.window(&spec, first.total - 50, 100).unwrap();
    let paged = started.elapsed();
    let expected = (0..n).filter(|i| i % 7 != 0 && i % 3 != 0).count();
    assert_eq!(first.total, expected);
    assert_eq!((first.rows.len(), last.rows.len()), (100, 50));
    assert_eq!(first.rows[0].cells["year"], json!(2019));
    (imported, paged)
}

#[test]
fn twelve_thousand_rows_import_in_one_apply_and_page() {
    let (_root, store) = open();
    import_and_page_twelve_thousand(&store, "db");
}

#[test]
#[ignore = "perf: timed, run alone by the merge gate's perf step"]
fn twelve_thousand_rows_import_and_page_quickly() {
    // A warm run, then the best of three, each in a fresh library: parallel tests slow single
    // runs, not the fastest one.
    let run = || {
        let (_root, store) = open();
        import_and_page_twelve_thousand(&store, "db")
    };
    run();
    let runs: Vec<_> = (0..3).map(|_| run()).collect();
    let imported = runs.iter().map(|r| r.0).min().unwrap();
    let paged = runs.iter().map(|r| r.1).min().unwrap();
    // Debug build, shared machine: generous bounds that still catch a quadratic path.
    assert!(imported.as_secs() < 30, "import took {imported:?}");
    assert!(paged.as_secs() < 10, "paging took {paged:?}");
}

#[test]
fn a_row_can_be_bound_to_an_item_once() {
    let (_root, store) = open();
    store.create_database("db", &schema()).unwrap();
    store.apply_database_ops("db", 1, &ops(json!([
        {"type":"addRow","rowId":"r1","rank":"a","cells":{"title":"One"}},
        {"type":"addRow","rowId":"r2","rank":"b","cells":{"title":"Two"}}
    ]))).unwrap();
    let rev = store.database("db").unwrap().unwrap().revision;
    let rev = store.apply_database_ops("db", rev, &ops(json!([{"type":"setSubject","rowId":"r1","subject":{"kind":"source","id":"s1"}}]))).unwrap().revision;
    assert_eq!(store.database_row("db", "r1").unwrap().unwrap().subject.unwrap().id, "s1");
    assert!(store.apply_database_ops("db", rev, &ops(json!([{"type":"setSubject","rowId":"r2","subject":{"kind":"source","id":"s1"}}]))).is_err());
    store.apply_database_ops("db", rev, &ops(json!([{"type":"setSubject","rowId":"r1","subject":null}]))).unwrap();
    assert!(store.database_row("db", "r1").unwrap().unwrap().subject.is_none());
}

#[test]
fn rows_added_and_deleted_are_in_the_audit_trail_with_their_parent() {
    let (_root, store) = open();
    store.create_database("db", &schema()).unwrap();
    let r = store.apply_database_ops_by("db", 1, &ops(json!([
        {"type":"addRow","rowId":"r1","rank":"a","cells":{"title":"Study"}},
        {"type":"addRow","rowId":"c1","rank":"b","cells":{"title":"Arm","year":2001},"parentId":"r1"}
    ])), Some("ann")).unwrap();
    store.apply_database_ops_by("db", r.revision, &ops(json!([{"type":"deleteRow","rowId":"r1"}])), Some("bob")).unwrap();
    let rows: Vec<_> = store.database_cell_history("db", None, Some(ROW_HISTORY)).unwrap().into_iter().map(|h| (h.row_id, h.actor, h.before, h.after)).collect();
    assert_eq!(rows, vec![
        ("r1".into(), Some("ann".into()), Json::Null, json!({"parent": null, "cells": {"title": "Study"}})),
        ("c1".into(), Some("ann".into()), Json::Null, json!({"parent": "r1", "cells": {"title": "Arm", "year": 2001}})),
        // Deleting the study takes its sub-row with it: both are recorded, children first.
        ("c1".into(), Some("bob".into()), json!({"parent": "r1", "cells": {"title": "Arm", "year": 2001}}), Json::Null),
        ("r1".into(), Some("bob".into()), json!({"parent": null, "cells": {"title": "Study"}}), Json::Null),
    ]);
    // A database without audited columns keeps no trail of rows either.
    let plain: Schema = serde_json::from_value(json!({"columns":[{"id":"title","name":"Title","type":"title","config":{}}],"titleColumn":"title","views":[]})).unwrap();
    store.create_database("plain", &plain).unwrap();
    store.apply_database_ops("plain", 1, &ops(json!([{"type":"addRow","rowId":"p1","rank":"a","cells":{"title":"One"}}]))).unwrap();
    assert!(store.database_cell_history("plain", None, None).unwrap().is_empty());
}
