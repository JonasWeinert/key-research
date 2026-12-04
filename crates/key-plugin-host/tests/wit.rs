//! `wit/deps/api/catalogue.wit` is generated from the action catalogue (key-actions' desktop
//! and main catalogues, and the plugin packages' manifests) by key-plugin-api's generator.
//! `node tools/regen-plugin-wit.mjs` (or `KEY_PLUGIN_BLESS=1` on this test) rewrites it;
//! apps/key-office/scripts/generate-api-reference.mjs runs that script with the API reference.
use serde_json::json;
use std::path::Path;

fn generated() -> String {
    let mut actions = serde_json::to_value(key_actions::desktop_catalogue()).unwrap()["actions"].as_array().unwrap().clone();
    actions.extend(serde_json::to_value(key_actions::main_catalogue()).unwrap()["actions"].as_array().unwrap().iter().cloned());
    // Plugin packages declare their actions in their manifests (plugins/org.key.*/manifest.json).
    let plugins = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../plugins");
    let mut manifests: Vec<_> = std::fs::read_dir(&plugins).unwrap().flatten().map(|e| e.path().join("manifest.json")).filter(|p| p.is_file() && p.parent().and_then(|d| d.file_name()).is_some_and(|n| n.to_string_lossy().starts_with("org.key."))).collect();
    manifests.sort();
    for manifest in manifests {
        let m: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&manifest).unwrap()).unwrap();
        let known: std::collections::BTreeSet<String> = actions.iter().filter_map(|a| a["name"].as_str().map(str::to_string)).collect();
        actions.extend(m["contributes"]["actions"].as_array().into_iter().flatten().filter(|a| a["name"].as_str().is_some_and(|n| !known.contains(n))).cloned());
    }
    actions.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
    let wit = key_plugin_api::wit::catalogue_wit(&json!({"version": 1, "actions": actions}), "key:api@0.1.0").unwrap();
    format!("// Generated from the action catalogue by key-plugin-api (wit::catalogue_wit). Do not edit:\n// KEY_PLUGIN_BLESS=1 cargo test -p key-plugin-host --test wit rewrites it.\n{wit}")
}

#[test]
fn the_api_wit_is_generated_from_the_catalogue() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("wit/deps/api/catalogue.wit");
    let wit = generated();
    if std::env::var_os("KEY_PLUGIN_BLESS").is_some() {
        std::fs::write(&path, &wit).unwrap();
    }
    let committed = std::fs::read_to_string(&path).unwrap_or_default();
    assert!(
        committed == wit,
        "crates/key-plugin-host/wit/deps/api/catalogue.wit is stale: the action catalogue changed.\n\
         Regenerate it from the repository root with\n    node tools/regen-plugin-wit.mjs\n\
         (or KEY_PLUGIN_BLESS=1 cargo test -p key-plugin-host --test wit), commit it, and rebuild\n\
         WASM guests that use a changed typed function (node tools/build-wasm-plugins.mjs)."
    );
}

#[test]
fn the_plugin_worlds_resolve_with_the_api_package() {
    let mut resolve = wit_parser::Resolve::default();
    let (package, _) = resolve.push_dir(Path::new(env!("CARGO_MANIFEST_DIR")).join("wit")).unwrap();
    for world in ["plugin", "ui-plugin", "listener", "extractor"] {
        resolve.select_world(&[package], Some(world)).unwrap();
    }
    let api = resolve.packages.iter().find(|(_, p)| p.name.namespace == "key" && p.name.name == "api").unwrap().1;
    assert!(api.interfaces.contains_key("actions"));
    assert!(api.interfaces.contains_key("library-source"), "typed per-namespace interfaces");
}
