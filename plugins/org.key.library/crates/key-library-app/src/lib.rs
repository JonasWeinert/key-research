// org.key.library (docs/architecture/plugin-packages.md §32): the library's own host commands,
// its sources, collections and tags as the person works with them, the Inbox, the entity pages
// and relations, duplicates and merges, formulas, the Markdown export and file names, the source
// move, entries and properties. The commands keep their names (`store_*`, `inbox_*`, `source_*`,
// `workspace_*`), so the move changes no behaviour; while the plugin is off they are refused,
// with its actions.
//
// The tables stay key-store's: the content store is the kernel's (search indexes it, the PDF
// pipeline, databases, notes and the reference managers read and write it). What follows an
// edit goes through the host's seams: indexing and OpenAlex lookups start (`library.import`
// `imported`, `focus`), the indexer is woken (`library.indexer` `wake`) and asked whether it is
// idle (`idle`, for the duplicate count).
use key_plugin::{Host, Instance, Service, Store};
use key_store::{BatchEdit, ListQuery, SourceInput, TagOperation, TagSnapshot, matching::MatchQuery};
use serde_json::{Map, Value as Json, json};
use std::sync::Arc;

mod entities;
mod entries;
mod export;
mod file_export;
mod hygiene;
mod inbox;
mod open_at;
mod properties;
mod source_move;

key_plugin::register! {
    id: "org.key.library",
    manifest: "../../../manifest.json",
    commands: [
        "store_sources", "store_summary", "store_item_types", "store_item_type_fields", "store_facets", "store_selection_overview", "store_source", "store_match_identifiers",
        "store_create", "store_update", "store_trash", "store_delete", "store_bulk_tag",
        "store_tag_index", "store_tag_apply", "store_tag_apply_many", "store_tag_restore", "store_retag",
        "store_collections", "store_collection_create", "store_collection_update", "store_collection_reorder", "store_collection_delete",
        "store_membership", "store_highlight_uses", "store_source_open_at", "store_source_text",
        // The Inbox (inbox.rs), with the item commands' old `feeds_*` names.
        "inbox_save", "inbox_state", "inbox_selection_overview", "inbox_add", "inbox_add_undo", "inbox_works",
        "inbox_items", "inbox_set", "inbox_added", "inbox_mark_read", "inbox_counts", "inbox_purge",
        "feeds_items", "feeds_set", "feeds_added", "feeds_mark_read", "feeds_counts",
        // Entity pages, relations and the tag manager's analysis (entities.rs).
        "store_source_graph", "store_person", "store_venue", "store_topic", "store_tag", "store_map_centers", "store_relation_map",
        "store_merge_suggestions", "store_merge_people", "store_merge_dismiss", "store_property_options", "store_rename_property_option",
        "store_related", "store_link_related", "store_tag_suggestions", "store_tag_convert_defaults", "store_tag_plan",
        // Batch edits, duplicates, merges, versions and formulas (hygiene.rs).
        "store_edit", "store_duplicates", "store_duplicates_summary", "store_duplicates_recount", "store_find_duplicates_for",
        "store_merge_preview", "store_merge_sources", "store_merge_exact", "store_mark_distinct", "store_link_versions", "store_versions",
        "store_cleanup_proposals", "store_cleanup_apply",
        "store_formula_evaluate", "store_formula_catalog", "store_formula_status", "store_formula_analyze", "store_formula_preview",
        "store_formula_prompt", "store_formula_from_answer", "store_formula_print",
        // The workspace's user properties (properties.rs).
        "workspace_attributes", "workspace_save_attribute", "workspace_rename_attribute", "workspace_delete_attribute",
        // The Markdown export, file names and the readable mirror (export.rs, file_export/).
        "store_md_export_config", "store_md_export_preview", "store_md_export_run", "store_md_export_render", "store_md_export_status",
        "store_md_export_restore", "store_file_naming", "store_file_naming_preview", "store_file_rename_plan", "store_file_rename_apply",
        "store_file_readable_paths", "store_file_readable_names", "store_file_mirror", "store_file_mirror_config", "store_file_mirror_run",
        // The source move (source_move.rs).
        "source_ingest", "source_origins", "source_conflicts", "source_conflict_counts", "source_conflicts_resolve",
        // Entries, and a source's details and property values by content hash (entries.rs).
        "workspace_entries", "workspace_entry", "workspace_save_entry", "library_metadata_details", "library_set_property",
        // A document's outline as the person edited it (R12), over the one in its file.
        "store_outline", "store_set_outline",
    ],
    start: Library::start,
    actions: {
        "library.source.get" => "store_source",
        "library.source.openAt" => "store_source_open_at",
        "library.source.text" => "store_source_text",
        "library.summary.get" => "store_summary",
        "library.itemType.list" => "store_item_types",
        "library.itemType.fields.set" => "store_item_type_fields",
        "library.source.selection" => "store_selection_overview",
        "library.source.trash" => "store_trash",
        "library.source.delete" => "store_delete",
        "library.source.tag" => "store_bulk_tag",
        "library.collection.list" => "store_collections",
        "library.collection.create" => "store_collection_create",
        "library.collection.update" => "store_collection_update",
        "library.collection.reorder" => "store_collection_reorder",
        "library.collection.delete" => "store_collection_delete",
        "library.collection.setMembership" => "store_membership",
        "link.highlightUses" => "store_highlight_uses",
        "library.source.list" => "store_sources",
        "library.source.facets" => "store_facets",
        "library.source.create" => "store_create",
        // The library's search runs in org.key.search (its command).
        "library.source.search" => "store_search",
        "library.tag.list" => "store_tag_index",
        "library.tag.apply" => "store_tag_apply_many",
        "library.inbox.state" => "inbox_state",
        "library.inbox.save" => "inbox_save",
        "library.inbox.overview" => "inbox_selection_overview",
        "library.inbox.add" => "inbox_add",
        "library.inbox.addUndo" => "inbox_add_undo",
        "library.inbox.works" => "inbox_works",
        "library.inbox.items" => "inbox_items",
        "library.inbox.set" => "inbox_set",
        "library.inbox.added" => "inbox_added",
        "library.inbox.markRead" => "inbox_mark_read",
        "library.inbox.counts" => "inbox_counts",
        "library.inbox.purge" => "inbox_purge",
        "library.source.graph" => "store_source_graph",
        "library.person.get" => "store_person",
        "library.venue.get" => "store_venue",
        "library.topic.get" => "store_topic",
        "library.tag.get" => "store_tag",
        "library.relation.centers" => "store_map_centers",
        "library.relation.map" => "store_relation_map",
        "library.person.merge.suggestions" => "store_merge_suggestions",
        "library.person.merge" => "store_merge_people",
        "library.person.merge.dismiss" => "store_merge_dismiss",
        "library.property.options" => "store_property_options",
        "library.property.option.rename" => "store_rename_property_option",
        "library.relation.list" => "store_related",
        "library.relation.link" => "store_link_related",
        "library.tag.suggest" => "store_tag_suggestions",
        "library.tag.previewConversion" => "store_tag_convert_defaults",
        "library.tag.plan" => "store_tag_plan",
        "library.source.update" => "store_edit",
        "library.duplicate.list" => "store_duplicates",
        "library.duplicate.markDistinct" => "store_mark_distinct",
        "library.duplicate.summary" => "store_duplicates_summary",
        "library.merge.apply" => "store_merge_sources",
        "library.merge.exact" => "store_merge_exact",
        "library.merge.preview" => "store_merge_preview",
        "library.version.link" => "store_link_versions",
        "library.version.list" => "store_versions",
        "library.cleanup.list" => "store_cleanup_proposals",
        "library.cleanup.apply" => "store_cleanup_apply",
        "database.formula.catalog" => "store_formula_catalog",
        "database.formula.status" => "store_formula_status",
        "database.formula.evaluate" => "store_formula_evaluate",
        "database.formula.analyze" => "store_formula_analyze",
        "database.formula.preview" => "store_formula_preview",
        "database.formula.format" => "store_formula_print",
        "database.formula.prompt" => "store_formula_prompt",
        "database.formula.parseAnswer" => "store_formula_from_answer",
        "library.property.list" => "workspace_attributes",
        "library.property.save" => "workspace_save_attribute",
        "library.property.rename" => "workspace_rename_attribute",
        "library.property.delete" => "workspace_delete_attribute",
        "library.export.markdown.config" => "store_md_export_config",
        "library.export.markdown.configure" => "store_md_export_config",
        "library.export.markdown.preview" => "store_md_export_preview",
        "library.export.markdown.render" => "store_md_export_render",
        "library.export.markdown.restore" => "store_md_export_restore",
        "library.export.markdown.run" => "store_md_export_run",
        "library.export.markdown.status" => "store_md_export_status",
        "library.fileMirror.configure" => "store_file_mirror",
        "library.fileMirror.get" => "store_file_mirror_config",
        "library.fileMirror.run" => "store_file_mirror_run",
        "library.fileNames.preview" => "store_file_naming_preview",
        "library.fileNames.readableNames" => "store_file_readable_names",
        "library.fileNames.readablePaths" => "store_file_readable_paths",
        "library.fileNames.renameApply" => "store_file_rename_apply",
        "library.fileNames.renamePlan" => "store_file_rename_plan",
        "library.fileNames.rules" => "store_file_naming",
        "library.fileNames.saveRules" => "store_file_naming",
        "library.source.ingest" => "source_ingest",
        "library.source.origins" => "source_origins",
        "library.source.conflicts" => "source_conflicts",
        "library.source.conflictCounts" => "source_conflict_counts",
        "library.source.resolveConflicts" => "source_conflicts_resolve",
        "library.entries.list" => "workspace_entries",
        "library.entries.get" => "workspace_entry",
        "library.entries.save" => "workspace_save_entry",
        "library.source.details" => "library_metadata_details",
        "library.property.setValue" => "library_set_property",
        "library.outline.get" => "store_outline",
        "library.outline.set" => "store_set_outline",
    },
}

/// The library in one workspace host.
pub struct Library {
    store: Store,
    /// `library.import`: sources were added or changed (indexing and lookups start); one
    /// source's lookup first (`focus`).
    import: Option<Service>,
    /// `library.indexer`: values changed (`wake`); whether indexing is idle (`idle`).
    indexer: Option<Service>,
    /// The duplicate count in the background (hygiene.rs).
    hygiene: hygiene::Hygiene,
    /// `citations.text`: what the Markdown export and the source move ask org.key.citations.
    citations: Option<Service>,
    /// `library.add`: web search's reading of a search result as a candidate (source_move.rs).
    add: Option<Service>,
    /// The older PDF library's records over the same folder (key-library), opened when asked.
    pages: std::sync::OnceLock<Result<key_library::Library, String>>,
    /// Ends the automatic Markdown export and mirror (export.rs).
    export_stop: Arc<std::sync::atomic::AtomicBool>,
}

impl Library {
    pub fn new(store: Store, import: Option<Service>, indexer: Option<Service>, citations: Option<Service>, add: Option<Service>) -> Self {
        let idle = indexer.clone();
        // Only while indexing is idle (and not paused); with no indexer (tests), always.
        let hygiene = hygiene::Hygiene::start(store.clone(), move || idle.as_ref().is_none_or(|i| i("idle", &Json::Null).ok().and_then(|v| v.as_bool()).unwrap_or(true)));
        let export_stop = export::start_watcher(store.clone(), citations.clone());
        Self { store, import, indexer, hygiene, citations, add, pages: Default::default(), export_stop }
    }

    pub fn start(host: &Host) -> Result<Arc<dyn Instance>, String> {
        Ok(Arc::new(Self::new(host.store.clone(), host.service("library.import"), host.service("library.indexer"), host.service("citations.text"), host.service("library.add"))))
    }

    /// Indexing and OpenAlex lookups follow added or changed sources (the host's workers).
    fn imported(&self) {
        if let Some(import) = &self.import {
            let _ = import("imported", &json!({}));
        }
    }

    /// An added or changed source: indexing, its lookup first, then the rest.
    fn imported_source(&self, id: &str) {
        if let Some(import) = &self.import {
            let _ = import("imported", &json!({ "id": id }));
        }
    }

    /// A file becomes the source's file, copied into the workspace when it is a download
    /// (the kernel's file storage, `library.import` `attachFile`), and is indexed.
    fn attach_file(&self, id: &str, path: &std::path::Path) -> Result<key_store::Source, String> {
        let import = self.import.as_ref().ok_or("Files cannot be attached here")?;
        let source = import("attachFile", &json!({ "id": id, "path": path })).map_err(|e| e.message)?;
        self.wake_indexer();
        serde_json::from_value(source).map_err(|e| e.to_string())
    }

    /// The older PDF library over this workspace's folder (entries.rs).
    fn pages(&self) -> Result<&key_library::Library, String> {
        self.pages.get_or_init(|| key_library::Library::open(self.store.root())).as_ref().map_err(Clone::clone)
    }

    /// One source's lookup goes first (org.key.metadata's, nothing while it is off).
    fn focus(&self, id: &str) {
        if let Some(import) = &self.import {
            let _ = import("focus", &json!({ "id": id }));
        }
    }

    /// The indexer reads what changed (org.key.search's, nothing while it is off).
    fn wake_indexer(&self) {
        if let Some(indexer) = &self.indexer {
            let _ = indexer("wake", &Json::Null);
        }
    }

    fn run(&self, command: &str, args: &Json) -> Result<Json, String> {
        if let Some(result) = inbox::dispatch(&self.store, command, args)
            .or_else(|| entities::dispatch(self, command, args))
            .or_else(|| hygiene::dispatch(self, command, args))
            .or_else(|| properties::dispatch(self, command, args))
            .or_else(|| export::dispatch(self, command, args))
            .or_else(|| source_move::dispatch(self, command, args))
            .or_else(|| entries::dispatch(self, command, args))
        {
            return result;
        }
        let store = &self.store;
        match command {
            "store_sources" => out(store.list_sources(&parse::<ListQuery>(args)?)?),
            "store_item_types" => key_store::item_types::FieldOrder(store).registry(),
            // A type's fields in the workspace's order (null or [] restores Key's).
            "store_item_type_fields" => {
                let fields = key_store::item_types::FieldOrder(store).set(&arg::<String>(args, "itemType")?, arg(args, "fields")?)?;
                out(json!({ "fields": fields }))
            }
            "store_summary" => store.summary().and_then(|(sources, notes)| out(json!({ "sources": sources, "notes": notes }))),
            "store_facets" => out(store.facets(&parse::<ListQuery>(args)?)?),
            // The library's "N sources selected" panel: counts, shared values and duplicates.
            "store_selection_overview" => out(store.selection_overview(&arg::<Vec<String>>(args, "ids")?)?),
            // A source merged into another answers as the one it became.
            "store_source" => out(store.source(&store.resolve_source_id(&arg::<String>(args, "id")?)?)?),
            // V8: where a citation's locator is in the source's file (open_at.rs).
            "store_source_open_at" => {
                let id = store.resolve_source_id(&arg::<String>(args, "sourceId")?)?;
                let source = store.source(&id)?.ok_or("This source isn’t in the library")?;
                let locator = arg::<Option<Json>>(args, "locator")?.unwrap_or(Json::Null);
                let label = locator.get("label").and_then(Json::as_str).unwrap_or("page");
                let value = locator.get("value").and_then(Json::as_str).unwrap_or("");
                if value.trim().is_empty() {
                    return out(open_at::Target { found: true, page: Some(0), ..Default::default() });
                }
                let facts = open_at::facts(store, &id, source.file_path().as_deref(), label)?;
                out(open_at::resolve(&facts, label, value))
            }
            // A source's text page by page (pages counted from 1, as printed), for agents and
            // scripts: each page with the key:// link that opens the reader there.
            "store_source_text" => {
                let id = store.resolve_source_id(&arg::<String>(args, "id")?)?;
                let source = store.source(&id)?.ok_or("This source isn’t in the library")?;
                let title = serde_json::to_value(&source).ok().and_then(|v| v.get("title").and_then(Json::as_str).map(str::to_owned)).unwrap_or_default();
                let from = arg::<Option<i64>>(args, "fromPage")?.unwrap_or(1).max(1);
                let to = arg::<Option<i64>>(args, "toPage")?.unwrap_or(from + 9).max(from).min(from + 29);
                let (pages, count) = store.page_texts(&id, from - 1, to - 1)?;
                // About 60,000 characters at most: later pages wait for the next call.
                let mut budget = 60_000usize;
                let mut list = Vec::new();
                let mut last = from - 1;
                for (page, text) in pages {
                    if budget < text.len() && !list.is_empty() { break; }
                    budget = budget.saturating_sub(text.len());
                    last = page + 1;
                    list.push(serde_json::json!({ "page": page + 1, "text": text, "link": format!("key://source/{}#page:{}", id, page) }));
                }
                let note = if count == 0 { Some("Key has not read this source's text yet (it is not indexed, or it has no text layer).") } else { None };
                out(serde_json::json!({
                    "id": id, "title": title, "pageCount": count, "pages": list,
                    "nextPage": if last < count { Some(last + 1) } else { None },
                    "note": note,
                }))
            }
            // "Already in library": which of these works the library has, and how it knows.
            "store_match_identifiers" => out(store.match_identifiers(&arg::<Option<Vec<MatchQuery>>>(args, "works")?.unwrap_or_default())?),
            "store_create" => {
                let source = store.insert_source(arg::<SourceInput>(args, "source")?)?;
                self.imported();
                out(source)
            }
            "store_update" => {
                let id: String = arg(args, "id")?;
                let patch: Map<String, Json> = arg(args, "patch")?;
                // The user's own edits are journaled (undo) and mark the fields as set by hand.
                let source = if arg::<Option<bool>>(args, "byHand")?.unwrap_or(false) {
                    let edit = BatchEdit { patch, by_hand: true, ..Default::default() };
                    store.edit_sources(std::slice::from_ref(&id), &edit, None)?;
                    self.hygiene.wake();
                    store.source(&id)?.ok_or("Source not found")?
                } else {
                    store.update_source(&id, &patch)?
                };
                self.imported();
                out(source)
            }
            "store_trash" => out(store.trash_sources(&arg::<Vec<String>>(args, "ids")?, arg::<Option<bool>>(args, "trashed")?.unwrap_or(true))?.affected),
            "store_delete" => out(store.delete(&arg::<Vec<String>>(args, "ids")?)?),
            "store_bulk_tag" => {
                let ids: Vec<String> = arg(args, "ids")?;
                let add: Option<Vec<String>> = arg(args, "add")?;
                let remove: Option<Vec<String>> = arg(args, "remove")?;
                let edit = BatchEdit { tags_add: add.unwrap_or_default(), tags_remove: remove.unwrap_or_default(), by_hand: true, ..Default::default() };
                out(store.edit_sources(&ids, &edit, None)?.affected)
            }
            "store_tag_index" => store.tag_index(),
            "store_tag_apply" => out(store.apply_tags(&arg::<TagOperation>(args, "operation")?)?),
            // Several tag operations as one journal entry (the tag manager's "Apply" of a plan).
            "store_tag_apply_many" => {
                let ops: Vec<TagOperation> = arg(args, "operations")?;
                let label: Option<String> = arg(args, "label")?;
                let result = store.apply_tag_operations(&ops, label.as_deref())?;
                // `withIndex`: what the manager needs next without a second call: the whole tag
                // index when items changed, or only the tag tree when just the tree did.
                if arg::<Option<bool>>(args, "withIndex")?.unwrap_or(false) {
                    let mut answer = serde_json::to_value(&result).map_err(|e| e.to_string())?;
                    if ops.iter().any(|op| !op.replace.is_empty() || op.property.is_some()) {
                        answer["index"] = store.tag_index()?;
                    } else {
                        answer["tree"] = store.tag_tree()?;
                    }
                    return Ok(answer);
                }
                out(result)
            }
            "store_tag_restore" => out(store.restore_tags(&arg::<TagSnapshot>(args, "snapshot")?)?),
            "store_retag" => out(store.retag(&arg::<Vec<String>>(args, "from")?, &arg::<String>(args, "to")?)?),
            "store_collections" => out(store.collections().unwrap_or_default()),
            "store_collection_create" => {
                let name: String = arg(args, "name")?;
                let parent: Option<String> = arg(args, "parentId")?;
                out(store.create_collection_undoable(&name, parent.as_deref())?.0)
            }
            "store_collection_update" => {
                let id: String = arg(args, "id")?;
                let name: Option<String> = arg(args, "name")?;
                // Missing leaves the parent alone; null moves the collection to the root.
                let parent: Option<Option<String>> = args.get("parentId").map(|v| v.as_str().map(String::from));
                store.update_collection_undoable(&id, name.as_deref(), parent.as_ref().map(|p| p.as_deref()))?;
                out(true)
            }
            "store_collection_reorder" => {
                let parent: Option<String> = arg(args, "parentId")?;
                store.reorder_collections_undoable(parent.as_deref(), &arg::<Vec<String>>(args, "ids")?)?;
                out(true)
            }
            "store_collection_delete" => {
                store.delete_collection_undoable(&arg::<String>(args, "id")?)?;
                out(())
            }
            "store_membership" => out(store
                .file_sources(&arg::<String>(args, "collectionId")?, &arg::<Vec<String>>(args, "ids")?, arg::<Option<bool>>(args, "present")?.unwrap_or(true))?
                .affected),
            // Notes and canvases using a source's highlight (its quote or a link to it).
            "store_highlight_uses" => out(store.highlight_uses(&arg::<String>(args, "sourceId")?, &arg::<String>(args, "highlightId")?)?),
            "store_outline" => out(store.outline(&arg::<String>(args, "id")?)?),
            "store_set_outline" => out(store.set_outline(&arg::<String>(args, "id")?, arg::<Option<Vec<key_store::reading::OutlineEntry>>>(args, "entries")?)?),
            other => Err(format!("No such command {other}")),
        }
    }
}

impl Instance for Library {
    fn dispatch(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        Some(self.run(command, args))
    }

    fn stop(&self) {
        self.hygiene.stop();
        self.export_stop.store(true, std::sync::atomic::Ordering::SeqCst);
    }
}

/// A command's argument, with the host's message when it is missing or not readable.
pub(crate) fn arg<T: serde::de::DeserializeOwned>(args: &Json, key: &str) -> Result<T, String> {
    serde_json::from_value(args.get(key).cloned().unwrap_or(Json::Null)).map_err(|e| format!("Invalid {key}: {e}"))
}

fn parse<T: serde::de::DeserializeOwned>(args: &Json) -> Result<T, String> {
    serde_json::from_value(args.clone()).map_err(|e| e.to_string())
}

pub(crate) fn out<T: serde::Serialize>(value: T) -> Result<Json, String> {
    serde_json::to_value(value).map_err(|e| e.to_string())
}
