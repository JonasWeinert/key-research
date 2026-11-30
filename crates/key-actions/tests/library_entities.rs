use key_actions::{ErrorCode, prepare};
use serde_json::json;

#[test]
fn entity_actions_prepare_exact_existing_commands_and_arguments() {
    for (name, command, args, expected) in [
        (
            "library.person.get",
            "store_person",
            json!({"id":"p"}),
            None,
        ),
        ("library.venue.get", "store_venue", json!({"id":"v"}), None),
        ("library.topic.get", "store_topic", json!({"id":"t"}), None),
        (
            "library.tag.get",
            "store_tag",
            json!({"id":"methods/qualitative"}),
            None,
        ),
        (
            "metadata.person.refresh",
            "store_refresh",
            json!({"id":"p"}),
            Some(json!({"id":"p","kind":"person"})),
        ),
        (
            "metadata.person.refresh",
            "store_refresh",
            json!({"id":"p","force":true}),
            Some(json!({"id":"p","force":true,"kind":"person"})),
        ),
        (
            "metadata.venue.refresh",
            "store_refresh",
            json!({"id":"v","force":null}),
            Some(json!({"id":"v","force":null,"kind":"venue"})),
        ),
        (
            "metadata.citationsByYear.get",
            "store_openalex_extra",
            json!({"kind":"source","id":"s"}),
            None,
        ),
        (
            "library.person.merge.suggestions",
            "store_merge_suggestions",
            json!({}),
            None,
        ),
        (
            "library.person.merge",
            "store_merge_people",
            json!({"keep":"a","other":"b"}),
            None,
        ),
        (
            "library.person.merge.dismiss",
            "store_merge_dismiss",
            json!({"personId":"a","otherId":"b"}),
            None,
        ),
        (
            "library.relation.map",
            "store_relation_map",
            json!({"kind":"field","id":"t"}),
            None,
        ),
        (
            "library.relation.map",
            "store_relation_map",
            json!({"kind":"person","id":"p","limit":null}),
            None,
        ),
        (
            "library.relation.map",
            "store_relation_map",
            json!({"kind":"collection","id":"c","limit":0}),
            None,
        ),
        (
            "library.relation.centers",
            "store_map_centers",
            json!({"text":""}),
            None,
        ),
        (
            "annotation.highlight.list",
            "library_annotations",
            json!({"hash":"source-or-file-hash"}),
            None,
        ),
    ] {
        let mut params = args.clone();
        params["workspaceId"] = json!("one");
        let call = prepare(name, params).unwrap();
        assert_eq!(call.workspace_id, "one");
        assert_eq!(call.command, command, "{name}");
        assert_eq!(call.args, expected.unwrap_or(args), "{name}");
    }
}

#[test]
fn entity_actions_reject_hidden_kinds_and_open_envelopes() {
    for (name, mut params) in [
        ("library.person.get", json!({})),
        ("library.person.get", json!({"id":"p","kind":"venue"})),
        ("metadata.person.refresh", json!({"id":"p","kind":"venue"})),
        ("metadata.venue.refresh", json!({"id":"v","force":1})),
        (
            "metadata.citationsByYear.get",
            json!({"kind":"topic","id":"t"}),
        ),
        ("metadata.citationsByYear.get", json!({"id":"t"})),
        ("library.person.merge.suggestions", json!({"all":true})),
        ("library.person.merge", json!({"keep":"a"})),
        (
            "library.person.merge.dismiss",
            json!({"person_id":"a","otherId":"b"}),
        ),
        (
            "library.relation.map",
            json!({"kind":"person","id":"p","limit":-1}),
        ),
        ("library.relation.centers", json!({"text":3})),
        ("annotation.highlight.list", json!({"id":"s"})),
    ] {
        params["workspaceId"] = json!("one");
        assert_eq!(
            prepare(name, params).unwrap_err().code,
            ErrorCode::InvalidParams,
            "{name}"
        );
    }
    assert_eq!(
        prepare("library.person.get", json!({"workspaceId":"all","id":"p"}))
            .unwrap_err()
            .code,
        ErrorCode::InvalidParams
    );
}
