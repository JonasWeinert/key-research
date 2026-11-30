//! Bibliography files: import (with preview, progress and undo), export, quick copy, citation
//! keys and automatic exports. Each action names its workspace, sources and files explicitly;
//! key-biblio and key-store keep parsing, matching, journaling, key patterns and writes.
use crate::desktop::{Definition, input};
use crate::files::def;
use serde_json::{Value, json};

input!(Preview, preview, "store_biblio_preview", { path: Option<String>, text: Option<String>, file_name: Option<String>, format: Option<String>, });
input!(Import, import, "store_biblio_import", { path: Option<String>, text: Option<String>, file_name: Option<String>, format: Option<String>, options: Option<Value>, });
input!(Progress, progress, "store_biblio_progress", {});
input!(History, history, "store_biblio_history", {});
input!(Undo, undo, "store_biblio_undo", { id: String, });
input!(Export, export, "store_biblio_export", { format: String, scope: Option<Value>, options: Option<Value>, path: Option<String>, });
input!(Copy, copy, "store_biblio_copy", { format: String, ids: Option<Vec<String>>, sources: Option<Vec<Value>>, });
input!(Upsert, upsert, "store_biblio_upsert", { existing_path: String, incoming_path: String, });
input!(KeyGet, key_get, "store_citation_key", { id: String, });
input!(KeySources, key_sources, "store_citation_key_sources", { keys: Vec<String>, });
input!(KeySet, key_set, "store_citation_key_set", { id: String, key: String, pinned: Option<bool>, });
input!(KeyPin, key_pin, "store_citation_key_pin", { id: String, pinned: bool, });
input!(KeyRegenerate, key_regenerate, "store_citation_key_regenerate", { ids: Vec<String>, });
input!(PatternGet, pattern_get, "store_citation_key_pattern", {});
input!(PatternSet, pattern_set, "store_citation_key_pattern", { pattern: String, regenerate: Option<bool>, });
input!(PatternPreview, pattern_preview, "store_citation_key_preview", { pattern: String, });
input!(Targets, targets, "store_autoexport_targets", {});
input!(TargetSave, target_save, "store_autoexport_save", { target: Value, });
input!(TargetRemove, target_remove, "store_autoexport_remove", { id: String, });
input!(TargetRun, target_run, "store_autoexport_run", { id: Option<String>, });

pub(crate) fn definitions() -> Vec<Definition> {
    let s = json!({"type":"string"});
    let opt_s = json!({"type":["string","null"]});
    let opt_b = json!({"type":["boolean","null"]});
    let ids = json!({"type":"array","items":s});
    let object = json!({"type":"object"});
    let opt_object = json!({"type":["object","null"]});
    let input = json!({"path":opt_s,"text":opt_s,"fileName":opt_s,"format":opt_s});
    let mut import_params = input.clone();
    import_params["options"] = opt_object.clone();
    let targets_result = json!({"type":"array","items":object});
    vec![
        def(
            "library.bibliography.preview",
            "Preview a bibliography import",
            "Read a bibliography file (path) or pasted text (with an optional file name hinting its format, or an explicit format) and show what importing it would add, update or skip. Nothing is stored.",
            false,
            input,
            &[],
            object.clone(),
            "store_biblio_preview",
            preview,
        ),
        def(
            "library.bibliography.import",
            "Import a bibliography",
            "Import a bibliography file (path) or pasted text with options (duplicates, collection, attachments). Journaled as one import that can be undone; progress is readable while it runs.",
            true,
            import_params,
            &[],
            object.clone(),
            "store_biblio_import",
            import,
        ),
        def(
            "library.bibliography.progress",
            "Read import progress",
            "The running bibliography import's stage and counts, or null.",
            false,
            json!({}),
            &[],
            opt_object.clone(),
            "store_biblio_progress",
            progress,
        ),
        def(
            "library.bibliography.history",
            "List bibliography imports",
            "List the workspace's earlier bibliography imports.",
            false,
            json!({}),
            &[],
            json!({"type":"array"}),
            "store_biblio_history",
            history,
        ),
        def(
            "library.bibliography.undo",
            "Undo a bibliography import",
            "Take back an explicit earlier bibliography import.",
            true,
            json!({"id":s}),
            &["id"],
            object.clone(),
            "store_biblio_undo",
            undo,
        ),
        def(
            "library.bibliography.export",
            "Export a bibliography",
            "Export a selection, a collection or the library (scope) in a format (bibtex, biblatex, ris, csl-json …) with options, as text or written to an explicit path.",
            true,
            json!({"format":s,"scope":opt_object,"options":opt_object,"path":opt_s}),
            &["format"],
            object.clone(),
            "store_biblio_export",
            export,
        ),
        def(
            "library.bibliography.copy",
            "Copy references",
            "Explicit library sources (ids), or works outside the library in a source's shape (sources), as text in a quick-copy format (sources wins when both are given): bibtex, biblatex, ris, csl-json, pandoc, latex or keys.",
            false,
            json!({"format":s,"ids":{"type":["array","null"],"items":s},"sources":{"type":["array","null"],"items":object}}),
            &["format"],
            s.clone(),
            "store_biblio_copy",
            copy,
        ),
        def(
            "library.bibliography.upsert",
            "Update a .bib file's entries",
            "The text of an explicit existing .bib file with the entries of another explicit .bib file added or replaced, everything else kept. Nothing is written.",
            false,
            json!({"existingPath":s,"incomingPath":s}),
            &["existingPath", "incomingPath"],
            object.clone(),
            "store_biblio_upsert",
            upsert,
        ),
        def(
            "library.citationKey.get",
            "Read a citation key",
            "An explicit source's citation key and whether it is pinned.",
            false,
            json!({"id":s}),
            &["id"],
            json!({}),
            "store_citation_key",
            key_get,
        ),
        def(
            "library.citationKey.sources",
            "Find sources by citation key",
            "The library source holding each explicit citation key (case-insensitive), in the order asked, or null for a key no live source holds; at most 5000 keys.",
            false,
            json!({"keys":{"type":"array","items":s,"maxItems":5000}}),
            &["keys"],
            json!({"type":"array","items":{"type":["string","null"]}}),
            "store_citation_key_sources",
            key_sources,
        ),
        def(
            "library.citationKey.set",
            "Set a citation key",
            "Give an explicit source a citation key, pinned (default) so the pattern no longer changes it.",
            true,
            json!({"id":s,"key":s,"pinned":opt_b}),
            &["id", "key"],
            json!({}),
            "store_citation_key_set",
            key_set,
        ),
        def(
            "library.citationKey.pin",
            "Pin a citation key",
            "Pin or unpin an explicit source's citation key.",
            true,
            json!({"id":s,"pinned":{"type":"boolean"}}),
            &["id", "pinned"],
            json!({}),
            "store_citation_key_pin",
            key_pin,
        ),
        def(
            "library.citationKey.regenerate",
            "Regenerate citation keys",
            "Make explicit sources' citation keys again from the pattern.",
            true,
            json!({"ids":ids}),
            &["ids"],
            json!({}),
            "store_citation_key_regenerate",
            key_regenerate,
        ),
        def(
            "library.citationKey.pattern",
            "Read the citation key pattern",
            "The workspace's citation key pattern and the default one.",
            false,
            json!({}),
            &[],
            object.clone(),
            "store_citation_key_pattern",
            pattern_get,
        ),
        def(
            "library.citationKey.setPattern",
            "Set the citation key pattern",
            "Save the workspace's citation key pattern and, with regenerate, make unpinned keys again. Returns the pattern, how many keys changed and the default.",
            true,
            json!({"pattern":s,"regenerate":opt_b}),
            &["pattern"],
            object.clone(),
            "store_citation_key_pattern",
            pattern_set,
        ),
        def(
            "library.citationKey.preview",
            "Preview a key pattern",
            "Example keys an explicit pattern makes for the library's sources.",
            false,
            json!({"pattern":s}),
            &["pattern"],
            json!({}),
            "store_citation_key_preview",
            pattern_preview,
        ),
        def(
            "library.autoExport.targets",
            "List automatic exports",
            "List the files kept exported automatically, with their state.",
            false,
            json!({}),
            &[],
            targets_result.clone(),
            "store_autoexport_targets",
            targets,
        ),
        def(
            "library.autoExport.save",
            "Keep a file exported",
            "Add or change a file kept exported automatically (its path, format, scope and options).",
            true,
            json!({"target":object}),
            &["target"],
            json!({}),
            "store_autoexport_save",
            target_save,
        ),
        def(
            "library.autoExport.remove",
            "Stop exporting a file",
            "Stop keeping an explicit file exported. The file stays.",
            true,
            json!({"id":s}),
            &["id"],
            json!({"type":"boolean"}),
            "store_autoexport_remove",
            target_remove,
        ),
        def(
            "library.autoExport.run",
            "Export now",
            "Write an explicit automatic export (or all) now, and list them all.",
            true,
            json!({"id":opt_s}),
            &[],
            targets_result,
            "store_autoexport_run",
            target_run,
        ),
    ]
}
