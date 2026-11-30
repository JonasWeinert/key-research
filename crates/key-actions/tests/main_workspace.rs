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

#[test]
fn main_workspace_rename_preserves_names_and_leaves_registry_validation_to_its_owner() {
    for name in ["  Doctoral thesis  ", "", "é", &"x".repeat(257)] {
        let call =
            prepare_main("workspace.rename", json!({"workspaceId":"two","name":name})).unwrap();
        assert_eq!(call.workspace_id, "two");
        assert_eq!(call.command, "workspace_rename");
        assert_eq!(call.args, json!({"name":name}));
    }
    for params in [
        json!({"workspaceId":"two"}),
        json!({"workspaceId":"two","name":null}),
        json!({"workspaceId":"two","name":false}),
        json!({"workspaceId":"two","name":"New","root":"elsewhere"}),
    ] {
        assert_eq!(
            prepare_main("workspace.rename", params).unwrap_err().code,
            ErrorCode::InvalidParams
        );
    }
    let spec = main_catalogue()
        .actions
        .into_iter()
        .find(|spec| spec.name == "workspace.rename")
        .unwrap();
    assert!(spec.mutates);
    assert_eq!(spec.params["required"], json!(["workspaceId", "name"]));
    assert_eq!(spec.result["type"], "object");
    assert_eq!(
        prepare(
            "workspace.rename",
            json!({"workspaceId":"two","name":"No bypass"})
        )
        .unwrap_err()
        .code,
        ErrorCode::UnknownAction
    );
}

#[test]
fn main_workspace_appearance_keeps_exact_strings_and_closed_required_inputs() {
    for (icon, color) in [
        ("  🔬  ", "#aBc123"),
        ("", "invalid"),
        ("a\nb", "#112233"),
        (&"🦀".repeat(33), "#112233"),
    ] {
        let call = prepare_main(
            "workspace.appearance.set",
            json!({"workspaceId":"two","icon":icon,"color":color}),
        )
        .unwrap();
        assert_eq!(call.workspace_id, "two");
        assert_eq!(call.command, "workspace_set_appearance");
        assert_eq!(call.args, json!({"icon":icon,"color":color}));
    }
    for params in [
        json!({"workspaceId":"two","icon":"🔬"}),
        json!({"workspaceId":"two","color":"#112233"}),
        json!({"workspaceId":"two","icon":null,"color":"#112233"}),
        json!({"workspaceId":"two","icon":"🔬","color":false}),
        json!({"workspaceId":"two","icon":"🔬","color":"#112233","name":"No rename"}),
    ] {
        assert_eq!(
            prepare_main("workspace.appearance.set", params)
                .unwrap_err()
                .code,
            ErrorCode::InvalidParams
        );
    }
    let spec = main_catalogue()
        .actions
        .into_iter()
        .find(|spec| spec.name == "workspace.appearance.set")
        .unwrap();
    assert!(spec.mutates);
    assert_eq!(
        spec.params["required"],
        json!(["workspaceId", "icon", "color"])
    );
    assert_eq!(spec.result["type"], "object");
    assert_eq!(
        prepare(
            "workspace.appearance.set",
            json!({"workspaceId":"two","icon":"🔬","color":"#112233"})
        )
        .unwrap_err()
        .code,
        ErrorCode::UnknownAction
    );
}
