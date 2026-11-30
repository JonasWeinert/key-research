use key_actions::{ErrorCode, prepare};
use serde_json::{Value, json};
fn params(mut args: Value) -> Value {
    args["workspaceId"] = json!("one");
    args
}
#[test]
fn analysis_retains_flag_omission_null_false_true_and_explicit_source_ids() {
    for args in [
        json!({}),
        json!({"layoutModel":null,"reanalyzeOutdated":null}),
        json!({"layoutModel":false,"reanalyzeOutdated":false}),
        json!({"layoutModel":true,"reanalyzeOutdated":true}),
        json!({"layoutModel":false,"reanalyzeOutdated":true}),
    ] {
        let call = prepare("search.analysis.options", params(args.clone())).unwrap();
        assert_eq!(call.workspace_id, "one");
        assert_eq!(call.command, "store_analysis_options");
        assert_eq!(call.args, args);
    }
    for (name, command) in [
        ("search.analysis.get", "store_analysis"),
        ("search.analysis.markdown", "store_markdown"),
        ("search.analysis.rerun", "store_reanalyze"),
    ] {
        let args = json!({"id":"explicit source"});
        let call = prepare(name, params(args.clone())).unwrap();
        assert_eq!(call.workspace_id, "one");
        assert_eq!(call.command, command);
        assert_eq!(call.args, args);
    }
}
#[test]
fn analysis_rejects_implicit_targets_unknown_flags_and_nonboolean_options() {
    for args in [
        json!({"layoutModel":1}),
        json!({"layoutModel":"false"}),
        json!({"reanalyzeOutdated":[]}),
        json!({"current":true}),
        json!({"id":"s"}),
    ] {
        assert_eq!(
            prepare("search.analysis.options", params(args))
                .unwrap_err()
                .code,
            ErrorCode::InvalidParams
        );
    }
    for name in [
        "search.analysis.get",
        "search.analysis.markdown",
        "search.analysis.rerun",
    ] {
        for args in [
            json!({}),
            json!({"id":null}),
            json!({"id":1}),
            json!({"id":"s","hash":"h"}),
            json!({"ids":["s"]}),
        ] {
            assert_eq!(
                prepare(name, params(args)).unwrap_err().code,
                ErrorCode::InvalidParams
            );
        }
    }
}
#[test]
fn analysis_specs_mark_optional_writes_and_preserve_read_only_reports() {
    let catalogue = key_actions::desktop_catalogue();
    catalogue.validate().unwrap();
    let names = [
        "search.analysis.options",
        "search.analysis.get",
        "search.analysis.markdown",
        "search.analysis.rerun",
    ];
    for name in names {
        let spec = catalogue.actions.iter().find(|s| s.name == name).unwrap();
        assert_eq!(spec.params["additionalProperties"], false);
        assert_eq!(spec.params["required"][0], "workspaceId");
        assert_eq!(
            spec.mutates,
            matches!(
                name,
                "search.analysis.options" | "search.analysis.rerun"
            )
        );
    }
}
