mod common;
use common::rejected;
use key_actions::plugin_data::{CALLER_ARG, PLUGIN_CALLER, PluginCaller, needs_plugin_caller};
use key_actions::{ErrorCode, desktop_catalogue, is_destructive, prepare, prepare_as, register_table};
use serde_json::{Value, json};

fn caller() -> PluginCaller {
    PluginCaller::new("org.example.replications").unwrap()
}

fn with_workspace(mut params: Value) -> Value {
    params["workspaceId"] = json!("one");
    params
}

#[test]
fn a_plugins_own_data_runs_only_as_the_stamped_caller() {
    let cases = [
        ("plugin.data.declare", "store_plugin_data_declare", json!({"data":{"version":1}})),
        ("plugin.data.field.get", "store_plugin_field_get", json!({"item":{"kind":"source","id":"s1"},"field":"state"})),
        ("plugin.data.field.list", "store_plugin_field_list", json!({"item":{"kind":"source","id":"s1"}})),
        ("plugin.data.field.set", "store_plugin_field_set", json!({"item":{"kind":"source","id":"s1"},"field":"state","data":"failed","expectedRevision":0,"undoable":true})),
        ("plugin.data.field.set", "store_plugin_field_set", json!({"item":{"kind":"source","id":"s1"},"field":"state","data":null})),
        ("plugin.data.field.setMany", "store_plugin_field_set_many", json!({"writes":[{"item":{"kind":"source","id":"s1"},"field":"state","data":1}]})),
        ("plugin.data.field.delete", "store_plugin_field_delete", json!({"item":{"kind":"note","id":"n"},"field":"state","expectedRevision":2})),
        ("plugin.data.record.get", "store_plugin_record_get", json!({"collection":"studies","id":"a"})),
        ("plugin.data.record.put", "store_plugin_record_put", json!({"collection":"checks","item":{"kind":"source","id":"s1"},"data":{"ok":false}})),
        ("plugin.data.record.putMany", "store_plugin_record_put_many", json!({"writes":[{"collection":"studies","data":{}}],"undoable":false})),
        ("plugin.data.record.delete", "store_plugin_record_delete", json!({"collection":"studies","id":"a"})),
        ("plugin.data.record.list", "store_plugin_record_list", json!({"collection":"studies","itemId":null,"limit":10,"cursor":"a"})),
        ("plugin.data.query", "store_plugin_data_query", json!({"collection":null,"index":"byState","equals":["failed"]})),
        ("plugin.data.cache.clear", "store_plugin_cache_clear", json!({})),
    ];
    let mut seen = std::collections::BTreeSet::new();
    for (name, command, args) in cases {
        seen.insert(name);
        assert!(needs_plugin_caller(name), "{name}");
        // Without a caller the call fails; the client cannot name one either.
        let error = prepare(name, with_workspace(args.clone())).unwrap_err();
        assert_eq!(error.code, ErrorCode::InvalidParams, "{name}");
        assert!(error.message.contains("runs as a plugin"), "{name}");
        let mut forged = with_workspace(args.clone());
        forged[CALLER_ARG] = json!("org.key.kernel");
        assert_eq!(prepare_as(name, forged, Some(&caller())).unwrap_err().code, ErrorCode::InvalidParams, "{name}");
        let mut forged = with_workspace(args.clone());
        forged["plugin"] = json!("org.other.plugin");
        assert_eq!(prepare_as(name, forged, Some(&caller())).unwrap_err().code, ErrorCode::InvalidParams, "{name}");
        // With the stamped caller, the original JSON reaches the command plus callerPlugin.
        let call = prepare_as(name, with_workspace(args.clone()), Some(&caller())).unwrap();
        let mut expected = args.clone();
        expected[CALLER_ARG] = json!("org.example.replications");
        assert_eq!((call.workspace_id.as_str(), call.command, &call.args), ("one", command, &expected), "{name}");
    }
    assert_eq!(seen.len(), PLUGIN_CALLER.len());
    assert_eq!(register_table().plugin_caller, PLUGIN_CALLER.to_vec());
    // Stamped ids are checked.
    assert!(PluginCaller::new("Org.Example").is_err());
    assert!(PluginCaller::new("single").is_err());
}

#[test]
fn the_users_view_names_the_plugin_as_a_target_and_ignores_a_caller() {
    for (name, command, args) in [
        ("plugin.data.list", "store_plugin_data_list", json!({})),
        ("plugin.data.uninstall", "store_plugin_data_uninstall", json!({"plugin":"org.example.replications","choice":"keep"})),
        ("plugin.data.uninstall", "store_plugin_data_uninstall", json!({"plugin":"org.example.replications","choice":"exportThenDelete"})),
        ("plugin.data.delete", "store_plugin_data_delete", json!({"plugin":"org.example.replications"})),
        ("plugin.data.export", "store_plugin_data_export", json!({"plugins":["org.example.replications"],"itemIds":["s1"]})),
        ("plugin.data.export", "store_plugin_data_export", json!({})),
        ("plugin.data.import", "store_plugin_data_import", json!({"bundle":{"format":"key.pluginData"},"itemIds":{"a":"b"}})),
        ("plugin.data.columns", "store_plugin_columns", json!({})),
        ("plugin.data.columnValues", "store_plugin_column_values", json!({"ids":["s1"],"keys":["org.example.replications#state"]})),
        ("plugin.data.upgrade.step", "store_plugin_data_upgrade_step", json!({"plugin":null,"limit":200})),
        ("plugin.data.sweep", "store_plugin_data_sweep", json!({})),
    ] {
        assert!(!needs_plugin_caller(name));
        let call = prepare(name, with_workspace(args.clone())).unwrap();
        assert_eq!((call.command, &call.args), (command, &args), "{name}");
        // A caller stamped on a target action changes nothing.
        assert_eq!(prepare_as(name, with_workspace(args.clone()), Some(&caller())).unwrap().args, args, "{name}");
    }
    rejected(&[
        ("plugin.data.uninstall", json!({"plugin":"org.example.replications","choice":"delete"})),
        ("plugin.data.uninstall", json!({"plugin":"Not A Plugin","choice":"keep"})),
        ("plugin.data.delete", json!({})),
        ("plugin.data.export", json!({"path":"/tmp/x.json"})),
        ("plugin.data.columnValues", json!({"ids":["s1"]})),
    ]);
}

#[test]
fn only_deleting_a_plugins_data_is_destructive_and_every_action_is_typed() {
    assert!(is_destructive("plugin.data.delete"));
    for name in ["plugin.data.uninstall", "plugin.data.cache.clear", "plugin.data.record.delete", "plugin.data.field.delete", "plugin.data.import"] {
        assert!(!is_destructive(name), "{name}");
    }
    let catalogue = desktop_catalogue();
    let specs: Vec<_> = catalogue.actions.iter().filter(|s| s.name.starts_with("plugin.data.")).collect();
    assert_eq!(specs.len(), 22);
    for spec in specs {
        assert_eq!(spec.params["additionalProperties"], json!(false), "{}", spec.name);
        assert!(spec.params["required"].as_array().unwrap().contains(&json!("workspaceId")), "{}", spec.name);
        // A plugin's own actions take an optional plugin, which only clients name (every action
        // is exposed, 2026-12-04); a plugin calling them runs as itself.
        if needs_plugin_caller(&spec.name) {
            assert!(!spec.params["required"].as_array().unwrap().contains(&json!("plugin")), "{}", spec.name);
            assert!(spec.description.contains("A plugin calling it acts on its own data"), "{}", spec.name);
        }
    }
}
