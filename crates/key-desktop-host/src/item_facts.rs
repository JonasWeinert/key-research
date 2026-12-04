// Item-level facts (K6, docs/architecture/kernel-api.md "Events"): the store's change log
// (`source_input_changes`, key-store's changes.rs) as the kernel's `item.created` (with
// `item.kind`), `item.updated`, `item.deleted`, `item.trashed`, `file.attached`,
// `file.detached`, `note.saved`, `collection.changed`, `tag.changed` and `reading.event`.
// A thread follows the host's change generation, so it reads only what was committed, sends
// the facts to main as one `item-facts` event (the kernel journals them) and acknowledges.
// Annotations are not named here: their commands already make `annotation.changed`.
use key_store::Store;
use key_store::changes::Change;
use serde_json::{Value, json};
use std::collections::BTreeMap;

/// The change log's consumer the facts follow.
pub const CONSUMER: &str = "kernel.facts";
/// Changes read at a time; one event per batch.
const BATCH: usize = 256;

/// The facts a batch of changes makes, in order. Metadata changes of one source become one
/// `item.updated` naming its fields.
pub fn facts_of(store: &Store, changes: &[Change]) -> Vec<Value> {
    let mut out = Vec::new();
    let mut updated: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut order: Vec<String> = Vec::new();
    for change in changes {
        let id = change.source_id.as_str();
        let source = || store.source(id).ok().flatten();
        let fact = |name: &str, extra: Value| {
            let mut data = json!({"itemId": id});
            if let (Value::Object(d), Value::Object(e)) = (&mut data, extra) {
                d.extend(e);
            }
            json!({"name": name, "data": data})
        };
        match change.kind.as_str() {
            "added" => out.push(fact("item.created", json!({"item.kind": source().map(|s| s.kind).unwrap_or_default()}))),
            "removed" => out.push(fact("item.deleted", json!({}))),
            "trashed" => {
                let trashed = source().is_some_and(|s| s.trashed_at.is_some());
                out.push(if trashed { fact("item.trashed", json!({})) } else { fact("item.updated", json!({"fields": ["trashed"]})) });
            }
            "files" => out.push(if source().and_then(|s| s.file_path()).is_some() { fact("file.attached", json!({})) } else { fact("file.detached", json!({})) }),
            "notes" => out.push(fact("note.saved", json!({}))),
            "collections" => out.push(fact("collection.changed", json!({}))),
            "tags" => out.push(fact("tag.changed", json!({}))),
            "reading" => out.push(fact("reading.event", json!({}))),
            "highlights" => {}
            field => {
                let fields = updated.entry(id.to_string()).or_default();
                if fields.is_empty() {
                    order.push(id.to_string());
                }
                if !fields.iter().any(|f| f == field) {
                    fields.push(field.to_string());
                }
            }
        }
    }
    for id in order {
        let fields = updated.remove(&id).unwrap_or_default();
        out.push(json!({"name": "item.updated", "data": {"itemId": id, "fields": fields}}));
    }
    out
}

/// Sends what was committed since the last call; true when the log had nothing new.
pub fn publish(store: &Store, emit: &dyn Fn(Value) -> bool) -> Result<bool, String> {
    let changes = store.changes_since(CONSUMER, BATCH).map_err(|e| e.to_string())?;
    let Some(last) = changes.last().map(|c| c.seq) else { return Ok(true) };
    let facts = facts_of(store, &changes);
    if !facts.is_empty() && !emit(json!({"facts": facts})) {
        return Err("Main is not listening".into());
    }
    store.changes_ack(CONSUMER, last).map_err(|e| e.to_string())?;
    Ok(changes.len() < BATCH)
}

/// Follows the host's change generation for as long as the host runs.
pub fn start(store: Store) {
    let _ = std::thread::Builder::new().name("key-item-facts".into()).spawn(move || {
        key_store::priority::set_thread_class(key_store::priority::Class::Background);
        let mut seen = 0;
        loop {
            seen = crate::events::wait_for_change(seen);
            loop {
                match publish(&store, &|facts| crate::events::emit("item-facts", facts)) {
                    Ok(true) => break,
                    Ok(false) => continue,
                    Err(error) => {
                        eprintln!("Key: item facts: {error}");
                        break;
                    }
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_change_log_becomes_item_facts() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        // A new consumer starts at the latest change: register it first.
        assert!(publish(&store, &|_| true).unwrap());
        let input: key_store::SourceInput = serde_json::from_value(json!({"kind": "reference", "title": "A paper"})).unwrap();
        let source = store.insert_source(input).unwrap();
        store.update_source(&source.id, serde_json::from_value::<serde_json::Map<String, Value>>(json!({"title": "Another", "year": 2024, "tags": ["t"]})).as_ref().unwrap()).unwrap();
        let sent = std::cell::RefCell::new(Vec::new());
        assert!(publish(&store, &|v| { sent.borrow_mut().push(v); true }).unwrap());
        let facts = sent.borrow()[0]["facts"].as_array().unwrap().clone();
        assert_eq!(facts[0]["name"], "item.created");
        assert_eq!(facts[0]["data"]["itemId"], source.id.as_str());
        assert_eq!(facts[0]["data"]["item.kind"], "reference");
        assert!(facts.iter().any(|f| f["name"] == "tag.changed"));
        let updated = facts.iter().find(|f| f["name"] == "item.updated").unwrap();
        assert!(updated["data"]["fields"].as_array().unwrap().contains(&json!("title")), "{facts:?}");
        // Acknowledged: nothing is sent twice.
        assert!(publish(&store, &|_| panic!("sent again")).unwrap());
    }
}
