//! Turning the agent (org.key.agent) and the browser bridge (org.key.browser-bridge) off and on
//! (docs/architecture/plugin-packages.md, "Disabling"). Neither has a workspace-host crate: their
//! typed actions run in main (`"target": "main"`). The kernel refuses them while the plugin is
//! off and allows them again when it is on; the rest of the app keeps working. Their actions are
//! the person's own (`personOnly`): no API client, agent session or plugin may run or see them.
use key_kernel::policy::{Call, Verdict};
use key_kernel::register::SpecFacts;
use key_kernel::{Audit, Caller, Grant, Kernel, PluginState, Registry, Route};
use serde_json::{Value, json};
use std::path::PathBuf;

fn kernel() -> Kernel {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../plugins/first-party");
    let registry = Registry::load_dir(&dir).unwrap();
    assert!(registry.issues.is_empty(), "{:?}", registry.issues);
    for id in ["org.key.agent", "org.key.browser-bridge"] {
        assert!(registry.manifest(id).is_some(), "{id}'s package manifest sits beside the first-party ones");
    }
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

const AGENT: &[(&str, &str)] = &[
    ("agent.providers", "{}"),
    ("agent.threads", "{}"),
    ("agent.thread", r#"{"id":"t1"}"#),
    ("agent.send", r#"{"id":"t1","message":"Hello"}"#),
    ("agent.respond", r#"{"id":"t1","requestId":"r1","decision":"allow"}"#),
    ("agent.delete", r#"{"id":"t1"}"#),
    ("agent.openWindow", r#"{"threadId":null}"#),
];
const BRIDGE: &[(&str, &str)] = &[
    ("browserBridge.status", "{}"),
    ("browserBridge.pair", r#"{"browser":"chrome"}"#),
    ("browserBridge.show", r#"{"jobId":"j1"}"#),
    ("browserBridge.unpair", r#"{"browser":"chrome"}"#),
];

fn params(raw: &str) -> Value {
    let mut p: Value = serde_json::from_str(raw).unwrap();
    p["workspaceId"] = json!("w1");
    p
}

#[test]
fn each_package_is_refused_while_it_is_off_and_restored_when_on() {
    let mut k = kernel();
    for (id, actions) in [("org.key.agent", AGENT), ("org.key.browser-bridge", BRIDGE)] {
        for (action, p) in actions {
            assert_eq!(decide(&mut k, action, params(p)), (Some(Route::Main), Some(id.into()), "allow".into()), "{action} while on");
        }
        k.disable(id).unwrap();
        assert_eq!(k.registry.state(id), Some(PluginState::Disabled));
        for (action, p) in actions {
            assert_eq!(decide(&mut k, action, params(p)).2, "plugin_disabled", "{action} while off");
        }
        // The rest of the app keeps working.
        assert_eq!(decide(&mut k, "library.summary.get", params("{}")).2, "allow");
        let other = if id == "org.key.agent" { BRIDGE } else { AGENT };
        assert_eq!(decide(&mut k, other[0].0, params(other[0].1)).2, "allow", "the other package is untouched");
        k.enable(id).unwrap();
        for (action, p) in actions {
            assert_eq!(decide(&mut k, action, params(p)).2, "allow", "{action} on again");
        }
    }
}

#[test]
fn only_the_person_runs_or_sees_their_actions() {
    let mut k = kernel();
    k.open_agent("s1", "w1", None);
    let outside = [Caller::Api { client_id: "c1".into() }, Caller::Agent { session_id: "s1".into() }, Caller::Plugin { plugin_id: "org.key.fill".into() }];
    for caller in &outside {
        for (action, p) in AGENT.iter().chain(BRIDGE) {
            assert_eq!(decide_as(&mut k, caller.clone(), action, params(p)).2, "scope_denied", "{caller:?} {action}");
        }
        // An API client's and an agent's other actions are as before.
        if !matches!(caller, Caller::Plugin { .. }) {
            assert_eq!(decide_as(&mut k, caller.clone(), "library.summary.get", params("{}")).2, "allow", "{caller:?}");
        }
    }
    let specs: Vec<SpecFacts> = ["agent.respond", "browserBridge.pair", "library.summary.get"]
        .into_iter()
        .map(|name| SpecFacts { name: name.into(), mutates: false, destructive: false, target: None })
        .collect();
    let seen = |k: &mut Kernel, caller: Caller| -> Vec<String> {
        let grant = Some(Grant { workspace_ids: Some(vec!["w1".into()]), ..Grant::person() });
        k.visible(&caller, grant, &specs).unwrap().into_iter().map(|(name, _)| name).collect()
    };
    assert_eq!(seen(&mut k, Caller::Agent { session_id: "s1".into() }), ["library.summary.get"]);
    assert_eq!(seen(&mut k, Caller::Api { client_id: "c1".into() }), ["library.summary.get"]);
    assert_eq!(seen(&mut k, Caller::Ui { window_id: 1 }), ["agent.respond", "browserBridge.pair", "library.summary.get"]);
}
