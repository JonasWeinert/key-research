mod common;
use common::{exact, rejected};
use serde_json::json;

#[test]
fn media_and_web_import_actions_prepare_exact_existing_commands() {
    exact(&[
        ("library.media.get", "store_media_get", json!({"id":"v"})),
        ("library.media.save", "store_media_save", json!({"id":"v","media":{"captions":[]}})),
        ("library.media.annotations", "store_media_annotations", json!({"id":"v","upserts":[{"id":"a"}],"deleted":[]})),
        ("library.media.parseCaptions", "store_media_captions_parse", json!({"text":"WEBVTT"})),
        ("library.media.parseAnchor", "store_media_anchor_parse", json!({"fragment":"t=1,2"})),
        ("library.media.link", "store_media_link", json!({"id":"v","anchor":{"kind":"time","start":1}})),
        ("library.media.importFile", "store_media_import_file", json!({"path":"/a.png","collectionId":null})),
        ("library.source.importUrl", "store_source_import_url", json!({"url":"https://example.test","collectionId":"c"})),
        ("library.web.clipImport", "store_web_clip_import", json!({"url":"https://e.test","html":"<p>"})),
        ("library.web.metadata", "store_web_meta_extract", json!({"url":"https://e.test","htmlPath":"/tmp/p.html"})),
        ("library.web.applyMetadata", "store_web_meta_apply", json!({"id":"s","url":"https://e.test","html":"<p>","fresh":true})),
    ]);
}

#[test]
fn media_actions_reject_binary_shaped_or_open_inputs() {
    rejected(&[
        ("library.media.save", json!({"name":"a.png","mime":"image/png"})),
        ("library.media.save", json!({"id":"v"})),
        ("library.media.annotations", json!({"id":"v","upserts":[]})),
        ("library.media.link", json!({"id":"v"})),
        ("library.source.importUrl", json!({})),
        ("library.web.applyMetadata", json!({"url":"https://e.test"})),
        ("library.web.clipImport", json!({"url":"u","body":"<p>"})),
    ]);
}
