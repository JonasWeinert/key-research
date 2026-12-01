mod common;
use common::{exact, rejected};
use serde_json::json;

#[test]
fn web_import_actions_prepare_exact_existing_commands() {
    exact(&[
        ("library.web.attachFullText", "store_full_text_capture", json!({"id":"s","kind":"page","url":"https://e.test/a","htmlPath":"/tmp/p.html","reason":"no-pdf"})),
        ("library.source.importUrl", "store_source_import_url", json!({"url":"https://example.test","collectionId":"c"})),
        ("library.web.clipImport", "store_web_clip_import", json!({"url":"https://e.test","html":"<p>"})),
        ("library.web.metadata", "store_web_meta_extract", json!({"url":"https://e.test","htmlPath":"/tmp/p.html"})),
        ("library.web.applyMetadata", "store_web_meta_apply", json!({"id":"s","url":"https://e.test","html":"<p>","fresh":true})),
    ]);
}

#[test]
fn web_import_actions_reject_binary_shaped_or_open_inputs() {
    rejected(&[
        ("library.source.importUrl", json!({})),
        ("library.web.applyMetadata", json!({"url":"https://e.test"})),
        ("library.web.clipImport", json!({"url":"u","body":"<p>"})),
        ("library.web.attachFullText", json!({"id":"s","kind":"pdf","url":"https://e.test","bytes":"%PDF"})),
    ]);
}
