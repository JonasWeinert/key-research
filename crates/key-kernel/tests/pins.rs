//! K7: install-time digest pins for third-party WASM packages (src/pins.rs).
use key_kernel::host::Host;
use key_kernel::pins::{PackagePins, PinOutcome};
use key_kernel::{Audit, Kernel, Registry};
use key_plugin_api::Manifest;
use serde_json::json;

const A: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const B: &str = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";

#[test]
fn a_package_is_pinned_on_first_load_and_refused_once_it_changed() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("package-pins.json");
    let mut pins = PackagePins::open(Some(path.clone()));
    assert_eq!(pins.check("org.example.a", A, false, 1).unwrap(), PinOutcome::Pinned { sha256: A.into() });
    assert_eq!(pins.check("org.example.a", &A.to_uppercase(), false, 2).unwrap(), PinOutcome::Verified { sha256: A.into() });
    let changed = pins.check("org.example.a", B, false, 3).unwrap();
    assert_eq!(changed, PinOutcome::Changed { pinned: A.into(), found: B.into() });
    assert_eq!(changed.loadable(), None, "a changed package is not loaded");
    // The pin survives a restart, and stays until the person pins the change.
    let mut pins = PackagePins::open(Some(path.clone()));
    assert_eq!(pins.get("org.example.a").unwrap().sha256, A);
    assert_eq!(pins.check("org.example.a", B, true, 4).unwrap(), PinOutcome::Repinned { sha256: B.into(), previous: A.into() });
    assert_eq!(PackagePins::open(Some(path.clone())).get("org.example.a").unwrap().sha256, B);
    assert!(pins.check("org.example.a", "not-a-digest", false, 5).is_err());
    assert!(pins.forget("org.example.a").unwrap());
    assert!(PackagePins::open(Some(path)).get("org.example.a").is_none());
}

fn wasm_plugin(id: &str) -> Manifest {
    serde_json::from_value(json!({
        "manifestVersion": 1, "id": id, "name": "Dev", "version": "0.1.0",
        "publisher": {"id": "org.example", "name": "Example"}, "description": "A developer package.", "license": "MIT",
        "layer": "user", "keyApi": "^0.1", "runtime": {"kind": "wasm", "component": "p.wasm", "world": "key:plugin/plugin@0.1.0"},
    }))
    .unwrap()
}

#[test]
fn the_kernel_pins_declared_third_party_packages_and_audits_each_check() {
    let dir = tempfile::tempdir().unwrap();
    let kernel = Kernel::new(Registry::from_manifests(vec![wasm_plugin("org.example.dev")]), Audit::memory(), Some(dir.path().join("plugins.json")));
    let mut host = Host::new(kernel, None);
    let first = host.dispatch("packages.pin", json!({"id": "org.example.dev", "sha256": A})).unwrap();
    assert_eq!(first, json!({"status": "pinned", "sha256": A}));
    let changed = host.dispatch("packages.pin", json!({"id": "org.example.dev", "sha256": B})).unwrap();
    assert_eq!(changed, json!({"status": "changed", "pinned": A, "found": B}));
    let again = host.dispatch("packages.pin", json!({"id": "org.example.dev", "sha256": B, "repin": true})).unwrap();
    assert_eq!(again["status"], "repinned");
    assert_eq!(host.dispatch("packages.pins", json!({})).unwrap()["pins"]["org.example.dev"]["sha256"], B);
    assert!(dir.path().join("package-pins.json").is_file());
    // Key's own packages are pinned in the repository; unknown plugins are not pinned.
    assert!(host.dispatch("packages.pin", json!({"id": "org.key.springer", "sha256": A})).is_err());
    assert!(host.dispatch("packages.pin", json!({"id": "org.example.unknown", "sha256": A})).is_err());
    let audit = host.dispatch("audit.read", json!({"limit": 50})).unwrap();
    let outcomes: Vec<_> = audit["entries"].as_array().unwrap().iter().filter(|e| e["kind"] == "package").map(|e| e["outcome"].as_str().unwrap().to_string()).collect();
    assert_eq!(outcomes, vec!["pinned", "changed", "repinned"]);
    assert_eq!(host.dispatch("packages.unpin", json!({"id": "org.example.dev"})).unwrap(), json!({"unpinned": true}));
}
