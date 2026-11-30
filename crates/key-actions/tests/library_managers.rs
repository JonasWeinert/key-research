mod common;
use common::{exact, rejected};
use serde_json::json;

#[test]
fn reference_manager_and_import_actions_prepare_exact_existing_commands() {
    exact(&[
        (
            "library.zotero.preview",
            "store_zotero_preview",
            json!({"dataDir":"/z","collectionKeys":["A"],"attachments":false}),
        ),
        ("library.zotero.items", "store_zotero_items", json!({})),
        (
            "library.zotero.import",
            "store_import_zotero",
            json!({"itemKeys":["X"],"writeBack":true}),
        ),
        (
            "library.zotero.location",
            "store_zotero_location",
            json!({}),
        ),
        ("library.zotero.status", "store_zotero_status", json!({})),
        (
            "library.zotero.progress",
            "store_zotero_progress",
            json!({}),
        ),
        (
            "library.zotero.sync",
            "store_zotero_sync",
            json!({"force":true}),
        ),
        (
            "library.zotero.probe",
            "store_zotero_plugin_probe",
            json!({"token":"t","tokenFrom":["/w"]}),
        ),
        (
            "library.zotero.configure",
            "store_zotero_plugin_configure",
            json!({"paused":true}),
        ),
        (
            "library.zotero.configure",
            "store_zotero_plugin_configure",
            json!({"options":{"notes":false},"token":"t","libraryID":1,"remove":false}),
        ),
        (
            "library.zotero.pluginSync",
            "store_zotero_plugin_sync",
            json!({"force":true}),
        ),
        (
            "library.zotero.pluginStatus",
            "store_zotero_plugin_status",
            json!({}),
        ),
        (
            "library.endnote.libraries",
            "store_endnote_libraries",
            json!({}),
        ),
        (
            "library.endnote.preview",
            "store_endnote_preview",
            json!({"path":"/a.enl"}),
        ),
        (
            "library.endnote.import",
            "store_endnote_import",
            json!({"path":"/a.enl","options":{}}),
        ),
        (
            "library.endnote.configure",
            "store_endnote_configure",
            json!({"enabled":false}),
        ),
        ("library.endnote.status", "store_endnote_status", json!({})),
        (
            "library.endnote.progress",
            "store_endnote_progress",
            json!({}),
        ),
        (
            "library.endnote.sync",
            "store_endnote_sync",
            json!({"force":false}),
        ),
        ("library.bibFile.list", "store_bib_links", json!({})),
        (
            "library.bibFile.link",
            "store_bib_link",
            json!({"path":"/r.bib","collectionId":null,"options":{}}),
        ),
        (
            "library.bibFile.update",
            "store_bib_link_update",
            json!({"id":"l","collectionId":null,"paused":true}),
        ),
        (
            "library.bibFile.unlink",
            "store_bib_unlink",
            json!({"id":"l"}),
        ),
        (
            "library.bibFile.sync",
            "store_bib_sync",
            json!({"force":false}),
        ),
        (
            "library.import.files",
            "store_import_files",
            json!({"paths":["/a.pdf"],"collectionId":"c"}),
        ),
        (
            "library.source.attachFile",
            "store_attach_file",
            json!({"id":"s","path":"/a.pdf","keepPrevious":true}),
        ),
    ]);
}

#[test]
fn reference_manager_actions_reject_open_inputs() {
    rejected(&[
        ("library.zotero.preview", json!({"dir":"/z"})),
        ("library.zotero.configure", json!({"libraryId":1})),
        ("library.zotero.probe", json!({"port":70000})),
        ("library.endnote.preview", json!({})),
        ("library.bibFile.link", json!({"collectionId":"c"})),
        ("library.bibFile.update", json!({"paused":true})),
        ("library.import.files", json!({"paths":"/a.pdf"})),
        ("library.source.attachFile", json!({"id":"s"})),
    ]);
}
