//! org.key.annotations (roadmap §2.1, F2, F3): highlights and notes on passages, on every
//! reader's documents.
//!
//! - The annotation model (v2) lives with the core `annotations` table in key-store
//!   (`key_store::annotations`): typed, checked payloads, older ones upgraded as they are read,
//!   kind and colour as columns. The readers write through the host's `library_*_annotations`
//!   commands, which store them that way; `annotation.highlight.list` reads them.
//! - The workspace's palette ([`palette`]): named colour entries annotations refer to by id,
//!   which people add, remove, rename and reorder. `annotation.recolor` moves annotations from
//!   one entry to another in bulk.
//!
//! Turned off, its actions are refused; the readers keep reading and writing their annotations
//! (the host's commands are the PDF reader's), and colours fall back to their last values.
pub mod palette;

use key_plugin::{Host, Instance, Store, arg};
use key_store::annotations::Selection;
use serde_json::{Value as Json, json};
use std::sync::Arc;

key_plugin::register! {
    id: "org.key.annotations",
    manifest: "../../../manifest.json",
    commands: ["annotations_"],
    start: Annotations::start,
    actions: {
        // The host answers it (with the legacy library's annotations for a hash no source has).
        "annotation.highlight.list" => "library_annotations",
        "annotation.palette.list" => "annotations_palette_list",
        "annotation.palette.set" => "annotations_palette_set",
        "annotation.palette.remove" => "annotations_palette_remove",
        "annotation.palette.reorder" => "annotations_palette_reorder",
        "annotation.recolor" => "annotations_recolor",
    },
}

/// The plugin in one workspace host.
pub struct Annotations {
    store: Store,
}

impl Annotations {
    pub fn start(host: &Host) -> Result<Arc<dyn Instance>, String> {
        Ok(Arc::new(Self { store: host.store.clone() }))
    }

    pub fn new(store: Store) -> Self {
        Self { store }
    }

    fn run(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        let palette = palette::Palette(&self.store);
        let answer = |r: Result<Vec<palette::Entry>, String>| r.map(|entries| json!(entries));
        Some(match command {
            "annotations_palette_list" => answer(arg::<Option<bool>>(args, "includeDeleted").and_then(|all| palette.list(all.unwrap_or(false)))),
            "annotations_palette_set" => answer(arg(args, "entries").and_then(|entries| palette.set(entries))),
            "annotations_palette_remove" => answer(arg::<Vec<String>>(args, "ids").and_then(|ids| palette.remove(&ids))),
            "annotations_palette_reorder" => answer(arg::<Vec<String>>(args, "ids").and_then(|ids| palette.reorder(&ids))),
            "annotations_recolor" => (|| {
                let to: String = arg(args, "to")?;
                let selection: Selection = serde_json::from_value(args.clone()).map_err(|e| e.to_string())?;
                let changed = self.store.recolor_annotations(&selection, &to)?;
                Ok(json!({ "changed": changed }))
            })(),
            _ => return None,
        })
    }
}

impl Instance for Annotations {
    fn dispatch(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        self.run(command, args)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn actions_reach_the_palette_and_recolour() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let plugins = key_plugin::Plugins::new(vec![plugin()], Host::new(store.clone()));
        let run = |action: &str, params: Json| {
            let mut params = params;
            params["workspaceId"] = json!("w1");
            let prepared = plugins.prepare(action, params).unwrap().unwrap();
            match plugins.dispatch(prepared.command, &prepared.args) {
                Some(result) => result.unwrap(),
                None => json!({ "host": prepared.command }),
            }
        };
        let list = run("annotation.palette.list", json!({}));
        assert_eq!(list.as_array().unwrap().iter().map(|e| e["id"].as_str().unwrap()).collect::<Vec<_>>(), ["orange", "green", "blue", "pink", "purple"]);
        let added = run("annotation.palette.set", json!({"entries": [{"name": "Method", "hex": "#123456"}]}));
        let method = added.as_array().unwrap().last().unwrap()["id"].as_str().unwrap().to_string();
        let source = store.insert_source(serde_json::from_value(json!({"kind":"reference","title":"T"})).unwrap()).unwrap().id;
        store.apply_annotations(&source, &[json!({"id":"a","color":"blue","text":"x"})], &[]).unwrap();
        assert_eq!(run("annotation.recolor", json!({"from": "blue", "to": method})), json!({"changed": 1}));
        assert_eq!(store.annotations(&source).unwrap()[0]["color"], method);
        // The highlight list stays the host's command.
        assert_eq!(run("annotation.highlight.list", json!({"hash": source})), json!({"host": "library_annotations"}));
    }
}
