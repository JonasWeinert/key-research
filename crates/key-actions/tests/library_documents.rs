use key_actions::{ErrorCode, prepare};
use serde_json::json;

#[test]
fn document_actions_keep_exact_arguments_including_null_and_false() {
    for (name, command, args) in [
        ("library.documents.page", "semantic_library_page", json!({})),
        (
            "library.documents.page",
            "semantic_library_page",
            json!({"projectId":null,"offset":200,"limit":200,"removed":false,"sort":"added","statuses":null,"documentHashes":["a","b"],"filter":{"tags":["x"]}}),
        ),
        (
            "library.documents.processing",
            "library_processing_control",
            json!({"hash":"h","action":"pause"}),
        ),
        (
            "library.documents.processing",
            "library_processing_control",
            json!({"hash":"h","action":"retry"}),
        ),
        ("library.source.purge", "library_purge", json!({"hash":"h"})),
        (
            "library.source.setRemoved",
            "library_set_removed",
            json!({"hash":"h","removed":false}),
        ),
        (
            "library.source.setLabels",
            "library_set_labels",
            json!({"hash":"h","tags":[],"collections":["Reading"]}),
        ),
        (
            "library.source.updateMetadata",
            "library_update_metadata",
            json!({"hash":"h","title":"T","year":null,"authors":["A","B"]}),
        ),
        (
            "library.source.setProperty",
            "library_set_property",
            json!({"hash":"h","name":"Done","value":false}),
        ),
        (
            "library.source.setProperty",
            "library_set_property",
            json!({"hash":"h","name":"Score","value":{"nested":[1]}}),
        ),
    ] {
        let mut params = args.clone();
        params["workspaceId"] = json!("one");
        let call = prepare(name, params).unwrap();
        assert_eq!((call.workspace_id.as_str(), call.command), ("one", command));
        assert_eq!(call.args, args, "{name}");
    }
}

#[test]
fn document_actions_reject_missing_and_unknown_fields() {
    for (name, mut params) in [
        ("library.documents.page", json!({"scope":"open"})),
        ("library.documents.page", json!({"limit":-1})),
        ("library.documents.processing", json!({"hash":"h"})),
        ("library.source.purge", json!({})),
        (
            "library.source.setRemoved",
            json!({"hash":"h","removed":"yes"}),
        ),
        ("library.source.setLabels", json!({"hash":"h","tags":["x"]})),
        (
            "library.source.updateMetadata",
            json!({"hash":"h","title":"T","authors":"A"}),
        ),
        (
            "library.source.setProperty",
            json!({"hash":"h","name":"Done"}),
        ),
    ] {
        params["workspaceId"] = json!("one");
        assert_eq!(
            prepare(name, params).unwrap_err().code,
            ErrorCode::InvalidParams,
            "{name}"
        );
    }
}
