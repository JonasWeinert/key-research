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
    let listed: std::collections::BTreeSet<String> = key_actions::desktop_catalogue()
        .actions
        .into_iter()
        .chain(key_actions::main_catalogue().actions)
        .map(|spec| spec.name)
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
        if !(new.starts_with("ui.") || new.starts_with("office.")) {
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
    for name in key_actions::DESTRUCTIVE {
        if name.starts_with("office.") {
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
