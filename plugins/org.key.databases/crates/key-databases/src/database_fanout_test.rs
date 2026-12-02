#[test]
fn high_fanout_database_tree_operations() {
    use super::*;
    use serde_json::json;
    let root = tempfile::tempdir().unwrap();
    let store = Store::open(root.path()).unwrap();
    let library = key_library::Library::open(root.path()).unwrap();
    let lifecycle = Lifecycle::default();
    let table = lifecycle.create(&store, &library, "Fanout").unwrap();
    let mut ops = vec![json!({"type":"addRow","rowId":"root","rank":"A","cells":{"title":"Root"}})];
    for i in 0..20_000 {
        ops.push(json!({"type":"addRow","rowId":format!("child-{i:05}"),"rank":format!("A{i:05}A"),"parentId":"root","cells":{"title":format!("Child {i}")}}));
    }
    let mut parent = "child-00000".to_owned();
    for i in 0..5 {
        let id = format!("level-{i}");
        ops.push(json!({"type":"addRow","rowId":id,"rank":"A","parentId":parent}));
        parent = id;
    }
    let ops: Vec<DatabaseOp> = serde_json::from_value(json!(ops)).unwrap();
    let revision = store.database(&table.id).unwrap().unwrap().revision;
    store.apply_database_ops(&table.id, revision, &ops).unwrap();
    let expanded = ViewSpec { nested:true, ..Default::default() };
    let collapsed = ViewSpec { nested:true, collapsed_rows:vec!["root".into()], ..Default::default() };
    let start = Instant::now();
    let first = lifecycle.window(&store, &library, &table.id, &expanded, 0, 200).unwrap();
    let first_time = start.elapsed();
    assert_eq!(first.total, 20_006);
    assert_eq!(first.rows[0].child_count, 20_000);
    assert_eq!(first.rows[0].cells["$subitems"]["refs"].as_array().unwrap().len(), 8);
    assert_eq!(first.rows[0].cells["$subitems"]["more"], 19_992);
    assert_eq!(first.rows[6].depth, 6);
    let bytes = serde_json::to_vec(&first).unwrap().len();
    assert!(bytes < 1_000_000, "window payload grew to {bytes} bytes");
    let start = Instant::now();
    let closed = lifecycle.window(&store, &library, &table.id, &collapsed, 0, 200).unwrap();
    let collapse_time = start.elapsed();
    assert_eq!(closed.total, 1);
    let start = Instant::now();
    let reopened = lifecycle.window(&store, &library, &table.id, &expanded, 0, 200).unwrap();
    let expand_time = start.elapsed();
    assert_eq!(reopened.total, first.total);
    let tail = lifecycle.cell_refs(&store, &library, &table.id, "root", "$subitems", 19_990, 50).unwrap();
    assert_eq!(tail["total"], 20_000);
    assert_eq!(tail["refs"].as_array().unwrap().len(), 10);
    assert_eq!(tail["refs"][9]["anchor"], "row:child-19999");
    assert_eq!(tail["resolvedRefs"][9]["anchorLabel"], "Child 19999");
    let hidden = ViewSpec { hidden_columns:vec!["$parent".into(), "$subitems".into()], ..expanded.clone() };
    let preview = lifecycle.window(&store, &library, &table.id, &hidden, 0, 200).unwrap();
    assert_eq!(preview.rows[0].child_count,20_000);
    assert!(preview.rows.iter().all(|row| !row.cells.contains_key("$subitems")));
    assert!(preview.resolved_refs.is_empty());
    let start = Instant::now();
    let revision = store.database(&table.id).unwrap().unwrap().revision;
    lifecycle.apply(&store, &library, &table.id, revision, &[DatabaseOp::Indent { row_id:"child-00001".into() }]).unwrap();
    let indent_time = start.elapsed();
    assert_eq!(store.database_row(&table.id, "child-00001").unwrap().unwrap().parent_id.as_deref(), Some("child-00000"));
    let start = Instant::now();
    let revision = store.database(&table.id).unwrap().unwrap().revision;
    lifecycle.apply(&store, &library, &table.id, revision, &[DatabaseOp::DeleteRow { row_id:"root".into() }]).unwrap();
    let delete_time = start.elapsed();
    assert!(store.database_row(&table.id, "child-19999").unwrap().is_none());
    let start = Instant::now();
    lifecycle.journal_step(|| store.undo()).unwrap().unwrap();
    let undo_time = start.elapsed();
    assert_eq!(store.database_row(&table.id, "child-00001").unwrap().unwrap().parent_id.as_deref(), Some("child-00000"));
    assert!(store.database_row(&table.id, "child-19999").unwrap().is_some());
    println!("Fanout 20,000: first {first_time:?}, collapse {collapse_time:?}, expand {expand_time:?}, indent {indent_time:?}, delete {delete_time:?}, undo {undo_time:?}, window {bytes} bytes");
    if !cfg!(debug_assertions) {
        for time in [first_time, collapse_time, expand_time] {
            assert!(time < Duration::from_millis(30), "release window missed 30 ms: {time:?}");
        }
        assert!(delete_time < Duration::from_millis(300), "release subtree delete missed 300 ms: {delete_time:?}");
    }
    assert!(delete_time < Duration::from_secs(10), "subtree deletion regressed: {delete_time:?}");
}
