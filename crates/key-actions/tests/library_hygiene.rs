use key_actions::{ErrorCode, prepare};
use serde_json::{Value, json};

fn call(name: &str, mut args: Value) -> key_actions::PreparedCall {
    args["workspaceId"] = json!("one");
    prepare(name, args).unwrap()
}
#[test]
fn hygiene_actions_preserve_exact_json_and_existing_routes() {
    for (name, command, args) in [
        (
            "library.source.edit",
            "store_edit",
            json!({"ids":["b","a","b"],"edit":{"patch":{"title":"é 🦀","volume":null,"starred":false,"properties":{"x":[1,null]}},"tagsAdd":[],"collectionsRemove":["c"],"formulas":{"Age":"2026 - [year]"},"byHand":false},"label":"Explicit batch"}),
        ),
        (
            "library.duplicates.list",
            "store_duplicates",
            json!({"withSources":false}),
        ),
        (
            "library.duplicates.summary",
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
            "library.duplicates.distinct",
            "store_mark_distinct",
            json!({"ids":["a","b"]}),
        ),
        (
            "library.versions.link",
            "store_link_versions",
            json!({"ids":["a","b"],"linked":false}),
        ),
        ("library.versions.list", "store_versions", json!({"id":"a"})),
        (
            "library.metadata.preview",
            "store_refresh_metadata",
            json!({"ids":[]}),
        ),
        (
            "library.metadata.apply",
            "store_apply_metadata",
            json!({"items":[{"id":"a","fields":{"abstract":null,"year":2026}}]}),
        ),
        (
            "library.metadata.addPublished",
            "store_add_published",
            json!({"id":"a","published":{"doi":"10.1234/p","title":null,"venue":"Journal","year":2026,"sourceId":null}}),
        ),
        ("library.retractions.list", "store_retractions", json!({})),
        (
            "library.retractions.seen",
            "store_retractions_seen",
            json!({}),
        ),
        (
            "library.retractions.dismiss",
            "store_retraction_dismiss",
            json!({"ids":["a"],"dismissed":false}),
        ),
        (
            "library.retractions.check",
            "store_retraction_check",
            json!({"ids":[]}),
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
            "library.source.edit",
            json!({"ids":[],"edit":{}}),
            "label",
            vec![Value::Null, json!("")],
        ),
        (
            "library.duplicates.list",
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
            "library.versions.link",
            json!({"ids":[]}),
            "linked",
            vec![Value::Null, json!(false)],
        ),
        (
            "library.retractions.dismiss",
            json!({"ids":[]}),
            "dismissed",
            vec![Value::Null, json!(false)],
        ),
        (
            "library.retractions.check",
            json!({}),
            "ids",
            vec![Value::Null, json!([])],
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
            "library.source.edit",
            json!({"ids":[],"edit":{"byHand":null}}),
        ),
        (
            "library.source.edit",
            json!({"ids":[],"edit":{"tagsAdd":[3]}}),
        ),
        ("library.source.edit", json!({"ids":[],"edit":{"patch":[]}})),
        (
            "library.source.edit",
            json!({"ids":[],"edit":{"formulas":false}}),
        ),
        (
            "library.source.edit",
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
        (
            "library.metadata.apply",
            json!({"items":[{"id":"a","fields":null}]}),
        ),
        (
            "library.metadata.apply",
            json!({"items":[{"id":"a","fields":{},"selected":true}]}),
        ),
        (
            "library.metadata.addPublished",
            json!({"id":"a","published":{"doi":"10.1/p","year":1.5}}),
        ),
        (
            "library.metadata.addPublished",
            json!({"id":"a","published":{"doi":"10.1/p","url":"https://example.test"}}),
        ),
        ("library.retractions.check", json!({"ids":"all"})),
        (
            "library.retractions.dismiss",
            json!({"ids":[],"dismissed":"false"}),
        ),
        ("library.duplicates.list", json!({"withSources":1})),
    ] {
        let mut params = args;
        params["workspaceId"] = json!("one");
        assert_eq!(
            prepare(name, params).unwrap_err().code,
            ErrorCode::InvalidParams,
            "{name}"
        );
    }
    for spec in key_actions::desktop_catalogue()
        .actions
        .into_iter()
        .filter(|s| {
            s.name.starts_with("library.merge.") || s.name.starts_with("library.retractions.")
        })
    {
        assert_eq!(
            prepare(&spec.name, json!({"workspaceId":"all"}))
                .unwrap_err()
                .code,
            ErrorCode::InvalidParams
        );
        assert_eq!(spec.params["additionalProperties"], false);
    }
}
