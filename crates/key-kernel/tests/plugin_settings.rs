//! K2: plugins' settings in the kernel's per-plugin store: declared names and types only, a
//! quota, a checksum that sets a tampered file aside, and the one-time import of main's old
//! `userData/plugin-settings.json`.
use key_kernel::host::{Host, read_frame, write_frame};
use key_kernel::plugin_settings::{MAX_BYTES, SettingsStore};
use key_kernel::{Audit, Kernel, Registry};
use key_plugin_api::Manifest;
use serde_json::{Value, json};
use std::io::Cursor;

fn reading_time() -> Manifest {
    let m: Manifest = serde_json::from_value(json!({
        "manifestVersion": 1, "id": "com.example.reading-time", "name": "Reading Time", "version": "0.1.0",
        "publisher": {"id": "com.example", "name": "Example"}, "description": "Test plugin.", "license": "MIT",
        "layer": "user", "keyApi": "^0.1", "runtime": {"kind": "jsWorker", "entry": "dist/main.js"},
        "contributes": {"settings": [{"id": "general", "title": "Reading Time", "icon": "clock", "schema": {"type": "object", "properties": {
            "pace": {"type": "string", "enum": ["skim", "read", "study"], "default": "read"},
            "longRead": {"type": "number", "minimum": 1, "maximum": 600, "default": 45},
            "note": {"type": "string", "maxLength": 20},
            "tag": {"type": "boolean"}
        }}}]}
    }))
    .unwrap();
    m.validate().unwrap();
    m
}

#[test]
fn only_declared_names_and_fitting_values_are_kept() {
    let m = reading_time();
    let mut s = SettingsStore::memory();
    assert!(s.get(&m).is_empty());
    assert_eq!(s.set(&m, &json!({"pace": "study", "longRead": 30})).unwrap(), json!({"pace": "study", "longRead": 30}).as_object().unwrap().clone());
    for (bad, why) in [
        (json!({"secret": "x"}), "is not one of"),
        (json!({"pace": "fast"}), "one of its choices"),
        (json!({"longRead": "30"}), "must be a number"),
        (json!({"longRead": 0}), "below its minimum"),
        (json!({"note": "x".repeat(21)}), "longer than 20"),
        (json!({"tag": 1}), "must be a boolean"),
        (json!(["pace"]), "an object"),
    ] {
        let e = s.set(&m, &bad).unwrap_err();
        assert!(e.starts_with("invalid_params: ") && e.contains(why), "{bad}: {e}");
    }
    assert_eq!(s.get(&m)["pace"], "study", "a refused write changes nothing");
    // null resets a value to its default.
    assert!(!s.set(&m, &json!({"pace": null})).unwrap().contains_key("pace"));
}

#[test]
fn a_plugin_cannot_store_past_its_quota() {
    let mut m = reading_time();
    let props: serde_json::Map<String, Value> = (0..40).map(|i| (format!("f{i}"), json!({"type": "string"}))).collect();
    m.contributes.settings[0].schema = json!({"type": "object", "properties": props});
    let mut s = SettingsStore::memory();
    let mut stored = 0;
    let mut refused = None;
    for i in 0..40 {
        match s.set(&m, &json!({format!("f{i}"): "x".repeat(3_900)})) {
            Ok(_) => stored += 1,
            Err(e) => {
                refused = Some(e);
                break;
            }
        }
    }
    assert!(stored * 3_900 <= MAX_BYTES);
    assert!(refused.expect("the quota holds").starts_with("quota_exceeded: "));
}

#[test]
fn the_file_is_private_checksummed_and_set_aside_when_tampered_with() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("plugin-settings.json");
    let m = reading_time();
    SettingsStore::open(path.clone()).set(&m, &json!({"pace": "skim"})).unwrap();
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
    }
    assert_eq!(SettingsStore::open(path.clone()).get(&m)["pace"], "skim", "kept across restarts");
    // Someone edits a value by hand: the checksum no longer matches.
    let text = std::fs::read_to_string(&path).unwrap().replace("skim", "study");
    std::fs::write(&path, text).unwrap();
    let reopened = SettingsStore::open(path.clone());
    assert!(reopened.get(&m).is_empty(), "a tampered file is not trusted");
    assert!(reopened.recovered.is_some());
    assert!(path.with_extension("json.unreadable").exists(), "it is set aside, not deleted");
}

#[test]
fn main_imports_its_old_file_once_keeping_unknown_plugins_for_later() {
    let m = reading_time();
    let mut s = SettingsStore::memory();
    s.set(&m, &json!({"pace": "study"})).unwrap();
    let old = json!({
        "com.example.reading-time": {"pace": "skim", "longRead": 20, "gone": true, "note": "x".repeat(30)},
        "com.example.not-installed": {"a": 1}
    });
    let r = s.import(&old, &|id| (id == m.id).then(|| m.clone())).unwrap();
    assert_eq!(r.imported, ["com.example.reading-time"]);
    assert_eq!(r.pending, ["com.example.not-installed"]);
    assert_eq!(r.dropped, ["com.example.reading-time.gone", "com.example.reading-time.note"]);
    let values = s.get(&m);
    assert_eq!(values["pace"], "study", "what the kernel holds wins");
    assert_eq!(values["longRead"], 20);
}

#[test]
fn the_host_serves_settings_for_known_plugins() {
    let dir = tempfile::tempdir().unwrap();
    let kernel = Kernel::new(Registry::from_manifests(vec![reading_time()]), Audit::memory(), Some(dir.path().join("plugins.json")));
    let mut host = Host::new(kernel, None);
    let requests = [
        json!(["plugins.settings.set", {"id": "com.example.reading-time", "values": {"pace": "skim"}}]),
        json!(["plugins.settings.get", {"id": "com.example.reading-time"}]),
        json!(["plugins.settings.set", {"id": "com.example.reading-time", "values": {"pace": 3}}]),
        json!(["plugins.settings.get", {"id": "org.example.none"}]),
        json!(["plugins.settings.import", {"settings": {"com.example.reading-time": {"longRead": 60}}}]),
    ];
    let mut input = Vec::new();
    for (i, r) in requests.iter().enumerate() {
        write_frame(&mut input, &json!({"id": i + 1, "command": r[0], "args": r[1]})).unwrap();
    }
    let mut output = Vec::new();
    host.serve(&mut Cursor::new(input), &mut output).unwrap();
    let mut reader = Cursor::new(output);
    let out: Vec<Value> = std::iter::from_fn(|| read_frame(&mut reader).unwrap()).filter(|f| f["id"] != 0).collect();
    assert_eq!(out[0]["result"]["values"], json!({"pace": "skim"}));
    assert_eq!(out[1]["result"]["values"], json!({"pace": "skim"}));
    assert_eq!(out[2]["ok"], false);
    assert!(out[2]["error"].as_str().unwrap().starts_with("invalid_params"));
    assert_eq!(out[3]["ok"], false);
    assert_eq!(out[4]["result"]["imported"], json!(["com.example.reading-time"]));
    assert!(dir.path().join("plugin-settings.json").exists(), "kept beside the kernel's other files");
}
