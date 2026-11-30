use key_actions::{ErrorCode, prepare};
use serde_json::{Value, json};
fn params(mut args: Value) -> Value {
    args["workspaceId"] = json!("one");
    args
}
#[test]
fn runs_preserve_order_scope_flags_tokens_and_arbitrary_review_values() {
    for (name, command, args) in [
        (
            "library.fill.run.create",
            "store_fill_run_create",
            json!({"recipe":{}}),
        ),
        (
            "library.fill.run.create",
            "store_fill_run_create",
            json!({"recipe":{"rule":{}},"ids":["b","a","b"],"all":false,"collectionId":null,"again":false,"sample":false,"auto":true,"provider":"mock","model":null}),
        ),
        (
            "library.fill.run.create",
            "store_fill_run_create",
            json!({"recipe":{},"ids":null,"all":null,"collectionId":null,"again":null,"sample":null,"auto":null,"provider":null,"model":null}),
        ),
        (
            "library.fill.run.next",
            "store_fill_run_next",
            json!({"runId":"r"}),
        ),
        (
            "library.fill.run.next",
            "store_fill_run_next",
            json!({"runId":"r","max":0}),
        ),
        (
            "library.fill.run.answer",
            "store_fill_run_answer",
            json!({"runId":"r","sourceId":"s"}),
        ),
        (
            "library.fill.run.answer",
            "store_fill_run_answer",
            json!({"runId":"r","sourceId":"s","content":"{\"value\":false}","error":null,"tokensIn":-1,"tokensOut":0}),
        ),
        (
            "library.fill.run.status",
            "store_fill_run_status",
            json!({"runId":"r","status":"future-state"}),
        ),
        ("library.fill.run.list", "store_fill_runs", json!({})),
        (
            "library.fill.run.list",
            "store_fill_runs",
            json!({"limit":null}),
        ),
        (
            "library.fill.run.get",
            "store_fill_run",
            json!({"runId":"r","offset":0,"limit":0,"passages":false}),
        ),
        (
            "library.fill.run.get",
            "store_fill_run",
            json!({"runId":"r","offset":null,"limit":null,"passages":null}),
        ),
        (
            "library.fill.run.passages",
            "store_fill_run_passages",
            json!({"runId":"r","sourceId":"s"}),
        ),
        (
            "library.fill.run.review",
            "store_fill_review",
            json!({"runId":"r"}),
        ),
        (
            "library.fill.run.review",
            "store_fill_review",
            json!({"runId":"r","accept":null,"reject":[],"edits":null,"all":false}),
        ),
        (
            "library.fill.run.review",
            "store_fill_review",
            json!({"runId":"r","accept":["b","a","b"],"reject":["c"],"edits":{"a":false,"b":null,"c":[],"d":{"nested":0}},"all":true}),
        ),
        (
            "library.fill.run.undo",
            "store_fill_run_undo",
            json!({"runId":"r"}),
        ),
        (
            "library.fill.run.delete",
            "store_fill_run_delete",
            json!({"runId":"r"}),
        ),
    ] {
        let call = prepare(name, params(args.clone())).unwrap();
        assert_eq!(call.command, command);
        assert_eq!(call.args, args);
        assert_eq!(call.workspace_id, "one");
    }
}
#[test]
fn runs_reject_bad_envelopes_before_claiming_or_reviewing_work() {
    for (name, args) in [
        (
            "library.fill.run.create",
            json!({"recipe":{},"current":true}),
        ),
        (
            "library.fill.run.create",
            json!({"recipe":{"rule":{"formula":false}}}),
        ),
        (
            "library.fill.run.create",
            json!({"recipe":{},"provider":false}),
        ),
        ("library.fill.run.create", json!({"recipe":{},"sample":0})),
        ("library.fill.run.next", json!({"runId":"r","max":-1})),
        ("library.fill.run.next", json!({"runId":"r","max":0.5})),
        ("library.fill.run.answer", json!({"runId":"r"})),
        (
            "library.fill.run.answer",
            json!({"runId":"r","sourceId":"s","content":{}}),
        ),
        (
            "library.fill.run.answer",
            json!({"runId":"r","sourceId":"s","tokensIn":1.5}),
        ),
        (
            "library.fill.run.status",
            json!({"runId":"r","status":null}),
        ),
        ("library.fill.run.list", json!({"limit":-1})),
        ("library.fill.run.get", json!({"runId":"r","passages":1})),
        ("library.fill.run.get", json!({"runId":"r","offset":-1})),
        (
            "library.fill.run.passages",
            json!({"runId":"r","sourceId":null}),
        ),
        ("library.fill.run.review", json!({"runId":"r","accept":[3]})),
        ("library.fill.run.review", json!({"runId":"r","edits":[]})),
        ("library.fill.run.review", json!({"runId":"r","all":0})),
        ("library.fill.run.undo", json!({"runId":"r","force":true})),
        ("library.fill.run.delete", json!({})),
    ] {
        assert_eq!(
            prepare(name, params(args)).unwrap_err().code,
            ErrorCode::InvalidParams
        );
    }
}
#[test]
fn run_schemas_keep_reads_distinct_from_stored_mutations() {
    let catalogue = key_actions::desktop_catalogue();
    catalogue.validate().unwrap();
    let specs: Vec<_> = catalogue
        .actions
        .iter()
        .filter(|s| s.name.starts_with("library.fill.run."))
        .collect();
    assert_eq!(specs.len(), 10);
    for spec in specs {
        assert_eq!(spec.params["additionalProperties"], false);
        assert_eq!(spec.params["required"][0], "workspaceId");
        assert_eq!(
            spec.mutates,
            !matches!(
                spec.name.as_str(),
                "library.fill.run.list" | "library.fill.run.get" | "library.fill.run.passages"
            )
        );
    }
}
