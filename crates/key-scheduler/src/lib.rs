//! The sealed `kernel.scheduler` (plugins.md §2.9, §2.10). One ledger over key-store's priority
//! classes in which every task, job, call and residency belongs to a plugin:
//!
//! - **Classes first.** A better class always goes first; background and idle work run in a few
//!   slots and yield when better work waits ([`Scheduler::dispatch`], [`Scheduler::preemptions`]).
//! - **Shares, not caps.** Within a class, plugins with work get slots in proportion to their
//!   share by stride scheduling; a plugin alone may use every slot its class has.
//! - **Idle borrowing.** While the user is away, the Mac is on power, cool and has memory to
//!   spare ([`signals`]), background work expands into every free slot; it shrinks back at once.
//! - **On demand.** A plugin loads when one of its actions runs, an event it filters for fires,
//!   a job is due or a view shows its data, and unloads after its idle timeout. Only the user's
//!   grant keeps one resident, with its own budget, still paused under pressure.
//! - **Budgets.** CPU, memory, network bytes, AI tokens, wake-ups and resident time per plugin;
//!   per-call time and memory limits are safety limits the user can raise ([`Limits`]).
//!
//! The ledger is plain data driven by explicit times (`now` in milliseconds), so every rule is
//! tested without sleeping. [`live::Live`] wraps it for a process: real clocks, the Mac's
//! signals and blocking background permits.
pub mod activity;
pub mod first_party;
pub mod helper;
pub mod lifecycle;
pub mod live;
pub mod queue;
pub mod signals;
pub mod tasks;
pub mod usage;

pub use activity::{Activity, ActivityRow};
pub use key_plugin_api::{Class, CommandScheduling, JobGrace, JobScope, Layer, Resident, ScheduledJob, SchedulerRequest};
pub use lifecycle::{JobWake, Residency, ResidentBudget, Tick, Trigger};
pub use signals::{Memory, Pressure, SignalSource, Signals, Thermal};
pub use tasks::{Kind, TaskId};
pub use usage::{Limits, Usage};

use std::collections::{BTreeMap, VecDeque};

pub type PluginId = String;
/// Milliseconds on the caller's clock.
pub type Ms = u64;

/// What the ledger knows of a plugin: from its manifest, through the kernel's registry (K1).
#[derive(Clone, Debug)]
pub struct Registration {
    pub plugin: PluginId,
    pub name: String,
    pub layer: Layer,
    pub request: SchedulerRequest,
    /// Action names and `a.b.*` patterns the plugin provides: calling one activates it.
    pub actions: Vec<String>,
    /// Event filters (names or `a.b.*` patterns): a matching event activates it.
    pub events: Vec<String>,
    /// Sandboxed runtimes (WASM, JS worker) are stopped at their limits; compiled-in Rust is
    /// only measured.
    pub sandboxed: bool,
}

impl Registration {
    pub fn new(plugin: &str, name: &str, layer: Layer) -> Self {
        let share = if matches!(layer, Layer::Core | Layer::Kernel | Layer::Shell) { 100 } else { 10 };
        Self {
            plugin: plugin.into(),
            name: name.into(),
            layer,
            request: SchedulerRequest { share, idle_unload_secs: 60, resident: None, memory_mb: None, jobs: Vec::new(), commands: Vec::new() },
            actions: Vec::new(),
            events: Vec::new(),
            sandboxed: matches!(layer, Layer::User),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Error {
    UnknownPlugin,
    /// A resident slot is granted only to a plugin that asked for one.
    ResidentNotRequested,
    /// Limits are raised, never set below the defaults.
    BelowDefault,
    UnknownTask,
    /// The plugin has no job by that id.
    NoSuchJob,
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Error::UnknownPlugin => "No such plugin",
            Error::NoSuchJob => "No such job",
            Error::ResidentNotRequested => "This plugin did not ask for a resident slot",
            Error::BelowDefault => "Limits can be raised, not set below Key's defaults",
            Error::UnknownTask => "No such task",
        })
    }
}

/// Tunables; [`Policy::for_machine`] sizes them for this Mac.
#[derive(Clone, Copy, Debug)]
pub struct Policy {
    /// Work that runs at once, all classes together.
    pub slots: usize,
    /// Background and idle work at once while the user is busy (a floor of one).
    pub background_slots: usize,
    /// Waiting this long counts one class better (never level with interactive).
    pub aging_ms: Ms,
    /// The most recently used plugins that stay loaded past their idle timeout.
    pub warm: usize,
}

impl Policy {
    pub fn for_machine() -> Self {
        let cores = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4);
        Self { slots: cores.max(2), background_slots: (cores / 4).max(1), ..Self::default() }
    }
}

impl Default for Policy {
    fn default() -> Self {
        // `warm` follows viewer-residency.ts's WARM_VIEWERS = 2.
        Self { slots: 4, background_slots: 1, aging_ms: 2_000, warm: 2 }
    }
}

/// A plugin's place in the ledger.
#[derive(Clone, Debug)]
pub struct Account {
    pub registration: Registration,
    /// Stride scheduling: the plugin with the lowest pass goes next within a class.
    pub(crate) pass: u64,
    pub loaded: bool,
    pub last_used: Ms,
    pub last_reason: Option<Trigger>,
    pub user_paused: bool,
    /// Woken only for a scheduled job: it sleeps again once the job is done.
    pub(crate) job_only: bool,
    pub resident: Option<ResidentBudget>,
    pub residencies: BTreeMap<String, Residency>,
    pub limits: Limits,
    pub totals: usage::Totals,
    pub(crate) minutes: VecDeque<usage::Minute>,
    pub(crate) jobs: Vec<lifecycle::JobState>,
    pub(crate) loaded_since: Option<Ms>,
    /// When a host ran this plugin's background work without a permit because the kernel did
    /// not answer within its patience (120 s); the last hour's are kept.
    pub(crate) permit_fallbacks: VecDeque<Ms>,
}

/// The ledger.
pub struct Scheduler {
    pub policy: Policy,
    pub(crate) signals: Signals,
    pub(crate) accounts: BTreeMap<PluginId, Account>,
    pub(crate) tasks: BTreeMap<TaskId, tasks::Task>,
    pub(crate) next_task: u64,
    /// The pass of the last dispatched task: a plugin that wakes starts here, not with credit.
    pub(crate) virtual_time: u64,
    /// Test mode's cadence (`set_test_cadence`), else none.
    pub(crate) test_cadence: Option<Ms>,
    /// The person's last burst of reading (first and last input in it), from
    /// [`Scheduler::mark_interaction`].
    pub(crate) interaction: Option<(Ms, Ms)>,
    /// Environment keys the kernel sets for jobs' `when` conditions (`network.online`).
    pub(crate) context: BTreeMap<String, serde_json::Value>,
}

/// Input this close together is one burst of reading.
pub const INTERACTION_GAP_MS: Ms = 750;
/// Background work waits until the reader has been still this long…
pub const INTERACTION_QUIET_MS: Ms = 500;
/// …and holds it fully for the first this long of one burst…
pub const INTERACTION_BURST_MS: Ms = 5_000;
/// …after which a long scroll lets background work run in slices, so it never starves: open
/// for [`INTERACTION_SLICE_MS`] at the start of every [`INTERACTION_PERIOD_MS`].
pub const INTERACTION_SLICE_MS: Ms = 1_000;
pub const INTERACTION_PERIOD_MS: Ms = 5_000;

impl Scheduler {
    pub fn new(policy: Policy) -> Self {
        Self { policy, signals: Signals::default(), accounts: BTreeMap::new(), tasks: BTreeMap::new(), next_task: 1, virtual_time: 0, test_cadence: None, interaction: None, context: BTreeMap::new() }
    }

    /// For test mode only (the kernel takes it only there, `KEY_SCHEDULER_TEST_CADENCE_MS`):
    /// every job falls due at most this often and runs as soon as it is due, without waiting for
    /// the user to step away, so smoke runs of fill's automatic recipes and feeds' poll stay fast.
    pub fn set_test_cadence(&mut self, every: Option<Ms>) {
        self.test_cadence = every.map(|ms| ms.max(100));
    }

    pub fn test_cadence(&self) -> Option<Ms> {
        self.test_cadence
    }

    /// Adds or updates a plugin (its manifest changed); usage and grants are kept.
    pub fn register(&mut self, registration: Registration, now: Ms) {
        let jobs = registration.request.jobs.iter().map(|job| lifecycle::JobState::new(job.clone(), now)).collect();
        match self.accounts.get_mut(&registration.plugin) {
            Some(account) => {
                account.jobs = jobs;
                account.registration = registration;
            }
            None => {
                let id = registration.plugin.clone();
                self.accounts.insert(
                    id,
                    Account {
                        registration,
                        pass: self.virtual_time,
                        loaded: false,
                        last_used: 0,
                        last_reason: None,
                        user_paused: false,
                        job_only: false,
                        resident: None,
                        residencies: BTreeMap::new(),
                        limits: Limits::default(),
                        totals: Default::default(),
                        minutes: VecDeque::new(),
                        jobs,
                        loaded_since: None,
                        permit_fallbacks: VecDeque::new(),
                    },
                );
            }
        }
    }

    /// Forgets a plugin (uninstalled): its queued work is dropped.
    pub fn unregister(&mut self, plugin: &str) {
        self.accounts.remove(plugin);
        self.tasks.retain(|_, task| task.plugin != plugin);
    }

    pub fn account(&self, plugin: &str) -> Option<&Account> {
        self.accounts.get(plugin)
    }

    pub(crate) fn account_mut(&mut self, plugin: &str) -> Result<&mut Account, Error> {
        self.accounts.get_mut(plugin).ok_or(Error::UnknownPlugin)
    }

    pub fn signals(&self) -> Signals {
        self.signals
    }

    /// New signals from the Mac. Shrinking is immediate: [`Scheduler::preemptions`] names the
    /// background work over the new limit.
    pub fn set_signals(&mut self, signals: Signals) {
        self.signals = signals;
    }

    /// The person scrolled, zoomed or turned a page (a reader, an office document, a table, a
    /// note). While they keep at it (input less than [`INTERACTION_QUIET_MS`] ago) no background
    /// or idle work starts and running work is asked to yield ([`Scheduler::preemptions`]); what
    /// the user asked for runs as before. A burst longer than [`INTERACTION_BURST_MS`] lets
    /// background work through in short slices ([`Scheduler::reading`]).
    pub fn mark_interaction(&mut self, now: Ms) {
        let first = self.interaction.filter(|(_, last)| now.saturating_sub(*last) < INTERACTION_GAP_MS).map_or(now, |(first, _)| first);
        self.interaction = Some((first, now));
    }

    /// Whether the person is reading now (see [`Scheduler::mark_interaction`]): input within
    /// [`INTERACTION_QUIET_MS`], except in the open slice of each [`INTERACTION_PERIOD_MS`] once
    /// the burst has lasted [`INTERACTION_BURST_MS`] (background work runs then, then gives way).
    pub fn reading(&self, now: Ms) -> bool {
        self.interaction.is_some_and(|(first, last)| {
            if now.saturating_sub(last) >= INTERACTION_QUIET_MS {
                return false;
            }
            let held = now.saturating_sub(first);
            held < INTERACTION_BURST_MS || (held - INTERACTION_BURST_MS) % INTERACTION_PERIOD_MS >= INTERACTION_SLICE_MS
        })
    }

    /// The plugin a call to `action` belongs to.
    pub fn owner_of(&self, action: &str) -> Option<&str> {
        self.accounts.values().find(|a| a.registration.actions.iter().any(|p| pattern_matches(p, action))).map(|a| a.registration.plugin.as_str())
    }
}

/// `a.b.*` matches names under `a.b.`; `*` matches everything; anything else matches exactly.
pub fn pattern_matches(pattern: &str, name: &str) -> bool {
    if pattern == "*" {
        return true;
    }
    match pattern.strip_suffix('*') {
        Some(prefix) => name.starts_with(prefix),
        None => pattern == name,
    }
}
