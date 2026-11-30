//! `kernel.permissions` (K9): API clients with hashed tokens, the migration from main's store,
//! revocation, agent sessions, the app plugins' boundaries, plugin grants and the per-caller
//! activity trail.
use key_kernel::host::{Host, read_frame, write_frame};
use key_kernel::permissions::{LegacyClient, digest};
use key_kernel::policy::{Call, Verdict};
use key_kernel::{Audit, Caller, ClientKind, Grant, Kernel, Permissions, PluginGrant, Registry};
use serde_json::{Value, json};
use std::io::Cursor;
use std::path::{Path, PathBuf};

fn plugins() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../plugins/first-party")
}

fn kernel(dir: Option<&Path>) -> Kernel {
    let k = Kernel::new(
        Registry::load_dir(&plugins()).unwrap(),
        Audit::memory(),
        dir.map(|d| d.join("plugins.json")),
    );
    match dir {
        Some(d) => k.with_permissions(Permissions::open(d.join("permissions.json"))),
        None => k,
    }
}

fn grant() -> Grant {
    Grant {
        read_only: false,
        workspace_ids: Some(vec!["w1".into()]),
        action_names: None,
        preapproved_destructive: false,
        os: vec![],
        open_external_url: false,
        file_roots: vec![],
    }
}

fn call(caller: Caller, action: &str, workspace: &str, attached: Option<Grant>) -> Call {
    let mut c: Call = serde_json::from_value(json!({"caller": caller, "action": action, "params": {"workspaceId": workspace}, "workspaceId": workspace})).unwrap();
    c.grant = attached;
    c
}

fn code(v: &Verdict) -> &str {
    match v {
        Verdict::Refuse { code, .. } => code,
        Verdict::Confirm { .. } => "confirm",
        Verdict::Allow => "allow",
    }
}

#[test]
fn tokens_are_stored_hashed_and_authenticate_after_a_restart() {
    let dir = tempfile::tempdir().unwrap();
    let (client, token) = {
        let mut k = kernel(Some(dir.path()));
        k.issue_client("  Research agent ", grant(), ClientKind::Api)
            .unwrap()
    };
    assert!(token.starts_with("key_") && token.len() == 47);
    assert_eq!(client.name, "Research agent");
    let file = dir.path().join("permissions.json");
    let text = std::fs::read_to_string(&file).unwrap();
    assert!(
        !text.contains(&token) && !text.contains(&token[4..]),
        "the token is never stored"
    );
    assert!(text.contains(&digest(&token)), "only its SHA-256 digest");
    use std::os::unix::fs::PermissionsExt;
    assert_eq!(
        std::fs::metadata(&file).unwrap().permissions().mode() & 0o777,
        0o600
    );

    let mut k = kernel(Some(dir.path()));
    assert_eq!(k.permissions.authenticate(&token), Some(client.clone()));
    assert_eq!(
        k.permissions.authenticate(&format!("{}x", &token[..46])),
        None
    );
    assert_eq!(
        k.permissions
            .authenticate(&format!("key_{}", "A".repeat(43))),
        None
    );
    let caller = client.caller();
    assert_eq!(
        caller,
        Caller::Api {
            client_id: client.id.clone()
        }
    );
    assert_eq!(
        code(
            &k.decide(call(caller.clone(), "library.summary.get", "w1", None))
                .verdict
        ),
        "allow"
    );
    assert_eq!(
        code(
            &k.decide(call(caller.clone(), "library.summary.get", "w2", None))
                .verdict
        ),
        "scope_denied",
        "the stored grant's workspaces"
    );
    let everything = Grant {
        workspace_ids: None,
        ..grant()
    };
    assert_eq!(
        code(
            &k.decide(call(caller, "library.summary.get", "w2", Some(everything)))
                .verdict
        ),
        "scope_denied",
        "a grant main attaches cannot widen a stored client"
    );
}

#[test]
fn revoking_refuses_at_once_and_survives_a_restart() {
    let dir = tempfile::tempdir().unwrap();
    let mut k = kernel(Some(dir.path()));
    let (keep, _) = k.issue_client("one", grant(), ClientKind::Api).unwrap();
    let (gone, token) = k.issue_client("two", grant(), ClientKind::Cli).unwrap();
    assert_eq!(
        gone.caller(),
        Caller::Cli {
            client_id: gone.id.clone()
        },
        "pairing makes CLI callers"
    );
    k.take_events();
    assert!(k.revoke_client(&gone.id).unwrap());
    assert!(!k.revoke_client(&gone.id).unwrap());
    assert_eq!(
        k.take_events()
            .iter()
            .map(|e| e.name.as_str())
            .collect::<Vec<_>>(),
        ["client.revoked"]
    );
    assert_eq!(k.permissions.authenticate(&token), None);
    let d = k.decide(call(
        gone.caller(),
        "library.summary.get",
        "w1",
        Some(grant()),
    ));
    assert_eq!(
        (
            code(&d.verdict),
            matches!(d.verdict, Verdict::Refuse { status: 401, .. })
        ),
        ("unauthorized", true),
        "a revoked id stays refused whatever main attaches"
    );
    let k = kernel(Some(dir.path()));
    assert_eq!(k.permissions.list(), vec![keep]);
}

#[test]
fn main_s_old_clients_migrate_with_their_digests() {
    let dir = tempfile::tempdir().unwrap();
    let token = format!("key_{}", "b".repeat(43));
    let legacy: Vec<LegacyClient> = serde_json::from_value(json!([
        {"id": "c-old", "name": "Old agent", "createdAt": "2026-10-01T09:00:00.000Z", "digest": digest(&token),
         "grant": {"readOnly": true, "workspaceIds": null, "actionNames": ["library.*"], "preapprovedDestructive": false, "os": [], "openExternalUrl": false, "fileRoots": []}},
        {"id": "c-bad", "name": "Bad", "createdAt": "2026-10-01T09:00:00.000Z", "digest": "nothex",
         "grant": {"readOnly": true, "workspaceIds": null, "actionNames": null, "preapprovedDestructive": false, "os": [], "openExternalUrl": false, "fileRoots": []}}
    ]))
    .unwrap();
    let mut k = kernel(Some(dir.path()));
    assert_eq!(
        k.permissions.import(legacy.clone()).unwrap(),
        1,
        "invalid records are skipped"
    );
    assert_eq!(
        k.permissions.import(legacy).unwrap(),
        0,
        "importing twice adds nothing"
    );
    let k = kernel(Some(dir.path()));
    let client = k
        .permissions
        .authenticate(&token)
        .expect("the old token still works");
    assert_eq!(
        (client.id.as_str(), client.kind, client.grant.read_only),
        ("c-old", ClientKind::Api, true)
    );
}

#[test]
fn grants_are_validated_by_the_kernel() {
    let mut k = kernel(None);
    let bad = [
        Grant {
            workspace_ids: Some(vec!["all".into()]),
            ..grant()
        },
        Grant {
            workspace_ids: Some(vec!["w".into(), "w".into()]),
            ..grant()
        },
        Grant {
            file_roots: vec!["relative".into()],
            ..grant()
        },
        Grant {
            read_only: true,
            preapproved_destructive: true,
            ..grant()
        },
        Grant {
            action_names: Some(vec!["ui..tab".into()]),
            ..grant()
        },
    ];
    for g in bad {
        assert_eq!(
            k.issue_client("x", g, ClientKind::Api).unwrap_err(),
            "Invalid API grant"
        );
    }
    assert!(k.issue_client(" ", grant(), ClientKind::Api).is_err());
    let dir = tempfile::tempdir().unwrap();
    let (client, _) = k
        .issue_client(
            "files",
            Grant {
                file_roots: vec![format!("{}/./", dir.path().display())],
                ..grant()
            },
            ClientKind::Api,
        )
        .unwrap();
    assert_eq!(
        client.grant.file_roots,
        vec![
            std::fs::canonicalize(dir.path())
                .unwrap()
                .to_string_lossy()
                .to_string()
        ],
        "roots are canonical"
    );
    let narrowed = k
        .update_client(
            &client.id,
            Grant {
                action_names: Some(vec!["library.*".into()]),
                ..grant()
            },
        )
        .unwrap();
    assert_eq!(
        code(
            &k.decide(call(narrowed.caller(), "note.save", "w1", None))
                .verdict
        ),
        "scope_denied",
        "per-action grants decide the next call"
    );
}

#[test]
fn turning_off_an_app_plugin_stops_its_callers_and_turning_it_on_restores_them() {
    let folder = tempfile::tempdir().unwrap();
    let mut k = kernel(None);
    let (api, _) = k.issue_client("api", grant(), ClientKind::Api).unwrap();
    let (cli, _) = k.issue_client("cli", grant(), ClientKind::Cli).unwrap();
    k.open_agent_session(
        "s1",
        "w1",
        folder.path().to_str(),
        Some("Tidy citations"),
        None,
    )
    .unwrap();
    let agent = Caller::Agent {
        session_id: "s1".into(),
    };
    let ok = |k: &mut Kernel, c: &Caller| {
        code(
            &k.decide(call(c.clone(), "library.summary.get", "w1", None))
                .verdict,
        )
        .to_string()
    };

    k.disable("org.key.cli").unwrap();
    assert_eq!(
        (ok(&mut k, &cli.caller()), ok(&mut k, &api.caller())),
        ("plugin_disabled".into(), "allow".into())
    );
    assert!(
        k.issue_client("pair", grant(), ClientKind::Cli)
            .unwrap_err()
            .contains("Command Line is turned off"),
        "no pairing while the CLI is off"
    );
    k.enable("org.key.cli").unwrap();
    assert_eq!(ok(&mut k, &cli.caller()), "allow");

    assert_eq!(
        k.disable("org.key.api").unwrap(),
        ["org.key.cli", "org.key.api"],
        "the CLI needs the API"
    );
    assert_eq!(
        (ok(&mut k, &api.caller()), ok(&mut k, &cli.caller())),
        ("plugin_disabled".into(), "plugin_disabled".into())
    );
    assert_eq!(
        code(&k.scope_workspace(&api.caller(), None, "w1")),
        "plugin_disabled"
    );
    assert_eq!(
        code(&k.scope_workspace_for(&cli.caller(), None, "w1", Some("library.summary"), Some("rest"))),
        "plugin_disabled"
    );
    let logged = k.audit.activity(&[cli.caller().to_string()], 1);
    assert_eq!(
        (logged[0].action.as_str(), logged[0].outcome.as_str(), logged[0].code.as_deref(), logged[0].via.as_deref()),
        ("library.summary.get", "refused", Some("plugin_disabled"), Some("rest")),
        "refusals before a decision are in the trail"
    );
    k.enable("org.key.cli").unwrap();
    assert_eq!(
        (ok(&mut k, &api.caller()), ok(&mut k, &cli.caller())),
        ("allow".into(), "allow".into()),
        "clients outlive a restart of their plugin"
    );

    assert_eq!(ok(&mut k, &agent), "allow");
    k.disable("org.key.agent").unwrap();
    assert!(k.agent_sessions().is_empty(), "sessions end with the agent");
    assert_eq!(ok(&mut k, &agent), "plugin_disabled");
    assert!(
        k.open_agent_session("s2", "w1", None, None, None)
            .unwrap_err()
            .contains("Agent is turned off")
    );
    k.enable("org.key.agent").unwrap();
    assert!(
        matches!(
            k.decide(call(agent, "library.summary.get", "w1", None))
                .verdict,
            Verdict::Refuse { status: 401, .. }
        ),
        "a closed session stays closed"
    );
    k.open_agent_session("s2", "w1", None, None, None).unwrap();
    assert_eq!(
        ok(
            &mut k,
            &Caller::Agent {
                session_id: "s2".into()
            }
        ),
        "allow"
    );
}

#[test]
fn agent_sessions_hold_their_working_folder_in_the_kernel() {
    let folder = tempfile::tempdir().unwrap();
    let mut k = kernel(None);
    let linked = folder.path().join("link");
    std::os::unix::fs::symlink(folder.path(), &linked).unwrap();
    let grant = k
        .open_agent_session(
            "s1",
            "w1",
            linked.to_str(),
            Some("Fix the bibliography"),
            Some("2026-11-30T10:00:00.000Z"),
        )
        .unwrap();
    let canonical = std::fs::canonicalize(folder.path())
        .unwrap()
        .to_string_lossy()
        .to_string();
    assert_eq!(grant.file_roots, vec![canonical.clone()]);
    for none in ["/", "relative", "/does/not/exist"] {
        assert!(
            k.open_agent_session("s-none", "w1", Some(none), None, None)
                .unwrap()
                .file_roots
                .is_empty(),
            "{none} grants no files"
        );
    }
    let sessions = k.agent_sessions();
    let s1 = sessions.iter().find(|s| s.session_id == "s1").unwrap();
    assert_eq!(
        (
            s1.name.as_str(),
            s1.workspace_id.as_str(),
            s1.folder.as_deref(),
            s1.opened_at.as_str()
        ),
        (
            "Fix the bibliography",
            "w1",
            Some(canonical.as_str()),
            "2026-11-30T10:00:00.000Z"
        )
    );
    k.close_caller(&Caller::Agent {
        session_id: "s1".into(),
    });
    assert!(k.agent_sessions().iter().all(|s| s.session_id != "s1"));
}

#[test]
fn plugin_grants_narrow_workspaces_and_actions() {
    let dir = tempfile::tempdir().unwrap();
    let mut k = kernel(Some(dir.path()));
    let zotero = Caller::Plugin {
        plugin_id: "org.key.agent".into(),
    };
    let ok = |k: &mut Kernel, action: &str, ws: &str| {
        code(&k.decide(call(zotero.clone(), action, ws, None)).verdict).to_string()
    };
    assert_eq!(
        ok(&mut k, "library.summary.get", "w2"),
        "allow",
        "no record: the manifest's grant everywhere"
    );
    k.set_plugin_grant(
        "org.key.agent",
        PluginGrant {
            workspace_ids: Some(vec!["w1".into()]),
            action_names: Some(vec!["library.*".into()]),
        },
    )
    .unwrap();
    assert_eq!(ok(&mut k, "library.summary.get", "w2"), "scope_denied");
    assert_eq!(ok(&mut k, "library.summary.get", "w1"), "allow");
    assert_eq!(ok(&mut k, "note.save", "w1"), "scope_denied");
    let visible = k
        .visible(
            &zotero,
            None,
            &[
                serde_json::from_value(json!({"name": "note.save"})).unwrap(),
                serde_json::from_value(json!({"name": "library.summary.get"})).unwrap(),
            ],
        )
        .unwrap();
    assert_eq!(
        visible.iter().map(|(n, _)| n.as_str()).collect::<Vec<_>>(),
        ["library.summary.get"]
    );
    let mut k = kernel(Some(dir.path()));
    assert_eq!(
        ok(&mut k, "library.summary.get", "w2"),
        "scope_denied",
        "plugin grants persist"
    );
    k.set_plugin_grant("org.key.agent", PluginGrant::default())
        .unwrap();
    assert_eq!(ok(&mut k, "library.summary.get", "w2"), "allow");
    assert!(
        k.set_plugin_grant("org.example.none", PluginGrant::default())
            .is_err()
    );
}

fn send(host: &mut Host, command: &str, args: Value) -> Value {
    let mut input = Vec::new();
    write_frame(
        &mut input,
        &json!({"id": 1, "command": command, "args": args}),
    )
    .unwrap();
    let mut output = Vec::new();
    host.serve(&mut Cursor::new(input), &mut output).unwrap();
    let mut reader = Cursor::new(output);
    let reply = std::iter::from_fn(|| read_frame(&mut reader).unwrap())
        .find(|f| f["id"] == 1)
        .unwrap();
    assert_eq!(reply["ok"], true, "{command}: {reply}");
    reply["result"].clone()
}

#[test]
fn one_audit_trail_per_client_across_rest_mcp_and_cli() {
    let dir = tempfile::tempdir().unwrap();
    let mut host = Host {
        kernel: kernel(Some(dir.path())),
        secrets: None,
    };
    let g = json!({"readOnly": true, "workspaceIds": ["w1"], "actionNames": null, "preapprovedDestructive": false, "os": [], "openExternalUrl": false, "fileRoots": []});
    let issued = send(
        &mut host,
        "clients.issue",
        json!({"name": "agent", "grant": g}),
    );
    let paired = send(
        &mut host,
        "clients.issue",
        json!({"name": "key on Mac", "grant": g, "kind": "cli"}),
    );
    let (a, c) = (
        issued["client"]["id"].as_str().unwrap().to_string(),
        paired["client"]["id"].as_str().unwrap().to_string(),
    );
    let api = json!({"kind": "api", "clientId": a});
    let cli = json!({"kind": "cli", "clientId": c});
    let who = send(
        &mut host,
        "clients.authenticate",
        json!({"token": issued["token"]}),
    );
    assert_eq!(
        who["caller"], api,
        "the kernel names the caller main stamps"
    );
    assert_eq!(who["client"]["name"], "agent");
    assert_eq!(
        send(
            &mut host,
            "clients.authenticate",
            json!({"token": "key_nope"})
        ),
        json!({"caller": null, "client": null})
    );
    let d = send(
        &mut host,
        "actions.decide",
        json!({"caller": api, "action": "library.summary.get", "params": {"workspaceId": "w1", "query": "secret words"}, "workspaceId": "w1", "via": "rest"}),
    );
    send(
        &mut host,
        "actions.complete",
        json!({"decision": d["id"], "outcome": "ok"}),
    );
    send(
        &mut host,
        "actions.decide",
        json!({"caller": api, "action": "note.save", "params": {"workspaceId": "w1", "body": "private"}, "workspaceId": "w1", "via": "mcp"}),
    );
    send(
        &mut host,
        "actions.decide",
        json!({"caller": cli, "action": "library.summary.get", "params": {"workspaceId": "w1"}, "workspaceId": "w1", "via": "rest"}),
    );
    let mine = send(&mut host, "clients.activity", json!({"id": a, "limit": 10}));
    let activity = mine["activity"].as_array().unwrap();
    assert_eq!(activity.len(), 2);
    assert_eq!(
        (
            activity[0]["action"].as_str(),
            activity[0]["via"].as_str(),
            activity[0]["outcome"].as_str(),
            activity[0]["code"].as_str()
        ),
        (
            Some("note.save"),
            Some("mcp"),
            Some("refused"),
            Some("scope_denied")
        )
    );
    assert_eq!(
        (
            activity[1]["action"].as_str(),
            activity[1]["via"].as_str(),
            activity[1]["outcome"].as_str()
        ),
        (Some("library.summary.get"), Some("rest"), Some("ok"))
    );
    assert_eq!(
        send(&mut host, "clients.activity", json!({"id": c}))["activity"]
            .as_array()
            .unwrap()
            .len(),
        1,
        "each client sees only its own calls"
    );
    let log = send(&mut host, "audit.read", json!({"limit": 500}));
    let text = serde_json::to_string(&(log, mine)).unwrap();
    assert!(
        !text.contains("secret words") && !text.contains("private"),
        "parameters are never kept"
    );
    assert!(
        !send(&mut host, "clients.list", json!({}))
            .to_string()
            .contains("digest"),
        "digests never leave the kernel"
    );
    assert_eq!(
        send(&mut host, "clients.revoke", json!({"id": c})),
        json!({"revoked": true})
    );
    assert_eq!(
        send(&mut host, "clients.list", json!({}))["clients"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    send(
        &mut host,
        "callers.openAgent",
        json!({"sessionId": "s1", "workspaceId": "w1", "name": "Agent thread"}),
    );
    assert_eq!(
        send(&mut host, "callers.list", json!({}))["agents"][0]["name"],
        "Agent thread"
    );
    send(
        &mut host,
        "grants.plugin.set",
        json!({"plugin": "org.key.zotero", "workspaceIds": ["w1"]}),
    );
    assert_eq!(
        send(
            &mut host,
            "grants.plugin.get",
            json!({"plugin": "org.key.zotero"})
        )["grant"]["workspaceIds"],
        json!(["w1"])
    );
}
