//! The links a canvas's cards and connectors make, on a real store (moved from key-store's
//! tests.rs with the links' code): rewritten by every save of the document, kept by a rename,
//! dropped with the canvas and mended when it comes back.
use key_canvas::Canvases;
use key_store::{ItemRef, LinkInput, SourceInput, Store};
use serde_json::{Value as Json, json};

fn input(value: Json) -> SourceInput {
    serde_json::from_value(value).unwrap()
}

fn link(from: ItemRef, to: ItemRef, label: &str) -> LinkInput {
    LinkInput { from, to, label: Some(label.into()), context: Some(format!("about {label}")) }
}

#[test]
fn canvases_link_their_cards_and_connectors() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let canvases = Canvases::new(store.clone());
    let paper = store.insert_source(input(json!({"kind": "pdf", "title": "Paper"}))).unwrap();
    let note = store.save_note(None, None, "Idea", "", None).unwrap();
    let doc = json!({
        "nodes": [
            {"id": "a", "type": "item", "ref": {"kind": "source", "id": paper.id}, "title": "Paper"},
            {"id": "b", "type": "item", "ref": {"kind": "note", "id": note.id}},
            {"id": "t", "type": "text", "text": "free text"}
        ],
        "edges": [
            {"id": "e1", "from": {"node": "a"}, "to": {"node": "b"}, "label": "supports"},
            {"id": "e2", "from": {"node": "t"}, "to": {"node": "b"}}
        ]
    });
    let canvas = canvases.save(None, Some("Board"), Some(&doc)).unwrap();
    assert_eq!(store.canvases().unwrap()[0].title, "Board");
    assert_eq!(store.canvas(&canvas.id).unwrap().unwrap().doc["nodes"][2]["text"], json!("free text"));

    let back = store.item_links("note", &note.id).unwrap().backlinks;
    let mut seen: Vec<(String, Option<String>)> = back.iter().map(|l| (l.from.title.clone(), l.via.as_ref().map(|v| v.title.clone()))).collect();
    seen.sort();
    assert_eq!(seen, vec![("Board".into(), None), ("Paper".into(), Some("Board".into()))]);
    assert_eq!(back.iter().find(|l| l.via.is_some()).unwrap().context.as_deref(), Some("supports"));
    assert_eq!(back.iter().find(|l| l.via.is_none()).unwrap().from.anchor.as_deref(), Some("node:b"));

    // Renaming keeps the doc; removing the connector removes its link.
    canvases.save(Some(&canvas.id), Some("Board 2"), None).unwrap();
    assert_eq!(store.item_links("note", &note.id).unwrap().backlinks.len(), 2);
    let mut doc = doc;
    doc["edges"] = json!([]);
    canvases.save(Some(&canvas.id), None, Some(&doc)).unwrap();
    let back = store.item_links("note", &note.id).unwrap().backlinks;
    assert_eq!(back.len(), 1);
    assert_eq!(back[0].from.title, "Board 2");

    // A note linking to the canvas sees it broken once the canvas is deleted, mended if it returns.
    store.replace_note_links(&note.id, note.updated_at, &[link(ItemRef::new("note", &note.id, None), ItemRef::new("canvas", &canvas.id, None), "board")]).unwrap();
    store.delete_canvas(&canvas.id).unwrap();
    assert!(store.item_links("note", &note.id).unwrap().backlinks.is_empty());
    assert!(store.item_links("note", &note.id).unwrap().outgoing[0].broken);
    canvases.save(Some(&canvas.id), Some("Board 2"), Some(&doc)).unwrap();
    assert!(!store.item_links("note", &note.id).unwrap().outgoing[0].broken);
}

