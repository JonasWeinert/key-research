// The library's typed actions, moved with their commands from key-actions (whose tests these
// were): each is prepared against this package's manifest.
mod common;
use common::{ErrorCode, prepare};
use serde_json::{Value, json};
fn call(name: &str, mut args: Value) -> common::Prepared {
    args["workspaceId"] = json!("one");
    prepare(name, args).unwrap()
}
#[test]
fn tag_queries_preserve_defaults_null_empty_and_zero() {
    for (name, command, args) in [
        ("library.tag.list", "store_tag_index", json!({})),
        (
            "library.tag.suggest",
            "store_tag_suggestions",
            json!({}),
        ),
        (
            "library.tag.suggest",
            "store_tag_suggestions",
            json!({"dismissed":null,"maxThemes":null}),
        ),
        (
            "library.tag.suggest",
            "store_tag_suggestions",
            json!({"dismissed":[],"maxThemes":0}),
        ),
        (
            "library.tag.previewConversion",
            "store_tag_convert_defaults",
            json!({"tags":["b","a","b"]}),
        ),
    ] {
        let result = call(name, args.clone());
        assert_eq!(result.workspace_id, "one");
        assert_eq!(result.command, command);
        assert_eq!(result.args, args);
    }
}
#[test]
fn all_tag_plan_variants_retain_explicit_values_and_order() {
    for plan in [
        json!({"type":"merge","from":["b","a"],"to":"Methods"}),
        json!({"type":"nest","parent":"Methods","children":["b","a"]}),
        json!({"type":"nest","parent":"Methods","children":[],"renameParent":null}),
        json!({"type":"nest","parent":"Methods","children":[],"renameParent":"New"}),
        json!({"type":"hierarchy","splits":[{"tag":"Methods / Models","path":["Methods","Models"]}]}),
        json!({"type":"property","name":"Reviewed","propertyType":"boolean","values":[["Yes",true],["No",false]],"removeTags":false}),
        json!({"type":"property","name":"Method","propertyType":"select","values":[["a","A"],["b","B"]],"removeTags":true}),
        json!({"type":"property","name":"Legacy","propertyType":"text","values":[["a","A"]],"removeTags":false}),
        json!({"type":"delete","tags":[]}),
        json!({"type":"rename","tag":"a","to":"é"}),
        json!({"type":"unnest","tags":["a"]}),
        json!({"type":"color","tags":["a"],"color":null}),
        json!({"type":"color","tags":["a"],"color":"blue"}),
    ] {
        let result = call("library.tag.plan", json!({"plan":plan}));
        assert_eq!(result.command, "store_tag_plan");
        assert_eq!(result.args, json!({"plan":plan}));
    }
}
#[test]
fn tag_apply_preserves_nested_operations_json_data_and_optional_flags() {
    for args in [
        json!({"operations":[]}),
        json!({"operations":[{}],"label":null,"withIndex":null}),
        json!({"operations":[{"replace":[{"from":"a"}]},{"tree":{"a":null}}],"withIndex":false}),
        json!({"operations":[{"replace":[{"from":"a","to":["b","c"]}],"tree":{"c":{"parent":"Methods","custom":[false,null]}},"property":{"name":"Flag","config":{"type":"boolean","future":null},"values":[["b",false],["c",{"nested":null}]],"removeTags":false}}],"label":"Exact label","withIndex":true}),
    ] {
        let result = call("library.tag.apply", args.clone());
        assert_eq!(result.command, "store_tag_apply_many");
        assert_eq!(result.args, args);
    }
}
#[test]
fn tag_inputs_reject_unknown_nested_keys_invalid_plans_and_malformed_pairs() {
    for (name, args) in [
        ("library.tag.list", json!({"workspace":"other"})),
        ("library.tag.suggest", json!({"maxThemes":-1})),
        ("library.tag.suggest", json!({"dismissed":[false]})),
        (
            "library.tag.plan",
            json!({"plan":{"type":"rename","tag":"a","to":"b","typo":true}}),
        ),
        (
            "library.tag.plan",
            json!({"plan":{"type":"future","tags":[]}}),
        ),
        (
            "library.tag.plan",
            json!({"plan":{"type":"property","name":"P","propertyType":false,"values":[],"removeTags":true}}),
        ),
        (
            "library.tag.plan",
            json!({"plan":{"type":"hierarchy","splits":[{"tag":"a","path":[],"other":true}]}}),
        ),
        (
            "library.tag.plan",
            json!({"plan":{"type":"color","tags":[],"color":3}}),
        ),
        (
            "library.tag.apply",
            json!({"operations":[{"replace":[{"from":"a","to":null}]}]}),
        ),
        (
            "library.tag.apply",
            json!({"operations":[{"replace":[{"from":"a","too":[]}]}]}),
        ),
        ("library.tag.apply", json!({"operations":[{"tree":[]}]})),
        (
            "library.tag.apply",
            json!({"operations":[{"property":{"name":"P","config":{},"values":[["a"]]}}]}),
        ),
        (
            "library.tag.apply",
            json!({"operations":[{"property":{"name":"P","config":{},"values":[["a",1,2]]}}]}),
        ),
        (
            "library.tag.apply",
            json!({"operations":[{"property":{"name":"P","values":[]}}]}),
        ),
        (
            "library.tag.apply",
            json!({"operations":[{"property":{"name":"P","config":null,"values":[]}}]}),
        ),
        (
            "library.tag.apply",
            json!({"operations":[{"property":{"name":"P","config":{},"values":[],"removeTag":true}}]}),
        ),
    ] {
        let mut params = args;
        params["workspaceId"] = json!("one");
        assert_eq!(
            prepare(name, params).unwrap_err().code,
            ErrorCode::InvalidParams,
            "{name}"
        );
    }
}
