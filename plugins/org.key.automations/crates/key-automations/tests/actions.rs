//! org.key.automations' actions prepare their commands, and the commands main's half calls make
//! the calls an event, the clock or a run asked for now asks for.
use key_plugin::{Host, Plugins, Store};
use serde_json::{Value, json};

#[test]
fn automations_save_and_answer_events_ticks_and_runs() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let plugins = Plugins::new(vec![key_automations::plugin()], Host::new(store.clone()));
    let tag = json!({"name": "Tag new PDFs", "trigger": {"kind": "event", "event": "item.created", "kinds": ["pdf"]},
        "steps": [{"action": "library.tag.add", "params": {"ids": ["{{event.itemId}}"], "tags": ["inbox"]}}]});
    for (name, params, command) in [
        ("automations.list", json!({}), "automations_list"),
        ("automations.save", json!({"automation": tag, "offsetMinutes": 60}), "automations_save"),
        ("automations.delete", json!({"id": "a"}), "automations_delete"),
    ] {
        let mut params = params;
        params["workspaceId"] = json!("one");
        let call = plugins.prepare(name, params).unwrap_or_else(|| panic!("{name}")).unwrap_or_else(|e| panic!("{name}: {e:?}"));
        assert_eq!(call.command, command, "{name}");
    }
    let run = |command: &str, args: Value| plugins.dispatch(command, &args).expect(command).unwrap_or_else(|e| panic!("{command}: {e}"));
    let saved = run("automations_save", json!({"automation": tag}));
    let id = saved["id"].as_str().unwrap().to_string();
    let calls = run("automations_event", json!({"event": {"name": "item.created", "seq": 4, "payload": {"itemId": "s1", "item.kind": "pdf"}}}));
    assert_eq!(calls["calls"], json!([{"automation": id, "action": "library.tag.add", "params": {"ids": ["s1"], "tags": ["inbox"]}}]));
    assert_eq!(run("automations_event", json!({"event": {"name": "item.created", "payload": {"itemId": "s2", "item.kind": "web"}}}))["calls"], json!([]));
    assert_eq!(run("automations_run", json!({"id": id, "context": {"event": {"itemId": "s3"}}}))["calls"][0]["params"]["ids"], json!(["s3"]));
    assert_eq!(run("automations_due", json!({"offsetMinutes": 0}))["calls"], json!([]), "an event automation never comes due");
    run("automations_record", json!({"automation": id, "error": null}));
    assert_eq!(run("automations_list", json!({}))[0]["runs"], 1);
    assert!(plugins.dispatch("automations_save", &json!({"automation": {"name": "", "trigger": {"kind": "cron", "cron": "0 9 * * *"}, "steps": []}})).unwrap().is_err());
}
