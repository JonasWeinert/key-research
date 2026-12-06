//! Documents in linked folders, project folders and the files the workspace's editors register:
//! the kernel's (Office and Files reach documents whatever is on). Each action names its
//! workspace and the path or source explicitly. Linked folders and their files
//! (`library.folder.*`, `library.file.*`) are org.key.files'; entries and the source move are
//! org.key.library's, in their manifests.
use crate::desktop::{Definition, input};
use crate::files::def;
use serde_json::json;

input!(DocumentGet, document_get, "store_document_get", { id: String, });
input!(DocumentFile, document_file, "store_document_file", { path: String, });
input!(DocumentMoved, document_moved, "store_document_moved", { from: String, to: String, });
input!(DocumentSource, document_source, "store_document_source", { path: String, });
input!(DocumentsFolder, documents_folder, "store_documents_folder", {});
input!(ProjectLinkFolder, project_link_folder, "workspace_link_folder", { project_id: String, path: String, });
input!(ProjectFolders, project_folders, "workspace_linked_folders", {});
input!(ProjectScan, project_scan, "workspace_scan_linked_folder", { id: String, max_entries: Option<usize>, mirror_folders: Option<bool>, });
input!(RegisterFile, register_file, "workspace_register_file", { path: String, editor: String, title: String, });

pub(crate) fn definitions() -> Vec<Definition> {
    let s = json!({"type":"string"});
    let opt_int = json!({"type":["integer","null"],"minimum":0});
    let object = json!({"type":"object"});
    let opt_object = json!({"type":["object","null"]});
    let any = json!({});
    let id = json!({"id":s});
    let folder = json!({"type":"object","properties":{"id":s,"path":s,"tracked":{"type":"boolean"}}});
    vec![
        def("library.document.get", "Read a filed document", "Read an explicit document's linked file (a Word or presentation file filed in the workspace's folders, its Documents folder among them) by its id, or null. Works while linked folders are turned off.", false, id.clone(), &["id"], opt_object.clone(), "store_document_get", document_get),
        def("library.document.file", "Find a document's linked file", "The linked file at an explicit absolute document path, or null outside every linked folder.", false, json!({"path":s}), &["path"], opt_object.clone(), "store_document_file", document_file),
        def("library.document.moved", "Follow a renamed document", "Keep a linked document's identity when Key renamed it from one explicit path to another.", true, json!({"from":s,"to":s}), &["from", "to"], any.clone(), "store_document_moved", document_moved),
        def("library.document.source", "Find a document's source", "The library source whose file is at an explicit absolute path (id, title and whether it is the primary file), or null.", false, json!({"path":s}), &["path"], opt_object.clone(), "store_document_source", document_source),
        def("library.documents.folder", "The Documents folder", "The workspace's Documents folder for documents made in Key: made, linked (tracked and indexed) and listed the first time.", true, json!({}), &[], folder, "store_documents_folder", documents_folder),
        def("library.projectFolders.link", "Link a folder to a project", "Link an explicit folder path to an explicit project.", true, json!({"projectId":s,"path":s}), &["projectId", "path"], object.clone(), "workspace_link_folder", project_link_folder),
        def("library.projectFolders.list", "List project folders", "List the folders linked to the workspace's projects.", false, json!({}), &[], json!({"type":"array"}), "workspace_linked_folders", project_folders),
        def("library.projectFolders.scan", "Scan a project folder", "Scan an explicit project folder (at most maxEntries, default 10000) and import its PDFs in the background. With mirrorFolders, its folders become nested collections holding their PDFs.", true, json!({"id":s,"maxEntries":opt_int,"mirrorFolders":{"type":["boolean","null"]}}), &["id"], object.clone(), "workspace_scan_linked_folder", project_scan),
        def("library.workspace.registerFile", "Register a workspace file", "Register an explicit file the workspace's editor made, with its editor and title.", true, json!({"path":s,"editor":s,"title":s}), &["path", "editor", "title"], object, "workspace_register_file", register_file),
    ]
}
