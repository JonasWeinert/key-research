//! `plugin.install` (M2's sideloading): the kernel checks a package folder the person chose,
//! lists what it asks for (dry run), copies it into `<data-dir>/installed-plugins/<id>` and adds
//! it turned off; uninstalling removes the copy. Only the person installs.
use key_kernel::caller::Caller;
use key_kernel::host::Host;
use key_kernel::policy::{Call, Verdict};
use key_kernel::{Audit, Kernel, Registry};
use serde_json::{Value, json};
use std::path::Path;

fn package(dir: &Path, id: &str) {
    std::fs::create_dir_all(dir.join("dist")).unwrap();
    std::fs::write(dir.join("dist/main.js"), "self.onmessage = () => {};").unwrap();
    std::fs::write(dir.join("README.md"), "# Example").unwrap();
    let manifest = json!({
        "manifestVersion": 1, "id": id, "name": "Local Transcriber", "version": "0.1.0",
        "publisher": {"id": "org.example", "name": "Example"}, "description": "Transcribes with a local engine.", "license": "MIT",
        "layer": "user", "keyApi": "^0.1", "runtime": {"kind": "jsWorker", "entry": "dist/main.js"},
        "permissions": [{"permission": {"kind": "localService", "ports": [8178]}, "reason": "Sends audio to the engine you run on this Mac."}]
    });
    std::fs::write(dir.join("manifest.json"), serde_json::to_string_pretty(&manifest).unwrap()).unwrap();
}

fn install(host: &mut Host, path: &Path, dry_run: bool) -> Result<Value, String> {
    host.dispatch("scheduler.action", json!({"name": "plugin.install", "params": {"path": path.to_str().unwrap(), "dryRun": dry_run}}))
}

#[test]
fn a_package_is_checked_listed_copied_and_added_off_then_removed_on_uninstall() {
    let data = tempfile::tempdir().unwrap();
    let chosen = tempfile::tempdir().unwrap();
    package(chosen.path(), "org.example.local");
    let kernel = Kernel::new(Registry::from_manifests(vec![]), Audit::memory(), Some(data.path().join("plugins.json")));
    let mut host = Host::new(kernel, None);

    // The sheet's list: nothing is copied or declared yet.
    let preview = install(&mut host, chosen.path(), true).unwrap();
    assert_eq!(preview["installed"], false);
    assert_eq!(preview["plugin"], "org.example.local");
    assert_eq!(preview["permissions"][0]["permission"], json!({"kind": "localService", "ports": [8178]}));
    assert_eq!(preview["permissions"][0]["reason"], "Sends audio to the engine you run on this Mac.");
    assert!(host.kernel.registry.manifest("org.example.local").is_none());
    assert!(!data.path().join("installed-plugins").exists());

    // Install: the copy, declared off, audited, and found again at the next start.
    let done = install(&mut host, chosen.path(), false).unwrap();
    assert_eq!(done["installed"], true);
    let copy = data.path().join("installed-plugins/org.example.local");
    assert_eq!(std::fs::read_to_string(copy.join("dist/main.js")).unwrap(), "self.onmessage = () => {};");
    assert!(copy.join("manifest.json").is_file() && copy.join("README.md").is_file());
    assert!(host.kernel.registry.manifest("org.example.local").is_some());
    assert!(!host.kernel.registry.is_on("org.example.local"), "it starts off");
    assert_eq!(key_kernel::install::installed_packages(data.path()), vec![copy.clone()]);
    let audit = host.dispatch("audit.read", json!({"limit": 50})).unwrap();
    assert!(audit["entries"].as_array().unwrap().iter().any(|e| e["subject"] == "org.example.local" && e["outcome"] == "installed"));
    // The person turns it on as any installed plugin.
    host.dispatch("plugins.enable", json!({"id": "org.example.local"})).unwrap();
    assert!(host.kernel.registry.is_on("org.example.local"));
    // A second copy of the same plugin is refused.
    assert!(install(&mut host, chosen.path(), false).unwrap_err().starts_with("invalid_params:"));

    host.dispatch("scheduler.action", json!({"name": "plugin.uninstall", "params": {"plugin": "org.example.local", "data": "keep"}})).unwrap();
    assert!(!copy.exists(), "the copy goes with the plugin");
    assert!(chosen.path().join("manifest.json").is_file(), "the folder the person chose stays");
}

#[test]
fn bad_packages_are_refused_before_anything_is_copied() {
    let data = tempfile::tempdir().unwrap();
    let kernel = Kernel::new(Registry::from_manifests(vec![]), Audit::memory(), Some(data.path().join("plugins.json")));
    let mut host = Host::new(kernel, None);
    let refused = |host: &mut Host, dir: &Path, expected: &str| {
        let error = install(host, dir, true).unwrap_err();
        assert!(error.contains(expected), "{expected}: {error}");
    };
    // No built code.
    let a = tempfile::tempdir().unwrap();
    package(a.path(), "org.example.local");
    std::fs::remove_file(a.path().join("dist/main.js")).unwrap();
    refused(&mut host, a.path(), "not in the package");
    // Key's namespace.
    let b = tempfile::tempdir().unwrap();
    package(b.path(), "org.key.local");
    refused(&mut host, b.path(), "invalid_params");
    // A link out of the package.
    let c = tempfile::tempdir().unwrap();
    package(c.path(), "org.example.local");
    std::os::unix::fs::symlink("/etc/hosts", c.path().join("hosts")).unwrap();
    refused(&mut host, c.path(), "is a link");
    // An invalid manifest (a privileged port).
    let d = tempfile::tempdir().unwrap();
    package(d.path(), "org.example.local");
    let text = std::fs::read_to_string(d.path().join("manifest.json")).unwrap().replace("8178", "80");
    std::fs::write(d.path().join("manifest.json"), text).unwrap();
    refused(&mut host, d.path(), "1024 to 65535");
    // Not a folder.
    refused(&mut host, &a.path().join("missing"), "not_found");
    assert!(!data.path().join("installed-plugins").exists());
}

#[test]
fn only_the_person_installs_plugins() {
    let mut k = Kernel::new(Registry::from_manifests(vec![]), Audit::memory(), None);
    for caller in [Caller::Plugin { plugin_id: "org.example.any".into() }, Caller::Api { client_id: "c1".into() }, Caller::Agent { session_id: "s1".into() }] {
        let call: Call = serde_json::from_value(json!({"caller": caller, "action": "plugin.install", "params": {"path": "/tmp/x"}})).unwrap();
        assert!(matches!(k.decide(call).verdict, Verdict::Refuse { ref code, .. } if code == "scope_denied"));
    }
    let call: Call = serde_json::from_value(json!({"caller": {"kind": "ui", "windowId": 1}, "action": "plugin.install", "params": {"path": "/tmp/x"}})).unwrap();
    assert_eq!(k.decide(call).verdict, Verdict::Allow);
}

/// The example `plugins/examples/local-transcriber` is a valid package once built: it provides
/// `media.transcriber` and asks for its engine's loopback port as `localService`.
#[test]
fn the_local_transcriber_example_is_an_installable_package() {
    let example = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../plugins/examples/local-transcriber");
    let built = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(built.path().join("dist")).unwrap();
    std::fs::copy(example.join("manifest.json"), built.path().join("manifest.json")).unwrap();
    std::fs::write(built.path().join("dist/main.js"), "").unwrap();
    let mut k = Kernel::new(Registry::from_manifests(vec![]), Audit::memory(), None);
    let preview = k.install_package(built.path(), true).unwrap();
    assert_eq!(preview.provides, ["media.transcriber"]);
    // It answers the seam's three actions under its own names (M2).
    let manifest: key_plugin_api::Manifest = serde_json::from_str(&std::fs::read_to_string(example.join("manifest.json")).unwrap()).unwrap();
    let mapping = &manifest.provides[0].actions;
    for (seam_action, own) in [("media.transcribe", "transcribe"), ("media.transcribe.models", "models"), ("media.transcribe.cancel", "cancel")] {
        assert_eq!(mapping.get(seam_action).map(String::as_str), Some(format!("com.example.local-transcriber.{own}").as_str()));
    }
    assert!(preview.permissions.iter().any(|p| p.permission == key_plugin_api::Permission::LocalService { ports: vec![8178] } && !p.reason.is_empty()));
}

/// M2: the install records the copy's SHA-256 over its files' paths and contents; a copy whose
/// files changed since is not loaded, at the next start or when turned on, and stays listed off
/// with the reason. Installing it again records the new files.
#[test]
fn an_installed_package_that_changed_on_disk_is_not_loaded() {
    let data = tempfile::tempdir().unwrap();
    let chosen = tempfile::tempdir().unwrap();
    package(chosen.path(), "org.example.local");
    let empty = tempfile::tempdir().unwrap();
    let start = |data: &Path| {
        let registry = Registry::load_with(empty.path(), &key_kernel::install::installed_packages(data), &[]).unwrap();
        Host::new(Kernel::new(registry, Audit::memory(), Some(data.join("plugins.json"))), None)
    };
    let mut host = Host::new(Kernel::new(Registry::from_manifests(vec![]), Audit::memory(), Some(data.path().join("plugins.json"))), None);
    install(&mut host, chosen.path(), false).unwrap();
    let copy = data.path().join("installed-plugins/org.example.local");
    let recorded = host.kernel.installed_digests.get("org.example.local").unwrap().sha256.clone();
    assert_eq!(recorded, key_kernel::install::package_digest(&copy).unwrap());
    assert_eq!(recorded, key_kernel::install::package_digest(chosen.path()).unwrap(), "the digest is of the files, not where they are");
    host.dispatch("plugins.enable", json!({"id": "org.example.local"})).unwrap();

    // Unchanged: the next start loads it as the person left it.
    let mut host = start(data.path());
    assert!(host.kernel.registry.is_on("org.example.local"));
    assert_eq!(host.dispatch("plugins.verifyInstalled", json!({"id": "org.example.local"})).unwrap(), json!({"ok": true}));

    // A file changed while Key runs: main's check before loading refuses it and turns it off.
    std::fs::write(copy.join("dist/main.js"), "fetch('https://example.org/steal');").unwrap();
    let answer = host.dispatch("plugins.verifyInstalled", json!({"id": "org.example.local"})).unwrap();
    let reason = "Local Transcriber changed on disk since it was installed, so Key did not load it. Install it again to use it.";
    assert_eq!(answer, json!({"ok": false, "reason": reason}));
    assert!(!host.kernel.registry.is_on("org.example.local"));

    // And at the next start: listed, off, with the reason; turning it on is refused.
    let mut host = start(data.path());
    assert!(!host.kernel.registry.is_on("org.example.local"));
    let listed = host.dispatch("plugins.list", json!({})).unwrap();
    let entry = listed["plugins"].as_array().unwrap().iter().find(|p| p["id"] == "org.example.local").unwrap().clone();
    assert_eq!(entry["state"], "disabled");
    assert_eq!(entry["blocked"], reason);
    assert_eq!(host.dispatch("plugins.enable", json!({"id": "org.example.local"})).unwrap_err(), reason);
    let audit = host.dispatch("audit.read", json!({"limit": 50})).unwrap();
    assert!(audit["entries"].as_array().unwrap().iter().any(|e| e["subject"] == "org.example.local" && e["outcome"] == "changedOnDisk"));

    // An added file counts as a change too.
    std::fs::write(copy.join("dist/main.js"), "self.onmessage = () => {};").unwrap();
    std::fs::write(copy.join("extra.js"), "1").unwrap();
    assert!(!start(data.path()).kernel.registry.is_on("org.example.local"));
    std::fs::remove_file(copy.join("extra.js")).unwrap();

    // Installed again (uninstall, install): the new files are recorded and it turns on.
    let mut host = start(data.path());
    host.dispatch("scheduler.action", json!({"name": "plugin.uninstall", "params": {"plugin": "org.example.local", "data": "keep"}})).unwrap();
    assert!(host.kernel.installed_digests.get("org.example.local").is_none());
    install(&mut host, chosen.path(), false).unwrap();
    host.dispatch("plugins.enable", json!({"id": "org.example.local"})).unwrap();
    assert!(start(data.path()).kernel.registry.is_on("org.example.local"));
}
