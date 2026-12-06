use key_actions::{ErrorCode, prepare};
use serde_json::{Value, json};
fn params(mut args: Value) -> Value {
    args["workspaceId"] = json!("one");
    args
}
#[test]
fn settings_keep_explicit_patch_keys_and_exact_legacy_json_reset_values() {
    let get = prepare("workspace.settings.get", params(json!({}))).unwrap();
    assert_eq!(get.command, "store_workspace_settings");
    assert_eq!(get.args, json!({}));
    for patch in [
        json!({}),
        json!({"citationStyle":"  apa  ","citationLocale":" en-GB ","lookups":false,"findPdfOnAdd":true,"addFromSource":"origin","battery":"never"}),
        json!({"citationStyle":null,"citationLocale":null,"lookups":null,"findPdfOnAdd":null,"addFromSource":null,"battery":null}),
        json!({"citationStyle":false,"citationLocale":[],"lookups":"false","findPdfOnAdd":{},"addFromSource":7,"battery":false}),
    ] {
        let args = json!({"patch":patch});
        let call = prepare("workspace.settings.update", params(args.clone())).unwrap();
        assert_eq!(call.workspace_id, "one");
        assert_eq!(call.command, "store_workspace_settings");
        assert_eq!(call.args, args);
    }
}
#[test]
fn settings_close_both_envelopes_and_require_an_explicit_patch_for_updates() {
    for (name, args) in [
        ("workspace.settings.get", json!({"patch":{}})),
        ("workspace.settings.update", json!({})),
        ("workspace.settings.update", json!({"patch":null})),
        ("workspace.settings.update", json!({"patch":[]})),
        (
            "workspace.settings.update",
            json!({"patch":{},"current":true}),
        ),
        ("workspace.settings.update", json!({"patch":{"theme":"dark"}})),
        (
            "workspace.settings.update",
            json!({"patch":{"lookups":false,"future":1}}),
        ),
    ] {
        assert_eq!(
            prepare(name, params(args)).unwrap_err().code,
            ErrorCode::InvalidParams
        );
    }
}
#[test]
fn settings_specs_declare_read_migration_and_close_patch_field_names() {
    let catalogue = key_actions::desktop_catalogue();
    catalogue.validate().unwrap();
    for name in ["workspace.settings.get", "workspace.settings.update"] {
        let spec = catalogue.actions.iter().find(|s| s.name == name).unwrap();
        assert!(spec.mutates, "reading settings can persist legacy defaults");
        assert_eq!(spec.params["additionalProperties"], false);
        assert_eq!(spec.params["required"][0], "workspaceId");
        if name.ends_with("update") {
            assert_eq!(
                spec.params["properties"]["patch"]["additionalProperties"],
                false
            );
            let fields = spec.params["properties"]["patch"]["properties"]
                .as_object()
                .unwrap();
            assert_eq!(fields.len(), 7);
            // S4: the default collection is declared like the other fields (a description, no type).
            let default_collection = fields["defaultCollectionId"].as_object().unwrap();
            assert_eq!(
                default_collection.keys().collect::<Vec<_>>(),
                fields["battery"].as_object().unwrap().keys().collect::<Vec<_>>()
            );
        }
    }
}
