use key_actions::{ErrorCode, desktop_catalogue, prepare};
use serde_json::{Value, json};
fn call(name: &str, mut params: Value) -> key_actions::PreparedCall {
    params["workspaceId"] = json!("one");
    prepare(name, params).unwrap()
}
#[test]
fn notes_keep_bodies_verbatim_and_preserve_create_update_and_source_defaults() {
    for body in [
        "",
        "\n",
        "# Heading\n\nBody with  double spaces\n",
        "{\"type\":\"doc\",\"content\":[]}",
        "é 🦀 \\cite{x}\r\n",
    ] {
        let saved = call("library.note.save", json!({"body":body}));
        assert_eq!(saved.command, "store_note_save");
        assert_eq!(saved.args, json!({"body":body}));
        let updated = call(
            "library.note.save",
            json!({"id":"note","sourceId":"s","title":"","body":body}),
        );
        assert_eq!(
            updated.args,
            json!({"id":"note","sourceId":"s","title":"","body":body})
        );
    }
    assert_eq!(
        call(
            "library.note.save",
            json!({"id":null,"sourceId":null,"title":null,"body":""})
        )
        .args,
        json!({"body":""})
    );
    assert_eq!(call("library.note.list", json!({})).args, json!({}));
    assert_eq!(
        call("library.note.list", json!({"sourceId":null})).args,
        json!({})
    );
    assert_eq!(
        call("library.note.list", json!({"sourceId":"s"})).args,
        json!({"sourceId":"s"})
    );
}
#[test]
fn notes_route_reads_metadata_and_undoable_delete_without_changing_payloads() {
    let patch =
        json!({"fields":{"year":null},"properties":{"flag":false},"appearance":{"icon":"🌱"}});
    let meta = call("library.note.metadata", json!({"id":"n","patch":patch}));
    assert_eq!(meta.command, "store_note_meta");
    assert_eq!(meta.args, json!({"id":"n","patch":patch}));
    for (name, command) in [
        ("library.note.get", "store_note"),
        ("library.note.delete", "store_note_delete"),
    ] {
        let actual = call(name, json!({"id":"n"}));
        assert_eq!(actual.command, command);
        assert_eq!(actual.args, json!({"id":"n"}));
    }
}
#[test]
fn notes_reject_invalid_bodies_and_untyped_envelope_fields() {
    for params in [
        json!({}),
        json!({"body":null}),
        json!({"body":[]}),
        json!({"body":"x","sourceId":false}),
        json!({"body":"x","byHand":true}),
    ] {
        let mut params = params;
        params["workspaceId"] = json!("one");
        assert_eq!(
            prepare("library.note.save", params).unwrap_err().code,
            ErrorCode::InvalidParams
        );
    }
    desktop_catalogue().validate().unwrap();
}
