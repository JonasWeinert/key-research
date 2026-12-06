//! org.key.rules' actions prepare its commands, and the commands run in the package.
use key_plugin::{Host, Plugins, Store};
use serde_json::{Value, json};

fn plugins() -> (tempfile::TempDir, Store, Plugins) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let plugins = Plugins::new(vec![key_rules::plugin()], Host::new(store.clone()));
    (dir, store, plugins)
}

#[test]
fn rules_actions_prepare_their_commands_and_fix_sources_now_and_later() {
    let (_dir, store, plugins) = plugins();
    let rule = json!({"name": "Journal", "field": "containerTitle", "op": "replace", "from": "J. Econ.", "to": "Journal of Economics"});
    for (name, params, command) in [
        ("rules.list", json!({}), "store_rules"),
        ("rules.save", json!({"rule": rule}), "store_rule_save"),
        ("rules.delete", json!({"id": "r"}), "store_rule_delete"),
        ("rules.preview", json!({"rule": rule, "limit": 5}), "store_rule_preview"),
        ("rules.apply", json!({"ids": null}), "store_rules_apply"),
        ("rules.abbreviations.list", json!({}), "store_abbreviations"),
        ("rules.abbreviations.save", json!({"kind": "journal", "full": "Nature", "short": "Nat."}), "store_abbreviation_save"),
        ("rules.abbreviations.delete", json!({"id": "a"}), "store_abbreviation_delete"),
        ("rules.abbreviations.learn", json!({}), "store_abbreviations_learn"),
    ] {
        let mut params = params;
        params["workspaceId"] = json!("one");
        let call = plugins.prepare(name, params).unwrap_or_else(|| panic!("{name}")).unwrap_or_else(|e| panic!("{name}: {e:?}"));
        assert_eq!(call.command, command, "{name}");
    }
    assert!(plugins.prepare("rules.save", json!({"workspaceId": "one"})).unwrap().is_err());
    let run = |command: &str, args: Value| plugins.dispatch(command, &args).expect(command).unwrap_or_else(|e| panic!("{command}: {e}"));
    let mut fields = serde_json::Map::new();
    fields.insert("title".into(), json!("Old"));
    fields.insert("containerTitle".into(), json!("J. Econ."));
    let old = store.insert_source(key_store::SourceInput { kind: "reference".into(), fields, ..Default::default() }).unwrap().id;
    let saved = run("store_rule_save", json!({"rule": rule}));
    assert_eq!(run("store_rules", json!({}))[0]["id"], saved["id"]);
    assert_eq!(run("store_rule_preview", json!({"rule": rule}))["count"], 1);
    let applied = run("store_rules_apply", json!({}));
    assert_eq!((applied["checkpoint"]["pinned"].as_bool(), applied["operation"]["affected"].as_u64()), (Some(true), Some(1)));
    assert_eq!(store.source(&old).unwrap().unwrap().field("containerTitle"), Some("Journal of Economics"));
    let saved = run("store_abbreviation_save", json!({"kind": "journal", "full": "Journal of Economics", "short": "J. Econ."}));
    assert_eq!(run("store_abbreviations", json!({}))[0]["id"], saved["id"]);
    assert_eq!(store.abbreviation("journal", "journal of economics").unwrap().as_deref(), Some("J. Econ."));
}
