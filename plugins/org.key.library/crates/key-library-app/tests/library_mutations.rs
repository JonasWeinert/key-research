// The library's typed actions, moved with their commands from key-actions (whose tests these
// were): each is prepared against this package's manifest.
mod common;
use common::{ErrorCode, prepare};
use serde_json::{Value, json};

fn call(name: &str, params: Value) -> common::Prepared {
    let mut params = params;
    params["workspaceId"] = json!("one");
    prepare(name, params).unwrap()
}

#[test]
fn mutations_preserve_false_and_manual_edit_flags_and_open_patch_values() {
    let patch = json!({"title":"", "year":null, "properties":{"custom":{"value":[1,2]}}});
    let update = call("library.source.update", json!({"ids":["s"],"edit":{"patch":patch,"byHand":true}}));
    assert_eq!(update.command, "store_edit");
    assert_eq!(update.args["ids"], json!(["s"]));
    assert_eq!(update.args["edit"], json!({"patch":patch,"byHand":true}));
    assert_eq!(call("library.source.update", json!({"ids":["s"],"edit":{"byHand":false}})).command, "store_edit");
}

#[test]
fn mutations_reject_unknown_fields_and_wrong_types() {
    assert_eq!(
        prepare("library.source.update", json!({"ids":["s"],"edit":{"patch":[]},"workspaceId":"one"})).map(|_| ()).unwrap_err().code,
        ErrorCode::InvalidParams
    );
}
