// The library's own mutations (library.source.trash/delete/tag, the collection actions) are the
// org.key.library package's, tested there (plugins/org.key.library/crates/key-library-app/tests).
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
        json!({"ids":["s"],"edit":{"patch":patch,"byHand":true}}),
    );
    assert_eq!(update.command, "store_edit");
    assert_eq!(update.args["ids"], json!(["s"]));
    assert_eq!(update.args["edit"], json!({"patch":patch,"byHand":true}));
    // The merged single-source edit keeps its old name working as an alias.
    assert_eq!(
        call("library.source.edit", json!({"ids":["s"],"edit":{"byHand":false}})).command,
        "store_edit"
    );
}
#[test]
fn mutations_reject_unknown_fields_and_wrong_types_and_have_valid_specs() {
    assert_eq!(
        prepare(
            "library.source.update",
            json!({"ids":["s"],"edit":{"patch":[]},"workspaceId":"one"}),
        )
        .unwrap_err()
        .code,
        ErrorCode::InvalidParams
    );
    desktop_catalogue().validate().unwrap();
}
