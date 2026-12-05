//! key-plugin-host against a real component (tests/probe, built by
//! tools/build-wasm-plugins.mjs): limits, no ambient authority, caller stamping, digest
//! verification, crash isolation and idle unload.
use base64::Engine as _;
use key_plugin_host::{Bridge, CallError, Host, Limits, discover, load_package};
use serde_json::{Value, json};
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;

const PROBE: &[u8] = include_bytes!("fixtures/probe.wasm");

#[derive(Default)]
struct Main {
    calls: Mutex<Vec<(String, Value)>>,
    events: Mutex<Vec<(String, Value)>>,
}

impl Bridge for Main {
    fn call(&self, plugin_id: &str, request: Value, _timeout: Duration) -> Result<Value, CallError> {
        self.calls.lock().unwrap().push((plugin_id.to_string(), request.clone()));
        match request["kind"].as_str() {
            Some("action") if request["action"] == "library.source.get" => Ok(json!({"id": request["params"]["id"], "title": "Stamped"})),
            // The plugin's own data store (K2), as the kernel would answer for `plugin:<id>`.
            Some("action") if request["action"] == "plugin.data.record.put" => Ok(json!({"id": "r1", "revision": 1})),
            Some("action") if request["action"] == "plugin.data.record.get" => Ok(json!({"plugin": plugin_id, "collection": "notes", "id": "r1", "scope": "plugin", "v": 1, "revision": 1, "data": {"text": "hi"}})),
            Some("action") if request["action"] == "plugin.data.field.set" => Ok(json!(3)),
            Some("action") => Err(CallError::new("unauthorized", "Not in this plugin's grant")),
            Some("net") => Ok(json!({"status": 200, "headers": [], "body": base64::engine::general_purpose::STANDARD.encode("fetched")})),
            _ => Err(CallError::new("invalid_params", "?")),
        }
    }
    fn event(&self, name: &str, payload: Value) {
        self.events.lock().unwrap().push((name.to_string(), payload));
    }
}

fn manifest(id: &str, permissions: Value) -> Value {
    with_data(id, permissions, true)
}

/// A probe manifest; `data` declares the plugin's own store (the probe imports `data`).
fn with_data(id: &str, permissions: Value, data: bool) -> Value {
    let mut m = json!({
        "manifestVersion": 1, "id": id, "name": "Probe", "version": "0.1.0",
        "publisher": {"id": "org.example", "name": "Example"}, "description": "A test plugin.",
        "license": "MIT", "layer": "user", "keyApi": "^0.1",
        "runtime": {"kind": "wasm", "component": "probe.wasm", "world": "key:plugin/plugin@0.1.0"},
        "permissions": permissions,
    });
    if data {
        m["data"] = json!({"version": 1, "collections": [{"name": "notes", "scope": "plugin", "schema": {"type": "object"}}]});
    }
    m
}

fn granted() -> Value {
    json!([
        {"permission": {"kind": "actions", "patterns": ["library.source.get"]}, "reason": "Reads sources."},
        {"permission": {"kind": "network", "hosts": ["*.example.org"]}, "reason": "Fetches."},
    ])
}

/// Writes a package folder under `root` and pins its digest in `root/digests.json`.
fn package(root: &Path, id: &str, permissions: Value) {
    let dir = root.join(id);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("manifest.json"), serde_json::to_vec_pretty(&manifest(id, permissions)).unwrap()).unwrap();
    std::fs::write(dir.join("probe.wasm"), PROBE).unwrap();
    let found = digest_of(&dir);
    let pins_path = root.join("digests.json");
    let mut pins: serde_json::Map<String, Value> = std::fs::read_to_string(&pins_path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
    pins.insert(id.into(), json!(found));
    std::fs::write(pins_path, serde_json::to_vec(&pins).unwrap()).unwrap();
}

fn digest_of(dir: &Path) -> String {
    let loader = key_extension_package::PackageLoader::new(Default::default(), key_extension_package::SignaturePolicy { require_signed_archives: true, allow_unsigned_development_directories: true });
    loader.load_development_directory(dir, &key_extension_package::DenyAllSignatureVerifier).unwrap().content_sha256().to_hex()
}

fn host(packages: &[(&str, Value)]) -> (Arc<Host>, Arc<Main>, tempfile::TempDir) {
    let root = tempfile::tempdir().unwrap();
    for (id, permissions) in packages {
        package(root.path(), id, permissions.clone());
    }
    let main = Arc::new(Main::default());
    let host = Arc::new(Host::new(main.clone()).unwrap());
    let (found, issues) = discover(root.path());
    assert!(issues.is_empty(), "{issues:?}");
    for p in found {
        let id = p.manifest.id.clone();
        host.add(p);
        host.set_enabled(&id, true).unwrap();
    }
    (host, main, root)
}

const P: &str = "org.example.probe";

#[test]
fn actions_run_and_calls_leave_as_the_plugin() {
    let (host, main, _root) = host(&[(P, granted())]);
    let r = host.run_action(P, "org.example.probe.echo", &json!({"a": 1})).unwrap();
    assert_eq!(r["params"], json!({"a": 1}));
    let r = host.run_action(P, "org.example.probe.call", &json!({"action": "library.source.get", "params": {"id": "s1", "workspaceId": "w"}})).unwrap();
    assert_eq!(r["ok"]["title"], "Stamped");
    let calls = main.calls.lock().unwrap().clone();
    assert_eq!(calls[0].0, P, "stamped with the plugin's id, never one the guest names");
    assert_eq!(calls[0].1["action"], "library.source.get");
    // A refusal comes back to the guest as an ordinary error value.
    let r = host.run_action(P, "org.example.probe.call", &json!({"action": "library.source.delete", "params": {}})).unwrap();
    assert!(r["error"]["code"].as_str().unwrap().ends_with("PermissionDenied"), "{r}");
}

#[test]
fn typed_api_functions_call_their_catalogue_action() {
    let (host, main, _root) = host(&[(P, granted())]);
    let r = host.run_action(P, "org.example.probe.typed", &json!({"id": "s9", "workspaceId": "w1"})).unwrap();
    assert_eq!(r["ok"]["id"], "s9");
    let calls = main.calls.lock().unwrap().clone();
    assert_eq!(calls[0].1["action"], "library.source.get");
    assert_eq!(calls[0].1["params"], json!({"id": "s9", "workspaceId": "w1"}));
}

#[test]
fn no_ambient_authority_and_network_only_to_granted_hosts() {
    // The probe imports `net` and `key:api`: without those grants it cannot even start.
    let (host, main, _root) = host(&[(P, json!([]))]);
    let e = host.run_action(P, "org.example.probe.echo", &json!({})).unwrap_err();
    assert_eq!(e.code, "permission_denied", "{e:?}");
    assert!(e.message.contains("does not grant"), "{}", e.message);
    assert!(main.calls.lock().unwrap().is_empty());

    let (host, main, _root) = host_granted();
    let ok = host.run_action(P, "org.example.probe.fetch", &json!({"url": "https://api.example.org/x"})).unwrap();
    assert_eq!(ok["body"], "fetched");
    for url in ["https://evil.test/x", "http://api.example.org/x", "https://example.org.evil.test/"] {
        let r = host.run_action(P, "org.example.probe.fetch", &json!({"url": url})).unwrap();
        assert!(r["error"]["code"].as_str().unwrap().ends_with("PermissionDenied"), "{url}: {r}");
    }
    let nets = main.calls.lock().unwrap().iter().filter(|(_, r)| r["kind"] == "net").count();
    assert_eq!(nets, 1, "refused requests never reach main");
}

fn host_granted() -> (Arc<Host>, Arc<Main>, tempfile::TempDir) {
    host(&[(P, granted())])
}

#[test]
fn a_component_importing_wasi_files_cannot_start() {
    // A core module that imports a WASI filesystem function, wrapped as a component.
    let wit = "package test:ambient; interface files { read: func(path: string) -> list<u8>; } world ambient { import files; export key:api/actions@0.1.0; }";
    let mut resolve = wit_parser::Resolve::default();
    resolve.push_dir(Path::new(env!("CARGO_MANIFEST_DIR")).join("wit")).unwrap();
    let pkg = resolve.push_str("ambient.wit", wit).unwrap();
    let world = resolve.select_world(&[pkg], Some("ambient")).unwrap();
    let mut module = wat::parse_str(
        r#"(module
            (import "test:ambient/files" "read" (func (param i32 i32 i32)))
            (memory (export "memory") 1)
            (func (export "cabi_realloc") (param i32 i32 i32 i32) (result i32) i32.const 8)
            (func (export "key:api/actions@0.1.0#run") (param i32 i32 i32 i32) (result i32) i32.const 0))"#,
    )
    .unwrap();
    wit_component::embed_component_metadata(&mut module, &resolve, world, wit_component::StringEncoding::UTF8).unwrap();
    let component = wit_component::ComponentEncoder::default().module(&module).unwrap().encode().unwrap();
    let root = tempfile::tempdir().unwrap();
    package(root.path(), P, granted());
    std::fs::write(root.path().join(P).join("probe.wasm"), &component).unwrap();
    let digest = digest_of(&root.path().join(P));
    let pkg = load_package(&root.path().join(P), Some(&digest)).unwrap();
    let main = Arc::new(Main::default());
    let host = Host::new(main).unwrap();
    host.add(pkg);
    host.set_enabled(P, true).unwrap();
    let e = host.run_action(P, "org.example.probe.echo", &json!({})).unwrap_err();
    assert!(e.message.contains("test:ambient/files") || e.message.contains("files"), "{e:?}");
}

#[test]
fn time_and_memory_limits_stop_the_call_not_the_host() {
    let (host, main, _root) = host_granted();
    host.set_limits_for_tests(P, Limits { call_ms: 200, memory_mb: 32 });
    // Compiling the component (slow in an unoptimised test build) is not the plugin's time.
    host.run_action(P, "org.example.probe.echo", &json!({})).unwrap();
    let t = std::time::Instant::now();
    let e = host.run_action(P, "org.example.probe.loop", &json!({})).unwrap_err();
    assert_eq!(e.code, "timed_out", "{e:?}");
    assert!(t.elapsed() < Duration::from_secs(5), "stopped near its limit, not later: {:?}", t.elapsed());
    let e = host.run_action(P, "org.example.probe.grow", &json!({"mb": 64})).unwrap_err();
    assert!(e.message.contains("memory limit"), "{e:?}");
    // The host and a fresh instance carry on.
    let r = host.run_action(P, "org.example.probe.echo", &json!({})).unwrap();
    assert_eq!(r["calls"], 1, "a new instance after each crash");
    let crashed: Vec<_> = main.events.lock().unwrap().iter().filter(|(n, _)| n == "plugin.crashed").map(|(_, p)| p["limit"].clone()).collect();
    assert_eq!(crashed, vec![json!("time"), json!("memory")]);
    // Raised limits let the same call through.
    host.set_limits(P, Limits { call_ms: 5_000, memory_mb: 128 }).unwrap();
    assert_eq!(host.run_action(P, "org.example.probe.grow", &json!({"mb": 64})).unwrap()["grew"], 64);
    assert!(host.set_limits(P, Limits { call_ms: 100, memory_mb: 32 }).is_err(), "never below the defaults");
}

#[test]
fn crashes_are_isolated_and_repeated_ones_quarantine() {
    let other = "org.example.other";
    let (host, main, _root) = host(&[(P, granted()), (other, granted())]);
    for _ in 0..3 {
        let e = host.run_action(P, "org.example.probe.trap", &json!({})).unwrap_err();
        assert_eq!(e.code, "execution_failed");
    }
    let e = host.run_action(P, "org.example.probe.echo", &json!({})).unwrap_err();
    assert_eq!(e.code, "plugin_disabled", "quarantined after three crashes: {e:?}");
    assert_eq!(host.run_action(other, "org.example.other.echo", &json!({})).unwrap()["calls"], 1, "the neighbour is untouched");
    assert!(main.events.lock().unwrap().iter().any(|(n, p)| n == "plugin.crashed" && p["quarantined"] == true));
    // Turning it off and on clears the quarantine.
    host.set_enabled(P, false).unwrap();
    host.set_enabled(P, true).unwrap();
    assert!(host.run_action(P, "org.example.probe.echo", &json!({})).is_ok());
}

#[test]
fn instances_start_on_demand_and_unload_when_idle() {
    let (host, main, _root) = host_granted();
    assert_eq!(host.status()["plugins"][0]["loaded"], false);
    host.run_action(P, "org.example.probe.echo", &json!({})).unwrap();
    assert_eq!(host.run_action(P, "org.example.probe.echo", &json!({})).unwrap()["calls"], 2);
    assert_eq!(host.status()["plugins"][0]["loaded"], true);
    assert!(host.unload(P));
    assert_eq!(host.status()["plugins"][0]["loaded"], false);
    assert_eq!(host.run_action(P, "org.example.probe.echo", &json!({})).unwrap()["calls"], 1);
    let usage: Vec<_> = main.events.lock().unwrap().iter().filter(|(n, _)| n == "plugin.usage").map(|(_, p)| p.clone()).collect();
    assert_eq!(usage.len(), 3);
    assert!(usage.iter().all(|u| u["pluginId"] == P && u["memoryBytes"].as_u64().unwrap() > 0));
    // A turned-off plugin is refused and unloaded.
    host.set_enabled(P, false).unwrap();
    assert_eq!(host.run_action(P, "org.example.probe.echo", &json!({})).unwrap_err().code, "plugin_disabled");
}

#[test]
fn packages_must_match_their_pinned_digest() {
    let root = tempfile::tempdir().unwrap();
    package(root.path(), P, granted());
    let (found, issues) = discover(root.path());
    assert_eq!(found.len(), 1, "{issues:?}");
    // One changed byte in the component.
    let mut tampered = PROBE.to_vec();
    let last = tampered.len() - 1;
    tampered[last] ^= 1;
    std::fs::write(root.path().join(P).join("probe.wasm"), tampered).unwrap();
    let (found, issues) = discover(root.path());
    assert!(found.is_empty());
    assert!(issues[0].contains("does not match its pinned digest"), "{issues:?}");
    // No pin at all.
    std::fs::remove_file(root.path().join("digests.json")).unwrap();
    let (found, issues) = discover(root.path());
    assert!(found.is_empty() && issues[0].contains("no pinned digest"), "{issues:?}");
}

#[test]
fn logs_reach_main_as_the_plugin() {
    let (host, main, _root) = host_granted();
    host.run_action(P, "org.example.probe.log", &json!({})).unwrap();
    let logs: Vec<_> = main.events.lock().unwrap().iter().filter(|(n, _)| n == "plugin.log").map(|(_, p)| p.clone()).collect();
    assert_eq!(logs, vec![json!({"pluginId": P, "level": "info", "message": "probe says hello"})]);
}

#[test]
fn a_plugin_upgrades_its_own_stored_values() {
    let (host, _main, _root) = host_granted();
    assert_eq!(host.upgrade_record(P, 1, &json!({"doi": "10.1/x"})).unwrap(), json!({"doi": "10.1/x", "v2": true}));
    let e = host.upgrade_record(P, 1, &json!({"refuse": true})).unwrap_err();
    assert_eq!((e.code.as_str(), e.message.as_str()), ("execution_failed", "probe refused to upgrade"));
}

#[test]
fn listeners_run_before_hooks_and_take_filtered_facts() {
    let (host, _main, _root) = host_granted();
    let value = json!({"action": "library.source.get", "params": {"id": "s1"}});
    assert_eq!(host.run_hook(P, "action.run", &value).unwrap(), json!({"kind": "next", "value": {"action": "library.source.get", "params": {"id": "s1", "seenByProbe": true}}}));
    assert_eq!(host.run_hook(P, "action.run", &json!({"params": {"forbid": true}})).unwrap(), json!({"kind": "veto", "reason": "probe vetoed action.run"}));
    assert_eq!(host.run_hook(P, "action.run", &json!({"params": {"answer": true}})).unwrap()["kind"], "answer");
    host.deliver(P, &[json!({"seq": 1, "name": "item.created"}), json!({"seq": 2, "name": "item.updated"})]).unwrap();
    assert_eq!(host.run_action(P, "org.example.probe.events", &json!({})).unwrap()["seen"], json!(["item.created", "item.updated"]));
    // A listener that overruns is stopped like any call; the kernel skips it.
    host.set_limits_for_tests(P, Limits { call_ms: 200, memory_mb: 32 });
    assert!(host.run_action(P, "org.example.probe.loop", &json!({})).is_err());
}

/// Writes a package whose component is `component`, pinned to its digest when it loads.
fn package_with(root: &Path, id: &str, component: &[u8]) {
    package(root, id, granted());
    std::fs::write(root.join(id).join("probe.wasm"), component).unwrap();
    if let Ok(loaded) = std::panic::catch_unwind(|| digest_of(&root.join(id))) {
        std::fs::write(root.join(DIGESTS_FILE), serde_json::to_vec(&json!({ id: loaded })).unwrap()).unwrap();
    }
}
const DIGESTS_FILE: &str = "digests.json";

#[test]
fn invalid_and_oversized_components_are_rejected_before_instantiation() {
    // Larger than a package may carry: the loader refuses it, so it is never compiled.
    let root = tempfile::tempdir().unwrap();
    let mut big = PROBE.to_vec();
    big.resize(32 * 1024 * 1024 + 1, 0);
    package_with(root.path(), P, &big);
    let error = load_package(&root.path().join(P), Some("0")).unwrap_err();
    assert!(error.contains("component") || error.contains("bytes") || error.contains("large"), "{error}");
    let (found, issues) = discover(root.path());
    assert!(found.is_empty() && !issues.is_empty(), "{issues:?}");

    // Not a component: the call is refused when it is compiled, before any instance starts,
    // and the host neither counts a crash nor keeps an instance.
    let root = tempfile::tempdir().unwrap();
    package_with(root.path(), P, b"not a component");
    let (found, issues) = discover(root.path());
    let main = Arc::new(Main::default());
    let host = Host::new(main.clone()).unwrap();
    match found.into_iter().next() {
        // The loader may refuse it outright: rejected before instantiation as well.
        None => assert!(!issues.is_empty()),
        Some(p) => {
            host.add(p);
            host.set_enabled(P, true).unwrap();
            for _ in 0..4 {
                let e = host.run_action(P, "org.example.probe.echo", &json!({})).unwrap_err();
                assert_eq!(e.code, "execution_failed", "{e:?}");
                assert!(e.message.contains("InvalidComponent"), "{e:?}");
            }
            let status = host.status();
            let probe = &status["plugins"][0];
            assert_eq!(probe["loaded"], false, "{status}");
            assert_eq!(probe["quarantined"], false, "never instantiated, so never a crash: {status}");
            assert_eq!(probe["stats"]["crashes"], 0, "{status}");
            assert!(!main.events.lock().unwrap().iter().any(|(n, _)| n == "plugin.crashed"));
        }
    }
}

#[test]
fn input_is_rejected_before_crossing_the_component_boundary() {
    let (host, main, _root) = host_granted();
    assert_eq!(host.run_action(P, "org.example.probe.echo", &json!({})).unwrap()["calls"], 1);
    // More than the sandbox takes (8 MiB and a little): refused before the guest sees it.
    let huge = "x".repeat(9 * 1024 * 1024);
    let e = host.run_action(P, "org.example.probe.echo", &json!({ "text": huge })).unwrap_err();
    assert_eq!(e.code, "invalid_params", "{e:?}");
    assert!(e.message.contains("at most"), "{e:?}");
    let e = host.run_hook(P, "library.source.update", &json!({ "text": huge })).unwrap_err();
    assert_eq!(e.code, "invalid_params", "{e:?}");
    let e = host.deliver(P, &[json!({ "text": huge })]).unwrap_err();
    assert_eq!(e.code, "invalid_params", "{e:?}");
    let page = key_plugin_host::Snapshot { url: "https://example.org/".into(), document: Some(huge.clone()), ..Default::default() };
    assert_eq!(host.extract(P, &page).unwrap_err().code, "invalid_params");
    // The same instance carries on: nothing reached it, nothing crashed.
    assert_eq!(host.run_action(P, "org.example.probe.echo", &json!({})).unwrap()["calls"], 2, "the instance was not touched");
    assert!(!main.events.lock().unwrap().iter().any(|(n, _)| n == "plugin.crashed"));
}

#[test]
fn the_plugins_own_data_is_reached_as_plugin_data_actions() {
    let (host, main, _root) = host_granted();
    let r = host.run_action(P, "org.example.probe.data", &json!({"workspaceId": "w1"})).unwrap();
    assert_eq!(r["put"], json!({"id": "r1", "revision": 1}), "{r}");
    assert_eq!(r["got"]["data"], json!({"text": "hi"}));
    assert_eq!(r["field"], 3);
    let calls = main.calls.lock().unwrap().clone();
    let actions: Vec<_> = calls.iter().map(|(who, r)| (who.as_str(), r["action"].as_str().unwrap_or_default())).collect();
    assert_eq!(actions, vec![(P, "plugin.data.record.put"), (P, "plugin.data.record.get"), (P, "plugin.data.field.set")]);
    let put = &calls[0].1["params"];
    assert_eq!(put["workspaceId"], "w1");
    assert_eq!(put["collection"], "notes");
    assert_eq!(put["item"], json!({"kind": "source", "id": "s1"}));
    assert_eq!(put["data"], json!({"text": "hi"}));
    assert!(put.get("plugin").is_none(), "the kernel names the plugin, never the guest");
    assert_eq!(calls[2].1["params"]["expectedRevision"], 0);
}

#[test]
fn a_plugin_without_a_data_declaration_cannot_import_the_store() {
    let root = tempfile::tempdir().unwrap();
    let dir = root.path().join(P);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("manifest.json"), serde_json::to_vec(&with_data(P, granted(), false)).unwrap()).unwrap();
    std::fs::write(dir.join("probe.wasm"), PROBE).unwrap();
    let pkg = load_package(&dir, Some(&digest_of(&dir))).unwrap();
    let host = Host::new(Arc::new(Main::default())).unwrap();
    host.add(pkg);
    host.set_enabled(P, true).unwrap();
    let e = host.run_action(P, "org.example.probe.echo", &json!({})).unwrap_err();
    assert_eq!(e.code, "permission_denied", "{e:?}");
    assert!(e.message.contains("data"), "{}", e.message);
}

#[test]
fn kit_surfaces_render_and_answer_their_events() {
    let (host, _main, _root) = host_granted();
    let tree = host.render(P, "panel-1", "Counter", &json!({"start": 2})).unwrap();
    assert_eq!(tree["component"], "Stack");
    assert_eq!(tree["children"][0]["props"]["text"], "Counter in panel-1: 2");
    assert_eq!(tree["children"][1]["props"]["onPress"], json!({"$handler": "add"}));
    let next = host.ui_event(P, "panel-1", "add", &json!([])).unwrap();
    assert_eq!(next["children"][0]["props"]["text"], "Counter in panel-1: 3", "the instance keeps the surface's state");
    let e = host.ui_event(P, "panel-1", "nope", &json!([])).unwrap_err();
    assert_eq!(e.code, "execution_failed");
    // Only the kit reaches the shell.
    let e = host.render(P, "panel-1", "Counter", &json!({"broken": true})).unwrap_err();
    assert!(e.message.contains("kit"), "{}", e.message);
}

#[test]
fn a_plugin_without_the_ui_export_has_no_surfaces() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../plugins/packages/org.key.springer");
    let pins: Value = serde_json::from_str(&std::fs::read_to_string(dir.parent().unwrap().join("digests.json")).unwrap()).unwrap();
    let pkg = load_package(&dir, pins["org.key.springer"].as_str()).unwrap();
    let host = Host::new(Arc::new(Main::default())).unwrap();
    host.add(pkg);
    host.set_enabled("org.key.springer", true).unwrap();
    let e = host.render("org.key.springer", "s", "Panel", &json!({})).unwrap_err();
    assert_eq!(e.code, "unknown_action", "{e:?}");
}

#[test]
fn a_developer_package_loads_only_with_the_digest_it_was_pinned_with() {
    let root = tempfile::tempdir().unwrap();
    let dir = root.path().join("my-plugin");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("manifest.json"), serde_json::to_vec(&manifest(P, granted())).unwrap()).unwrap();
    std::fs::write(dir.join("probe.wasm"), PROBE).unwrap();
    let pin = digest_of(&dir);
    let pkg = load_package(&dir, Some(&pin)).unwrap();
    assert_eq!(pkg.sha256, pin);
    // The developer rebuilt it: the pinned digest no longer matches until the person re-pins.
    std::fs::write(dir.join("probe.wasm"), [PROBE, b"changed".as_slice()].concat()).unwrap();
    let e = load_package(&dir, Some(&pin)).unwrap_err();
    assert!(e.contains("does not match its pinned digest"), "{e}");
    assert!(load_package(&dir, None).unwrap_err().contains("no pinned digest"));
}
