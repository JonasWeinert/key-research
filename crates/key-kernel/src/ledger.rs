//! The kernel's ledger as the only scheduler authority across processes (plugins.md §2.9,
//! §2.10). The workspace hosts keep no ledger of their own: over their existing channel (events
//! to main, which forwards them here, and requests back) they ask for background permits and
//! return them, and report what their calls, AI tokens and shown databases cost. The activity
//! monitor reads only this ledger.
//!
//! A permit waits in the ledger's queue like any task; when the ledger starts it, the kernel
//! sends `scheduler.permit.granted {host, ticket}` for main to hand to the host. Pausing a
//! plugin or critical pressure tells every host `scheduler.held {held, backgroundLimit}`.
use crate::{Kernel, KernelEvent, now_ms};
use key_scheduler::{Class, Kind, Limits, Residency, ResidentBudget, TaskId, Trigger, Usage};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

/// Remote permits: which host and ticket each ledger task belongs to.
#[derive(Default)]
pub struct Permits {
    tasks: BTreeMap<TaskId, (String, u64)>,
    granted: BTreeSet<TaskId>,
    held: Option<(Vec<String>, usize)>,
    signals_at: u64,
    /// The Mac's idle, power, thermal and memory signals (none in tests: a user at the keyboard).
    pub signals: Option<Box<dyn key_scheduler::SignalSource>>,
}

/// One thing a host reports.
#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Report {
    /// A command the person or a view asked for, booked to its plugin.
    Call { plugin: String, #[serde(default)] action: Option<String>, usage: Usage, ok: bool },
    /// Usage outside a call (AI tokens, network bytes).
    Usage { plugin: String, usage: Usage },
    /// A view shows, keeps warm or puts away a target (a database).
    Residency { plugin: String, target: String, state: String },
    /// The person clicked, typed, scrolled or zoomed in a host's window: background work in
    /// every host gives way until they pause (`Scheduler::mark_interaction`).
    Interaction,
    /// A host ran a plugin's background work without a permit: the kernel's grant did not come
    /// within the host's patience (120 s). The monitor shows it.
    PermitFallback { plugin: String },
}

#[derive(Debug, Deserialize)]
#[serde(tag = "control", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Control {
    Pause { plugin: String },
    Resume { plugin: String },
    Unload { plugin: String },
    Limits { plugin: String, call_ms: u32, memory_mb: u32 },
    Resident { plugin: String, granted: bool, #[serde(default)] budget: Option<ResidentBudget> },
}

fn class(name: Option<&str>) -> Class {
    serde_json::from_value(json!(name.unwrap_or("background"))).unwrap_or(Class::Background)
}

impl Kernel {
    /// A host asks for a slot for `plugin`'s background work. `Some(task)` when it waits in the
    /// ledger (granted later by event), `None` when it may run now (granted, or a plugin the
    /// ledger does not know, which runs unscheduled as before).
    pub fn permit_request(&mut self, host: &str, ticket: u64, plugin: &str, class_name: Option<&str>, kind: Option<&str>) -> Value {
        let now = now_ms();
        let kind: Kind = kind.and_then(|k| serde_json::from_value(json!(k)).ok()).unwrap_or(Kind::Work);
        let Ok(task) = self.scheduler.submit(plugin, class(class_name), kind, now) else {
            return json!({"task": null, "granted": true});
        };
        self.permits.tasks.insert(task, (host.to_string(), ticket));
        self.scheduler.dispatch(now);
        let granted = self.scheduler.is_running(task);
        if granted {
            self.permits.granted.insert(task);
        }
        json!({"task": task.0, "granted": granted})
    }

    /// The host's work is done: its usage is booked and the slot goes to the next.
    pub fn permit_finish(&mut self, task: u64, usage: Usage, ok: bool) -> Result<(), String> {
        let task = TaskId(task);
        self.permits.tasks.remove(&task);
        self.permits.granted.remove(&task);
        self.scheduler.finish(task, usage, ok, now_ms()).map_err(|e| e.to_string())
    }

    /// A host closed (or restarted): its permits go back.
    pub fn permits_release_host(&mut self, host: &str) {
        let tasks: Vec<TaskId> = self.permits.tasks.iter().filter(|(_, (h, _))| h == host).map(|(t, _)| *t).collect();
        for task in tasks {
            let _ = self.permit_finish(task.0, Usage::default(), false);
        }
    }

    /// What hosts report: calls, usage and residencies, booked to their plugins.
    pub fn report(&mut self, reports: Vec<Report>) -> usize {
        let now = now_ms();
        let mut booked = 0;
        for r in reports {
            let ok = match r {
                Report::Call { plugin, action, usage, ok } => {
                    let trigger = Trigger::Action(action.unwrap_or_default());
                    self.scheduler.record_call(&plugin, trigger, usage, ok, now).is_ok()
                }
                Report::Usage { plugin, usage } => self.scheduler.record(&plugin, usage, now).is_ok(),
                Report::Residency { plugin, target, state } => {
                    let residency = match state.as_str() {
                        "shown" => Residency::Shown,
                        "warm" => Residency::Warm,
                        _ => Residency::PutAway,
                    };
                    self.scheduler.set_residency(&plugin, &target, residency, now).is_ok()
                }
                Report::Interaction => {
                    self.scheduler.mark_interaction(now);
                    true
                }
                Report::PermitFallback { plugin } => self.scheduler.record_permit_fallback(&plugin, now).is_ok(),
            };
            booked += usize::from(ok);
        }
        booked
    }

    /// The monitor's controls (pause, resume, unload, limits, resident slots), for every host.
    pub fn control(&mut self, control: Control) -> Result<(), String> {
        let now = now_ms();
        let s = &mut self.scheduler;
        match control {
            Control::Pause { plugin } => s.pause(&plugin),
            Control::Resume { plugin } => s.resume(&plugin),
            Control::Unload { plugin } => s.unload(&plugin, now),
            Control::Limits { plugin, call_ms, memory_mb } => s.set_limits(&plugin, Limits { call_ms, memory_mb }),
            Control::Resident { plugin, granted, budget } => {
                if granted {
                    s.grant_resident(&plugin, budget.unwrap_or_default(), now)
                } else {
                    s.revoke_resident(&plugin, now)
                }
            }
        }
        .map_err(|e| e.to_string())
    }

    /// After every command: new signals at most once a second, permits the ledger started, and
    /// what hosts must hold. Each becomes an event for main.
    pub fn pump(&mut self) {
        let now = now_ms();
        if let Some(source) = &self.permits.signals
            && now.saturating_sub(self.permits.signals_at) >= 1000
        {
            self.permits.signals_at = now;
            self.scheduler.set_signals(source.read());
        }
        self.scheduler.dispatch(now);
        let started: Vec<(TaskId, String, u64)> = self
            .permits
            .tasks
            .iter()
            .filter(|(t, _)| !self.permits.granted.contains(t) && self.scheduler.is_running(**t))
            .map(|(t, (h, k))| (*t, h.clone(), *k))
            .collect();
        for (task, host, ticket) in started {
            self.permits.granted.insert(task);
            self.events.push(KernelEvent { name: "scheduler.permit.granted".into(), payload: json!({"host": host, "ticket": ticket, "task": task.0}) });
        }
        let preempted = self.scheduler.preemptions(now);
        self.forward_preemptions(&preempted);
        let held: Vec<String> = self.registry.order().iter().filter(|id| self.scheduler.held(id, Class::Background)).cloned().collect();
        let state = (held, self.scheduler.class_limit(Class::Background));
        if self.permits.held.as_ref() != Some(&state) {
            self.events.push(KernelEvent { name: "scheduler.held".into(), payload: json!({"held": state.0, "backgroundLimit": state.1}) });
            self.permits.held = Some(state);
        }
    }

    /// Running permits the ledger wants back (better work waits, the person is at the
    /// keyboard, a plugin was paused, pressure shrank the limit): each host is told
    /// `scheduler.permit.yield {host, ticket}` once, and its background loop gives the slot
    /// back at its next checkpoint and waits for a new one.
    pub(crate) fn forward_preemptions(&mut self, tasks: &[TaskId]) {
        for task in tasks {
            if let Some((host, ticket)) = self.permits.tasks.get(task) {
                self.events.push(KernelEvent { name: "scheduler.permit.yield".into(), payload: json!({"host": host, "ticket": ticket, "task": task.0}) });
            }
        }
    }

    /// What hosts hold now (their prelude after a restart).
    pub fn held_state(&self) -> Value {
        let held: Vec<&String> = self.registry.order().iter().filter(|id| self.scheduler.held(id, Class::Background)).collect();
        json!({"held": held, "backgroundLimit": self.scheduler.class_limit(Class::Background)})
    }

    pub fn waiting_permits(&self) -> usize {
        self.permits.tasks.len() - self.permits.granted.len()
    }
}
