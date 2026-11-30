use key_actions::{ErrorCode, prepare};
use serde_json::{Value, json};
fn params(mut args: Value) -> Value {
    args["workspaceId"] = json!("one");
    args
}
#[test]
fn records_preserve_scope_defaults_bodies_properties_and_revision_fences() {
    for (name, command, args) in [
        ("library.record.get", "workspace_record", json!({"id":"r"})),
        ("library.record.list", "workspace_records", json!({})),
        (
            "library.record.list",
            "workspace_records",
            json!({"projectId":null,"query":null,"limit":null,"offset":null}),
        ),
        (
            "library.record.list",
            "workspace_records",
            json!({"projectId":"p","query":"  α \"quoted\" %_  ","limit":0,"offset":0}),
        ),
        (
            "library.record.list",
            "workspace_records",
            json!({"projectId":"","query":"","limit":501,"offset":2}),
        ),
        (
            "library.record.save",
            "workspace_save_record",
            json!({"kind":"page","title":"  Title  ","properties":{"x":false,"value":null,"ordered":[3,1,3]},"body":"# Body\n\nText\n"}),
        ),
        (
            "library.record.save",
            "workspace_save_record",
            json!({"id":null,"kind":"note","title":"Title","properties":{},"body":"","expectedRevision":null}),
        ),
        (
            "library.record.save",
            "workspace_save_record",
            json!({"id":"r","kind":"future-kind","title":"Title","properties":{},"body":"Text","expectedRevision":-1}),
        ),
    ] {
        let call = prepare(name, params(args.clone())).unwrap();
        assert_eq!(call.workspace_id, "one");
        assert_eq!(call.command, command);
        assert_eq!(call.args, args);
    }
}
#[test]
fn records_reject_invalid_envelopes_before_host_dispatch() {
    for (name, args) in [
        ("library.record.get", json!({})),
        ("library.record.get", json!({"id":null})),
        ("library.record.list", json!({"kind":"page"})),
        ("library.record.list", json!({"projectId":1})),
        ("library.record.list", json!({"query":false})),
        ("library.record.list", json!({"limit":-1})),
        ("library.record.list", json!({"offset":0.5})),
        (
            "library.record.save",
            json!({"kind":"page","title":"Title","properties":{}}),
        ),
        (
            "library.record.save",
            json!({"kind":"page","title":"Title","properties":null,"body":""}),
        ),
        (
            "library.record.save",
            json!({"kind":"page","title":"Title","properties":[],"body":""}),
        ),
        (
            "library.record.save",
            json!({"kind":"page","title":"Title","properties":{},"body":null}),
        ),
        (
            "library.record.save",
            json!({"kind":"page","title":"Title","properties":{},"body":"","expectedRevision":1.5}),
        ),
        (
            "library.record.save",
            json!({"kind":"page","title":"Title","properties":{},"body":"","projectId":"p"}),
        ),
    ] {
        assert_eq!(
            prepare(name, params(args)).unwrap_err().code,
            ErrorCode::InvalidParams
        );
    }
}
#[test]
fn record_schemas_expose_revision_fences_and_do_not_claim_record_reads_mutate() {
    let catalogue = key_actions::desktop_catalogue();
    catalogue.validate().unwrap();
    let specs: Vec<_> = catalogue
        .actions
        .iter()
        .filter(|s| s.name.starts_with("library.record."))
        .collect();
    assert_eq!(specs.len(), 3);
    for spec in specs {
        assert_eq!(spec.mutates, spec.name == "library.record.save");
        assert_eq!(spec.params["additionalProperties"], false);
        assert_eq!(spec.params["required"][0], "workspaceId");
        if spec.name == "library.record.save" {
            assert_eq!(
                spec.params["properties"]["expectedRevision"]["type"],
                json!(["integer", "null"])
            );
        }
    }
}
