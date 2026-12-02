// org.key.library (docs/architecture/plugin-packages.md §32): the library's own host commands,
// its sources, collections and tags as the person works with them. The commands keep their names
// (`store_*`), so the move changes no behaviour; while the plugin is off they are refused, with
// its actions.
//
// The tables stay key-store's: the content store is the kernel's (search indexes it, the PDF
// pipeline, databases, notes and the reference managers read and write it). What follows an
// edit goes through the host's seams: indexing and OpenAlex lookups start (`library.import`
// `imported`), and duplicate counts are recounted after an edit by hand (`library.files` `wake`).
use key_plugin::{Host, Instance, Service, Store, arg};
use key_store::{BatchEdit, ListQuery, SourceInput, TagOperation, TagSnapshot, matching::MatchQuery};
use serde_json::{Map, Value as Json, json};
use std::sync::Arc;

key_plugin::register! {
    id: "org.key.library",
    manifest: "../../../manifest.json",
    commands: [
        "store_sources", "store_summary", "store_facets", "store_selection_overview", "store_source", "store_match_identifiers",
        "store_create", "store_update", "store_trash", "store_delete", "store_bulk_tag",
        "store_tag_index", "store_tag_apply", "store_tag_apply_many", "store_tag_restore", "store_retag",
        "store_collections", "store_collection_create", "store_collection_update", "store_collection_reorder", "store_collection_delete",
        "store_membership", "store_highlight_uses",
    ],
    start: Library::start,
    actions: {
        "library.source.get" => "store_source",
        "library.summary.get" => "store_summary",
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
    },
}

/// The library in one workspace host.
pub struct Library {
    store: Store,
    /// `library.import`: sources were added or changed (indexing and lookups start).
    import: Option<Service>,
    /// `library.files`: duplicate counts again after an edit by hand.
    files: Option<Service>,
}

impl Library {
    pub fn new(store: Store, import: Option<Service>, files: Option<Service>) -> Self {
        Self { store, import, files }
    }

    pub fn start(host: &Host) -> Result<Arc<dyn Instance>, String> {
        Ok(Arc::new(Self::new(host.store.clone(), host.service("library.import"), host.service("library.files"))))
    }

    /// Indexing and OpenAlex lookups follow added or changed sources (the host's workers).
    fn imported(&self) {
        if let Some(import) = &self.import {
            let _ = import("imported", &json!({}));
        }
    }

    fn wake_hygiene(&self) {
        if let Some(files) = &self.files {
            let _ = files("wake", &json!({ "what": "hygiene" }));
        }
    }

    fn run(&self, command: &str, args: &Json) -> Result<Json, String> {
        let store = &self.store;
        match command {
            "store_sources" => out(store.list_sources(&parse::<ListQuery>(args)?)?),
            "store_summary" => store.summary().and_then(|(sources, notes)| out(json!({ "sources": sources, "notes": notes }))),
            "store_facets" => out(store.facets(&parse::<ListQuery>(args)?)?),
            // The library's "N sources selected" panel: counts, shared values and duplicates.
            "store_selection_overview" => out(store.selection_overview(&arg::<Vec<String>>(args, "ids")?)?),
            // A source merged into another answers as the one it became.
            "store_source" => out(store.source(&store.resolve_source_id(&arg::<String>(args, "id")?)?)?),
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
                    self.wake_hygiene();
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
            other => Err(format!("No such command {other}")),
        }
    }
}

impl Instance for Library {
    fn dispatch(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        Some(self.run(command, args))
    }
}

fn parse<T: serde::de::DeserializeOwned>(args: &Json) -> Result<T, String> {
    serde_json::from_value(args.clone()).map_err(|e| e.to_string())
}

fn out<T: serde::Serialize>(value: T) -> Result<Json, String> {
    serde_json::to_value(value).map_err(|e| e.to_string())
}
