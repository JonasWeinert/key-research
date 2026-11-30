//! Linked folders and their files, documents, workspace entries and the source move. Each
//! action names its workspace and the folder, file, path or source explicitly; the existing
//! handlers keep syncing, indexing wakeups, journaling and the main watcher follow-up.
use crate::desktop::{Definition, input};
use crate::files::def;
use serde_json::{Value, json};

input!(FolderList, folder_list, "store_linked_folders", {});
input!(FolderLink, folder_link, "store_linked_link", { path: String, });
input!(FolderSet, folder_set, "store_linked_set", { id: String, tracked: Option<bool>, indexed: Option<bool>, });
input!(FolderUnlink, folder_unlink, "store_linked_unlink", { id: String, });
input!(FolderSync, folder_sync, "store_linked_sync", { id: String, paths: Option<Vec<String>>, });
input!(FolderEntries, folder_entries, "store_linked_entries", { folder_id: String, dir: Option<String>, });
input!(FileGet, file_get, "store_linked_file", { id: String, });
input!(FileAt, file_at, "store_linked_file_at", { folder_id: String, path: String, });
input!(FileRead, file_read, "store_linked_read", { id: String, });
input!(FileWrite, file_write, "store_linked_write", { id: String, text: String, expected_mtime: Option<i64>, });
input!(FilePriority, file_priority, "store_linked_priority", { id: String, });
input!(FileOpenPdf, file_open_pdf, "store_linked_open_pdf", { id: String, });
input!(DocumentFile, document_file, "store_document_file", { path: String, });
input!(DocumentMoved, document_moved, "store_document_moved", { from: String, to: String, });
input!(DocumentSource, document_source, "store_document_source", { path: String, });
input!(
    DocumentsFolder,
    documents_folder,
    "store_documents_folder",
    {}
);
input!(Ingest, ingest, "source_ingest", { candidate: Value, origin: Option<Value>, target: Option<Value>, r#match: Option<String>, inbox_work: Option<Value>, });
input!(Origins, origins, "source_origins", { id: String, });
input!(Conflicts, conflicts, "source_conflicts", { id: String, });
input!(ConflictCounts, conflict_counts, "source_conflict_counts", { ids: Vec<String>, });
input!(Resolve, resolve, "source_conflicts_resolve", { id: String, apply: Option<serde_json::Map<String, Value>>, dismiss: Option<Vec<String>>, });
input!(Entries, entries, "workspace_entries", { project_id: Option<String>, query: Option<String>, limit: Option<usize>, offset: Option<usize>, });
input!(Entry, entry, "workspace_entry", { id: String, });
input!(SaveEntry, save_entry, "workspace_save_entry", { id: Option<String>, source_type: String, title: String, url: Option<String>, content: Option<String>, properties: Option<Value>, expected_revision: Option<i64>, project_id: Option<String>, });
input!(ProjectLinkFolder, project_link_folder, "workspace_link_folder", { project_id: String, path: String, });
input!(
    ProjectFolders,
    project_folders,
    "workspace_linked_folders",
    {}
);
input!(ProjectScan, project_scan, "workspace_scan_linked_folder", { id: String, max_entries: Option<usize>, });
input!(RegisterFile, register_file, "workspace_register_file", { path: String, editor: String, title: String, });

pub(crate) fn definitions() -> Vec<Definition> {
    let s = json!({"type":"string"});
    let opt_s = json!({"type":["string","null"]});
    let opt_b = json!({"type":["boolean","null"]});
    let strings = json!({"type":"array","items":{"type":"string"}});
    let opt_int = json!({"type":["integer","null"],"minimum":0});
    let object = json!({"type":"object"});
    let opt_object = json!({"type":["object","null"]});
    let any = json!({});
    let id = json!({"id":s});
    let folder =
        json!({"type":"object","properties":{"id":s,"path":s,"tracked":{"type":"boolean"}}});
    vec![
        def(
            "library.folder.list",
            "List linked folders",
            "List the workspace's linked folders: path, name, whether they are tracked, indexed or missing, and their file counts.",
            false,
            json!({}),
            &[],
            json!({"type":"array","items":folder}),
            "store_linked_folders",
            folder_list,
        ),
        def(
            "library.folder.link",
            "Link a folder",
            "Link an explicit folder path outside the workspace and list its files. The window's watcher follows it.",
            true,
            json!({"path":s}),
            &["path"],
            folder.clone(),
            "store_linked_link",
            folder_link,
        ),
        def(
            "library.folder.set",
            "Track or index a folder",
            "Turn tracking or indexing of an explicit linked folder on or off (omitted: unchanged). Turning either on lists the folder again; indexing runs in the background.",
            true,
            json!({"id":s,"tracked":opt_b,"indexed":opt_b}),
            &["id"],
            folder.clone(),
            "store_linked_set",
            folder_set,
        ),
        def(
            "library.folder.unlink",
            "Unlink a folder",
            "Unlink an explicit linked folder. Its files stay on disk.",
            true,
            id.clone(),
            &["id"],
            any.clone(),
            "store_linked_unlink",
            folder_unlink,
        ),
        def(
            "library.folder.sync",
            "Sync a linked folder",
            "Read the changes in an explicit linked folder: the relative paths given, or the whole folder. Returns what was added, changed and removed.",
            true,
            json!({"id":s,"paths":{"type":["array","null"],"items":s}}),
            &["id"],
            object.clone(),
            "store_linked_sync",
            folder_sync,
        ),
        def(
            "library.folder.entries",
            "List a folder's files",
            "List the subfolders and files of a directory (dir, relative, default the root) of an explicit linked folder.",
            false,
            json!({"folderId":s,"dir":opt_s}),
            &["folderId"],
            object.clone(),
            "store_linked_entries",
            folder_entries,
        ),
        def(
            "library.file.get",
            "Read a linked file",
            "Read an explicit linked file's details, or null.",
            false,
            id.clone(),
            &["id"],
            opt_object.clone(),
            "store_linked_file",
            file_get,
        ),
        def(
            "library.file.at",
            "Find a linked file by path",
            "The linked file at an explicit relative path of a linked folder, giving it an id first when its folder is not tracked.",
            true,
            json!({"folderId":s,"path":s}),
            &["folderId", "path"],
            object.clone(),
            "store_linked_file_at",
            file_at,
        ),
        def(
            "library.file.read",
            "Read a linked file's text",
            "Read an explicit linked text or Markdown file whole: the file and its text.",
            false,
            id.clone(),
            &["id"],
            object.clone(),
            "store_linked_read",
            file_read,
        ),
        def(
            "library.file.write",
            "Write a linked file's text",
            "Replace an explicit linked file's text when its modification time is still expectedMtime (omitted: unchecked), then index it first.",
            true,
            json!({"id":s,"text":s,"expectedMtime":{"type":["integer","null"]}}),
            &["id", "text"],
            object.clone(),
            "store_linked_write",
            file_write,
        ),
        def(
            "library.file.prioritize",
            "Index a linked file first",
            "Index an explicit linked file before others (it was opened).",
            true,
            id.clone(),
            &["id"],
            json!({"type":"boolean"}),
            "store_linked_priority",
            file_priority,
        ),
        def(
            "library.file.openPdf",
            "Open a linked PDF as a source",
            "Make an explicit linked PDF a library source that points at the file in place, and return that source.",
            true,
            id.clone(),
            &["id"],
            object.clone(),
            "store_linked_open_pdf",
            file_open_pdf,
        ),
        def(
            "library.document.file",
            "Find a document's linked file",
            "The linked file at an explicit absolute document path, or null outside every linked folder.",
            false,
            json!({"path":s}),
            &["path"],
            opt_object.clone(),
            "store_document_file",
            document_file,
        ),
        def(
            "library.document.moved",
            "Follow a renamed document",
            "Keep a linked document's identity when Key renamed it from one explicit path to another.",
            true,
            json!({"from":s,"to":s}),
            &["from", "to"],
            any.clone(),
            "store_document_moved",
            document_moved,
        ),
        def(
            "library.document.source",
            "Find a document's source",
            "The library source whose file is at an explicit absolute path (id, title and whether it is the primary file), or null.",
            false,
            json!({"path":s}),
            &["path"],
            opt_object.clone(),
            "store_document_source",
            document_source,
        ),
        def(
            "library.documents.folder",
            "The Documents folder",
            "The workspace's Documents folder for documents made in Key: made, linked (tracked and indexed) and listed the first time.",
            true,
            json!({}),
            &[],
            folder,
            "store_documents_folder",
            documents_folder,
        ),
        def(
            "library.source.ingest",
            "Move a work into the library",
            "Move an explicit work (candidate) into the library, a collection or the Inbox (target), matching an existing source unless match says otherwise, and keep where it came from (origin). Returns where it is now.",
            true,
            json!({"candidate":object,"origin":opt_object,"target":opt_object,"match":opt_s,"inboxWork":opt_object}),
            &["candidate"],
            object.clone(),
            "source_ingest",
            ingest,
        ),
        def(
            "library.source.origins",
            "List a source's origins",
            "List where an explicit source's details came from.",
            false,
            id.clone(),
            &["id"],
            any.clone(),
            "source_origins",
            origins,
        ),
        def(
            "library.source.conflicts",
            "Read a source's conflicts",
            "Read the open field conflicts of an explicit source: the library's and the incoming values.",
            false,
            id.clone(),
            &["id"],
            object.clone(),
            "source_conflicts",
            conflicts,
        ),
        def(
            "library.source.conflictCounts",
            "Count sources' conflicts",
            "Count the open field conflicts of explicit sources.",
            false,
            json!({"ids":strings}),
            &["ids"],
            object.clone(),
            "source_conflict_counts",
            conflict_counts,
        ),
        def(
            "library.source.resolveConflicts",
            "Resolve a source's conflicts",
            "Take the given values for fields of an explicit source (apply) and set the other open conflicts aside (dismiss). Journaled.",
            true,
            json!({"id":s,"apply":opt_object,"dismiss":{"type":["array","null"],"items":s}}),
            &["id"],
            object.clone(),
            "source_conflicts_resolve",
            resolve,
        ),
        def(
            "library.entries.list",
            "List workspace entries",
            "List the workspace's source entries, optionally in a project or matching a query, limit (default 50) from offset.",
            false,
            json!({"projectId":opt_s,"query":opt_s,"limit":opt_int,"offset":opt_int}),
            &[],
            object.clone(),
            "workspace_entries",
            entries,
        ),
        def(
            "library.entries.get",
            "Read a workspace entry",
            "Read an explicit workspace source entry.",
            false,
            id.clone(),
            &["id"],
            object.clone(),
            "workspace_entry",
            entry,
        ),
        def(
            "library.entries.save",
            "Save a workspace entry",
            "Create (no id) or update an explicit workspace source entry when its revision is still expectedRevision, optionally in a project.",
            true,
            json!({"id":opt_s,"sourceType":s,"title":s,"url":opt_s,"content":opt_s,"properties":opt_object,"expectedRevision":{"type":["integer","null"]},"projectId":opt_s}),
            &["sourceType", "title"],
            object.clone(),
            "workspace_save_entry",
            save_entry,
        ),
        def(
            "library.projectFolders.link",
            "Link a folder to a project",
            "Link an explicit folder path to an explicit project.",
            true,
            json!({"projectId":s,"path":s}),
            &["projectId", "path"],
            object.clone(),
            "workspace_link_folder",
            project_link_folder,
        ),
        def(
            "library.projectFolders.list",
            "List project folders",
            "List the folders linked to the workspace's projects.",
            false,
            json!({}),
            &[],
            json!({"type":"array"}),
            "workspace_linked_folders",
            project_folders,
        ),
        def(
            "library.projectFolders.scan",
            "Scan a project folder",
            "Scan an explicit project folder (at most maxEntries, default 10000) and import its PDFs in the background.",
            true,
            json!({"id":s,"maxEntries":opt_int}),
            &["id"],
            object.clone(),
            "workspace_scan_linked_folder",
            project_scan,
        ),
        def(
            "library.workspace.registerFile",
            "Register a workspace file",
            "Register an explicit file the workspace's editor made, with its editor and title.",
            true,
            json!({"path":s,"editor":s,"title":s}),
            &["path", "editor", "title"],
            object,
            "workspace_register_file",
            register_file,
        ),
    ]
}
