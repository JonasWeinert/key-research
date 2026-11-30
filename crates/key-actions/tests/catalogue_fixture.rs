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
