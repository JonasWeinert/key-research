//! The kernel over Key's real first-party manifests and two small third-party ones.
use key_kernel::policy::{Asker, Call, CallFacts, Verdict, WindowFacts};
use key_kernel::{Audit, Caller, Effect, Grant, Kernel, PluginState, Registry, Route};
use key_plugin_api::{Manifest, OsService};
use serde_json::{Value, json};
use std::path::PathBuf;

fn first_party() -> Vec<Manifest> {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../plugins/first-party");
    let registry = Registry::load_dir(&dir).unwrap();
    assert!(registry.issues.is_empty(), "{:?}", registry.issues);
    registry.order().iter().map(|id| registry.manifest(id).unwrap().clone()).collect()
}

fn user(id: &str, extra: Value) -> Manifest {
    let mut m = json!({
        "manifestVersion": 1, "id": id, "name": id, "version": "1.0.0",
        "publisher": {"id": "org.example", "name": "Example"}, "description": "Test plugin.", "license": "MIT",
        "layer": "user", "keyApi": "^0.1", "runtime": {"kind": "declarative"}
    });
    m.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
    let m: Manifest = serde_json::from_value(m).unwrap();
    m.validate().unwrap();
    m
}

fn provider() -> Manifest {
    user("org.example.alpha", json!({
        "provides": [{"seam": "org.example.alpha.lookup", "version": "1.0.0"}],
        "permissions": [{"permission": {"kind": "provide", "seams": ["org.example.alpha.lookup"]}, "reason": "Offers lookups."}],
        "contributes": {"actions": [{"name": "org.example.alpha.run", "title": "Run", "description": "Runs.", "mutates": false, "params": {"type": "object"}, "result": {"type": "object"}}]}
    }))
}

fn consumer() -> Manifest {
    user("org.example.beta", json!({
        "consumes": [{"seam": "org.example.alpha.lookup", "version": "^1"}],
        "permissions": [{"permission": {"kind": "actions", "patterns": ["library.summary.get", "note.delete", "os.dialog.open"]}, "reason": "Reads the summary."},
                        {"permission": {"kind": "os", "services": ["dialogs"]}, "reason": "Asks for a file."}]
    }))
}

fn kernel(extra: Vec<Manifest>) -> Kernel {
    let mut all = first_party();
    all.extend(extra);
    Kernel::new(Registry::from_manifests(all), Audit::memory(), None)
}

fn call(caller: Caller, action: &str, params: Value) -> Call {
    serde_json::from_value(json!({"caller": caller, "action": action, "params": params})).unwrap()
}

fn api(grant: Grant, action: &str, params: Value) -> Call {
    let mut c = call(Caller::Api { client_id: "c1".into() }, action, params);
    c.grant = Some(grant);
    c.workspace_id = Some("w1".into());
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
fn loads_every_first_party_manifest_kernel_and_shell_always_on() {
    let mut k = kernel(vec![]);
    let list = k.registry.list();
    assert!(list.len() >= 27);
    assert!(list.iter().all(|p| p.state == PluginState::Enabled), "first-party plugins start on");
    assert_eq!(list[0].id, "org.key.kernel");
    assert!(k.disable("org.key.kernel").unwrap_err().contains("always on"));
    assert!(k.disable("org.key.shell").is_err());
    // org.key.cli depends on org.key.api: it comes after it, and goes off with it.
    let order = k.registry.order();
    assert!(order.iter().position(|i| i == "org.key.api") < order.iter().position(|i| i == "org.key.cli"));
    let off = k.disable("org.key.api").unwrap();
    assert_eq!(off, vec!["org.key.cli".to_string(), "org.key.api".into()]);
    let on = k.enable("org.key.cli").unwrap();
    assert_eq!(on, vec!["org.key.api".to_string(), "org.key.cli".into()]);
}

#[test]
fn ownership_and_routes_come_from_the_register() {
    let k = kernel(vec![]);
    for (action, owner, route) in [
        ("review.delete", "org.key.review", Route::Desktop),
        ("library.source.get", "org.key.library", Route::Desktop),
        ("note.save", "org.key.notes", Route::Desktop),
        ("ui.tab.open", "org.key.shell", Route::Ui),
        ("os.share.show", "org.key.kernel", Route::Ui),
        ("office.document.open", "org.key.office", Route::Office),
        ("workspace.get", "org.key.kernel", Route::Main),
        ("fill.driver.start", "org.key.fill", Route::Main),
    ] {
        assert_eq!(k.register.owner(action), Some(owner), "{action}");
        assert_eq!(k.register.route(action), Some(route), "{action}");
    }
}

#[test]
fn disabling_refuses_owned_actions_for_every_caller_and_enabling_restores_them() {
    let mut k = kernel(vec![]);
    k.disable("org.key.review").unwrap();
    for caller in [Caller::Ui { window_id: 1 }, Caller::Main, Caller::Api { client_id: "c1".into() }] {
        let mut c = call(caller, "review.list", json!({"workspaceId": "w1"}));
        c.grant = Some(Grant::person());
        let d = k.decide(c);
        assert_eq!(code(&d.verdict), "plugin_disabled");
        if let Verdict::Refuse { message, status, .. } = &d.verdict {
            assert!(message.contains("Systematic") || message.contains("turned off"), "{message}");
            assert_eq!(*status, 403);
        }
    }
    // Discovery hides them too.
    let specs: Vec<_> = ["review.list", "library.summary.get"].iter().map(|n| serde_json::from_value(json!({"name": n})).unwrap()).collect();
    let visible = k.visible(&Caller::Ui { window_id: 1 }, None, &specs).unwrap();
    assert_eq!(visible.iter().map(|(n, _)| n.as_str()).collect::<Vec<_>>(), ["library.summary.get"]);
    k.enable("org.key.review").unwrap();
    assert_eq!(code(&k.decide(call(Caller::Ui { window_id: 1 }, "review.list", json!({}))).verdict), "allow");
}

#[test]
fn registrations_unwind_in_reverse_on_disable_and_return_on_enable() {
    let mut k = kernel(vec![provider(), consumer()]);
    // Third-party plugins stay off until the person turns them on; beta needs alpha.
    assert_eq!(k.registry.state("org.example.beta"), Some(PluginState::Disabled));
    assert_eq!(k.enable("org.example.beta").unwrap(), vec!["org.example.alpha".to_string(), "org.example.beta".into()]);
    assert_eq!(k.seams.providers("org.example.alpha.lookup")[0].plugin, "org.example.alpha");
    k.register_effect("org.example.alpha", Effect::External { label: "panel".into() }).unwrap();
    assert_eq!(k.register.owner("org.example.alpha.run"), Some("org.example.alpha"));
    assert_eq!(k.register.route("org.example.alpha.run"), Some(Route::Plugin));
    assert_eq!(k.registry.effects("org.example.alpha").len(), 3);
    let off = k.disable("org.example.alpha").unwrap();
    assert_eq!(off, vec!["org.example.beta".to_string(), "org.example.alpha".into()]);
    assert!(k.registry.effects("org.example.alpha").is_empty());
    assert!(k.seams.providers("org.example.alpha.lookup").is_empty());
    assert_eq!(k.register.owner("org.example.alpha.run"), Some("org.example.alpha"), "ownership is declared, on or off");
    assert_eq!(code(&k.decide(call(Caller::Ui { window_id: 1 }, "org.example.alpha.run", json!({}))).verdict), "plugin_disabled");
    let seam = k.seams.list().into_iter().find(|s| s.seam == "org.example.alpha.lookup").unwrap();
    assert!(seam.consumers.is_empty());
    let events: Vec<_> = k.take_events().into_iter().map(|e| e.payload["id"].as_str().unwrap().to_string()).collect();
    assert!(events.ends_with(&["org.example.beta".to_string(), "org.example.alpha".into()]));
    k.enable("org.example.alpha").unwrap();
    assert_eq!(k.register.owner("org.example.alpha.run"), Some("org.example.alpha"));
    assert_eq!(k.registry.state("org.example.beta"), Some(PluginState::Disabled), "dependents stay off until asked");
}

#[test]
fn sealed_seams_reject_providers_choices_and_interception() {
    let mut k = kernel(vec![provider()]);
    k.enable("org.example.alpha").unwrap();
    for seam in ["kernel.secrets", "kernel.history", "os.dialogs", "os.dragOut", "kernel.audit", "kernel.scheduler"] {
        let e = k.register_effect("org.example.alpha", Effect::Seam { seam: seam.into() }).unwrap_err();
        assert!(e.contains("sealed"), "{seam}: {e}");
        assert!(k.seams.choose(seam, "org.example.alpha").is_err());
        assert_eq!(k.seams.providers(seam)[0].plugin, "kernel");
    }
    // Another plugin's namespace is not a seam to define.
    assert!(k.register_effect("org.example.alpha", Effect::Seam { seam: "org.key.pdf.x".into() }).is_err());
    // An open kernel seam may be replaced.
    assert!(k.register_effect("org.example.alpha", Effect::Seam { seam: "os.mail".into() }).is_ok());
    k.seams.choose("os.mail", "org.example.alpha").unwrap();
    assert_eq!(k.seams.providers("os.mail")[0].plugin, "org.example.alpha");
    // Intercepting needs the permission; sealed actions are never intercepted.
    assert!(k.register_effect("org.example.alpha", Effect::Hook { hook: "action.run".into() }).is_err());
    k.register_effect("org.key.library", Effect::Hook { hook: "action.run".into() }).unwrap();
    assert_eq!(k.interceptors("library.source.get"), ["org.key.library"]);
    assert!(k.interceptors("history.undo").is_empty());
    assert!(k.interceptors("os.dialog.open").is_empty());
    // A plugin cannot claim a sealed action.
    assert!(k.register_effect("org.key.library", Effect::Actions { patterns: vec!["history.purge".into()] }).is_err());
}

#[test]
fn grants_decide_for_external_callers() {
    let mut k = kernel(vec![]);
    let read_only = Grant { read_only: true, workspace_ids: Some(vec!["w1".into()]), action_names: Some(vec!["library.summary.get".into(), "library.source.update".into()]), preapproved_destructive: false, os: vec![], open_external_url: false, file_roots: vec![] };
    assert_eq!(code(&k.decide(api(read_only.clone(), "library.summary.get", json!({"workspaceId": "w1"}))).verdict), "allow");
    let d = k.decide(api(read_only.clone(), "library.source.update", json!({"workspaceId": "w1", "ids": []})));
    assert_eq!(d.verdict, Verdict::Refuse { status: 403, code: "scope_denied".into(), message: "This API client is read-only".into() });
    assert!(matches!(k.decide(api(read_only.clone(), "library.source.get", json!({"workspaceId": "w1"}))).verdict, Verdict::Refuse { ref message, .. } if message == "Action is outside this client's grant"));
    assert!(matches!(k.decide(api(read_only.clone(), "library.summary.get", json!({"workspaceId": "w2"}))).verdict, Verdict::Refuse { ref message, .. } if message == "Action workspace differs from the request workspace"));
    let mut elsewhere = api(read_only, "library.summary.get", json!({}));
    elsewhere.workspace_id = Some("w2".into());
    assert!(matches!(k.decide(elsewhere).verdict, Verdict::Refuse { ref message, .. } if message == "Workspace is outside this client's grant"));
    // Destructive asks unless pre-approved; sealed OS services always ask; links need their permission.
    let mut open = Grant::person();
    open.preapproved_destructive = false;
    assert_eq!(k.decide(api(open.clone(), "note.delete", json!({"workspaceId": "w1", "id": "n"}))).verdict, Verdict::Confirm { by: Asker::Key, reason: "destructive".into() });
    let mut confirmed = api(open.clone(), "note.delete", json!({"workspaceId": "w1", "id": "n"}));
    confirmed.confirmed = true;
    assert_eq!(code(&k.decide(confirmed).verdict), "allow");
    assert_eq!(code(&k.decide(api(Grant::person(), "os.drag.start", json!({"windowId": 1}))).verdict), "confirm");
    let mut no_links = Grant::person();
    no_links.open_external_url = false;
    no_links.os = vec![OsService::Share];
    assert!(matches!(k.decide(api(no_links.clone(), "os.url.open", json!({"windowId": 1, "url": "https://x"}))).verdict, Verdict::Refuse { ref message, .. } if message == "This action needs the openExternalUrl permission"));
    assert!(matches!(k.decide(api(no_links, "os.dialog.open", json!({"windowId": 1}))).verdict, Verdict::Refuse { ref message, .. } if message.contains("os [dialogs]")));
    // Revoked: no grant attached and none held.
    let mut gone = call(Caller::Api { client_id: "never".into() }, "library.summary.get", json!({}));
    gone.workspace_id = Some("w1".into());
    assert!(matches!(k.decide(gone).verdict, Verdict::Refuse { status: 401, .. }));
}

#[test]
fn windows_files_and_office_documents_stay_inside_the_grant() {
    let mut k = kernel(vec![]);
    let dir = tempfile::tempdir().unwrap();
    let root = std::fs::canonicalize(dir.path()).unwrap();
    std::fs::write(root.join("in.docx"), b"x").unwrap();
    let mut grant = Grant::person();
    grant.workspace_ids = Some(vec!["w1".into()]);
    grant.file_roots = vec![root.to_string_lossy().into()];
    let mut c = api(grant.clone(), "ui.tab.activate", json!({"windowId": 1, "tabId": "t"}));
    c.facts = CallFacts { window: Some(WindowFacts { window_id: 1, workspace_id: "w1".into(), view_workspace_ids: vec![Some("w1".into()), Some("w2".into())] }), ..CallFacts::default() };
    assert!(matches!(k.decide(c).verdict, Verdict::Refuse { ref message, .. } if message == "Window is outside this client's workspace grant"));
    assert_eq!(code(&k.decide(api(grant.clone(), "os.file.reveal", json!({"windowId": 1, "path": root.join("in.docx")}))).verdict), "allow");
    assert_eq!(code(&k.decide(api(grant.clone(), "os.file.reveal", json!({"windowId": 1, "path": "/etc/hosts"}))).verdict), "scope_denied");
    assert_eq!(code(&k.decide(api(grant.clone(), "os.file.reveal", json!({"windowId": 1, "path": format!("{}/../../etc/hosts", root.display())}))).verdict), "scope_denied");
    let spec = serde_json::from_value(json!({"name": "office.document.open", "mutates": false, "target": "office"})).unwrap();
    let mut open = api(grant.clone(), "office.document.open", json!({"workspaceId": "w1", "path": root.join("in.docx")}));
    open.spec = Some(spec);
    assert_eq!(code(&k.decide(open).verdict), "allow");
    let mut generic = api(grant.clone(), "office.engine.command", json!({"workspaceId": "w1"}));
    generic.spec = serde_json::from_value(json!({"name": "office.engine.command", "mutates": true})).unwrap();
    assert!(matches!(k.decide(generic).verdict, Verdict::Refuse { ref message, .. } if message.starts_with("Generic Office operations")));
    let mut doc = api(grant, "office.text.find", json!({"workspaceId": "w1", "doc": 3}));
    doc.spec = serde_json::from_value(json!({"name": "office.text.find", "mutates": false})).unwrap();
    doc.facts.document = Some(serde_json::from_value(json!({"owner": "w2"})).unwrap());
    assert!(matches!(k.decide(doc).verdict, Verdict::Refuse { ref message, .. } if message == "Document is outside this client's workspace grant"));
}

#[test]
fn agent_sessions_get_the_kernels_grant_and_ask_their_owner() {
    let mut k = kernel(vec![]);
    let grant = k.open_agent("s1", "w1", Some("/"));
    assert!(grant.file_roots.is_empty(), "the filesystem root is never a session's folder");
    let agent = |action: &str, params: Value| {
        let mut c = call(Caller::Agent { session_id: "s1".into() }, action, params);
        c.workspace_id = Some("w1".into());
        c
    };
    assert_eq!(k.decide(agent("note.delete", json!({"workspaceId": "w1", "id": "n"}))).verdict, Verdict::Confirm { by: Asker::Owner, reason: "destructive".into() });
    assert_eq!(k.decide(agent("os.dialog.open", json!({"windowId": 1}))).verdict, Verdict::Confirm { by: Asker::Key, reason: "sealed".into() });
    assert_eq!(code(&k.decide(agent("os.url.open", json!({"windowId": 1, "url": "https://x"}))).verdict), "scope_denied");
    // A document open in the session's own workspace, its file outside the session's folder:
    // the agent may work on it; one shown in another workspace stays out of reach.
    let outside = std::env::temp_dir().to_string_lossy().into_owned();
    let doc = |owner: &str| {
        let mut c = agent("office.text.find", json!({"workspaceId": "w1", "doc": 3}));
        c.spec = serde_json::from_value(json!({"name": "office.text.find", "mutates": false, "target": "office"})).unwrap();
        c.facts.document = Some(serde_json::from_value(json!({"owner": owner, "path": format!("{outside}/draft.docx")})).unwrap());
        c
    };
    assert_eq!(code(&k.decide(doc("w1")).verdict), "allow");
    assert!(matches!(k.decide(doc("w2")).verdict, Verdict::Refuse { ref message, .. } if message == "Document is outside this client's workspace grant"));
    // An API client with the same workspace still needs the file inside its folders.
    let mut client = doc("w1");
    client.caller = Caller::Api { client_id: "c1".into() };
    client.grant = Some(grant.clone());
    assert_eq!(code(&k.decide(client).verdict), "scope_denied");
    k.close_caller(&Caller::Agent { session_id: "s1".into() });
    assert!(matches!(k.decide(agent("library.summary.get", json!({"workspaceId": "w1"}))).verdict, Verdict::Refuse { status: 401, .. }));
}

#[test]
fn plugins_call_with_their_manifest_grants() {
    let mut k = kernel(vec![provider(), consumer()]);
    let plugin = |action: &str| {
        let mut c = call(Caller::Plugin { plugin_id: "org.example.beta".into() }, action, json!({"workspaceId": "w1"}));
        c.workspace_id = Some("w1".into());
        c
    };
    assert_eq!(code(&k.decide(plugin("library.summary.get")).verdict), "plugin_disabled", "a disabled plugin cannot call");
    k.enable("org.example.beta").unwrap();
    assert_eq!(code(&k.decide(plugin("library.summary.get")).verdict), "confirm", "asked once in w1 (Q13)");
    k.grant_workspace("org.example.beta", Some("w1"), true).unwrap();
    assert_eq!(code(&k.decide(plugin("library.summary.get")).verdict), "allow");
    assert_eq!(code(&k.decide(plugin("library.source.get")).verdict), "scope_denied");
    assert!(matches!(k.decide(plugin("note.delete")).verdict, Verdict::Refuse { ref message, .. } if message == "This API client is read-only"), "writes need itemsWrite");
    assert_eq!(code(&k.decide(plugin("os.dialog.open")).verdict), "confirm");
}

#[test]
fn aliases_resolve_with_their_parameters() {
    let mut k = kernel(vec![]);
    let d = k.decide(call(Caller::Ui { window_id: 1 }, "ui.source.open", json!({"windowId": 1, "sourceId": "s", "read": true})));
    assert_eq!(d.action, "ui.tab.open");
    assert_eq!(d.params, json!({"windowId": 1, "target": {"section": "source", "sourceId": "s", "read": true}}));
    assert_eq!(k.decide(call(Caller::Main, "library.note.save", json!({}))).action, "note.save");
    assert_eq!(k.decide(call(Caller::Main, "ui.tab.splitRight", json!({"windowId": 2}))).params["direction"], "right");
    // The Zotero-only field action is the citation field in Zotero's format; a format given stays.
    let d = k.decide(call(Caller::Main, "office.citation.zoteroField", json!({"items": [{"id": "s"}], "text": "(S)"})));
    assert_eq!((d.action.as_str(), d.params["format"].as_str()), ("office.citation.field", Some("zotero")));
    assert_eq!(k.decide(call(Caller::Main, "office.citation.zoteroField", json!({"format": "key"}))).params["format"], "key");
}

#[test]
fn every_decision_and_result_is_audited() {
    let mut k = kernel(vec![]);
    let before = k.audit.last_seq();
    let allowed = k.decide(call(Caller::Ui { window_id: 1 }, "library.summary.get", json!({"workspaceId": "w1"})));
    let refused = k.decide(api(Grant { read_only: true, ..Grant::person() }, "note.delete", json!({"workspaceId": "w1"})));
    k.complete(allowed.id, "ok", None).unwrap();
    assert!(k.complete(refused.id, "ok", None).is_err(), "only approved calls complete");
    let entries = k.audit.recent(Some(before), 10);
    assert_eq!(entries.len(), 3);
    assert_eq!((entries[0].kind.as_str(), entries[0].caller.as_str(), entries[0].outcome.as_str()), ("decision", "ui:window:1", "allow"));
    assert_eq!((entries[1].caller.as_str(), entries[1].outcome.as_str(), entries[1].detail.as_deref()), ("api:client:c1", "refuse", Some("scope_denied")));
    assert_eq!((entries[2].kind.as_str(), entries[2].subject.as_str(), entries[2].outcome.as_str()), ("result", "library.summary.get", "ok"));
}

#[test]
fn the_audit_log_is_append_only_on_disk_and_choices_persist() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("audit.jsonl");
    {
        let mut k = Kernel::new(Registry::from_manifests(first_party()), Audit::open(path.clone(), 1 << 20).unwrap(), Some(dir.path().join("plugins.json")));
        k.disable("org.key.feeds").unwrap();
        k.decide(call(Caller::Main, "library.summary.get", json!({})));
        k.audit.flush();
    }
    let k = Kernel::new(Registry::from_manifests(first_party()), Audit::open(path.clone(), 1 << 20).unwrap(), Some(dir.path().join("plugins.json")));
    assert_eq!(k.registry.state("org.key.feeds"), Some(PluginState::Disabled));
    let text = std::fs::read_to_string(&path).unwrap();
    let lines: Vec<Value> = text.lines().map(|l| serde_json::from_str(l).unwrap()).collect();
    assert!(lines.iter().any(|l| l["kind"] == "decision" && l["caller"] == "main"));
    assert!(lines.windows(2).all(|w| w[0]["seq"].as_u64() < w[1]["seq"].as_u64()));
    assert!(!text.contains("workspaceId\":\"w"), "parameters are never written");
}

#[test]
fn the_ledger_follows_lifecycle_and_calls() {
    let mut k = kernel(vec![]);
    assert!(k.scheduler.account("org.key.review").is_some(), "plugins that are on are registered");
    assert!(k.scheduler.account("org.key.shell").is_none(), "the shell is not scheduled");
    assert!(k.scheduler.account("org.key.kernel").is_some_and(|a| !a.loaded), "the kernel holds only its idle jobs (K2)");
    let d = k.decide(call(Caller::Ui { window_id: 1 }, "review.list", json!({"workspaceId": "w1"})));
    assert_eq!(code(&d.verdict), "allow");
    assert_eq!(k.registry.state("org.key.review"), Some(PluginState::Active), "a call wakes its owner");
    assert!(k.scheduler.account("org.key.review").unwrap().loaded);
    k.disable("org.key.review").unwrap();
    assert!(k.scheduler.account("org.key.review").is_none(), "a disabled plugin leaves the ledger");
    k.enable("org.key.review").unwrap();
    assert!(k.scheduler.account("org.key.review").is_some());
    let activity = serde_json::to_value(k.scheduler.activity(0)).unwrap();
    assert!(activity.to_string().contains("org.key.review"));
}

#[test]
fn third_party_plugins_ask_once_per_workspace_and_all_workspaces_is_offered() {
    let dir = tempfile::tempdir().unwrap();
    let choices = dir.path().join("plugins.json");
    let mut all = first_party();
    all.push(consumer());
    let mut k = Kernel::new(Registry::from_manifests(all.clone()), Audit::memory(), Some(choices.clone()));
    k.enable("org.example.alpha").ok();
    k.enable("org.example.beta").unwrap();
    let beta = Caller::Plugin { plugin_id: "org.example.beta".into() };
    let in_ws = |ws: &str, confirmed: bool, scope: Option<&str>| {
        let mut c = call(beta.clone(), "library.summary.get", json!({"workspaceId": ws}));
        c.workspace_id = Some(ws.into());
        c.confirmed = confirmed;
        c.grant_scope = scope.map(str::to_string);
        c
    };
    // Asked in Key's sheet the first time in a workspace.
    assert!(matches!(k.decide(in_ws("w1", false, None)).verdict, Verdict::Confirm { by: Asker::Key, ref reason } if reason == "workspace"));
    assert_eq!(k.decide(in_ws("w1", true, None)).verdict, Verdict::Allow);
    // Once only.
    assert_eq!(k.decide(in_ws("w1", false, None)).verdict, Verdict::Allow);
    assert_eq!(code(&k.decide(in_ws("w2", false, None)).verdict), "confirm");
    // It sees only the workspaces it was allowed.
    assert_eq!(k.scope_workspace(&beta, None, "w1"), Verdict::Allow);
    assert_eq!(code(&k.scope_workspace(&beta, None, "w2")), "scope_denied");
    let windows = [WindowFacts { window_id: 1, workspace_id: "w1".into(), view_workspace_ids: vec![] }, WindowFacts { window_id: 2, workspace_id: "w2".into(), view_workspace_ids: vec![] }];
    assert_eq!(k.scope_windows(&beta, None, &windows).unwrap(), vec![1]);
    // A Home tab (a view of no workspace) does not hide its window; another workspace's view does.
    let mixed = [WindowFacts { window_id: 3, workspace_id: "w1".into(), view_workspace_ids: vec![None, Some("w1".into())] }, WindowFacts { window_id: 4, workspace_id: "w1".into(), view_workspace_ids: vec![None, Some("w2".into())] }];
    assert_eq!(k.scope_windows(&beta, None, &mixed).unwrap(), vec![3]);
    // K9's narrowing in Settings applies on top: what the person narrowed away is refused, not asked.
    k.permissions.set_plugin_grant("org.example.beta", key_kernel::PluginGrant { workspace_ids: Some(vec!["w2".into()]), action_names: None }).unwrap();
    assert_eq!(code(&k.decide(in_ws("w1", false, None)).verdict), "scope_denied");
    k.permissions.set_plugin_grant("org.example.beta", key_kernel::PluginGrant::default()).unwrap();
    // The choice outlives the process.
    let mut again = Kernel::new(Registry::from_manifests(all.clone()), Audit::memory(), Some(choices.clone()));
    assert_eq!(again.decide(in_ws("w1", false, None)).verdict, Verdict::Allow);
    // All workspaces, from the same sheet.
    assert_eq!(again.decide(in_ws("w2", true, Some("all"))).verdict, Verdict::Allow);
    assert_eq!(again.decide(in_ws("w9", false, None)).verdict, Verdict::Allow);
    // Revoked: asked again.
    again.grant_workspace("org.example.beta", None, false).unwrap();
    assert_eq!(code(&again.decide(in_ws("w1", false, None)).verdict), "confirm");
    // First-party plugins are granted every workspace at build time.
    let feeds = Caller::Plugin { plugin_id: "org.key.feeds".into() };
    let mut c = call(feeds.clone(), "org.key.feeds.refresh", json!({"workspaceId": "w5"}));
    c.workspace_id = Some("w5".into());
    assert_ne!(code(&again.decide(c).verdict), "confirm");
    assert_eq!(again.scope_workspace(&feeds, None, "w5"), Verdict::Allow);
}

/// Developer mode (K5): a plugin package's manifest is declared beside the first-party ones,
/// starts off (Q10), routes its own actions to its runtime and is granted what it declares.
#[test]
fn plugin_packages_are_declared_off_and_routed_to_their_runtime() {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
    let example = root.join("plugins/examples/reading-time");
    let registry = Registry::load(&root.join("plugins/first-party"), &[example, root.join("plugins/first-party")]).unwrap();
    assert_eq!(registry.issues.len(), 1, "a folder without a package manifest is an issue: {:?}", registry.issues);
    let mut k = Kernel::new(registry, Audit::memory(), None);
    let id = "com.example.reading-time";
    assert_ne!(k.registry.state(id), Some(PluginState::Enabled), "third-party plugins start off");
    let caller = Caller::Plugin { plugin_id: id.into() };
    let off = k.decide(call(caller.clone(), "library.source.get", json!({"workspaceId": "w1", "id": "s1"})));
    assert_eq!(code(&off.verdict), "plugin_disabled");
    k.enable(id).unwrap();
    let own = k.decide(call(caller.clone(), "com.example.reading-time.tag", json!({"workspaceId": "w1", "ids": []})));
    assert_eq!(code(&own.verdict), "allow");
    assert_eq!(own.route, Some(Route::Plugin));
    // Key's data in a workspace is asked for once there (Q13).
    assert_eq!(code(&k.decide(call(caller.clone(), "library.source.get", json!({"workspaceId": "w1", "id": "s1"}))).verdict), "confirm");
    k.grant_workspace(id, Some("w1"), true).unwrap();
    assert_eq!(code(&k.decide(call(caller.clone(), "library.source.get", json!({"workspaceId": "w1", "id": "s1"}))).verdict), "allow");
    assert_eq!(code(&k.decide(call(caller, "library.source.list", json!({"workspaceId": "w1"}))).verdict), "scope_denied");
}

fn reader() -> Manifest {
    user("org.example.reader", json!({
        "permissions": [{"permission": {"kind": "pluginData", "plugin": "org.example.alpha", "write": false}, "reason": "Shows alpha's fields."}],
        "data": {"version": 1, "itemFields": {"schema": {"type": "object"}}}
    }))
}

#[test]
fn plugin_data_runs_as_its_plugin_and_crossing_plugins_needs_the_permission() {
    let mut k = kernel(vec![provider(), reader()]);
    k.enable("org.example.reader").unwrap();
    k.enable("org.example.alpha").unwrap();
    let plugin = |id: &str, action: &str, params: Value| call(Caller::Plugin { plugin_id: id.into() }, action, params);
    let field = json!({"workspaceId": "w1", "item": {"kind": "source", "id": "s"}, "field": "state", "data": 1});
    // Its own data: allowed, writes included, though the plugin asked for no write permission.
    for action in ["plugin.data.field.set", "plugin.data.declare", "plugin.data.query", "plugin.data.cache.clear"] {
        let d = k.decide(plugin("org.example.reader", action, field.clone()));
        assert_eq!((d.verdict, d.route), (Verdict::Allow, Some(Route::Desktop)), "{action}");
    }
    // Clients reach plugin data too, naming the plugin; the grant covers plugins by namespace.
    let named = |plugin: &str| {
        let mut p = field.clone();
        p["plugin"] = json!(plugin);
        p
    };
    assert_eq!(k.decide(api(Grant::person(), "plugin.data.field.set", named("org.example.reader"))).verdict, Verdict::Allow);
    let alpha_only = Grant { action_names: Some(vec!["plugin.data.*".into(), "org.example.alpha.*".into()]), ..Grant::person() };
    assert_eq!(k.decide(api(alpha_only.clone(), "plugin.data.field.set", named("org.example.alpha"))).verdict, Verdict::Allow);
    assert_eq!(code(&k.decide(api(alpha_only, "plugin.data.field.set", named("org.example.reader"))).verdict), "scope_denied");
    // A plugin naming another plugin's data needs pluginData: reader may read alpha's, not write it.
    assert_eq!(k.decide(plugin("org.example.reader", "plugin.data.field.get", named("org.example.alpha"))).verdict, Verdict::Allow);
    assert_eq!(code(&k.decide(plugin("org.example.reader", "plugin.data.field.set", named("org.example.alpha"))).verdict), "scope_denied");
    assert_eq!(k.decide(call(Caller::Main, "plugin.data.list", json!({"workspaceId": "w1"}))).verdict, Verdict::Allow);
    // Reading another plugin's data needs pluginData; writing needs write.
    let values = json!({"workspaceId": "w1", "ids": ["s"], "keys": ["org.example.alpha#state"]});
    assert_eq!(k.decide(plugin("org.example.reader", "plugin.data.columnValues", values.clone())).verdict, Verdict::Allow);
    assert_eq!(code(&k.decide(plugin("org.example.alpha", "plugin.data.columnValues", json!({"workspaceId": "w1", "ids": [], "keys": ["org.example.reader#x"]}))).verdict), "scope_denied");
    assert_eq!(k.decide(plugin("org.example.reader", "plugin.data.export", json!({"workspaceId": "w1", "plugins": ["org.example.alpha", "org.example.reader"]}))).verdict, Verdict::Allow);
    assert_eq!(code(&k.decide(plugin("org.example.reader", "plugin.data.export", json!({"workspaceId": "w1"}))).verdict), "scope_denied");
    for (action, params) in [
        ("plugin.data.uninstall", json!({"workspaceId": "w1", "plugin": "org.example.alpha", "choice": "keep"})),
        ("plugin.data.delete", json!({"workspaceId": "w1", "plugin": "org.example.alpha"})),
        ("plugin.data.import", json!({"workspaceId": "w1", "bundle": {"plugins": [{"plugin": "org.example.alpha"}]}})),
        ("plugin.data.upgrade.step", json!({"workspaceId": "w1"})),
        ("plugin.data.sweep", json!({"workspaceId": "w1"})),
    ] {
        assert_eq!(code(&k.decide(plugin("org.example.reader", action, params)).verdict), "scope_denied", "{action}");
    }
    // Its own deletion still asks first.
    let d = k.decide(plugin("org.example.reader", "plugin.data.delete", json!({"workspaceId": "w1", "plugin": "org.example.reader"})));
    assert!(matches!(d.verdict, Verdict::Confirm { by: Asker::Key, .. }), "{:?}", d.verdict);
    // A plugin that is off is refused before any of this.
    k.disable("org.example.reader").unwrap();
    assert_eq!(code(&k.decide(plugin("org.example.reader", "plugin.data.field.get", field)).verdict), "plugin_disabled");
}

/// The library purges the Inbox itself, daily, on the ledger (not only feeds' poll), and the
/// library may run its purge action as its job's caller.
#[test]
fn the_library_purges_its_inbox_as_a_daily_job() {
    let mut k = kernel(vec![]);
    let activity = serde_json::to_value(k.scheduler.activity(0)).unwrap();
    let library = activity["rows"].as_array().unwrap().iter().find(|r| r["plugin"] == "org.key.library").expect("the library's ledger account");
    let job = library["jobs"].as_array().unwrap().iter().find(|j| j["id"] == "inboxPurge").expect("its purge job");
    assert_eq!(job["everySecs"], 86_400);
    assert_eq!(k.register.owner("library.inbox.purge"), Some("org.key.library"));
    let mut c = call(Caller::Plugin { plugin_id: "org.key.library".into() }, "library.inbox.purge", json!({"workspaceId": "w1"}));
    c.workspace_id = Some("w1".into());
    let verdict = k.decide(c).verdict;
    assert_eq!(code(&verdict), "allow", "{verdict:?}");
    // Writes of its own are its own: another plugin's purge stays refused.
    let mut c = call(Caller::Plugin { plugin_id: "org.key.notes".into() }, "library.inbox.purge", json!({"workspaceId": "w1"}));
    c.workspace_id = Some("w1".into());
    assert_eq!(code(&k.decide(c).verdict), "scope_denied");
}

/// A plugin asks to run its own job now: decided for any plugin (only its own jobs are named),
/// queued in the ledger and main told to run due jobs at once.
#[test]
fn a_plugin_may_ask_to_run_its_own_job_now() {
    let syncer = user("org.example.sync", json!({
        "permissions": [{"permission": {"kind": "background"}, "reason": "Syncs."}],
        "contributes": {"actions": [{"name": "org.example.sync.run", "title": "Sync", "description": "Syncs.", "mutates": true, "params": {"type": "object"}, "result": {"type": "object"}}]},
        "scheduling": {"jobs": [{"id": "sync", "action": "org.example.sync.run", "everySecs": 3600}]}
    }));
    let mut k = kernel(vec![syncer]);
    k.enable("org.example.sync").unwrap();
    let caller = Caller::Plugin { plugin_id: "org.example.sync".into() };
    let c = call(caller.clone(), "scheduler.job.run", json!({"job": "sync"}));
    assert_eq!(code(&k.decide(c).verdict), "allow");
    let _ = k.take_events();
    assert_eq!(k.run_job_now("org.example.sync", "sync"), Ok(true));
    assert!(k.take_events().iter().any(|e| e.name == "scheduler.jobs.wake"));
    let wakes = k.tick().jobs;
    assert!(wakes.iter().any(|w| w.plugin == "org.example.sync" && w.job == "sync"), "runs at once, long before its hour");
    // Running: asked again, nothing more is queued. Another plugin's job is not its to name.
    assert_eq!(k.run_job_now("org.example.sync", "sync"), Ok(false));
    assert!(k.run_job_now("org.example.sync", "other").is_err());
    k.disable("org.example.sync").unwrap();
    assert!(k.run_job_now("org.example.sync", "sync").is_err(), "off: no runs");
}

#[test]
fn the_kernel_declares_plugin_data_and_schedules_its_idle_jobs() {
    let mut k = kernel(vec![reader()]);
    k.enable("org.example.reader").unwrap();
    let declarations = k.data_declarations();
    assert!(declarations.iter().any(|d| d["plugin"] == "org.example.reader" && d["data"]["version"] == 1));
    k.disable("org.example.reader").unwrap();
    assert!(!k.data_declarations().iter().any(|d| d["plugin"] == "org.example.reader"));
    let activity = serde_json::to_value(k.scheduler.activity(0)).unwrap();
    let kernel_row = activity["rows"].as_array().unwrap().iter().find(|r| r["plugin"] == "org.key.kernel").expect("the kernel's ledger account");
    let jobs: Vec<&str> = kernel_row["jobs"].as_array().unwrap().iter().filter_map(|j| j["action"].as_str().or(j["id"].as_str())).collect();
    assert_eq!(jobs.len(), key_kernel::KERNEL_JOBS.len(), "{kernel_row}");
    assert!(k.job_done("org.key.kernel", "pluginDataSweep", true, None).is_ok());
    assert!(k.next_job_at().is_some(), "main is told when to ask again");
    // A job's own pace: the sweep asks to run again in a minute, sooner than its day.
    assert!(k.job_done("org.key.kernel", "pluginDataSweep", true, Some(60_000)).is_ok());
    let activity = serde_json::to_value(k.scheduler.activity(0)).unwrap();
    let kernel_row = activity["rows"].as_array().unwrap().iter().find(|r| r["plugin"] == "org.key.kernel").unwrap();
    let sweep = kernel_row["jobs"].as_array().unwrap().iter().find(|j| j["id"] == "pluginDataSweep").unwrap();
    assert_eq!(sweep["dueAt"].as_u64().unwrap() - sweep["lastRun"].as_u64().unwrap(), 60_000, "{sweep}");
    assert!(sweep.get("nextRun").is_some());
    // The kernel never goes idle in the registry, whatever the ledger says.
    let _ = k.tick();
    assert_ne!(k.registry.state("org.key.kernel"), Some(PluginState::Idle));
}

#[test]
fn every_action_is_exposed_unless_a_third_party_plugin_opts_out_and_sealed_changes_ask() {
    let hidden = user("org.example.quiet", json!({
        "contributes": {"actions": [
            {"name": "org.example.quiet.inside", "title": "Inside", "description": "Only for Key's windows.", "mutates": false, "expose": false, "params": {"type": "object", "properties": {}}, "result": {}},
            {"name": "org.example.quiet.open", "title": "Open", "description": "For everyone.", "mutates": false, "params": {"type": "object", "properties": {}}, "result": {}}
        ]}
    }));
    let mut k = kernel(vec![hidden]);
    k.enable("org.example.quiet").unwrap();
    let specs: Vec<key_kernel::SpecFacts> = ["org.example.quiet.inside", "org.example.quiet.open"].iter().map(|n| serde_json::from_value(json!({"name": n})).unwrap()).collect();
    let listed = |k: &mut Kernel, caller: Caller| k.visible(&caller, Some(Grant::person()), &specs).unwrap().into_iter().map(|(n, _)| n).collect::<Vec<_>>();
    assert_eq!(listed(&mut k, Caller::Api { client_id: "c1".into() }), ["org.example.quiet.open"]);
    assert_eq!(listed(&mut k, Caller::Ui { window_id: 1 }), ["org.example.quiet.inside", "org.example.quiet.open"]);
    assert_eq!(code(&k.decide(api(Grant::person(), "org.example.quiet.inside", json!({}))).verdict), "scope_denied");
    // A first-party manifest may not opt out.
    let mut first = user("org.example.other", json!({}));
    first.id = "org.key.quiet".into();
    first.publisher.id = "org.key".into();
    first.contributes.actions = vec![serde_json::from_value(json!({"name": "quiet.inside", "title": "I", "description": "D", "mutates": false, "expose": false, "params": {"type": "object"}, "result": {}})).unwrap()];
    assert!(first.validate().unwrap_err().iter().any(|i| i.message.contains("expose every action")));
    // Changes through a sealed seam reach clients and ask the person in Key's sheet; reads run.
    let undo = k.decide(api(Grant::person(), "history.undo", json!({"workspaceId": "w1"})));
    assert_eq!(undo.verdict, Verdict::Confirm { by: Asker::Key, reason: "sealed".into() });
    assert_eq!(k.decide(api(Grant::person(), "history.list", json!({"workspaceId": "w1"}))).verdict, Verdict::Allow);
}
