//! Turning AI providers (org.key.ai, a core package) off and on (docs/architecture/plugin-packages.md,
//! "Disabling"). Its typed actions run in main (`"target": "main"`), in the AI service. The kernel
//! refuses them while the plugin is off and allows them again when it is on; the library, databases'
//! formulas, fill's rule recipes and the on-device models (the kernel's model store, `models.*`,
//! which search and PDF analysis use) keep working.
//! They are the person's own (`personOnly`), and the provider settings, which handle keys, run only
//! from a workspace shell (`shellOnly`, Key Settings): no view, API client, agent or plugin runs them.
use key_kernel::policy::{Call, Verdict};
use key_kernel::{Audit, Caller, Grant, Kernel, PluginState, Registry, Route};
use serde_json::{Value, json};
use std::path::PathBuf;

const AI: &str = "org.key.ai";

fn kernel() -> Kernel {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../plugins/first-party");
    let registry = Registry::load_dir(&dir).unwrap();
    assert!(registry.issues.is_empty(), "{:?}", registry.issues);
    assert!(registry.manifest(AI).is_some(), "the AI package's manifest sits beside the first-party ones");
    Kernel::new(registry, Audit::memory(), None)
}

fn decide_as(k: &mut Kernel, caller: Caller, origin: &str, action: &str, params: Value) -> (Option<Route>, Option<String>, String) {
    let mut call: Call = serde_json::from_value(json!({"caller": caller, "action": action, "params": params, "workspaceId": "w1", "facts": {"origin": origin}})).unwrap();
    call.grant = Some(Grant { workspace_ids: Some(vec!["w1".into()]), ..Grant::person() });
    let d = k.decide(call);
    let verdict = match d.verdict {
        Verdict::Refuse { code, .. } => code,
        Verdict::Confirm { .. } => "confirm".into(),
        Verdict::Allow => "allow".into(),
    };
    (d.route, d.owner, verdict)
}

/// The person in Key Settings (a workspace shell).
fn decide(k: &mut Kernel, action: &str, params: Value) -> (Option<Route>, Option<String>, String) {
    decide_as(k, Caller::Ui { window_id: 1 }, "shell", action, params)
}

/// Key Settings › AI assistant's actions: keys and the provider, from a workspace shell only.
const SETTINGS: &[(&str, &str)] = &[
    ("ai.providers", "{}"),
    ("ai.choose", r#"{"provider":"anthropic"}"#),
    ("ai.setKey", r#"{"provider":"anthropic","key":"sk-ant-test"}"#),
    ("ai.removeKey", r#"{"provider":"anthropic"}"#),
    ("ai.setBaseUrl", r#"{"provider":"ollama","baseUrl":"http://127.0.0.1:11434/v1"}"#),
    ("ai.setModel", r#"{"provider":"anthropic","model":"claude-haiku-4-5"}"#),
    ("ai.test", r#"{"provider":"anthropic"}"#),
    ("ai.models", r#"{"provider":"anthropic","refresh":true}"#),
    ("ai.openKeyPage", r#"{"provider":"anthropic"}"#),
];
/// What other areas' views ask (a formula, fill's costs).
const TASKS: &[(&str, &str)] = &[
    ("ai.status", "{}"),
    ("ai.estimateCost", r#"{"inputTokens":2000,"outputTokens":100}"#),
    ("ai.describeFormula", r#"{"description":"days since I added it"}"#),
    ("ai.suggestTagMerges", r#"{"tags":["sleep","Sleep"]}"#),
];

fn params(raw: &str) -> Value {
    let mut p: Value = serde_json::from_str(raw).unwrap();
    p["workspaceId"] = json!("w1");
    p
}

#[test]
fn ai_is_refused_while_it_is_off_and_restored_when_on() {
    let mut k = kernel();
    for (action, p) in SETTINGS.iter().chain(TASKS) {
        assert_eq!(decide(&mut k, action, params(p)), (Some(Route::Main), Some(AI.into()), "allow".into()), "{action} while on");
    }
    k.disable(AI).unwrap();
    assert_eq!(k.registry.state(AI), Some(PluginState::Disabled));
    for (action, p) in SETTINGS.iter().chain(TASKS) {
        assert_eq!(decide(&mut k, action, params(p)).2, "plugin_disabled", "{action} while off");
    }
    // The library, databases' formulas and fill's own steps keep working.
    assert_eq!(decide(&mut k, "library.source.get", params(r#"{"id":"s1"}"#)).2, "allow");
    assert_eq!(decide(&mut k, "database.formula.analyze", params(r#"{"formula":"year","name":null}"#)).2, "allow");
    // The on-device models are the kernel's, for search and PDF analysis: never AI providers'.
    for (action, p) in [("models.list", "{}"), ("models.download", r#"{"id":"embeddinggemma-2-q8"}"#), ("models.remove", r#"{"id":"pp-doclayoutv3-fp16"}"#), ("models.import", r#"{"path":"/tmp/model.gguf"}"#)] {
        let (route, owner, verdict) = decide(&mut k, action, params(p));
        assert_eq!((route, owner.as_deref(), verdict.as_str()), (Some(Route::Desktop), Some("org.key.kernel"), "allow"), "{action} while AI is off");
    }
    k.enable(AI).unwrap();
    for (action, p) in SETTINGS.iter().chain(TASKS) {
        assert_eq!(decide(&mut k, action, params(p)).2, "allow", "{action} on again");
    }
}

#[test]
fn only_the_person_runs_ai_and_only_key_settings_handles_keys() {
    let mut k = kernel();
    k.open_agent("s1", "w1", None);
    for caller in [Caller::Api { client_id: "c1".into() }, Caller::Agent { session_id: "s1".into() }, Caller::Plugin { plugin_id: "org.key.fill".into() }] {
        for (action, p) in SETTINGS.iter().chain(TASKS) {
            assert_eq!(decide_as(&mut k, caller.clone(), "shell", action, params(p)).2, "scope_denied", "{caller:?} {action}");
        }
    }
    // A view (a database's formula builder, fill's sheet) asks for tasks, never for keys.
    for (action, p) in TASKS {
        assert_eq!(decide_as(&mut k, Caller::Ui { window_id: 1 }, "view", action, params(p)).2, "allow", "{action} from a view");
    }
    for (action, p) in SETTINGS {
        assert_eq!(decide_as(&mut k, Caller::Ui { window_id: 1 }, "view", action, params(p)).2, "scope_denied", "{action} from a view");
    }
}
