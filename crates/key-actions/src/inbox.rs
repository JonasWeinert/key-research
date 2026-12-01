//! The Inbox's works outside the library: their states, saving one with where it was found,
//! the selection panel's overview, adding many to the library (and taking an add back) and
//! the works in a source's shape, and the Inbox page's own list, triage and counts (its
//! commands were named `feeds_*` while they sat with feeds; those names stay as hidden
//! aliases in the host). Each action names its Inbox items or works explicitly.
use crate::desktop::{Definition, input};
use crate::files::def;
use serde_json::{Value, json};

input!(State, state, "inbox_state", { works: Vec<Value>, });
input!(Save, save, "inbox_save", { work: Value, origin: Option<Value>, });
input!(Overview, overview, "inbox_selection_overview", { ids: Vec<String>, });
input!(Add, add, "inbox_add", { ids: Vec<String>, collections: Option<Vec<String>>, });
input!(Added, added, "inbox_add_undo", { added: Vec<AddedItem>, });
input!(Works, works, "inbox_works", { ids: Vec<String>, });
input!(Items, items, "inbox_items", {
    subscription_id: Option<String>, kind: Option<String>, view: Option<View>,
    #[serde(default)] offset: usize, limit: Option<usize>,
    #[serde(default)] keep: Vec<String>, #[serde(default)] saved_by_you: bool,
});
input!(Set, set, "inbox_set", { ids: Vec<String>, read: Option<bool>, saved: Option<bool>, dismissed: Option<bool>, });
input!(ItemAdded, item_added, "inbox_added", { id: String, source_id: String, });
input!(MarkRead, mark_read, "inbox_mark_read", {
    subscription_id: Option<String>, kind: Option<String>, #[serde(default)] saved_by_you: bool,
});
input!(Counts, counts, "inbox_counts", { since: Option<i64>, });
input!(Purge, purge, "inbox_purge", {});

/// unread | all (not dismissed) | saved | dismissed
#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum View {
    Unread,
    All,
    Saved,
    Dismissed,
}

/// One item an add moved into the library, as `library.inbox.add` answered it.
#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[allow(dead_code)]
pub struct AddedItem {
    pub item_id: String,
    pub source_id: String,
}

pub(crate) fn definitions() -> Vec<Definition> {
    let s = json!({"type":"string"});
    let strings = json!({"type":"array","items":s});
    let object = json!({"type":"object"});
    let nullable_s = json!({"type":["string","null"]});
    let nullable_b = json!({"type":["boolean","null"]});
    let count = json!({"type":"integer","minimum":0});
    let item = json!({"type":"object","properties":{"itemId":s,"sourceId":s},"required":["itemId","sourceId"],"additionalProperties":false});
    let answer = json!({"type":"object","properties":{"state":{"enum":["none","inbox","library"]},"itemId":s,"sourceId":s},"required":["state"]});
    vec![
        def("library.inbox.state", "Read works' Inbox states", "Say for each explicit work (in the web search result shape) whether the library has it, the Inbox has it or neither, with the item or source id; answers in the works' order.", false, json!({"works":{"type":"array","items":object}}), &["works"], json!({"type":"array","items":answer}), "inbox_state", state),
        def("library.inbox.save", "Save a work to the Inbox", "Keep an explicit work (in the web search result shape) as an Inbox item saved by the user, with where it was found (origin). A work the library has is filled in from it instead. Returns where it is now and whether it existed.", true, json!({"work":object,"origin":{"type":["object","null"]}}), &["work"], object.clone(), "inbox_save", save),
        def("library.inbox.overview", "Read an Inbox selection's overview", "Summarise explicit Inbox items: types, years, authors, journals, the feeds that found them, how many the library has or possibly has, open access, PDF links and retractions.", false, json!({"ids":strings}), &["ids"], object.clone(), "inbox_selection_overview", overview),
        def("library.inbox.add", "Add Inbox works to the library", "Add explicit Inbox items to the library, in the given collections, skipping works the library has. Returns the added items with their new sources and the skipped ones with why.", true, json!({"ids":strings,"collections":{"type":["array","null"],"items":s}}), &["ids"], json!({"type":"object","properties":{"added":{"type":"array","items":item},"skipped":{"type":"array"}},"required":["added","skipped"]}), "inbox_add", add),
        def("library.inbox.addUndo", "Take an Inbox add back", "Take back an add of explicit items (as library.inbox.add answered them): their new sources move to the Trash and the items return to the Inbox. Returns how many sources moved.", true, json!({"added":{"type":"array","items":item}}), &["added"], json!({"type":"integer","minimum":0}), "inbox_add_undo", added),
        def("library.inbox.works", "Read Inbox works as sources", "The works of explicit Inbox items in a library source's shape, for citations and BibTeX.", false, json!({"ids":strings}), &["ids"], json!({"type":"array","items":object}), "inbox_works", works),
        def("library.inbox.items", "List Inbox items", "A page of Inbox items, newest first, each with its work, whether it is read, saved, dismissed or in the library, and what delivered it or where the user saved it from. Narrow by view, by a sender (a feed or alert, subscriptionId), by a sender's kind or to what the user saved; keep lists items read while shown so they stay in the unread view.", false, json!({"subscriptionId":nullable_s,"kind":nullable_s,"view":{"enum":["unread","all","saved","dismissed"]},"offset":count,"limit":{"type":["integer","null"],"minimum":1,"maximum":500},"keep":strings,"savedByYou":{"type":"boolean"}}), &[], json!({"type":"object","properties":{"items":{"type":"array","items":object},"total":count,"nextOffset":{"type":["integer","null"]},"unread":count,"saved":count},"required":["items","total","unread","saved"]}), "inbox_items", items),
        def("library.inbox.set", "Triage Inbox items", "Mark explicit Inbox items read or unread, saved for later or not, dismissed or back. Dismissing reads an item too. Returns how many changed.", true, json!({"ids":strings,"read":nullable_b,"saved":nullable_b,"dismissed":nullable_b}), &["ids"], count.clone(), "inbox_set", set),
        def("library.inbox.added", "Record an Inbox item added to the library", "An explicit Inbox item became an explicit library source: the item is read and remembers it, and the source goes on the reading list unless the user already gave it a status.", true, json!({"id":s,"sourceId":s}), &["id", "sourceId"], json!({"type":"boolean"}), "inbox_added", item_added),
        def("library.inbox.markRead", "Mark the Inbox read", "Mark every unread Inbox item read, or those of one sender, one sender's kind or what the user saved. Returns how many.", true, json!({"subscriptionId":nullable_s,"kind":nullable_s,"savedByYou":{"type":"boolean"}}), &[], count.clone(), "inbox_mark_read", mark_read),
        def("library.inbox.counts", "Count the Inbox's unread items", "The Inbox's unread items, those found since a time (milliseconds; the new ones since it was last looked at), how many senders deliver into it and when the latest item came.", false, json!({"since":{"type":["integer","null"]}}), &[], json!({"type":"object","properties":{"unread":count,"fresh":count,"subscriptions":count,"latest":{"type":["integer","null"]}},"required":["unread","fresh"]}), "inbox_counts", counts),
        def("library.inbox.purge", "Remove old Inbox items", "Remove the Inbox items its retention no longer keeps (unread, read and dismissed items past their days); saved items, works the user saved and added items stay. The library runs it as its daily job. Returns how many went.", true, json!({}), &[], count.clone(), "inbox_purge", purge),
    ]
}
