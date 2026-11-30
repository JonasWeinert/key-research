use key_actions::{ErrorCode, Target, main_catalogue, prepare, prepare_main};
use serde_json::{Value, json};

#[test]
fn main_workspace_info_is_closed_explicit_and_prepared_without_desktop_execution() {
    let call = prepare_main("workspace.info", json!({"workspaceId":"two"})).unwrap();
    assert_eq!(call.workspace_id, "two");
    assert_eq!(call.command, "workspace_info");
    assert_eq!(call.args, json!({}));
    for params in [
        json!({}),
        json!({"workspaceId":null}),
        json!({"workspaceId":"all"}),
        json!({"workspaceId":"  "}),
        json!({"workspaceId":"one","current":true}),
    ] {
        assert_eq!(
            prepare_main("workspace.info", params).unwrap_err().code,
            ErrorCode::InvalidParams
        );
    }
    assert_eq!(
        prepare("workspace.info", json!({"workspaceId":"one"}))
            .unwrap_err()
            .code,
        ErrorCode::UnknownAction
    );
    assert_eq!(
        prepare_main("library.summary", json!({"workspaceId":"one"}))
            .unwrap_err()
            .code,
        ErrorCode::UnknownAction
    );
}

#[test]
fn main_catalogue_fixture_has_explicit_ownership_and_nullable_identity() {
    let catalogue = main_catalogue();
    catalogue.validate().unwrap();
    let fixture: Value = serde_json::from_str(include_str!("../fixtures/main.json")).unwrap();
    assert_eq!(serde_json::to_value(&catalogue).unwrap(), fixture);
    for spec in &catalogue.actions {
        assert_eq!(spec.target, Target::Main);
        assert_eq!(spec.contexts, ["workspace"]);
        assert_eq!(spec.params["additionalProperties"], false);
        assert_eq!(spec.params["required"][0], "workspaceId");
    }
    let spec = &catalogue.actions[0];
    assert_eq!(spec.name, "workspace.info");
    assert!(!spec.mutates);
    assert_eq!(spec.result["type"], json!(["object", "null"]));
}
