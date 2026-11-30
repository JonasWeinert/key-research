use key_actions::{ErrorCode, Target, main_catalogue, prepare, prepare_main};
use serde_json::json;

#[test]
fn main_fill_active_is_explicit_closed_and_advertises_restart_side_effects() {
    let call = prepare_main("workspace.fill.active", json!({"workspaceId":"two"})).unwrap();
    assert_eq!(call.workspace_id, "two");
    assert_eq!(call.command, "fill_active");
    assert_eq!(call.args, json!({}));
    for params in [
        json!({}),
        json!({"workspaceId":"all"}),
        json!({"workspaceId":"two","runId":"run"}),
        json!({"workspaceId":"two","resume":false}),
    ] {
        assert_eq!(
            prepare_main("workspace.fill.active", params)
                .unwrap_err()
                .code,
            ErrorCode::InvalidParams
        );
    }
    let spec = main_catalogue()
        .actions
        .into_iter()
        .find(|s| s.name == "workspace.fill.active")
        .unwrap();
    assert!(spec.mutates);
    assert_eq!(spec.target, Target::Main);
    assert_eq!(spec.params["required"], json!(["workspaceId"]));
    assert_eq!(spec.result["type"], "array");
    assert_eq!(
        prepare("workspace.fill.active", json!({"workspaceId":"two"}))
            .unwrap_err()
            .code,
        ErrorCode::UnknownAction
    );
}

#[test]
fn main_fill_controls_require_explicit_run_and_never_become_desktop_primitives() {
    for (name, command) in [
        ("workspace.fill.pause", "fill_pause"),
        ("workspace.fill.resume", "fill_resume"),
        ("workspace.fill.cancel", "fill_cancel"),
    ] {
        for run in ["run", "  unchanged  ", ""] {
            let call = prepare_main(name, json!({"workspaceId":"two","runId":run})).unwrap();
            assert_eq!(call.workspace_id, "two");
            assert_eq!(call.command, command);
            assert_eq!(call.args, json!({"runId":run}));
        }
        for fields in [
            json!({}),
            json!({"runId":null}),
            json!({"runId":3}),
            json!({"runId":"run","status":"done"}),
            json!({"runId":"run","workspace":"other"}),
        ] {
            let mut params = fields;
            params["workspaceId"] = json!("two");
            assert_eq!(
                prepare_main(name, params).unwrap_err().code,
                ErrorCode::InvalidParams
            );
        }
        let spec = main_catalogue()
            .actions
            .into_iter()
            .find(|s| s.name == name)
            .unwrap();
        assert_eq!(spec.target, Target::Main);
        assert!(spec.mutates);
        assert_eq!(spec.params["required"], json!(["workspaceId", "runId"]));
        assert_eq!(
            prepare(name, json!({"workspaceId":"two","runId":"run"}))
                .unwrap_err()
                .code,
            ErrorCode::UnknownAction
        );
    }
}

#[test]
fn main_fill_start_keeps_exact_closed_recipe_scope_without_provider_override() {
    for fields in [
        json!({"recipe":{}}),
        json!({"recipe":{"method":"rule","rule":{"kind":"formula","formula":"false"}},"ids":["b","a","b"],"all":false,"sample":true,"auto":false,"again":true,"collectionId":null}),
        json!({"recipe":{"method":"ai","budget":0,"dailyTokens":0},"ids":null,"all":null,"sample":null,"auto":null,"again":null}),
    ] {
        let mut params = fields.clone();
        params["workspaceId"] = json!("two");
        let call = prepare_main("workspace.fill.start", params).unwrap();
        assert_eq!(call.workspace_id, "two");
        assert_eq!(call.command, "fill_start");
        assert_eq!(call.args, fields);
    }
    for fields in [
        json!({}),
        json!({"recipe":null}),
        json!({"recipe":{"provider":"other"}}),
        json!({"recipe":{"rule":{"command":"shell"}}}),
        json!({"recipe":{},"ids":[1]}),
        json!({"recipe":{},"all":1}),
        json!({"recipe":{},"provider":"other"}),
        json!({"recipe":{},"model":"other"}),
        json!({"recipe":{},"$background":true}),
    ] {
        let mut params = fields;
        params["workspaceId"] = json!("two");
        assert_eq!(
            prepare_main("workspace.fill.start", params)
                .unwrap_err()
                .code,
            ErrorCode::InvalidParams
        );
    }
    for workspace in [json!(null), json!("all"), json!(" ")] {
        assert_eq!(
            prepare_main(
                "workspace.fill.start",
                json!({"workspaceId":workspace,"recipe":{}})
            )
            .unwrap_err()
            .code,
            ErrorCode::InvalidParams
        );
    }
    assert_eq!(
        prepare(
            "workspace.fill.start",
            json!({"workspaceId":"two","recipe":{}})
        )
        .unwrap_err()
        .code,
        ErrorCode::UnknownAction
    );
    let spec = main_catalogue()
        .actions
        .into_iter()
        .find(|s| s.name == "workspace.fill.start")
        .unwrap();
    assert_eq!(spec.target, Target::Main);
    assert!(spec.mutates);
    assert_eq!(spec.params["required"], json!(["workspaceId", "recipe"]));
}
