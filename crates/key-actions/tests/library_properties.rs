use key_actions::{ErrorCode, prepare};
use serde_json::{Value, json};

#[test]
fn properties_preserve_extensible_configuration_order_and_delete_defaults() {
    for (name, command, args) in [
        ("library.properties.list", "workspace_attributes", json!({})),
        (
            "library.properties.save",
            "workspace_save_attribute",
            json!({"name":" Status ","config":{"type":"select","options":["Later","Read"],"future":{"flag":false,"value":null}}}),
        ),
        (
            "library.properties.rename",
            "workspace_rename_attribute",
            json!({"name":"Status","newName":"Reading status"}),
        ),
        (
            "library.properties.delete",
            "workspace_delete_attribute",
            json!({"name":"Status"}),
        ),
        (
            "library.properties.delete",
            "workspace_delete_attribute",
            json!({"name":"Status","deleteValues":null}),
        ),
        (
            "library.properties.delete",
            "workspace_delete_attribute",
            json!({"name":"Status","deleteValues":false}),
        ),
        (
            "library.properties.delete",
            "workspace_delete_attribute",
            json!({"name":"Status","deleteValues":true}),
        ),
        (
            "library.properties.options",
            "store_property_options",
            json!({"name":"Status"}),
        ),
        (
            "library.properties.renameOption",
            "store_rename_property_option",
            json!({"name":"Status","from":"Later","to":"Read"}),
        ),
    ] {
        let mut params = args.clone();
        params["workspaceId"] = json!("one");
        let call = prepare(name, params).unwrap();
        assert_eq!(call.workspace_id, "one");
        assert_eq!(call.command, command);
        assert_eq!(call.args, args);
    }
}

#[test]
fn properties_reject_invalid_envelopes_before_dispatch() {
    for (name, args) in [
        ("library.properties.list", json!({"current":true})),
        ("library.properties.save", json!({"name":"Status"})),
        (
            "library.properties.save",
            json!({"name":"Status","config":null}),
        ),
        (
            "library.properties.save",
            json!({"name":"Status","config":[]}),
        ),
        (
            "library.properties.save",
            json!({"name":"Status","config":{},"type":"text"}),
        ),
        ("library.properties.rename", json!({"name":"Status"})),
        (
            "library.properties.rename",
            json!({"name":"Status","newName":false}),
        ),
        (
            "library.properties.delete",
            json!({"name":"Status","deleteValues":0}),
        ),
        ("library.properties.options", json!({"name":3})),
        (
            "library.properties.renameOption",
            json!({"name":"Status","from":"a"}),
        ),
        (
            "library.properties.renameOption",
            json!({"name":"Status","from":"a","to":"b","force":true}),
        ),
    ] {
        let mut params: Value = args;
        params["workspaceId"] = json!("one");
        assert_eq!(
            prepare(name, params).unwrap_err().code,
            ErrorCode::InvalidParams
        );
    }
}
