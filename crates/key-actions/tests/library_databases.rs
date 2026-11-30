use key_actions::{ErrorCode, desktop_catalogue, desktop_routes, prepare};
use serde_json::{Value, json};

fn prepared(name: &str, args: Value) -> (String, Value) {
    let mut params = args.clone();
    params["workspaceId"] = json!("one");
    let call = prepare(name, params).unwrap_or_else(|e| panic!("{name}: {}", e.message));
    assert_eq!(call.workspace_id, "one");
    (call.command.to_string(), call.args)
}
fn rejected(name: &str, args: Value) -> String {
    let mut params = args;
    params["workspaceId"] = json!("one");
    let error = prepare(name, params).expect_err(name);
    assert_eq!(error.code, ErrorCode::InvalidParams, "{name}");
    error.message
}

#[test]
fn database_actions_prepare_exact_existing_commands_and_arguments() {
    let view = json!({"hiddenColumns":["a"],"filter":{"kind":"condition","column":"done","op":"is","value":true},"sorts":[{"column":"title","descending":true}],"group":null,"search":"","utcOffsetMinutes":-300,"nested":true,"collapsedRows":["r"]});
    for (name, args) in [
        ("library.database.create", json!({"title":"Untitled database"})),
        ("library.database.open", json!({"databaseId":"db"})),
        ("library.database.delete", json!({"databaseId":"db"})),
        ("library.database.window", json!({"databaseId":"db","view":view,"offset":0,"limit":200})),
        ("library.database.window", json!({"databaseId":"db","view":{},"offset":200,"limit":50,"group":"ready"})),
        ("library.database.window", json!({"databaseId":"db","view":{"filter":null,"sorts":[]},"offset":0,"limit":0,"group":null})),
        ("library.database.rowIds", json!({"databaseId":"db","view":view,"offset":10,"limit":100})),
        ("library.database.rowPosition", json!({"databaseId":"db","rowId":"r","view":{}})),
        ("library.database.row", json!({"databaseId":"db","rowId":"r"})),
        ("library.database.cellRefs", json!({"databaseId":"db","rowId":"r","columnId":"rel","offset":8,"limit":3})),
        ("library.database.resolve", json!({"refs":[{"kind":"source","id":"s"},{"kind":"record","id":"db","anchor":"row:r"},{"kind":"note","id":"n","anchor":null}]})),
        ("library.database.resolve", json!({"refs":[]})),
        ("library.database.suggestions", json!({"databaseId":"db","search":"Row"})),
        ("library.database.rankBetween", json!({"left":"A","right":null})),
        ("library.database.rankBetween", json!({})),
        ("library.database.operators", json!({"types":["number","checkbox","future"]})),
        ("library.database.formulaCheck", json!({"databaseId":"db","formula":"1 +"})),
        ("library.database.formulaCheck", json!({"databaseId":"db","formula":"1","columnId":null})),
        ("library.database.formulaPreview", json!({"databaseId":"db","formula":"1","rowIds":["r"],"limit":6})),
        ("library.database.formulaPreview", json!({"databaseId":"db","formula":"1","limit":6})),
        ("library.database.rollupFields", json!({"databaseId":"db","relation":"$subitems"})),
        ("library.database.residency", json!({"databaseId":"db","state":"putAway"})),
        ("library.database.residency", json!({"databaseId":"db","state":"shown"})),
    ] {
        let (command, prepared_args) = prepared(name, args.clone());
        let tail = name.trim_start_matches("library.database.");
        let snake: String = tail.chars().flat_map(|c| if c.is_ascii_uppercase() { vec!['_', c.to_ascii_lowercase()] } else { vec![c] }).collect();
        assert_eq!(command, format!("store_database_{snake}"), "{name}");
        // Omission, null, false, zero and order reach the host unchanged.
        assert_eq!(prepared_args, args, "{name}");
    }
}

#[test]
fn database_apply_keeps_every_operation_and_its_json_unchanged() {
    let ops = json!([
        {"type":"setCell","rowId":"r","columnId":"c","value":{"start":"2026-11-30","end":null}},
        {"type":"setCell","rowId":"r","columnId":"c","value":null},
        {"type":"addRow","rank":"B"},
        {"type":"addRow","rowId":"n","rank":"C","subject":{"kind":"source","id":"s"},"cells":{"title":"T","done":false},"body":"","parentId":null},
        {"type":"addRow","rowId":"m","rank":"D","subject":null,"parentId":"n"},
        {"type":"setParent","rowId":"m","parentId":null,"after":"r"},
        {"type":"setParent","rowId":"m"},
        {"type":"indent","rowId":"m"},
        {"type":"outdent","rowId":"m"},
        {"type":"deleteRow","rowId":"m"},
        {"type":"moveRow","rowId":"r","rank":"E"},
        {"type":"setDoneColumn","columnId":null},
        {"type":"setDoneColumn","columnId":"done"},
        {"type":"setBody","rowId":"r","body":"# Body"},
        {"type":"addColumn","column":{"id":"f","name":"Total","type":"formula","config":{"formula":"1 + 2"}},"index":1},
        {"type":"addColumn","column":{"id":"g","name":"Tags","type":"multiSelect","config":{"options":[]}}},
        {"type":"updateColumn","column":{"id":"f","name":"Sum","type":"formula","config":{"formula":"2"},"resultType":"number"}},
        {"type":"deleteColumn","columnId":"g"},
        {"type":"reorderColumns","columnIds":["title","f"]},
        {"type":"addView","view":{"id":"v","name":"Board","layout":"board","options":{"board":{"groupColumn":"status"}}}},
        {"type":"updateView","view":{"id":"v","name":"Board","futureSetting":true}},
        {"type":"deleteView","viewId":"v"}
    ]);
    let args = json!({"databaseId":"db","baseRevision":7,"ops":ops});
    assert_eq!(
        prepared("library.database.apply", args.clone()),
        ("store_database_apply".to_string(), args)
    );
    assert_eq!(
        prepared("library.database.apply", json!({"databaseId":"db","baseRevision":0,"ops":[]})).1,
        json!({"databaseId":"db","baseRevision":0,"ops":[]})
    );
}

#[test]
fn database_actions_reject_open_envelopes_unknown_ops_and_wrong_types() {
    for (name, args) in [
        ("library.database.open", json!({})),
        ("library.database.open", json!({"databaseId":"db","extra":1})),
        ("library.database.open", json!({"databaseId":7})),
        ("library.database.create", json!({"title":null})),
        ("library.database.window", json!({"databaseId":"db","view":{},"offset":0})),
        ("library.database.window", json!({"databaseId":"db","view":{},"offset":-1,"limit":1})),
        ("library.database.window", json!({"databaseId":"db","view":{"layout":"table"},"offset":0,"limit":1})),
        ("library.database.window", json!({"databaseId":"db","view":{},"offset":0,"limit":1,"$priority":"visible"})),
        ("library.database.rowIds", json!({"databaseId":"db","view":null,"offset":0,"limit":1})),
        ("library.database.rowPosition", json!({"databaseId":"db","rowId":"r"})),
        ("library.database.cellRefs", json!({"databaseId":"db","rowId":"r","columnId":"c","offset":0,"limit":1.5})),
        ("library.database.resolve", json!({"refs":[{"kind":"source"}]})),
        ("library.database.resolve", json!({"refs":[{"kind":"source","id":"s","title":"x"}]})),
        ("library.database.operators", json!({"types":"number"})),
        ("library.database.residency", json!({"databaseId":"db","state":"hidden"})),
        ("library.database.apply", json!({"databaseId":"db","ops":[]})),
        ("library.database.apply", json!({"databaseId":"db","baseRevision":1,"ops":[{"type":"rename"}]})),
        ("library.database.apply", json!({"databaseId":"db","baseRevision":1,"ops":[{"type":"deleteRow","rowId":"r","force":true}]})),
        ("library.database.apply", json!({"databaseId":"db","baseRevision":1,"ops":[{"type":"setCell","rowId":"r","value":1}]})),
        ("library.database.apply", json!({"databaseId":"db","baseRevision":1,"ops":[{"type":"addColumn","column":{"id":"c","name":"C"}}]})),
        ("library.database.apply", json!({"databaseId":"db","baseRevision":1,"ops":[{"type":"addView","view":[]}]})),
        ("library.database.apply", json!({"databaseId":"db","baseRevision":"1","ops":[]})),
    ] {
        rejected(name, args);
    }
    for name in ["library.database.open", "library.database.apply"] {
        let error = prepare(name, json!({"workspaceId":"all","databaseId":"db","baseRevision":1,"ops":[]})).unwrap_err();
        assert_eq!(error.code, ErrorCode::InvalidParams);
    }
}

#[test]
fn database_specs_are_explicit_closed_and_routed_to_their_handlers() {
    let catalogue = desktop_catalogue();
    let routes = desktop_routes();
    let database: Vec<_> = catalogue.actions.iter().filter(|a| a.name.starts_with("library.database.")).collect();
    assert_eq!(database.len(), 21);
    let writes: Vec<&str> = database.iter().filter(|a| a.mutates).map(|a| a.name.as_str()).collect();
    assert_eq!(writes, ["library.database.create", "library.database.delete", "library.database.apply", "library.database.addMatching", "library.database.removeAutoAdd"]);
    for spec in database {
        assert_eq!(spec.params["additionalProperties"], false, "{}", spec.name);
        assert!(spec.params["required"].as_array().unwrap().contains(&json!("workspaceId")));
        assert!(routes[&spec.name].starts_with("store_database_"), "{}", spec.name);
        if let Some(view) = spec.params["properties"].get("view") {
            assert_eq!(view["additionalProperties"], false, "{}", spec.name);
        }
    }
    let apply = catalogue.actions.iter().find(|a| a.name == "library.database.apply").unwrap();
    let variants = apply.params["properties"]["ops"]["items"]["oneOf"].as_array().unwrap();
    assert_eq!(variants.len(), 17);
    for variant in variants {
        assert_eq!(variant["additionalProperties"], false);
        assert!(variant["required"].as_array().unwrap().contains(&json!("type")));
    }
}

#[test]
fn database_ux_actions_route_links_item_views_and_bulk_adds() {
    for (name, args, command) in [
        ("library.item.view", json!({"item":{"kind":"tag","id":"malaria"}}), "store_item_view"),
        ("library.item.view", json!({"item":{"kind":"record","id":"db","anchor":"row:r"}}), "store_item_view"),
        ("library.database.addChoices", json!({"databaseId":"db","item":{"kind":"source","id":"s"}}), "store_database_add_choices"),
        ("library.database.addMatching", json!({"databaseId":"db","kind":"source","filters":[{"field":"tag","op":"is","value":"malaria","label":"malaria"}],"keepAdding":"Malaria"}), "store_database_add_matching"),
        ("library.database.addMatching", json!({"databaseId":"db","kind":"person"}), "store_database_add_matching"),
        ("library.database.autoAddRules", json!({"databaseId":"db"}), "store_database_auto_add_rules"),
        ("library.database.removeAutoAdd", json!({"databaseId":"db","ruleId":"rule"}), "store_database_remove_auto_add"),
        ("library.database.apply", json!({"databaseId":"db","baseRevision":3,"ops":[{"type":"setCellLinks","rowId":"r","columnId":"notes","refs":[{"kind":"collection","id":"c"},{"kind":"record","id":"db","anchor":"row:x"}]}]}), "store_database_apply"),
    ] {
        let (prepared_command, prepared_args) = prepared(name, args.clone());
        assert_eq!(prepared_command, command, "{name}");
        assert_eq!(prepared_args, args, "{name}");
    }
    rejected("library.database.addMatching", json!({"databaseId":"db","kind":"record"}));
    rejected("library.item.view", json!({"item":{"kind":"tag"}}));
    rejected("library.database.apply", json!({"databaseId":"db","baseRevision":3,"ops":[{"type":"setCellLinks","rowId":"r","columnId":"c"}]}));
    let catalogue = desktop_catalogue();
    for name in ["library.item.view", "library.database.addChoices", "library.database.addMatching", "library.database.autoAddRules", "library.database.removeAutoAdd"] {
        assert!(catalogue.actions.iter().any(|a| a.name == name), "{name}");
    }
}
