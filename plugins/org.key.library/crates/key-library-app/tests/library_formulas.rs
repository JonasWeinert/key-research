// The library's typed actions, moved with their commands from key-actions (whose tests these
// were): each is prepared against this package's manifest.
mod common;
use common::{ErrorCode, prepare};
use serde_json::json;

#[test]
fn formulas_preserve_explicit_data_defaults_and_existing_printer_inputs() {
    for (name, command, args) in [
        (
            "database.formula.catalog",
            "store_formula_catalog",
            json!({}),
        ),
        ("database.formula.status", "store_formula_status", json!({})),
        (
            "database.formula.evaluate",
            "store_formula_evaluate",
            json!({"formula":"{Score}"}),
        ),
        (
            "database.formula.evaluate",
            "store_formula_evaluate",
            json!({"formula":"{Score}","id":"s","properties":null}),
        ),
        (
            "database.formula.evaluate",
            "store_formula_evaluate",
            json!({"formula":"{Flag}","id":null,"properties":{"Flag":false,"Score":0,"missing":null,"nested":{"future":[true]}}}),
        ),
        (
            "database.formula.analyze",
            "store_formula_analyze",
            json!({"formula":"1"}),
        ),
        (
            "database.formula.analyze",
            "store_formula_analyze",
            json!({"formula":"1","name":null}),
        ),
        (
            "database.formula.analyze",
            "store_formula_analyze",
            json!({"formula":"1","name":"Score"}),
        ),
        (
            "database.formula.preview",
            "store_formula_preview",
            json!({"formula":"1"}),
        ),
        (
            "database.formula.preview",
            "store_formula_preview",
            json!({"formula":"1","ids":null,"limit":null}),
        ),
        (
            "database.formula.preview",
            "store_formula_preview",
            json!({"formula":"1","ids":[],"limit":0}),
        ),
        (
            "database.formula.preview",
            "store_formula_preview",
            json!({"formula":"1","ids":["b","a","b"],"limit":6}),
        ),
        (
            "database.formula.format",
            "store_formula_print",
            json!({"blocks":{"t":"op","op":"+","args":[{"t":"number","v":0},{"t":"field","name":"Score"}]}}),
        ),
        (
            "database.formula.format",
            "store_formula_print",
            json!({"blocks":null}),
        ),
        (
            "database.formula.format",
            "store_formula_print",
            json!({"blocks":false}),
        ),
        (
            "database.formula.prompt",
            "store_formula_prompt",
            json!({"description":"Double the score"}),
        ),
        (
            "database.formula.parseAnswer",
            "store_formula_from_answer",
            json!({"content":"{\"formula\":\"{Score} * 2\"}"}),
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
fn formula_envelopes_fail_closed_before_any_evaluation() {
    for (name, mut params) in [
        ("database.formula.catalog", json!({"hiddenState":true})),
        ("database.formula.evaluate", json!({})),
        ("database.formula.evaluate", json!({"formula":false})),
        ("database.formula.evaluate", json!({"formula":"1","id":3})),
        (
            "database.formula.evaluate",
            json!({"formula":"1","properties":[]}),
        ),
        (
            "database.formula.analyze",
            json!({"formula":"1","name":false}),
        ),
        ("database.formula.preview", json!({"formula":"1","ids":[3]})),
        ("database.formula.preview", json!({"formula":"1","limit":-1})),
        (
            "database.formula.preview",
            json!({"formula":"1","limit":1.5}),
        ),
        ("database.formula.format", json!({})),
        (
            "database.formula.format",
            json!({"blocks":null,"formula":"1"}),
        ),
        ("database.formula.prompt", json!({"description":null})),
        ("database.formula.parseAnswer", json!({"content":[]})),
    ] {
        params["workspaceId"] = json!("one");
        assert_eq!(
            prepare(name, params).unwrap_err().code,
            ErrorCode::InvalidParams,
            "{name}"
        );
    }
}
