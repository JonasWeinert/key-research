// The library's typed actions, moved with their commands from key-actions (whose tests these
// were): each is prepared against this package's manifest.
mod common;
use common::{ErrorCode, prepare};
use serde_json::{Value, json};

#[test]
fn properties_preserve_extensible_configuration_order_and_delete_defaults() {
    for (name, command, args) in [
        ("library.property.list", "workspace_attributes", json!({})),
        (
            "library.property.save",
            "workspace_save_attribute",
            json!({"name":" Status ","config":{"type":"select","options":["Later","Read"],"future":{"flag":false,"value":null}}}),
        ),
        (
            "library.property.rename",
            "workspace_rename_attribute",
            json!({"name":"Status","newName":"Reading status"}),
        ),
        (
            "library.property.delete",
            "workspace_delete_attribute",
            json!({"name":"Status"}),
        ),
        (
            "library.property.delete",
            "workspace_delete_attribute",
            json!({"name":"Status","deleteValues":null}),
        ),
        (
            "library.property.delete",
            "workspace_delete_attribute",
            json!({"name":"Status","deleteValues":false}),
        ),
        (
            "library.property.delete",
            "workspace_delete_attribute",
            json!({"name":"Status","deleteValues":true}),
        ),
        (
            "library.property.options",
            "store_property_options",
            json!({"name":"Status"}),
        ),
        (
            "library.property.option.rename",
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
        ("library.property.list", json!({"current":true})),
        ("library.property.save", json!({"name":"Status"})),
        (
            "library.property.save",
            json!({"name":"Status","config":null}),
        ),
        (
            "library.property.save",
            json!({"name":"Status","config":[]}),
        ),
        (
            "library.property.save",
            json!({"name":"Status","config":{},"type":"text"}),
        ),
        ("library.property.rename", json!({"name":"Status"})),
        (
            "library.property.rename",
            json!({"name":"Status","newName":false}),
        ),
        (
            "library.property.delete",
            json!({"name":"Status","deleteValues":0}),
        ),
        ("library.property.options", json!({"name":3})),
        (
            "library.property.option.rename",
            json!({"name":"Status","from":"a"}),
        ),
        (
            "library.property.option.rename",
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
