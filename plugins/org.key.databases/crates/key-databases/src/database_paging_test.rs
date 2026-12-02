#[test]
fn database_previews_preserve_complete_rollup_inputs() {
    use serde_json::json;
    for formula in [false, true] {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Paging").unwrap();
        let refs: Vec<_> = (0..12).map(|i| json!({"kind":"record","id":table.id,"anchor":format!("row:target-{i}")})).collect();
        let mut ops = vec![
            json!({"type":"addColumn","column":{"id":"links","name":"Links","type":"relation","config":{"targetDatabase":table.id}}}),
            json!({"type":"addColumn","column":{"id":"count","name":"Count","type":"rollup","config":{"relation":"links","field":null,"fn":"count"}}}),
            json!({"type":"addRow","rowId":"root","rank":"A","cells":{"title":"Root","links":refs}}),
        ];
        if formula { ops.push(json!({"type":"addColumn","column":{"id":"formula","name":"Formula","type":"formula","config":{"formula":"{Count} + 1"}}})); }
        for i in 0..12 { ops.push(json!({"type":"addRow","rowId":format!("target-{i}"),"rank":format!("B{i:02}A")})); }
        let ops: Vec<DatabaseOp> = serde_json::from_value(json!(ops)).unwrap();
        let revision = store.database(&table.id).unwrap().unwrap().revision;
        store.apply_database_ops(&table.id,revision,&ops).unwrap();
        let visible = lifecycle.window(&store,&library,&table.id,&ViewSpec::default(),0,1).unwrap();
        assert_eq!(visible.rows[0].cells["links"]["more"],4);
        assert_eq!(visible.rows[0].cells["count"],12);
        if formula { assert_eq!(visible.rows[0].cells["formula"],13); }
        let hidden = ViewSpec { hidden_columns:vec!["links".into()], ..Default::default() };
        let window = lifecycle.window(&store,&library,&table.id,&hidden,0,1).unwrap();
        assert!(!window.rows[0].cells.contains_key("links"));
        assert_eq!(window.rows[0].cells["count"],12);
        assert!(window.resolved_refs.is_empty());
        for ids in [vec![], vec!["root".into()]] {
            let preview = lifecycle.formula_preview(&store,&library,&table.id,"{Count} + 1",&ids,1).unwrap();
            assert_eq!(preview["rows"][0]["value"],13);
        }
    }
}
