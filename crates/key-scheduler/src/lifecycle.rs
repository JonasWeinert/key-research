//! Plugins load on demand and sleep when idle: activation by an action, an event filter, a
//! shown view or a due job; idle unload (the most recently used stay warm); resident slots the
//! user grants; scheduled jobs woken at a good time; pause and resume.
use crate::{Class, Error, Ms, Pressure, ScheduledJob, Scheduler, pattern_matches};
use key_plugin_api::{JobGrace, JobScope};
use serde::{Deserialize, Serialize};

/// Why a plugin was loaded (the monitor's "last activation reason").
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", content = "name", rename_all = "camelCase")]
pub enum Trigger {
    Action(String),
    Event(String),
    Job(String),
    /// A view shows its data (residency `shown` or `warm`).
    View(String),
    /// Its resident slot.
    Resident,
    /// Work it queued itself.
    Work,
}

/// A view's hold on a plugin's data: B1's database residency and main's viewer residency.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Residency {
    Shown,
    Warm,
    PutAway,
}

/// What the user allows a resident plugin per hour, and its memory.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResidentBudget {
    pub cpu_ms_per_hour: u64,
    pub memory_mb: u32,
    pub wakeups_per_hour: u32,
}

impl Default for ResidentBudget {
    /// One minute of CPU an hour, 64 MB, a wake-up a minute.
    fn default() -> Self {
        Self { cpu_ms_per_hour: 60_000, memory_mb: 64, wakeups_per_hour: 60 }
    }
}

#[derive(Clone, Debug)]
pub(crate) struct JobState {
    pub job: ScheduledJob,
    pub last_run: Option<Ms>,
    pub since: Ms,
    pub running: bool,
    /// When the job itself asked to run next (an adaptive pace), instead of a period after its
    /// last run.
    pub next_at: Option<Ms>,
    /// Its plugin asked to run it now (`run_now`): it runs at the next tick, whatever its grace.
    pub requested: bool,
}

/// The shortest and longest wait a job may ask for after a run (`job_done_next`).
pub const JOB_NEXT_MIN: Ms = 1_000;
pub const JOB_NEXT_MAX: Ms = 7 * 24 * 3_600_000;

impl JobState {
    pub fn new(job: ScheduledJob, now: Ms) -> Self {
        Self { job, last_run: None, since: now, running: false, next_at: None, requested: false }
    }
    /// When it is due: the time it asked for, else a period after its last run; test mode's
    /// shorter cadence caps either.
    pub(crate) fn due_at(&self, test_cadence: Option<Ms>) -> Ms {
        let period = u64::from(self.job.every_secs) * 1000;
        let last = self.last_run.unwrap_or(self.since);
        let due = self.next_at.unwrap_or(last + period);
        test_cadence.map_or(due, |c| due.min(last + c))
    }

    /// When the ledger will wake it, as things stand: at once when its plugin asked for it or
    /// when it has no grace, at once while the user is away (or in test mode), else after its
    /// grace. None while it runs or while pressure holds jobs back.
    /// A job whose `when` does not hold (or does not parse) is held until it does; one its
    /// plugin asked to run now runs anyway.
    pub(crate) fn next_run(&self, signals: &crate::Signals, test_cadence: Option<Ms>, context: &std::collections::BTreeMap<String, serde_json::Value>) -> Option<Ms> {
        if self.running {
            return None;
        }
        let due = self.due_at(test_cadence);
        if self.requested {
            return Some(0);
        }
        if self.job.when.as_ref().is_some_and(|w| !w.eval(context).unwrap_or(false)) {
            return None;
        }
        if self.job.grace == JobGrace::None {
            return Some(due);
        }
        if signals.pressure() == Pressure::Critical {
            return None;
        }
        if test_cadence.is_some() || signals.borrowing() {
            return Some(due);
        }
        if signals.pressure() != Pressure::None {
            return None;
        }
        Some(due + job_grace_for(self.job.every_secs, self.job.grace, signals.on_power && !signals.low_power_mode))
    }
}

/// The kernel wakes `plugin` to run its `action` for job `job`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobWake {
    pub plugin: String,
    pub job: String,
    pub action: String,
    pub class: Class,
    /// In each running workspace, or once for the app.
    pub scope: JobScope,
}

/// What a tick asks of the process: plugins to unload, jobs to run, work to yield.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Tick {
    pub unload: Vec<String>,
    pub jobs: Vec<JobWake>,
    pub preempt: Vec<crate::TaskId>,
}

/// How long a due job may wait for the user to step away before it runs anyway: half its
/// period, at least a minute, at most six hours. On battery it waits four times as long.
pub fn job_grace(every_secs: u32, on_power: bool) -> Ms {
    job_grace_for(every_secs, JobGrace::Default, on_power)
}

/// A job's grace by its manifest's `grace`: the default above; one period (a job under a
/// minute that opted in to keep its pace); or none (it runs when due, as a timer did).
pub fn job_grace_for(every_secs: u32, grace: JobGrace, on_power: bool) -> Ms {
    let period = u64::from(every_secs) * 1000;
    let base = match grace {
        JobGrace::Default => (period / 2).clamp(60_000, 6 * 3_600_000),
        JobGrace::Period => period.min(6 * 3_600_000),
        JobGrace::None => return 0,
    };
    if on_power { base } else { base * 4 }
}

impl Scheduler {
    /// Loads `plugin` if it is not loaded (counting a wake-up) and marks it used. Answers
    /// whether it was loaded now.
    pub fn activate(&mut self, plugin: &str, trigger: Trigger, now: Ms) -> Result<bool, Error> {
        let account = self.account_mut(plugin)?;
        let woke = !account.loaded;
        if woke {
            account.loaded = true;
            account.loaded_since = Some(now);
            account.totals.wakeups += 1;
            crate::usage::minute_mut(&mut account.minutes, now).wakeups += 1;
            account.job_only = matches!(trigger, Trigger::Job(_));
        } else if !matches!(trigger, Trigger::Job(_)) {
            account.job_only = false;
        }
        if !matches!(trigger, Trigger::Work) || woke || account.last_reason.is_none() {
            account.last_reason = Some(trigger);
        }
        account.last_used = now;
        Ok(woke)
    }

    /// A call to `action`: activates its owner. Answers the owner.
    pub fn invoke(&mut self, action: &str, now: Ms) -> Option<String> {
        let owner = self.owner_of(action)?.to_string();
        self.activate(&owner, Trigger::Action(action.into()), now).ok()?;
        Some(owner)
    }

    /// An event fired: activates every plugin whose declared filter matches it.
    pub fn event(&mut self, name: &str, now: Ms) -> Vec<String> {
        let matching: Vec<String> =
            self.accounts.values().filter(|a| a.registration.events.iter().any(|p| pattern_matches(p, name))).map(|a| a.registration.plugin.clone()).collect();
        for plugin in &matching {
            let _ = self.activate(plugin, Trigger::Event(name.into()), now);
        }
        matching
    }

    /// A view shows, keeps warm or puts away `target` (a database, a reader) of `plugin`.
    /// Shown and warm targets keep the plugin loaded.
    pub fn set_residency(&mut self, plugin: &str, target: &str, residency: Residency, now: Ms) -> Result<(), Error> {
        if residency != Residency::PutAway {
            self.activate(plugin, Trigger::View(target.into()), now)?;
        }
        let account = self.account_mut(plugin)?;
        if residency == Residency::PutAway {
            account.residencies.remove(target);
        } else {
            account.residencies.insert(target.into(), residency);
        }
        account.last_used = now;
        Ok(())
    }

    /// The user grants `plugin` the resident slot it asked for, with its own budget.
    pub fn grant_resident(&mut self, plugin: &str, budget: ResidentBudget, now: Ms) -> Result<(), Error> {
        let account = self.account_mut(plugin)?;
        if account.registration.request.resident.is_none() {
            return Err(Error::ResidentNotRequested);
        }
        account.resident = Some(budget);
        self.activate(plugin, Trigger::Resident, now)?;
        Ok(())
    }

    pub fn revoke_resident(&mut self, plugin: &str, now: Ms) -> Result<(), Error> {
        let account = self.account_mut(plugin)?;
        account.resident = None;
        account.last_used = now;
        Ok(())
    }

    /// The user pauses a plugin's background work: its queued background tasks wait, its
    /// running ones yield, its jobs are not woken. What the user asks of it still runs.
    pub fn pause(&mut self, plugin: &str) -> Result<(), Error> {
        self.account_mut(plugin)?.user_paused = true;
        Ok(())
    }

    pub fn resume(&mut self, plugin: &str) -> Result<(), Error> {
        self.account_mut(plugin)?.user_paused = false;
        Ok(())
    }

    /// Unloads now (the monitor's Unload now); its state stays in its storage.
    pub fn unload(&mut self, plugin: &str, now: Ms) -> Result<(), Error> {
        let (queued, running) = self.work_of(plugin);
        let account = self.account_mut(plugin)?;
        if account.loaded && queued + running == 0 {
            account.close(now);
        }
        Ok(())
    }

    /// Whether a resident plugin is paused by pressure (its slot stays granted).
    pub fn pressure_paused(&self, plugin: &str) -> bool {
        self.accounts.get(plugin).is_some_and(|a| a.resident.is_some()) && self.signals.pressure() == Pressure::Critical
    }

    /// A job is done: it runs next a full period from now (missed periods run once, not
    /// again for each), and a plugin woken only for it goes back to sleep.
    pub fn job_done(&mut self, plugin: &str, job: &str, ok: bool, now: Ms) -> Result<(), Error> {
        self.job_done_next(plugin, job, ok, None, now)
    }

    /// A job is done and says when it wants to run next (`next_in` ms from now, between a
    /// second and a week; a pace of its own, e.g. sooner while things change). None keeps its
    /// period.
    pub fn job_done_next(&mut self, plugin: &str, job: &str, ok: bool, next_in: Option<Ms>, now: Ms) -> Result<(), Error> {
        let account = self.account_mut(plugin)?;
        if let Some(state) = account.jobs.iter_mut().find(|j| j.job.id == job) {
            state.running = false;
            state.requested = false;
            state.last_run = Some(now);
            state.next_at = next_in.map(|ms| now + ms.clamp(JOB_NEXT_MIN, JOB_NEXT_MAX));
        }
        account.totals.calls += 1;
        if !ok {
            account.totals.errors += 1;
        }
        Ok(())
    }

    /// The plugin asks to run its job `job` now (a window got focus, say): it runs at the next
    /// tick, whatever its grace or the Mac's state; not while the person paused the plugin.
    /// Answers whether it was queued: not while it runs already (that run covers it).
    pub fn run_now(&mut self, plugin: &str, job: &str) -> Result<bool, Error> {
        let account = self.account_mut(plugin)?;
        let paused = account.user_paused;
        let state = account.jobs.iter_mut().find(|j| j.job.id == job).ok_or(Error::NoSuchJob)?;
        if state.running || paused {
            return Ok(false);
        }
        state.requested = true;
        Ok(true)
    }

    /// When the next job would be woken, as things stand (never before `now`): what a caller
    /// polling for due jobs should wait for. None when no job can run (all running, paused, or
    /// held back by pressure).
    pub fn next_job_at(&self, now: Ms) -> Option<Ms> {
        let context = self.job_context();
        self.accounts
            .values()
            .filter(|a| !a.user_paused)
            .flat_map(|a| a.jobs.iter())
            .filter_map(|j| j.next_run(&self.signals, self.test_cadence, &context))
            .min()
            .map(|at| at.max(now))
    }

    /// The scheduler's clock: wakes due jobs at a good time, unloads idle plugins, books
    /// resident time and names work to yield. The jobs it names are running from now on, so
    /// only the caller that runs them (and reports each done) ticks this way.
    pub fn tick(&mut self, now: Ms) -> Tick {
        self.tick_with(now, true)
    }

    /// The clock without the jobs: unloads, resident time and work to yield, while due jobs
    /// stay due for whoever runs them (a tick that took them would leave them running forever).
    pub fn housekeep(&mut self, now: Ms) -> Tick {
        self.tick_with(now, false)
    }

    /// What a job's `when` is evaluated against (plugins.md §2.6 environment keys): the Mac's
    /// signals (`power.onBattery`, `power.lowPowerMode`, `thermal`, `memory`, `user.idleSecs`,
    /// `user.away`, `pressure`), `platform`, and keys the kernel sets (`network.online`, true
    /// until told otherwise; [`Scheduler::set_context`]).
    pub fn job_context(&self) -> std::collections::BTreeMap<String, serde_json::Value> {
        use serde_json::json;
        let s = &self.signals;
        let mut cx = std::collections::BTreeMap::new();
        cx.insert("platform".into(), json!("macos"));
        cx.insert("network.online".into(), json!(true));
        cx.insert("power.onBattery".into(), json!(!s.on_power));
        cx.insert("power.lowPowerMode".into(), json!(s.low_power_mode));
        cx.insert("thermal".into(), serde_json::to_value(s.thermal).unwrap_or_default());
        cx.insert("memory".into(), serde_json::to_value(s.memory).unwrap_or_default());
        cx.insert("pressure".into(), serde_json::to_value(s.pressure()).unwrap_or_default());
        cx.insert("user.idleSecs".into(), json!(s.user_idle_secs));
        cx.insert("user.away".into(), json!(s.borrowing()));
        cx.extend(self.context.clone());
        cx
    }

    /// Sets an environment key jobs' `when` conditions read (`network.online`); `None` removes it.
    pub fn set_context(&mut self, key: &str, value: Option<serde_json::Value>) {
        match value {
            Some(v) => {
                self.context.insert(key.into(), v);
            }
            None => {
                self.context.remove(key);
            }
        }
    }

    /// The jobs a tick would wake now, without waking them.
    pub fn due_jobs(&self, now: Ms) -> Vec<JobWake> {
        let context = self.job_context();
        self.accounts
            .values()
            .filter(|a| !a.user_paused)
            .flat_map(|a| a.jobs.iter().map(move |state| (a, state)))
            .filter(|(_, state)| state.next_run(&self.signals, self.test_cadence, &context).is_some_and(|at| now >= at))
            .map(|(a, state)| JobWake { plugin: a.registration.plugin.clone(), job: state.job.id.clone(), action: state.job.action.clone(), class: state.job.class, scope: state.job.scope })
            .collect()
    }

    fn tick_with(&mut self, now: Ms, take_jobs: bool) -> Tick {
        let mut tick = Tick { preempt: self.preemptions(now), ..Tick::default() };
        // Jobs: never early; while the user is away (borrowing) at once, otherwise after a
        // grace, never under critical pressure.
        if take_jobs {
            let wakes = self.due_jobs(now);
            for wake in &wakes {
                if let Some(state) = self.accounts.get_mut(&wake.plugin).and_then(|a| a.jobs.iter_mut().find(|j| j.job.id == wake.job)) {
                    state.running = true;
                    state.requested = false;
                }
                let _ = self.activate(&wake.plugin, Trigger::Job(wake.job.clone()), now);
            }
            tick.jobs = wakes;
        }
        // Idle unload: not resident, nothing queued or running, no job running, no view
        // holding it, past its idle timeout and not among the warm most recently used. One
        // woken only for a job sleeps as soon as the job is done.
        let busy: std::collections::BTreeSet<String> = self.tasks.values().map(|t| t.plugin.clone()).collect();
        let mut recent: Vec<(&String, Ms)> = self.accounts.iter().filter(|(_, a)| a.loaded && !a.job_only).map(|(id, a)| (id, a.last_used)).collect();
        recent.sort_by_key(|(_, used)| std::cmp::Reverse(*used));
        let warm: std::collections::BTreeSet<String> = recent.iter().take(self.policy.warm).map(|(id, _)| (*id).clone()).collect();
        for (id, account) in self.accounts.iter_mut() {
            if !account.loaded || account.resident.is_some() || busy.contains(id) || !account.residencies.is_empty() || account.jobs.iter().any(|j| j.running) {
                continue;
            }
            let idle_for = now.saturating_sub(account.last_used);
            let timeout = u64::from(account.registration.request.idle_unload_secs) * 1000;
            if account.job_only || (idle_for >= timeout && !warm.contains(id)) {
                account.close(now);
                tick.unload.push(id.clone());
            }
        }
        tick
    }
}

impl crate::Account {
    fn close(&mut self, now: Ms) {
        if let Some(since) = self.loaded_since.take() {
            self.totals.resident_ms += now.saturating_sub(since);
        }
        self.loaded = false;
        self.job_only = false;
    }

    /// Time loaded so far, including the current stretch.
    pub fn resident_ms(&self, now: Ms) -> u64 {
        self.totals.resident_ms + self.loaded_since.map_or(0, |since| now.saturating_sub(since))
    }
}
