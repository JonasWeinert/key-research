//! Turning web search and the web reader (org.key.web, a core package) off and on
//! (docs/architecture/plugin-packages.md, "Disabling"). Its typed actions run in main
//! (`"target": "main"`), which sends them to the workspace's host. The kernel refuses them while
//! the plugin is off, with the clipping actions it owns (`library.web.*`), and allows them again
//! when it is on; the library, Find PDF and the rest of the app keep working. Its actions are the
//! person's own (`personOnly`): no API client, agent session or plugin may run them.
use key_kernel::policy::{Call, Verdict};
use key_kernel::{Audit, Caller, Grant, Kernel, PluginState, Registry, Route};
use serde_json::{Value, json};
use std::path::PathBuf;

const WEB: &str = "org.key.web";

fn kernel() -> Kernel {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../plugins/first-party");
    let registry = Registry::load_dir(&dir).unwrap();
    assert!(registry.issues.is_empty(), "{:?}", registry.issues);
    assert!(registry.manifest(WEB).is_some(), "web's package manifest sits beside the first-party ones");
    Kernel::new(registry, Audit::memory(), None)
}

fn decide_as(k: &mut Kernel, caller: Caller, action: &str, params: Value) -> (Option<Route>, Option<String>, String) {
    let mut call: Call = serde_json::from_value(json!({"caller": caller, "action": action, "params": params, "workspaceId": "w1"})).unwrap();
    call.grant = Some(Grant { workspace_ids: Some(vec!["w1".into()]), ..Grant::person() });
    let d = k.decide(call);
    let verdict = match d.verdict {
        Verdict::Refuse { code, .. } => code,
        Verdict::Confirm { .. } => "confirm".into(),
        Verdict::Allow => "allow".into(),
    };
    (d.route, d.owner, verdict)
}

fn decide(k: &mut Kernel, action: &str, params: Value) -> (Option<Route>, Option<String>, String) {
    decide_as(k, Caller::Ui { window_id: 1 }, action, params)
}

const ACTIONS: &[(&str, &str)] = &[
    ("web.providers", "{}"),
    ("web.search", r#"{"provider":"openalex","query":"sleep memory","limit":20,"requestId":"r1","filters":{}}"#),
    ("web.searchCancel", r#"{"requestId":"r1"}"#),
    ("web.merge", r#"{"lists":[]}"#),
    ("web.filters", r#"{"tokens":[]}"#),
    ("web.page.html", r#"{"id":"s1"}"#),
    ("web.page.fetch", r#"{"id":"s1","reader":"jina"}"#),
    ("web.reflow.document", r#"{"id":"s1","offset":0}"#),
    ("web.reflow.resource", r#"{"id":"s1","resource":2}"#),
    ("web.reflow.locate", r#"{"id":"s1","item":1,"part":0,"start":0,"end":4}"#),
    ("web.reflow.project", r#"{"id":"s1","ranges":[]}"#),
    ("web.references.detect", r#"{"id":"s1","store":true}"#),
];

fn params(raw: &str) -> Value {
    let mut p: Value = serde_json::from_str(raw).unwrap();
    p["workspaceId"] = json!("w1");
    p
}

#[test]
fn web_is_refused_while_it_is_off_and_restored_when_on() {
    let mut k = kernel();
    for (action, p) in ACTIONS {
        assert_eq!(decide(&mut k, action, params(p)), (Some(Route::Main), Some(WEB.into()), "allow".into()), "{action} while on");
    }
    k.disable(WEB).unwrap();
    assert_eq!(k.registry.state(WEB), Some(PluginState::Disabled));
    for (action, p) in ACTIONS {
        assert_eq!(decide(&mut k, action, params(p)).2, "plugin_disabled", "{action} while off");
    }
    // The library keeps working, saved web pages included (they are its sources).
    assert_eq!(decide(&mut k, "library.summary.get", params("{}")).2, "allow");
    assert_eq!(decide(&mut k, "library.source.get", params(r#"{"id":"s1"}"#)).2, "allow");
    k.enable(WEB).unwrap();
    for (action, p) in ACTIONS {
        assert_eq!(decide(&mut k, action, params(p)).2, "allow", "{action} on again");
    }
}

#[test]
fn only_the_person_runs_web_search_and_the_reader() {
    let mut k = kernel();
    k.open_agent("s1", "w1", None);
    for caller in [Caller::Api { client_id: "c1".into() }, Caller::Agent { session_id: "s1".into() }, Caller::Plugin { plugin_id: "org.key.fill".into() }] {
        for (action, p) in ACTIONS {
            assert_eq!(decide_as(&mut k, caller.clone(), action, params(p)).2, "scope_denied", "{caller:?} {action}");
        }
    }
}
