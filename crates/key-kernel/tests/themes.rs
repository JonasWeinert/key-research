//! Themes in the kernel (K10): listing, choosing, fonts inside the package, fallbacks.
use key_kernel::host::Host;
use key_kernel::{Audit, Kernel, Registry};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};

fn first_party() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../plugins/first-party")
}

fn host(plugins: &Path, data: &Path) -> Host {
    let registry = Registry::load_dir(plugins).unwrap();
    Host { kernel: Kernel::new(registry, Audit::memory(), Some(data.join("plugins.json"))), secrets: None }
}

fn events(h: &mut Host) -> Vec<String> {
    h.kernel.take_events().into_iter().map(|e| e.name).collect()
}

#[test]
fn first_party_themes_are_listed_chosen_kept_and_dropped_with_their_plugin() {
    let data = tempfile::tempdir().unwrap();
    let mut h = host(&first_party(), data.path());
    let list = h.dispatch("themes.list", json!({})).unwrap();
    let ids: Vec<&str> = list["themes"].as_array().unwrap().iter().map(|t| t["id"].as_str().unwrap()).collect();
    assert_eq!(ids, ["org.key.theme-contrast/high-contrast", "org.key.theme-paper/paper"]);
    assert_eq!(list["active"], Value::Null);
    assert_eq!(list["density"], "regular");
    assert!(list["themes"][1]["problem"].is_null());

    let active = h.dispatch("themes.choose", json!({"theme": "org.key.theme-paper/paper", "density": "compact"})).unwrap();
    assert_eq!(active["id"], "org.key.theme-paper/paper");
    assert_eq!(active["density"], "compact");
    assert!(active["css"].as_str().unwrap().contains("--kx-bg: #f7f2e8;"));
    let fonts = active["fonts"].as_array().unwrap();
    assert_eq!(fonts.len(), 4);
    let root = first_party().join("org.key.theme-paper").canonicalize().unwrap();
    for f in fonts {
        assert!(Path::new(f["file"].as_str().unwrap()).starts_with(&root), "{f}");
        assert_eq!(f["family"], "Source Serif 4");
    }
    assert_eq!(events(&mut h), ["theme.changed"]);
    // Main sends it on as a live event: UI state, never a journaled fact.
    h.dispatch("events.live", json!({"name": "theme.changed"})).unwrap();
    // Choosing the same again changes nothing and says nothing.
    h.dispatch("themes.choose", json!({"theme": "org.key.theme-paper/paper"})).unwrap();
    assert!(events(&mut h).is_empty());

    // The choice outlives the process.
    let mut again = host(&first_party(), data.path());
    assert_eq!(again.dispatch("themes.active", json!({})).unwrap()["id"], "org.key.theme-paper/paper");

    // Turning the plugin off drops back to Key's theme and tells every window.
    h.dispatch("plugins.disable", json!({"id": "org.key.theme-paper"})).unwrap();
    assert!(events(&mut h).contains(&"theme.changed".to_string()));
    let active = h.dispatch("themes.active", json!({})).unwrap();
    assert_eq!(active["id"], Value::Null);
    assert_eq!(active["css"], "");
    assert!(active["problem"].as_str().unwrap().contains("plugin is off"));
    assert!(h.dispatch("themes.choose", json!({"theme": "org.key.theme-paper/paper"})).unwrap_err().contains("plugin is off"));
    h.dispatch("plugins.enable", json!({"id": "org.key.theme-paper"})).unwrap();
    assert_eq!(h.dispatch("themes.active", json!({})).unwrap()["id"], "org.key.theme-paper/paper");

    // Back to Key's own theme.
    let active = h.dispatch("themes.choose", json!({"theme": null})).unwrap();
    assert_eq!(active["id"], Value::Null);
    assert_eq!(active["density"], "compact");
    assert!(h.dispatch("themes.choose", json!({"density": "huge"})).is_err());
    assert!(h.dispatch("themes.choose", json!({"theme": "org.key.theme-paper/nope"})).unwrap_err().contains("No theme"));
}

fn theme_plugin(dir: &Path, id: &str, fonts: Value) {
    let manifest = json!({
        "manifestVersion": 1, "id": id, "name": "Test theme", "version": "1.0.0",
        "publisher": {"id": "org.example", "name": "Example"}, "description": "A theme.", "license": "MIT",
        "layer": "user", "keyApi": "^0.1", "runtime": {"kind": "declarative"},
        "contributes": {"themes": [{"id": "t", "title": "Test", "appearance": "light", "tokens": {"kx-bg": "#fafafa"}, "fonts": fonts}]}
    });
    std::fs::write(dir.join(format!("{id}.json")), serde_json::to_string(&manifest).unwrap()).unwrap();
}

#[test]
fn fonts_must_be_real_files_inside_the_package_and_bad_themes_are_refused_with_a_reason() {
    let plugins = tempfile::tempdir().unwrap();
    let data = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    // A missing file.
    theme_plugin(plugins.path(), "org.example.missing", json!([{"role": "serif", "family": "Gone", "files": [{"path": "fonts/gone.woff2"}]}]));
    // A file that is not a font.
    std::fs::create_dir_all(plugins.path().join("org.example.fake/fonts")).unwrap();
    std::fs::write(plugins.path().join("org.example.fake/fonts/x.woff2"), "<script>").unwrap();
    theme_plugin(plugins.path(), "org.example.fake", json!([{"role": "serif", "family": "Fake", "files": [{"path": "fonts/x.woff2"}]}]));
    // A symlink that leaves the package.
    std::fs::write(outside.path().join("real.ttf"), [0u8, 1, 0, 0, 9, 9]).unwrap();
    std::fs::create_dir_all(plugins.path().join("org.example.escape/fonts")).unwrap();
    std::os::unix::fs::symlink(outside.path().join("real.ttf"), plugins.path().join("org.example.escape/fonts/real.ttf")).unwrap();
    theme_plugin(plugins.path(), "org.example.escape", json!([{"role": "serif", "family": "Escape", "files": [{"path": "fonts/real.ttf"}]}]));
    // A good one, with a system font too.
    std::fs::create_dir_all(plugins.path().join("org.example.good/fonts")).unwrap();
    std::fs::write(plugins.path().join("org.example.good/fonts/g.woff2"), b"wOF2rest").unwrap();
    theme_plugin(plugins.path(), "org.example.good", json!([{"role": "serif", "family": "Good", "files": [{"path": "fonts/g.woff2"}]}, {"role": "display", "family": "New York"}]));
    // A remote font never loads: the manifest is refused at load.
    theme_plugin(plugins.path(), "org.example.remote", json!([{"role": "serif", "family": "Remote", "files": [{"path": "https://fonts.example.com/r.woff2"}]}]));

    let mut h = host(plugins.path(), data.path());
    for id in ["org.example.missing", "org.example.fake", "org.example.escape", "org.example.good"] {
        h.dispatch("plugins.enable", json!({"id": id})).unwrap();
    }
    let list = h.dispatch("themes.list", json!({})).unwrap();
    let refused = list["refused"].as_array().unwrap();
    assert!(refused.iter().any(|r| r["file"] == "org.example.remote.json" && r["reason"].as_str().unwrap().contains("never a URL")), "{refused:?}");
    for (id, reason) in [("org.example.missing", "is missing fonts/gone.woff2"), ("org.example.fake", "is not a font file"), ("org.example.escape", "outside its package")] {
        let err = h.dispatch("themes.choose", json!({"theme": format!("{id}/test")})).unwrap_err();
        assert!(err.contains(reason), "{id}: {err}");
        let row = list["themes"].as_array().unwrap().iter().find(|t| t["plugin"] == id).unwrap();
        assert!(row["problem"].as_str().unwrap().contains(reason), "{row}");
    }
    let active = h.dispatch("themes.choose", json!({"theme": "org.example.good/test"})).unwrap();
    assert_eq!(active["fonts"].as_array().unwrap().len(), 1);
    assert_eq!(active["systemFonts"], json!(["New York"]));
    // A file replaced after choosing is caught when the theme is applied again.
    std::fs::write(plugins.path().join("org.example.good/fonts/g.woff2"), "not a font").unwrap();
    let active = h.dispatch("themes.active", json!({})).unwrap();
    assert_eq!(active["id"], Value::Null);
    assert!(active["problem"].as_str().unwrap().contains("not a font file"));
}
