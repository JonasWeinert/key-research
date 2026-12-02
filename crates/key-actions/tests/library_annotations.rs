// A reader's highlights (the kernel's; the library's entity pages are org.key.library's, tested in
// plugins/org.key.library/crates/key-library-app/tests/library_entities.rs).
mod common;
use common::{exact, rejected};
use serde_json::json;

#[test]
fn the_highlight_list_prepares_its_exact_command() {
    exact(&[("annotation.highlight.list", "library_annotations", json!({"hash":"source-or-file-hash"}))]);
}

#[test]
fn the_highlight_list_rejects_open_inputs() {
    rejected(&[("annotation.highlight.list", json!({"id":"s"}))]);
}
