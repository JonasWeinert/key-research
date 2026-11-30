use key_actions::{ErrorCode, desktop_catalogue, prepare};
use serde_json::{Value, json};
fn call(name: &str, params: Value) -> key_actions::PreparedCall {
    let mut params = params;
    params["workspaceId"] = json!("one");
    prepare(name, params).unwrap()
}
#[test]
fn mutations_preserve_false_and_manual_edit_flags_and_open_patch_values() {
    let patch = json!({"title":"", "year":null, "properties":{"custom":{"value":[1,2]}}});
    let update = call(
        "library.source.update",
        json!({"id":"s","patch":patch,"byHand":true}),
    );
    assert_eq!(update.command, "store_update");
    assert_eq!(update.args, json!({"id":"s","patch":patch,"byHand":true}));
    assert_eq!(
        call(
            "library.source.update",
            json!({"id":"s","patch":{},"byHand":false})
        )
        .args["byHand"],
        false
    );
    assert!(
        call("library.source.update", json!({"id":"s","patch":{}}))
            .args
            .get("byHand")
            .is_none()
    );
    for (name, field) in [
        ("library.source.trash", "trashed"),
        ("library.collection.setMembership", "present"),
    ] {
        let mut p = json!({"ids":["s"]});
        if field == "present" {
            p["collectionId"] = json!("c");
        }
        assert!(call(name, p.clone()).args.get(field).is_none());
        p[field] = json!(false);
        assert_eq!(call(name, p.clone()).args[field], false);
        p[field] = Value::Null;
        assert!(call(name, p).args.get(field).is_none());
    }
    assert_eq!(
        call(
            "library.source.tag",
            json!({"ids":["s"],"add":[],"remove":["old"]})
        )
        .args,
        json!({"ids":["s"],"add":[],"remove":["old"]})
    );
}
#[test]
fn mutations_preserve_the_difference_between_missing_and_null_collection_parent() {
    let omitted = call("library.collection.update", json!({"id":"c"}));
    assert_eq!(omitted.args, json!({"id":"c"}));
    assert_eq!(
        call(
            "library.collection.update",
            json!({"id":"c","parentId":null})
        )
        .args,
        json!({"id":"c","parentId":null})
    );
    assert_eq!(
        call(
            "library.collection.update",
            json!({"id":"c","parentId":"parent","name":""})
        )
        .args,
        json!({"id":"c","parentId":"parent","name":""})
    );
    for (name, params, command, args) in [
        (
            "library.source.delete",
            json!({"ids":[]}),
            "store_delete",
            json!({"ids":[]}),
        ),
        (
            "library.collection.list",
            json!({}),
            "store_collections",
            json!({}),
        ),
        (
            "library.collection.create",
            json!({"name":"A","parentId":"p"}),
            "store_collection_create",
            json!({"name":"A","parentId":"p"}),
        ),
        (
            "library.collection.reorder",
            json!({"ids":["b","a"]}),
            "store_collection_reorder",
            json!({"ids":["b","a"]}),
        ),
        (
            "library.collection.delete",
            json!({"id":"c"}),
            "store_collection_delete",
            json!({"id":"c"}),
        ),
    ] {
        let actual = call(name, params);
        assert_eq!(actual.command, command);
        assert_eq!(actual.args, args);
    }
}
#[test]
fn mutations_reject_unknown_fields_and_wrong_types_and_have_valid_specs() {
    for (name, params) in [
        (
            "library.source.update",
            json!({"id":"s","patch":[],"workspaceId":"one"}),
        ),
        (
            "library.source.trash",
            json!({"ids":["s"],"trashed":"false","workspaceId":"one"}),
        ),
        (
            "library.source.tag",
            json!({"ids":["s"],"add":[3],"workspaceId":"one"}),
        ),
        (
            "library.collection.update",
            json!({"id":"c","parentId":3,"workspaceId":"one"}),
        ),
        (
            "library.collection.create",
            json!({"name":"A","unknown":true,"workspaceId":"one"}),
        ),
        (
            "library.collection.setMembership",
            json!({"ids":[],"workspaceId":"one"}),
        ),
    ] {
        assert_eq!(
            prepare(name, params).unwrap_err().code,
            ErrorCode::InvalidParams
        );
    }
    desktop_catalogue().validate().unwrap();
}
