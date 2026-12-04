//! `os.services.provide`: plugins' Services menu entries become Key's NSServices at packaging,
//! and the kernel serves requests for plugins that are on and granted, through main.
use key_kernel::host::Host;
use key_kernel::services::{PORT, info_plist};
use key_kernel::{Audit, Kernel, Registry};
use key_plugin_api::Manifest;
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};

fn plugin(granted: bool) -> Value {
    let mut permissions = vec![json!({"permission": {"kind": "actions", "patterns": ["org.example.upper.*"]}, "reason": "Its own."})];
    if granted {
        permissions.push(json!({"permission": {"kind": "os", "services": ["systemServices"]}, "reason": "Offers a Services menu entry."}));
    }
    json!({
        "manifestVersion": 1, "id": "org.example.upper", "name": "Upper", "version": "1.0.0",
        "publisher": {"id": "org.example", "name": "Example"}, "description": "Test plugin.", "license": "MIT",
        "layer": "user", "keyApi": "^0.1", "runtime": {"kind": "wasm", "component": "u.wasm", "world": "key:plugin/plugin@0.1.0"},
        "permissions": permissions,
        "contributes": {
            "actions": [{"name": "org.example.upper.run", "title": "Upper-case", "description": "Upper-cases text.", "mutates": false, "params": {"type": "object"}, "result": {"type": "object"}}],
            "systemServices": [{"id": "upper", "title": "Make Upper Case", "action": "org.example.upper.run", "returnsText": true}]
        }
    })
}

#[derive(Clone, Default)]
struct Buffer(Arc<Mutex<Vec<u8>>>);
impl std::io::Write for Buffer {
    fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(b);
        Ok(b.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}
impl Buffer {
    fn lines(&self) -> Vec<Value> {
        String::from_utf8(self.0.lock().unwrap().clone()).unwrap().lines().map(|l| serde_json::from_str(l).unwrap()).collect()
    }
}

#[test]
fn declared_entries_need_the_permission_and_become_ns_services() {
    let m: Manifest = serde_json::from_value(plugin(true)).unwrap();
    m.validate().unwrap();
    let plist = info_plist([&m]);
    assert_eq!(plist[0]["NSPortName"], PORT);
    assert_eq!(plist[0]["NSMessage"], "keyService");
    assert_eq!(plist[0]["NSUserData"], "org.example.upper/upper");
    assert_eq!(plist[0]["NSMenuItem"]["default"], "Make Upper Case");
    assert!(plist[0]["NSReturnTypes"].is_array());
    let without: Manifest = serde_json::from_value(plugin(false)).unwrap();
    assert!(without.validate().is_err(), "an entry needs os [systemServices]");
    assert_eq!(info_plist([&without]), json!([]));
}

#[test]
fn requests_go_to_main_for_plugins_that_are_on_and_answers_go_back_to_the_helper() {
    let m: Manifest = serde_json::from_value(plugin(true)).unwrap();
    let mut k = Kernel::new(Registry::from_manifests(vec![m]), Audit::memory(), None);
    k.enable("org.example.upper").unwrap();
    let _ = k.take_events();
    let mut host = Host::new(k, None);
    let helper = Buffer::default();
    host.services.connect(Box::new(helper.clone()));

    host.services.requested(&mut host.kernel, 7, "org.example.upper/upper", "hello".into());
    let events = host.kernel.take_events();
    let asked = events.iter().find(|e| e.name == "os.services.requested").expect("main is asked");
    assert_eq!(asked.payload["action"], "org.example.upper.run");
    assert_eq!(asked.payload["text"], "hello");
    let request = asked.payload["request"].as_u64().unwrap();
    host.dispatch("os.services.reply", json!({"request": request, "text": "HELLO"})).unwrap();
    assert_eq!(helper.lines(), [json!({"id": 7, "text": "HELLO"})]);
    assert!(host.dispatch("os.services.reply", json!({"request": request})).is_err(), "answered once");

    // Unknown entries and plugins that are off are refused at once, without main.
    host.services.requested(&mut host.kernel, 8, "org.example.upper/nope", "x".into());
    host.kernel.disable("org.example.upper").unwrap();
    host.services.requested(&mut host.kernel, 9, "org.example.upper/upper", "x".into());
    let lines = helper.lines();
    assert!(lines[1]["error"].is_string() && lines[1]["id"] == 8);
    assert!(lines[2]["error"].as_str().unwrap().contains("turned off"));
    assert!(!host.kernel.take_events().iter().any(|e| e.name == "os.services.requested"));
    assert_eq!(host.services.in_flight(), 0);
}
