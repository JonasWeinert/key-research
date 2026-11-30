use super::tests::with_workspace_action_host;
use serde_json::{Value, json};

#[test]
fn actions_property_fill_apply_keeps_compare_guards_provenance_choices_and_history() {
    with_workspace_action_host(false, |root, legacy, reply| {
        legacy("store_index_control", json!({"action":"pause"}));
        let run = |name: &str, args: Value| {
            let result = reply(name, args);
            assert_eq!(result["ok"], true, "{result}");
            result["result"].clone()
        };
        let hash = "ef".repeat(32);
        let source = run(
            "library.source.create",
            json!({"source":{"kind":"reference","title":"Proposal proof","fileHash":hash,"indexStatus":"metadata","properties":{"Flag":false,"Structured":{"old":[1,2]}}}}),
        );
        let id = &source["id"];
        let store = key_store::Store::open(root).unwrap();
        run(
            "library.properties.save",
            json!({"name":"Decision","config":{"type":"select","options":["Old","New"]}}),
        );
        let before = run("library.history.list", json!({}));
        let provenance =
            json!({"model":"literal fixture","tokens":0,"verified":false,"future":[null,3,1,3]});
        assert_eq!(
            run(
                "library.propertyFill.apply",
                json!({"hash":hash,"name":"Flag","value":true,"expectedValue":false,"provenance":provenance})
            ),
            Value::Null
        );
        assert_eq!(
            store
                .source(id.as_str().unwrap())
                .unwrap()
                .unwrap()
                .properties["Flag"],
            true
        );
        assert_eq!(
            store.property_provenance(id.as_str().unwrap()).unwrap()["Flag"],
            provenance
        );
        for (name, value, expected, message) in [
            ("Flag", json!(false), Value::Null, "Property changed"),
            ("Flag", json!(false), json!(false), "Property changed"),
            (
                "Flag",
                json!("x".repeat(8193)),
                json!(true),
                "bounded scalar",
            ),
            (" ", json!("x"), Value::Null, "bounded scalar"),
        ] {
            let failure = reply(
                "library.propertyFill.apply",
                json!({"hash":id,"name":name,"value":value,"expectedValue":expected,"provenance":{"wrong":true}}),
            );
            assert_eq!(failure["ok"], false, "{failure}");
            assert!(
                failure["error"]["message"]
                    .as_str()
                    .unwrap()
                    .contains(message),
                "{failure}"
            );
            assert_eq!(
                store
                    .source(id.as_str().unwrap())
                    .unwrap()
                    .unwrap()
                    .properties["Flag"],
                true
            );
            assert_eq!(
                store.property_provenance(id.as_str().unwrap()).unwrap()["Flag"],
                provenance
            );
        }
        run(
            "library.propertyFill.apply",
            json!({"hash":id,"name":"Decision","value":"New","expectedValue":null,"provenance":null}),
        );
        assert!(
            store
                .property_options("Decision")
                .unwrap()
                .iter()
                .any(|o| o.value == "New" && o.count == 1)
        );
        assert_eq!(
            store.property_provenance(id.as_str().unwrap()).unwrap()["Decision"],
            Value::Null
        );
        run(
            "library.propertyFill.apply",
            json!({"hash":id,"name":"Structured","value":0,"expectedValue":{"old":[1,2]},"provenance":[false,null]}),
        );
        assert_eq!(
            store
                .source(id.as_str().unwrap())
                .unwrap()
                .unwrap()
                .properties["Structured"],
            0
        );
        // The key-store path keeps arbitrary provenance JSON, including payloads larger
        // than the legacy-library budget. Do not silently add the latter's policy here.
        let large = json!({"payload":"x".repeat(17000)});
        run(
            "library.propertyFill.apply",
            json!({"hash":id,"name":"Flag","value":false,"expectedValue":true,"provenance":large}),
        );
        assert_eq!(
            store.property_provenance(id.as_str().unwrap()).unwrap()["Flag"],
            large
        );
        assert_eq!(run("library.history.list", json!({})), before);
        let reopened = key_store::Store::open(root).unwrap();
        assert_eq!(
            reopened
                .source(id.as_str().unwrap())
                .unwrap()
                .unwrap()
                .properties["Flag"],
            false
        );
        assert_eq!(
            reopened.property_provenance(id.as_str().unwrap()).unwrap()["Flag"],
            large
        );
        let missing = reply(
            "library.propertyFill.apply",
            json!({"hash":"missing","name":"Flag","value":true,"expectedValue":null,"provenance":{}}),
        );
        assert_eq!(missing["ok"], false, "{missing}");
    });
}

#[test]
fn actions_property_fill_apply_retains_legacy_fallback_atomicity_and_provenance_budget() {
    with_workspace_action_host(false, |root, legacy, reply| {
        legacy("store_index_control", json!({"action":"pause"}));
        let library = key_library::Library::open(root).unwrap();
        let hash = "12".repeat(32);
        library.register(&hash, "Legacy proposal", 1).unwrap();
        let args = json!({"hash":hash,"name":"Flag","value":false,"expectedValue":null,"provenance":{"provider":"fixture","tokens":0}});
        let applied = reply("library.propertyFill.apply", args.clone());
        assert_eq!(applied, json!({"ok":true,"result":null}));
        assert_eq!(
            library.metadata_details(&hash).unwrap().properties["Flag"],
            false
        );
        let db = rusqlite::Connection::open(root.join("library.sqlite3")).unwrap();
        let payload = || {
            db.query_row("SELECT payload FROM workspace_property_provenance WHERE document_hash=?1 AND name='Flag'",[&hash],|row|row.get::<_,String>(0)).unwrap()
        };
        assert_eq!(
            serde_json::from_str::<Value>(&payload()).unwrap(),
            args["provenance"]
        );
        for (expected, provenance, message) in [
            (Value::Null, json!({}), "Property changed"),
            (
                json!(false),
                json!({"large":"x".repeat(16385)}),
                "Provenance exceeds budget",
            ),
        ] {
            let failure = reply(
                "library.propertyFill.apply",
                json!({"hash":hash,"name":"Flag","value":true,"expectedValue":expected,"provenance":provenance}),
            );
            assert_eq!(failure["ok"], false, "{failure}");
            assert!(
                failure["error"]["message"]
                    .as_str()
                    .unwrap()
                    .contains(message),
                "{failure}"
            );
            assert_eq!(
                library.metadata_details(&hash).unwrap().properties["Flag"],
                false
            );
            assert_eq!(
                serde_json::from_str::<Value>(&payload()).unwrap(),
                args["provenance"]
            );
        }
        let next =
            json!({"hash":hash,"name":"Flag","value":0,"expectedValue":false,"provenance":null});
        assert_eq!(
            reply("library.propertyFill.apply", next.clone()),
            json!({"ok":true,"result":null})
        );
        assert_eq!(
            library.metadata_details(&hash).unwrap().properties["Flag"],
            0
        );
        // A legacy call against the same new guard sees the same exact value.
        assert_eq!(
            legacy(
                "workspace_apply_property_proposal",
                json!({"hash":hash,"name":"Flag","value":true,"expectedValue":0,"provenance":[false]})
            ),
            Value::Null
        );
        assert_eq!(
            library.metadata_details(&hash).unwrap().properties["Flag"],
            true
        );
        assert!(
            key_store::Store::open(root)
                .unwrap()
                .source_by_hash(&hash)
                .unwrap()
                .is_none()
        );
    });
}

#[test]
fn actions_property_fill_copy_keeps_empty_value_rules_duplicates_caps_and_metadata() {
    with_workspace_action_host(false, |root, legacy, reply| {
        legacy("store_index_control", json!({"action":"pause"}));
        let run = |name: &str, args: Value| {
            let result = reply(name, args);
            assert_eq!(result["ok"], true, "{result}");
            result["result"].clone()
        };
        let create = |properties: Value| {
            run("library.source.create",json!({"source":{"kind":"reference","title":"Known title","creators":[{"literal":"Ada"},{"literal":"Grace"}],"year":2020,"pageCount":0,"indexStatus":"metadata","properties":properties}}))["id"].clone()
        };
        let a = create(json!({}));
        let b = create(json!({"Copy":"manual"}));
        let c = create(json!({"Copy":false}));
        let d = create(json!({"Copy":0}));
        let e = create(json!({"Copy":""}));
        let f = create(json!({"Copy":null}));
        let before = run("library.history.list", json!({}));
        let result = run(
            "library.propertyFill.copyKnown",
            json!({"hashes":[a,a,"missing",b,c,d,e,f],"name":"Copy","input":"title"}),
        );
        assert_eq!(
            result,
            json!({"filled":3,"skipped":5,"method":"Known metadata copied; no AI inference"})
        );
        assert_eq!(
            run("library.source.get", json!({"id":a}))["properties"]["Copy"],
            "Known title"
        );
        assert_eq!(
            run("library.source.get", json!({"id":b}))["properties"]["Copy"],
            "manual"
        );
        assert_eq!(
            run("library.source.get", json!({"id":c}))["properties"]["Copy"],
            false
        );
        assert_eq!(
            run("library.source.get", json!({"id":d}))["properties"]["Copy"],
            0
        );
        for (input, expected) in [
            ("authors", json!("Ada; Grace")),
            ("year", json!(2020)),
            ("pageCount", json!(0)),
        ] {
            let args = json!({"hashes":[a],"name":input,"input":input});
            assert_eq!(
                run("library.propertyFill.copyKnown", args),
                json!({"filled":1,"skipped":0,"method":"Known metadata copied; no AI inference"})
            );
            assert_eq!(
                run("library.source.get", json!({"id":a}))["properties"][input],
                expected
            );
        }
        let mut capped = vec![json!("missing"); 100];
        capped.push(a.clone());
        assert_eq!(
            run(
                "library.propertyFill.copyKnown",
                json!({"hashes":capped,"name":"Capped","input":"title"})
            )["skipped"],
            100
        );
        assert!(
            run("library.source.get", json!({"id":a}))["properties"]
                .get("Capped")
                .is_none()
        );
        for hashes in [json!([]), json!(["missing"])] {
            let args = json!({"hashes":hashes,"name":"Unknown","input":"unknown"});
            assert_eq!(
                run("library.propertyFill.copyKnown", args.clone()),
                legacy("workspace_fill_known_property", args)
            );
        }
        let failure = reply(
            "library.propertyFill.copyKnown",
            json!({"hashes":[a],"name":"Unknown","input":"unknown"}),
        );
        assert_eq!(failure["ok"], false, "{failure}");
        assert!(
            failure["error"]["message"]
                .as_str()
                .unwrap()
                .contains("Only known document metadata")
        );
        assert_eq!(run("library.history.list", json!({})), before);
        legacy("store_trash", json!({"ids":[a],"trashed":true}));
        let after_trash = run("library.history.list", json!({}));
        assert_eq!(after_trash["undo"]["kind"], "trash");
        assert_eq!(
            run(
                "library.propertyFill.copyKnown",
                json!({"hashes":[a],"name":"From trash","input":"title"})
            )["filled"],
            1
        );
        assert_eq!(run("library.history.list", json!({})), after_trash);
        assert!(
            key_store::Store::open(root)
                .unwrap()
                .property_provenance(a.as_str().unwrap())
                .unwrap()
                .is_empty()
        );
    });
}

fn chunk(text: impl Into<String>, page: Option<i64>) -> key_store::ChunkInput {
    key_store::ChunkInput {
        page,
        start_seconds: None,
        text: text.into(),
        rects: vec![],
        embedding: None,
        kind: None,
        section: None,
    }
}

#[test]
fn actions_property_fill_context_keeps_source_aliases_input_limits_and_stored_text_boundaries() {
    with_workspace_action_host(false, |root, legacy, reply| {
        legacy("store_index_control", json!({"action":"pause"}));
        let run = |args: Value| {
            let result = reply("library.propertyFill.context", args);
            assert_eq!(result["ok"], true, "{result}");
            result["result"].clone()
        };
        let hash = "ab".repeat(32);
        let source = legacy(
            "store_create",
            json!({"source":{"kind":"pdf","title":"Context proof","fileHash":hash,"creators":[{"family":"Curie","given":"Marie"},{"literal":"Research group"}],"year":1903,"pageCount":7,"abstract":"Stored abstract","indexStatus":"ready"}}),
        );
        let id = &source["id"];
        let store = key_store::Store::open(root).unwrap();
        let first = "é".repeat(8000);
        let second = "x".repeat(16000);
        store
            .replace_chunks(
                id.as_str().unwrap(),
                &[
                    chunk("metadata that is not page text", None),
                    chunk(&first, Some(0)),
                    chunk(&second, Some(1)),
                    chunk("z".repeat(900), Some(2)),
                ],
            )
            .unwrap();
        let inputs = json!([
            "year",
            "title",
            "authors",
            "pageCount",
            "abstract",
            "pdfText",
            "title"
        ]);
        let expected = json!({"title":"Context proof","authors":["Curie, Marie","Research group"],"year":1903,"pageCount":7,"abstract":"Stored abstract","pdfText":format!("{first}\n{second}")});
        for reference in [id.clone(), json!(hash)] {
            let args = json!({"hash":reference,"inputs":inputs});
            let context = run(args.clone());
            assert_eq!(context, legacy("workspace_agent_context", args));
            assert_eq!(context, expected);
        }
        assert_eq!(run(json!({"hash":id,"inputs":[]})), json!({}));
        let mut many = vec!["title"; 16];
        many.push("unknown");
        assert_eq!(
            run(json!({"hash":id,"inputs":many})),
            json!({"title":"Context proof"})
        );
        let bad = reply(
            "library.propertyFill.context",
            json!({"hash":id,"inputs":["unknown"]}),
        );
        assert_eq!(bad["error"]["code"], "execution_failed");
        assert!(
            bad["error"]["message"]
                .as_str()
                .unwrap()
                .contains("Unknown input")
        );
        store
            .replace_chunks(
                id.as_str().unwrap(),
                &[chunk("é".repeat(17000), Some(0)), chunk("later", Some(1))],
            )
            .unwrap();
        assert_eq!(
            run(json!({"hash":id,"inputs":["pdfText"]})),
            json!({"pdfText":""})
        );
        let web = legacy(
            "store_create",
            json!({"source":{"kind":"web","title":"Saved page","abstract":"Abstract","indexStatus":"ready"}}),
        );
        store
            .replace_chunks(
                web["id"].as_str().unwrap(),
                &[chunk("Abstract", None), chunk("Page body", None)],
            )
            .unwrap();
        assert_eq!(
            run(json!({"hash":web["id"],"inputs":["abstract","pdfText","year","pageCount"]})),
            json!({"abstract":"Abstract","pdfText":"Page body","year":null,"pageCount":null})
        );
        legacy("store_trash", json!({"ids":[id],"trashed":true}));
        assert_eq!(
            run(json!({"hash":id,"inputs":["title"]})),
            json!({"title":"Context proof"})
        );
        assert_eq!(
            legacy("store_source", json!({"id":id}))["properties"],
            json!({})
        );
    });
}

#[test]
fn actions_property_fill_context_retains_legacy_document_fallback_and_its_validation() {
    with_workspace_action_host(false, |root, legacy, reply| {
        legacy("store_index_control", json!({"action":"pause"}));
        let library = key_library::Library::open(root).unwrap();
        let hash = "cd".repeat(32);
        library.register(&hash, "Legacy context", 9).unwrap();
        library
            .update_metadata(
                &hash,
                "Legacy context",
                Some(1998),
                &["Ada".into(), "Grace".into()],
            )
            .unwrap();
        for i in 0..5 {
            library
                .store_block(
                    &hash,
                    &format!("block-{i}"),
                    &format!("{i}{}", "é".repeat(5000)),
                    &[],
                )
                .unwrap();
        }
        let args = json!({"hash":hash,"inputs":["pdfText","pageCount","authors","year","title"]});
        let result = reply("library.propertyFill.context", args.clone());
        assert_eq!(result["ok"], true, "{result}");
        assert_eq!(result["result"], legacy("workspace_agent_context", args));
        assert_eq!(result["result"]["title"], "Legacy context");
        assert_eq!(result["result"]["authors"], json!(["Ada", "Grace"]));
        assert_eq!(result["result"]["pageCount"], 9);
        assert_eq!(result["result"]["year"], 1998);
        let text = result["result"]["pdfText"].as_str().unwrap();
        assert!(text.len() <= 32768);
        // The byte budget cuts through a two-byte é in the fourth block.
        assert_eq!(text.len(), 32767);
        assert!(text.ends_with('é'));
        assert!(text.starts_with("0é"));
        assert!(!text.contains("4é"));
        for (args, message) in [
            (
                json!({"hash":hash,"inputs":vec!["title";17]}),
                "Too many inputs",
            ),
            (json!({"hash":hash,"inputs":["abstract"]}), "Unknown input"),
            (
                json!({"hash":"missing","inputs":["title"]}),
                "Query returned no rows",
            ),
        ] {
            let failure = reply("library.propertyFill.context", args);
            assert_eq!(failure["ok"], false, "{failure}");
            assert!(
                failure["error"]["message"]
                    .as_str()
                    .unwrap()
                    .contains(message),
                "{failure}"
            );
        }
        assert!(
            key_store::Store::open(root)
                .unwrap()
                .source_by_hash(&hash)
                .unwrap()
                .is_none()
        );
    });
}

#[test]
fn actions_property_fill_recipes_keep_normalization_validation_extensions_and_rename() {
    with_workspace_action_host(false, |root, legacy, reply| {
        legacy("store_index_control", json!({"action":"pause"}));
        let run = |name: &str, args: Value| {
            let result = reply(name, args);
            assert_eq!(result["ok"], true, "{result}");
            result["result"].clone()
        };
        assert_eq!(
            run("library.propertyFill.recipe.get", json!({"name":"Topic"})),
            Value::Null
        );
        let config = json!({"prompt":" Classify\n", "inputs":["title","abstract","title"], "future":{"enabled":false,"value":null}});
        assert_eq!(
            run(
                "library.propertyFill.recipe.save",
                json!({"name":"  Topic  ","config":config})
            ),
            Value::Null
        );
        assert_eq!(
            run("library.propertyFill.recipe.get", json!({"name":"Topic"})),
            config
        );
        assert_eq!(
            run(
                "library.propertyFill.recipe.get",
                json!({"name":"  Topic  "})
            ),
            Value::Null
        );
        assert_eq!(
            legacy("workspace_agent_property", json!({"name":"Topic"})),
            config
        );
        for (name, bad) in [
            ("Topic".to_owned(), Value::Null),
            ("Topic".to_owned(), json!({"prompt":"x","inputs":[]})),
            (
                "Topic".to_owned(),
                json!({"prompt":false,"inputs":["title"]}),
            ),
            (
                "Topic".to_owned(),
                json!({"prompt":"x".repeat(8193),"inputs":["title"]}),
            ),
            (
                "Topic".to_owned(),
                json!({"prompt":"x","inputs":vec!["title";17]}),
            ),
            (" ".to_owned(), config.clone()),
            ("x".repeat(129), config.clone()),
        ] {
            let failure = reply(
                "library.propertyFill.recipe.save",
                json!({"name":name,"config":bad}),
            );
            assert_eq!(failure["ok"], false, "{failure}");
            assert_eq!(failure["error"]["code"], "execution_failed");
            assert_eq!(
                run("library.propertyFill.recipe.get", json!({"name":"Topic"})),
                config
            );
        }
        // The key-store recipe handler intentionally retains arbitrary input JSON.
        let extended = json!({"prompt":"", "inputs":[null,17], "enabled":false});
        run(
            "library.propertyFill.recipe.save",
            json!({"name":"Topic","config":extended}),
        );
        assert_eq!(
            run("library.propertyFill.recipe.get", json!({"name":"Topic"})),
            extended
        );
        run(
            "library.properties.save",
            json!({"name":"Topic","config":{"type":"text"}}),
        );
        run(
            "library.properties.rename",
            json!({"name":"Topic","newName":"Subject"}),
        );
        assert_eq!(
            run("library.propertyFill.recipe.get", json!({"name":"Topic"})),
            Value::Null
        );
        assert_eq!(
            run("library.propertyFill.recipe.get", json!({"name":"Subject"})),
            extended
        );
        let reopened = key_store::Store::open(root).unwrap();
        assert_eq!(reopened.agent_recipe("Subject").unwrap(), Some(extended));
        assert_eq!(run("library.history.list", json!({}))["entries"], json!([]));
    });
}
