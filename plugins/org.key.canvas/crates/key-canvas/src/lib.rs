// org.key.canvas (docs/architecture/plugin-packages.md): infinite canvases of item cards,
// notes, shapes, ink and connectors. A canvas is a row of the workspace store's shared
// `canvases` table (links, search, databases and the link picker read its title); this plugin
// owns what is in its document: the scene, and the links its cards and connectors make
// (`links.rs`), rewritten on every save. Turned off, its actions and commands are refused and
// its canvases stay, dormant: they still show as link targets and backlinks by title.
pub mod links;

use key_plugin::{Host, Instance, Store, arg};
use serde_json::{Value as Json, json};
use std::sync::Arc;

key_plugin::register! {
    id: "org.key.canvas",
    manifest: "../../../manifest.json",
    // The renderer's existing command names, so the move changes no behaviour.
    commands: ["store_canvases", "store_canvas", "store_canvas_save", "store_canvas_delete", "store_canvas_create"],
    start: Canvases::start,
    actions: {
        "library.canvas.list" => "store_canvases",
        "library.canvas.get" => "store_canvas",
        "library.canvas.create" => "store_canvas_create",
        "library.canvas.save" => "store_canvas_save",
        "library.canvas.delete" => "store_canvas_delete",
    },
}

/// The document every new canvas starts from (one place, for the sidebar, Home and ⌘K).
pub fn blank_doc() -> Json {
    json!({"version":1,"nodes":[],"edges":[]})
}

/// The canvas plugin in one workspace host.
pub struct Canvases {
    store: Store,
}

impl Canvases {
    pub fn new(store: Store) -> Self {
        Self { store }
    }

    pub fn start(host: &Host) -> Result<Arc<dyn Instance>, String> {
        Ok(Arc::new(Self::new(host.store.clone())))
    }

    /// Creates (no id) or replaces a canvas; a saved document rewrites the links it makes and
    /// a canvas that comes back (undo) mends the links to it.
    pub fn save(&self, id: Option<&str>, title: Option<&str>, doc: Option<&Json>) -> Result<key_store::Canvas, String> {
        self.store.save_canvas(id, title, doc, links::canvas_links)
    }
}

fn json_output<T: serde::Serialize>(value: T) -> Result<Json, String> {
    serde_json::to_value(value).map_err(|e| e.to_string())
}

impl Instance for Canvases {
    fn dispatch(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        let store = &self.store;
        Some(match command {
            "store_canvases" => store.canvases().and_then(json_output),
            "store_canvas" => arg::<String>(args, "id").and_then(|id| json_output(store.canvas(&id)?)),
            "store_canvas_save" => (|| {
                let id: Option<String> = arg(args, "id")?;
                let title: Option<String> = arg(args, "title")?;
                let doc: Option<Json> = arg(args, "doc")?;
                json_output(self.save(id.as_deref(), title.as_deref(), doc.as_ref())?)
            })(),
            // A new, empty canvas: the given title (or none) and the blank document.
            "store_canvas_create" => (|| {
                let title: Option<String> = arg(args, "title")?;
                json_output(self.save(None, Some(title.as_deref().unwrap_or("")), Some(&blank_doc()))?)
            })(),
            "store_canvas_delete" => arg::<String>(args, "id").and_then(|id| json_output(store.delete_canvas(&id)?)),
            _ => return None,
        })
    }
}
