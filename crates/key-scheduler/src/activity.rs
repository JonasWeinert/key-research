//! The activity monitor's rows (plugins.md §2.10): one per plugin, with state, usage over the
//! last minute and hour, limits and why a plugin is over budget.
use crate::{Layer, Limits, Ms, Pressure, ResidentBudget, Scheduler, Signals, Trigger, usage};
use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum State {
    /// Loaded with work queued or running.
    Active,
    /// Loaded, waiting for its idle timeout or kept warm.
    Idle,
    /// Loaded in a slot the user granted.
    Resident,
    /// Its background work is paused (by the user, or a resident slot under pressure).
    Paused,
    Unloaded,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityRow {
    pub plugin: String,
    pub name: String,
    pub layer: Layer,
    pub state: State,
    pub paused_by: Option<&'static str>,
    pub last_activation: Option<Trigger>,
    pub last_used: Ms,
    pub share: u8,
    pub cpu_ms_minute: u64,
    pub cpu_ms_hour: u64,
    pub cpu_ms_total: u64,
    pub wall_ms_total: u64,
    pub memory_bytes: u64,
    pub peak_memory_bytes: u64,
    pub net_bytes: u64,
    pub net_bytes_hour: u64,
    pub tokens: u64,
    pub tokens_hour: u64,
    pub wakeups: u64,
    pub wakeups_hour: u64,
    pub resident_ms: u64,
    pub calls: u64,
    pub errors: u64,
    pub overruns: u64,
    pub queued: usize,
    pub running: usize,
    pub views: usize,
    pub resident_requested: Option<String>,
    pub resident_grant: Option<ResidentBudget>,
    pub limits: Limits,
    pub default_limits: Limits,
    pub sandboxed: bool,
    pub jobs: Vec<JobRow>,
    /// Background work that ran without a permit in the last hour because the kernel did not
    /// answer within 120 s, and when the last did.
    pub permit_fallbacks: usize,
    pub last_permit_fallback: Option<Ms>,
    /// One line saying why it is over budget, when it is.
    pub over_budget: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobRow {
    pub id: String,
    pub every_secs: u32,
    pub last_run: Option<Ms>,
    pub running: bool,
    /// When it is due: a period after its last run, or the time it asked for.
    pub due_at: Ms,
    /// When the ledger will wake it as things stand; None while it runs, while its plugin is
    /// paused or while pressure holds jobs back.
    pub next_run: Option<Ms>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Activity {
    pub now: Ms,
    pub signals: Signals,
    pub borrowing: bool,
    pub pressure: Pressure,
    pub summary: String,
    pub slots: usize,
    pub background_limit: usize,
    pub rows: Vec<ActivityRow>,
}

fn mb(bytes: u64) -> u64 {
    bytes.div_ceil(1 << 20)
}

impl Scheduler {
    pub fn activity(&self, now: Ms) -> Activity {
        let context = self.job_context();
        let rows = self
            .accounts
            .values()
            .map(|a| {
                let (queued, running) = self.work_of(&a.registration.plugin);
                let minute = usage::window(&a.minutes, now, 1);
                let hour = usage::window(&a.minutes, now, 60);
                let pressure_paused = self.pressure_paused(&a.registration.plugin);
                let state = if a.user_paused || pressure_paused {
                    State::Paused
                } else if !a.loaded {
                    State::Unloaded
                } else if a.resident.is_some() {
                    State::Resident
                } else if queued + running > 0 || a.jobs.iter().any(|j| j.running) {
                    State::Active
                } else {
                    State::Idle
                };
                let mut over = Vec::new();
                if let Some(expected) = a.registration.request.memory_mb {
                    let used = mb(a.totals.memory_bytes);
                    if used > u64::from(expected) * 2 {
                        over.push(format!("Uses {used} MB of memory, more than twice the {expected} MB it expects"));
                    }
                }
                if let Some(budget) = a.resident {
                    if hour.cpu_ms > budget.cpu_ms_per_hour {
                        over.push(format!("Used {} s of CPU in the last hour; its resident slot allows {} s", hour.cpu_ms / 1000, budget.cpu_ms_per_hour / 1000));
                    }
                    if hour.wakeups > u64::from(budget.wakeups_per_hour) {
                        over.push(format!("Woke {} times in the last hour; its resident slot allows {}", hour.wakeups, budget.wakeups_per_hour));
                    }
                    if mb(a.totals.memory_bytes) > u64::from(budget.memory_mb) {
                        over.push(format!("Uses {} MB of memory; its resident slot allows {} MB", mb(a.totals.memory_bytes), budget.memory_mb));
                    }
                }
                let fallbacks = a.permit_fallbacks.iter().filter(|at| now.saturating_sub(**at) <= 3_600_000).count();
                if fallbacks > 0 {
                    over.push(format!("Its background work ran {fallbacks} time{} without a slot in the last hour: Key's kernel did not answer within 2 minutes", if fallbacks == 1 { "" } else { "s" }));
                }
                if hour.overruns > 0 {
                    let n = hour.overruns;
                    over.push(format!("{n} call{} stopped at its safety limit in the last hour", if n == 1 { " was" } else { "s were" }));
                }
                ActivityRow {
                    plugin: a.registration.plugin.clone(),
                    name: a.registration.name.clone(),
                    layer: a.registration.layer,
                    state,
                    paused_by: if a.user_paused { Some("user") } else if pressure_paused { Some("pressure") } else { None },
                    last_activation: a.last_reason.clone(),
                    last_used: a.last_used,
                    share: a.registration.request.share,
                    cpu_ms_minute: minute.cpu_ms,
                    cpu_ms_hour: hour.cpu_ms,
                    cpu_ms_total: a.totals.cpu_ms,
                    wall_ms_total: a.totals.wall_ms,
                    memory_bytes: a.totals.memory_bytes,
                    peak_memory_bytes: a.totals.peak_memory_bytes,
                    net_bytes: a.totals.net_bytes,
                    net_bytes_hour: hour.net_bytes,
                    tokens: a.totals.tokens,
                    tokens_hour: hour.tokens,
                    wakeups: a.totals.wakeups,
                    wakeups_hour: hour.wakeups,
                    resident_ms: a.resident_ms(now),
                    calls: a.totals.calls,
                    errors: a.totals.errors,
                    overruns: a.totals.overruns,
                    queued,
                    running,
                    views: a.residencies.len(),
                    resident_requested: a.registration.request.resident.as_ref().map(|r| r.reason.clone()),
                    resident_grant: a.resident,
                    limits: a.limits,
                    default_limits: Limits::default(),
                    sandboxed: a.registration.sandboxed,
                    permit_fallbacks: fallbacks,
                    last_permit_fallback: a.permit_fallbacks.back().copied(),
                    jobs: a
                        .jobs
                        .iter()
                        .map(|j| JobRow {
                            id: j.job.id.clone(),
                            every_secs: j.job.every_secs,
                            last_run: j.last_run,
                            running: j.running,
                            due_at: j.due_at(self.test_cadence),
                            next_run: if a.user_paused { None } else { j.next_run(&self.signals, self.test_cadence, &context).map(|at| at.max(now)) },
                        })
                        .collect(),
                    over_budget: (!over.is_empty()).then(|| over.join("; ")),
                }
            })
            .collect();
        Activity {
            now,
            signals: self.signals,
            borrowing: self.signals.borrowing(),
            pressure: self.signals.pressure(),
            summary: self.signals.summary(),
            slots: self.policy.slots,
            background_limit: self.class_limit(crate::Class::Background),
            rows,
        }
    }
}
