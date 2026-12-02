// The scholarly lookup (org.key.metadata's; the Inbox's actions are org.key.library's, tested in
// plugins/org.key.library/crates/key-library-app/tests/library_inbox.rs).
mod common;
use common::{exact, rejected};
use serde_json::json;

#[test]
fn the_scholarly_lookup_prepares_its_exact_command() {
    exact(&[("library.scholarly.lookup", "scholarly_lookup_resource", json!({"resource":"10.7/long"}))]);
}

#[test]
fn the_scholarly_lookup_rejects_open_inputs() {
    rejected(&[
        ("library.scholarly.lookup", json!({})),
        ("library.scholarly.lookup", json!({"resource":"x","$priority":"background"})),
    ]);
    assert!(key_actions::prepare("library.scholarly.lookup", json!({"workspaceId":"all"})).is_err());
}
