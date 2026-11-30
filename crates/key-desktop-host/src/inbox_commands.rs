// The Inbox's own commands (the library's): works saved to it, their states, the selection
// panel's overview and adds, and the item list the Inbox page reads and triages. The items
// live in the workspace store (key-store feeds.rs, inbox_selection.rs); feeds (org.key.feeds,
// plugins/org.key.feeds) is one of the things that fill it. These keep working while feeds is
// turned off.
use crate::ipc::{Output, arg, json_output};
use key_store::{Store, feeds::ItemQuery};
use serde_json::{Value as Json, json};

/// The Inbox's commands handled here (the `inbox_*` prefix and these item commands).
pub const ITEM_COMMANDS: &[&str] = &["feeds_items", "feeds_set", "feeds_added", "feeds_mark_read", "feeds_counts"];

pub fn answers(command: &str) -> bool {
    command.starts_with("inbox_") || ITEM_COMMANDS.contains(&command)
}

pub fn dispatch(store: &Store, command: &str, args: &Json) -> Option<Result<Output, String>> {
    let query = || serde_json::from_value::<ItemQuery>(args.clone()).map_err(|e| e.to_string());
    let result = match command {
        // "Add to Inbox" for a work not in the library, wherever it is shown.
        "inbox_save" => (|| {
            let work: Json = arg(args, "work")?;
            let origin: Option<Json> = arg(args, "origin")?;
            // Through the source move (key-store ingest.rs): a work the library has is filled in
            // from it; one it does not is kept with its whole record.
            let candidate = key_store::ingest::work_candidate(&work);
            let request = key_store::ingest::IngestRequest {
                candidate,
                origin: origin.unwrap_or_else(|| json!({})),
                target: key_store::ingest::Target { to: Some("inbox".into()), ..Default::default() },
                matching: None,
                inbox_work: Some(work),
            };
            json_output(store.ingest(&request)?)
        })(),
        "inbox_state" => arg::<Vec<Json>>(args, "works").and_then(|works| json_output(store.inbox_states(&works)?)),
        // The Inbox's selection panel (key_store::inbox_selection): the overview of works not in
        // the library yet, adding them in batches (skipping what the library has), taking an
        // add back, and the works in a source's shape for citations and BibTeX.
        "inbox_selection_overview" => arg::<Vec<String>>(args, "ids").and_then(|ids| json_output(store.inbox_selection_overview(&ids)?)),
        "inbox_add" => (|| {
            let ids: Vec<String> = arg(args, "ids")?;
            let collections: Vec<String> = arg::<Option<Vec<String>>>(args, "collections")?.unwrap_or_default();
            json_output(store.add_inbox_items(&ids, &collections)?)
        })(),
        "inbox_add_undo" => arg::<Vec<key_store::inbox_selection::AddedItem>>(args, "added").and_then(|added| json_output(store.undo_inbox_add(&added)?)),
        "inbox_works" => arg::<Vec<String>>(args, "ids").and_then(|ids| json_output(store.inbox_works(&ids)?)),
        "feeds_items" => query().and_then(|q| json_output(store.feed_items(&q)?)),
        "feeds_set" => (|| {
            let ids: Vec<String> = arg(args, "ids")?;
            json_output(store.set_feed_items(&ids, arg(args, "read")?, arg(args, "saved")?, arg(args, "dismissed")?)?)
        })(),
        // An item added to the library: it remembers the source, which goes on the reading
        // list ("To read") unless the user already gave it a status.
        "feeds_added" => (|| {
            let id: String = arg(args, "id")?;
            let source_id: String = arg(args, "sourceId")?;
            store.feed_item_added(&id, &source_id)?;
            let reading = store.reading(&source_id)?;
            if !reading.manual && reading.status == "unread" && reading.opened_at.is_none() {
                store.set_reading_status(std::slice::from_ref(&source_id), Some("unread"))?;
            }
            json_output(true)
        })(),
        "feeds_mark_read" => query().and_then(|q| json_output(store.mark_feed_read(&q)?)),
        "feeds_counts" => arg::<Option<i64>>(args, "since").and_then(|since| json_output(store.feed_counts(since)?)),
        _ => return None,
    };
    Some(result)
}
