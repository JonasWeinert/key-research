//! Settings › Local API and › Command Line are person-only actions (`personOnly` in
//! plugins/org.key.api and org.key.cli): only the person, in Key's own windows, runs them. API
//! and CLI clients, agent sessions and plugins are refused (`scope_denied`) and never see them
//! listed, so no caller can mint a token, change the listener or write to the shell's PATH.
use key_kernel::policy::{Call, Verdict};
use key_kernel::{Audit, Caller, ClientKind, Grant, Kernel, Registry, Route, SpecFacts};
use serde_json::{Value, json};
use std::path::PathBuf;

const SETTINGS: &[&str] = &[
    "api.status",
    "api.configure",
    "api.clients.issue",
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

fn decide(k: &mut Kernel, caller: &Caller, action: &str, params: Value) -> (Option<Route>, String, u16) {
    let mut call: Call = serde_json::from_value(json!({"caller": caller, "action": action, "params": params})).unwrap();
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

fn params(action: &str) -> Value {
    match action {
        "api.configure" => json!({"workspaceId": "w1", "enabled": true, "port": 47616}),
        "api.clients.issue" => json!({"workspaceId": "w1", "name": "Agent", "grant": {}}),
        "api.clients.revoke" | "api.sessions.stop" => json!({"workspaceId": "w1", "id": "c1"}),
        "api.clients.activity" => json!({"workspaceId": "w1", "clientId": "c1"}),
        "cli.install.add" | "cli.install.remove" => json!({"workspaceId": "w1", "dir": "/usr/local/bin"}),
        _ => json!({"workspaceId": "w1"}),
    }
}

/// Every caller but the person (Key's windows, and main acting for them).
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

#[test]
fn only_the_person_runs_the_settings_actions() {
    let mut k = kernel();
    for person in [Caller::Ui { window_id: 1 }, Caller::Main] {
        for action in SETTINGS {
            assert_eq!(decide(&mut k, &person, action, params(action)), (Some(Route::Main), "allow".into(), 200), "{action} for {person}");
        }
    }
    for caller in others(&mut k) {
        for action in SETTINGS {
            let (_, code, status) = decide(&mut k, &caller, action, params(action));
            assert_eq!((code.as_str(), status), ("scope_denied", 403), "{action} for {caller}");
        }
        // The same caller still runs what its grant allows.
        if !matches!(caller, Caller::Plugin { .. }) {
            assert_eq!(decide(&mut k, &caller, "library.summary.get", json!({"workspaceId": "w1"})).1, "allow", "{caller}");
        }
    }
}

#[test]
fn the_settings_actions_are_listed_to_the_person_alone() {
    let mut k = kernel();
    let specs: Vec<SpecFacts> = SETTINGS
        .iter()
        .chain(["library.summary.get"].iter())
        .map(|name| SpecFacts { name: (*name).into(), mutates: false, destructive: false, target: None })
        .collect();
    let names = |listed: Vec<(String, bool)>| listed.into_iter().map(|(name, _)| name).collect::<Vec<_>>();
    let mine = names(k.visible(&Caller::Ui { window_id: 1 }, None, &specs).unwrap());
    assert_eq!(mine.len(), SETTINGS.len() + 1, "{mine:?}");
    for caller in others(&mut k) {
        let grant = matches!(caller, Caller::Api { .. } | Caller::Cli { .. }).then(grant);
        let theirs = names(k.visible(&caller, grant, &specs).unwrap_or_default());
        assert!(theirs.iter().all(|n| !SETTINGS.contains(&n.as_str())), "{caller}: {theirs:?}");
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
