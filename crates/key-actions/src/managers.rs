//! Files added to the library. Each action names its workspace explicitly; the host keeps
//! attaching and indexing. Reference managers (Zotero, EndNote, linked .bib files) are plugin
//! packages now, whose actions live in their manifests (plugins/org.key.zotero,
//! plugins/org.key.endnote, plugins/org.key.bibtex).
use crate::desktop::{Definition, input};
use crate::files::def;
use serde_json::json;

input!(ImportFiles, import_files, "store_import_files", { paths: Vec<String>, collection_id: Option<String>, mirror_folders: Option<bool>, });
input!(AttachFile, attach_file, "store_attach_file", { id: String, path: String, keep_previous: Option<bool>, carry_from: Option<String>, });
input!(AddFullText, add_full_text, "store_full_text_add", { id: String, path: String, primary: Option<bool>, });

pub(crate) fn definitions() -> Vec<Definition> {
    let s = json!({"type":"string"});
    let opt_s = json!({"type":["string","null"]});
    let opt_b = json!({"type":["boolean","null"]});
    let object = json!({"type":"object"});
    vec![
        def("library.import.files", "Add files", "Add explicit files (PDFs, documents, media) to the library, into an optional collection, and index them. With mirrorFolders, a folder among the paths becomes nested collections, one per folder.", true, json!({"paths":{"type":"array","items":s},"collectionId":opt_s,"mirrorFolders":opt_b}), &["paths"], json!({"type":"array","items":object}), "store_import_files", import_files),
        def("library.source.attachFile", "Attach a file to a source", "Make an explicit file an explicit source's file, keeping the previous one as another full text when keepPrevious.", true, json!({"id":s,"path":s,"keepPrevious":opt_b,"carryFrom":opt_s}), &["id", "path"], object.clone(), "store_attach_file", attach_file),
        def("library.source.addFullText", "Add a full text to a source", "Keep an explicit file as another full text of an explicit source (its file when it has none, or when primary), and index it.", true, json!({"id":s,"path":s,"primary":opt_b}), &["id", "path"], object, "store_full_text_add", add_full_text),
    ]
}
