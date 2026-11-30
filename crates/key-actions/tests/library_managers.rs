mod common;
use common::{exact, rejected};
use serde_json::json;

#[test]
fn import_actions_prepare_exact_existing_commands() {
    exact(&[
        ("library.import.files", "store_import_files", json!({"paths":["/a.pdf"],"collectionId":"c"})),
        ("library.source.attachFile", "store_attach_file", json!({"id":"s","path":"/a.pdf","keepPrevious":true})),
    ]);
}

#[test]
fn import_actions_reject_open_inputs() {
    rejected(&[
        ("library.import.files", json!({"paths":"/a.pdf"})),
        ("library.source.attachFile", json!({"id":"s"})),
    ]);
}
