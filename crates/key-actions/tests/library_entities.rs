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
            "library.person.refresh",
            "store_refresh",
            json!({"id":"p"}),
            Some(json!({"id":"p","kind":"person"})),
        ),
        (
            "library.person.refresh",
            "store_refresh",
            json!({"id":"p","force":true}),
            Some(json!({"id":"p","force":true,"kind":"person"})),
        ),
        (
            "library.venue.refresh",
            "store_refresh",
            json!({"id":"v","force":null}),
            Some(json!({"id":"v","force":null,"kind":"venue"})),
        ),
        (
            "library.openalex.extra",
            "store_openalex_extra",
            json!({"kind":"source","id":"s"}),
            None,
        ),
        (
            "library.people.mergeSuggestions",
            "store_merge_suggestions",
            json!({}),
            None,
        ),
        (
            "library.people.merge",
            "store_merge_people",
            json!({"keep":"a","other":"b"}),
            None,
        ),
        (
            "library.people.dismissMerge",
            "store_merge_dismiss",
            json!({"personId":"a","otherId":"b"}),
            None,
        ),
        (
            "library.relations.map",
            "store_relation_map",
            json!({"kind":"field","id":"t"}),
            None,
        ),
        (
            "library.relations.map",
            "store_relation_map",
            json!({"kind":"person","id":"p","limit":null}),
            None,
        ),
        (
            "library.relations.map",
            "store_relation_map",
            json!({"kind":"collection","id":"c","limit":0}),
            None,
        ),
        (
            "library.relations.centers",
            "store_map_centers",
            json!({"text":""}),
            None,
        ),
        (
            "library.highlights.list",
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
        ("library.person.refresh", json!({"id":"p","kind":"venue"})),
        ("library.venue.refresh", json!({"id":"v","force":1})),
        ("library.openalex.extra", json!({"kind":"topic","id":"t"})),
        ("library.openalex.extra", json!({"id":"t"})),
        ("library.people.mergeSuggestions", json!({"all":true})),
        ("library.people.merge", json!({"keep":"a"})),
        (
            "library.people.dismissMerge",
            json!({"person_id":"a","otherId":"b"}),
        ),
        (
            "library.relations.map",
            json!({"kind":"person","id":"p","limit":-1}),
        ),
        ("library.relations.centers", json!({"text":3})),
        ("library.highlights.list", json!({"id":"s"})),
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
