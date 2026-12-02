//! org.key.search's typed actions as its host commands, checked against its manifest (moved
//! from key-actions with the actions: `library_analysis.rs`, `library_control.rs` and the
//! search everywhere's cases of `library_inbox.rs`).
use key_plugin::{PrepareError, Prepared, prepare};
use serde_json::{Value, json};

fn call(name: &str, mut params: Value) -> Prepared {
    params["workspaceId"] = json!("one");
    prepare(&[key_search::plugin()], name, params).unwrap().unwrap()
}

fn refused(name: &str, mut params: Value) {
    if params.get("workspaceId").is_none() {
        params["workspaceId"] = json!("one");
    }
    assert!(matches!(prepare(&[key_search::plugin()], name, params.clone()), Some(Err(PrepareError::Invalid(_)))), "{name} {params}");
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
        let call = call("search.analysis.options", args.clone());
        assert_eq!((call.workspace_id.as_str(), call.command, &call.args), ("one", "store_analysis_options", &args));
    }
    for (name, command) in [("search.analysis.get", "store_analysis"), ("search.analysis.markdown", "store_markdown"), ("search.analysis.rerun", "store_reanalyze")] {
        let args = json!({"id":"explicit source"});
        let call = call(name, args.clone());
        assert_eq!((call.command, &call.args), (command, &args));
    }
    for args in [json!({"layoutModel":1}), json!({"layoutModel":"false"}), json!({"reanalyzeOutdated":[]}), json!({"current":true}), json!({"id":"s"})] {
        refused("search.analysis.options", args);
    }
    for name in ["search.analysis.get", "search.analysis.markdown", "search.analysis.rerun"] {
        for args in [json!({}), json!({"id":null}), json!({"id":1}), json!({"id":"s","hash":"h"}), json!({"ids":["s"]})] {
            refused(name, args);
        }
    }
}

#[test]
fn indexing_actions_preserve_operations_empty_ids_and_priority_reasons() {
    let status = call("search.index.status", json!({}));
    assert_eq!((status.command, &status.args), ("search_index_status", &json!({})));
    let run = call("search.index.run", json!({}));
    assert_eq!(run.command, "search_index_run");
    for action in ["pause", "resume", "retry_failed", "retry", "reindex"] {
        for ids in [None, Some(json!([])), Some(json!(["b", "a", "b"]))] {
            let mut args = json!({"action":action});
            if let Some(ids) = ids {
                args["ids"] = ids;
            }
            let p = call("search.index.control", args.clone());
            assert_eq!((p.command, &p.args), ("store_index_control", &args));
        }
    }
    for reason in ["visible", "selected", "opened"] {
        let args = json!({"ids":["b","a"],"reason":reason});
        let p = call("search.index.prioritize", args.clone());
        assert_eq!((p.command, &p.args), ("store_index_priority", &args));
    }
    refused("search.index.control", json!({"action":"stop"}));
    refused("search.index.control", json!({"action":"retry","ids":[3]}));
    refused("search.index.prioritize", json!({"ids":[],"reason":"current"}));
    refused("search.index.status", json!({"background":true}));
}

#[test]
fn search_everywhere_keeps_each_callers_exact_shape() {
    for args in [
        json!({"text":"sleep","kinds":null,"titlesOnly":false,"limit":null,"filters":[],"phase":"titles"}),
        json!({"text":"sleep","kinds":["note"],"titlesOnly":true,"limit":4,"filters":[]}),
        json!({"text":"","counted":true,"limit":30,"filters":[{"field":"tag","op":"is","value":"x"}],"item":null,"show":[]}),
        json!({"text":"x","counted":true,"limit":10,"filters":[],"item":{"kind":"note","id":"n","label":"Note"},"show":["source"],"phase":"titles"}),
        json!({"text":"row","kinds":["record"],"phase":"titles","limit":60}),
        json!({}),
    ] {
        let p = call("library.find", args.clone());
        assert_eq!((p.command, &p.args), ("store_find", &args));
    }
    for args in [json!({"text":"x","query":"x"}), json!({"text":"x","limit":-1}), json!({"text":"x","$supersede":"find"}), json!({"kinds":"note"}), json!({"workspaceId":"all"})] {
        refused("library.find", args);
    }
}

#[test]
fn specs_mark_writes_and_keep_reports_read_only() {
    let specs = key_search::plugin().specs();
    assert_eq!(specs.len(), 9);
    for spec in &specs {
        let name = spec["name"].as_str().unwrap();
        assert_eq!(spec["params"]["additionalProperties"], false, "{name}");
        assert_eq!(spec["params"]["required"][0], "workspaceId", "{name}");
        let writes = matches!(name, "search.analysis.options" | "search.analysis.rerun" | "search.index.control" | "search.index.prioritize");
        assert_eq!(spec["mutates"], writes, "{name}");
    }
}
