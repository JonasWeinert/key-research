use key_actions::{ErrorCode, desktop_catalogue, prepare};
use serde_json::json;

#[test]
fn library_reads_preserve_commands_arguments_order_and_explicit_workspace() {
    for (name, params, command, args) in [
        (
            "library.source.get",
            json!({"workspaceId":"one", "id":"merged-id"}),
            "store_source",
            json!({"id":"merged-id"}),
        ),
        (
            "library.summary.get",
            json!({"workspaceId":"one"}),
            "store_summary",
            json!({}),
        ),
        (
            "library.source.selection",
            json!({"workspaceId":"one", "ids":["second","first","second"]}),
            "store_selection_overview",
            json!({"ids":["second","first","second"]}),
        ),
        (
            "library.source.selection",
            json!({"workspaceId":"one", "ids":[]}),
            "store_selection_overview",
            json!({"ids":[]}),
        ),
    ] {
        let call = prepare(name, params).unwrap();
        assert_eq!(call.workspace_id, "one");
        assert_eq!(call.command, command);
        assert_eq!(call.args, args);
    }
}
#[test]
fn library_reads_reject_missing_wrong_extra_and_aggregate_inputs_before_dispatch() {
    for params in [
        json!({"id":"s"}),
        json!({"workspaceId":"all","id":"s"}),
        json!({"workspaceId":" ","id":"s"}),
        json!({"workspaceId":"one"}),
        json!({"workspaceId":"one","id":3}),
        json!({"workspaceId":"one","id":"s","current":true}),
        json!(null),
    ] {
        let error = prepare("library.source.get", params).unwrap_err();
        assert_eq!(error.code, ErrorCode::InvalidParams);
        assert_eq!(error.action, "library.source.get");
    }
    assert_eq!(
        prepare("store_source", json!({})).unwrap_err().code,
        ErrorCode::UnknownAction
    );
}
#[test]
fn library_reads_catalogue_is_valid_and_describes_closed_explicit_inputs() {
    let catalogue = desktop_catalogue();
    catalogue.validate().unwrap();
    let reads: Vec<_> = catalogue
        .actions
        .into_iter()
        .filter(|s| {
            [
                "library.source.get",
                "library.summary.get",
                "library.source.selection",
            ]
            .contains(&s.name.as_str())
        })
        .collect();
    assert_eq!(reads.len(), 3);
    for spec in reads {
        assert!(!spec.mutates);
        assert_eq!(spec.params["additionalProperties"], false);
        assert!(
            spec.params["required"]
                .as_array()
                .unwrap()
                .contains(&json!("workspaceId"))
        );
    }
}
