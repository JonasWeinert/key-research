use key_actions::{ErrorCode, prepare};
use serde_json::json;

#[test]
fn canvas_and_details_actions_prepare_exact_existing_commands_and_arguments() {
    let blank = json!({"id":null,"title":"","doc":{"version":1,"nodes":[],"edges":[]}});
    for (name, command, args, expected) in [
        ("library.canvas.list", "store_canvases", json!({}), None),
        (
            "library.canvas.get",
            "store_canvas",
            json!({"id":"c"}),
            None,
        ),
        (
            "library.canvas.delete",
            "store_canvas_delete",
            json!({"id":"c"}),
            None,
        ),
        // Omission, null and present fields reach the save handler unchanged.
        (
            "library.canvas.save",
            "store_canvas_save",
            json!({"id":"c","title":"Map"}),
            None,
        ),
        (
            "library.canvas.save",
            "store_canvas_save",
            json!({"id":"c","doc":{"version":1,"nodes":[{"id":"n"}],"edges":[]}}),
            None,
        ),
        (
            "library.canvas.save",
            "store_canvas_save",
            json!({"id":null,"title":"","doc":{"version":1,"nodes":[],"edges":[]}}),
            None,
        ),
        ("library.canvas.save", "store_canvas_save", json!({}), None),
        // Create is the blank document every new canvas starts from.
        (
            "library.canvas.create",
            "store_canvas_save",
            json!({}),
            Some(blank.clone()),
        ),
        (
            "library.canvas.create",
            "store_canvas_save",
            json!({"title":null}),
            Some(blank),
        ),
        (
            "library.canvas.create",
            "store_canvas_save",
            json!({"title":"Plan"}),
            Some(json!({"id":null,"title":"Plan","doc":{"version":1,"nodes":[],"edges":[]}})),
        ),
        (
            "library.source.details",
            "library_metadata_details",
            json!({"hash":"h"}),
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
fn canvas_and_details_actions_reject_open_envelopes_and_aggregate_scopes() {
    for (name, mut params) in [
        ("library.canvas.list", json!({"all":true})),
        ("library.canvas.get", json!({})),
        ("library.canvas.get", json!({"id":1})),
        ("library.canvas.delete", json!({"ids":["c"]})),
        ("library.canvas.save", json!({"id":"c","body":""})),
        ("library.canvas.save", json!({"title":3})),
        ("library.canvas.create", json!({"doc":{}})),
        ("library.canvas.create", json!({"id":"c"})),
        ("library.source.details", json!({"id":"s"})),
        ("library.source.details", json!({})),
    ] {
        params["workspaceId"] = json!("one");
        assert_eq!(
            prepare(name, params).unwrap_err().code,
            ErrorCode::InvalidParams,
            "{name}"
        );
    }
    assert_eq!(
        prepare("library.canvas.list", json!({"workspaceId":"all"}))
            .unwrap_err()
            .code,
        ErrorCode::InvalidParams
    );
}
