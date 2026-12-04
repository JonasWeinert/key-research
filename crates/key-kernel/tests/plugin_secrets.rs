//! `kernel.secrets` per plugin: granted plugins ask whether their own secrets are set and name
//! them in `net` requests to declared hosts; values never reach them, main's lists or hosts.
use key_kernel::plugin_secrets::Placement;
use key_kernel::policy::Verdict;
use key_kernel::secrets::{Backend, SecretStore};
use key_kernel::{Audit, Kernel, Registry};
use key_plugin_api::Manifest;
use serde_json::json;

fn plugin(id: &str, secrets: bool) -> Manifest {
    let mut permissions = vec![json!({"permission": {"kind": "network", "hosts": ["api.example.org"]}, "reason": "Looks things up."})];
    if secrets {
        permissions.push(json!({"permission": {"kind": "secrets"}, "reason": "Your API key."}));
    }
    serde_json::from_value(json!({
        "manifestVersion": 1, "id": id, "name": "P", "version": "1.0.0",
        "publisher": {"id": "org.example", "name": "Example"}, "description": "Test plugin.", "license": "MIT",
        "layer": "user", "keyApi": "^0.1", "runtime": {"kind": "wasm", "component": "p.wasm", "world": "key:plugin/plugin@0.1.0"},
        "permissions": permissions
    }))
    .unwrap()
}

#[test]
fn granted_plugins_use_their_own_secrets_only_through_the_kernel() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = SecretStore::open(dir.path().to_path_buf(), Backend::Local);
    store.set("zotero", "main-key").unwrap();
    let mut k = Kernel::new(Registry::from_manifests(vec![plugin("org.example.keyed", true), plugin("org.example.plain", false)]), Audit::memory(), None);
    k.enable("org.example.keyed").unwrap();
    k.enable("org.example.plain").unwrap();

    assert!(!k.plugin_secret_has(&store, "org.example.keyed", "api-key"));
    k.plugin_secret_set(&mut store, "org.example.keyed", "api-key", "s3cret-value").unwrap();
    assert!(k.plugin_secret_has(&store, "org.example.keyed", "api-key"));
    // Without the grant: never set, never answered.
    assert!(k.plugin_secret_set(&mut store, "org.example.plain", "api-key", "x").is_err());
    assert!(!k.plugin_secret_has(&store, "org.example.plain", "api-key"));
    assert_eq!(k.plugin_secret_list(&store, "org.example.keyed").iter().map(|s| s.name.as_str()).collect::<Vec<_>>(), ["api-key"]);
    assert!(k.plugin_secret_list(&store, "org.example.keyed")[0].hint != "s3cret-value");

    let header = Placement { name: "api-key".into(), query: None, header: Some("X-Api-Key".into()) };
    let insert = k.plugin_secret_place(&store, "org.example.keyed", "https://api.example.org/v1", &header).unwrap();
    assert_eq!(insert.header, Some(("X-Api-Key".into(), "s3cret-value".into())));
    for url in ["https://evil.test/", "http://api.example.org/"] {
        assert!(matches!(k.plugin_secret_place(&store, "org.example.keyed", url, &header), Err(Verdict::Refuse { .. })), "{url}");
    }
    let both = Placement { name: "api-key".into(), query: Some("key".into()), header: Some("X".into()) };
    assert!(k.plugin_secret_place(&store, "org.example.keyed", "https://api.example.org/", &both).is_err());
    assert!(k.plugin_secret_place(&store, "org.example.plain", "https://api.example.org/", &header).is_err());
    k.disable("org.example.keyed").unwrap();
    assert!(!k.plugin_secret_has(&store, "org.example.keyed", "api-key"), "off plugins are refused");

    // Through the host: main's general list and the hosts' values leave plugins' namespaces out.
    let mut host = key_kernel::host::Host::new(k, Some(store));
    let listed = host.dispatch("secrets.list", json!({})).unwrap();
    assert_eq!(listed["secrets"].as_array().unwrap().len(), 1);
    let values = host.dispatch("secrets.values", json!({})).unwrap();
    assert_eq!(values["values"], json!({"zotero": "main-key"}));
    assert!(host.dispatch("secrets.set", json!({"name": "plugin:org.example.keyed:api-key", "value": "x"})).is_err());
    assert_eq!(host.dispatch("secrets.plugin.delete", json!({"pluginId": "org.example.keyed"})).unwrap()["deleted"], 1);
}
