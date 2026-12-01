//! Key's own manifests (plugins/first-party, B1 item 19) parse and validate like any other.
use key_plugin_api::{Layer, Manifest};
use std::path::PathBuf;

#[test]
fn first_party_manifests_are_valid() {
    let plugins = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../plugins");
    // The areas not moved yet (first-party/<id>.json) and the plugin packages (<id>/manifest.json).
    let mut files: Vec<(PathBuf, String)> = Vec::new();
    for entry in std::fs::read_dir(plugins.join("first-party")).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().is_some_and(|e| e == "json") {
            let id = path.file_stem().unwrap().to_str().unwrap().to_string();
            files.push((path, id));
        }
    }
    for entry in std::fs::read_dir(&plugins).unwrap() {
        let dir = entry.unwrap().path();
        let name = dir.file_name().unwrap().to_str().unwrap().to_string();
        if name.starts_with("org.key.") && dir.join("manifest.json").is_file() {
            files.push((dir.join("manifest.json"), name));
        }
    }
    let mut ids = Vec::new();
    for (path, id) in files {
        let text = std::fs::read_to_string(&path).unwrap();
        let manifest: Manifest =
            serde_json::from_str(&text).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
        if let Err(issues) = manifest.validate() {
            panic!("{}: {issues:?}", path.display());
        }
        assert_eq!(id, manifest.id);
        assert!(manifest.owns.is_some(), "{} owns nothing", manifest.id);
        ids.push((manifest.id, manifest.layer));
    }
    ids.sort_by(|a, b| a.0.cmp(&b.0));
    let always_on: Vec<_> = ids
        .iter()
        .filter(|(_, l)| matches!(l, Layer::Kernel | Layer::Shell))
        .map(|(id, _)| id.as_str())
        .collect();
    assert_eq!(always_on, ["org.key.kernel", "org.key.shell"]);
    // The areas that moved into plugin packages (plugins/org.key.*/manifest.json) left this folder.
    let packages = std::fs::read_dir(dir.join("..")).unwrap().filter_map(Result::ok).filter(|e| e.file_name().to_string_lossy().starts_with("org.key.") && e.path().join("manifest.json").is_file()).count();
    assert!(ids.len() + packages >= 28, "{ids:?} and {packages} packages");
}
