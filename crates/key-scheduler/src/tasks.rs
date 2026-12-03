//! Tasks in the ledger: submitted, dispatched by class, share and age, preempted and requeued.
use crate::{Class, Error, Ms, Pressure, Scheduler, Trigger, Usage};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub struct TaskId(pub u64);

/// What a task is, for the monitor's call counts.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Action,
    Hook,
    Event,
    Render,
    Job,
    /// Bulk work a plugin runs on its own (indexing, a feed poll, a fill run).
    Work,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum State {
    Queued,
    Running,
}

#[derive(Clone, Debug)]
pub(crate) struct Task {
    pub plugin: String,
    pub class: Class,
    pub kind: Kind,
    pub state: State,
    pub enqueued: Ms,
    /// Order within a plugin: first in, first out (kept when a task is requeued).
    pub seq: u64,
    pub started: Ms,
    pub yield_requested: bool,
}

/// One pass of stride scheduling for a share of `1..=100`.
const STRIDE: u64 = 1 << 20;
fn stride(share: u8) -> u64 {
    STRIDE / u64::from(share.clamp(1, 100))
}

fn rank(class: Class) -> usize {
    class as usize
}

fn low(class: Class) -> bool {
    class >= Class::Background
}

impl Scheduler {
    /// Queues work for `plugin` at `class`; a plugin that had nothing to do joins at the
    /// ledger's virtual time (no credit for having slept). Activates the plugin.
    pub fn submit(&mut self, plugin: &str, class: Class, kind: Kind, now: Ms) -> Result<TaskId, Error> {
        let had_work = self.tasks.values().any(|t| t.plugin == plugin);
        let virtual_time = self.virtual_time;
        let account = self.account_mut(plugin)?;
        if !had_work {
            account.pass = account.pass.max(virtual_time);
        }
        let trigger = match kind {
            Kind::Job => None,
            Kind::Event => Some(Trigger::Event(String::new())),
            _ => Some(Trigger::Work),
        };
        if let Some(trigger) = trigger {
            self.activate(plugin, trigger, now)?;
        }
        let id = TaskId(self.next_task);
        self.next_task += 1;
        self.tasks.insert(id, Task { plugin: plugin.into(), class, kind, state: State::Queued, enqueued: now, seq: id.0, started: 0, yield_requested: false });
        Ok(id)
    }

    /// How many tasks of `class` may run at once now.
    pub fn class_limit(&self, class: Class) -> usize {
        let slots = self.policy.slots;
        if !low(class) {
            return slots;
        }
        if self.signals.borrowing() {
            return slots;
        }
        match (class, self.signals.pressure()) {
            (_, Pressure::Critical) => 0,
            (Class::Idle, Pressure::Shed) => 0,
            (_, Pressure::Shed) => 1,
            (Class::Idle, Pressure::None) => 1.min(self.policy.background_slots),
            _ => self.policy.background_slots.max(1),
        }
    }

    /// Background and idle work that may run at `now`: the class limit, or none while the
    /// person is reading.
    pub fn background_limit(&self, now: Ms) -> usize {
        if self.reading(now) { 0 } else { self.class_limit(Class::Background) }
    }

    fn running(&self, low_only: bool) -> usize {
        self.tasks.values().filter(|t| t.state == State::Running && (!low_only || low(t.class))).count()
    }

    fn running_of(&self, class: Class) -> usize {
        self.tasks.values().filter(|t| t.state == State::Running && t.class == class).count()
    }

    /// Whether `plugin`'s work of `class` is held: background and idle work of a plugin the
    /// user paused. (What the user asks for themselves still runs.)
    pub fn held(&self, plugin: &str, class: Class) -> bool {
        low(class) && self.accounts.get(plugin).is_some_and(|a| a.user_paused)
    }

    /// Effective rank for ordering: one class better per `aging_ms` waited, at best foreground.
    fn effective(&self, task: &crate::tasks::Task, now: Ms) -> usize {
        let r = rank(task.class);
        if r == 0 {
            return 0;
        }
        let aged = (now.saturating_sub(task.enqueued) / self.policy.aging_ms.max(1)) as usize;
        r.saturating_sub(aged).max(1)
    }

    /// Starts every queued task that may run now, best first, and answers them.
    pub fn dispatch(&mut self, now: Ms) -> Vec<crate::TaskId> {
        let mut started = Vec::new();
        loop {
            if self.running(false) >= self.policy.slots {
                break;
            }
            let Some(id) = self.pick(now) else { break };
            let share = self.tasks.get(&id).and_then(|t| self.accounts.get(&t.plugin)).map(|a| a.registration.request.share).unwrap_or(10);
            let task = self.tasks.get_mut(&id).expect("picked");
            task.state = State::Running;
            task.started = now;
            task.yield_requested = false;
            let plugin = task.plugin.clone();
            if let Some(account) = self.accounts.get_mut(&plugin) {
                self.virtual_time = self.virtual_time.max(account.pass);
                account.pass += stride(share);
                account.last_used = now;
            }
            started.push(id);
        }
        started
    }

    /// The next task to start: admissible for its class, then best effective class, then the
    /// plugin with the lowest pass, then first in.
    fn pick(&self, now: Ms) -> Option<crate::TaskId> {
        let low_running = self.running(true);
        self.tasks
            .iter()
            .filter(|(_, t)| t.state == State::Queued && !self.held(&t.plugin, t.class))
            .filter(|(_, t)| !low(t.class) || (low_running < self.background_limit(now) && self.running_of(t.class) < self.class_limit(t.class)))
            .min_by_key(|(_, t)| (self.effective(t, now), self.accounts.get(&t.plugin).map_or(u64::MAX, |a| a.pass), t.seq))
            .map(|(id, _)| *id)
    }

    /// Running background and idle tasks that should yield now: over their class's (new)
    /// limit, paused by the user, or holding a slot better work waits for. Each is named
    /// once; the holder sees it in [`Scheduler::should_yield`] and calls [`Scheduler::requeue`].
    pub fn preemptions(&mut self, now: Ms) -> Vec<crate::TaskId> {
        let mut running: Vec<(crate::TaskId, Class, Ms, bool)> =
            self.tasks.iter().filter(|(_, t)| t.state == State::Running && low(t.class) && !t.yield_requested).map(|(id, t)| (*id, t.class, t.started, self.held(&t.plugin, t.class))).collect();
        // The most recently started yields first: it loses the least work.
        running.sort_by_key(|(id, class, started, _)| (std::cmp::Reverse(*class), std::cmp::Reverse(*started), std::cmp::Reverse(*id)));
        let mut out: Vec<crate::TaskId> = running.iter().filter(|r| r.3).map(|r| r.0).collect();
        let mut low_count = self.tasks.values().filter(|t| t.state == State::Running && low(t.class) && !t.yield_requested).count() - out.len();
        let limit = self.background_limit(now);
        for class in [Class::Idle, Class::Background] {
            let mut of_class = running.iter().filter(|r| r.1 == class && !r.3).count();
            for r in running.iter().filter(|r| r.1 == class && !r.3) {
                if (low_count > limit || of_class > self.class_limit(class).min(limit)) && !out.contains(&r.0) {
                    out.push(r.0);
                    low_count -= 1;
                    of_class -= 1;
                }
            }
        }
        // Better work waiting with every slot taken: one low task yields per waiting task.
        let waiting_better = self.tasks.values().filter(|t| t.state == State::Queued && !low(t.class) && !self.held(&t.plugin, t.class)).count();
        let free = self.policy.slots.saturating_sub(self.running(false) - out.len());
        let mut need = waiting_better.saturating_sub(free);
        for r in &running {
            if need == 0 {
                break;
            }
            if !out.contains(&r.0) {
                out.push(r.0);
                need -= 1;
            }
        }
        for id in &out {
            if let Some(task) = self.tasks.get_mut(id) {
                task.yield_requested = true;
            }
        }
        out
    }

    pub fn should_yield(&self, id: crate::TaskId) -> bool {
        self.tasks.get(&id).is_some_and(|t| t.yield_requested)
    }

    /// A yielded task goes back to the queue, keeping its place and its age.
    pub fn requeue(&mut self, id: crate::TaskId, usage: Usage, now: Ms) -> Result<(), Error> {
        let task = self.tasks.get_mut(&id).ok_or(Error::UnknownTask)?;
        task.state = State::Queued;
        task.yield_requested = false;
        let plugin = task.plugin.clone();
        self.record(&plugin, usage, now)
    }

    /// The task is done (or failed): its usage is booked to its plugin.
    pub fn finish(&mut self, id: crate::TaskId, usage: Usage, ok: bool, now: Ms) -> Result<(), Error> {
        let task = self.tasks.remove(&id).ok_or(Error::UnknownTask)?;
        self.record(&task.plugin, usage, now)?;
        let account = self.account_mut(&task.plugin)?;
        account.totals.calls += 1;
        if !ok {
            account.totals.errors += 1;
        }
        account.last_used = now;
        Ok(())
    }

    /// A queued task its holder stopped waiting for (it did not run): it leaves the queue,
    /// nothing is booked. A task that started meanwhile is left to `finish`.
    pub fn withdraw(&mut self, id: crate::TaskId) -> bool {
        if self.tasks.get(&id).is_some_and(|t| t.state == State::Queued) {
            self.tasks.remove(&id);
            return true;
        }
        false
    }

    /// Whether the task runs now.
    pub fn is_running(&self, id: crate::TaskId) -> bool {
        self.tasks.get(&id).is_some_and(|t| t.state == State::Running)
    }

    pub(crate) fn work_of(&self, plugin: &str) -> (usize, usize) {
        let queued = self.tasks.values().filter(|t| t.plugin == plugin && t.state == State::Queued).count();
        let running = self.tasks.values().filter(|t| t.plugin == plugin && t.state == State::Running).count();
        (queued, running)
    }

    /// The plugin's tasks, for callers that drop a plugin's work.
    pub fn tasks_of(&self, plugin: &str) -> Vec<crate::TaskId> {
        self.tasks.iter().filter(|(_, t)| t.plugin == plugin).map(|(id, _)| *id).collect()
    }

    pub fn task_kind(&self, id: crate::TaskId) -> Option<Kind> {
        self.tasks.get(&id).map(|t| t.kind)
    }
}
