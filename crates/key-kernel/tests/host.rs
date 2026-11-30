//! The host protocol, and the routing table main's executor reads.
use key_kernel::host::{Host, read_frame, write_frame};
use key_kernel::secrets::{Backend, SecretStore};
use key_kernel::{Audit, Kernel, Registry};
use serde_json::{Value, json};
use std::io::Cursor;
use std::path::PathBuf;

fn plugins() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../plugins/first-party")
}

fn serve(requests: &[Value]) -> Vec<Value> {
    let dir = tempfile::tempdir().unwrap();
    let kernel = Kernel::new(Registry::load_dir(&plugins()).unwrap(), Audit::memory(), None);
    let mut host = Host { kernel, secrets: Some(SecretStore::open(dir.path().into(), Backend::Local)) };
    let mut input = Vec::new();
    for r in requests {
        write_frame(&mut input, r).unwrap();
    }
    let mut output = Vec::new();
    host.serve(&mut Cursor::new(input), &mut output).unwrap();
    let mut reader = Cursor::new(output);
    std::iter::from_fn(|| read_frame(&mut reader).unwrap()).collect()
}

#[test]
fn serves_decisions_lifecycle_events_and_secrets() {
    let out = serve(&[
        json!({"id": 1, "command": "kernel.status", "args": {}, "binaryLength": 0}),
        json!({"id": 2, "command": "actions.decide", "args": {"caller": {"kind": "ui", "windowId": 4}, "action": "library.note.save", "params": {"workspaceId": "w1"}}}),
        json!({"id": 3, "command": "plugins.disable", "args": {"id": "org.key.feeds"}}),
        json!({"id": 4, "command": "secrets.set", "args": {"name": "openai", "value": "sk-1234"}}),
        json!({"id": 5, "command": "secrets.list", "args": {}}),
        json!({"id": 6, "command": "nope", "args": {}}),
        json!({"id": 7, "command": "audit.read", "args": {"limit": 50}}),
        json!({"id": 8, "command": "kernel.activity.list", "args": {}}),
    ]);
    let reply = |id: u64| out.iter().find(|f| f["id"] == id).cloned().unwrap();
    let events: Vec<&Value> = out.iter().filter(|f| f["id"] == 0).collect();
    assert_eq!(reply(1)["result"]["protocolVersion"], 1);
    assert_eq!(reply(2)["result"]["action"], "note.save");
    assert_eq!(reply(2)["result"]["verdict"], "allow");
    assert_eq!(reply(2)["result"]["route"], "desktop");
    assert_eq!(reply(3)["result"]["disabled"], json!(["org.key.feeds"]));
    assert!(events.contains(&&json!({"id": 0, "event": "plugin.stateChanged", "result": {"id": "org.key.notes", "state": "active"}, "binaryLength": 0})), "a call wakes its owner");
    assert!(events.contains(&&json!({"id": 0, "event": "plugin.stateChanged", "result": {"id": "org.key.feeds", "state": "disabled"}, "binaryLength": 0})));
    assert_eq!(reply(5)["result"]["secrets"][0]["hint"], "1234");
    assert_eq!(reply(6)["ok"], false);
    let entries = reply(7)["result"]["entries"].as_array().unwrap().clone();
    assert!(entries.iter().any(|e| e["kind"] == "secret" && e["subject"] == "openai"));
    assert!(reply(8)["result"].to_string().contains("org.key.notes"), "the app-wide ledger answers the monitor");
    assert!(!serde_json::to_string(&out).unwrap().contains("sk-1234"), "no value leaves except through secrets.values");
}

#[test]
fn routes_fixture_is_current() {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("fixtures/routes.json");
    let expected = serde_json::to_string_pretty(&key_kernel::register::routes_table()).unwrap() + "\n";
    if std::env::var_os("KEY_KERNEL_BLESS").is_some() {
        std::fs::write(&path, &expected).unwrap();
    }
    assert_eq!(std::fs::read_to_string(&path).unwrap_or_default(), expected, "KEY_KERNEL_BLESS=1 cargo test rewrites fixtures/routes.json");
}
