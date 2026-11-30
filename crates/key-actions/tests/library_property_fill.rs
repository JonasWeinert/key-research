use key_actions::{ErrorCode, prepare};
use serde_json::{Value, json};
fn params(mut args: Value) -> Value {
    args["workspaceId"] = json!("one");
    args
}
#[test]
fn property_fill_context_keeps_order_duplicates_and_original_handler_limits() {
    for inputs in [
        vec![],
        vec!["year", "title", "year"],
        vec!["title"; 17],
        vec!["future-input"],
    ] {
        let args = json!({"hash":"file-hash-or-source-id","inputs":inputs});
        let call = prepare("library.propertyFill.context", params(args.clone())).unwrap();
        assert_eq!(call.command, "workspace_agent_context");
        assert_eq!(call.args, args);
    }
    for args in [
        json!({"hash":"h"}),
        json!({"inputs":[]}),
        json!({"hash":null,"inputs":[]}),
        json!({"hash":"h","inputs":null}),
        json!({"hash":"h","inputs":[null]}),
        json!({"hash":"h","inputs":[],"current":true}),
    ] {
        assert_eq!(
            prepare("library.propertyFill.context", params(args))
                .unwrap_err()
                .code,
            ErrorCode::InvalidParams
        );
    }
    let spec = key_actions::desktop_catalogue()
        .actions
        .into_iter()
        .find(|s| s.name == "library.propertyFill.context")
        .unwrap();
    assert!(!spec.mutates);
    assert_eq!(spec.params["additionalProperties"], false);
    assert_eq!(
        spec.params["required"],
        json!(["workspaceId", "hash", "inputs"])
    );
    assert!(
        spec.params["properties"]["inputs"]
            .get("maxItems")
            .is_none()
    );
}
#[test]
fn property_fill_recipes_keep_exact_configuration_json_and_explicit_names() {
    let args = json!({"name":"  Topic  "});
    let get = prepare("library.propertyFill.recipe.get", params(args.clone())).unwrap();
    assert_eq!(get.command, "workspace_agent_property");
    assert_eq!(get.args, args);
    for config in [
        json!({"prompt":" Classify\n", "inputs":["title","pdfText","title"], "future":{"enabled":false,"value":null}}),
        json!({"prompt":"", "inputs":[17,null]}),
        Value::Null,
        json!([]),
    ] {
        let args = json!({"name":"  Topic  ","config":config});
        let call = prepare("library.propertyFill.recipe.save", params(args.clone())).unwrap();
        assert_eq!(call.workspace_id, "one");
        assert_eq!(call.command, "workspace_save_agent_property");
        assert_eq!(call.args, args);
    }
}
#[test]
fn property_fill_recipes_reject_missing_fields_and_hidden_scope() {
    for (name, args) in [
        ("library.propertyFill.recipe.get", json!({})),
        ("library.propertyFill.recipe.get", json!({"name":null})),
        (
            "library.propertyFill.recipe.get",
            json!({"name":"Topic","current":true}),
        ),
        ("library.propertyFill.recipe.save", json!({"name":"Topic"})),
        ("library.propertyFill.recipe.save", json!({"config":{}})),
        (
            "library.propertyFill.recipe.save",
            json!({"name":"Topic","config":{},"command":"anything"}),
        ),
    ] {
        assert_eq!(
            prepare(name, params(args)).unwrap_err().code,
            ErrorCode::InvalidParams
        );
    }
    for workspace in [Value::Null, json!(""), json!("all"), json!(false)] {
        assert!(
            prepare(
                "library.propertyFill.recipe.get",
                json!({"workspaceId":workspace,"name":"Topic"})
            )
            .is_err()
        );
    }
}
#[test]
fn property_fill_recipe_specs_close_envelopes_and_preserve_store_validation() {
    let catalogue = key_actions::desktop_catalogue();
    catalogue.validate().unwrap();
    for name in [
        "library.propertyFill.recipe.get",
        "library.propertyFill.recipe.save",
    ] {
        let spec = catalogue.actions.iter().find(|s| s.name == name).unwrap();
        assert_eq!(spec.params["additionalProperties"], false);
        assert_eq!(spec.params["required"][0], "workspaceId");
        assert_eq!(spec.mutates, name.ends_with("save"));
        if spec.mutates {
            assert_eq!(spec.params["properties"]["config"], json!({}));
        }
    }
}
