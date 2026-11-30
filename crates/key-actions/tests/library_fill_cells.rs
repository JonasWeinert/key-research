use key_actions::{ErrorCode, prepare};
use serde_json::{Value, json};
fn params(mut args: Value) -> Value {
    args["workspaceId"] = json!("one");
    args
}
#[test]
fn cells_preserve_optional_filters_false_and_negative_settle_clamping_inputs() {
    for (name, command, args) in [
        (
            "library.fill.autoCandidates",
            "store_fill_auto_candidates",
            json!({}),
        ),
        (
            "library.fill.autoCandidates",
            "store_fill_auto_candidates",
            json!({"limit":0,"settleMs":-5}),
        ),
        (
            "library.fill.autoCandidates",
            "store_fill_auto_candidates",
            json!({"limit":null,"settleMs":null}),
        ),
        ("library.fill.sync", "store_fill_sync", json!({})),
        ("library.fill.marks", "store_fill_marks", json!({})),
        (
            "library.fill.sourceCells",
            "store_fill_source_cells",
            json!({"id":"s"}),
        ),
        (
            "library.fill.cell.get",
            "store_fill_cell",
            json!({"id":"s","property":"Flag"}),
        ),
        (
            "library.fill.cell.keep",
            "store_fill_cell_keep",
            json!({"id":"s","property":"Flag"}),
        ),
        (
            "library.fill.cell.useAnswer",
            "store_fill_cell_use_answer",
            json!({"id":"s","property":"Flag"}),
        ),
        (
            "library.fill.againIds",
            "store_fill_again_ids",
            json!({"recipeId":"r"}),
        ),
        (
            "library.fill.againIds",
            "store_fill_again_ids",
            json!({"recipeId":"r","ids":[],"includeEdited":false}),
        ),
        (
            "library.fill.againIds",
            "store_fill_again_ids",
            json!({"recipeId":"r","ids":["b","a","b"],"includeEdited":true}),
        ),
        (
            "library.fill.againIds",
            "store_fill_again_ids",
            json!({"recipeId":"r","ids":null,"includeEdited":null}),
        ),
    ] {
        let call = prepare(name, params(args.clone())).unwrap();
        assert_eq!(call.workspace_id, "one");
        assert_eq!(call.command, command);
        assert_eq!(call.args, args);
    }
}
#[test]
fn cells_reject_bad_filters_and_hidden_current_scope() {
    for (name, args) in [
        ("library.fill.autoCandidates", json!({"limit":-1})),
        ("library.fill.autoCandidates", json!({"settleMs":1.5})),
        ("library.fill.sync", json!({"all":true})),
        ("library.fill.marks", json!({"ids":[]})),
        ("library.fill.sourceCells", json!({"id":null})),
        ("library.fill.cell.get", json!({"id":"s"})),
        ("library.fill.cell.keep", json!({"id":"s","property":1})),
        (
            "library.fill.cell.useAnswer",
            json!({"id":"s","property":"Flag","value":false}),
        ),
        ("library.fill.againIds", json!({"recipeId":"r","ids":[3]})),
        (
            "library.fill.againIds",
            json!({"recipeId":"r","includeEdited":0}),
        ),
    ] {
        assert_eq!(
            prepare(name, params(args)).unwrap_err().code,
            ErrorCode::InvalidParams
        );
    }
}
#[test]
fn cell_schemas_disclose_sync_mutations_and_count_result() {
    let catalogue = key_actions::desktop_catalogue();
    catalogue.validate().unwrap();
    for name in [
        "library.fill.autoCandidates",
        "library.fill.sync",
        "library.fill.marks",
        "library.fill.sourceCells",
        "library.fill.cell.get",
        "library.fill.cell.keep",
        "library.fill.cell.useAnswer",
        "library.fill.againIds",
    ] {
        let spec = catalogue.actions.iter().find(|s| s.name == name).unwrap();
        assert!(spec.mutates);
        assert_eq!(spec.params["additionalProperties"], false);
    }
    assert_eq!(
        catalogue
            .actions
            .iter()
            .find(|s| s.name == "library.fill.sync")
            .unwrap()
            .result["type"],
        "integer"
    );
}
