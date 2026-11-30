// The links a canvas makes, written to the shared links table on every save of its document.
use key_store::{ItemRef, LinkInput};
use serde_json::Value as Json;
use std::collections::HashMap;

const CANVAS: &str = "canvas";

/// Each card that shows an item links the canvas (at that card) to the item, and each
/// connector between two such cards links the two items.
pub fn canvas_links(canvas_id: &str, doc: &Json) -> Vec<LinkInput> {
    let empty = Vec::new();
    let nodes = doc.get("nodes").and_then(Json::as_array).unwrap_or(&empty);
    let mut items: HashMap<&str, (ItemRef, Option<String>)> = HashMap::new();
    let mut links = Vec::new();
    for node in nodes {
        let (Some(node_id), Some(item)) = (node.get("id").and_then(Json::as_str), node.get("ref")) else { continue };
        let Ok(item) = serde_json::from_value::<ItemRef>(item.clone()) else { continue };
        if item.kind.is_empty() || item.id.is_empty() {
            continue;
        }
        let label = node.get("title").and_then(Json::as_str).map(String::from);
        links.push(LinkInput {
            from: ItemRef::new(CANVAS, canvas_id, Some(&format!("node:{node_id}"))),
            to: item.clone(),
            label: label.clone(),
            context: None,
        });
        items.insert(node_id, (item, label));
    }
    for edge in doc.get("edges").and_then(Json::as_array).unwrap_or(&empty) {
        let end = |side: &str| edge.get(side).and_then(|s| s.get("node")).and_then(Json::as_str).and_then(|n| items.get(n));
        let (Some((from, _)), Some((to, to_label))) = (end("from"), end("to")) else { continue };
        if from == to {
            continue;
        }
        let label = edge.get("label").and_then(Json::as_str).filter(|l| !l.trim().is_empty()).map(String::from);
        links.push(LinkInput { from: from.clone(), to: to.clone(), label: label.clone().or_else(|| to_label.clone()), context: label });
    }
    links
}
