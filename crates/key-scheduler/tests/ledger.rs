use key_scheduler::{
    Class, JobGrace, JobScope, Error, Kind, Layer, Limits, Memory, Policy, Registration, Residency, Resident, ResidentBudget, ScheduledJob, Scheduler, Signals, Thermal, Trigger, Usage,
    activity::State, live::Live, signals::FakeSignals,
};
use std::sync::Arc;

const MIN: u64 = 60_000;

fn plugin(id: &str, share: u8) -> Registration {
    let mut r = Registration::new(id, id, Layer::App);
    r.request.share = share;
    r
}

fn ledger(slots: usize, background: usize, plugins: &[(&str, u8)]) -> Scheduler {
    let mut s = Scheduler::new(Policy { slots, background_slots: background, aging_ms: 2_000, warm: 2 });
    for (id, share) in plugins {
        s.register(plugin(id, *share), 0);
    }
    s
}

fn idle_on_power() -> Signals {
    Signals { user_idle_secs: 900.0, ..Signals::default() }
}

/// Runs `rounds` single-slot dispatches with every plugin always having work; counts who ran.
fn run_rounds(s: &mut Scheduler, plugins: &[&str], class: Class, rounds: usize) -> Vec<usize> {
    for p in plugins {
        for _ in 0..2 {
            s.submit(p, class, Kind::Work, 0).unwrap();
        }
    }
    let mut counts = vec![0; plugins.len()];
    for _ in 0..rounds {
        let started = s.dispatch(0);
        assert_eq!(started.len(), 1);
        let id = started[0];
        let who = s.tasks_of_any(id);
        let i = plugins.iter().position(|p| *p == who).unwrap();
        counts[i] += 1;
        s.finish(id, Usage::default(), true, 0).unwrap();
        s.submit(plugins[i], class, Kind::Work, 0).unwrap();
    }
    counts
}

trait Owner {
    fn tasks_of_any(&self, id: key_scheduler::TaskId) -> String;
}
impl Owner for Scheduler {
    fn tasks_of_any(&self, id: key_scheduler::TaskId) -> String {
        ["a", "b", "c", "feeds", "index"].iter().find(|p| self.tasks_of(p).contains(&id)).unwrap().to_string()
    }
}

#[test]
fn shares_divide_a_contended_class_in_proportion() {
    let mut s = ledger(1, 1, &[("a", 10), ("b", 30)]);
    let counts = run_rounds(&mut s, &["a", "b"], Class::Foreground, 400);
    assert!((95..=105).contains(&counts[0]) && (295..=305).contains(&counts[1]), "{counts:?}");
}

#[test]
fn a_share_is_a_floor_not_a_cap() {
    // Alone in its class, a share-1 plugin takes every slot.
    let mut s = ledger(4, 1, &[("a", 1), ("b", 100)]);
    for _ in 0..4 {
        s.submit("a", Class::Foreground, Kind::Work, 0).unwrap();
    }
    assert_eq!(s.dispatch(0).len(), 4);
}

#[test]
fn a_plugin_that_slept_gets_no_banked_credit() {
    let mut s = ledger(1, 1, &[("a", 10), ("b", 10)]);
    let counts = run_rounds(&mut s, &["a"], Class::Foreground, 50);
    assert_eq!(counts, vec![50]);
    // b joins now: it alternates with a instead of running 50 times in a row.
    let counts = run_rounds(&mut s, &["a", "b"], Class::Foreground, 20);
    assert!(counts[0] >= 8 && counts[1] >= 8, "{counts:?}");
}

#[test]
fn better_classes_go_first_and_background_keeps_to_its_slots() {
    let mut s = ledger(4, 1, &[("a", 10), ("b", 10)]);
    let bg: Vec<_> = (0..3).map(|_| s.submit("a", Class::Background, Kind::Work, 0).unwrap()).collect();
    let fg = s.submit("b", Class::Foreground, Kind::Action, 0).unwrap();
    let started = s.dispatch(0);
    assert!(started.contains(&fg));
    assert_eq!(started.iter().filter(|id| bg.contains(id)).count(), 1, "one background slot while the user works");
}

#[test]
fn background_yields_when_better_work_waits_for_a_full_house() {
    let mut s = ledger(2, 2, &[("a", 10), ("b", 10)]);
    let bg: Vec<_> = (0..2).map(|_| s.submit("a", Class::Background, Kind::Work, 0).unwrap()).collect();
    assert_eq!(s.dispatch(0).len(), 2);
    let fg = s.submit("b", Class::Interactive, Kind::Action, 10).unwrap();
    assert!(s.dispatch(10).is_empty());
    let yielded = s.preemptions(10);
    assert_eq!(yielded.len(), 1);
    assert_eq!(yielded[0], bg[1], "the most recently started yields");
    assert!(s.should_yield(bg[1]) && !s.should_yield(bg[0]));
    s.requeue(bg[1], Usage { cpu_ms: 5, ..Usage::default() }, 11).unwrap();
    assert_eq!(s.dispatch(11), vec![fg]);
    // Named once: asking again does not ask the other to yield too.
    assert!(s.preemptions(12).is_empty());
}

#[test]
fn idle_borrowing_expands_and_shrinks_at_once() {
    let mut s = ledger(4, 1, &[("index", 100)]);
    let tasks: Vec<_> = (0..6).map(|_| s.submit("index", Class::Background, Kind::Work, 0).unwrap()).collect();
    assert_eq!(s.dispatch(0).len(), 1, "user at the keyboard: one background slot");
    s.set_signals(idle_on_power());
    assert_eq!(s.class_limit(Class::Background), 4);
    assert_eq!(s.dispatch(1).len(), 3, "idle on power: every free slot");
    for change in [
        Signals { user_idle_secs: 1.0, ..idle_on_power() },
        Signals { on_power: false, ..idle_on_power() },
        Signals { thermal: Thermal::Fair, ..idle_on_power() },
        Signals { memory: Memory::Warning, ..idle_on_power() },
    ] {
        let mut s2 = ledger(4, 1, &[("index", 100)]);
        s2.set_signals(idle_on_power());
        for _ in 0..4 {
            s2.submit("index", Class::Background, Kind::Work, 0).unwrap();
        }
        assert_eq!(s2.dispatch(0).len(), 4);
        s2.set_signals(change);
        assert_eq!(s2.preemptions(1).len(), 3, "{change:?}: back to one slot at once");
    }
    // Critical pressure pauses background work altogether.
    s.set_signals(Signals { thermal: Thermal::Critical, ..idle_on_power() });
    assert_eq!(s.preemptions(2).len(), 4);
    assert_eq!(s.class_limit(Class::Background), 0);
    let _ = tasks;
}

#[test]
fn user_pause_holds_background_work_but_not_what_the_user_asks() {
    let mut s = ledger(4, 2, &[("feeds", 10)]);
    let running = s.submit("feeds", Class::Background, Kind::Work, 0).unwrap();
    s.dispatch(0);
    s.pause("feeds").unwrap();
    assert_eq!(s.preemptions(1), vec![running]);
    s.requeue(running, Usage::default(), 1).unwrap();
    let click = s.submit("feeds", Class::Interactive, Kind::Action, 2).unwrap();
    assert_eq!(s.dispatch(2), vec![click]);
    assert_eq!(s.activity(2).rows[0].state, State::Paused);
    s.resume("feeds").unwrap();
    assert_eq!(s.dispatch(3), vec![running]);
}

#[test]
fn nothing_starves() {
    // A continuous stream of fresh foreground work, one slot: background still runs (aging),
    // and a share-1 plugin still runs among share-100 ones.
    let mut s = ledger(1, 1, &[("a", 100), ("b", 1), ("c", 100)]);
    let bg = s.submit("c", Class::Background, Kind::Work, 0).unwrap();
    let mut b_ran = 0;
    let mut bg_ran_at = None;
    for t in 0..400u64 {
        let now = t * 100;
        s.submit("a", Class::Foreground, Kind::Action, now).unwrap();
        if s.tasks_of("b").is_empty() {
            s.submit("b", Class::Foreground, Kind::Action, now).unwrap();
        }
        for id in s.dispatch(now) {
            if id == bg {
                bg_ran_at.get_or_insert(now);
            }
            if s.tasks_of("b").contains(&id) {
                b_ran += 1;
            }
            s.finish(id, Usage::default(), true, now).unwrap();
        }
    }
    assert!(bg_ran_at.is_some_and(|at| at <= 10_000), "background ran at {bg_ran_at:?}");
    assert!(b_ran >= 2, "share-1 plugin ran {b_ran} times");
}

#[test]
fn plugins_activate_on_demand_and_unload_when_idle() {
    let mut s = ledger(4, 1, &[]);
    let mut feeds = plugin("feeds", 10);
    feeds.actions = vec!["feeds.*".into()];
    feeds.events = vec!["library.source.added".into()];
    feeds.request.idle_unload_secs = 60;
    s.register(feeds, 0);
    let mut other = plugin("a", 10);
    other.actions = vec!["a.run".into()];
    s.register(other, 0);
    assert!(!s.account("feeds").unwrap().loaded, "nothing loads until used");
    assert_eq!(s.invoke("feeds.refresh", 1_000).as_deref(), Some("feeds"));
    assert!(s.account("feeds").unwrap().loaded);
    assert_eq!(s.account("feeds").unwrap().totals.wakeups, 1);
    assert_eq!(s.event("library.source.added", 2_000), vec!["feeds".to_string()]);
    assert_eq!(s.account("feeds").unwrap().totals.wakeups, 1, "already loaded: no second wake-up");
    assert!(s.event("library.note.saved", 2_000).is_empty());
    // Warm: with fewer than two plugins loaded, it stays past its timeout.
    assert!(s.tick(2_000 + MIN).unload.is_empty());
    // Two others used since: it is no longer among the warm ones, and unloads.
    let mut third = plugin("b", 10);
    third.actions = vec!["b.run".into()];
    s.register(third, 0);
    s.invoke("a.run", 3 * MIN);
    s.invoke("b.run", 3 * MIN);
    assert_eq!(s.tick(3 * MIN).unload, vec!["feeds".to_string()]);
    let row = s.activity(3 * MIN).rows.into_iter().find(|r| r.plugin == "feeds").unwrap();
    assert_eq!(row.state, State::Unloaded);
    assert_eq!(row.resident_ms, 3 * MIN - 1_000);
    assert_eq!(row.last_activation, Some(Trigger::Event("library.source.added".into())));
    // A shown view holds a plugin however long it is idle.
    s.set_residency("a", "db-1", Residency::Shown, 4 * MIN).unwrap();
    s.invoke("feeds.x", 4 * MIN);
    s.invoke("b.run", 4 * MIN);
    assert!(!s.tick(30 * MIN).unload.contains(&"a".to_string()));
    s.set_residency("a", "db-1", Residency::PutAway, 30 * MIN).unwrap();
    s.invoke("feeds.x", 31 * MIN);
    s.invoke("b.run", 31 * MIN);
    assert!(s.tick(32 * MIN).unload.contains(&"a".to_string()));
}

#[test]
fn resident_slots_need_a_request_and_the_users_grant_and_pause_under_pressure() {
    let mut s = ledger(4, 1, &[("a", 10)]);
    assert_eq!(s.grant_resident("a", ResidentBudget::default(), 0), Err(Error::ResidentNotRequested));
    let mut sync = plugin("b", 10);
    sync.request.resident = Some(Resident { reason: "Keeps Zotero in sync".into() });
    s.register(sync, 0);
    assert!(!s.account("b").unwrap().loaded, "asking is not a grant");
    s.grant_resident("b", ResidentBudget { cpu_ms_per_hour: 1_000, memory_mb: 16, wakeups_per_hour: 5 }, 0).unwrap();
    assert!(s.account("b").unwrap().loaded);
    s.register(plugin("c", 10), 0);
    assert!(s.tick(10 * MIN).unload.is_empty(), "resident plugins never idle-unload");
    assert_eq!(s.activity(10 * MIN).rows[1].state, State::Resident);
    assert!(!s.account("c").unwrap().loaded);
    // Its own budget flags it.
    s.record("b", Usage { cpu_ms: 2_000, ..Usage::default() }, 10 * MIN).unwrap();
    s.set_memory("b", 40 << 20).unwrap();
    let row = s.activity(10 * MIN).rows.remove(1);
    let why = row.over_budget.unwrap();
    assert!(why.contains("2 s of CPU") && why.contains("40 MB"), "{why}");
    // Still pausable under pressure.
    let work = s.submit("b", Class::Background, Kind::Work, 10 * MIN).unwrap();
    s.dispatch(10 * MIN);
    s.set_signals(Signals { memory: Memory::Critical, ..Signals::default() });
    assert_eq!(s.preemptions(10 * MIN), vec![work]);
    let row = s.activity(10 * MIN).rows.remove(1);
    assert_eq!((row.state, row.paused_by), (State::Paused, Some("pressure")));
    s.revoke_resident("b", 11 * MIN).unwrap();
    s.set_signals(Signals::default());
    s.requeue(work, Usage::default(), 11 * MIN).unwrap();
    let w = s.dispatch(11 * MIN);
    s.finish(w[0], Usage::default(), true, 11 * MIN).unwrap();
    s.activate("a", Trigger::Work, 12 * MIN).unwrap();
    s.activate("c", Trigger::Work, 12 * MIN).unwrap();
    assert!(s.tick(13 * MIN).unload.contains(&"b".to_string()));
}

fn job(every_secs: u32) -> ScheduledJob {
    ScheduledJob { id: "poll".into(), action: "feeds.refreshAll".into(), every_secs, class: Class::Idle, when: None, grace: Default::default(), scope: Default::default() }
}

#[test]
fn jobs_wake_never_early_prefer_idle_and_sleep_again() {
    let mut s = ledger(4, 1, &[]);
    let mut feeds = plugin("feeds", 10);
    feeds.request.jobs = vec![job(3_600)];
    s.register(feeds, 0);
    let hour = 60 * MIN;
    assert!(s.tick(hour - 1).jobs.is_empty(), "never early");
    // Due, user busy: it waits for the user to step away...
    assert!(s.tick(hour).jobs.is_empty());
    s.set_signals(idle_on_power());
    let wake = s.tick(hour + MIN).jobs;
    assert_eq!(wake.len(), 1);
    assert_eq!((wake[0].action.as_str(), wake[0].class), ("feeds.refreshAll", Class::Idle));
    assert!(s.account("feeds").unwrap().loaded);
    assert!(s.tick(hour + MIN + 1).jobs.is_empty(), "not woken twice while it runs");
    s.job_done("feeds", "poll", true, hour + 2 * MIN).unwrap();
    // ...and then sleeps again at once, even though it would be among the warm plugins.
    assert_eq!(s.tick(hour + 2 * MIN).unload, vec!["feeds".to_string()]);
    // Busy user: after half its period it runs anyway; on battery it waits four times longer.
    s.set_signals(Signals::default());
    let due = hour + 2 * MIN + hour;
    assert!(s.tick(due + 29 * MIN).jobs.is_empty());
    assert_eq!(s.tick(due + 30 * MIN).jobs.len(), 1);
    s.job_done("feeds", "poll", true, due + 30 * MIN).unwrap();
    s.set_signals(Signals { on_power: false, ..Signals::default() });
    let due = due + 30 * MIN + hour;
    assert!(s.tick(due + 119 * MIN).jobs.is_empty());
    assert_eq!(s.tick(due + 120 * MIN).jobs.len(), 1);
    // Missed runs run once: after a week asleep, one wake.
    s.job_done("feeds", "poll", true, due + 120 * MIN).unwrap();
    s.set_signals(idle_on_power());
    let wakes: usize = (0..5).map(|i| s.tick(due + 120 * MIN + 7 * 24 * hour + i).jobs.len()).sum();
    assert_eq!(wakes, 1);
    // Critical pressure or a user pause: not woken.
    s.job_done("feeds", "poll", true, 10_000 * MIN).unwrap();
    s.set_signals(Signals { thermal: Thermal::Critical, ..idle_on_power() });
    assert!(s.tick(20_000 * MIN).jobs.is_empty());
    s.set_signals(idle_on_power());
    s.pause("feeds").unwrap();
    assert!(s.tick(20_000 * MIN).jobs.is_empty());
}

#[test]
fn test_cadence_runs_jobs_soon_and_without_the_grace() {
    let mut s = ledger(4, 1, &[]);
    let mut fill = plugin("fill", 10);
    fill.request.jobs = vec![ScheduledJob { id: "auto".into(), action: "fill.driver.auto".into(), every_secs: 45, class: Class::Background, when: None, grace: Default::default(), scope: Default::default() }];
    s.register(fill, 0);
    let mut feeds = plugin("feeds", 10);
    feeds.request.jobs = vec![job(60)];
    s.register(feeds, 0);
    // Without it: a busy user's jobs wait their period and the grace (at least a minute).
    assert!(s.tick(2_000).jobs.is_empty());
    assert_eq!(s.test_cadence(), None);
    s.set_test_cadence(Some(1_500));
    assert!(s.tick(1_499).jobs.is_empty(), "never early, even at test cadence");
    let mut woken: Vec<_> = s.tick(1_500).jobs.into_iter().map(|w| w.action).collect();
    woken.sort();
    assert_eq!(woken, ["feeds.refreshAll", "fill.driver.auto"], "both fall due at the cadence and run at once, user busy");
    s.job_done("fill", "auto", true, 2_000).unwrap();
    assert!(s.tick(3_499).jobs.iter().all(|w| w.plugin != "fill"));
    assert_eq!(s.tick(3_500).jobs.len(), 1, "again a cadence after it ran");
    // A cadence longer than a job's own period never makes it later; nothing below 100 ms.
    s.set_test_cadence(Some(10 * 60 * MIN));
    s.job_done("feeds", "poll", true, 4_000).unwrap();
    assert!(s.tick(4_000 + 60_000).jobs.iter().any(|w| w.plugin == "feeds"));
    s.set_test_cadence(Some(1));
    assert_eq!(s.test_cadence(), Some(100));
    s.set_test_cadence(None);
    assert_eq!(s.test_cadence(), None);
}

#[test]
fn housekeeping_ticks_leave_due_jobs_for_the_tick_that_runs_them() {
    let mut s = ledger(4, 1, &[]);
    let mut fill = plugin("fill", 10);
    fill.request.jobs = vec![ScheduledJob { id: "auto".into(), action: "fill.driver.auto".into(), every_secs: 45, class: Class::Background, when: None, grace: Default::default(), scope: Default::default() }];
    s.register(fill, 0);
    s.set_test_cadence(Some(1_500));
    assert!(s.housekeep(1_500).jobs.is_empty(), "housekeeping takes no job");
    assert_eq!(s.due_jobs(1_500).len(), 1, "it is still due");
    assert_eq!(s.next_job_at(1_500), Some(1_500), "and the ledger still says so");
    assert_eq!(s.tick(1_600).jobs.len(), 1, "the tick that runs jobs gets it");
    assert!(s.due_jobs(1_600).is_empty(), "running now");
}

#[test]
fn sub_minute_jobs_keep_their_cadence_and_the_ledger_says_when_each_runs_next() {
    let mut s = ledger(4, 1, &[]);
    let mut bib = plugin("bibtex", 10);
    bib.request.jobs = vec![ScheduledJob { id: "sync".into(), action: "library.bibFile.sync".into(), every_secs: 15, class: Class::Background, when: None, grace: JobGrace::Period, scope: Default::default() }];
    s.register(bib, 0);
    let mut feeds = plugin("feeds", 10);
    feeds.request.jobs = vec![job(3_600)];
    s.register(feeds, 0);
    // A busy user: a 15 s job that opted in waits its period and a grace of one period.
    use key_scheduler::lifecycle::{job_grace, job_grace_for};
    assert_eq!(job_grace_for(15, JobGrace::Period, true), 15_000);
    assert_eq!(job_grace_for(15, JobGrace::Period, false), 60_000);
    assert_eq!(job_grace_for(15, JobGrace::None, false), 0);
    // Every other job keeps the minute's grace: those at a minute or slower, and those under a
    // minute that did not opt in (fill's 45 s job).
    assert_eq!((job_grace(15, true), job_grace(45, true), job_grace(60, true)), (MIN, MIN, MIN));
    assert_eq!(job_grace(3_600, true), 30 * MIN, "longer jobs keep their grace");
    assert_eq!(s.next_job_at(0), Some(30_000), "the soonest wake: the 15 s job after its grace");
    assert!(s.tick(29_999).jobs.is_empty());
    assert_eq!(s.tick(30_000).jobs.iter().map(|w| w.plugin.as_str()).collect::<Vec<_>>(), ["bibtex"]);
    let row = |s: &Scheduler, now: u64, plugin: &str| s.activity(now).rows.into_iter().find(|r| r.plugin == plugin).unwrap().jobs.remove(0);
    let running = row(&s, 30_000, "bibtex");
    assert!(running.running && running.next_run.is_none(), "no next run while it runs");
    s.job_done("bibtex", "sync", true, 31_000).unwrap();
    let done = row(&s, 31_000, "bibtex");
    assert_eq!((done.last_run, done.due_at, done.next_run), (Some(31_000), 46_000, Some(61_000)));
    // While the user is away it runs as soon as it is due.
    s.set_signals(idle_on_power());
    assert_eq!(row(&s, 31_000, "bibtex").next_run, Some(46_000));
    assert_eq!(s.next_job_at(31_000), Some(46_000));
    assert_eq!(s.tick(46_000).jobs.len(), 1);
    // A job's own pace: it asks to run again in 3 s (sooner than its period), then in an hour.
    s.job_done_next("bibtex", "sync", true, Some(3_000), 47_000).unwrap();
    assert_eq!(row(&s, 47_000, "bibtex").due_at, 50_000);
    assert!(s.tick(49_999).jobs.iter().all(|w| w.plugin != "bibtex"));
    assert_eq!(s.tick(50_000).jobs.iter().filter(|w| w.plugin == "bibtex").count(), 1);
    s.job_done_next("bibtex", "sync", true, Some(60 * MIN), 51_000).unwrap();
    assert_eq!(row(&s, 51_000, "bibtex").due_at, 51_000 + 60 * MIN);
    assert!(s.tick(51_000 + 30_000).jobs.iter().all(|w| w.plugin != "bibtex"), "later than its period when it asks");
    // Without a pace of its own it goes back to its period; asks are kept between a second and a week.
    s.job_done_next("bibtex", "sync", true, Some(0), 100_000).unwrap();
    assert_eq!(row(&s, 100_000, "bibtex").due_at, 101_000);
    s.job_done("bibtex", "sync", true, 200_000).unwrap();
    assert_eq!(row(&s, 200_000, "bibtex").due_at, 215_000);
    // Paused: no next run, and it does not count for the next wake.
    s.pause("bibtex").unwrap();
    assert!(row(&s, 200_000, "bibtex").next_run.is_none());
    assert_eq!(s.next_job_at(200_000), row(&s, 200_000, "feeds").next_run);
    // Under critical pressure nothing is due.
    s.set_signals(Signals { thermal: Thermal::Critical, ..idle_on_power() });
    assert_eq!(s.next_job_at(200_000), None);
}

#[test]
fn timer_jobs_run_when_due_and_a_plugin_may_ask_to_run_its_job_now() {
    let mut s = ledger(4, 1, &[]);
    let mut endnote = plugin("endnote", 10);
    endnote.request.jobs = vec![ScheduledJob { id: "sync".into(), action: "library.endnote.syncDue".into(), every_secs: 30, class: Class::Background, when: None, grace: JobGrace::None, scope: JobScope::App }];
    s.register(endnote, 0);
    // No grace: due at 30 s, run then, even while the user is busy and the Mac is hot.
    s.set_signals(Signals { thermal: Thermal::Critical, ..Signals::default() });
    assert!(s.tick(29_999).jobs.is_empty());
    let wake = s.tick(30_000).jobs;
    assert_eq!((wake.len(), wake[0].scope), (1, JobScope::App));
    // Asked again while it runs: that run covers it.
    assert_eq!(s.run_now("endnote", "sync"), Ok(false));
    s.job_done("endnote", "sync", true, 31_000).unwrap();
    // A window gets focus: the plugin asks, and it runs at the next tick, long before it is due.
    assert_eq!(s.run_now("endnote", "sync"), Ok(true));
    assert_eq!(s.next_job_at(32_000), Some(32_000));
    assert_eq!(s.tick(32_000).jobs.len(), 1);
    assert!(s.tick(32_001).jobs.is_empty(), "once");
    s.job_done("endnote", "sync", true, 33_000).unwrap();
    assert!(s.tick(33_000 + 29_999).jobs.is_empty(), "its period counts from that run");
    assert_eq!(s.tick(63_000).jobs.len(), 1);
    s.job_done("endnote", "sync", true, 63_500).unwrap();
    // A default-grace job asked for runs at once too, whatever its grace.
    let mut fill = plugin("fill", 10);
    fill.request.jobs = vec![ScheduledJob { id: "auto".into(), action: "fill.driver.auto".into(), every_secs: 45, class: Class::Background, when: None, grace: Default::default(), scope: Default::default() }];
    s.register(fill, 63_500);
    s.set_signals(Signals::default());
    assert!(s.tick(63_500 + 45_000).jobs.iter().all(|w| w.plugin != "fill"), "a busy user: 45 s waits its minute's grace");
    assert_eq!(s.run_now("fill", "auto"), Ok(true));
    assert!(s.tick(63_500 + 45_001).jobs.iter().any(|w| w.plugin == "fill"));
    // Paused by the person: neither its timer nor a request runs it.
    s.pause("endnote").unwrap();
    assert_eq!(s.run_now("endnote", "sync"), Ok(false));
    assert!(s.tick(10 * MIN).jobs.iter().all(|w| w.plugin != "endnote"));
    // Only its own jobs, by id.
    assert!(s.run_now("endnote", "nope").is_err());
    assert!(s.run_now("nobody", "sync").is_err());
}

#[test]
fn budgets_are_booked_per_plugin_over_the_minute_and_hour() {
    let mut s = ledger(4, 1, &[("a", 10), ("b", 10)]);
    s.record_call("a", Trigger::Action("a.x".into()), Usage { cpu_ms: 30, wall_ms: 40, net_bytes: 1_000, tokens: 500 }, true, 0).unwrap();
    s.record_call("a", Trigger::Action("a.x".into()), Usage { cpu_ms: 70, wall_ms: 80, ..Usage::default() }, false, 31 * MIN).unwrap();
    s.record("a", Usage { net_bytes: 2_000, tokens: 250, ..Usage::default() }, 90 * MIN).unwrap();
    let rows = s.activity(90 * MIN).rows;
    let a = &rows[0];
    assert_eq!((a.cpu_ms_total, a.wall_ms_total, a.net_bytes, a.tokens), (100, 120, 3_000, 750));
    assert_eq!((a.cpu_ms_hour, a.cpu_ms_minute, a.tokens_hour, a.net_bytes_hour), (70, 0, 250, 2_000), "the first call is over an hour old");
    assert_eq!((a.calls, a.errors, a.wakeups), (2, 1, 1));
    assert_eq!(rows[1].cpu_ms_total, 0, "nothing booked to b");
    // A plugin far above its expected memory is flagged.
    let mut big = plugin("c", 10);
    big.request.memory_mb = Some(10);
    s.register(big, 0);
    s.set_memory("c", 25 << 20).unwrap();
    assert!(s.activity(90 * MIN).rows[2].over_budget.as_deref().unwrap().contains("25 MB"));
}

#[test]
fn safety_limits_stop_sandboxed_calls_and_the_user_can_raise_them() {
    let mut s = ledger(4, 1, &[]);
    let mut user = Registration::new("c", "Third party", Layer::User);
    user.request.share = 10;
    s.register(user, 0);
    s.register(plugin("a", 10), 0);
    assert!(s.check_call("c", 6_000, 0, 0).unwrap().is_some());
    assert!(s.check_call("c", 10, 40 << 20, 0).unwrap().is_some());
    assert!(s.check_call("a", 60_000, 0, 0).unwrap().is_none(), "compiled-in plugins are measured, not stopped");
    assert_eq!(s.set_limits("c", Limits { call_ms: 1_000, memory_mb: 32 }), Err(Error::BelowDefault));
    s.set_limits("c", Limits { call_ms: 30_000, memory_mb: 256 }).unwrap();
    assert!(s.check_call("c", 6_000, 40 << 20, 0).unwrap().is_none());
    let row = s.activity(0).rows.into_iter().find(|r| r.plugin == "c").unwrap();
    assert_eq!(row.overruns, 2);
    assert!(row.over_budget.unwrap().contains("2 calls were stopped"));
    s.set_limits("c", Limits::default()).unwrap();
}

#[test]
fn live_permits_wait_for_a_slot_and_book_cpu() {
    let fake = Arc::new(FakeSignals::default());
    struct Shared(Arc<FakeSignals>);
    impl key_scheduler::SignalSource for Shared {
        fn read(&self) -> Signals {
            self.0.read()
        }
    }
    let live = Arc::new(Live::new(Policy { slots: 2, background_slots: 1, ..Policy::default() }, Box::new(Shared(fake.clone()))));
    live.with(|s, now| s.register(plugin("index", 100), now));
    let first = live.permit("index", Class::Background, Kind::Work).unwrap();
    let waiter = {
        let live = live.clone();
        std::thread::spawn(move || {
            let p = live.permit("index", Class::Background, Kind::Work).unwrap();
            let mut x = 0u64;
            for i in 0..2_000_000u64 {
                x = x.wrapping_mul(31).wrapping_add(i);
            }
            std::hint::black_box(x);
            drop(p);
        })
    };
    std::thread::sleep(std::time::Duration::from_millis(100));
    assert_eq!(live.with(|s, now| s.activity(now).rows[0].running), 1, "the second waits for the one background slot");
    drop(first);
    waiter.join().unwrap();
    let row = live.with(|s, now| s.activity(now).rows.remove(0));
    assert_eq!((row.calls, row.running, row.queued), (2, 0, 0));
    assert!(live.permit("unknown", Class::Background, Kind::Work).is_none());
    // Fake signals reach the ledger.
    fake.set(Signals { memory: Memory::Critical, ..Signals::default() });
    std::thread::sleep(std::time::Duration::from_millis(1_050));
    assert_eq!(live.with(|s, _| s.class_limit(Class::Background)), 0);
}

#[test]
fn background_gives_way_while_the_person_reads_and_comes_back_when_they_pause() {
    let mut s = ledger(4, 2, &[("org.key.search", 100), ("org.key.pdf", 100)]);
    let running = s.submit("org.key.search", Class::Background, Kind::Work, 0).unwrap();
    assert_eq!(s.dispatch(0), vec![running]);
    // A scroll in the reader: the running background work is asked to yield, nothing new starts.
    s.mark_interaction(1_000);
    assert!(s.reading(1_100));
    assert_eq!(s.preemptions(1_100), vec![running]);
    s.requeue(running, Usage::default(), 1_100).unwrap();
    assert!(s.dispatch(1_200).is_empty(), "background waits while the person reads");
    // What the person asks for runs as before.
    let asked = s.submit("org.key.pdf", Class::Interactive, Kind::Action, 1_200).unwrap();
    assert_eq!(s.dispatch(1_200), vec![asked]);
    // Half a second without input: background work starts again.
    assert!(!s.reading(1_600));
    assert_eq!(s.dispatch(1_600), vec![running]);
    // A long, continuous scroll does not starve it: after five seconds of one burst it runs.
    for t in (2_000..=7_500).step_by(250) {
        s.mark_interaction(t);
    }
    assert!(!s.reading(7_500), "a five-second burst lets background work through");
    assert_eq!(s.background_limit(7_500), 2);
    // …in slices: one second open in every five while the scroll goes on, never all the time.
    let mut open = 0;
    for t in (7_750..22_750).step_by(250) {
        s.mark_interaction(t);
        if !s.reading(t) {
            open += 250;
        }
    }
    assert_eq!(open, 3 * 1_000, "three one-second slices in fifteen seconds of scrolling, held the rest");
    // Stopping still frees it at once.
    assert!(!s.reading(23_100));
}

#[test]
fn a_jobs_when_condition_holds_it_until_it_is_true() {
    let mut s = ledger(4, 1, &[]);
    let mut sync = plugin("sync", 10);
    let when = Some(key_plugin_api::When("power.onBattery == false && network.online".into()));
    sync.request.jobs = vec![ScheduledJob { id: "pull".into(), action: "sync.pull".into(), every_secs: 60, class: Class::Background, when, grace: JobGrace::None, scope: Default::default() }];
    s.register(sync, 0);
    let due = |s: &Scheduler, now| s.due_jobs(now).len();
    assert_eq!(due(&s, MIN), 1, "on power and online");
    s.set_signals(Signals { on_power: false, ..Signals::default() });
    assert_eq!((due(&s, MIN), s.next_job_at(MIN)), (0, None), "held on battery");
    s.set_signals(Signals::default());
    s.set_context("network.online", Some(serde_json::json!(false)));
    assert_eq!(due(&s, MIN), 0, "held offline");
    // Asked to run now, it runs whatever its condition.
    s.run_now("sync", "pull").unwrap();
    assert_eq!(due(&s, MIN), 1);
    s.set_context("network.online", None);
    assert_eq!(s.tick(MIN).jobs.len(), 1);
}
