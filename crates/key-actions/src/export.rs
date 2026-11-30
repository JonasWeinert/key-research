//! File naming, the readable file mirror and Markdown export. Reads and saves of the same
//! settings are separate actions over the one existing command; each names its workspace and
//! sources explicitly, and key-biblio/key-store keep templates, journaling and file writes.
use crate::desktop::{Definition, input};
use crate::files::def;
use serde_json::{Value, json};

input!(Rules, rules, "store_file_naming", {});
input!(SaveRules, save_rules, "store_file_naming", { rules: Value, });
input!(NamingPreview, naming_preview, "store_file_naming_preview", { rules: Option<Value>, ids: Option<Vec<String>>, });
input!(RenamePlan, rename_plan, "store_file_rename_plan", { ids: Option<Vec<String>>, rules: Option<Value>, folders: Option<Vec<String>>, });
input!(RenameApply, rename_apply, "store_file_rename_apply", { renames: Vec<Value>, });
input!(ReadablePaths, readable_paths, "store_file_readable_paths", { ids: Vec<String>, });
input!(ReadableNames, readable_names, "store_file_readable_names", { ids: Vec<String>, });
input!(MirrorGet, mirror_get, "store_file_mirror_config", {});
input!(MirrorSet, mirror_set, "store_file_mirror", { config: Value, });
input!(MirrorRun, mirror_run, "store_file_mirror_run", {});
input!(MdConfig, md_config, "store_md_export_config", {});
input!(MdConfigure, md_configure, "store_md_export_config", { config: Value, });
input!(MdPreview, md_preview, "store_md_export_preview", { config: Option<Value>, source_id: Option<String>, });
input!(MdRun, md_run, "store_md_export_run", { ids: Option<Vec<String>>, collection_id: Option<String>, changed_only: Option<bool>, force: Option<bool>, notes: Option<bool>, });
input!(MdRender, md_render, "store_md_export_render", { ids: Option<Vec<String>>, collection_id: Option<String>, path: Option<String>, });
input!(MdStatus, md_status, "store_md_export_status", {});
input!(MdRestore, md_restore, "store_md_export_restore", { ids: Option<Vec<String>>, });

pub(crate) fn definitions() -> Vec<Definition> {
    let s = json!({"type":"string"});
    let opt_s = json!({"type":["string","null"]});
    let opt_b = json!({"type":["boolean","null"]});
    let ids = json!({"type":"array","items":s});
    let opt_ids = json!({"type":["array","null"],"items":s});
    let object = json!({"type":"object"});
    let opt_object = json!({"type":["object","null"]});
    let array = json!({"type":"array"});
    vec![
        def(
            "library.fileNames.rules",
            "Read file naming rules",
            "Read the workspace's rules for naming managed files, and the default rules.",
            false,
            json!({}),
            &[],
            object.clone(),
            "store_file_naming",
            rules,
        ),
        def(
            "library.fileNames.saveRules",
            "Save file naming rules",
            "Save the workspace's rules for naming managed files (template and options), and return them with the default rules.",
            true,
            json!({"rules":object}),
            &["rules"],
            object.clone(),
            "store_file_naming",
            save_rules,
        ),
        def(
            "library.fileNames.preview",
            "Preview file names",
            "Show up to six example names the given (or saved) rules make for explicit sources with files, or for recent ones.",
            false,
            json!({"rules":opt_object,"ids":opt_ids}),
            &[],
            array.clone(),
            "store_file_naming_preview",
            naming_preview,
        ),
        def(
            "library.fileNames.renamePlan",
            "Plan file renames",
            "Plan renaming the files of explicit sources (or all) by the given (or saved) rules, including linked folders opted in by id.",
            false,
            json!({"ids":opt_ids,"rules":opt_object,"folders":opt_ids}),
            &[],
            object.clone(),
            "store_file_rename_plan",
            rename_plan,
        ),
        def(
            "library.fileNames.renameApply",
            "Rename files",
            "Rename files as planned. Journaled, so it can be undone.",
            true,
            json!({"renames":{"type":"array","items":object}}),
            &["renames"],
            object.clone(),
            "store_file_rename_apply",
            rename_apply,
        ),
        def(
            "library.fileNames.readablePaths",
            "Readable file paths",
            "Paths with readable names for explicit sources' managed files, for dragging them out.",
            true,
            json!({"ids":ids}),
            &["ids"],
            array.clone(),
            "store_file_readable_paths",
            readable_paths,
        ),
        def(
            "library.fileNames.readableNames",
            "Readable file names",
            "The readable names explicit sources' files would have, by source id.",
            false,
            json!({"ids":ids}),
            &["ids"],
            object.clone(),
            "store_file_readable_names",
            readable_names,
        ),
        def(
            "library.fileMirror.get",
            "Read the file mirror",
            "Read the readable file mirror's settings and its last run.",
            false,
            json!({}),
            &[],
            object.clone(),
            "store_file_mirror_config",
            mirror_get,
        ),
        def(
            "library.fileMirror.configure",
            "Set up the file mirror",
            "Save the readable file mirror's settings and, when it is on, mirror now. Returns the settings and the last run.",
            true,
            json!({"config":object}),
            &["config"],
            object.clone(),
            "store_file_mirror",
            mirror_set,
        ),
        def(
            "library.fileMirror.run",
            "Run the file mirror",
            "Mirror the library's files under readable names now, and return what changed.",
            true,
            json!({}),
            &[],
            object.clone(),
            "store_file_mirror_run",
            mirror_run,
        ),
        def(
            "library.export.markdown.config",
            "Read Markdown export settings",
            "Read the workspace's Markdown export settings and their defaults (template, file pattern and front matter fields).",
            false,
            json!({}),
            &[],
            object.clone(),
            "store_md_export_config",
            md_config,
        ),
        def(
            "library.export.markdown.configure",
            "Save Markdown export settings",
            "Save the workspace's Markdown export settings, then return them with their defaults.",
            true,
            json!({"config":object}),
            &["config"],
            object.clone(),
            "store_md_export_config",
            md_configure,
        ),
        def(
            "library.export.markdown.preview",
            "Preview a Markdown export",
            "The file the given (or saved) settings write for an explicit source, or a recent one.",
            false,
            json!({"config":opt_object,"sourceId":opt_s}),
            &[],
            object.clone(),
            "store_md_export_preview",
            md_preview,
        ),
        def(
            "library.export.markdown.run",
            "Export to Markdown",
            "Write explicit sources (or a collection, or all) to the export folder: only what changed when changedOnly, replacing edited sections when force, notes too when notes. Returns a summary.",
            true,
            json!({"ids":opt_ids,"collectionId":opt_s,"changedOnly":opt_b,"force":opt_b,"notes":opt_b}),
            &[],
            object.clone(),
            "store_md_export_run",
            md_run,
        ),
        def(
            "library.export.markdown.render",
            "Export highlights as Markdown",
            "The highlights of explicit sources or a collection as Markdown text, or written to an explicit path. Fails when there are none.",
            true,
            json!({"ids":opt_ids,"collectionId":opt_s,"path":opt_s}),
            &[],
            object.clone(),
            "store_md_export_render",
            md_render,
        ),
        def(
            "library.export.markdown.status",
            "Markdown export status",
            "What the Markdown export folder holds: counts, edited files, conflicts, removed files and the mirror.",
            false,
            json!({}),
            &[],
            object.clone(),
            "store_md_export_status",
            md_status,
        ),
        def(
            "library.export.markdown.restore",
            "Restore removed exports",
            "Export again the explicit sources (or all) whose files the user deleted from the folder.",
            true,
            json!({"ids":opt_ids}),
            &[],
            json!({}),
            "store_md_export_restore",
            md_restore,
        ),
    ]
}
