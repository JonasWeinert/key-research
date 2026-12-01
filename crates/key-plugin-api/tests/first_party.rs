//! Key's own manifests (plugins/first-party, B1 item 19) parse and validate like any other.
use key_plugin_api::{Layer, Manifest};
use std::path::PathBuf;

#[test]
fn first_party_manifests_are_valid() {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../plugins/first-party");
    let mut ids = Vec::new();
    for entry in std::fs::read_dir(&dir).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().is_none_or(|e| e != "json") {
            continue;
        }
        let text = std::fs::read_to_string(&path).unwrap();
        let manifest: Manifest =
            serde_json::from_str(&text).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
        if let Err(issues) = manifest.validate() {
            panic!("{}: {issues:?}", path.display());
        }
        assert_eq!(path.file_stem().unwrap().to_str().unwrap(), manifest.id);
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
