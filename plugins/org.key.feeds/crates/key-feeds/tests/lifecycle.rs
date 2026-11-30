//! Turning org.key.feeds off and on again (docs/architecture/plugin-packages.md, "Disabling"):
//! the kernel refuses its actions and drops its scheduled job, the workspace host stops its
//! instance and refuses its commands, everything else keeps working, its data stays, and
//! turning it on restores all of it.
use key_kernel::policy::{Call, Verdict};
use key_kernel::{Audit, Caller, Kernel, PluginState, Registry, Route};
use key_plugin::{Host, Plugins};
use key_feeds::subscriptions::{SubscriptionInput, Subscriptions};
use key_store::Store;
use serde_json::{Value, json};
use std::path::PathBuf;

fn kernel() -> Kernel {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../first-party");
    let registry = Registry::load_dir(&dir).unwrap();
    assert!(registry.issues.is_empty(), "{:?}", registry.issues);
    assert!(registry.manifest("org.key.feeds").is_some(), "the package's manifest sits beside the first-party ones");
    Kernel::new(registry, Audit::memory(), None)
}

fn decide(k: &mut Kernel, action: &str, params: Value) -> (Option<Route>, Option<String>, String) {
    let call: Call = serde_json::from_value(json!({"caller": Caller::Ui { window_id: 1 }, "action": action, "params": params})).unwrap();
    let d = k.decide(call);
    let verdict = match d.verdict {
        Verdict::Refuse { code, .. } => code,
        Verdict::Confirm { .. } => "confirm".into(),
        Verdict::Allow => "allow".into(),
    };
    (d.route, d.owner, verdict)
}

/// Whether the ledger holds feeds' `poll` job (the activity monitor's rows list each job).
fn poll_job(k: &Kernel) -> bool {
    let activity = serde_json::to_value(k.scheduler.activity(0)).unwrap();
    let rows = activity["rows"].as_array().cloned().unwrap_or_default();
    rows.iter().any(|r| r["plugin"] == "org.key.feeds" && r["jobs"].as_array().is_some_and(|jobs| jobs.iter().any(|j| j["id"] == "poll")))
}

#[test]
fn the_kernel_refuses_feeds_and_drops_its_job_while_it_is_off() {
    let mut k = kernel();
    let w = json!({"workspaceId": "w1"});
    assert_eq!(decide(&mut k, "feeds.subscription.list", w.clone()), (Some(Route::Desktop), Some("org.key.feeds".into()), "allow".into()));
    assert!(poll_job(&k), "the manifest's poll job is on the ledger");

    k.disable("org.key.feeds").unwrap();
    assert_eq!(k.registry.state("org.key.feeds"), Some(PluginState::Disabled));
    for action in ["feeds.subscription.list", "feeds.subscribe", "feeds.poll", "feeds.refresh"] {
        assert_eq!(decide(&mut k, action, w.clone()).2, "plugin_disabled", "{action}");
    }
    assert!(k.scheduler.account("org.key.feeds").is_none(), "no job is woken for it");
    // The rest of the app: the Inbox's own actions and the library still run.
    assert_eq!(decide(&mut k, "library.inbox.state", json!({"workspaceId": "w1", "works": []})).2, "allow");
    for (action, params) in [("library.inbox.items", json!({"view": "unread"})), ("library.inbox.counts", json!({"since": 1})), ("library.inbox.set", json!({"ids": ["i"], "read": true}))] {
        let mut params = params;
        params["workspaceId"] = json!("w1");
        assert_eq!(decide(&mut k, action, params), (Some(Route::Desktop), Some("org.key.library".into()), "allow".into()), "{action}");
    }
    assert_eq!(decide(&mut k, "library.summary.get", w.clone()).2, "allow");

    k.enable("org.key.feeds").unwrap();
    assert_eq!(decide(&mut k, "feeds.subscription.list", w).2, "allow");
    assert!(poll_job(&k));
}

#[test]
fn the_host_stops_feeds_refuses_its_commands_and_keeps_its_data() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let followed = store.save_feed_subscription(&SubscriptionInput { kind: "rss".into(), title: Some("Journal".into()), config: json!({"url": "https://journal.example.org/rss.xml"}).as_object().cloned(), paused: Some(true), ..Default::default() }).unwrap();
    let plugins = Plugins::new(vec![key_feeds::plugin()], Host::new(store.clone()));
    let list = |plugins: &Plugins| plugins.dispatch("feeds_subscriptions", &json!({})).unwrap();
    assert_eq!(list(&plugins).unwrap()[0]["id"], followed.id);
    let poll = plugins.prepare("feeds.poll", json!({"workspaceId": "w1"})).unwrap().unwrap();
    assert_eq!(poll.command, "feeds_poll");
    assert_eq!(plugins.dispatch(poll.command, &poll.args).unwrap().unwrap()["checked"], 0, "a paused subscription is not due");

    plugins.set_disabled(&["org.key.feeds".into()]);
    assert_eq!(list(&plugins), Err("Feeds is turned off in Settings › Plugins".into()));
    assert!(plugins.dispatch("feeds_poll", &json!({})).unwrap().is_err());
    assert!(plugins.prepare("feeds.subscribe", json!({"workspaceId": "w1", "kind": "rss"})).unwrap().is_err());
    for command in ["inbox_items", "inbox_counts", "feeds_items"] {
        assert!(plugins.dispatch(command, &json!({})).is_none(), "the Inbox's own commands are not the plugin's: {command}");
    }
    assert_eq!(store.feed_subscriptions().unwrap().len(), 1, "its data stays, dormant");

    plugins.set_disabled(&[]);
    assert_eq!(list(&plugins).unwrap()[0]["title"], "Journal");
}
