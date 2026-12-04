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
const MAIN_ACTIONS: &[&str] = &["access.status.get", "access.publisher.retry", "access.proxy.list", "access.proxy.import", "access.proxy.prefs.set", "access.proxy.save", "access.proxy.remove", "access.proxy.network"];
/// The person's own proxy changes: only Key's windows run them (`personOnly`).
const PERSON_ONLY: &[&str] = &["access.proxy.prefs.set", "access.proxy.save", "access.proxy.remove", "access.proxy.network"];

fn params(action: &str) -> Value {
    match action {
        "access.route.list" => json!({"workspaceId": "w1", "url": "https://doi.org/10.1/x"}),
        "access.institution.list" => json!({"workspaceId": "w1", "query": "london"}),
        "access.proxy.prefs.set" => json!({"workspaceId": "w1", "prefs": {"mode": "always"}}),
        "access.proxy.save" => json!({"workspaceId": "w1", "proxy": {"name": "Mine", "scheme": "https://login.proxy.example/login?url=%u"}}),
        "access.proxy.remove" => json!({"workspaceId": "w1", "id": "p1"}),
        "access.proxy.network" => json!({"workspaceId": "w1", "op": "forget", "id": "n1"}),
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

#[test]
fn only_the_person_changes_their_library_proxies() {
    let mut k = kernel();
    k.open_agent("s1", "w1", None);
    let decide_as = |k: &mut Kernel, caller: Caller, action: &str| {
        let mut call: Call = serde_json::from_value(json!({"caller": caller, "action": action, "params": params(action), "workspaceId": "w1"})).unwrap();
        call.grant = Some(key_kernel::Grant { workspace_ids: Some(vec!["w1".into()]), ..key_kernel::Grant::person() });
        match k.decide(call).verdict {
            Verdict::Refuse { code, .. } => code,
            Verdict::Confirm { .. } => "confirm".into(),
            Verdict::Allow => "allow".into(),
        }
    };
    for caller in [Caller::Api { client_id: "c1".into() }, Caller::Agent { session_id: "s1".into() }, Caller::Plugin { plugin_id: "org.key.fill".into() }] {
        for action in PERSON_ONLY {
            // Every action is exposed to clients (2026-12-04): a person-only change asks the person;
            // a plugin without the permission is still refused.
            let expected = if matches!(caller, Caller::Plugin { .. }) { "scope_denied" } else { "confirm" };
            assert_eq!(decide_as(&mut k, caller.clone(), action), expected, "{caller:?} {action}");
        }
    }
    for action in PERSON_ONLY {
        assert_eq!(decide_as(&mut k, Caller::Ui { window_id: 1 }, action), "allow", "{action} from Key's window");
    }
    // Reading them and importing Zotero's stays open to every caller, as before.
    assert_eq!(decide_as(&mut k, Caller::Api { client_id: "c1".into() }, "access.proxy.list"), "allow");
}

/// A stand-in for the host's `metadata.scholarAccess` that records what it was asked: doi.org
/// knows no DOI, SeamlessAccess knows one institution, and no page gives its PDF's address.
fn scholar(asked: Arc<Mutex<Vec<(String, Value)>>>) -> Service {
    Arc::new(move |method: &str, args: &Value| {
        asked.lock().unwrap().push((method.to_string(), args.clone()));
        match (method, args["service"].as_str()) {
            ("send", Some("doiHandle")) => Ok(json!({"status": 404, "body": ""})),
            ("send", Some("seamlessAccess")) => Ok(json!({"status": 200, "body": json!([{"entityID": "https://idp.example/", "type": "idp", "auth": "saml", "title": "Example University"}]).to_string()})),
            ("directPdf", _) => Ok(Value::Null),
            (other, _) => Err(ServiceError::from(format!("no {other}"))),
        }
    })
}

#[test]
fn the_host_runs_access_through_its_seam_stops_it_and_restores_it() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let asked = Arc::new(Mutex::new(Vec::new()));
    let plugins = Plugins::new(vec![key_access::plugin()], Host::new(store).provide("metadata.scholarAccess", scholar(asked.clone())));

    // The routing is the plugin's; the network is the host's seam (doi.org is asked for the DOI).
    let routes = plugins.prepare("access.route.list", json!({"workspaceId": "w1", "url": "https://doi.org/10.1/x", "institution": {"entityId": "https://idp.example/", "name": "Example"}})).unwrap().unwrap();
    assert_eq!(routes.command, "web_access_routes");
    let answer = plugins.dispatch(routes.command, &routes.args).unwrap().unwrap();
    assert_eq!(answer["routes"][0]["kind"], "direct");
    assert_eq!(answer["pace"], json!({"min": 2.0, "max": 3.0}));
    let first = asked.lock().unwrap()[0].clone();
    assert_eq!((first.0.as_str(), first.1["service"].as_str(), first.1["path"].as_str()), ("send", Some("doiHandle"), Some("10.1/x")), "the DOI's first hop is asked through the seam");
    let found = plugins.dispatch("web_access_institutions", &json!({"query": "exam"})).unwrap().unwrap();
    assert_eq!(found["institutions"][0]["name"], "Example University");
    assert_eq!(asked.lock().unwrap()[1].1["query"], json!([["q", "exam"]]));
    assert!(plugins.dispatch("web_access_routes", &json!({})).unwrap().is_err(), "an address is required");
    assert!(plugins.prepare("access.route.list", json!({"workspaceId": "w1"})).unwrap().is_err(), "checked against the manifest");
    // The publishers Key knows are the plugin's own: nothing is asked.
    let before = asked.lock().unwrap().len();
    assert_eq!(plugins.dispatch("web_access_platforms", &json!({})).unwrap().unwrap()["pace"]["publishers"]["elsevier"], json!([5.0, 7.0]));
    assert_eq!(asked.lock().unwrap().len(), before);

    plugins.set_disabled(&["org.key.access".into()]);
    for command in ["web_access_institutions", "web_access_routes", "web_access_platforms"] {
        assert_eq!(plugins.dispatch(command, &json!({"url": "https://a.example/", "query": "exam"})), Some(Err("Institutional access is turned off in Settings › Plugins".into())), "{command}");
    }
    assert!(plugins.prepare("access.platform.list", json!({"workspaceId": "w1"})).unwrap().is_err());
    assert!(plugins.dispatch("web_find_pdf", &json!({})).is_none(), "Find PDF is not the plugin's");
    let before = asked.lock().unwrap().len();

    plugins.set_disabled(&[]);
    assert_eq!(plugins.dispatch("web_access_institutions", &json!({"query": "exam"})).unwrap().unwrap()["institutions"][0]["entityId"], "https://idp.example/");
    assert_eq!(asked.lock().unwrap().len(), before + 1, "nothing reached the seam while off");
}
