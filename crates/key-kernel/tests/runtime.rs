//! K8: decisions for sandboxed runtimes beyond action calls: the `net` service, page
//! capabilities per plugin and per site, first-party WASM packages, limits and usage.
use key_kernel::policy::Verdict;
use key_kernel::{Audit, Kernel, Registry};
use key_plugin_api::{Manifest, PageCapability};
use serde_json::json;
use std::path::PathBuf;

fn repo() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn reader() -> Manifest {
    let m: Manifest = serde_json::from_value(json!({
        "manifestVersion": 1, "id": "org.example.reader", "name": "Reader", "version": "1.0.0",
        "publisher": {"id": "org.example", "name": "Example"}, "description": "Test plugin.", "license": "MIT",
        "layer": "user", "keyApi": "^0.1", "runtime": {"kind": "wasm", "component": "r.wasm", "world": "key:plugin/plugin@0.1.0"},
        "permissions": [
            {"permission": {"kind": "network", "hosts": ["*.crossref.org"]}, "reason": "Looks up DOIs."},
            {"permission": {"kind": "browserPage", "capabilities": ["readSelection", "insertAtCursor"], "sites": ["https://docs.example.org/*"]}, "reason": "Cites in your editor."}
        ]
    }))
    .unwrap();
    m.validate().unwrap();
    m
}

fn kernel(dir: Option<&std::path::Path>) -> Kernel {
    let first = Registry::load_with(&repo().join("plugins/first-party"), &[], &[repo().join("plugins/packages/org.key.springer")]).unwrap();
    assert!(first.issues.is_empty(), "{:?}", first.issues);
    let mut all: Vec<Manifest> = first.order().iter().map(|id| first.manifest(id).unwrap().clone()).collect();
    all.push(reader());
    let mut k = Kernel::new(Registry::from_manifests(all), Audit::memory(), dir.map(|d| d.join("plugins.json")));
    k.enable("org.example.reader").unwrap();
    k
}

#[test]
fn first_party_wasm_packages_are_app_plugins_on_by_default() {
    let k = kernel(None);
    let info = k.registry.info("org.key.springer").unwrap();
    assert!(k.registry.is_on("org.key.springer"), "{info:?}");
}

#[test]
fn net_requests_go_only_to_declared_hosts_over_https() {
    let mut k = kernel(None);
    assert_eq!(k.decide_net("org.example.reader", "https://api.crossref.org/works/x"), Verdict::Allow);
    for url in ["https://evil.test/", "http://api.crossref.org/", "https://crossref.org.evil.test/"] {
        assert!(matches!(k.decide_net("org.example.reader", url), Verdict::Refuse { .. }), "{url}");
    }
    assert!(matches!(k.decide_net("org.key.springer", "https://api.crossref.org/"), Verdict::Refuse { .. }), "springer declares no network");
    k.disable("org.example.reader").unwrap();
    assert!(matches!(k.decide_net("org.example.reader", "https://api.crossref.org/"), Verdict::Refuse { code, .. } if code == "plugin_disabled"));
}

#[test]
fn page_capabilities_need_the_manifest_and_the_persons_yes_per_site() {
    let dir = tempfile::tempdir().unwrap();
    let mut k = kernel(Some(dir.path()));
    let page = "https://docs.example.org/d/1";
    // Undeclared capability or site: refused outright.
    assert!(matches!(k.decide_page("org.example.reader", PageCapability::ReadDocument, page, false), Verdict::Refuse { .. }));
    assert!(matches!(k.decide_page("org.example.reader", PageCapability::ReadSelection, "https://other.test/", false), Verdict::Refuse { .. }));
    // Declared: the first use on the site asks; after the yes it is allowed and remembered.
    assert!(matches!(k.decide_page("org.example.reader", PageCapability::InsertAtCursor, page, false), Verdict::Confirm { .. }));
    assert_eq!(k.decide_page("org.example.reader", PageCapability::InsertAtCursor, page, true), Verdict::Allow);
    assert_eq!(k.decide_page("org.example.reader", PageCapability::ReadSelection, "https://docs.example.org/d/2", false), Verdict::Allow);
    let again = kernel(Some(dir.path()));
    assert_eq!(again.site_grant_list(), json!({"org.example.reader": ["https://docs.example.org"]}));
    k.revoke_site("org.example.reader", Some("https://docs.example.org"));
    assert!(matches!(k.decide_page("org.example.reader", PageCapability::ReadSelection, page, false), Verdict::Confirm { .. }));
    let audit = k.audit.recent(None, 100);
    assert!(audit.iter().any(|e| e.caller == "plugin:org.example.reader" && e.subject.starts_with("browser.insertAtCursor")));
}

#[test]
fn usage_is_booked_and_limits_are_raised_never_lowered() {
    let mut k = kernel(None);
    let id = "org.example.reader";
    assert_eq!(k.plugin_limits(id).unwrap(), key_scheduler::Limits::default());
    assert_eq!(k.plugin_usage(id, 9_000, 1 << 20, true)["overrun"]["limit"], "time");
    assert!(k.set_plugin_limits(id, key_scheduler::Limits { call_ms: 10, memory_mb: 1 }).is_err());
    k.set_plugin_limits(id, key_scheduler::Limits { call_ms: 20_000, memory_mb: 128 }).unwrap();
    assert_eq!(k.plugin_usage(id, 9_000, 1 << 20, true)["overrun"], serde_json::Value::Null);
    assert_eq!(k.scheduler.account(id).unwrap().totals.calls, 2);
}

fn third_party(id: &str, extra: serde_json::Value) -> Manifest {
    let mut value = json!({
        "manifestVersion": 1, "id": id, "name": id, "version": "1.0.0",
        "publisher": {"id": "org.example", "name": "Example"}, "description": "Test plugin.", "license": "MIT",
        "layer": "user", "keyApi": "^0.1", "runtime": {"kind": "jsWorker", "entry": "main.js"}
    });
    for (k, v) in extra.as_object().unwrap() {
        value[k] = v.clone();
    }
    let m: Manifest = serde_json::from_value(value).unwrap();
    m.validate().unwrap();
    m
}

fn kernel_with(extra: Vec<Manifest>) -> Kernel {
    let first = Registry::load_with(&repo().join("plugins/first-party"), &[], &[]).unwrap();
    let mut all: Vec<Manifest> = first.order().iter().map(|id| first.manifest(id).unwrap().clone()).collect();
    let ids: Vec<String> = extra.iter().map(|m| m.id.clone()).collect();
    all.extend(extra);
    let mut k = Kernel::new(Registry::from_manifests(all), Audit::memory(), None);
    for id in ids {
        k.enable(&id).unwrap();
    }
    k
}

/// M2: `localService` opens exactly the listed loopback ports, over HTTP or HTTPS; loopback
/// without it, other ports, other private addresses and LAN hosts stay refused.
#[test]
fn local_service_opens_only_its_loopback_ports() {
    let engine = third_party("org.example.engine", json!({"permissions": [
        {"permission": {"kind": "localService", "ports": [8178]}, "reason": "Talks to the speech engine you run on this Mac."}
    ]}));
    let mut k = kernel_with(vec![engine, reader()]);
    for url in ["http://127.0.0.1:8178/inference", "http://localhost:8178/", "http://[::1]:8178/x", "https://127.0.0.1:8178/"] {
        assert_eq!(k.decide_net("org.example.engine", url), Verdict::Allow, "{url}");
    }
    for url in ["http://127.0.0.1:8179/", "http://127.0.0.1/", "http://192.168.1.2:8178/", "http://10.0.0.1:8178/", "http://user@127.0.0.1:8178/", "https://example.org/"] {
        assert!(matches!(k.decide_net("org.example.engine", url), Verdict::Refuse { .. }), "{url}");
    }
    // A plugin with only a network grant reaches no loopback port.
    assert!(matches!(k.decide_net("org.example.reader", "http://127.0.0.1:8178/"), Verdict::Refuse { .. }));
    assert!(key_kernel::runtime::loopback("http://localhost:8178/a").is_some());
}

/// M2: the manifest check for `localService`: ports 1024–65535, at least one, none twice.
#[test]
fn local_service_ports_are_checked_in_the_manifest() {
    for (ports, expected) in [(json!([]), "at least one port"), (json!([80]), "1024 to 65535"), (json!([8178, 8178]), "listed twice")] {
        let m: Manifest = serde_json::from_value(json!({
            "manifestVersion": 1, "id": "org.example.engine", "name": "E", "version": "1.0.0",
            "publisher": {"id": "org.example", "name": "Example"}, "description": "T", "license": "MIT",
            "layer": "user", "keyApi": "^0.1", "runtime": {"kind": "jsWorker", "entry": "main.js"},
            "permissions": [{"permission": {"kind": "localService", "ports": ports}, "reason": "Engine."}]
        }))
        .unwrap();
        let issues = m.validate().unwrap_err();
        assert!(issues.iter().any(|i| i.message.contains(expected)), "{expected}: {issues:?}");
    }
}

/// M2: a third-party plugin runs the `media.transcriber` seam's actions through the kernel's
/// normal decision when it consumes the seam and its actions permission names them; without
/// the seam declared, or without the actions, it is refused; and while org.key.transcribe is off.
#[test]
fn plugins_call_the_transcriber_seam_only_when_they_declare_it() {
    use key_kernel::policy::Call;
    let permissions = json!([
        {"permission": {"kind": "actions", "patterns": ["media.transcribe", "media.transcribe.*"]}, "reason": "Transcribes your recordings."},
        {"permission": {"kind": "itemsWrite", "kinds": ["source"]}, "reason": "Keeps the transcript on the source."}
    ]);
    let user = third_party("org.example.user", json!({"consumes": [{"seam": "media.transcriber", "version": "^1", "optional": true}], "permissions": permissions}));
    let undeclared = third_party("org.example.undeclared", json!({"permissions": permissions}));
    let no_actions = third_party("org.example.noactions", json!({"consumes": [{"seam": "media.transcriber", "version": "^1", "optional": true}]}));
    let mut k = kernel_with(vec![user, undeclared, no_actions]);
    assert!(k.registry.is_on("org.key.transcribe"));
    let decide = |k: &mut Kernel, plugin: &str, action: &str| {
        let call: Call = serde_json::from_value(json!({
            "caller": {"kind": "plugin", "pluginId": plugin}, "action": action,
            "params": {"workspaceId": "w1", "source": "s1"}, "workspaceId": "w1", "confirmed": true
        }))
        .unwrap();
        match k.decide(call).verdict {
            Verdict::Allow => "allow".to_string(),
            Verdict::Confirm { .. } => "confirm".to_string(),
            Verdict::Refuse { code, message, .. } => format!("{code}: {message}"),
        }
    };
    assert_eq!(decide(&mut k, "org.example.user", "media.transcribe"), "allow");
    assert_eq!(decide(&mut k, "org.example.user", "media.transcribe.models"), "allow");
    let refused = decide(&mut k, "org.example.undeclared", "media.transcribe");
    assert!(refused.starts_with("scope_denied") && refused.contains("media.transcriber"), "{refused}");
    assert!(decide(&mut k, "org.example.noactions", "media.transcribe").starts_with("scope_denied"));
    k.disable("org.key.transcribe").unwrap();
    assert!(decide(&mut k, "org.example.user", "media.transcribe").starts_with("plugin_disabled"));
}

fn engine_provider(mapping: serde_json::Value) -> Manifest {
    third_party("org.example.engine", json!({
        "provides": [{"seam": "media.transcriber", "version": "1.0.0", "actions": mapping}],
        "permissions": [{"permission": {"kind": "provide", "seams": ["media.transcriber"]}, "reason": "Offers itself as a transcriber."}],
        "contributes": {"actions": [
            {"name": "org.example.engine.transcribe", "title": "Transcribe", "description": "Transcribes.", "mutates": true, "params": {"type": "object"}, "result": {"type": "object"}},
            {"name": "org.example.engine.models", "title": "Models", "description": "Lists models.", "mutates": false, "params": {"type": "object"}, "result": {"type": "object"}}
        ]}
    }))
}

/// M2: picking another `media.transcriber` provider sends the seam's actions to the actions its
/// manifest maps them to; one it does not map, or every one while it is off or uninstalled, goes
/// to Key's own transcriber with a notice saying why.
#[test]
fn the_chosen_transcriber_answers_the_seam_and_the_default_takes_over_when_it_is_off() {
    use key_kernel::policy::Call;
    let user = third_party("org.example.user", json!({
        "consumes": [{"seam": "media.transcriber", "version": "^1", "optional": true}],
        "permissions": [
            {"permission": {"kind": "actions", "patterns": ["media.transcribe", "media.transcribe.*"]}, "reason": "Transcribes your recordings."},
            {"permission": {"kind": "itemsWrite", "kinds": ["source"]}, "reason": "Keeps the transcript on the source."}
        ]
    }));
    let engine = engine_provider(json!({"media.transcribe": "org.example.engine.transcribe", "media.transcribe.models": "org.example.engine.models"}));
    let mut k = kernel_with(vec![user, engine]);
    let decide = |k: &mut Kernel, action: &str| {
        let call: Call = serde_json::from_value(json!({
            "caller": {"kind": "plugin", "pluginId": "org.example.user"}, "action": action,
            "params": {"workspaceId": "w1", "source": "s1"}, "workspaceId": "w1", "confirmed": true
        }))
        .unwrap();
        k.decide(call)
    };
    // Nothing picked: Key's own transcriber answers.
    let d = decide(&mut k, "media.transcribe");
    assert_eq!((d.action.as_str(), d.owner.as_deref(), d.notice.as_deref()), ("media.transcribe", Some("org.key.transcribe"), None));

    k.choose_provider("media.transcriber", "org.example.engine").unwrap();
    let d = decide(&mut k, "media.transcribe");
    assert_eq!(d.verdict, Verdict::Allow);
    assert_eq!(d.action, "org.example.engine.transcribe");
    assert_eq!(d.owner.as_deref(), Some("org.example.engine"));
    assert_eq!(d.route, Some(key_kernel::register::Route::Plugin));
    assert_eq!(d.seam_action.as_deref(), Some("media.transcribe"));
    assert!(d.notice.is_none());
    assert_eq!(decide(&mut k, "media.transcribe.models").action, "org.example.engine.models");
    // An action the provider does not map: the default answers, and says so.
    let d = decide(&mut k, "media.transcribe.cancel");
    assert_eq!(d.action, "media.transcribe.cancel");
    assert_eq!(d.owner.as_deref(), Some("org.key.transcribe"));
    assert!(d.notice.as_deref().is_some_and(|n| n.contains("does not offer media.transcribe.cancel")), "{:?}", d.notice);
    // The chosen provider runs even while Key's own transcriber is off.
    k.disable("org.key.transcribe").unwrap();
    assert_eq!(decide(&mut k, "media.transcribe").verdict, Verdict::Allow);
    k.enable("org.key.transcribe").unwrap();

    // Off: the default answers with a notice; the choice is kept for when it is back on.
    k.disable("org.example.engine").unwrap();
    let d = decide(&mut k, "media.transcribe");
    assert_eq!(d.verdict, Verdict::Allow);
    assert_eq!((d.action.as_str(), d.owner.as_deref()), ("media.transcribe", Some("org.key.transcribe")));
    let notice = d.notice.unwrap();
    assert!(notice.contains("turned off") && notice.contains("Key's Transcription"), "{notice}");
    assert_eq!(k.seams.chosen("media.transcriber"), Some("org.example.engine"));
    k.enable("org.example.engine").unwrap();
    assert_eq!(decide(&mut k, "media.transcribe").action, "org.example.engine.transcribe");

    // Uninstalled: the default answers and says so.
    k.uninstall("org.example.engine", key_kernel::DataChoice::Keep).unwrap();
    let d = decide(&mut k, "media.transcribe");
    assert_eq!(d.action, "media.transcribe");
    assert!(d.notice.as_deref().is_some_and(|n| n.contains("no longer installed")), "{:?}", d.notice);

    // Picking Key's own again clears the notice.
    k.choose_provider("media.transcriber", "org.key.transcribe").unwrap();
    assert!(decide(&mut k, "media.transcribe").notice.is_none());
}

/// M2: the provider's mapping is checked in its manifest: seam actions only, its own declared
/// actions only, and a third-party provider of a callable seam names them.
#[test]
fn seam_action_mappings_are_checked_in_the_manifest() {
    let parse = |mapping: serde_json::Value, contributes: serde_json::Value| -> Vec<String> {
        let m: Manifest = serde_json::from_value(json!({
            "manifestVersion": 1, "id": "org.example.engine", "name": "E", "version": "1.0.0",
            "publisher": {"id": "org.example", "name": "Example"}, "description": "T", "license": "MIT",
            "layer": "user", "keyApi": "^0.1", "runtime": {"kind": "jsWorker", "entry": "main.js"},
            "provides": [{"seam": "media.transcriber", "version": "1.0.0", "actions": mapping}],
            "permissions": [{"permission": {"kind": "provide", "seams": ["media.transcriber"]}, "reason": "Offers itself."}],
            "contributes": {"actions": contributes}
        }))
        .unwrap();
        m.validate().err().unwrap_or_default().into_iter().map(|i| format!("{}: {}", i.path, i.message)).collect()
    };
    let own = json!([{"name": "org.example.engine.transcribe", "title": "T", "description": "T.", "mutates": true, "params": {"type": "object"}, "result": {"type": "object"}}]);
    assert!(parse(json!({"media.transcribe": "org.example.engine.transcribe"}), own.clone()).is_empty());
    let missing = parse(json!({}), own.clone());
    assert!(missing.iter().any(|i| i.contains("name which of the plugin's actions")), "{missing:?}");
    let other = parse(json!({"media.transcribe": "org.key.transcribe.run"}), own.clone());
    assert!(other.iter().any(|i| i.contains("not under the plugin's own id")), "{other:?}");
    let undeclared = parse(json!({"media.transcribe": "org.example.engine.other"}), own.clone());
    assert!(undeclared.iter().any(|i| i.contains("not among the plugin's contributed actions")), "{undeclared:?}");
    let foreign = parse(json!({"pdf.ocr": "org.example.engine.transcribe"}), own);
    assert!(foreign.iter().any(|i| i.contains("is not one of media.transcriber's actions")), "{foreign:?}");
}
