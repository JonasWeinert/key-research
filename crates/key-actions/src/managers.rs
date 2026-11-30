//! Reference managers and file imports: Zotero (its database and the Key Sync plugin),
//! EndNote libraries, linked .bib files, and files added to the library. Each action names its
//! workspace explicitly; key-zotero, key-endnote and the host keep reading, matching, syncing
//! and attaching. Choosing files and the plugin's install stay main's (dialogs, other apps).
use crate::desktop::{Definition, input};
use crate::files::def;
use serde_json::{Value, json};

input!(ZoteroPreview, zotero_preview, "store_zotero_preview", { data_dir: Option<String>, collections: Option<Vec<String>>, collection_keys: Option<Vec<String>>, item_keys: Option<Vec<String>>, unlink_outside_scope: Option<bool>, attachments: Option<bool>, notes: Option<bool>, annotations: Option<bool>, mirror_collections: Option<bool>, write_back: Option<bool>, write_back_all: Option<bool>, });
input!(ZoteroItems, zotero_items, "store_zotero_items", { data_dir: Option<String>, collections: Option<Vec<String>>, collection_keys: Option<Vec<String>>, item_keys: Option<Vec<String>>, unlink_outside_scope: Option<bool>, attachments: Option<bool>, notes: Option<bool>, annotations: Option<bool>, mirror_collections: Option<bool>, write_back: Option<bool>, write_back_all: Option<bool>, });
input!(ZoteroImport, zotero_import, "store_import_zotero", { data_dir: Option<String>, collections: Option<Vec<String>>, collection_keys: Option<Vec<String>>, item_keys: Option<Vec<String>>, unlink_outside_scope: Option<bool>, attachments: Option<bool>, notes: Option<bool>, annotations: Option<bool>, mirror_collections: Option<bool>, write_back: Option<bool>, write_back_all: Option<bool>, });
input!(ZoteroLocation, zotero_location, "store_zotero_location", {});
input!(ZoteroStatus, zotero_status, "store_zotero_status", {});
input!(ZoteroProgress, zotero_progress, "store_zotero_progress", {});
input!(ZoteroSync, zotero_sync, "store_zotero_sync", { force: Option<bool>, });
input!(PluginProbe, plugin_probe, "store_zotero_plugin_probe", { port: Option<u16>, token: Option<String>, token_from: Option<Vec<String>>, });
input!(PluginConfigure, plugin_configure, "store_zotero_plugin_configure", { options: Option<Value>, token: Option<String>, port: Option<u16>, #[serde(rename = "libraryID")] library_id: Option<i64>, paused: Option<bool>, write_back: Option<bool>, write_back_all: Option<bool>, remove: Option<bool>, token_from: Option<Vec<String>>, });
input!(PluginSync, plugin_sync, "store_zotero_plugin_sync", { force: Option<bool>, schedule: Option<bool>, });
input!(PluginStatus, plugin_status, "store_zotero_plugin_status", {
});
input!(
    EndnoteLibraries,
    endnote_libraries,
    "store_endnote_libraries",
    {}
);
input!(EndnotePreview, endnote_preview, "store_endnote_preview", { path: String, });
input!(EndnoteImport, endnote_import, "store_endnote_import", { path: String, options: Option<Value>, });
input!(EndnoteConfigure, endnote_configure, "store_endnote_configure", { path: Option<String>, options: Option<Value>, enabled: Option<bool>, remove: Option<bool>, });
input!(EndnoteStatus, endnote_status, "store_endnote_status", {});
input!(
    EndnoteProgress,
    endnote_progress,
    "store_endnote_progress",
    {}
);
input!(EndnoteSync, endnote_sync, "store_endnote_sync", { force: Option<bool>, });
input!(BibLinks, bib_links, "store_bib_links", {});
input!(BibLink, bib_link, "store_bib_link", { path: String, collection_id: Option<String>, options: Option<Value>, });
input!(BibUpdate, bib_update, "store_bib_link_update", { id: String, collection_id: Option<Option<String>>, options: Option<Value>, paused: Option<bool>, });
input!(BibUnlink, bib_unlink, "store_bib_unlink", { id: String, });
input!(BibSync, bib_sync, "store_bib_sync", { id: Option<String>, force: Option<bool>, });
input!(ImportFiles, import_files, "store_import_files", { paths: Vec<String>, collection_id: Option<String>, });
input!(AttachFile, attach_file, "store_attach_file", { id: String, path: String, keep_previous: Option<bool>, carry_from: Option<String>, });
input!(AddFullText, add_full_text, "store_full_text_add", { id: String, path: String, primary: Option<bool>, });

pub(crate) fn definitions() -> Vec<Definition> {
    let s = json!({"type":"string"});
    let opt_s = json!({"type":["string","null"]});
    let opt_b = json!({"type":["boolean","null"]});
    let opt_ids = json!({"type":["array","null"],"items":s});
    let object = json!({"type":"object"});
    let opt_object = json!({"type":["object","null"]});
    let any = json!({});
    let port = json!({"type":["integer","null"],"minimum":0,"maximum":65535});
    let zotero = json!({"dataDir":opt_s,"collections":opt_ids,"collectionKeys":opt_ids,"itemKeys":opt_ids,"unlinkOutsideScope":opt_b,"attachments":opt_b,"notes":opt_b,"annotations":opt_b,"mirrorCollections":opt_b,"writeBack":opt_b,"writeBackAll":opt_b});
    vec![
        def(
            "library.zotero.preview",
            "Preview a Zotero import",
            "Read the Zotero database (its default place, or dataDir): collections with counts and what the chosen options (collections, items, attachments, notes, annotations) cover. Nothing is stored.",
            false,
            zotero.clone(),
            &[],
            object.clone(),
            "store_zotero_preview",
            zotero_preview,
        ),
        def(
            "library.zotero.items",
            "List Zotero items",
            "Every top-level item in the Zotero database, for choosing papers one by one.",
            false,
            zotero.clone(),
            &[],
            json!({"type":"array"}),
            "store_zotero_items",
            zotero_items,
        ),
        def(
            "library.zotero.import",
            "Import from Zotero",
            "Import from the Zotero database with the chosen options; its progress is readable while it runs.",
            true,
            zotero,
            &[],
            object.clone(),
            "store_import_zotero",
            zotero_import,
        ),
        def(
            "library.zotero.location",
            "Find Zotero's data",
            "Zotero's default data folder on this computer, or null.",
            false,
            json!({}),
            &[],
            json!({"type":["string","null"]}),
            "store_zotero_location",
            zotero_location,
        ),
        def(
            "library.zotero.status",
            "Zotero import status",
            "The workspace's last Zotero import or sync, with its options and report.",
            false,
            json!({}),
            &[],
            any.clone(),
            "store_zotero_status",
            zotero_status,
        ),
        def(
            "library.zotero.progress",
            "Zotero import progress",
            "The running Zotero import's stage and counts, or null.",
            false,
            json!({}),
            &[],
            opt_object.clone(),
            "store_zotero_progress",
            zotero_progress,
        ),
        def(
            "library.zotero.sync",
            "Sync from Zotero's database",
            "Import what changed in the Zotero database since the last run (cheap when nothing changed; force reads it all). Skipped while the Key Sync plugin keeps the library.",
            true,
            json!({"force":opt_b}),
            &[],
            object.clone(),
            "store_zotero_sync",
            zotero_sync,
        ),
        def(
            "library.zotero.probe",
            "Check the Zotero plugin",
            "Whether Zotero and its Key Sync plugin answer, on port, with a pairing code (token, or one saved by other workspaces in tokenFrom).",
            false,
            json!({"port":port,"token":opt_s,"tokenFrom":opt_ids}),
            &[],
            object.clone(),
            "store_zotero_plugin_probe",
            plugin_probe,
        ),
        def(
            "library.zotero.configure",
            "Set up Zotero sync",
            "Change the Key Sync plugin's sync: options, pairing code, port, library, paused, sending changes back (writeBack, writeBackAll) or remove. What is left out stays as it is.",
            true,
            json!({"options":opt_object,"token":opt_s,"port":port,"libraryID":{"type":["integer","null"]},"paused":opt_b,"writeBack":opt_b,"writeBackAll":opt_b,"remove":opt_b,"tokenFrom":opt_ids}),
            &[],
            any.clone(),
            "store_zotero_plugin_configure",
            plugin_configure,
        ),
        def(
            "library.zotero.pluginSync",
            "Sync with the Zotero plugin",
            "One sync through the Key Sync plugin (force: now, whatever the pace). schedule turns a failure into an outcome with the next time to ask.",
            true,
            json!({"force":opt_b,"schedule":opt_b}),
            &[],
            object.clone(),
            "store_zotero_plugin_sync",
            plugin_sync,
        ),
        def(
            "library.zotero.pluginStatus",
            "Zotero sync status",
            "The Key Sync plugin's sync: whether it is set up or paused, and its last outcome.",
            false,
            json!({}),
            &[],
            any.clone(),
            "store_zotero_plugin_status",
            plugin_status,
        ),
        def(
            "library.endnote.libraries",
            "Find EndNote libraries",
            "The EndNote libraries found on this computer.",
            false,
            json!({}),
            &[],
            object.clone(),
            "store_endnote_libraries",
            endnote_libraries,
        ),
        def(
            "library.endnote.preview",
            "Preview an EndNote library",
            "What an explicit EndNote library holds. Nothing is stored; the library is only read.",
            false,
            json!({"path":s}),
            &["path"],
            object.clone(),
            "store_endnote_preview",
            endnote_preview,
        ),
        def(
            "library.endnote.import",
            "Import an EndNote library",
            "Import an explicit EndNote library with options.",
            true,
            json!({"path":s,"options":opt_object}),
            &["path"],
            object.clone(),
            "store_endnote_import",
            endnote_import,
        ),
        def(
            "library.endnote.configure",
            "Follow an EndNote library",
            "Change which EndNote library Key follows and how (path, options, enabled) or stop (remove). What is left out stays as it is.",
            true,
            json!({"path":opt_s,"options":opt_object,"enabled":opt_b,"remove":opt_b}),
            &[],
            object.clone(),
            "store_endnote_configure",
            endnote_configure,
        ),
        def(
            "library.endnote.status",
            "EndNote status",
            "The followed EndNote library, its options and last report.",
            false,
            json!({}),
            &[],
            object.clone(),
            "store_endnote_status",
            endnote_status,
        ),
        def(
            "library.endnote.progress",
            "EndNote progress",
            "The running EndNote import or sync's stage and counts, or null.",
            false,
            json!({}),
            &[],
            opt_object.clone(),
            "store_endnote_progress",
            endnote_progress,
        ),
        def(
            "library.endnote.sync",
            "Sync from EndNote",
            "Read what changed in the followed EndNote library (force: even when it seems unchanged). Skipped while an import runs.",
            true,
            json!({"force":opt_b}),
            &[],
            object.clone(),
            "store_endnote_sync",
            endnote_sync,
        ),
        def(
            "library.bibFile.list",
            "List linked .bib files",
            "The .bib files kept in sync with the library, with their state.",
            false,
            json!({}),
            &[],
            object.clone(),
            "store_bib_links",
            bib_links,
        ),
        def(
            "library.bibFile.link",
            "Link a .bib file",
            "Keep an explicit .bib file in sync with the library, into an optional collection, with options; imports it now.",
            true,
            json!({"path":s,"collectionId":opt_s,"options":opt_object}),
            &["path"],
            object.clone(),
            "store_bib_link",
            bib_link,
        ),
        def(
            "library.bibFile.update",
            "Change a linked .bib file",
            "Change an explicit linked .bib file's collection (null: none; omitted: unchanged), options or pause.",
            true,
            json!({"id":s,"collectionId":opt_s,"options":opt_object,"paused":opt_b}),
            &["id"],
            object.clone(),
            "store_bib_link_update",
            bib_update,
        ),
        def(
            "library.bibFile.unlink",
            "Unlink a .bib file",
            "Stop keeping an explicit .bib file in sync. The file and what it brought stay.",
            true,
            json!({"id":s}),
            &["id"],
            any.clone(),
            "store_bib_unlink",
            bib_unlink,
        ),
        def(
            "library.bibFile.sync",
            "Sync linked .bib files",
            "Read the changes of an explicit linked .bib file (or all; force: even when they seem unchanged).",
            true,
            json!({"id":opt_s,"force":opt_b}),
            &[],
            object.clone(),
            "store_bib_sync",
            bib_sync,
        ),
        def(
            "library.import.files",
            "Add files",
            "Add explicit files (PDFs, documents, media) to the library, into an optional collection, and index them.",
            true,
            json!({"paths":{"type":"array","items":s},"collectionId":opt_s}),
            &["paths"],
            json!({"type":"array","items":object}),
            "store_import_files",
            import_files,
        ),
        def(
            "library.source.attachFile",
            "Attach a file to a source",
            "Make an explicit file an explicit source's file, keeping the previous one as another full text when keepPrevious.",
            true,
            json!({"id":s,"path":s,"keepPrevious":opt_b,"carryFrom":opt_s}),
            &["id", "path"],
            object.clone(),
            "store_attach_file",
            attach_file,
        ),
        def(
            "library.source.addFullText",
            "Add a full text to a source",
            "Keep an explicit file as another full text of an explicit source (its file when it has none, or when primary), and index it.",
            true,
            json!({"id":s,"path":s,"primary":opt_b}),
            &["id", "path"],
            object,
            "store_full_text_add",
            add_full_text,
        ),
    ]
}
