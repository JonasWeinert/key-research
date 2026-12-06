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
    Host::new(Kernel::new(registry, Audit::memory(), Some(data.join("plugins.json"))), None)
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
    // Key's own theme at the compact density the person chose: heights only.
    assert!(active["css"].as_str().unwrap().contains("--kx-row-h: 24px;"));
    assert!(!active["css"].as_str().unwrap().contains("--kx-bg"));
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

#[test]
fn key_modes_accents_and_badges_are_chosen_kept_and_applied() {
    let data = tempfile::tempdir().unwrap();
    let mut h = host(&first_party(), data.path());
    let list = h.dispatch("themes.list", json!({})).unwrap();
    let modes: Vec<&str> = list["key"]["modes"].as_array().unwrap().iter().map(|m| m["id"].as_str().unwrap()).collect();
    assert_eq!(modes, ["default", "dense"]);
    assert_eq!(list["key"]["modes"][1]["preview"]["light"]["sidebar"], "#e9e7da");
    assert_eq!(list["key"]["accents"][0]["id"], "teal");
    assert_eq!(list["mode"], "default");
    assert_eq!(list["accent"], "teal");
    // Paper and High contrast declare only their default mode.
    for t in list["themes"].as_array().unwrap() {
        assert_eq!(t["modes"].as_array().unwrap().len(), 1, "{}", t["id"]);
    }

    let active = h.dispatch("themes.active", json!({})).unwrap();
    assert_eq!((active["mode"].as_str(), active["css"].as_str()), (Some("default"), Some("")), "Key's default is native.css");
    assert_eq!(active["flags"]["filledBadges"], false);

    let active = h.dispatch("themes.choose", json!({"mode": "dense"})).unwrap();
    assert_eq!(active["mode"], "dense");
    let css = active["css"].as_str().unwrap();
    assert!(css.contains("--kx-row-h-library: 40px;") && css.contains("--kx-control-h: 22px;"), "{css}");
    assert_eq!(active["flags"], json!({"filledBadges": true, "solidCapsules": true, "filledSelection": true, "heavyTitles": true}));
    assert_eq!(active["colors"]["light"]["kx-sidebar-solid"], "#e9e7da", "the add-on gets the mode's colours");
    assert_eq!(events(&mut h), ["theme.changed"]);

    // The person's badge choice wins over the mode's; density applies on top of the mode.
    let active = h.dispatch("themes.choose", json!({"badges": "tinted", "density": "compact"})).unwrap();
    assert_eq!(active["flags"]["filledBadges"], false);
    assert!(active["css"].as_str().unwrap().contains("--kx-control-h: 20px;"));
    // An accent: its tokens in both appearances, and the filled selection follows it.
    let active = h.dispatch("themes.choose", json!({"accent": "blue"})).unwrap();
    let css = active["css"].as_str().unwrap();
    assert!(css.contains("--kx-accent: #0a6cff;") && css.contains("--kx-accent: #3d8bff;") && css.contains("--kx-sidebar-selected: #0a6cff;"), "{css}");
    assert!(h.dispatch("themes.choose", json!({"accent": "neon"})).unwrap_err().contains("No accent neon"));
    assert!(h.dispatch("themes.choose", json!({"mode": "huge"})).unwrap_err().contains("No mode huge"));

    // Kept across a restart.
    let mut again = host(&first_party(), data.path());
    let active = again.dispatch("themes.active", json!({})).unwrap();
    assert_eq!((active["mode"].as_str(), active["accent"].as_str(), active["density"].as_str()), (Some("dense"), Some("blue"), Some("compact")));

    // Another theme without a mode goes to its default mode; Key's accent does not apply there.
    let active = h.dispatch("themes.choose", json!({"theme": "org.key.theme-paper/paper"})).unwrap();
    assert_eq!(active["mode"], "default");
    assert_eq!(active["accent"], Value::Null);
    assert!(!active["css"].as_str().unwrap().contains("--kx-accent: #0a6cff;"));
    // Back to Key: the default mode again, the accent kept.
    let active = h.dispatch("themes.choose", json!({"theme": null})).unwrap();
    assert_eq!((active["mode"].as_str(), active["accent"].as_str()), (Some("default"), Some("blue")));
    let active = h.dispatch("themes.choose", json!({"mode": null, "accent": null, "badges": null})).unwrap();
    assert_eq!((active["mode"].as_str(), active["accent"].as_str()), (Some("default"), Some("teal")));
    assert!(!active["css"].as_str().unwrap().contains("--kx-accent"), "no stored accent is Key teal, which is native.css");
    // Leaf green, the earlier default, is an explicit choice like any other.
    let active = h.dispatch("themes.choose", json!({"accent": "green"})).unwrap();
    assert_eq!(active["accent"], "green");
    assert!(active["css"].as_str().unwrap().contains("--kx-accent: #3e7d2c;"), "{}", active["css"]);
}

#[test]
fn a_plugin_themes_modes_are_chosen_and_a_removed_mode_falls_back_to_its_default() {
    let plugins = tempfile::tempdir().unwrap();
    let data = tempfile::tempdir().unwrap();
    let write = |modes: Value| {
        let manifest = json!({
            "manifestVersion": 1, "id": "org.example.modes", "name": "Modes", "version": "1.0.0",
            "publisher": {"id": "org.example", "name": "Example"}, "description": "A theme with modes.", "license": "MIT",
            "layer": "user", "keyApi": "^0.1", "runtime": {"kind": "declarative"},
            "contributes": {"themes": [
                {"id": "l", "title": "Moded", "appearance": "light", "tokens": {"kx-bg": "#fbfbf8"}, "modes": modes},
                {"id": "d", "title": "Moded", "appearance": "dark", "tokens": {"kx-bg": "#1b1b1a"}}
            ]}
        });
        std::fs::write(plugins.path().join("org.example.modes.json"), serde_json::to_string(&manifest).unwrap()).unwrap();
    };
    write(json!([{"id": "calm", "name": "Calm"}, {"id": "tight", "name": "Tight", "light": {"kx-row-h": "22px", "kx-line": "rgb(0 0 0 / 0.12)"}, "dark": {"kx-line": "rgb(255 255 255 / 0.12)"}}]));
    let mut h = host(plugins.path(), data.path());
    h.dispatch("plugins.enable", json!({"id": "org.example.modes"})).unwrap();
    let list = h.dispatch("themes.list", json!({})).unwrap();
    assert_eq!(list["themes"][0]["modes"].as_array().unwrap().len(), 2);
    let active = h.dispatch("themes.choose", json!({"theme": "org.example.modes/moded", "mode": "tight"})).unwrap();
    assert_eq!(active["mode"], "tight");
    let css = active["css"].as_str().unwrap();
    assert!(css.contains("--kx-bg: #fbfbf8;") && css.contains("--kx-row-h: 22px;") && css.contains("--kx-line: rgb(255 255 255 / 0.12);"), "{css}");
    assert!(h.dispatch("themes.choose", json!({"mode": "dense"})).unwrap_err().contains("No mode dense"));

    // The plugin drops the mode: the theme stays, at its default mode.
    write(json!([{"id": "calm", "name": "Calm"}]));
    let mut again = host(plugins.path(), data.path());
    let active = again.dispatch("themes.active", json!({})).unwrap();
    assert_eq!((active["id"].as_str(), active["mode"].as_str()), (Some("org.example.modes/moded"), Some("calm")));
    assert!(!active["css"].as_str().unwrap().contains("--kx-row-h: 22px;"));
}

#[test]
fn layouts_are_chosen_changed_reset_kept_and_follow_the_mode() {
    let data = tempfile::tempdir().unwrap();
    let mut h = host(&first_party(), data.path());
    let list = h.dispatch("themes.list", json!({})).unwrap();
    let ids: Vec<&str> = list["layouts"].as_array().unwrap().iter().map(|l| l["id"].as_str().unwrap()).collect();
    assert_eq!(ids, ["classic", "activity-bar", "vertical-tabs", "focus", "compact"]);
    let active = h.dispatch("themes.active", json!({})).unwrap();
    assert_eq!((active["layout"]["preset"].as_str(), active["layout"]["automatic"].as_bool()), (Some("classic"), Some(true)));
    assert_eq!(active["layout"]["layout"]["sidebar"], "left");

    // Dense suggests Compact while the layout is Automatic.
    let active = h.dispatch("themes.choose", json!({"mode": "dense"})).unwrap();
    assert_eq!(active["layout"]["preset"], "compact");
    assert_eq!(active["layout"]["layout"]["tabStyle"], "compact");

    // A preset, then single options on top of it; an option equal to the preset's is no change.
    events(&mut h);
    let active = h.dispatch("themes.choose", json!({"layout": {"preset": "focus"}})).unwrap();
    assert_eq!((active["layout"]["preset"].as_str(), active["layout"]["automatic"].as_bool()), (Some("focus"), Some(false)));
    assert_eq!(events(&mut h), ["theme.changed"]);
    let active = h.dispatch("themes.choose", json!({"layout": {"set": {"sidebar": "right", "tabStyle": "floating"}}})).unwrap();
    assert_eq!(active["layout"]["layout"]["sidebar"], "right");
    assert_eq!(active["layout"]["overrides"], json!({"sidebar": "right"}));
    assert_eq!(active["layout"]["modified"], true);

    // Kept across a restart; the activity bar's order and hidden items too.
    h.dispatch("themes.choose", json!({"layout": {"activity": {"order": ["org.key.search/search", "org.key.library/library"], "hidden": ["org.key.agent/agent"]}}})).unwrap();
    let mut again = host(&first_party(), data.path());
    let active = again.dispatch("themes.active", json!({})).unwrap();
    assert_eq!(active["layout"]["preset"], "focus");
    assert_eq!(active["layout"]["layout"]["sidebar"], "right");
    assert_eq!(active["layout"]["activity"]["hidden"], json!(["org.key.agent/agent"]));

    // S12: the bars, app-wide and per workspace; a workspace can follow the app-wide ones again.
    let side = json!({"order": ["pin:command:notes.create", "org.key.library/library"], "hidden": ["org.key.inbox/inbox"], "pins": ["command:notes.create"]});
    let active = again.dispatch("themes.choose", json!({"layout": {"sidebar": side}})).unwrap();
    assert_eq!(active["layout"]["sidebar"], side);
    let active = again.dispatch("themes.choose", json!({"layout": {"workspace": "w1", "bottomBar": {"hidden": ["org.key.review/reviews"]}}})).unwrap();
    assert_eq!(active["layout"]["workspaces"]["w1"]["bottomBar"]["hidden"], json!(["org.key.review/reviews"]));
    let active = host(&first_party(), data.path()).dispatch("themes.active", json!({})).unwrap();
    assert_eq!((&active["layout"]["sidebar"], active["layout"]["workspaces"]["w1"].is_object()), (&side, true));
    let active = again.dispatch("themes.choose", json!({"layout": {"workspace": "w1", "forgetWorkspace": true}})).unwrap();
    assert_eq!(active["layout"]["workspaces"], json!({}));
    for bad in [json!({"sidebar": {"pins": ["../x"]}}), json!({"forgetWorkspace": true}), json!({"bottomBar": {"order": ["nope"]}})] {
        assert!(again.dispatch("themes.choose", json!({"layout": bad})).is_err(), "{bad}");
    }

    // Reset to the preset drops the changed options; null goes back to Automatic.
    let active = again.dispatch("themes.choose", json!({"layout": {"reset": true}})).unwrap();
    assert_eq!((active["layout"]["layout"]["sidebar"].as_str(), active["layout"]["modified"].as_bool()), (Some("hidden"), Some(false)));
    let active = again.dispatch("themes.choose", json!({"layout": {"preset": null}})).unwrap();
    assert_eq!((active["layout"]["preset"].as_str(), active["layout"]["automatic"].as_bool()), (Some("compact"), Some(true)));

    // Only allowed values and known presets.
    for bad in [
        json!({"layout": {"preset": "nope"}}),
        json!({"layout": {"set": {"sidebar": "top"}}}),
        json!({"layout": {"set": {"inset": "40px"}}}),
        json!({"layout": {"set": {"css": "x"}}}),
        json!({"layout": {"activity": {"order": ["../../etc"]}}}),
    ] {
        assert!(again.dispatch("themes.choose", bad.clone()).is_err(), "{bad}");
    }
}

#[test]
fn a_theme_contributes_layouts_and_its_mode_suggests_one() {
    let plugins = tempfile::tempdir().unwrap();
    let data = tempfile::tempdir().unwrap();
    let manifest = json!({
        "manifestVersion": 1, "id": "org.example.shelf", "name": "Shelf", "version": "1.0.0",
        "publisher": {"id": "org.example", "name": "Example"}, "description": "A theme with a layout.", "license": "MIT",
        "layer": "user", "keyApi": "^0.1", "runtime": {"kind": "declarative"},
        "contributes": {"themes": [
            {"id": "l", "title": "Shelf", "appearance": "light", "tokens": {"kx-bg": "#fbfbf8"},
             "layouts": [{"id": "shelf", "name": "Shelf", "description": "Sidebar on the right.", "layout": {"sidebar": "right", "activityBar": "right"}}],
             "modes": [{"id": "plain", "name": "Plain"}, {"id": "shelved", "name": "Shelved", "layout": "shelf"}]},
            {"id": "d", "title": "Shelf", "appearance": "dark", "tokens": {"kx-bg": "#1b1b1a"}}
        ]}
    });
    std::fs::write(plugins.path().join("org.example.shelf.json"), serde_json::to_string(&manifest).unwrap()).unwrap();
    let mut h = host(plugins.path(), data.path());
    h.dispatch("plugins.enable", json!({"id": "org.example.shelf"})).unwrap();
    let list = h.dispatch("themes.list", json!({})).unwrap();
    let shelf = list["layouts"].as_array().unwrap().iter().find(|l| l["id"] == "org.example.shelf/shelf").unwrap().clone();
    assert_eq!(shelf["layout"]["activityBar"], "right");
    let active = h.dispatch("themes.choose", json!({"theme": "org.example.shelf/shelf", "mode": "shelved"})).unwrap();
    assert_eq!(active["layout"]["preset"], "org.example.shelf/shelf");
    assert_eq!(active["layout"]["layout"]["sidebar"], "right");

    // Chosen outright, then the plugin goes off: back to the suggestion of Key's own mode.
    h.dispatch("themes.choose", json!({"layout": {"preset": "org.example.shelf/shelf"}})).unwrap();
    h.dispatch("plugins.disable", json!({"id": "org.example.shelf"})).unwrap();
    let active = h.dispatch("themes.active", json!({})).unwrap();
    assert_eq!(active["layout"]["preset"], "classic");
    assert!(active["layout"]["problem"].as_str().unwrap().contains("not available"));
}


#[test]
fn font_packages_are_installed_verified_stored_named_by_themes_and_picked_per_role() {
    let plugins = tempfile::tempdir().unwrap();
    let data = tempfile::tempdir().unwrap();
    // A font package: two faces in the package, installed with it.
    std::fs::create_dir_all(plugins.path().join("org.example.fonts/fonts")).unwrap();
    std::fs::write(plugins.path().join("org.example.fonts/fonts/r.woff2"), b"wOF2regular").unwrap();
    std::fs::write(plugins.path().join("org.example.fonts/fonts/b.woff2"), b"wOF2bold").unwrap();
    let manifest = json!({
        "manifestVersion": 1, "id": "org.example.fonts", "name": "Example fonts", "version": "1.0.0",
        "publisher": {"id": "org.example", "name": "Example"}, "description": "Fonts.", "license": "MIT",
        "layer": "user", "keyApi": "^0.1", "runtime": {"kind": "declarative"},
        "contributes": {"fonts": [{"family": "Example Mono", "roles": ["mono"], "license": "OFL-1.1", "files": [{"path": "fonts/r.woff2"}, {"path": "fonts/b.woff2", "weight": 700}]}]}
    });
    std::fs::write(plugins.path().join("org.example.fonts.json"), serde_json::to_string(&manifest).unwrap()).unwrap();
    // A theme of another plugin names the family without files.
    theme_plugin(plugins.path(), "org.example.named", json!([{"role": "mono", "family": "Example Mono"}]));

    let mut h = host(plugins.path(), data.path());
    h.kernel.set_system_fonts(vec!["Helvetica Neue".into(), "Menlo".into()]);
    // Stored under their hash in the data folder, never served from the package.
    let installed = &h.kernel.fonts[0];
    assert_eq!((installed.family.as_str(), installed.faces.len(), installed.problem.clone()), ("Example Mono", 2, None));
    let store = data.path().join("fonts");
    assert!(installed.faces.iter().all(|f| f.file.starts_with(&store) && f.file.file_name().unwrap().to_string_lossy().starts_with(&f.sha256)));

    // Off: not offered. On: offered for its role, beside the Mac's fonts.
    let list = h.dispatch("themes.list", json!({})).unwrap();
    assert!(!list["fontOptions"].as_array().unwrap().iter().any(|o| o["family"] == "Example Mono"));
    for id in ["org.example.fonts", "org.example.named"] {
        h.dispatch("plugins.enable", json!({"id": id})).unwrap();
    }
    let list = h.dispatch("themes.list", json!({})).unwrap();
    let options = list["fontOptions"].as_array().unwrap();
    assert_eq!(options[0]["family"], "Example Mono");
    assert_eq!(options[0]["roles"], json!(["mono"]));
    assert!(options.iter().any(|o| o["family"] == "Menlo" && o["plugin"].is_null()));

    // The theme's family resolves to the package's stored files, not a system font.
    let active = h.dispatch("themes.choose", json!({"theme": "org.example.named/test"})).unwrap();
    assert_eq!(active["fonts"].as_array().unwrap().len(), 2);
    assert_eq!(active["systemFonts"], json!([]));

    // The person picks fonts per role: a system font for the UI, refused outside the list.
    let active = h.dispatch("themes.choose", json!({"theme": null, "fonts": {"ui": "Helvetica Neue", "mono": "Example Mono"}})).unwrap();
    let css = active["css"].as_str().unwrap();
    assert!(css.contains("--kx-font: \"Helvetica Neue\", ") && css.contains("--kx-font-mono: \"Example Mono\", "), "{css}");
    assert_eq!(active["fonts"].as_array().unwrap().len(), 2);
    assert_eq!(active["systemFonts"], json!(["Helvetica Neue"]));
    assert!(h.dispatch("themes.choose", json!({"fonts": {"ui": "Example Mono"}})).unwrap_err().contains("not a font package"));
    assert!(h.dispatch("themes.choose", json!({"fonts": {"ui": "Comic Remote"}})).is_err());
    // Turning the package off drops its family back to the theme's with a note.
    h.dispatch("plugins.disable", json!({"id": "org.example.fonts"})).unwrap();
    let active = h.dispatch("themes.active", json!({})).unwrap();
    assert!(!active["css"].as_str().unwrap().contains("Example Mono"));
    assert!(active["fontProblems"][0].as_str().unwrap().contains("Example Mono is not available"));
    // A reset role is the theme's own again.
    let active = h.dispatch("themes.choose", json!({"fonts": {"ui": null, "mono": null}})).unwrap();
    assert_eq!(active["fontChoice"], json!({}));
}
