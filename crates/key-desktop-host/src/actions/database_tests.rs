use super::tests::with_workspace_action_host;
use serde_json::{Value, json};

/// Timestamps and the database id differ between two databases built by the same steps.
fn normalized(mut value: Value) -> Value {
    fn strip(value: &mut Value) {
        match value {
            Value::Object(map) => {
                for key in ["createdAt", "updatedAt", "databaseId"] {
                    map.remove(key);
                }
                map.values_mut().for_each(strip);
            }
            Value::Array(items) => items.iter_mut().for_each(strip),
            // Row ids are unique across databases: the twin's carry a "twin-" prefix.
            Value::String(text) => {
                if let Some(rest) = text.strip_prefix("twin-") {
                    *text = rest.to_string();
                }
            }
            _ => {}
        }
    }
    strip(&mut value);
    value
}

/// The host resolves a window's references through a set: their order is not part of the result.
fn canonical(mut value: Value) -> Value {
    fn sort(value: &mut Value) {
        match value {
            Value::Object(map) => {
                if let Some(Value::Array(refs)) = map.get_mut("resolvedRefs") {
                    refs.sort_by_key(|r| r.to_string());
                }
                map.values_mut().for_each(sort);
            }
            Value::Array(items) => items.iter_mut().for_each(sort),
            _ => {}
        }
    }
    sort(&mut value);
    value
}

fn setup_ops(source: &str, prefix: &str) -> Vec<Value> {
    let ops = vec![
        json!([
            {"type":"addColumn","column":{"id":"status","name":"Status","type":"select","config":{"options":[{"id":"ready","name":"Ready","color":"green"},{"id":"later","name":"Later","color":"gray"}]}}},
            {"type":"addColumn","column":{"id":"done","name":"Done","type":"checkbox","config":{}},"index":1},
            {"type":"addColumn","column":{"id":"amount","name":"Amount","type":"number","config":{}}},
            {"type":"addColumn","column":{"id":"rel","name":"Related","type":"relation","config":{}}},
            {"type":"addColumn","column":{"id":"total","name":"Total","type":"formula","config":{"formula":"1 + 2"}}}
        ]),
        json!([
            {"type":"addRow","rowId":"a","rank":"B","cells":{"title":"Alpha","status":"ready","amount":3,"done":false,"rel":[{"kind":"source","id":source},{"kind":"record","id":"missing"}]}},
            {"type":"addRow","rowId":"b","rank":"C","cells":{"title":"Beta","status":"later","amount":1,"done":true},"body":"Notes on beta"},
            {"type":"addRow","rowId":"c","rank":"D","cells":{"title":"Child of alpha"},"parentId":"a"},
            {"type":"addRow","rowId":"bound","rank":"E","subject":{"kind":"source","id":source},"parentId":null}
        ]),
        json!([
            {"type":"setCell","rowId":"b","columnId":"amount","value":5},
            {"type":"setBody","rowId":"a","body":"# Alpha"},
            {"type":"moveRow","rowId":"b","rank":"A"},
            {"type":"setParent","rowId":"bound","parentId":"b","after":null},
            {"type":"outdent","rowId":"bound"},
            {"type":"updateColumn","column":{"id":"amount","name":"Amount ($)","type":"number","config":{"format":"dollar"}}},
            {"type":"reorderColumns","columnIds":["title","status","done","amount","rel","total"]},
            {"type":"addView","view":{"id":"board","name":"Board","layout":"board","options":{"board":{"groupColumn":"status"}}}},
            {"type":"updateView","view":{"id":"board","name":"By status","layout":"board","options":{"board":{"groupColumn":"status"}}}},
            {"type":"setDoneColumn","columnId":"done"}
        ]),
    ];
    let text = serde_json::to_string(&ops).unwrap();
    let text = ["a", "b", "c", "bound"].iter().fold(text, |text, id| {
        text.replace(&format!("\"{id}\""), &format!("\"{prefix}{id}\""))
    });
    serde_json::from_str(&text).unwrap()
}

#[test]
fn actions_databases_keep_reads_paging_apply_journal_and_failures_on_the_real_store() {
    with_workspace_action_host(true, |_, legacy, reply| {
        let run = |action: &str, params: Value| {
            let result = reply(action, params);
            assert_eq!(result["ok"], true, "{action}: {result}");
            result["result"].clone()
        };
        let source = run(
            "library.source.create",
            json!({"source":{"kind":"reference","title":"Bound source","indexStatus":"metadata"}}),
        )["id"]
            .as_str()
            .unwrap()
            .to_string();
        // One database built through the catalogue, its twin through the legacy commands.
        let typed = run("library.database.create", json!({"title":"Typed"}));
        let twin = legacy("store_database_create", json!({"title":"Legacy"}));
        assert_eq!(typed["kind"], "database");
        assert_eq!(typed["properties"], twin["properties"]);
        let (id, twin_id) = (typed["id"].as_str().unwrap().to_string(), twin["id"].as_str().unwrap().to_string());
        let open = run("library.database.open", json!({"databaseId":id}));
        assert_eq!(open, legacy("store_database_open", json!({"databaseId":id})));
        assert_eq!(normalized(open.clone()), normalized(legacy("store_database_open", json!({"databaseId":twin_id}))));
        let (mut revision, mut twin_revision) = (open["revision"].clone(), legacy("store_database_open", json!({"databaseId":twin_id}))["revision"].clone());
        for (ops, twin_ops) in setup_ops(&source, "").into_iter().zip(setup_ops(&source, "twin-")) {
            let applied = run("library.database.apply", json!({"databaseId":id,"baseRevision":revision,"ops":ops}));
            let applied_twin = legacy("store_database_apply", json!({"databaseId":twin_id,"baseRevision":twin_revision,"ops":twin_ops}));
            assert_eq!(normalized(applied["rows"].clone()), normalized(applied_twin["rows"].clone()));
            assert_eq!(applied["deletedRowIds"], applied_twin["deletedRowIds"]);
            assert_eq!(applied["entry"]["kind"], applied_twin["entry"]["kind"]);
            assert_eq!(applied["entry"]["label"], applied_twin["entry"]["label"]);
            assert!(applied["revision"].as_i64() > revision.as_i64());
            (revision, twin_revision) = (applied["revision"].clone(), applied_twin["revision"].clone());
        }
        let open = run("library.database.open", json!({"databaseId":id}));
        assert_eq!(normalized(open.clone()), normalized(legacy("store_database_open", json!({"databaseId":twin_id}))));
        assert_eq!(open["schema"]["doneColumn"], "done");
        assert_eq!(open["schema"]["columns"].as_array().unwrap().iter().find(|c| c["id"] == "total").unwrap()["resultType"], "number");

        // Reads: the same arguments give the legacy result exactly.
        let views = [
            json!({}),
            json!({"sorts":[{"column":"amount","descending":true}],"search":"","utcOffsetMinutes":60}),
            json!({"filter":{"kind":"condition","column":"done","op":"is","value":false},"hiddenColumns":["rel"],"group":"status"}),
            json!({"nested":true,"collapsedRows":["a"],"filter":null,"group":null}),
            json!({"search":"alp"}),
        ];
        for view in &views {
            for (action, command, extra) in [
                ("library.database.window", "store_database_window", json!({"offset":0,"limit":200})),
                ("library.database.window", "store_database_window", json!({"offset":1,"limit":1})),
                ("library.database.rowIds", "store_database_row_ids", json!({"offset":0,"limit":100})),
            ] {
                let mut args = json!({"databaseId":id,"view":view});
                for (key, value) in extra.as_object().unwrap() {
                    args[key] = value.clone();
                }
                assert_eq!(canonical(run(action, args.clone())), canonical(legacy(command, args)), "{action} {view}");
            }
            for row in ["a", "c", "bound", "missing"] {
                let args = json!({"databaseId":id,"rowId":row,"view":view});
                assert_eq!(run("library.database.rowPosition", args.clone()), legacy("store_database_row_position", args), "{row} {view}");
            }
        }
        let grouped = json!({"databaseId":id,"view":{"group":"status"},"group":"ready","offset":0,"limit":10});
        assert_eq!(canonical(run("library.database.window", grouped.clone())), canonical(legacy("store_database_window", grouped)));
        let window = run("library.database.window", json!({"databaseId":id,"view":{},"offset":0,"limit":200}));
        assert_eq!(window["total"], 4);
        assert_eq!(run("library.database.rowPosition", json!({"databaseId":id,"rowId":"missing","view":{}})), Value::Null);
        for row in ["a", "bound", "missing"] {
            let args = json!({"databaseId":id,"rowId":row});
            assert_eq!(run("library.database.row", args.clone()), legacy("store_database_row", args));
        }
        assert_eq!(run("library.database.row", json!({"databaseId":id,"rowId":"a"}))["body"], "# Alpha");
        for (offset, limit) in [(0, 1), (1, 50), (5, 3)] {
            let args = json!({"databaseId":id,"rowId":"a","columnId":"rel","offset":offset,"limit":limit});
            assert_eq!(canonical(run("library.database.cellRefs", args.clone())), canonical(legacy("store_database_cell_refs", args)));
        }
        assert_eq!(run("library.database.cellRefs", json!({"databaseId":id,"rowId":"a","columnId":"rel","offset":0,"limit":10}))["total"], 2);
        let refs = json!({"refs":[{"kind":"source","id":source},{"kind":"record","id":id,"anchor":"row:a"},{"kind":"note","id":"gone","anchor":null}]});
        let resolved = run("library.database.resolve", refs.clone());
        assert_eq!(resolved, legacy("store_database_resolve", refs));
        assert_eq!(resolved[0]["exists"], true);
        assert_eq!(resolved[2]["exists"], false);
        for search in ["Al", "", "zzz"] {
            let args = json!({"databaseId":id,"search":search});
            assert_eq!(canonical(run("library.database.suggestions", args.clone())), canonical(legacy("store_database_suggestions", args)));
        }
        for args in [json!({"left":"A","right":"C"}), json!({"left":null,"right":"B"}), json!({"left":"B"}), json!({})] {
            assert_eq!(run("library.database.rankBetween", args.clone()), legacy("store_database_rank_between", args));
        }
        let types = json!({"types":["number","checkbox","date","select","relation"]});
        assert_eq!(run("library.database.operators", types.clone()), legacy("store_database_operators", types));
        let unknown = reply("library.database.operators", json!({"types":["hologram"]}));
        assert_eq!(unknown["ok"], false);
        assert_eq!(unknown["error"]["code"], "execution_failed");
        assert_eq!(unknown["error"]["message"], "Unknown database column type");
        for args in [
            json!({"databaseId":id,"formula":"prop(\"Amount\") + 1"}),
            json!({"databaseId":id,"formula":"1 +","columnId":"total"}),
            json!({"databaseId":id,"formula":"prop(\"Total\")","columnId":null}),
        ] {
            assert_eq!(run("library.database.formulaCheck", args.clone()), legacy("store_database_formula_check", args));
        }
        assert_eq!(run("library.database.formulaCheck", json!({"databaseId":id,"formula":"1 +"}))["ok"], false);
        for args in [
            json!({"databaseId":id,"formula":"prop(\"Amount\") * 10","rowIds":["a","b"],"limit":6}),
            json!({"databaseId":id,"formula":"prop(\"Amount\")"}),
            json!({"databaseId":id,"formula":"1","rowIds":null,"limit":null}),
        ] {
            assert_eq!(run("library.database.formulaPreview", args.clone()), legacy("store_database_formula_preview", args));
        }
        for relation in ["$subitems", "rel"] {
            let args = json!({"databaseId":id,"relation":relation});
            assert_eq!(run("library.database.rollupFields", args.clone()), legacy("store_database_rollup_fields", args));
        }
        for state in ["putAway", "warm", "shown"] {
            assert_eq!(run("library.database.residency", json!({"databaseId":id,"state":state})), Value::Null);
        }
        // Residency changes no stored data.
        assert_eq!(canonical(run("library.database.window", json!({"databaseId":id,"view":{},"offset":0,"limit":200}))), canonical(window.clone()));

        // A stale base revision and an invalid cell fail on the host and change nothing.
        let stale = reply("library.database.apply", json!({"databaseId":id,"baseRevision":0,"ops":[{"type":"addColumn","column":{"id":"title","name":"Again","type":"text","config":{}}}]}));
        assert_eq!(stale["ok"], false, "{stale}");
        assert_eq!(stale["error"]["code"], "execution_failed");
        let invalid = reply("library.database.apply", json!({"databaseId":id,"baseRevision":revision,"ops":[{"type":"setCell","rowId":"a","columnId":"missing","value":"x"}]}));
        assert_eq!(invalid["ok"], false, "{invalid}");
        assert_eq!(invalid["error"]["code"], "execution_failed");
        // A closed envelope is refused before dispatch.
        let refused = key_actions::prepare("library.database.apply", json!({"workspaceId":"one","databaseId":id,"baseRevision":revision,"ops":[{"type":"deleteRow","rowId":"a","cascade":true}]})).unwrap_err();
        assert_eq!(refused.code, key_actions::ErrorCode::InvalidParams);
        assert_eq!(run("library.database.open", json!({"databaseId":id}))["revision"], revision);
        assert_eq!(canonical(run("library.database.window", json!({"databaseId":id,"view":{},"offset":0,"limit":200}))), canonical(window.clone()));

        // Deleting through the catalogue is one journal step that library undo takes back.
        let deleted = run("library.database.apply", json!({"databaseId":id,"baseRevision":revision,"ops":[{"type":"deleteRow","rowId":"b"}]}));
        assert!(deleted["deletedRowIds"].as_array().unwrap().contains(&json!("b")));
        let history = run("library.history.list", json!({"limit":1}));
        assert_eq!(history["undo"]["seq"], deleted["entry"]["seq"]);
        run("library.history.undo", json!({}));
        assert_eq!(run("library.database.row", json!({"databaseId":id,"rowId":"b"}))["cells"]["amount"], 5);
        let restored = run("library.database.window", json!({"databaseId":id,"view":{},"offset":0,"limit":200}));
        assert_eq!(restored["total"], 4);
        assert_eq!(normalized(restored["rows"].clone()), normalized(window["rows"].clone()));

        // Deleting the database: true once, then false; its legacy twin is unaffected.
        assert_eq!(run("library.database.delete", json!({"databaseId":id})), json!(true));
        assert_eq!(run("library.database.delete", json!({"databaseId":id})), json!(false));
        assert_eq!(legacy("store_database_delete", json!({"databaseId":id})), json!(false));
        assert_eq!(reply("library.database.open", json!({"databaseId":id}))["ok"], false);
        assert_eq!(legacy("store_database_open", json!({"databaseId":twin_id}))["revision"], twin_revision);
    });
}

#[test]
fn actions_database_ux_links_item_views_bulk_adds_and_auto_add_on_the_real_host() {
    with_workspace_action_host(true, |_, legacy, reply| {
        let run = |action: &str, params: Value| {
            let result = reply(action, params);
            assert_eq!(result["ok"], true, "{action}: {result}");
            result["result"].clone()
        };
        let add = |title: &str, journal: &str, tag: &str| run("library.source.create", json!({"source":{"kind":"reference","title":title,"containerTitle":journal,"tags":[tag],"indexStatus":"metadata"}}))["id"].as_str().unwrap().to_string();
        let first = add("Alpha", "The Lancet", "malaria");
        add("Beta", "The Lancet", "dengue");
        add("Gamma", "Nature", "malaria");
        let id = run("library.database.create", json!({"title":"Reading"}))["id"].as_str().unwrap().to_string();
        let choices = run("library.database.addChoices", json!({"databaseId":id,"item":{"kind":"source","id":first}}));
        assert_eq!((choices["all"]["count"].clone(), choices["present"].clone()), (json!(3), json!(false)));
        let tag = choices["subsets"].as_array().unwrap().iter().find(|c| c["id"] == "tag").unwrap().clone();
        assert_eq!(tag["count"], 2);
        let added = run("library.database.addMatching", json!({"databaseId":id,"kind":"source","filters":tag["filters"],"keepAdding":"Malaria"}));
        assert_eq!(added["added"].as_array().unwrap().len(), 2);
        let rules = run("library.database.autoAddRules", json!({"databaseId":id}));
        assert_eq!(rules[0]["label"], "Malaria");
        let rows = legacy("store_database_window", json!({"databaseId":id,"view":{},"offset":0,"limit":10}));
        assert_eq!(rows["total"], 2);
        assert!(run("library.database.removeAutoAdd", json!({"databaseId":id,"ruleId":rules[0]["id"]})).as_bool().unwrap());
        assert_eq!(run("library.database.autoAddRules", json!({"databaseId":id})), json!([]));
        // Links on a text column, and the item view of the row.
        let open = run("library.database.open", json!({"databaseId":id}));
        let applied = run("library.database.apply", json!({"databaseId":id,"baseRevision":open["revision"],"ops":[
            {"type":"addColumn","column":{"id":"notes","name":"Notes","type":"text","config":{}}},
            {"type":"addRow","rowId":"free","rank":"Z","cells":{"title":"Free row","notes":"Compare"}},
            {"type":"setCellLinks","rowId":"free","columnId":"notes","refs":[{"kind":"source","id":first},{"kind":"tag","id":"malaria"}]}
        ]}));
        assert_eq!(applied["rows"][0]["cells"]["$links"]["notes"].as_array().unwrap().len(), 2);
        let view = run("library.item.view", json!({"item":{"kind":"record","id":id,"anchor":"row:free"}}));
        assert_eq!(view["item"]["anchorLabel"], "Free row");
        let notes = view["facts"].as_array().unwrap().iter().find(|f| f["label"] == "Notes").unwrap();
        assert_eq!(notes["text"], "Compare");
        assert_eq!(notes["refs"].as_array().unwrap().len(), 2);
        assert!(view["resolvedRefs"].as_array().unwrap().iter().any(|r| r["kind"] == "tag" && r["title"] == "malaria"));
        let source_view = run("library.item.view", json!({"item":{"kind":"source","id":first}}));
        assert!(source_view["backlinks"].as_array().unwrap().iter().any(|l| l["from"]["anchor"] == "row:free"), "{source_view}");
    });
}
