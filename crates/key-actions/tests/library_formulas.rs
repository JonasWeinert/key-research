use key_actions::{ErrorCode, prepare};
use serde_json::json;

#[test]
fn formulas_preserve_explicit_data_defaults_and_existing_printer_inputs() {
    for (name, command, args) in [
        (
            "library.formula.catalog",
            "store_formula_catalog",
            json!({}),
        ),
        ("library.formula.status", "store_formula_status", json!({})),
        (
            "library.formula.evaluate",
            "store_formula_evaluate",
            json!({"formula":"{Score}"}),
        ),
        (
            "library.formula.evaluate",
            "store_formula_evaluate",
            json!({"formula":"{Score}","id":"s","properties":null}),
        ),
        (
            "library.formula.evaluate",
            "store_formula_evaluate",
            json!({"formula":"{Flag}","id":null,"properties":{"Flag":false,"Score":0,"missing":null,"nested":{"future":[true]}}}),
        ),
        (
            "library.formula.analyze",
            "store_formula_analyze",
            json!({"formula":"1"}),
        ),
        (
            "library.formula.analyze",
            "store_formula_analyze",
            json!({"formula":"1","name":null}),
        ),
        (
            "library.formula.analyze",
            "store_formula_analyze",
            json!({"formula":"1","name":"Score"}),
        ),
        (
            "library.formula.preview",
            "store_formula_preview",
            json!({"formula":"1"}),
        ),
        (
            "library.formula.preview",
            "store_formula_preview",
            json!({"formula":"1","ids":null,"limit":null}),
        ),
        (
            "library.formula.preview",
            "store_formula_preview",
            json!({"formula":"1","ids":[],"limit":0}),
        ),
        (
            "library.formula.preview",
            "store_formula_preview",
            json!({"formula":"1","ids":["b","a","b"],"limit":6}),
        ),
        (
            "library.formula.print",
            "store_formula_print",
            json!({"blocks":{"t":"op","op":"+","args":[{"t":"number","v":0},{"t":"field","name":"Score"}]}}),
        ),
        (
            "library.formula.print",
            "store_formula_print",
            json!({"blocks":null}),
        ),
        (
            "library.formula.print",
            "store_formula_print",
            json!({"blocks":false}),
        ),
        (
            "library.formula.prompt",
            "store_formula_prompt",
            json!({"description":"Double the score"}),
        ),
        (
            "library.formula.fromAnswer",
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
        ("library.formula.catalog", json!({"hiddenState":true})),
        ("library.formula.evaluate", json!({})),
        ("library.formula.evaluate", json!({"formula":false})),
        ("library.formula.evaluate", json!({"formula":"1","id":3})),
        (
            "library.formula.evaluate",
            json!({"formula":"1","properties":[]}),
        ),
        (
            "library.formula.analyze",
            json!({"formula":"1","name":false}),
        ),
        ("library.formula.preview", json!({"formula":"1","ids":[3]})),
        ("library.formula.preview", json!({"formula":"1","limit":-1})),
        (
            "library.formula.preview",
            json!({"formula":"1","limit":1.5}),
        ),
        ("library.formula.print", json!({})),
        (
            "library.formula.print",
            json!({"blocks":null,"formula":"1"}),
        ),
        ("library.formula.prompt", json!({"description":null})),
        ("library.formula.fromAnswer", json!({"content":[]})),
    ] {
        params["workspaceId"] = json!("one");
        assert_eq!(
            prepare(name, params).unwrap_err().code,
            ErrorCode::InvalidParams,
            "{name}"
        );
    }
}
