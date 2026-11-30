mod actions;
use actions::{ErrorCode, prepare};
use serde_json::{Value, json};
fn params(mut args: Value) -> Value {
    args["workspaceId"] = json!("one");
    args
}
#[test]
fn runs_preserve_order_scope_flags_tokens_and_arbitrary_review_values() {
    for (name, command, args) in [
        (
            "fill.run.create",
            "store_fill_run_create",
            json!({"recipe":{}}),
        ),
        (
            "fill.run.create",
            "store_fill_run_create",
            json!({"recipe":{"rule":{}},"ids":["b","a","b"],"all":false,"collectionId":null,"again":false,"sample":false,"auto":true,"provider":"mock","model":null}),
        ),
        (
            "fill.run.create",
            "store_fill_run_create",
            json!({"recipe":{},"ids":null,"all":null,"collectionId":null,"again":null,"sample":null,"auto":null,"provider":null,"model":null}),
        ),
        (
            "fill.run.next",
            "store_fill_run_next",
            json!({"runId":"r"}),
        ),
        (
            "fill.run.next",
            "store_fill_run_next",
            json!({"runId":"r","max":0}),
        ),
        (
            "fill.run.answer",
            "store_fill_run_answer",
            json!({"runId":"r","sourceId":"s"}),
        ),
        (
            "fill.run.answer",
            "store_fill_run_answer",
            json!({"runId":"r","sourceId":"s","content":"{\"value\":false}","error":null,"tokensIn":-1,"tokensOut":0}),
        ),
        (
            "fill.run.status",
            "store_fill_run_status",
            json!({"runId":"r","status":"future-state"}),
        ),
        ("fill.run.list", "store_fill_runs", json!({})),
        (
            "fill.run.list",
            "store_fill_runs",
            json!({"limit":null}),
        ),
        (
            "fill.run.get",
            "store_fill_run",
            json!({"runId":"r","offset":0,"limit":0,"passages":false}),
        ),
        (
            "fill.run.get",
            "store_fill_run",
            json!({"runId":"r","offset":null,"limit":null,"passages":null}),
        ),
        (
            "fill.run.passages",
            "store_fill_run_passages",
            json!({"runId":"r","sourceId":"s"}),
        ),
        (
            "fill.run.review",
            "store_fill_review",
            json!({"runId":"r"}),
        ),
        (
            "fill.run.review",
            "store_fill_review",
            json!({"runId":"r","accept":null,"reject":[],"edits":null,"all":false}),
        ),
        (
            "fill.run.review",
            "store_fill_review",
            json!({"runId":"r","accept":["b","a","b"],"reject":["c"],"edits":{"a":false,"b":null,"c":[],"d":{"nested":0}},"all":true}),
        ),
        (
            "fill.run.undo",
            "store_fill_run_undo",
            json!({"runId":"r"}),
        ),
        (
            "fill.run.delete",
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
            "fill.run.create",
            json!({"recipe":{},"current":true}),
        ),
        (
            "fill.run.create",
            json!({"recipe":{"rule":{"formula":false}}}),
        ),
        (
            "fill.run.create",
            json!({"recipe":{},"provider":false}),
        ),
        ("fill.run.create", json!({"recipe":{},"sample":0})),
        ("fill.run.next", json!({"runId":"r","max":-1})),
        ("fill.run.next", json!({"runId":"r","max":0.5})),
        ("fill.run.answer", json!({"runId":"r"})),
        (
            "fill.run.answer",
            json!({"runId":"r","sourceId":"s","content":{}}),
        ),
        (
            "fill.run.answer",
            json!({"runId":"r","sourceId":"s","tokensIn":1.5}),
        ),
        (
            "fill.run.status",
            json!({"runId":"r","status":null}),
        ),
        ("fill.run.list", json!({"limit":-1})),
        ("fill.run.get", json!({"runId":"r","passages":1})),
        ("fill.run.get", json!({"runId":"r","offset":-1})),
        (
            "fill.run.passages",
            json!({"runId":"r","sourceId":null}),
        ),
        ("fill.run.review", json!({"runId":"r","accept":[3]})),
        ("fill.run.review", json!({"runId":"r","edits":[]})),
        ("fill.run.review", json!({"runId":"r","all":0})),
        ("fill.run.undo", json!({"runId":"r","force":true})),
        ("fill.run.delete", json!({})),
    ] {
        assert_eq!(
            prepare(name, params(args)).unwrap_err().code,
            ErrorCode::InvalidParams
        );
    }
}
#[test]
fn run_schemas_keep_reads_distinct_from_stored_mutations() {
    let catalogue = actions::desktop_catalogue();
    catalogue.validate().unwrap();
    let specs: Vec<_> = catalogue
        .actions
        .iter()
        .filter(|s| s.name.starts_with("fill.run."))
        .collect();
    assert_eq!(specs.len(), 10);
    for spec in specs {
        assert_eq!(spec.params["additionalProperties"], false);
        assert_eq!(spec.params["required"][0], "workspaceId");
        assert_eq!(
            spec.mutates,
            !matches!(
                spec.name.as_str(),
                "fill.run.list" | "fill.run.get" | "fill.run.passages"
            )
        );
    }
}
