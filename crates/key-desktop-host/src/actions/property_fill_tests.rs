use super::tests::with_workspace_action_host;
use serde_json::{Value, json};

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
