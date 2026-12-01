//! The driver's typed actions (`fill.driver.*`, manifest `"target": "main"`): main checks their
//! closed parameters against these schemas and runs them in the package's main part
//! (main/plugin.ts); they are never a workspace host's actions. Moved from key-actions'
//! `main_fill` tests with the actions.
use serde_json::{Value, json};

fn spec(name: &str) -> Value {
    let manifest: Value = serde_json::from_str(include_str!("../../../manifest.json")).unwrap();
    manifest["contributes"]["actions"].as_array().unwrap().iter().find(|a| a["name"] == name).cloned().unwrap_or_else(|| panic!("{name}"))
}

/// As main checks a main-side action: the schema, then one named workspace.
fn check(name: &str, params: Value) -> Result<(), String> {
    key_plugin::check(&spec(name)["params"], &params, "params")?;
    match params.get("workspaceId") {
        Some(Value::String(id)) if !id.trim().is_empty() && id != "all" => Ok(()),
        _ => Err("workspaceId must name one workspace".into()),
    }
}

#[test]
fn driver_actions_are_main_side_and_never_host_actions() {
    for name in ["fill.driver.start", "fill.driver.pause", "fill.driver.resume", "fill.driver.cancel", "fill.driver.active", "fill.driver.auto"] {
        let spec = spec(name);
        assert_eq!(spec["target"], "main", "{name}");
        assert_eq!(spec["mutates"], true, "{name}");
        assert!(key_plugin::prepare(&[key_fill::plugin()], name, json!({"workspaceId": "two"})).is_none(), "{name} is not a host action");
        assert!(!key_fill::plugin().specs().iter().any(|s| s["name"] == name), "{name} is not in the host's catalogue");
    }
    assert_eq!(spec("fill.driver.active")["result"]["type"], "array");
}

#[test]
fn active_and_auto_are_explicit_and_closed() {
    for name in ["fill.driver.active", "fill.driver.auto"] {
        assert!(check(name, json!({"workspaceId": "two"})).is_ok());
        for params in [json!({}), json!({"workspaceId": "all"}), json!({"workspaceId": "two", "runId": "run"}), json!({"workspaceId": "two", "resume": false})] {
            assert!(check(name, params.clone()).is_err(), "{name} {params}");
        }
    }
}

#[test]
fn controls_require_an_explicit_run() {
    for name in ["fill.driver.pause", "fill.driver.resume", "fill.driver.cancel"] {
        for run in ["run", "  unchanged  ", ""] {
            assert!(check(name, json!({"workspaceId": "two", "runId": run})).is_ok());
        }
        for fields in [json!({}), json!({"runId": null}), json!({"runId": 3}), json!({"runId": "run", "status": "done"}), json!({"runId": "run", "workspace": "other"})] {
            let mut params = fields;
            params["workspaceId"] = json!("two");
            assert!(check(name, params.clone()).is_err(), "{name} {params}");
        }
        assert_eq!(spec(name)["params"]["required"], json!(["workspaceId", "runId"]));
    }
}

#[test]
fn start_keeps_a_closed_recipe_and_scope_without_a_provider_override() {
    for fields in [
        json!({"recipe": {}}),
        json!({"recipe": {"method": "rule", "rule": {"kind": "formula", "formula": "false"}}, "ids": ["b", "a", "b"], "all": false, "sample": true, "auto": false, "again": true, "collectionId": null}),
        json!({"recipe": {"method": "ai", "budget": 0, "dailyTokens": 0}, "ids": null, "all": null, "sample": null, "auto": null, "again": null}),
    ] {
        let mut params = fields;
        params["workspaceId"] = json!("two");
        assert!(check("fill.driver.start", params.clone()).is_ok(), "{params}");
    }
    for fields in [
        json!({}),
        json!({"recipe": null}),
        json!({"recipe": {"provider": "other"}}),
        json!({"recipe": {"rule": {"command": "shell"}}}),
        json!({"recipe": {}, "ids": [1]}),
        json!({"recipe": {}, "all": 1}),
        json!({"recipe": {}, "provider": "other"}),
        json!({"recipe": {}, "model": "other"}),
        json!({"recipe": {}, "$background": true}),
    ] {
        let mut params = fields;
        params["workspaceId"] = json!("two");
        assert!(check("fill.driver.start", params.clone()).is_err(), "{params}");
    }
    for workspace in [json!(null), json!("all"), json!(" ")] {
        assert!(check("fill.driver.start", json!({"workspaceId": workspace, "recipe": {}})).is_err());
    }
    assert_eq!(spec("fill.driver.start")["params"]["required"], json!(["workspaceId", "recipe"]));
}
