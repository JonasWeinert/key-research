//! `plugin.uninstall` (K4's uninstall sheet): an installed plugin is turned off, unloaded and
//! forgotten by the kernel, and the answer names the data step main runs in each workspace.
use key_kernel::host::Host;
use key_kernel::{Audit, Kernel, Registry};
use key_plugin_api::Manifest;
use serde_json::json;

const A: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

fn user_plugin(id: &str) -> Manifest {
    serde_json::from_value(json!({
        "manifestVersion": 1, "id": id, "name": "Reading Log", "version": "0.1.0",
        "publisher": {"id": "org.example", "name": "Example"}, "description": "A third-party plugin.", "license": "MIT",
        "layer": "user", "keyApi": "^0.1", "runtime": {"kind": "wasm", "component": "p.wasm", "world": "key:plugin/plugin@0.1.0"},
    }))
    .unwrap()
}

fn uninstall(host: &mut Host, plugin: &str, data: &str) -> Result<serde_json::Value, String> {
    host.dispatch("scheduler.action", json!({"name": "plugin.uninstall", "params": {"plugin": plugin, "data": data}}))
}

#[test]
fn an_installed_plugin_is_turned_off_forgotten_and_leaves_the_registry() {
    let dir = tempfile::tempdir().unwrap();
    let kernel = Kernel::new(Registry::from_manifests(vec![user_plugin("org.example.log")]), Audit::memory(), Some(dir.path().join("plugins.json")));
    let mut host = Host::new(kernel, None);
    host.dispatch("plugins.enable", json!({"id": "org.example.log"})).unwrap();
    host.dispatch("packages.pin", json!({"id": "org.example.log", "sha256": A})).unwrap();
    host.dispatch("grants.workspaces.set", json!({"plugin": "org.example.log", "workspaceId": "w1", "granted": true})).unwrap();
    assert!(host.kernel.registry.is_on("org.example.log"));
    assert!(host.kernel.scheduler.account("org.example.log").is_some());

    let done = uninstall(&mut host, "org.example.log", "exportThenDelete").unwrap();
    assert_eq!(done["plugin"], "org.example.log");
    assert_eq!(done["name"], "Reading Log");
    assert_eq!(done["data"], json!({"action": "plugin.data.uninstall", "params": {"plugin": "org.example.log", "choice": "exportThenDelete"}}));
    assert!(host.kernel.registry.manifest("org.example.log").is_none(), "it leaves the registry");
    assert!(host.kernel.scheduler.account("org.example.log").is_none(), "it is unloaded from the ledger");
    assert_eq!(host.dispatch("packages.pins", json!({})).unwrap()["pins"].get("org.example.log"), None, "its pin goes");
    assert_eq!(serde_json::to_value(host.kernel.workspace_grants.get("org.example.log")).unwrap()["workspaces"], json!([]), "its workspace grants go");
    let audit = host.dispatch("audit.read", json!({"limit": 50})).unwrap();
    assert!(audit["entries"].as_array().unwrap().iter().any(|e| e["subject"] == "org.example.log" && e["outcome"] == "uninstalled"));
    // Gone: a second uninstall finds nothing.
    assert!(uninstall(&mut host, "org.example.log", "keep").unwrap_err().starts_with("not_found:"));
}

#[test]
fn the_data_choice_names_its_action_and_keys_own_plugins_are_refused() {
    let first_party = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../plugins/first-party");
    let mut host = Host::new(Kernel::new(Registry::load_dir(&first_party).unwrap(), Audit::memory(), None), None);
    let refused = uninstall(&mut host, "org.key.feeds", "keep").unwrap_err();
    assert!(refused.starts_with("invalid_params:") && refused.contains("switch it off"), "{refused}");
    assert!(host.kernel.registry.manifest("org.key.feeds").is_some());
    assert!(uninstall(&mut host, "org.key.feeds", "burn").unwrap_err().starts_with("invalid_params:"));

    let mut host = Host::new(Kernel::new(Registry::from_manifests(vec![user_plugin("org.example.a"), user_plugin("org.example.b")]), Audit::memory(), None), None);
    assert_eq!(uninstall(&mut host, "org.example.a", "keep").unwrap()["data"], json!({"action": "plugin.data.uninstall", "params": {"plugin": "org.example.a", "choice": "keep"}}));
    assert_eq!(uninstall(&mut host, "org.example.b", "delete").unwrap()["data"], json!({"action": "plugin.data.delete", "params": {"plugin": "org.example.b"}}));
}
