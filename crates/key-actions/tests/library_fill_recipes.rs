use key_actions::{ErrorCode, prepare};
use serde_json::{Value, json};
fn params(mut args: Value) -> Value {
    args["workspaceId"] = json!("one");
    args
}
#[test]
fn recipes_preserve_partial_defaults_scope_and_nested_json() {
    let recipe = json!({"id":"r","name":" Name ","description":"","property":"Count","shape":"number","options":["b","a","b"],"method":"rule","task":"","instruction":"","inputs":[],"sections":[],"rule":{"kind":"formula","formula":"0","pattern":"","input":""},"auto":false,"autoSince":-1,"refill":false,"budget":0,"onChange":"future-default","dailyTokens":0});
    let mut cases = vec![
        ("library.fill.recipes", "store_fill_recipes", json!({})),
        ("library.fill.starters", "store_fill_starters", json!({})),
        (
            "library.fill.recipe.save",
            "store_fill_recipe_save",
            json!({"recipe":recipe}),
        ),
        (
            "library.fill.recipe.delete",
            "store_fill_recipe_delete",
            json!({"id":"r"}),
        ),
        (
            "library.fill.recipe.export",
            "store_fill_recipe_export",
            json!({"recipe":{}}),
        ),
        (
            "library.fill.recipe.import",
            "store_fill_recipe_import",
            json!({"text":"raw JSON text"}),
        ),
        (
            "library.fill.recipe.validate",
            "store_fill_validate",
            json!({"recipe":{"rule":{}}}),
        ),
    ];
    for scope in [
        json!({}),
        json!({"ids":null,"all":null,"collectionId":null,"again":null}),
        json!({"ids":[],"all":false,"collectionId":"c","again":false}),
        json!({"ids":["b","a","b"],"all":true,"collectionId":"c","again":true}),
    ] {
        let mut args = scope;
        args["recipe"] = recipe.clone();
        cases.push(("library.fill.estimate", "store_fill_estimate", args));
    }
    for (name, command, args) in cases {
        let call = prepare(name, params(args.clone())).unwrap();
        assert_eq!(call.workspace_id, "one");
        assert_eq!(call.command, command);
        assert_eq!(call.args, args);
    }
}
#[test]
fn recipes_reject_closed_nested_envelopes_and_wrong_scalar_types() {
    for (name, args) in [
        ("library.fill.recipes", json!({"all":true})),
        ("library.fill.starters", json!({"recipe":{}})),
        ("library.fill.recipe.save", json!({})),
        ("library.fill.recipe.save", json!({"recipe":null})),
        (
            "library.fill.recipe.save",
            json!({"recipe":{"property":null}}),
        ),
        ("library.fill.recipe.save", json!({"recipe":{"auto":1}})),
        ("library.fill.recipe.save", json!({"recipe":{"budget":-1}})),
        (
            "library.fill.recipe.save",
            json!({"recipe":{"dailyTokens":-1}}),
        ),
        (
            "library.fill.recipe.save",
            json!({"recipe":{"options":[3]}}),
        ),
        (
            "library.fill.recipe.save",
            json!({"recipe":{"unknown":false}}),
        ),
        (
            "library.fill.recipe.export",
            json!({"recipe":{"rule":{"unknown":"x"}}}),
        ),
        (
            "library.fill.recipe.validate",
            json!({"recipe":{"rule":null}}),
        ),
        ("library.fill.recipe.delete", json!({"id":3})),
        ("library.fill.recipe.import", json!({"text":{}})),
        ("library.fill.estimate", json!({"recipe":{},"ids":[3]})),
        ("library.fill.estimate", json!({"recipe":{},"all":0})),
        (
            "library.fill.estimate",
            json!({"recipe":{},"collectionId":false}),
        ),
        ("library.fill.estimate", json!({"recipe":{},"again":"true"})),
    ] {
        assert_eq!(
            prepare(name, params(args)).unwrap_err().code,
            ErrorCode::InvalidParams
        );
    }
}
#[test]
fn recipe_schemas_keep_defaultable_fields_closed_and_mark_estimate_sync() {
    let catalogue = key_actions::desktop_catalogue();
    catalogue.validate().unwrap();
    let specs: Vec<_> = catalogue
        .actions
        .iter()
        .filter(|s| {
            s.name.starts_with("library.fill.recipe.")
                || matches!(
                    s.name.as_str(),
                    "library.fill.recipes" | "library.fill.starters" | "library.fill.estimate"
                )
        })
        .collect();
    assert_eq!(specs.len(), 8);
    for spec in specs {
        assert_eq!(spec.params["additionalProperties"], false);
        assert_eq!(spec.params["required"][0], "workspaceId");
        if let Some(recipe) = spec.params["properties"].get("recipe") {
            assert_eq!(recipe["additionalProperties"], false);
            assert!(recipe.get("required").is_none());
            assert_eq!(recipe["properties"]["rule"]["additionalProperties"], false);
            assert_eq!(recipe["properties"]["budget"]["minimum"], 0);
        }
        assert_eq!(
            spec.mutates,
            matches!(
                spec.name.as_str(),
                "library.fill.recipe.save" | "library.fill.recipe.delete" | "library.fill.estimate"
            )
        );
    }
}
