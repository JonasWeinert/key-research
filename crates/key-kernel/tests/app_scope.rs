//! App-scoped actions (a manifest's `scope: "app"`, plugin-packages.md §2): about the whole app
//! (threads, pairings, syncs over every workspace), they take no `workspaceId`. The kernel skips
//! the workspace checks for them and still applies the caller's action grants and refuses them
//! while their plugin is off. A workspace action still needs the caller's workspace grant.
use key_kernel::policy::{Call, Verdict};
use key_kernel::{Audit, Grant, Kernel, Registry};
use serde_json::{Value, json};
use std::path::PathBuf;

fn kernel() -> Kernel {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../plugins/first-party");
    let registry = Registry::load_dir(&dir).unwrap();
    assert!(registry.issues.is_empty(), "{:?}", registry.issues);
    Kernel::new(registry, Audit::memory(), None)
}

/// An API client allowed `actions` in `workspaces` (none: no workspace at all).
fn grant(workspaces: &[&str], actions: &[&str]) -> Grant {
    Grant {
        read_only: false,
        workspace_ids: Some(workspaces.iter().map(|w| w.to_string()).collect()),
        action_names: Some(actions.iter().map(|a| a.to_string()).collect()),
        preapproved_destructive: true,
        os: vec![],
        open_external_url: false,
        file_roots: vec![],
    }
}

fn decide(k: &mut Kernel, client: &str, grant: Grant, workspace: Option<&str>, action: &str, params: Value) -> String {
    let mut call: Call = serde_json::from_value(json!({"caller": {"kind": "api", "clientId": client}, "action": action, "params": params, "workspaceId": workspace})).unwrap();
    call.grant = Some(grant);
    match k.decide(call).verdict {
        Verdict::Refuse { code, .. } => code,
        Verdict::Confirm { .. } => "confirm".into(),
        Verdict::Allow => "allow".into(),
    }
}

const APP: &[&str] = &["library.zotero.pluginSyncAll", "library.zotero.databaseSyncAll", "library.endnote.syncAll", "library.bibFile.syncAll"];

#[test]
fn an_app_action_needs_no_workspace_and_no_workspace_grant() {
    let mut k = kernel();
    for action in APP {
        let g = grant(&[], &["library.*"]);
        // Without a workspace, and in a workspace the client is not granted.
        assert_eq!(decide(&mut k, "c1", g.clone(), None, action, json!({})), "allow", "{action} without a workspace");
        assert_eq!(decide(&mut k, "c1", g, Some("w9"), action, json!({})), "allow", "{action} in a workspace outside the grant");
    }
}

#[test]
fn a_workspace_action_still_needs_its_workspace_grant() {
    let mut k = kernel();
    let g = grant(&["w1"], &["library.*"]);
    assert_eq!(decide(&mut k, "c2", g.clone(), Some("w1"), "library.zotero.status", json!({"workspaceId": "w1"})), "allow");
    assert_eq!(decide(&mut k, "c2", g.clone(), Some("w2"), "library.zotero.status", json!({"workspaceId": "w2"})), "scope_denied");
    // Nor may its parameters name another workspace than the request's.
    assert_eq!(decide(&mut k, "c2", g, Some("w1"), "library.zotero.status", json!({"workspaceId": "w2"})), "scope_denied");
}

#[test]
fn an_app_action_keeps_the_action_grant_and_the_plugin_switch() {
    let mut k = kernel();
    // The caller's action patterns still apply.
    assert_eq!(decide(&mut k, "c3", grant(&[], &["library.summary.get"]), None, "library.zotero.pluginSyncAll", json!({})), "scope_denied");
    // Read-only clients may not run a syncing (mutating) app action either.
    let read_only = Grant { read_only: true, ..grant(&[], &["library.*"]) };
    assert_eq!(decide(&mut k, "c4", read_only, None, "library.endnote.syncAll", json!({})), "scope_denied");
    // Off, its plugin's app actions are refused by name.
    k.disable("org.key.zotero").unwrap();
    assert_eq!(decide(&mut k, "c5", grant(&[], &["library.*"]), None, "library.zotero.pluginSyncAll", json!({})), "plugin_disabled");
    k.enable("org.key.zotero").unwrap();
    assert_eq!(decide(&mut k, "c5", grant(&[], &["library.*"]), None, "library.zotero.pluginSyncAll", json!({})), "allow");
}

#[test]
fn a_plugin_is_not_asked_for_a_workspace_to_run_an_app_action() {
    let mut k = kernel();
    // First party: the zotero plugin runs its own app job's action as itself, with no workspace.
    let mut call: Call = serde_json::from_value(json!({"caller": {"kind": "plugin", "pluginId": "org.key.zotero"}, "action": "library.zotero.databaseSyncAll", "params": {}})).unwrap();
    call.grant = None;
    assert!(matches!(k.decide(call).verdict, Verdict::Allow));
}

#[test]
fn the_agent_and_the_bridge_are_app_actions() {
    let mut k = kernel();
    // The person runs them without naming a workspace.
    for action in ["agent.threads", "agent.providers", "browserBridge.status"] {
        let call: Call = serde_json::from_value(json!({"caller": {"kind": "ui", "windowId": 1}, "action": action, "params": {}})).unwrap();
        assert!(matches!(k.decide(call).verdict, Verdict::Allow), "{action}");
    }
}
