use super::{main_request, normalize};
use crate::ipc::{Envelope, Output};
use serde_json::{Value, json};

fn output(value: Output) -> Value {
    let Output::Json(value) = value else {
        panic!("expected JSON")
    };
    value
}
fn request(command: &str, args: Value) -> Envelope {
    Envelope {
        id: 83,
        command: command.into(),
        args,
        binary_length: 0,
        headers: Default::default(),
    }
}
fn prepare(action: &str, params: Value) -> Value {
    output(
        main_request(
            &request(
                "actions_main_prepare",
                json!({"action":action,"params":params}),
            ),
            &[],
        )
        .unwrap(),
    )
}
#[test]
fn actions_main_preparation_is_closed_pure_and_not_a_desktop_execution_alias() {
    let listed = output(main_request(&request("actions_main_list", json!({})), &[]).unwrap());
    assert_eq!(
        listed,
        serde_json::to_value(key_actions::main_catalogue()).unwrap()
    );
    let args = json!({"action":"workspace.info","params":{"workspaceId":"one"}});
    let envelope = request("actions_main_prepare", args.clone());
    assert_eq!(
        output(main_request(&envelope, &[]).unwrap()),
        json!({"ok":true,"result":{"workspaceId":"one","command":"workspace_info","args":{}}})
    );
    assert_eq!(envelope.args, args);
    assert_eq!(envelope.id, 83);
    for (args, binary) in [
        (
            json!({"action":"workspace.info","params":{"workspaceId":"one"},"command":"workspace_rename"}),
            vec![],
        ),
        (
            json!({"action":"workspace.info","params":{"workspaceId":"one","name":"No write"}}),
            vec![],
        ),
        (
            json!({"action":"workspace.info","params":{"workspaceId":"all"}}),
            vec![],
        ),
        (args, vec![1]),
    ] {
        let failed = output(main_request(&request("actions_main_prepare", args), &binary).unwrap());
        assert_eq!(failed["error"]["code"], "invalid_params");
    }
    assert_eq!(
        prepare("library.summary", json!({"workspaceId":"one"}))["error"]["code"],
        "unknown_action"
    );
    let mut desktop = request(
        "actions_run",
        json!({"action":"workspace.info","params":{"workspaceId":"one"}}),
    );
    assert_eq!(
        normalize(&mut desktop, &[]).unwrap_err().code,
        key_actions::ErrorCode::UnknownAction
    );
    assert_eq!(desktop.command, "actions_run");
    assert!(main_request(&request("workspace_info", json!({})), &[]).is_none());
}

#[test]
fn actions_main_workspace_info_keeps_real_identity_nullability_and_history() {
    for initialized in [false, true] {
        super::tests::with_workspace_action_host(initialized, |_, legacy, _| {
            let history = legacy("store_journal", json!({}));
            let before = legacy("workspace_info", json!({}));
            assert_eq!(before.is_null(), !initialized);
            let call = prepare("workspace.info", json!({"workspaceId":"one"}));
            assert_eq!(call["ok"], true);
            assert_eq!(
                legacy(
                    call["result"]["command"].as_str().unwrap(),
                    call["result"]["args"].clone()
                ),
                before
            );
            assert_eq!(legacy("store_journal", json!({})), history);
            assert_eq!(legacy("workspace_info", json!({})), before);
        });
    }
}
