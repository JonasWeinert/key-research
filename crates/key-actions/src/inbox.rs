//! The Inbox's works outside the library: their states, saving one with where it was found,
//! the selection panel's overview, adding many to the library (and taking an add back) and
//! the works in a source's shape. Each action names its Inbox items or works explicitly and
//! keeps the existing feeds handlers, which run the source move and its journal.
use crate::desktop::{Definition, input};
use crate::files::def;
use serde_json::{Value, json};

input!(State, state, "inbox_state", { works: Vec<Value>, });
input!(Save, save, "inbox_save", { work: Value, origin: Option<Value>, });
input!(Overview, overview, "inbox_selection_overview", { ids: Vec<String>, });
input!(Add, add, "inbox_add", { ids: Vec<String>, collections: Option<Vec<String>>, });
input!(Added, added, "inbox_add_undo", { added: Vec<AddedItem>, });
input!(Works, works, "inbox_works", { ids: Vec<String>, });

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
    let item = json!({"type":"object","properties":{"itemId":s,"sourceId":s},"required":["itemId","sourceId"],"additionalProperties":false});
    let answer = json!({"type":"object","properties":{"state":{"enum":["none","inbox","library"]},"itemId":s,"sourceId":s},"required":["state"]});
    vec![
        def(
            "library.inbox.state",
            "Read works' Inbox states",
            "Say for each explicit work (in the web search result shape) whether the library has it, the Inbox has it or neither, with the item or source id; answers in the works' order.",
            false,
            json!({"works":{"type":"array","items":object}}),
            &["works"],
            json!({"type":"array","items":answer}),
            "inbox_state",
            state,
        ),
        def(
            "library.inbox.save",
            "Save a work to the Inbox",
            "Keep an explicit work (in the web search result shape) as an Inbox item saved by the user, with where it was found (origin). A work the library has is filled in from it instead. Returns where it is now and whether it existed.",
            true,
            json!({"work":object,"origin":{"type":["object","null"]}}),
            &["work"],
            object.clone(),
            "inbox_save",
            save,
        ),
        def(
            "library.inbox.overview",
            "Read an Inbox selection's overview",
            "Summarise explicit Inbox items: types, years, authors, journals, the feeds that found them, how many the library has or possibly has, open access, PDF links and retractions.",
            false,
            json!({"ids":strings}),
            &["ids"],
            object.clone(),
            "inbox_selection_overview",
            overview,
        ),
        def(
            "library.inbox.add",
            "Add Inbox works to the library",
            "Add explicit Inbox items to the library, in the given collections, skipping works the library has. Returns the added items with their new sources and the skipped ones with why.",
            true,
            json!({"ids":strings,"collections":{"type":["array","null"],"items":s}}),
            &["ids"],
            json!({"type":"object","properties":{"added":{"type":"array","items":item},"skipped":{"type":"array"}},"required":["added","skipped"]}),
            "inbox_add",
            add,
        ),
        def(
            "library.inbox.addUndo",
            "Take an Inbox add back",
            "Take back an add of explicit items (as library.inbox.add answered them): their new sources move to the Trash and the items return to the Inbox. Returns how many sources moved.",
            true,
            json!({"added":{"type":"array","items":item}}),
            &["added"],
            json!({"type":"integer","minimum":0}),
            "inbox_add_undo",
            added,
        ),
        def(
            "library.inbox.works",
            "Read Inbox works as sources",
            "The works of explicit Inbox items in a library source's shape, for citations and BibTeX.",
            false,
            json!({"ids":strings}),
            &["ids"],
            json!({"type":"array","items":object}),
            "inbox_works",
            works,
        ),
    ]
}
