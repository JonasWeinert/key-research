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
fn hygiene_actions_preserve_exact_json_and_existing_routes() {
    for (name, command, args) in [
        (
            "library.source.update",
            "store_edit",
            json!({"ids":["b","a","b"],"edit":{"patch":{"title":"é 🦀","volume":null,"starred":false,"properties":{"x":[1,null]}},"tagsAdd":[],"collectionsRemove":["c"],"formulas":{"Age":"2026 - [year]"},"byHand":false},"label":"Explicit batch"}),
        ),
        (
            "library.duplicate.list",
            "store_duplicates",
            json!({"withSources":false}),
        ),
        (
            "library.duplicate.summary",
            "store_duplicates_summary",
            json!({}),
        ),
        (
            "library.merge.preview",
            "store_merge_preview",
            json!({"ids":["b","a"],"keep":null}),
        ),
        (
            "library.merge.apply",
            "store_merge_sources",
            json!({"request":{"keep":"a","others":["b"],"fields":{"title":"Chosen","volume":null}}}),
        ),
        ("library.merge.exact", "store_merge_exact", json!({})),
        (
            "library.duplicate.markDistinct",
            "store_mark_distinct",
            json!({"ids":["a","b"]}),
        ),
        (
            "library.version.link",
            "store_link_versions",
            json!({"ids":["a","b"],"linked":false}),
        ),
        ("library.version.list", "store_versions", json!({"id":"a"})),
        ("library.cleanup.list", "store_cleanup_proposals", json!({"ids":null})),
        (
            "library.cleanup.apply",
            "store_cleanup_apply",
            json!({"picks":[{"id":"a","fields":["volume","issue"]},{"id":"b"}]}),
        ),
    ] {
        let actual = call(name, args.clone());
        assert_eq!(actual.workspace_id, "one");
        assert_eq!(actual.command, command, "{name}");
        assert_eq!(actual.args, args, "{name}");
    }
}
#[test]
fn hygiene_optional_inputs_retain_missing_null_false_and_empty_distinctions() {
    for (name, required, field, values) in [
        (
            "library.source.update",
            json!({"ids":[],"edit":{}}),
            "label",
            vec![Value::Null, json!("")],
        ),
        (
            "library.duplicate.list",
            json!({}),
            "withSources",
            vec![Value::Null, json!(false)],
        ),
        (
            "library.merge.preview",
            json!({"ids":[]}),
            "keep",
            vec![Value::Null, json!("a")],
        ),
        (
            "library.version.link",
            json!({"ids":[]}),
            "linked",
            vec![Value::Null, json!(false)],
        ),
    ] {
        assert_eq!(call(name, required.clone()).args, required);
        for value in values {
            let mut args = required.clone();
            args[field] = value;
            assert_eq!(call(name, args.clone()).args, args);
        }
    }
}
#[test]
fn hygiene_rejects_unknown_and_malformed_nested_inputs_before_dispatch() {
    for (name, args) in [
        (
            "library.source.update",
            json!({"ids":[],"edit":{"byHand":null}}),
        ),
        (
            "library.source.update",
            json!({"ids":[],"edit":{"tagsAdd":[3]}}),
        ),
        ("library.source.update", json!({"ids":[],"edit":{"patch":[]}})),
        (
            "library.source.update",
            json!({"ids":[],"edit":{"formulas":false}}),
        ),
        (
            "library.source.update",
            json!({"ids":[],"edit":{"tagAdd":[]}}),
        ),
        (
            "library.merge.apply",
            json!({"request":{"keep":"a","others":["b"],"field":{}}}),
        ),
        (
            "library.merge.apply",
            json!({"request":{"keep":"a","others":[3]}}),
        ),
        ("library.duplicate.list", json!({"withSources":1})),
    ] {
        let mut params = args;
        params["workspaceId"] = json!("one");
        assert_eq!(
            prepare(name, params).unwrap_err().code,
            ErrorCode::InvalidParams,
            "{name}"
        );
    }
    for spec in common::specs().into_iter().filter(|s| s["name"].as_str().unwrap().starts_with("library.merge.")) {
        assert_eq!(
            prepare(spec["name"].as_str().unwrap(), json!({"workspaceId":"all"}))
                .unwrap_err()
                .code,
            ErrorCode::InvalidParams
        );
        assert_eq!(spec["params"]["additionalProperties"], false);
    }
}
