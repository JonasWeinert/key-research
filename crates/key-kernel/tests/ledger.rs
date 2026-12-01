//! The kernel's ledger as the one authority across processes: hosts' permits wait and are
//! granted by event, their reports are booked, the monitor's controls reach every host.
use key_kernel::host::{Host, read_frame, write_frame};
use key_kernel::{Audit, Kernel, Registry};
use serde_json::{Value, json};
use std::io::Cursor;
use std::path::PathBuf;

fn host() -> Host {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../plugins/first-party");
    let mut host = Host::new(Kernel::new(Registry::load_dir(&dir).unwrap(), Audit::memory(), None), None);
    host.kernel.permits.signals = None;
    host
}

/// Serves requests in order; every frame back, events included.
fn serve(host: &mut Host, requests: &[(&str, Value)]) -> Vec<Value> {
    let mut input = Vec::new();
    for (i, (command, args)) in requests.iter().enumerate() {
        write_frame(&mut input, &json!({"id": i + 1, "command": command, "args": args})).unwrap();
    }
    let mut output = Vec::new();
    host.serve(&mut Cursor::new(input), &mut output).unwrap();
    let mut reader = Cursor::new(output);
    std::iter::from_fn(|| read_frame(&mut reader).unwrap()).collect()
}

fn row<'a>(activity: &'a Value, plugin: &str) -> &'a Value {
    activity["rows"].as_array().unwrap().iter().find(|r| r["plugin"] == plugin).unwrap()
}

#[test]
fn hosts_wait_for_permits_the_kernel_grants_by_event() {
    let mut h = host();
    let limit = h.kernel.scheduler.class_limit(key_scheduler::Class::Background);
    let mut requests: Vec<(&str, Value)> = (0..=limit as u64).map(|t| ("scheduler.permit.request", json!({"host": "w1", "ticket": t + 1, "plugin": "org.key.feeds"}))).collect();
    requests.push(("scheduler.permit.request", json!({"host": "w2", "ticket": 9, "plugin": "org.example.unknown"})));
    let out = serve(&mut h, &requests);
    let replies: Vec<&Value> = out.iter().filter(|f| f["id"] != 0).collect();
    assert!(replies[..limit].iter().all(|r| r["result"]["granted"] == true), "free slots are granted at once");
    assert_eq!(replies[limit]["result"]["granted"], false, "past the background slots it waits");
    let waiting = replies[limit]["result"]["task"].as_u64().unwrap();
    assert_eq!(replies[limit + 1]["result"], json!({"task": null, "granted": true}), "an unknown plugin runs unscheduled");
    assert_eq!(h.kernel.waiting_permits(), 1);
    // The first finishes: the waiting one is granted by event, to its host and ticket.
    let first = replies[0]["result"]["task"].as_u64().unwrap();
    let out = serve(&mut h, &[("scheduler.permit.finish", json!({"task": first, "usage": {"cpuMs": 40, "wallMs": 50, "netBytes": 0, "tokens": 0}, "ok": true}))]);
    let granted: Vec<&Value> = out.iter().filter(|f| f["event"] == "scheduler.permit.granted").collect();
    assert_eq!(granted.len(), 1);
    assert_eq!(granted[0]["result"], json!({"host": "w1", "ticket": limit as u64 + 1, "task": waiting}));
    assert_eq!(h.kernel.waiting_permits(), 0);
    let activity = serde_json::to_value(h.kernel.scheduler.activity(u64::MAX / 2)).unwrap();
    assert!(row(&activity, "org.key.feeds")["cpuMsTotal"].as_u64().unwrap() >= 40, "the host's metering is in the kernel");
    // A host that goes away gives its slots back.
    h.kernel.permits_release_host("w1");
    for ticket in 0..limit as u64 {
        assert_eq!(h.kernel.permit_request("w3", ticket, "org.key.feeds", None, None)["granted"], true, "slots of a closed host are free again");
    }
}

#[test]
fn reports_and_controls_reach_the_one_ledger_and_every_host_hears_what_is_held() {
    let mut h = host();
    let out = serve(&mut h, &[
        ("scheduler.report", json!({"reports": [
            {"kind": "call", "plugin": "org.key.metadata", "action": "library.metadata.refresh", "usage": {"cpuMs": 12, "wallMs": 20, "netBytes": 0, "tokens": 0}, "ok": true},
            {"kind": "usage", "plugin": "org.key.fill", "usage": {"cpuMs": 0, "wallMs": 0, "netBytes": 0, "tokens": 900}},
            {"kind": "residency", "plugin": "org.key.databases", "target": "db1", "state": "shown"},
            {"kind": "call", "plugin": "org.example.nobody", "usage": {"cpuMs": 1, "wallMs": 1, "netBytes": 0, "tokens": 0}, "ok": true}
        ]})),
        ("scheduler.action", json!({"name": "scheduler.plugin.pause", "params": {"workspaceId": "w1", "plugin": "org.key.metadata"}})),
        ("scheduler.action", json!({"name": "scheduler.limits.set", "params": {"plugin": "org.key.feeds", "callMs": 1, "memoryMb": 1}})),
        ("scheduler.action", json!({"name": "scheduler.activity.list", "params": {}})),
    ]);
    let reply = |id: u64| out.iter().find(|f| f["id"] == id).cloned().unwrap();
    assert_eq!(reply(1)["result"]["booked"], 3, "an unknown plugin is not booked");
    assert_eq!(row(&reply(2)["result"], "org.key.metadata")["state"], "paused");
    assert_eq!(reply(3)["ok"], false, "limits are raised, never lowered");
    let activity = &reply(4)["result"];
    assert!(row(activity, "org.key.metadata")["cpuMsTotal"].as_u64().unwrap() >= 12);
    assert!(row(activity, "org.key.fill")["tokens"].as_u64().unwrap() >= 900);
    assert!(row(activity, "org.key.databases")["views"].as_u64().unwrap() >= 1);
    let held: Vec<&Value> = out.iter().filter(|f| f["event"] == "scheduler.held").collect();
    assert!(held.iter().any(|e| e["result"]["held"].as_array().unwrap().contains(&json!("org.key.metadata"))));
    assert_eq!(h.kernel.held_state()["held"], json!(["org.key.metadata"]));
    serve(&mut h, &[("scheduler.action", json!({"name": "scheduler.plugin.resume", "params": {"plugin": "org.key.metadata"}}))]);
    assert_eq!(h.kernel.held_state()["held"], json!([]));
    // Run a job now: the calling plugin's own (main passes the caller), never anyone else's.
    let out = serve(&mut h, &[
        ("scheduler.action", json!({"name": "scheduler.job.run", "params": {"job": "inboxPurge"}, "caller": {"kind": "plugin", "pluginId": "org.key.library"}})),
        ("scheduler.action", json!({"name": "scheduler.job.run", "params": {"job": "inboxPurge"}})),
        ("scheduler.action", json!({"name": "scheduler.job.run", "params": {"job": "inboxPurge"}, "caller": {"kind": "plugin", "pluginId": "org.key.notes"}})),
    ]);
    let reply = |id: u64| out.iter().find(|f| f["id"] == id).cloned().unwrap();
    assert_eq!(reply(1)["result"]["queued"], true, "{out:?}");
    assert!(out.iter().any(|f| f["event"] == "scheduler.jobs.wake"));
    assert_eq!(reply(2)["ok"], false, "only a plugin asks");
    assert_eq!(reply(3)["ok"], false, "notes has no such job");
}

/// Smoke runs' shorter job cadence: taken only in test mode, never from the environment of a
/// person's Key, and never zero.
#[test]
fn the_test_cadence_is_taken_only_in_test_mode() {
    use key_kernel::host::test_cadence;
    assert_eq!(test_cadence(Some("fake"), Some("1500")), Some(1500));
    assert_eq!(test_cadence(None, Some("1500")), None, "not test mode");
    assert_eq!(test_cadence(Some("macos"), Some("1500")), None, "not test mode");
    assert_eq!(test_cadence(Some("fake"), None), None);
    assert_eq!(test_cadence(Some("fake"), Some("0")), None);
    assert_eq!(test_cadence(Some("fake"), Some("soon")), None);
    // A kernel started without it keeps the manifests' cadence.
    assert_eq!(host().kernel.scheduler.test_cadence(), None);
}
