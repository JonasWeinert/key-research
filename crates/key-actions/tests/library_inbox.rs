mod common;
use common::{exact, rejected};
use serde_json::json;

#[test]
fn inbox_find_and_lookup_actions_prepare_exact_existing_commands() {
    let work = json!({"title":"Attention","doi":"10.7/long","authors":["A B"],"landingUrl":null});
    exact(&[
        ("library.inbox.state", "inbox_state", json!({"works":[work]})),
        ("library.inbox.state", "inbox_state", json!({"works":[]})),
        ("library.inbox.save", "inbox_save", json!({"work":work,"origin":{"kind":"reader","label":"a cited work","sourceId":null}})),
        ("library.inbox.save", "inbox_save", json!({"work":work})),
        ("library.inbox.save", "inbox_save", json!({"work":work,"origin":null})),
        ("library.inbox.overview", "inbox_selection_overview", json!({"ids":["i1","i2"]})),
        ("library.inbox.add", "inbox_add", json!({"ids":["i1"],"collections":["c"]})),
        ("library.inbox.add", "inbox_add", json!({"ids":["i1"],"collections":[]})),
        ("library.inbox.add", "inbox_add", json!({"ids":["i1"]})),
        ("library.inbox.addUndo", "inbox_add_undo", json!({"added":[{"itemId":"i1","sourceId":"s1"}]})),
        ("library.inbox.works", "inbox_works", json!({"ids":["i1"]})),
        // The Inbox page's own calls, as it makes them.
        ("library.inbox.items", "inbox_items", json!({"view":"unread","subscriptionId":null,"kind":null,"savedByYou":false,"limit":100,"keep":["i1"]})),
        ("library.inbox.items", "inbox_items", json!({"view":"all","subscriptionId":"s1","kind":"rss","savedByYou":true,"limit":100,"keep":[],"offset":100})),
        ("library.inbox.items", "inbox_items", json!({})),
        ("library.inbox.set", "inbox_set", json!({"ids":["i1","i2"],"read":true})),
        ("library.inbox.set", "inbox_set", json!({"ids":["i1"],"saved":false,"dismissed":null})),
        ("library.inbox.added", "inbox_added", json!({"id":"i1","sourceId":"s1"})),
        ("library.inbox.markRead", "inbox_mark_read", json!({"subscriptionId":null,"kind":null,"savedByYou":false})),
        ("library.inbox.markRead", "inbox_mark_read", json!({})),
        ("library.inbox.counts", "inbox_counts", json!({"since":1764500000000_i64})),
        ("library.inbox.counts", "inbox_counts", json!({})),
        ("library.inbox.purge", "inbox_purge", json!({})),
        ("library.scholarly.lookup", "scholarly_lookup_resource", json!({"resource":"10.7/long"})),
    ]);
}

#[test]
fn inbox_find_and_lookup_actions_reject_open_inputs() {
    rejected(&[
        ("library.inbox.state", json!({})),
        ("library.inbox.state", json!({"works":{"title":"x"}})),
        ("library.inbox.save", json!({"origin":{}})),
        ("library.inbox.save", json!({"work":{},"from":"x"})),
        ("library.inbox.overview", json!({"ids":"i1"})),
        ("library.inbox.add", json!({"ids":["i1"],"collections":"c"})),
        ("library.inbox.add", json!({"ids":["i1"],"$priority":"background"})),
        ("library.inbox.addUndo", json!({"added":[{"itemId":"i1"}]})),
        ("library.inbox.addUndo", json!({"added":[{"itemId":"i1","sourceId":"s1","extra":1}]})),
        ("library.inbox.works", json!({})),
        ("library.inbox.items", json!({"view":"new"})),
        ("library.inbox.items", json!({"keep":null})),
        ("library.inbox.items", json!({"query":"x"})),
        ("library.inbox.set", json!({"read":true})),
        ("library.inbox.set", json!({"ids":["i1"],"read":"yes"})),
        ("library.inbox.added", json!({"id":"i1"})),
        ("library.inbox.markRead", json!({"view":"unread"})),
        ("library.inbox.counts", json!({"since":"today"})),
        ("library.inbox.purge", json!({"days":1})),
        ("library.scholarly.lookup", json!({})),
        ("library.scholarly.lookup", json!({"resource":"x","$priority":"background"})),
    ]);
    for name in ["library.inbox.state", "library.scholarly.lookup"] {
        assert!(key_actions::prepare(name, json!({"workspaceId":"all"})).is_err(), "{name}");
    }
}
