//! Sandboxed plugins pass files to native services as handles (plugins.md §2.11), never paths;
//! handles stay inside the caller's workspaces, and a plugin's share gets no paths back.
use key_kernel::native::{FakePlatform, Native};
use key_kernel::policy::{Call, Verdict};
use key_kernel::{Audit, Caller, Kernel, Registry};
use serde_json::{Value, json};
use std::path::PathBuf;

fn call(caller: Caller, action: &str, params: Value) -> Call {
    serde_json::from_value(json!({"caller": caller, "action": action, "params": params})).unwrap()
}

#[test]
fn plugins_pass_file_handles_never_paths() {
    let first = Registry::load_dir(&PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../plugins/first-party")).unwrap();
    let mut all: Vec<key_plugin_api::Manifest> = first.order().iter().map(|id| first.manifest(id).unwrap().clone()).collect();
    all.push(serde_json::from_value(json!({
        "manifestVersion": 1, "id": "org.example.sharer", "name": "Sharer", "version": "1.0.0",
        "publisher": {"id": "org.example", "name": "Example"}, "description": "Test plugin.", "license": "MIT",
        "layer": "user", "keyApi": "^0.1", "runtime": {"kind": "wasm", "component": "s.wasm", "world": "key:plugin/plugin@0.1.0"},
        "permissions": [{"permission": {"kind": "os", "services": ["share", "mail"]}, "reason": "Shares papers."}, {"permission": {"kind": "actions", "patterns": ["os.share.show", "os.mail.compose"]}, "reason": "Shares papers."}]
    }))
    .unwrap());
    let mut k = Kernel::new(Registry::from_manifests(all), Audit::memory(), None);
    k.enable("org.example.sharer").unwrap();
    let plugin = Caller::Plugin { plugin_id: "org.example.sharer".into() };
    let decide = |k: &mut Kernel, params: Value| {
        let mut c = call(plugin.clone(), "os.share.show", params);
        c.workspace_id = Some("w1".into());
        c.confirmed = true;
        k.decide(c)
    };
    let refused = |v: &Verdict, code: &str| matches!(v, Verdict::Refuse { code: c, .. } if c == code);
    assert!(refused(&decide(&mut k, json!({"paths": ["/etc/hosts"]})).verdict, "scope_denied"), "paths are refused");
    let v = decide(&mut k, json!({"files": [{"workspaceId": "w1"}]})).verdict;
    assert!(refused(&v, "invalid_params"), "{v:?}");
    assert!(refused(&decide(&mut k, json!({"files": [{"workspaceId": "w2", "itemId": "s1"}]})).verdict, "scope_denied"), "another workspace");
    let d = decide(&mut k, json!({"files": [{"workspaceId": "w1", "itemId": "s1", "file": "main.pdf"}]}));
    assert_eq!(d.verdict, Verdict::Allow);
    // The person's window may still pass paths, and handles too.
    let ui = k.decide(call(Caller::Ui { window_id: 1 }, "os.share.show", json!({"paths": ["/tmp"], "files": [{"workspaceId": "w1", "itemId": "s1"}]})));
    assert_eq!(ui.verdict, Verdict::Allow);

    // Main resolved the handle; the plugin's share answers without paths.
    let tmp = tempfile::tempdir().unwrap();
    let file = tmp.path().join("a.pdf");
    std::fs::write(&file, b"%PDF").unwrap();
    let mut n = Native::new(Box::new(FakePlatform::default()), tmp.path().join("key-share"));
    let p = n.prepare(&mut k, d.id, json!({"paths": [file.to_string_lossy()]})).unwrap();
    assert_eq!(n.finish(&mut k, p.ticket, json!({"shown": true})).unwrap()["filePaths"], json!([]));
}
