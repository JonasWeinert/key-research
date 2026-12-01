//! Turning org.key.access off and on again (docs/architecture/plugin-packages.md, "Disabling"):
//! the kernel refuses its actions (host and main ones), the workspace host stops its instance
//! and refuses its commands while everything else keeps working, and turning it on restores it.
use key_kernel::policy::{Call, Verdict};
use key_kernel::{Audit, Caller, Kernel, PluginState, Registry, Route};
use key_plugin::{Host, Plugins, Service, ServiceError};
use key_store::Store;
use serde_json::{Value, json};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

fn kernel() -> Kernel {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../first-party");
    let registry = Registry::load_dir(&dir).unwrap();
    assert!(registry.issues.is_empty(), "{:?}", registry.issues);
    assert!(registry.manifest("org.key.access").is_some(), "the package's manifest sits beside the first-party ones");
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

const HOST_ACTIONS: &[&str] = &["access.institution.list", "access.route.list", "access.platform.list"];
const MAIN_ACTIONS: &[&str] = &["access.status.get", "access.browser.connect", "access.browser.disconnect", "access.browser.show", "access.publisher.retry", "access.proxy.list", "access.proxy.import"];

fn params(action: &str) -> Value {
    match action {
        "access.route.list" => json!({"workspaceId": "w1", "url": "https://doi.org/10.1/x"}),
        "access.institution.list" => json!({"workspaceId": "w1", "query": "london"}),
        "access.browser.connect" | "access.browser.disconnect" => json!({"workspaceId": "w1", "browser": "chrome"}),
        "access.browser.show" => json!({"workspaceId": "w1", "jobId": "j1"}),
        _ => json!({"workspaceId": "w1"}),
    }
}

#[test]
fn the_kernel_routes_access_actions_and_refuses_them_while_it_is_off() {
    let mut k = kernel();
    for action in HOST_ACTIONS {
        let (route, owner, verdict) = decide(&mut k, action, params(action));
        assert_eq!((route, owner.as_deref()), (Some(Route::Desktop), Some("org.key.access")), "{action}");
        assert_ne!(verdict, "plugin_disabled", "{action}");
    }
    for action in MAIN_ACTIONS {
        let (_, owner, verdict) = decide(&mut k, action, params(action));
        assert_eq!(owner.as_deref(), Some("org.key.access"), "{action}");
        assert_ne!(verdict, "plugin_disabled", "{action}");
    }

    k.disable("org.key.access").unwrap();
    assert_eq!(k.registry.state("org.key.access"), Some(PluginState::Disabled));
    for action in HOST_ACTIONS.iter().chain(MAIN_ACTIONS) {
        assert_eq!(decide(&mut k, action, params(action)).2, "plugin_disabled", "{action}");
    }
    // The rest of the app: the library, notes and links still run.
    let w = json!({"workspaceId": "w1"});
    assert_eq!(decide(&mut k, "library.summary.get", w.clone()).2, "allow");
    assert_eq!(decide(&mut k, "note.list", w.clone()).2, "allow");

    k.enable("org.key.access").unwrap();
    for action in HOST_ACTIONS.iter().chain(MAIN_ACTIONS) {
        assert_ne!(decide(&mut k, action, params(action)).2, "plugin_disabled", "{action}");
    }
}

/// A stand-in for the host's `metadata.scholarAccess` that records what it was asked.
fn scholar(asked: Arc<Mutex<Vec<(String, Value)>>>) -> Service {
    Arc::new(move |method: &str, args: &Value| {
        asked.lock().unwrap().push((method.to_string(), args.clone()));
        match method {
            "routes" => Ok(json!({"target": args["url"], "routes": [{"kind": "direct", "url": args["url"], "label": "The page as it is"}], "pace": {"min": 2, "max": 3}})),
            "institutions" => Ok(json!({"institutions": [{"entityId": "https://idp.example/", "name": "Example University"}]})),
            "platforms" => Ok(json!({"platforms": [{"id": "elsevier", "name": "Elsevier"}], "pace": {}})),
            other => Err(ServiceError::from(format!("no {other}"))),
        }
    })
}

#[test]
fn the_host_runs_access_through_its_seam_stops_it_and_restores_it() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let asked = Arc::new(Mutex::new(Vec::new()));
    let plugins = Plugins::new(vec![key_access::plugin()], Host::new(store).provide("metadata.scholarAccess", scholar(asked.clone())));

    let routes = plugins.prepare("access.route.list", json!({"workspaceId": "w1", "url": "https://doi.org/10.1/x", "institution": {"entityId": "https://idp.example/", "name": "Example"}})).unwrap().unwrap();
    assert_eq!(routes.command, "web_access_routes");
    let answer = plugins.dispatch(routes.command, &routes.args).unwrap().unwrap();
    assert_eq!(answer["routes"][0]["kind"], "direct");
    assert_eq!(asked.lock().unwrap()[0].1["institution"]["name"], "Example", "the institution reaches the seam");
    let found = plugins.dispatch("web_access_institutions", &json!({"query": "exam"})).unwrap().unwrap();
    assert_eq!(found["institutions"][0]["name"], "Example University");
    assert_eq!(asked.lock().unwrap()[1].1, json!({"query": "exam", "locale": "en"}));
    assert!(plugins.dispatch("web_access_routes", &json!({})).unwrap().is_err(), "an address is required");
    assert!(plugins.prepare("access.route.list", json!({"workspaceId": "w1"})).unwrap().is_err(), "checked against the manifest");

    plugins.set_disabled(&["org.key.access".into()]);
    for command in ["web_access_institutions", "web_access_routes", "web_access_platforms"] {
        assert_eq!(plugins.dispatch(command, &json!({"url": "https://a.example/"})), Some(Err("Institutional access is turned off in Settings › Plugins".into())), "{command}");
    }
    assert!(plugins.prepare("access.platform.list", json!({"workspaceId": "w1"})).unwrap().is_err());
    assert!(plugins.dispatch("web_find_pdf", &json!({})).is_none(), "Find PDF is not the plugin's");
    let before = asked.lock().unwrap().len();

    plugins.set_disabled(&[]);
    assert_eq!(plugins.dispatch("web_access_platforms", &json!({})).unwrap().unwrap()["platforms"][0]["id"], "elsevier");
    assert_eq!(asked.lock().unwrap().len(), before + 1, "nothing reached the seam while off");
}
