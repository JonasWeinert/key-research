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
