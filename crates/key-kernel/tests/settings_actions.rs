//! Settings › Local API and › Command Line (plugins/org.key.api and org.key.cli). Every action is
//! exposed to clients (2026-12-04). Those that change who may reach Key (tokens, the listener,
//! sessions) or the shell's PATH are shell-only (`shellOnly`, which implies `personOnly`): in Key's
//! windows only a workspace shell runs them, not a view, another window or main; an API or CLI
//! client or an agent session sees them and may call them, and Key asks the person first.
use key_kernel::policy::{Call, Verdict};
use key_kernel::{Audit, Caller, ClientKind, Grant, Kernel, Registry, Route, SpecFacts};
use serde_json::{Value, json};
use std::path::PathBuf;

const SETTINGS: &[&str] = &[
    "api.status",
    "api.configure",
    "api.clients.issue",
    "api.clients.update",
    "api.clients.revoke",
    "api.clients.activity",
    "api.sessions.stop",
    "cli.install.status",
    "cli.install.add",
    "cli.install.remove",
];

fn kernel() -> Kernel {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../plugins/first-party");
    let registry = Registry::load_dir(&dir).unwrap();
    assert!(registry.issues.is_empty(), "{:?}", registry.issues);
    Kernel::new(registry, Audit::memory(), None)
}

fn grant() -> Grant {
    Grant {
        read_only: false,
        workspace_ids: None,
        action_names: None,
        preapproved_destructive: true,
        os: vec![],
        open_external_url: true,
        file_roots: vec!["/".into()],
    }
}

/// A decision for a caller; `origin` is where in a Key window a `ui` call came from.
fn decide_from(k: &mut Kernel, caller: &Caller, origin: Option<&str>, action: &str, params: Value) -> (Option<Route>, String, u16) {
    let facts = origin.map_or(json!({}), |o| json!({"origin": o}));
    let mut call: Call = serde_json::from_value(json!({"caller": caller, "action": action, "params": params, "facts": facts})).unwrap();
    if matches!(caller, Caller::Api { .. } | Caller::Cli { .. }) {
        call.grant = Some(grant());
    }
    let d = k.decide(call);
    match d.verdict {
        Verdict::Refuse { code, status, .. } => (d.route, code, status),
        Verdict::Confirm { .. } => (d.route, "confirm".into(), 0),
        Verdict::Allow => (d.route, "allow".into(), 200),
    }
}

/// The person in a workspace shell for `ui`, as Key's Settings call; anyone else as they are.
fn decide(k: &mut Kernel, caller: &Caller, action: &str, params: Value) -> (Option<Route>, String, u16) {
    let origin = matches!(caller, Caller::Ui { .. }).then_some("shell");
    decide_from(k, caller, origin, action, params)
}

fn params(action: &str) -> Value {
    match action {
        "api.configure" => json!({"workspaceId": "w1", "enabled": true, "port": 47616}),
        "api.clients.issue" => json!({"workspaceId": "w1", "name": "Agent", "grant": {}}),
        "api.clients.update" => json!({"workspaceId": "w1", "id": "c1", "grant": {}}),
        "api.clients.revoke" | "api.sessions.stop" => json!({"workspaceId": "w1", "id": "c1"}),
        "api.clients.activity" => json!({"workspaceId": "w1", "clientId": "c1"}),
        "cli.install.add" | "cli.install.remove" => json!({"workspaceId": "w1", "dir": "/usr/local/bin"}),
        _ => json!({"workspaceId": "w1"}),
    }
}

/// Every caller but the person.
fn others(k: &mut Kernel) -> Vec<Caller> {
    let (api, _) = k.issue_client("api", grant(), ClientKind::Api).unwrap();
    let (cli, _) = k.issue_client("cli", grant(), ClientKind::Cli).unwrap();
    k.open_agent_session("s1", "w1", None, Some("Tidy citations"), None).unwrap();
    vec![
        api.caller(),
        cli.caller(),
        Caller::Agent { session_id: "s1".into() },
        Caller::Plugin { plugin_id: "org.key.feeds".into() },
        Caller::Plugin { plugin_id: "org.key.agent".into() },
    ]
}

/// What reads state only: plain exposed actions.
const READS: &[&str] = &["api.status", "cli.install.status"];

/// The external callers: API and CLI clients and an agent session.
fn clients(k: &mut Kernel) -> Vec<Caller> {
    others(k).into_iter().filter(Caller::is_external).collect()
}

#[test]
fn clients_reach_the_settings_actions_and_changes_ask_the_person() {
    let mut k = kernel();
    let ui = Caller::Ui { window_id: 1 };
    for action in SETTINGS {
        assert_eq!(decide(&mut k, &ui, action, params(action)), (Some(Route::Main), "allow".into(), 200), "{action} from a workspace shell");
    }
    for caller in clients(&mut k) {
        for action in SETTINGS {
            let (_, code, _) = decide(&mut k, &caller, action, params(action));
            let want = if READS.contains(action) { "allow" } else { "confirm" };
            assert_eq!(code, want, "{action} for {caller}");
        }
        assert_eq!(decide(&mut k, &caller, "library.summary.get", json!({"workspaceId": "w1"})).1, "allow", "{caller}");
    }
}

#[test]
fn in_keys_windows_only_a_workspace_shell_runs_the_changes() {
    let mut k = kernel();
    let ui = Caller::Ui { window_id: 1 };
    for action in SETTINGS.iter().filter(|a| !READS.contains(a)) {
        for (caller, origin) in [(&ui, Some("view")), (&ui, None), (&Caller::Main, None), (&Caller::Main, Some("shell"))] {
            let (_, code, status) = decide_from(&mut k, caller, origin, action, params(action));
            assert_eq!((code.as_str(), status), ("scope_denied", 403), "{action} for {caller} from {origin:?}");
        }
    }
    // The reads, and a person-only action that is not shell-only, run from a view and for main.
    for action in READS.iter().chain(["browserBridge.status"].iter()) {
        for (caller, origin) in [(&ui, Some("view")), (&Caller::Main, None)] {
            assert_eq!(decide_from(&mut k, caller, origin, action, json!({"workspaceId": "w1"})).1, "allow", "{action} for {caller}");
        }
    }
    // An unknown origin is refused by the call's parsing, not taken for the shell.
    let bad: Result<Call, _> = serde_json::from_value(json!({"caller": ui, "action": "api.status", "params": {"workspaceId": "w1"}, "facts": {"origin": "settings"}}));
    assert!(bad.is_err());
}

#[test]
fn the_settings_actions_are_listed_to_every_client() {
    let mut k = kernel();
    let specs: Vec<SpecFacts> = SETTINGS
        .iter()
        .chain(["library.summary.get"].iter())
        .map(|name| SpecFacts { name: (*name).into(), mutates: false, destructive: false, target: None })
        .collect();
    let names = |listed: Vec<(String, bool)>| listed.into_iter().map(|(name, _)| name).collect::<Vec<_>>();
    let mine = names(k.visible(&Caller::Ui { window_id: 1 }, None, &specs).unwrap());
    assert_eq!(mine.len(), SETTINGS.len() + 1, "{mine:?}");
    for caller in clients(&mut k) {
        let grant = matches!(caller, Caller::Api { .. } | Caller::Cli { .. }).then(grant);
        let theirs = names(k.visible(&caller, grant, &specs).unwrap_or_default());
        assert_eq!(theirs, mine, "{caller}");
    }
}

#[test]
fn the_settings_actions_of_a_plugin_that_is_off_are_refused_as_off() {
    let mut k = kernel();
    k.disable("org.key.api").unwrap();
    assert_eq!(decide(&mut k, &Caller::Ui { window_id: 1 }, "api.status", json!({"workspaceId": "w1"})).1, "plugin_disabled");
    assert_eq!(decide(&mut k, &Caller::Ui { window_id: 1 }, "cli.install.status", json!({"workspaceId": "w1"})).1, "plugin_disabled");
    k.enable("org.key.cli").unwrap();
    assert_eq!(decide(&mut k, &Caller::Ui { window_id: 1 }, "api.status", json!({"workspaceId": "w1"})).1, "allow");
}
