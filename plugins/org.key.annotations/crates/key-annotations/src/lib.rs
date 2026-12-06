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
//! - `annotation.query` (R8): annotations across the workspace by colour, words, tags, kind and
//!   source, for the Highlights view and exports.
//! - `annotation.reanchor` (F12): a source's PDF annotations found again by their quote in its
//!   current PDF (`key_store::reanchor`, PDFium's text through the host's `pdf.text` seam).
//!
//! Turned off, its actions are refused; the readers keep reading and writing their annotations
//! (the host's commands are the PDF reader's), and colours fall back to their last values.
pub mod palette;

use key_plugin::{Host, Instance, Service, Store, arg};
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
        "annotation.query" => "annotations_query",
        "annotation.palette.list" => "annotations_palette_list",
        "annotation.palette.set" => "annotations_palette_set",
        "annotation.palette.remove" => "annotations_palette_remove",
        "annotation.palette.reorder" => "annotations_palette_reorder",
        "annotation.recolor" => "annotations_recolor",
        "annotation.reanchor" => "annotations_reanchor",
    },
}

/// The plugin in one workspace host.
pub struct Annotations {
    store: Store,
    /// The host's `pdf.text` seam: PDFium's page text, for anchoring again.
    text: Option<Service>,
}

impl Annotations {
    pub fn start(host: &Host) -> Result<Arc<dyn Instance>, String> {
        Ok(Arc::new(Self::new(host.store.clone(), host.service("pdf.text"))))
    }

    pub fn new(store: Store, text: Option<Service>) -> Self {
        Self { store, text }
    }

    /// The pages of a source's PDF, through `pdf.text`.
    pub fn pdf_pages(&self, source_id: &str) -> Result<Vec<key_store::reanchor::PageChars>, String> {
        let source = self.store.source(source_id)?.ok_or("Source not found")?;
        let path = source.file_path().filter(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("pdf"))).ok_or("This source has no PDF")?;
        let text = self.text.as_ref().ok_or("PDF text is not available here")?;
        let call = |method: &str, args: &Json| text(method, args).map_err(|e| e.message);
        let pages = key_store::reanchor::read_pdf(&call, &path.to_string_lossy())?;
        // A scanned page's text is what OCR recognised in it (key_store::ocr), as the reader shows.
        let recognised = match source.file_hash() {
            Some(hash) => self.store.ocr_pages(hash)?,
            None => Vec::new(),
        };
        Ok(key_store::reanchor::with_ocr(pages, &recognised))
    }

    /// `annotation.reanchor`: a source's PDF annotations found again in its current PDF.
    fn reanchor(&self, source_id: &str, ids: Option<Vec<String>>) -> Result<Json, String> {
        let pages = self.pdf_pages(source_id)?;
        let mut upserts = Vec::new();
        let mut approximate = 0;
        let mut missing = Vec::new();
        for payload in self.store.annotations(source_id)? {
            let id = payload["id"].as_str().unwrap_or_default().to_string();
            if ids.as_ref().is_some_and(|ids| !ids.contains(&id)) {
                continue;
            }
            // Only text anchored in a PDF: regions, ink and media keep their places.
            let kind = payload["anchor"]["kind"].as_str().unwrap_or("pdf-text");
            if kind != "pdf-text" || payload["text"].as_str().is_none_or(|t| t.trim().is_empty()) {
                continue;
            }
            match key_store::reanchor::reanchor(&payload, &pages) {
                Some(moved) => {
                    if moved["anchor"]["approximate"] == true {
                        approximate += 1;
                    }
                    upserts.push(moved);
                }
                None => missing.push(id),
            }
        }
        self.store.apply_annotations(source_id, &upserts, &[])?;
        Ok(json!({ "anchored": upserts.len(), "approximate": approximate, "notFound": missing }))
    }

    fn run(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        let palette = palette::Palette(&self.store);
        let answer = |r: Result<Vec<palette::Entry>, String>| r.map(|entries| json!(entries));
        Some(match command {
            "annotations_query" => serde_json::from_value::<key_store::annotations::Query>(args.clone())
                .map_err(|e| e.to_string())
                .and_then(|query| self.store.query_annotations(&query))
                .map(|page| json!(page)),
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
            "annotations_reanchor" => (|| {
                let source: String = arg(args, "sourceId")?;
                let ids: Option<Vec<String>> = arg(args, "ids")?;
                self.reanchor(&source, ids)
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
        let found = run("annotation.query", json!({"colors": [method], "sort": "source"}));
        assert_eq!((found["total"].as_u64(), found["items"][0]["annotation"]["id"].as_str()), (Some(1), Some("a")));
        // The highlight list stays the host's command.
        assert_eq!(run("annotation.highlight.list", json!({"hash": source})), json!({"host": "library_annotations"}));
    }

    #[test]
    fn reanchor_finds_highlights_again_in_the_sources_current_pdf() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let pdf = dir.path().join("paper.pdf");
        std::fs::write(&pdf, b"%PDF").unwrap();
        let source = store.insert_source(serde_json::from_value(json!({"kind":"pdf","title":"T","filePath":pdf.to_string_lossy()})).unwrap()).unwrap().id;
        // The new printing: the quote moved to page 1.
        let text: Service = Arc::new(|method: &str, args: &Json| -> Result<Json, key_plugin::ServiceError> { match method {
            "open" => Ok(json!({"id": "d", "pages": 2})),
            "page" => {
                let page = args["page"].as_u64().unwrap();
                let words = if page == 0 { "Front matter." } else { "Methods: we sample forty sites." };
                Ok(json!({"page": page, "chars": words.chars().enumerate().map(|(i, c)| json!({"value": c.to_string(), "bounds": [i, 0, i + 1, 10]})).collect::<Vec<_>>()}))
            }
            _ => Ok(Json::Null),
        } });
        let plugin = Annotations::new(store.clone(), Some(text));
        store
            .apply_annotations(&source, &[
                json!({"id":"a","text":"we sample forty sites","color":"blue","range":{"start":{"page":4,"index":2},"end":{"page":4,"index":9}}}),
                json!({"id":"b","text":"a sentence that was cut","color":"blue"}),
                json!({"id":"c","text":"","anchor":{"kind":"region","x":0,"y":0,"width":1,"height":1}}),
            ], &[])
            .unwrap();
        let reply = plugin.dispatch("annotations_reanchor", &json!({"sourceId": source})).unwrap().unwrap();
        assert_eq!(reply, json!({"anchored": 1, "approximate": 0, "notFound": ["b"]}));
        let a = store.annotations(&source).unwrap().into_iter().find(|a| a["id"] == "a").unwrap();
        assert_eq!(a["range"], json!({"start":{"page":1,"index":9},"end":{"page":1,"index":29}}));
        assert_eq!(a["anchor"]["pages"][0]["page"], 1);
    }
}
