#[test]
fn desktop_catalogue_fixture_matches_the_rust_definitions() {
    let fixture: serde_json::Value =
        serde_json::from_str(include_str!("../fixtures/desktop.json")).unwrap();
    assert_eq!(
        serde_json::to_value(key_actions::desktop_catalogue()).unwrap(),
        fixture,
        "Regenerate with cargo run --manifest-path crates/key-actions/Cargo.toml --example catalogue"
    );
}

#[test]
fn register_fixture_matches_the_rust_table() {
    let fixture: serde_json::Value =
        serde_json::from_str(include_str!("../fixtures/register.json")).unwrap();
    assert_eq!(
        serde_json::to_value(key_actions::register_table()).unwrap(),
        fixture,
        "Regenerate with cargo run --manifest-path crates/key-actions/Cargo.toml --example register"
    );
}

#[test]
fn every_rust_alias_resolves_and_no_alias_is_listed() {
    let packaged = package_actions();
    let listed: std::collections::BTreeSet<String> = key_actions::desktop_catalogue()
        .actions
        .into_iter()
        .chain(key_actions::main_catalogue().actions)
        .map(|spec| spec.name)
        .chain(packaged.keys().cloned())
        .collect();
    let mut old_names = std::collections::BTreeSet::new();
    for (old, new) in key_actions::ALIASES {
        assert!(old_names.insert(*old), "{old} is listed twice");
        assert!(
            !listed.contains(*old),
            "{old} is deprecated but still listed"
        );
        assert_eq!(
            key_actions::resolve_alias(new),
            *new,
            "{new} is itself an alias"
        );
        // Desktop and main names resolve to a listed action and prepare under the old name.
        if !(new.starts_with("ui.") || new.starts_with("office.") || packaged.contains_key(*new)) {
            assert!(
                listed.contains(*new),
                "{old} -> {new}, which is not an action"
            );
            let params = serde_json::json!({"workspaceId": "w", "$unknown": 1});
            let main = key_actions::main_catalogue()
                .actions
                .iter()
                .any(|spec| spec.name == *new);
            let error = if main {
                key_actions::prepare_main(old, params)
            } else {
                key_actions::prepare(old, params)
            }
            .err();
            if let Some(error) = error {
                assert_ne!(error.code, key_actions::ErrorCode::UnknownAction, "{old}");
            }
        }
    }
}

#[test]
fn destructive_actions_are_listed_writes() {
    let specs: Vec<_> = key_actions::desktop_catalogue()
        .actions
        .into_iter()
        .chain(key_actions::main_catalogue().actions)
        .collect();
    let packaged = package_actions();
    for name in key_actions::DESTRUCTIVE {
        if name.starts_with("office.") {
            continue;
        }
        // A plugin package's action: its manifest says so.
        if let Some(spec) = packaged.get(*name) {
            assert!(spec["mutates"] == true && spec["destructive"] == true, "{name}");
            continue;
        }
        let spec = specs
            .iter()
            .find(|spec| spec.name == *name)
            .unwrap_or_else(|| panic!("{name} is not an action"));
        assert!(spec.mutates && spec.destructive, "{name}");
    }
    assert!(
        specs
            .iter()
            .all(|spec| spec.destructive == key_actions::is_destructive(&spec.name))
    );
}

/// MCP lists each action as a tool named with `_` for `.`; clients accept only
/// `^[a-zA-Z0-9_-]{1,64}$`. An id with `_` would make the mapping ambiguous.
#[test]
fn every_action_id_maps_to_a_valid_reversible_mcp_tool_name() {
    let names = key_actions::desktop_catalogue()
        .actions
        .into_iter()
        .chain(key_actions::main_catalogue().actions)
        .map(|spec| spec.name)
        .chain(
            key_actions::ALIASES
                .iter()
                .flat_map(|(old, new)| [old.to_string(), new.to_string()]),
        );
    for name in names {
        assert!(
            !name.contains('_'),
            "{name}: action ids must not contain `_`"
        );
        let tool = name.replace('.', "_");
        assert!(
            (1..=64).contains(&tool.len())
                && tool
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-'),
            "{name}: MCP tool name {tool} is not ^[a-zA-Z0-9_-]{{1,64}}$"
        );
        assert_eq!(tool.replace('_', "."), name);
    }
}

#[test]
fn a_client_names_the_plugin_whose_data_it_reaches_and_a_plugin_only_its_own() {
    use key_actions::plugin_data::{CALLER_ARG, PluginCaller};
    let params = |plugin: Option<&str>| serde_json::json!({"workspaceId": "w1", "item": {"kind": "source", "id": "s"}, "field": "f", "plugin": plugin});
    let named = key_actions::prepare_as("plugin.data.field.get", params(Some("org.example.a")), None).unwrap();
    assert_eq!(named.args[CALLER_ARG], "org.example.a");
    let own = PluginCaller::new("org.example.a").unwrap();
    assert!(key_actions::prepare_as("plugin.data.field.get", params(None), Some(&own)).is_ok());
    assert!(key_actions::prepare_as("plugin.data.field.get", params(Some("org.example.b")), Some(&own)).is_err());
    assert!(key_actions::prepare_as("plugin.data.field.get", params(None), None).is_err());
}

/// The typed actions plugin packages declare in their manifests (plugins/org.key.*/manifest.json),
/// by name: they are listed by the hosts that link the packages, not by key-actions.
fn package_actions() -> std::collections::BTreeMap<String, serde_json::Value> {
    let plugins = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../plugins");
    let mut actions = std::collections::BTreeMap::new();
    for entry in std::fs::read_dir(plugins).unwrap().flatten() {
        let Ok(text) = std::fs::read_to_string(entry.path().join("manifest.json")) else { continue };
        let manifest: serde_json::Value = serde_json::from_str(&text).unwrap();
        for action in manifest["contributes"]["actions"].as_array().into_iter().flatten() {
            actions.insert(action["name"].as_str().unwrap().to_string(), action.clone());
        }
    }
    actions
}
