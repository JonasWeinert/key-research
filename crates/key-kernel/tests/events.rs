//! K6: the event bus (facts with cursors, replay, exactly-once, declared filters, live events)
//! and hooks (waterfall and serial order, before-only sandboxed listeners, first-party
//! wrapping, sealed seams, audit), over Key's real first-party manifests.
use key_kernel::bus::{Bus, Draft, Filter, check_live};
use key_kernel::facts::{command_notices, fact_of_channel, host_notices};
use key_kernel::host::{Host, read_frame, write_frame};
use key_kernel::policy::{Call, Verdict};
use key_kernel::{Audit, Caller, Effect, HookResult, Kernel, LocalListener, Outcome, PluginState, Registry};
use key_plugin_api::{Manifest, When};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::io::Cursor;
use std::path::PathBuf;
use std::sync::Arc;

fn plugins_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../plugins/first-party")
}

fn first_party() -> Vec<Manifest> {
    let registry = Registry::load_dir(&plugins_dir()).unwrap();
    registry.order().iter().map(|id| registry.manifest(id).unwrap().clone()).collect()
}

fn user(id: &str, runtime: Value, extra: Value) -> Manifest {
    let mut m = json!({
        "manifestVersion": 1, "id": id, "name": id, "version": "1.0.0",
        "publisher": {"id": "org.example", "name": "Example"}, "description": "Test plugin.", "license": "MIT",
        "layer": "user", "keyApi": "^0.1", "runtime": runtime
    });
    m.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
    let m: Manifest = serde_json::from_value(m).unwrap();
    m.validate().unwrap();
    m
}

fn wasm() -> Value {
    json!({"kind": "wasm", "component": "x.wasm", "world": "key:plugin/plugin@0.1.0"})
}

/// A sandboxed plugin that hears new sources with a DOI, and rewrites exports.
fn watcher() -> Manifest {
    user("org.example.watch", wasm(), json!({
        "permissions": [
            {"permission": {"kind": "itemsRead", "kinds": ["source"]}, "reason": "Reads sources."},
            {"permission": {"kind": "intercept", "hooks": ["export.write", "action.run", "item.delete"]}, "reason": "Adds a status."}
        ],
        "hooks": [
            {"hook": "export.write", "mode": "waterfall", "priority": 10},
            {"hook": "item.delete", "mode": "serial"}
        ],
        "events": [{"event": "item.created", "when": "item.kind == 'source' && item.hasDoi"}]
    }))
}

/// A second sandboxed plugin on the same hooks, lower priority, and a family subscription.
fn second() -> Manifest {
    user("org.example.second", json!({"kind": "jsWorker", "entry": "main.js"}), json!({
        "permissions": [
            {"permission": {"kind": "itemsRead", "kinds": ["source"]}, "reason": "Reads sources."},
            {"permission": {"kind": "intercept", "hooks": ["export.write", "item.delete"]}, "reason": "Adds a field."}
        ],
        "hooks": [
            {"hook": "export.write", "mode": "waterfall", "priority": -5},
            {"hook": "item.delete", "mode": "serial", "priority": -5}
        ],
        "events": [{"event": "item.*", "batchMs": 60000}]
    }))
}

fn kernel(extra: Vec<Manifest>) -> Kernel {
    let mut all = first_party();
    all.extend(extra);
    Kernel::new(Registry::from_manifests(all), Audit::memory(), None)
}

fn cx(pairs: &[(&str, Value)]) -> BTreeMap<String, Value> {
    pairs.iter().map(|(k, v)| (k.to_string(), v.clone())).collect()
}

fn fact(name: &str, context: BTreeMap<String, Value>) -> Draft {
    let mut d = Draft::new(name, Some("w1"), Value::Null);
    d.context = context;
    d
}

#[test]
fn facts_carry_cursors_and_each_reader_gets_each_fact_once() {
    let mut bus = Bus::memory();
    bus.subscribe("main:a", vec![], false, None);
    bus.subscribe("main:b", vec![Filter { event: "note.changed".into(), when: None, batch_ms: None }], false, None);
    let seqs: Vec<u64> = ["library.changed", "note.changed", "library.changed"].iter().map(|n| bus.append(Draft::new(n, Some("w1"), Value::Null), "main").0.seq).collect();
    assert_eq!(seqs, [1, 2, 3], "cursors are strictly increasing");
    let a = bus.read("main:a", 100, false).unwrap();
    assert_eq!(a.events.iter().map(|f| f.seq).collect::<Vec<_>>(), [1, 2, 3]);
    assert_eq!(a.cursor, 3);
    assert!(bus.read("main:a", 100, false).unwrap().events.is_empty(), "handed out once");
    let b = bus.read("main:b", 100, false).unwrap();
    assert_eq!(b.events.iter().map(|f| f.name.as_str()).collect::<Vec<_>>(), ["note.changed"]);
    assert_eq!(b.cursor, 3, "the cursor passes facts the filter skipped");
    // Without an acknowledgement, a redelivery starts again after the last acknowledged cursor.
    assert_eq!(bus.read("main:a", 100, true).unwrap().events.len(), 3);
    assert_eq!(bus.ack("main:a", 2).unwrap(), 2);
    assert_eq!(bus.ack("main:a", 1).unwrap(), 2, "a cursor never moves back; acks are idempotent");
    assert!(bus.ack("main:a", 9).is_err());
    assert_eq!(bus.read("main:a", 100, true).unwrap().events.iter().map(|f| f.seq).collect::<Vec<_>>(), [3]);
    // Batches respect the limit and say when more wait.
    let mut c = Bus::memory();
    c.subscribe("main:c", vec![], false, Some(0));
    for _ in 0..5 {
        c.append(Draft::new("library.changed", None, Value::Null), "main");
    }
    let first = c.read("main:c", 2, false).unwrap();
    assert_eq!((first.events.len(), first.cursor, first.more), (2, 2, true));
}

#[test]
fn a_restart_replays_from_the_acknowledged_cursor() {
    let dir = tempfile::tempdir().unwrap();
    {
        let mut bus = Bus::open(dir.path().into(), 0).unwrap();
        bus.subscribe("main:sse", vec![], false, None);
        for n in 0..4 {
            bus.append(Draft::new("library.changed", Some("w1"), json!({"n": n})), "main");
        }
        let batch = bus.read("main:sse", 100, false).unwrap();
        assert_eq!(batch.events.len(), 4);
        bus.ack("main:sse", 2).unwrap();
        bus.flush();
    }
    let mut bus = Bus::open(dir.path().into(), 0).unwrap();
    assert_eq!(bus.last_seq(), 4, "the journal continues its sequence");
    assert_eq!(bus.cursor("main:sse"), Some(2));
    bus.subscribe("main:sse", vec![], false, None);
    let again = bus.read("main:sse", 100, false).unwrap();
    assert_eq!(again.events.iter().map(|f| f.data["n"].as_i64().unwrap()).collect::<Vec<_>>(), [2, 3], "unacknowledged facts come again");
    assert_eq!(bus.append(Draft::new("library.changed", None, Value::Null), "main").0.seq, 5);
    // A stream holding its own cursor resumes, filtered.
    let filters = [Filter { event: "library.*".into(), when: Some(When("n >= 3".into())), batch_ms: None }];
    assert_eq!(bus.replay(0, &filters, 100).unwrap().events.len(), 1);
}

#[test]
fn replay_past_the_kept_window_is_refused() {
    let mut bus = Bus::memory();
    bus.subscribe("main:slow", vec![], false, Some(0));
    for _ in 0..(key_kernel::bus::RING + 3) {
        bus.append(Draft::new("library.changed", None, Value::Null), "main");
    }
    assert!(bus.read("main:slow", 10, false).is_err(), "the reader must query current state again");
    assert!(bus.replay(0, &[], 10).is_err());
    assert!(bus.replay(bus.oldest(), &[], 10).is_ok());
}

#[test]
fn declared_filters_wake_only_plugins_whose_when_matches() {
    let mut k = kernel(vec![watcher(), second()]);
    k.enable("org.example.watch").unwrap();
    k.enable("org.example.second").unwrap();
    // Third-party plugins hear a workspace's facts once the person allowed them there (Q13).
    k.grant_workspace("org.example.watch", Some("w1"), true).unwrap();
    k.grant_workspace("org.example.second", Some("w1"), true).unwrap();
    k.take_events();
    assert_eq!(k.registry.state("org.example.watch"), Some(PluginState::Enabled));
    // A note: the watcher's when-condition fails; the family subscriber wakes.
    let note = k.publish(fact("item.created", cx(&[("item.kind", json!("note"))])), "main");
    assert_eq!(k.registry.state("org.example.watch"), Some(PluginState::Enabled), "not woken for notes");
    assert_eq!(k.registry.state("org.example.second"), Some(PluginState::Active));
    let wakes: Vec<Value> = k.take_events().into_iter().filter(|e| e.name == "events.wake").map(|e| e.payload).collect();
    assert_eq!(wakes, [json!({"plugin": "org.example.second", "event": "item.created", "cursor": note.seq})]);
    // A source with a DOI wakes the watcher; the family subscriber is inside its batch window.
    let source = k.publish(fact("item.created", cx(&[("item.kind", json!("source")), ("item.hasDoi", json!(true))])), "main");
    assert_eq!(k.registry.state("org.example.watch"), Some(PluginState::Active));
    let wakes: Vec<String> = k.take_events().into_iter().filter(|e| e.name == "events.wake").map(|e| e.payload["plugin"].as_str().unwrap().into()).collect();
    assert_eq!(wakes, ["org.example.watch"], "batched subscribers are not woken twice in their window");
    // Reading as the plugin returns only what its filter takes.
    let batch = k.bus.read("org.example.watch", 100, false).unwrap();
    assert_eq!(batch.events.iter().map(|f| f.seq).collect::<Vec<_>>(), [source.seq]);
    // Other families never match; turning the plugin off removes its filters but keeps its cursor.
    assert!(!Filter { event: "item.*".into(), when: None, batch_ms: None }.matches(&k.publish(fact("itemx.created", BTreeMap::new()), "main")));
    k.bus.ack("org.example.watch", batch.cursor).unwrap();
    k.disable("org.example.watch").unwrap();
    k.publish(fact("item.created", cx(&[("item.kind", json!("source")), ("item.hasDoi", json!(true))])), "main");
    assert_eq!(k.registry.state("org.example.watch"), Some(PluginState::Disabled));
    assert_eq!(k.bus.cursor("org.example.watch"), Some(batch.cursor));
}

#[test]
fn lifecycle_changes_are_facts_and_live_events_are_not() {
    let mut k = kernel(vec![]);
    let before = k.bus.last_seq();
    assert_eq!(before, 0, "start-up is not journaled");
    k.disable("org.key.feeds").unwrap();
    let batch = k.bus.replay(before, &[Filter { event: "plugin.stateChanged".into(), when: Some(When("state == 'disabled'".into())), batch_ms: None }], 10).unwrap();
    assert_eq!(batch.events[0].data, json!({"id": "org.key.feeds", "state": "disabled"}));
    assert!(k.is_fact("history.changed") && k.is_fact("item.created") && k.is_fact("org.key.feeds.polled"));
    assert!(!k.is_fact("agent-event") && !k.is_fact("ui.context.changed"));
    assert!(check_live("ui.context.changed", k.is_fact("ui.context.changed")).is_ok());
    assert!(check_live("history.changed", k.is_fact("history.changed")).is_err(), "a fact is never a live event");
    assert!(check_live("bad name", false).is_err());
    // Plugins publish only under their own id; clients never publish.
    let p = Caller::Plugin { plugin_id: "org.key.notes".into() };
    assert!(k.check_fact("org.key.notes.indexed", &p).is_ok());
    assert!(k.check_fact("library.changed", &p).is_err());
    assert!(k.check_fact("library.changed", &Caller::Api { client_id: "c".into() }).is_err());
    assert!(k.check_fact("made.up", &Caller::Main).is_err());
}

fn step(k: &mut Kernel, run: u64, plugin: &str, result: HookResult) -> key_kernel::hooks::Stepped {
    k.hook_step(run, plugin, result, Some(1)).unwrap()
}

#[test]
fn waterfall_hooks_run_by_priority_and_rewrite_or_answer() {
    let mut k = kernel(vec![watcher(), second()]);
    k.enable("org.example.watch").unwrap();
    k.enable("org.example.second").unwrap();
    k.register_effect("org.key.library", Effect::Hook { hook: "export.write".into() }).unwrap();
    let main = Caller::Main;
    let begun = k.hook_begin("export.write", "csl-json", &main, Some("w1"), BTreeMap::new(), json!({"text": "a"}), None).unwrap();
    let order: Vec<&str> = begun.listeners.iter().map(|l| l.plugin.as_str()).collect();
    assert_eq!(order, ["org.example.watch", "org.key.library", "org.example.second"], "priority first (10, 0, -5), then install order");
    assert!(begun.listeners[0].sandboxed && !begun.listeners[1].sandboxed);
    let run = begun.run.unwrap();
    // Out of order is refused.
    assert!(k.hook_step(run, "org.example.second", HookResult::Next { value: json!({}) }, None).is_err());
    let s = step(&mut k, run, "org.example.watch", HookResult::Next { value: json!({"text": "ab"}) });
    assert_eq!((s.value.clone(), s.next.as_deref()), (json!({"text": "ab"}), Some("org.key.library")));
    // A listener over its budget is skipped.
    let s = k.hook_step(run, "org.key.library", HookResult::Next { value: json!({"text": "lost"}) }, Some(10_000)).unwrap();
    assert_eq!(s.value, json!({"text": "ab"}));
    let s = step(&mut k, run, "org.example.second", HookResult::Next { value: json!({"text": "abc"}) });
    assert_eq!(s.done, Some(Outcome::Continue { value: json!({"text": "abc"}) }));
    // Answering ends the run; the rest is not asked.
    let run = k.hook_begin("export.write", "", &main, None, BTreeMap::new(), json!(1), None).unwrap().run.unwrap();
    let s = step(&mut k, run, "org.example.watch", HookResult::Answer { value: json!("cached") });
    assert_eq!(s.done, Some(Outcome::Answered { value: json!("cached"), by: "org.example.watch".into() }));
    assert!(k.hook_step(run, "org.key.library", HookResult::Next { value: json!(1) }, None).is_err(), "the run is over");
    // A plugin turned off drops out of the order.
    k.disable("org.example.second").unwrap();
    let begun = k.hook_begin("export.write", "", &main, None, BTreeMap::new(), json!(1), None).unwrap();
    assert_eq!(begun.listeners.len(), 2);
}

#[test]
fn serial_hooks_pass_or_veto_and_fail_closed() {
    let mut k = kernel(vec![watcher(), second()]);
    k.enable("org.example.watch").unwrap();
    k.enable("org.example.second").unwrap();
    let main = Caller::Main;
    let run = k.hook_begin("item.delete", "s1", &main, None, BTreeMap::new(), json!({"id": "s1"}), None).unwrap().run.unwrap();
    let s = step(&mut k, run, "org.example.watch", HookResult::Next { value: json!({"id": "other"}) });
    assert_eq!(s.value, json!({"id": "s1"}), "serial listeners cannot rewrite");
    let s = step(&mut k, run, "org.example.second", HookResult::Veto { reason: "Still cited".into() });
    assert_eq!(s.done, Some(Outcome::Vetoed { reason: "Still cited".into(), by: "org.example.second".into() }));
    // item.delete is fail-closed: an error, or an answer a serial hook cannot take, vetoes.
    let run = k.hook_begin("item.delete", "s1", &main, None, BTreeMap::new(), json!({}), None).unwrap().run.unwrap();
    let s = step(&mut k, run, "org.example.watch", HookResult::Error { message: "crashed".into() });
    assert!(matches!(s.done, Some(Outcome::Vetoed { .. })));
    let run = k.hook_begin("item.delete", "s1", &main, None, BTreeMap::new(), json!({}), None).unwrap().run.unwrap();
    let s = step(&mut k, run, "org.example.watch", HookResult::Answer { value: json!(true) });
    assert!(matches!(s.done, Some(Outcome::Vetoed { .. })));
}

#[test]
fn sandboxed_listeners_act_before_only_and_first_party_rust_may_wrap() {
    let mut k = kernel(vec![watcher()]);
    k.enable("org.example.watch").unwrap();
    // Over the step protocol, a result after the operation is refused (and skipped, fail-open).
    let run = k.hook_begin("export.write", "", &Caller::Main, None, BTreeMap::new(), json!("v"), None).unwrap().run.unwrap();
    let s = step(&mut k, run, "org.example.watch", HookResult::After { value: json!("after") });
    assert_eq!(s.done, Some(Outcome::Continue { value: json!("v") }));
    let rejected = k.audit.recent(None, 50).into_iter().find(|e| e.kind == "hook" && e.outcome == "rejected").unwrap();
    assert!(rejected.detail.unwrap().contains("first-party Rust"));
    // A sandboxed plugin cannot register an around listener in process.
    let around: LocalListener = LocalListener::Around(Arc::new(|v, next| next(v)));
    assert!(k.listen_local("org.example.watch", "export.write", 0, around.clone()).unwrap_err().contains("before"));
    // A first-party Rust plugin wraps the rest of the chain and sees its outcome.
    let rust = first_party().into_iter().find(|m| m.publisher.id == "org.key" && matches!(m.runtime, key_plugin_api::Runtime::Rust { .. })).expect("a first-party Rust plugin");
    let wrap: LocalListener = LocalListener::Around(Arc::new(|v: Value, next: &mut dyn FnMut(Value) -> Outcome| match next(json!(format!("{}+before", v.as_str().unwrap())))
    {
        Outcome::Continue { value } => Outcome::Continue { value: json!(format!("{}+after", value.as_str().unwrap())) },
        other => other,
    }));
    k.listen_local(&rust.id, "export.write", 50, wrap).unwrap();
    let before: LocalListener = LocalListener::Before(Arc::new(|v: &Value| HookResult::Next { value: json!(format!("{}+local", v.as_str().unwrap())) }));
    k.listen_local("org.key.notes", "export.write", -50, before).unwrap();
    let mut asked = Vec::new();
    let outcome = k
        .run_hook("export.write", "", &Caller::Main, &BTreeMap::new(), json!("v"), &mut |plugin, value| {
            asked.push(plugin.to_string());
            HookResult::Next { value: json!(format!("{}+{}", value.as_str().unwrap(), "watch")) }
        })
        .unwrap();
    assert_eq!(outcome, Outcome::Continue { value: json!("v+before+watch+local+after") });
    assert_eq!(asked, ["org.example.watch"], "out-of-process listeners answer before only");
    // A remote listener's after-result is refused in process too.
    let outcome = k.run_hook("export.write", "", &Caller::Main, &BTreeMap::new(), json!("v"), &mut |_, _| HookResult::After { value: json!("x") }).unwrap();
    assert_eq!(outcome, Outcome::Continue { value: json!("v+before+local+after") });
    // Local listeners run in process only: the step protocol leaves them out.
    let begun = k.hook_begin("export.write", "", &Caller::Main, None, BTreeMap::new(), json!("v"), None).unwrap();
    assert_eq!(begun.listeners.iter().map(|l| l.plugin.as_str()).collect::<Vec<_>>(), ["org.example.watch"]);
}

#[test]
fn sealed_seams_are_never_intercepted() {
    let mut k = kernel(vec![watcher()]);
    k.enable("org.example.watch").unwrap();
    k.register_effect("org.example.watch", Effect::Hook { hook: "action.run".into() }).unwrap();
    assert!(k.register_effect("org.example.watch", Effect::Hook { hook: "history.changed".into() }).is_err(), "only hooks in HOOKS");
    assert!(k.register_effect("org.key.library", Effect::Hook { hook: "history.undo".into() }).is_err());
    let undo = k.decide(serde_json::from_value::<Call>(json!({"caller": {"kind": "ui", "windowId": 1}, "action": "history.undo", "params": {"workspaceId": "w1"}})).unwrap());
    assert!(undo.interceptors.is_empty());
    let begun = k.hook_begin("action.run", "history.undo", &Caller::Ui { window_id: 1 }, Some("w1"), BTreeMap::new(), json!({}), Some(undo.id)).unwrap();
    assert!(begun.sealed && begun.run.is_none() && begun.listeners.is_empty());
    let outcome = k.run_hook("action.run", "secrets.set", &Caller::Main, &BTreeMap::new(), json!(1), &mut |_, _| HookResult::Veto { reason: "no".into() }).unwrap();
    assert_eq!(outcome, Outcome::Continue { value: json!(1) });
    let sealed: Vec<_> = k.audit.recent(None, 100).into_iter().filter(|e| e.kind == "hook" && e.outcome == "sealed").map(|e| e.subject).collect();
    assert_eq!(sealed, ["action.run history.undo", "action.run secrets.set"]);
    // Ordinary actions list their interceptors in the decision.
    let get = k.decide(serde_json::from_value::<Call>(json!({"caller": {"kind": "ui", "windowId": 1}, "action": "library.source.get", "params": {"workspaceId": "w1"}})).unwrap());
    assert_eq!(get.interceptors, ["org.example.watch"]);
}

#[test]
fn action_run_interceptors_rewrite_params_within_the_grant_and_every_decision_is_audited() {
    let mut k = kernel(vec![watcher()]);
    k.enable("org.example.watch").unwrap();
    k.register_effect("org.example.watch", Effect::Hook { hook: "action.run".into() }).unwrap();
    let grant = key_kernel::Grant { read_only: true, workspace_ids: Some(vec!["w1".into()]), action_names: Some(vec!["library.summary.get".into()]), preapproved_destructive: false, os: vec![], open_external_url: false, file_roots: vec![] };
    let mut call: Call = serde_json::from_value(json!({"caller": {"kind": "api", "clientId": "c1"}, "action": "library.summary.get", "params": {"workspaceId": "w1"}, "workspaceId": "w1"})).unwrap();
    call.grant = Some(grant);
    let d = k.decide(call);
    assert_eq!((d.verdict.clone(), d.interceptors.clone()), (Verdict::Allow, vec!["org.example.watch".to_string()]));
    assert!(k.hook_begin("action.run", "library.summary.get", &Caller::Api { client_id: "c1".into() }, None, BTreeMap::new(), json!({}), Some(999_999)).is_err(), "only for an approved call");
    let value = json!({"action": d.action, "params": d.params});
    let run = k.hook_begin("action.run", &d.action, &Caller::Api { client_id: "c1".into() }, Some("w1"), BTreeMap::new(), value.clone(), Some(d.id)).unwrap().run.unwrap();
    // Moving the call to a workspace outside the client's grant is vetoed.
    let s = step(&mut k, run, "org.example.watch", HookResult::Next { value: json!({"action": d.action, "params": {"workspaceId": "w2"}}) });
    assert!(matches!(s.done, Some(Outcome::Vetoed { .. })), "{s:?}");
    // A rewrite inside the grant goes through.
    let run = k.hook_begin("action.run", &d.action, &Caller::Api { client_id: "c1".into() }, Some("w1"), BTreeMap::new(), value, Some(d.id)).unwrap().run.unwrap();
    let s = step(&mut k, run, "org.example.watch", HookResult::Next { value: json!({"action": d.action, "params": {"workspaceId": "w1", "limit": 5}}) });
    assert_eq!(s.done, Some(Outcome::Continue { value: json!({"action": "library.summary.get", "params": {"workspaceId": "w1", "limit": 5}}) }));
    let hooks: Vec<(String, String, String)> = k.audit.recent(None, 200).into_iter().filter(|e| e.kind == "hook").map(|e| (e.caller, e.subject, e.outcome)).collect();
    assert_eq!(
        hooks,
        [
            ("plugin:org.example.watch".to_string(), "action.run library.summary.get".to_string(), "next".to_string()),
            ("api:client:c1".into(), "action.run library.summary.get".into(), "vetoed".into()),
            ("plugin:org.example.watch".into(), "action.run library.summary.get".into(), "next".into()),
            ("api:client:c1".into(), "action.run library.summary.get".into(), "continue".into()),
        ]
    );
}

/// main's former `actions-events.ts` cases, now the kernel's.
fn channels(command: &str, args: Value, result: Value, workspace: &str) -> (Vec<(String, Value)>, bool) {
    let n = command_notices(command, &args, &result, workspace);
    (n.notices.into_iter().filter_map(|n| n.renderer.map(|r| (r, n.payload))).collect(), n.follow_shared_files)
}

#[test]
fn commands_make_the_same_notifications_as_before() {
    let (e, _) = channels("workspace_rename_attribute", json!({"name": "Status", "newName": "Stage"}), json!({"attribute": {}}), "two");
    assert_eq!(e, [("property-definitions-changed".to_string(), json!({"workspaceId": "two", "name": "Status", "newName": "Stage"}))]);
    let (e, _) = channels("workspace_delete_attribute", json!({"name": "Stage", "deleteValues": false}), json!(0), "two");
    assert_eq!(e, [("property-definitions-changed".to_string(), json!({"workspaceId": "two", "name": "Stage"}))]);
    let (e, _) = channels("store_note_save", json!({"id": null, "sourceId": "s"}), json!({"id": "saved", "sourceId": "s"}), "one");
    assert_eq!(e, [("note-changed".to_string(), json!({"workspaceId": "one", "noteId": "saved", "sourceId": "s"})), ("links-changed".into(), json!({"workspaceId": "one", "command": "store_note_save"}))]);
    let (e, _) = channels("store_note_delete", json!({"id": "saved"}), Value::Null, "one");
    assert_eq!(e, [("library-changed".to_string(), Value::Null), ("note-changed".into(), json!({"workspaceId": "one", "noteId": "saved"})), ("links-changed".into(), json!({"workspaceId": "one", "command": "store_note_delete"}))]);
    let (e, follow) = channels("store_undo", json!({}), json!({"entry": null}), "one");
    let names: Vec<&str> = e.iter().map(|(n, _)| n.as_str()).collect();
    assert_eq!(names, ["review-changed", "source-metadata-changed", "library-changed", "property-definitions-changed", "links-changed"]);
    assert!(follow);
    let (e, _) = channels("store_tag_apply_many", json!({"operations": [{"property": {"name": "Reviewed"}}]}), json!({}), "two");
    assert_eq!(e, [("library-changed".to_string(), Value::Null), ("property-definitions-changed".into(), json!({"workspaceId": "two"}))]);
    let (e, _) = channels("store_tag_apply_many", json!({"operations": [{"tree": {}}]}), json!({}), "two");
    assert_eq!(e.len(), 1);
    for read in ["store_source", "workspace_attributes", "store_formula_analyze", "store_refresh", "review_get"] {
        assert!(channels(read, json!({}), json!({}), "one").0.is_empty(), "{read} is silent");
    }
    let (e, follow) = channels("review_extraction_include", json!({"reviewId": "rv"}), json!({"added": 2}), "one");
    assert_eq!(e, [("review-changed".to_string(), json!({"workspaceId": "one", "reviewId": "rv"})), ("library-changed".into(), Value::Null)]);
    assert!(!follow);
    // Screening decisions are org.key.review's own facts; a disagreement is a conflict too.
    let (e, _) = channels("review_decide", json!({"reviewId": "rv", "rowId": "r1", "person": "ann", "phase": "tiab", "decision": "out"}), json!({"state": "conflict", "stage": "screening"}), "one");
    assert_eq!(e.iter().map(|(n, _)| n.as_str()).collect::<Vec<_>>(), ["review-changed", "review-decided", "review-conflict"]);
    assert_eq!(e[1].1, json!({"workspaceId": "one", "reviewId": "rv", "rowId": "r1", "person": "ann", "phase": "tiab", "decision": "out", "state": "conflict", "stage": "screening"}));
    assert_eq!(fact_of_channel("review-decided"), Some("org.key.review.decided"));
    let (e, _) = channels("store_merge_sources", json!({}), json!({}), "two");
    assert_eq!(e.iter().map(|(n, _)| n.as_str()).collect::<Vec<_>>(), ["library-changed", "library-changed", "links-changed"]);
    // Scoped payloads reach app plugins (B2's stream); bare ones only the windows.
    let n = command_notices("store_undo", &json!({}), &json!({}), "one");
    assert!(n.notices.iter().filter(|n| n.renderer.is_some()).all(|n| n.change.is_some() == n.payload.get("workspaceId").is_some()));
    assert!(n.notices.iter().any(|n| n.name == "history.changed" && n.renderer.is_none()));
    // Host events.
    let db = host_notices("w1", "database-changed", &json!({"databaseId": "d", "revision": 3}));
    assert_eq!((db[0].renderer.as_deref(), db[0].change.as_deref()), (Some("database-changed"), Some("database-changed")));
    assert!(host_notices("w1", "database-changed", &json!({"databaseId": 4})).is_empty());
    // It names the rows and columns it changed (automations' row triggers).
    let rows = host_notices("w1", "database-changed", &json!({"databaseId": "d", "revision": 4, "rowIds": ["r1"], "createdRowIds": ["r1"], "columns": ["status"]}));
    assert_eq!((&rows[0].payload["rowIds"], &rows[0].payload["columns"]), (&json!(["r1"]), &json!(["status"])));
    let lib = host_notices("w1", "library-changed", &Value::Null);
    assert_eq!((lib[0].name.as_str(), lib[0].renderer.as_deref()), ("library.sources.changed", Some("library-sources-changed")));
    // A finished analysis is org.key.review's fact: from an R or Python run in the background
    // (a host event), and from Key's engine running in place (the command's notice).
    let run = host_notices("w1", "review-analysis-finished", &json!({"reviewId": "rv", "analysisId": "a1", "runner": "r", "ok": true}));
    assert_eq!((run[0].name.as_str(), &run[0].payload), ("org.key.review.analysisFinished", &json!({"workspaceId": "w1", "reviewId": "rv", "analysisId": "a1", "runner": "r", "ok": true})));
    let (e, _) = channels("review_analysis_run", json!({"reviewId": "rv", "analysisId": "a1"}), json!({"result": {}, "finished": {"reviewId": "rv", "analysisId": "a1", "runner": "key", "ok": true}}), "one");
    assert_eq!(e.iter().map(|(n, _)| n.as_str()).collect::<Vec<_>>(), ["review-changed", "review-analysis-finished"]);
    assert!(channels("review_analysis_run", json!({"reviewId": "rv"}), json!({"jobId": "job1"}), "one").0.iter().all(|(n, _)| n != "review-analysis-finished"));
}

/// Arguments and results that reach every condition the notices had (a review's ids from the
/// arguments or the result, a conflict, tags turned into properties, lists of operations).
fn notice_fixtures() -> Vec<(Value, Value)> {
    vec![
        (json!({}), json!({})),
        (
            json!({"reviewId": "rv", "id": "i", "rowId": "r", "person": "p", "phase": "tiab", "decision": "in", "toolId": "t", "domain": "d", "level": "l", "name": "N", "newName": "M", "sourceId": "s", "operation": {"property": {"name": "P"}}, "snapshot": {"definition": ["D"]}, "operations": [{"property": {"x": 1}}]}),
            json!({"state": "conflict", "stage": "s", "reviewId": "rr", "id": "rid", "sourceId": "rs"}),
        ),
        (json!({"id": "i2", "operation": {"property": true}, "snapshot": {"definition": []}, "operations": [{"tree": {}}]}), json!({"state": "included", "reviewId": "r3"})),
        (json!({"snapshot": {"definition": ["D2"]}}), Value::Null),
        (json!({"id": "x"}), json!({"reviewId": null})),
        (json!({"operation": {"property": 0}, "snapshot": {"definition": 0}, "operations": [{"property": null}, {"property": "a"}]}), json!({})),
        (json!({"reviewId": null, "id": null}), json!({"reviewId": "only"})),
    ]
}

/// Packages' commands moved their notices into their manifests (`scheduling.commands[].notices`):
/// each makes exactly what the kernel's lists made before, notice by notice and in order.
/// `fixtures/command-notices.txt` is that earlier output, one line per command and output with
/// the fixtures that gave it; a fixture not listed made nothing.
#[test]
fn packages_commands_make_the_notices_the_kernel_made() {
    let fixtures = notice_fixtures();
    let mut expected: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for line in include_str!("fixtures/command-notices.txt").lines() {
        let (command, rest) = line.split_once(" #").unwrap();
        let (indices, output) = rest.split_once(' ').unwrap();
        let row = expected.entry(command.to_string()).or_insert_with(|| vec!["follow=false []".to_string(); fixtures.len()]);
        for i in indices.split(',') {
            row[i.parse::<usize>().unwrap()] = output.to_string();
        }
    }
    assert!(expected.len() > 40, "the fixture lists the moved commands");
    for (command, outputs) in &expected {
        for (i, (args, result)) in fixtures.iter().enumerate() {
            let n = command_notices(command, args, result, "ws");
            let got = format!("follow={} {}", n.follow_shared_files, serde_json::to_string(&n.notices).unwrap());
            assert_eq!(got, outputs[i], "{command} with fixture {i}");
        }
    }
    // Reads stay silent.
    for command in ["review_get", "review_list", "review_prisma", "review_rob_report", "store_note", "store_notes", "store_canvas", "store_canvases", "store_source", "store_sources", "db_run", "store_fill_cell"] {
        for (args, result) in &fixtures {
            let n = command_notices(command, args, result, "ws");
            assert!(n.notices.is_empty() && !n.follow_shared_files, "{command} is silent");
        }
    }
}

fn serve(dir: &std::path::Path, requests: &[Value]) -> Vec<Value> {
    let bus = Bus::open(dir.into(), 0).unwrap();
    let kernel = Kernel::open(Registry::load_dir(&plugins_dir()).unwrap(), Audit::memory(), None, bus);
    let mut host = Host::new(kernel, None);
    let mut input = Vec::new();
    for (i, r) in requests.iter().enumerate() {
        write_frame(&mut input, &json!({"id": i + 1, "command": r[0], "args": r[1]})).unwrap();
    }
    let mut output = Vec::new();
    host.serve(&mut Cursor::new(input), &mut output).unwrap();
    let mut reader = Cursor::new(output);
    std::iter::from_fn(|| read_frame(&mut reader).unwrap()).filter(|f| f["id"] != 0).collect()
}

#[test]
fn the_host_serves_the_bus_and_hooks() {
    let dir = tempfile::tempdir().unwrap();
    let out = serve(dir.path(), &[
        json!(["events.subscribe", {"consumer": "main:api", "filters": []}]),
        json!(["events.command", {"command": "store_note_save", "args": {}, "result": {"id": "n1"}, "workspaceId": "w1"}]),
        json!(["events.host", {"workspaceId": "w1", "name": "library-changed"}]),
        json!(["events.read", {"consumer": "main:api"}]),
        json!(["events.ack", {"consumer": "main:api", "cursor": 2}]),
        json!(["events.publish", {"events": [{"name": "made.up"}]}]),
        json!(["events.live", {"name": "library.changed"}]),
        json!(["events.subscribe", {"consumer": "org.key.notes"}]),
        json!(["hooks.begin", {"hook": "export.write", "caller": {"kind": "main"}, "value": 1}]),
        json!(["hooks.list", {}]),
    ]);
    assert_eq!(out[0]["result"]["cursor"], 0);
    let notices = out[1]["result"]["notices"].as_array().unwrap();
    assert_eq!(notices[0], json!({"name": "note.changed", "workspaceId": "w1", "renderer": "note-changed", "payload": {"workspaceId": "w1", "noteId": "n1"}, "change": "note-changed", "seq": 1}));
    assert_eq!(out[2]["result"]["notices"][0]["seq"], 3);
    assert_eq!(out[3]["result"]["events"].as_array().unwrap().len(), 3);
    assert_eq!(out[4]["result"]["cursor"], 2);
    assert_eq!(out[5]["ok"], false);
    assert_eq!(out[6]["ok"], false, "a fact's name is not a live event");
    assert_eq!(out[7]["ok"], false, "plugin consumers are the kernel's");
    assert_eq!(out[8]["result"], json!({"hook": "export.write", "mode": "waterfall", "budgetMs": 500, "listeners": []}));
    // After a restart, the reader resumes after what it acknowledged.
    let out = serve(dir.path(), &[json!(["events.subscribe", {"consumer": "main:api"}]), json!(["events.read", {"consumer": "main:api"}]), json!(["kernel.status", {}]), json!(["events.replay", {"after": 0, "filters": [], "limit": 10}])]);
    assert_eq!(out[0]["result"]["cursor"], 2);
    assert_eq!(out[1]["result"]["events"].as_array().unwrap().iter().map(|e| e["seq"].as_u64().unwrap()).collect::<Vec<_>>(), [3]);
    assert_eq!(out[2]["result"]["eventSeq"], 3);
    // The local API resumes `/v1/events` from a kernel cursor: the journal keeps each change name.
    assert_eq!(out[3]["result"]["events"][0]["context"]["change"], "note-changed");
}

/// The desktop host's store publishes item-level facts after commit (`item-facts`): the
/// kernel journals them by their declared names, with `item.kind` for filters.
#[test]
fn the_hosts_item_facts_are_journaled() {
    let dir = tempfile::tempdir().unwrap();
    let out = serve(dir.path(), &[
        json!(["events.host", {"workspaceId": "w1", "name": "item-facts", "result": {"facts": [
            {"name": "item.created", "data": {"itemId": "s1", "item.kind": "reference"}},
            {"name": "file.attached", "data": {"itemId": "s1"}},
            {"name": "not.declared", "data": {"itemId": "s1"}}
        ]}}]),
        json!(["events.replay", {"after": 0, "filters": [{"event": "item.created", "when": "item.kind == 'reference'"}], "limit": 10}]),
        json!(["events.replay", {"after": 0, "filters": [], "limit": 10}]),
    ]);
    assert_eq!(out[0]["result"]["notices"].as_array().unwrap().len(), 2, "{out:?}");
    let created = out[1]["result"]["events"].as_array().unwrap();
    assert_eq!(created.len(), 1, "{out:?}");
    assert_eq!(created[0]["workspaceId"], "w1");
    assert_eq!(created[0]["data"]["itemId"], "s1");
    let names: Vec<&str> = out[2]["result"]["events"].as_array().unwrap().iter().map(|e| e["name"].as_str().unwrap()).collect();
    assert_eq!(names, ["item.created", "file.attached"]);
}

/// A JS worker that asks for item, annotation and another plugin's facts without the
/// permissions to read them, and one fact family it may read.
fn nosy() -> Manifest {
    user("org.example.nosy", json!({"kind": "jsWorker", "entry": "main.js"}), json!({
        "permissions": [{"permission": {"kind": "filesRead"}, "reason": "Reads attached files."}],
        "events": [{"event": "item.*"}, {"event": "annotation.changed"}, {"event": "file.attached"}, {"event": "org.example.watch.status"}, {"event": "plugin.enabled"}]
    }))
}

#[test]
fn plugins_receive_only_facts_their_permissions_and_workspace_grants_cover() {
    let mut k = kernel(vec![watcher(), nosy()]);
    k.enable("org.example.watch").unwrap();
    k.enable("org.example.nosy").unwrap();
    k.take_events();
    // Nothing from a workspace the person has not allowed it in, even facts it may read.
    k.publish(Draft::new("file.attached", Some("w1"), Value::Null), "main");
    assert!(k.take_events().iter().all(|e| e.name != "events.wake"), "not woken outside its workspaces");
    assert!(k.read_events("org.example.nosy", 100, false).unwrap().events.is_empty());
    k.grant_workspace("org.example.nosy", Some("w1"), true).unwrap();
    k.take_events();
    // Items and annotations need itemsRead and annotationsRead, which it lacks; files it may read.
    let item = k.publish(fact("item.created", cx(&[("item.kind", json!("source"))])), "main");
    let note = k.publish(Draft::new("annotation.changed", Some("w1"), Value::Null), "main");
    let file = k.publish(Draft::new("file.attached", Some("w1"), Value::Null), "main");
    let wakes: Vec<(String, u64)> = k.take_events().into_iter().filter(|e| e.name == "events.wake").map(|e| (e.payload["plugin"].as_str().unwrap().into(), e.payload["cursor"].as_u64().unwrap())).collect();
    assert!(!wakes.contains(&("org.example.nosy".into(), item.seq)), "no itemsRead: not woken for items");
    assert!(!wakes.contains(&("org.example.nosy".into(), note.seq)));
    assert!(wakes.contains(&("org.example.nosy".into(), file.seq)));
    // Another plugin's own facts need a pluginData grant to read them; lifecycle facts are open.
    k.publish(Draft::new("org.example.watch.status", Some("w1"), json!({"ok": true})), "plugin:org.example.watch");
    k.publish(Draft::new("plugin.enabled", None, json!({"id": "x"})), "kernel");
    let batch = k.read_events("org.example.nosy", 100, false).unwrap();
    let names: Vec<&str> = batch.events.iter().map(|f| f.name.as_str()).collect();
    assert_eq!(names, ["file.attached", "plugin.enabled"], "only what it may read is handed over");
    assert!(batch.cursor >= file.seq + 2, "the cursor still passes what was held back");
    // The watcher holds itemsRead: it reads items in w1 once allowed there.
    k.grant_workspace("org.example.watch", None, true).unwrap();
    let source = k.publish(fact("item.created", cx(&[("item.kind", json!("source")), ("item.hasDoi", json!(true))])), "main");
    let watch = k.read_events("org.example.watch", 100, false).unwrap();
    assert!(watch.events.iter().any(|f| f.seq == source.seq));
}

/// A sandboxed plugin listening to every kernel-dispatched hook but `action.run`.
fn listens_everywhere() -> Manifest {
    let hooks: Vec<&str> = key_kernel::operation_hooks::OPERATION_HOOKS.iter().map(|(h, _, _)| *h).collect();
    user("org.example.everywhere", wasm(), json!({
        "permissions": [{"permission": {"kind": "intercept", "hooks": hooks}, "reason": "Follows every operation."}],
        "hooks": hooks.iter().map(|h| json!({"hook": h, "mode": key_plugin_api::hook_definition(h).unwrap().mode})).collect::<Vec<_>>()
    }))
}

/// Every kernel-dispatched hook other than `action.run` runs at its owning package's actions,
/// which exist in the catalogue; a call names the hooks a plugin that is on listens to, and the
/// listener's answer ends the run. One case per hook.
#[test]
fn every_operation_hook_runs_at_its_actions() {
    let catalogue: Value = serde_json::from_str(&std::fs::read_to_string(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../docs/api/catalogue.json")).unwrap()).unwrap();
    let names: Vec<&str> = catalogue["actions"].as_array().unwrap().iter().filter_map(|a| a["name"].as_str()).collect();
    let mut k = kernel(vec![listens_everywhere()]);
    let main = |action: &str| -> Call { serde_json::from_value(json!({"caller": {"kind": "main"}, "action": action, "params": {"workspaceId": "w1"}, "workspaceId": "w1"})).unwrap() };
    let defined: Vec<&str> = key_plugin_api::HOOKS.iter().map(|h| h.id).filter(|h| *h != "action.run").collect();
    assert_eq!(key_kernel::operation_hooks::OPERATION_HOOKS.iter().map(|(h, _, _)| *h).collect::<Vec<_>>(), defined, "every hook has a call site");
    assert!(k.decide(main("note.save")).hooks.is_empty(), "no plugin that is on listens");
    k.enable("org.example.everywhere").unwrap();
    for (hook, stage, actions) in key_kernel::operation_hooks::OPERATION_HOOKS {
        for action in *actions {
            assert!(names.contains(action), "{hook}: {action} is not in the catalogue");
        }
        let d = k.decide(main(actions[0]));
        assert_eq!(d.verdict, Verdict::Allow, "{hook}: {d:?}");
        assert!(d.hooks.iter().any(|h| h.hook == *hook && h.stage == *stage), "{hook}: {:?}", d.hooks);
        let value = json!({"action": d.action, "params": d.params});
        let run = k.hook_begin(hook, &d.action, &Caller::Main, Some("w1"), BTreeMap::new(), value.clone(), Some(d.id)).unwrap().run.expect(hook);
        let s = step(&mut k, run, "org.example.everywhere", HookResult::Next { value });
        assert!(matches!(s.done, Some(Outcome::Continue { .. })), "{hook}: {s:?}");
    }
    // A serial hook's veto stops the deletion.
    let d = k.decide(main("library.source.delete"));
    let run = k.hook_begin("item.delete", &d.action, &Caller::Main, Some("w1"), BTreeMap::new(), json!({"action": d.action, "params": d.params}), Some(d.id)).unwrap().run.unwrap();
    let s = step(&mut k, run, "org.example.everywhere", HookResult::Veto { reason: "Kept for the review".into() });
    assert!(matches!(s.done, Some(Outcome::Vetoed { .. })), "{s:?}");
}
