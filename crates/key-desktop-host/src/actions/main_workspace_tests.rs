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
fn actions_fill_driver_runs_in_its_package_main_part_and_never_in_a_host() {
    // org.key.fill's driver actions are `"target": "main"` in its manifest: neither main's
    // preparation here nor the host's own packages know them, and their old commands are gone.
    let dir = tempfile::tempdir().unwrap();
    let plugins = key_plugin::Plugins::new(vec![key_fill::plugin()], key_plugin::Host::new(key_store::Store::open(dir.path()).unwrap()));
    for (name, command, fields) in [
        ("fill.driver.start", "fill_start", json!({"recipe":{"method":"rule"},"ids":["b","a"],"sample":false})),
        ("fill.driver.active", "fill_active", json!({})),
        ("fill.driver.pause", "fill_pause", json!({"runId":"run"})),
        ("fill.driver.resume", "fill_resume", json!({"runId":"run"})),
        ("fill.driver.cancel", "fill_cancel", json!({"runId":"run"})),
        ("fill.driver.auto", "fill_auto", json!({})),
    ] {
        let mut params = fields.clone();
        params["workspaceId"] = json!("two");
        assert_eq!(prepare(name, params.clone())["ok"], false, "{name}");
        let mut desktop = request("actions_run", json!({"action":name,"params":params}));
        assert_eq!(normalize(&mut desktop, &[], &plugins).unwrap_err().code, key_actions::ErrorCode::UnknownAction, "{name}");
        assert_eq!(desktop.command, "actions_run");
        assert!(main_request(&request(command, fields.clone()), &[]).is_none());
        assert!(plugins.dispatch(command, &fields).is_none(), "{command} is no host command");
    }
}
#[test]
fn actions_main_preparation_is_closed_pure_and_not_a_desktop_execution_alias() {
    let listed = output(main_request(&request("actions_main_list", json!({})), &[]).unwrap());
    assert_eq!(
        listed,
        serde_json::to_value(key_actions::main_catalogue()).unwrap()
    );
    let args = json!({"action":"workspace.get","params":{"workspaceId":"one"}});
    let envelope = request("actions_main_prepare", args.clone());
    assert_eq!(
        output(main_request(&envelope, &[]).unwrap()),
        json!({"ok":true,"result":{"workspaceId":"one","command":"workspace_info","args":{}}})
    );
    assert_eq!(envelope.args, args);
    assert_eq!(envelope.id, 83);
    for (args, binary) in [
        (
            json!({"action":"workspace.get","params":{"workspaceId":"one"},"command":"workspace_rename"}),
            vec![],
        ),
        (
            json!({"action":"workspace.get","params":{"workspaceId":"one","name":"No write"}}),
            vec![],
        ),
        (
            json!({"action":"workspace.get","params":{"workspaceId":"all"}}),
            vec![],
        ),
        (args, vec![1]),
    ] {
        let failed = output(main_request(&request("actions_main_prepare", args), &binary).unwrap());
        assert_eq!(failed["error"]["code"], "invalid_params");
    }
    assert_eq!(
        prepare("library.summary.get", json!({"workspaceId":"one"}))["error"]["code"],
        "unknown_action"
    );
    let mut desktop = request(
        "actions_run",
        json!({"action":"workspace.get","params":{"workspaceId":"one"}}),
    );
    assert_eq!(
        normalize(&mut desktop, &[], &key_plugin::Plugins::none()).unwrap_err().code,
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
            let call = prepare("workspace.get", json!({"workspaceId":"one"}));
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

#[test]
fn actions_main_workspace_rename_keeps_real_validation_identity_and_persistence() {
    super::tests::with_workspace_action_host(true, |root, legacy, _| {
        let history = legacy("store_journal", json!({}));
        let original = legacy("workspace_info", json!({}));
        // Preparation is pure even for intents which will later mutate in main.
        let call = prepare(
            "workspace.rename",
            json!({"workspaceId":"one","name":"  Doctoral thesis 🪶  "}),
        );
        assert_eq!(call["ok"], true);
        assert_eq!(legacy("workspace_info", json!({})), original);
        let renamed = legacy(
            call["result"]["command"].as_str().unwrap(),
            call["result"]["args"].clone(),
        );
        assert_eq!(renamed["name"], "Doctoral thesis 🪶");
        for key in ["id", "root", "icon", "color"] {
            assert_eq!(renamed[key], original[key]);
        }
        assert_eq!(legacy("workspace_info", json!({})), renamed);
        let reopened = key_library::Library::open(root.join(".key")).unwrap();
        assert_eq!(
            serde_json::to_value(reopened.workspace_info().unwrap().unwrap()).unwrap(),
            renamed
        );
        let host = crate::backend::Host::new(root.join(".key")).unwrap();
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .build()
            .unwrap();
        for name in ["", "   ", &"x".repeat(257), &"é".repeat(129)] {
            let error = runtime
                .block_on(host.dispatch(
                    "workspace_rename",
                    &json!({"name":name}),
                    &[],
                    &http::HeaderMap::new(),
                ))
                .err()
                .unwrap();
            assert!(error.contains("Name must contain"), "{error}");
            assert_eq!(legacy("workspace_info", json!({})), renamed);
        }
        assert!(root.is_dir());
        assert_eq!(legacy("store_journal", json!({})), history);
    });
}

#[test]
fn actions_main_workspace_appearance_keeps_real_unicode_validation_and_persistence() {
    super::tests::with_workspace_action_host(true, |root, legacy, _| {
        let history = legacy("store_journal", json!({}));
        let original = legacy("workspace_info", json!({}));
        let call = prepare(
            "workspace.appearance.set",
            json!({"workspaceId":"one","icon":"  🔬  ","color":"#aBc123"}),
        );
        assert_eq!(call["ok"], true);
        assert_eq!(legacy("workspace_info", json!({})), original);
        let appearance = legacy(
            call["result"]["command"].as_str().unwrap(),
            call["result"]["args"].clone(),
        );
        assert_eq!(appearance["icon"], "🔬");
        assert_eq!(appearance["color"], "#aBc123");
        for key in ["id", "root", "name"] {
            assert_eq!(appearance[key], original[key]);
        }
        let reopened = key_library::Library::open(root.join(".key")).unwrap();
        assert_eq!(
            serde_json::to_value(reopened.workspace_info().unwrap().unwrap()).unwrap(),
            appearance
        );
        let host = crate::backend::Host::new(root.join(".key")).unwrap();
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .build()
            .unwrap();
        for (icon, color) in [
            ("a\nb", "#112233"),
            (&"🦀".repeat(33), "#112233"),
            ("x", "#123"),
            ("x", "1234567"),
            ("x", "#12345g"),
            ("x", " #123456"),
        ] {
            assert!(
                runtime
                    .block_on(host.dispatch(
                        "workspace_set_appearance",
                        &json!({"icon":icon,"color":color}),
                        &[],
                        &http::HeaderMap::new()
                    ))
                    .is_err()
            );
            assert_eq!(legacy("workspace_info", json!({})), appearance);
        }
        // The existing icon bound counts Unicode scalar values, not bytes; an empty icon clears it.
        let wide = legacy(
            "workspace_set_appearance",
            json!({"icon":"🦀".repeat(32),"color":"#112233"}),
        );
        assert_eq!(wide["icon"], "🦀".repeat(32));
        let cleared = legacy(
            "workspace_set_appearance",
            json!({"icon":"  ","color":"#112233"}),
        );
        assert_eq!(cleared["icon"], "");
        assert_eq!(legacy("store_journal", json!({})), history);
    });
}
