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
    // The permit clock and the activity monitor tick without taking it: main's ask gets it.
    let out = serve(&mut h, &[
        ("scheduler.tick", json!({})),
        ("scheduler.activity.list", json!({})),
        ("scheduler.jobs.due", json!({})),
    ]);
    let reply = |id: u64| out.iter().find(|f| f["id"] == id).cloned().unwrap();
    let purge = |jobs: &Value| jobs.as_array().unwrap().iter().any(|j| j["plugin"] == "org.key.library" && j["job"] == "inboxPurge");
    assert!(purge(&reply(2)["result"]["jobsDue"]), "the monitor shows it due: {out:?}");
    assert!(purge(&reply(3)["result"]["jobs"]), "still due for main: {out:?}");
}

/// A click in one workspace's window (its host reports the interaction) asks the background
/// work another workspace's host runs to give its slot back, by event to that host and
/// ticket, once; new background slots wait until the person pauses.
#[test]
fn a_users_interaction_in_one_host_preempts_background_work_in_another() {
    let mut h = host();
    let out = serve(&mut h, &[("scheduler.permit.request", json!({"host": "w1", "ticket": 7, "plugin": "org.key.feeds"}))]);
    assert_eq!(out[0]["result"]["granted"], true);
    let out = serve(&mut h, &[("scheduler.report", json!({"reports": [{"kind": "interaction"}]}))]);
    assert_eq!(out.iter().find(|f| f["id"] == 1).unwrap()["result"]["booked"], 1);
    let yields: Vec<&Value> = out.iter().filter(|f| f["event"] == "scheduler.permit.yield").collect();
    assert_eq!(yields.len(), 1, "{out:?}");
    assert_eq!(yields[0]["result"]["host"], "w1");
    assert_eq!(yields[0]["result"]["ticket"], 7);
    // Named once, not on every later command.
    let out = serve(&mut h, &[("scheduler.tick", json!({}))]);
    assert!(out.iter().all(|f| f["event"] != "scheduler.permit.yield"));
    // The host gives the slot back and asks again: it waits while the person is at it.
    let task = yields[0]["result"]["task"].as_u64().unwrap();
    let out = serve(&mut h, &[
        ("scheduler.permit.finish", json!({"task": task, "usage": {"cpuMs": 1, "wallMs": 1, "netBytes": 0, "tokens": 0}, "ok": true})),
        ("scheduler.permit.request", json!({"host": "w1", "ticket": 8, "plugin": "org.key.feeds"})),
    ]);
    assert_eq!(out.iter().find(|f| f["id"] == 2).unwrap()["result"]["granted"], false);
    std::thread::sleep(std::time::Duration::from_millis(key_scheduler::INTERACTION_QUIET_MS + 100));
    let out = serve(&mut h, &[("scheduler.tick", json!({}))]);
    let granted: Vec<&Value> = out.iter().filter(|f| f["event"] == "scheduler.permit.granted").collect();
    assert_eq!(granted.len(), 1, "granted once the person paused: {out:?}");
    assert_eq!(granted[0]["result"]["ticket"], 8);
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

#[test]
fn a_permit_a_host_ran_without_is_shown_in_the_monitor() {
    let mut h = host();
    let out = serve(&mut h, &[
        ("scheduler.report", json!({"reports": [{"kind": "permitFallback", "plugin": "org.key.metadata"}]})),
        ("scheduler.action", json!({"name": "scheduler.activity.list", "params": {}})),
    ]);
    let reply = |id: u64| out.iter().find(|f| f["id"] == id).cloned().unwrap();
    assert_eq!(reply(1)["result"]["booked"], 1);
    let metadata = row(&reply(2)["result"], "org.key.metadata").clone();
    assert_eq!(metadata["permitFallbacks"], 1);
    assert!(metadata["lastPermitFallback"].as_u64().is_some());
    assert!(metadata["overBudget"].as_str().unwrap().contains("did not answer within 2 minutes"), "{metadata}");
}
