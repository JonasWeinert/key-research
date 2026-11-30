use super::tests::with_workspace_action_host;
use serde_json::{Value, json};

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
