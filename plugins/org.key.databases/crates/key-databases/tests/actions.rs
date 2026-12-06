//! Databases' typed actions (moved from key-actions' databases.rs): each prepares its host
//! command with the arguments the command always took, checked against the manifest.
use key_plugin::{Host, Plugins, Store};
use serde_json::{Value, json};

fn plugins() -> (tempfile::TempDir, Plugins) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    (dir, Plugins::new(vec![key_databases::plugin()], Host::new(store)))
}

fn prepare(name: &str, params: Value) -> Result<(String, Value), String> {
    let (_dir, plugins) = plugins();
    match plugins.prepare(name, params) {
        Some(Ok(call)) => {
            assert_eq!(call.workspace_id, "one");
            Ok((call.command.to_string(), call.args))
        }
        Some(Err(e)) => Err(format!("{e:?}")),
        None => Err(format!("{name} is not the package's")),
    }
}
fn prepared(name: &str, args: Value) -> (String, Value) {
    let mut params = args.clone();
    params["workspaceId"] = json!("one");
    prepare(name, params).unwrap_or_else(|e| panic!("{name}: {e}"))
}
fn rejected(name: &str, args: Value) -> String {
    let mut params = args;
    params["workspaceId"] = json!("one");
    prepare(name, params).expect_err(name)
}
fn specs() -> Vec<Value> {
    key_databases::plugin().specs()
}
fn route(name: &str) -> &'static str {
    key_databases::plugin().actions.iter().find(|(a, _)| *a == name).map(|(_, c)| *c).unwrap()
}

#[test]
fn database_actions_prepare_exact_existing_commands_and_arguments() {
    let view = json!({"hiddenColumns":["a"],"filter":{"kind":"condition","column":"done","op":"is","value":true},"sorts":[{"column":"title","descending":true}],"group":null,"search":"","utcOffsetMinutes":-300,"nested":true,"collapsedRows":["r"]});
    for (name, args) in [
        ("database.create", json!({"title":"Untitled database"})),
        ("database.open", json!({"databaseId":"db"})),
        ("database.delete", json!({"databaseId":"db"})),
        ("database.window", json!({"databaseId":"db","view":view,"offset":0,"limit":200})),
        ("database.window", json!({"databaseId":"db","view":{},"offset":200,"limit":50,"group":"ready"})),
        ("database.window", json!({"databaseId":"db","view":{"filter":null,"sorts":[]},"offset":0,"limit":0,"group":null})),
        ("database.rowIds", json!({"databaseId":"db","view":view,"offset":10,"limit":100})),
        ("database.rowPosition", json!({"databaseId":"db","rowId":"r","view":{}})),
        ("database.row", json!({"databaseId":"db","rowId":"r"})),
        ("database.cellRefs", json!({"databaseId":"db","rowId":"r","columnId":"rel","offset":8,"limit":3})),
        ("database.resolve", json!({"refs":[{"kind":"source","id":"s"},{"kind":"record","id":"db","anchor":"row:r"},{"kind":"note","id":"n","anchor":null}]})),
        ("database.resolve", json!({"refs":[]})),
        ("database.suggestions", json!({"databaseId":"db","search":"Row"})),
        ("database.cell.linkMatching", json!({"databaseId":"db","rowId":"r","columnId":"rel","search":"Row"})),
        ("database.cell.linkMatching", json!({"databaseId":"db","rowId":"r","columnId":"rel","search":"Row","apply":true})),
        ("database.rankBetween", json!({"left":"A","right":null})),
        ("database.rankBetween", json!({})),
        ("database.operators", json!({"types":["number","checkbox","future"]})),
        ("database.formula.check", json!({"databaseId":"db","formula":"1 +"})),
        ("database.formula.check", json!({"databaseId":"db","formula":"1","columnId":null})),
        ("database.formula.previewRows", json!({"databaseId":"db","formula":"1","rowIds":["r"],"limit":6})),
        ("database.formula.previewRows", json!({"databaseId":"db","formula":"1","limit":6})),
        ("database.rollupFields", json!({"databaseId":"db","relation":"$subitems"})),
    ] {
        let (command, prepared_args) = prepared(name, args.clone());
        let tail = match name {
            "database.formula.check" => "formulaCheck",
            "database.formula.previewRows" => "formulaPreview",
            "database.cell.linkMatching" => "linkMatching",
            other => other.trim_start_matches("database."),
        };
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
        prepared("database.apply", args.clone()),
        ("store_database_apply".to_string(), args)
    );
    assert_eq!(
        prepared("database.apply", json!({"databaseId":"db","baseRevision":0,"ops":[]})).1,
        json!({"databaseId":"db","baseRevision":0,"ops":[]})
    );
}

#[test]
fn database_actions_reject_open_envelopes_unknown_ops_and_wrong_types() {
    for (name, args) in [
        ("database.open", json!({})),
        ("database.open", json!({"databaseId":"db","extra":1})),
        ("database.open", json!({"databaseId":7})),
        ("database.create", json!({"title":null})),
        ("database.window", json!({"databaseId":"db","view":{},"offset":0})),
        ("database.window", json!({"databaseId":"db","view":{},"offset":-1,"limit":1})),
        ("database.window", json!({"databaseId":"db","view":{"layout":"table"},"offset":0,"limit":1})),
        ("database.window", json!({"databaseId":"db","view":{},"offset":0,"limit":1,"$priority":"visible"})),
        ("database.rowIds", json!({"databaseId":"db","view":null,"offset":0,"limit":1})),
        ("database.rowPosition", json!({"databaseId":"db","rowId":"r"})),
        ("database.cellRefs", json!({"databaseId":"db","rowId":"r","columnId":"c","offset":0,"limit":1.5})),
        ("database.resolve", json!({"refs":[{"kind":"source"}]})),
        ("database.resolve", json!({"refs":[{"kind":"source","id":"s","title":"x"}]})),
        ("database.operators", json!({"types":"number"})),
        ("database.apply", json!({"databaseId":"db","ops":[]})),
        ("database.apply", json!({"databaseId":"db","baseRevision":1,"ops":[{"type":"rename"}]})),
        ("database.apply", json!({"databaseId":"db","baseRevision":1,"ops":[{"type":"deleteRow","rowId":"r","force":true}]})),
        ("database.apply", json!({"databaseId":"db","baseRevision":1,"ops":[{"type":"setCell","rowId":"r","value":1}]})),
        ("database.apply", json!({"databaseId":"db","baseRevision":1,"ops":[{"type":"addColumn","column":{"id":"c","name":"C"}}]})),
        ("database.apply", json!({"databaseId":"db","baseRevision":1,"ops":[{"type":"addView","view":[]}]})),
        ("database.apply", json!({"databaseId":"db","baseRevision":"1","ops":[]})),
    ] {
        rejected(name, args);
    }
    for name in ["database.open", "database.apply"] {
        assert!(prepare(name, json!({"workspaceId":"all","databaseId":"db","baseRevision":1,"ops":[]})).is_err(), "{name}");
    }
}

#[test]
fn database_specs_are_explicit_closed_and_routed_to_their_handlers() {
    let specs = specs();
    let database: Vec<_> = specs.iter().filter(|a| route(a["name"].as_str().unwrap()).starts_with("store_database_")).collect();
    // The 20 that were key-actions' (the residency stayed the kernel's), the daily sweep and
    // the auto-add job's run, "add all that match" into one relation cell (database.cell.linkMatching),
    // a container's save and get (F11) and new table (B1), the task list (B2), and shared
    // types and their views (B3), and templates (B4).
    assert_eq!(database.len(), 20 + 16);
    let writes: Vec<&str> = database.iter().filter(|a| a["mutates"] == true).map(|a| a["name"].as_str().unwrap()).collect();
    assert_eq!(writes, ["database.create", "database.delete", "database.cell.linkMatching", "database.apply", "database.addMatching", "database.removeAutoAdd", "database.sweep", "database.autoAdd.run", "database.container.save", "database.container.addTable", "database.type.save", "database.type.delete", "database.typeView.save", "database.typeView.setCell", "database.template.save", "database.template.delete"]);
    let destructive: Vec<&str> = specs.iter().filter(|a| a["destructive"] == true).map(|a| a["name"].as_str().unwrap()).collect();
    assert_eq!(destructive, ["database.delete"]);
    for spec in database {
        let name = spec["name"].as_str().unwrap();
        assert_eq!(spec["params"]["additionalProperties"], false, "{name}");
        assert!(spec["params"]["required"].as_array().unwrap().contains(&json!("workspaceId")));
        if let Some(view) = spec["params"]["properties"].get("view") {
            assert_eq!(view["additionalProperties"], false, "{name}");
        }
    }
    let apply = specs.iter().find(|a| a["name"] == "database.apply").unwrap();
    let variants = apply["params"]["properties"]["ops"]["items"]["oneOf"].as_array().unwrap();
    assert_eq!(variants.len(), 21);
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
        ("database.addChoices", json!({"databaseId":"db","item":{"kind":"source","id":"s"}}), "store_database_add_choices"),
        ("database.addMatching", json!({"databaseId":"db","kind":"source","filters":[{"field":"tag","op":"is","value":"malaria","label":"malaria"}],"keepAdding":"Malaria"}), "store_database_add_matching"),
        ("database.addMatching", json!({"databaseId":"db","kind":"person"}), "store_database_add_matching"),
        ("database.autoAddRules", json!({"databaseId":"db"}), "store_database_auto_add_rules"),
        ("database.removeAutoAdd", json!({"databaseId":"db","ruleId":"rule"}), "store_database_remove_auto_add"),
        ("database.apply", json!({"databaseId":"db","baseRevision":3,"ops":[{"type":"setCellLinks","rowId":"r","columnId":"notes","refs":[{"kind":"collection","id":"c"},{"kind":"record","id":"db","anchor":"row:x"}]}]}), "store_database_apply"),
    ] {
        let (prepared_command, prepared_args) = prepared(name, args.clone());
        assert_eq!(prepared_command, command, "{name}");
        assert_eq!(prepared_args, args, "{name}");
    }
    rejected("database.addMatching", json!({"databaseId":"db","kind":"record"}));
    rejected("library.item.view", json!({"item":{"kind":"tag"}}));
    rejected("database.apply", json!({"databaseId":"db","baseRevision":3,"ops":[{"type":"setCellLinks","rowId":"r","columnId":"c"}]}));
    let specs = specs();
    for name in ["library.item.view", "database.addChoices", "database.addMatching", "database.autoAddRules", "database.removeAutoAdd"] {
        assert!(specs.iter().any(|a| a["name"] == name), "{name}");
    }
}

/// B2: the manifest's `data` section is the task index's declaration, so the declaration main
/// makes from the manifest and the one the store makes on first use agree.
#[test]
fn the_manifest_declares_the_task_index_the_store_keeps() {
    let manifest: Value = serde_json::from_str(include_str!("../../../manifest.json")).unwrap();
    let declared: key_store::plugin_data::Declaration = serde_json::from_value(manifest["data"].clone()).unwrap();
    assert_eq!(declared, key_store::databases::task_declaration());
}
