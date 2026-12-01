// org.key.notes (docs/architecture/plugin-packages.md): the workspace's notes, standalone or on
// a source, saved as Markdown. A note is a row of the workspace store's shared `notes` table
// (search, links, smart queries, databases and the link picker read it); this plugin owns its
// reading and writing. A saved note is indexed at once through the host's `library.indexer`
// seam (`indexNote`), which also rewrites the links its `[[` mentions and citations make.
// Turned off, its actions and commands are refused and its notes stay, dormant: still found by
// search and shown as link targets and backlinks by title.
use key_plugin::{Host, Instance, Service, Store, arg};
use serde_json::{Map, Value as Json, json};
use std::sync::Arc;

key_plugin::register! {
    id: "org.key.notes",
    manifest: "../../../manifest.json",
    // The renderer's and main's existing command names, so the move changes no behaviour.
    commands: ["store_notes", "store_note", "store_note_save", "store_note_meta", "store_note_delete"],
    start: Notes::start,
    actions: {
        "note.list" => "store_notes",
        "note.get" => "store_note",
        "note.save" => "store_note_save",
        "note.metadata" => "store_note_meta",
        "note.delete" => "store_note_delete",
    },
}

/// The notes plugin in one workspace host.
pub struct Notes {
    store: Store,
    indexer: Option<Service>,
}

impl Notes {
    pub fn new(store: Store, indexer: Option<Service>) -> Self {
        Self { store, indexer }
    }

    pub fn start(host: &Host) -> Result<Arc<dyn Instance>, String> {
        Ok(Arc::new(Self::new(host.store.clone(), host.service("library.indexer"))))
    }

    /// Creates (no id) or replaces a note, and makes it searchable as soon as it is saved; a
    /// failed indexing leaves it for the indexer to retry.
    pub fn save(&self, id: Option<&str>, source_id: Option<&str>, title: &str, body: &str) -> Result<key_store::Note, String> {
        let note = self.store.save_note(id, source_id, title, body, None)?;
        if let Some(indexer) = &self.indexer
            && let Err(error) = indexer("indexNote", &json!({"id": note.id}))
        {
            eprintln!("Key note indexing for {}: {}", note.id, error.message);
        }
        Ok(note)
    }
}

fn json_output<T: serde::Serialize>(value: T) -> Result<Json, String> {
    serde_json::to_value(value).map_err(|e| e.to_string())
}

impl Instance for Notes {
    fn dispatch(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        let store = &self.store;
        Some(match command {
            // Without a source: the workspace's standalone notes.
            "store_notes" => arg::<Option<String>>(args, "sourceId").and_then(|id| match id {
                Some(id) => json_output(store.notes(&id)?),
                None => json_output(store.standalone_notes()?),
            }),
            "store_note" => arg::<String>(args, "id").and_then(|id| json_output(store.note(&id)?)),
            "store_note_save" => (|| {
                let id: Option<String> = arg(args, "id")?;
                let source: Option<String> = arg(args, "sourceId")?;
                let title: Option<String> = arg(args, "title")?;
                let body: String = arg(args, "body")?;
                json_output(self.save(id.as_deref(), source.as_deref(), &title.unwrap_or_default(), &body)?)
            })(),
            // A note's page metadata: `patch` holds `fields`, `properties` and `appearance`
            // objects, each merged (null removes a key). Never touches the text.
            "store_note_meta" => (|| {
                let id: String = arg(args, "id")?;
                let patch: Map<String, Json> = arg(args, "patch")?;
                json_output(store.update_note_meta(&id, &patch)?)
            })(),
            "store_note_delete" => arg::<String>(args, "id").and_then(|id| {
                store.delete_note_undoable(&id)?;
                json_output(())
            }),
            _ => return None,
        })
    }
}
