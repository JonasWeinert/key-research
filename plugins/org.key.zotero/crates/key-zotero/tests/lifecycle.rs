//! Turning org.key.zotero off and on again (docs/architecture/plugin-packages.md, "Disabling"):
//! the kernel refuses its actions, the workspace host stops its instance and refuses its
//! commands, the rest of the library keeps working, its sync setup stays, and turning it on
//! restores all of it. (Main's sync timers stop with the plugin's main half, tested in the
//! package's disable.test.tsx.)
use key_kernel::policy::{Call, Verdict};
use key_kernel::{Audit, Caller, Kernel, PluginState, Registry, Route};
use key_plugin::{Host, Plugins};
use key_store::Store;
use serde_json::{Value, json};
use std::path::PathBuf;

fn kernel() -> Kernel {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../first-party");
    let registry = Registry::load_dir(&dir).unwrap();
    assert!(registry.issues.is_empty(), "{:?}", registry.issues);
    assert!(registry.manifest("org.key.zotero").is_some(), "the package's manifest sits beside the first-party ones");
    Kernel::new(registry, Audit::memory(), None)
}

fn decide(k: &mut Kernel, action: &str, params: Value) -> (Option<Route>, Option<String>, String) {
    let call: Call = serde_json::from_value(json!({"caller": Caller::Ui { window_id: 1 }, "action": action, "params": params})).unwrap();
    let d = k.decide(call);
    let verdict = match d.verdict {
        Verdict::Refuse { code, .. } => code,
        Verdict::Confirm { .. } => "confirm".into(),
        Verdict::Allow => "allow".into(),
    };
    (d.route, d.owner, verdict)
}

/// The kernel refuses the plugin's actions while it is off, the rest of the library still
/// runs, and turning it on lets them through again.
fn kernel_round_trip(id: &str, first: &str, actions: &[&str], others: &[&str]) {
    let mut k = kernel();
    let w = json!({"workspaceId": "w1"});
    assert_eq!(decide(&mut k, first, w.clone()), (Some(Route::Desktop), Some(id.into()), "allow".into()));
    k.disable(id).unwrap();
    assert_eq!(k.registry.state(id), Some(PluginState::Disabled));
    for action in actions {
        assert_eq!(decide(&mut k, action, w.clone()).2, "plugin_disabled", "{action}");
    }
    for action in others {
        assert_eq!(decide(&mut k, action, w.clone()).2, "allow", "{action}");
    }
    k.enable(id).unwrap();
    assert_eq!(decide(&mut k, first, w).2, "allow");
}

#[test]
fn the_kernel_refuses_zotero_while_it_is_off() {
    kernel_round_trip(
        "org.key.zotero",
        "library.zotero.status",
        &["library.zotero.status", "library.zotero.sync", "library.zotero.pluginSync", "library.zotero.import", "library.zotero.configure"],
        &["library.summary.get", "library.bibliography.history"],
    );
}

#[test]
fn the_host_stops_zotero_refuses_its_commands_and_keeps_its_setup() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let plugins = Plugins::new(vec![key_zotero::plugin()], Host::new(store.clone()));
    let status = |plugins: &Plugins| plugins.dispatch("store_zotero_plugin_status", &json!({})).unwrap();
    let configured = plugins.dispatch("store_zotero_plugin_configure", &json!({"token": "pairing", "paused": true})).unwrap().unwrap();
    assert_eq!(configured["configured"], true, "{configured}");
    let sync = plugins.prepare("library.zotero.sync", json!({"workspaceId": "w1"})).unwrap().unwrap();
    assert_eq!(plugins.dispatch(sync.command, &sync.args).unwrap().unwrap(), json!({"ran": false, "reason": "plugin"}));

    plugins.set_disabled(&["org.key.zotero".into()]);
    assert_eq!(status(&plugins), Err("Zotero is turned off in Settings › Plugins".into()));
    for command in ["store_zotero_plugin_sync", "store_zotero_sync", "store_import_zotero", "store_zotero_progress"] {
        assert!(plugins.dispatch(command, &json!({})).unwrap().is_err(), "{command}");
    }
    assert!(plugins.prepare("library.zotero.pluginSync", json!({"workspaceId": "w1"})).unwrap().is_err());
    assert!(plugins.dispatch("store_biblio_history", &json!({})).is_none(), "the library's own commands are not the plugin's");
    assert!(key_zotero::plugin::configured(&store), "its setup stays, dormant");

    plugins.set_disabled(&[]);
    let back = status(&plugins).unwrap();
    assert_eq!((back["configured"].clone(), back["paused"].clone()), (json!(true), json!(true)));
}
