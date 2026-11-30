use key_actions::{ErrorCode, prepare};
use serde_json::json;

#[test]
fn document_actions_keep_exact_arguments_including_null_and_false() {
    for (name, command, args) in [
        ("library.document.list", "semantic_library_page", json!({})),
        (
            "library.document.list",
            "semantic_library_page",
            json!({"projectId":null,"offset":200,"limit":200,"removed":false,"sort":"added","statuses":null,"documentHashes":["a","b"],"filter":{"tags":["x"]}}),
        ),
        (
            "library.document.setProcessing",
            "library_processing_control",
            json!({"hash":"h","action":"pause"}),
        ),
        (
            "library.document.setProcessing",
            "library_processing_control",
            json!({"hash":"h","action":"retry"}),
        ),
        (
            "library.document.delete",
            "library_purge",
            json!({"hash":"h"}),
        ),
        (
            "library.document.setRemoved",
            "library_set_removed",
            json!({"hash":"h","removed":false}),
        ),
        (
            "library.document.setLabels",
            "library_set_labels",
            json!({"hash":"h","tags":[],"collections":["Reading"]}),
        ),
        (
            "library.document.update",
            "library_update_metadata",
            json!({"hash":"h","title":"T","year":null,"authors":["A","B"]}),
        ),
        (
            "library.property.setValue",
            "library_set_property",
            json!({"hash":"h","name":"Done","value":false}),
        ),
        (
            "library.property.setValue",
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
        ("library.document.list", json!({"scope":"open"})),
        ("library.document.list", json!({"limit":-1})),
        ("library.document.setProcessing", json!({"hash":"h"})),
        ("library.document.delete", json!({})),
        (
            "library.document.setRemoved",
            json!({"hash":"h","removed":"yes"}),
        ),
        (
            "library.document.setLabels",
            json!({"hash":"h","tags":["x"]}),
        ),
        (
            "library.document.update",
            json!({"hash":"h","title":"T","authors":"A"}),
        ),
        (
            "library.property.setValue",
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
