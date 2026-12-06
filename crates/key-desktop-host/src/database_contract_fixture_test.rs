#[test]
fn database_contract_fixtures_match_dispatch() {
    const CHILD: &str = "KEY_DATABASE_FIXTURE_CHILD";
    if std::env::var_os(CHILD).is_none() {
        let mut child = std::process::Command::new(std::env::current_exe().unwrap());
        child.args(["--exact", "backend::tests::database_contract_fixtures_match_dispatch", "--nocapture", "--test-threads=1"])
            .env(CHILD, "1").env("KEY_OPENALEX_ENABLED", "0").env("KEY_INDEX_EMBEDDINGS", "0")
            .env("KEY_CONNECTORS_NO_AUTO_CHECK", "1");
        let output = child.output().unwrap();
        print!("{}", String::from_utf8_lossy(&output.stdout));
        eprint!("{}", String::from_utf8_lossy(&output.stderr));
        assert!(output.status.success(), "database fixture test failed");
        return;
    }
    let root = tempfile::tempdir().unwrap();
    let host = Host::new(root.path().to_path_buf()).unwrap();
    let runtime = tokio::runtime::Builder::new_multi_thread().worker_threads(2).build().unwrap();
    let headers = http::HeaderMap::new();
    let call = |name: &str, args: serde_json::Value| {
        let result = runtime.block_on(host.dispatch(name, &args, &[], &headers)).unwrap();
        let ipc::Output::Json(value) = result else { panic!("expected JSON for {name}") };
        value
    };
    let created = call("store_database_create", serde_json::json!({"title":"Fixture"}));
    let id = created["id"].as_str().unwrap();
    let page = host.legacy.save_record(None, "page", "Subject", &serde_json::json!({}), "", None).unwrap();
    host.library.store.save_property_definition("Score", &serde_json::json!({"type":"number"})).unwrap();
    let open = call("store_database_open", serde_json::json!({"databaseId":id}));
    let setup = call("store_database_apply", serde_json::json!({"databaseId":id,"baseRevision":open["revision"],"ops":[
        {"type":"addColumn","column":{"id":"status","name":"Status","type":"select","config":{"options":[{"id":"ready","name":"Ready","color":"green"},{"id":"review","name":"Review","color":"blue"}]}}},
        {"type":"addColumn","column":{"id":"done","name":"Done","type":"checkbox","config":{}}},
        {"type":"addColumn","column":{"id":"date","name":"Date","type":"date","config":{}}},
        {"type":"addColumn","column":{"id":"relation","name":"Relation","type":"relation","config":{}}},
        {"type":"addColumn","column":{"id":"lookup","name":"Lookup","type":"lookup","config":{"field":"title"}}},
        {"type":"addColumn","column":{"id":"formula","name":"Formula","type":"formula","config":{"formula":"{Title}"}}},
        {"type":"addColumn","column":{"id":"bad","name":"Bad","type":"formula","config":{"formula":"1 / 0"}}},
        {"type":"addColumn","column":{"id":"ambiguous","name":"Ambiguous","type":"formula","config":{"formula":"list(1, 2)"}}},
        {"type":"addColumn","column":{"id":"progress","name":"Progress","type":"rollup","config":{"relation":"$subitems","field":"done","fn":"percentChecked"}}},
        {"type":"addRow","rowId":"parent","rank":"A","subject":{"kind":"record","id":page.id},"cells":{"status":"ready","date":"2026-12-01","relation":[{"kind":"record","id":"missing"}]}},
        {"type":"addRow","rowId":"child","rank":"B","parentId":"parent","cells":{"title":"Child","status":"review","done":true,"date":{"start":"2026-12-02","end":"2026-12-04"}}}
    ]}));
    let open = call("store_database_open", serde_json::json!({"databaseId":id}));
    let window = |view: serde_json::Value, group: Option<&str>| {
        let mut args = serde_json::json!({"databaseId":id,"view":view,"offset":0,"limit":20});
        if let Some(group) = group { args["group"] = group.into(); }
        call("store_database_window", args)
    };
    let bounds = serde_json::json!({"start":"2026-12-01T00:00:00+00:00","end":"2026-12-03T23:59:59+00:00"});
    let mut fixture = serde_json::json!({
        "open":open,
        "table":window(serde_json::json!({"group":"status"}), None),
        "list":window(serde_json::json!({"nested":true}), None),
        "gallery":window(serde_json::json!({}), None),
        "board":window(serde_json::json!({"group":"status"}), Some("ready")),
        "calendar":window(serde_json::json!({"filter":{"kind":"condition","column":"date","op":"between","value":bounds}}), None),
        "timeline":window(serde_json::json!({"nested":true,"filter":{"kind":"condition","column":"date","op":"between","value":bounds}}), None),
        "fields":call("store_database_rollup_fields", serde_json::json!({"databaseId":id,"relation":"$subitems"})),
        "sourceFields":call("store_database_rollup_fields", serde_json::json!({"databaseId":id,"relation":"relation"})),
        "check":call("store_database_formula_check", serde_json::json!({"databaseId":id,"formula":"{Title}"})),
        "invalidCheck":call("store_database_formula_check", serde_json::json!({"databaseId":id,"formula":"1 +"})),
        "apply":call("store_database_apply", serde_json::json!({"databaseId":id,"baseRevision":setup["revision"],"ops":[{"type":"setCell","rowId":"child","columnId":"title","value":"Updated"}]}))
    });
    let refs: Vec<_> = (0..12).map(|i| serde_json::json!({"kind":"record","id":format!("ref-{i}")})).collect();
    call("store_database_apply", serde_json::json!({"databaseId":id,"baseRevision":fixture["apply"]["revision"],"ops":[{"type":"setCell","rowId":"parent","columnId":"relation","value":refs}]}));
    fixture["paging"] = window(serde_json::json!({}), None);
    fixture["hidden"] = window(serde_json::json!({"hiddenColumns":["relation","$subitems","$parent"]}), None);
    assert_eq!(fixture["paging"]["rows"][0]["cells"]["relation"]["more"], 4);
    assert_eq!(fixture["paging"]["rows"][0]["cells"]["relation"]["refs"].as_array().unwrap().len(), 8);
    assert!(!fixture["hidden"]["rows"][0]["cells"].as_object().unwrap().contains_key("relation"));
    assert!(!fixture["paging"]["resolvedRefs"].as_array().unwrap().iter().any(|item| item["id"] == "ref-8"));
    fixture["cellRefs"] = call("store_database_cell_refs", serde_json::json!({"databaseId":id,"rowId":"parent","columnId":"relation","offset":8,"limit":3}));
    assert_eq!(fixture["cellRefs"]["total"],12);
    assert_eq!(fixture["cellRefs"]["refs"][0]["id"],"ref-8");
    assert_eq!(fixture["cellRefs"]["resolvedRefs"].as_array().unwrap().len(),3);
    // Ids and clocks are generated by the host. Normalize them before comparison, preserving all response shapes.
    fn normalize(value: &mut serde_json::Value, id: &str, page: &str) {
        match value {
            serde_json::Value::Object(map) => {
                // A journal entry's id, clock and device change on every run (history v2).
                if map.contains_key("hlc") {
                    for (key, fixed) in [("id", "fixture-entry"), ("hlc", "fixture-hlc"), ("device", "fixture-device")] {
                        if map.contains_key(key) { map.insert(key.into(), fixed.into()); }
                    }
                }
                for (key, value) in map {
                if matches!(key.as_str(), "createdAt" | "updatedAt") { *value = 0.into(); }
                else {
                    normalize(value, id, page);
                    if key == "resolvedRefs" {
                        value.as_array_mut().unwrap().sort_by_key(|item| serde_json::to_string(item).unwrap());
                    }
                }
            }},
            serde_json::Value::Array(items) => for item in items { normalize(item, id, page); },
            serde_json::Value::String(s) if s == id => *s = "fixture-db".into(),
            serde_json::Value::String(s) if s == page => *s = "fixture-subject".into(),
            _ => {}
        }
    }
    normalize(&mut fixture, id, &page.id);
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../apps/key-office/apps/key/src/renderer/fixtures/database-host.json");
    if std::env::var_os("KEY_WRITE_DATABASE_FIXTURES").is_some() {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, format!("{}\n", serde_json::to_string_pretty(&fixture).unwrap())).unwrap();
    } else {
        let expected: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        assert_eq!(fixture, expected);
    }
}
