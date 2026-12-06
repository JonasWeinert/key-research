//! Key's kernel authority (docs/architecture/plugins.md §2, docs/architecture/kernel-api.md).
//!
//! One [`Kernel`] holds the plugin registry and lifecycle, the action register (owners,
//! routes, facts, aliases), callers and their grants, the seam registry and the audit log.
//! `key-kernel-host` serves it to main over the hosts' framed stdio protocol; main stamps
//! every call with its caller and executes only what [`Kernel::decide`] approves.
pub mod audit;
pub mod bus;
pub mod caller;
pub mod conflicts;
pub mod facts;
pub mod fonts;
pub mod hooks;
pub mod host;
pub mod install;
pub mod ledger;
pub mod native;
pub mod operation_hooks;
pub mod os;
pub mod permissions;
pub mod pins;
pub mod plugin_secrets;
pub mod plugin_settings;
pub mod policy;
pub mod register;
pub mod registry;
pub mod runtime;
pub mod seams;
pub mod services;
pub mod secrets;
pub mod workspaces;
pub mod themes;

pub use audit::{Activity, Audit, AuditEntry};
pub use bus::{Bus, Draft, Fact, Filter};
pub use hooks::{HookResult, Hooks, LocalListener, Outcome};
pub use caller::{Caller, Grant, pattern_matches};
pub use policy::{Asker, Call, CallFacts, Decision, DocumentFacts, Origin, Verdict, WindowFacts};
pub use register::{Register, Route, SpecFacts};
pub use registry::{Effect, LoadIssue, PluginInfo, PluginState, Registry};
pub use permissions::{ClientInfo, ClientKind, PluginGrant, Permissions};
pub use seams::Seams;

use key_plugin_api::{Layer, Permission, hook_definition};
use policy::refuse;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;

/// The kernel's protocol version (`kernel.status`).
pub const PROTOCOL_VERSION: u32 = 1;

/// What happens to an uninstalled plugin's data in each workspace (K4's uninstall sheet).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DataChoice {
    /// It stays dormant: still exported and synced, and reattached on reinstall.
    Keep,
    /// A JSON file in the library's Plugin data folder, then deleted (undoable).
    ExportThenDelete,
    /// Deleted (undoable from history until compacted).
    Delete,
}

impl DataChoice {
    fn label(self) -> &'static str {
        match self {
            DataChoice::Keep => "keep",
            DataChoice::ExportThenDelete => "exportThenDelete",
            DataChoice::Delete => "delete",
        }
    }
}

/// The plugin data action main runs in every workspace after an uninstall.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct DataStep {
    pub action: String,
    pub params: Value,
}

/// An uninstall's answer.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Uninstalled {
    pub plugin: String,
    pub name: String,
    /// Plugins turned off with it because they need it.
    pub turned_off: Vec<String>,
    pub data: DataStep,
}

/// Something main should hear about (an id-0 event frame from the host).
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct KernelEvent {
    pub name: String,
    pub payload: Value,
}

/// The person's choices that outlive the process: which plugins are off (first-party) or on
/// (third-party).
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Choices {
    #[serde(default)]
    disabled: BTreeSet<String>,
    #[serde(default)]
    enabled: BTreeSet<String>,
    /// The theme and density the person chose in Settings › Appearance (themes.rs).
    #[serde(default)]
    appearance: themes::AppearanceChoice,
    /// The provider the person picked for each `single` seam (Settings › Plugins), kept while
    /// that provider is off or uninstalled so calls can say why Key's own answered (M2).
    #[serde(default)]
    providers: BTreeMap<String, String>,
}

struct Pending {
    caller: String,
    action: String,
    workspace: Option<String>,
    /// The call as decided, so params an `action.run` interceptor rewrites are decided again.
    call: Call,
    via: Option<String>,
}

/// An open agent session caller (`callers.openAgent`): its grant and what Settings shows.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSession {
    pub session_id: String,
    pub name: String,
    pub workspace_id: String,
    /// The working folder the kernel granted (canonical), if any.
    pub folder: Option<String>,
    pub opened_at: String,
    /// The order sessions opened in this run (ties in `opened_at`).
    #[serde(skip)]
    order: u64,
}

/// The app plugin of a caller's text form (`api:client:…`, `cli:…`, `agent:session:…`).
fn caller_key_plugin(key: &str) -> Option<&'static str> {
    if key.starts_with("api:client:") {
        Some("org.key.api")
    } else if key.starts_with("cli:") {
        Some("org.key.cli")
    } else if key.starts_with("agent:session:") {
        Some("org.key.agent")
    } else {
        None
    }
}

/// Where a call to an open seam's action goes ([`Kernel::seam_route`]).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SeamRoute {
    /// Not a seam action, or no other provider chosen: the action's owner answers.
    Own,
    /// The chosen provider answers, as its own `action`.
    Provider { action: String, plugin: String },
    /// The chosen provider cannot answer; the default does, and `notice` says why.
    Fallback { notice: String },
}

/// The app plugin an external caller belongs to: turning it off refuses its callers.
pub fn caller_plugin(caller: &Caller) -> Option<&'static str> {
    match caller {
        Caller::Api { .. } => Some("org.key.api"),
        Caller::Cli { .. } => Some("org.key.cli"),
        Caller::Agent { .. } => Some("org.key.agent"),
        _ => None,
    }
}

/// The actions a manifest owns: `owns.actions`, its contributed actions and, for third
/// parties, everything under its id.
fn declared_actions(m: &key_plugin_api::Manifest) -> Vec<String> {
    let mut claims: Vec<String> = m.owns.as_ref().map(|o| o.actions.clone()).unwrap_or_default();
    claims.extend(m.contributes.actions.iter().map(|a| a.name.clone()));
    if m.layer == Layer::User {
        claims.push(format!("{}.*", m.id));
    }
    claims
}

pub struct Kernel {
    pub registry: Registry,
    pub register: Register,
    pub seams: Seams,
    pub audit: Audit,
    /// Grants the kernel holds for callers without a stored record: agent sessions (opened
    /// through it) and grants main attached for clients the kernel does not know.
    callers: BTreeMap<String, Grant>,
    /// Open agent sessions, by session id.
    agents: BTreeMap<String, AgentSession>,
    /// `kernel.permissions`: API clients (hashed tokens) and plugin grants, persisted.
    pub permissions: Permissions,
    choices: Choices,
    choices_path: Option<PathBuf>,
    pending: BTreeMap<u64, Pending>,
    pub(crate) events: Vec<KernelEvent>,
    /// The app-wide `kernel.scheduler` ledger (crates/key-scheduler): every plugin that is on
    /// is registered, every approved call activates its owner, idle plugins unload.
    pub scheduler: key_scheduler::Scheduler,
    /// Per-site page-capability grants when the kernel has no data folder (tests).
    memory_site_grants: BTreeMap<String, std::collections::BTreeSet<String>>,
    /// Which workspaces each third-party plugin may use (Q13).
    pub workspace_grants: workspaces::WorkspaceGrants,
    /// Install-time digest pins of third-party WASM packages (K7).
    pub package_pins: pins::PackagePins,
    /// The digest of each package installed through `plugin.install` (M2), taken at install
    /// over its files and checked before Key loads it.
    pub installed_digests: pins::PackagePins,
    /// The hosts' background permits, waiting or running in [`Kernel::scheduler`].
    pub permits: ledger::Permits,
    /// The event bus: the fact journal, consumers and their cursors (K6).
    pub bus: Bus,
    /// Hook listeners and the runs main is stepping through (K6).
    pub hooks: Hooks,
    /// Plugins' settings values (K2's per-plugin store in the kernel).
    pub settings: plugin_settings::SettingsStore,
    /// `kernel.sync.conflicts`: the syncing plugins' open conflicts and the person's choices.
    pub conflicts: conflicts::Conflicts,
    /// Lifecycle changes become facts once start-up is over.
    started: bool,
    /// Font packages installed with their plugins (fonts.rs), verified and stored.
    pub fonts: Vec<fonts::InstalledFont>,
    /// The families installed on this Mac, read once.
    system_fonts: std::sync::OnceLock<Vec<String>>,
}

pub(crate) fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// A WASM or worker runtime: its hook listeners act before an operation only (Q5).
fn is_sandboxed(m: &key_plugin_api::Manifest) -> bool {
    matches!(m.runtime, key_plugin_api::Runtime::Wasm { .. } | key_plugin_api::Runtime::JsWorker { .. })
}

/// First-party Rust compiled into Key: the only listeners that may wrap an operation.
fn may_wrap(m: &key_plugin_api::Manifest) -> bool {
    m.publisher.id == "org.key" && matches!(m.runtime, key_plugin_api::Runtime::Rust { .. })
}

/// The ledger's registration for a plugin, from its manifest.
/// The kernel's own idle jobs on the app-wide ledger (K2): plugin data upgrades in bulk and
/// the sweep that purges deletions past undo. Main runs each in every open workspace.
pub const KERNEL_JOBS: &[(&str, &str, u32)] = &[("pluginDataUpgrade", "plugin.data.upgrade.step", 3_600), ("pluginDataSweep", "plugin.data.sweep", 86_400)];

fn kernel_jobs() -> key_scheduler::Registration {
    let mut r = key_scheduler::Registration::new("org.key.kernel", "Kernel", Layer::Kernel);
    r.request.jobs = KERNEL_JOBS
        .iter()
        .map(|(id, action, every)| key_plugin_api::ScheduledJob { id: (*id).into(), action: (*action).into(), every_secs: *every, class: key_plugin_api::Class::Idle, when: None, grace: Default::default(), scope: Default::default() })
        .collect();
    r
}

fn registration(m: &key_plugin_api::Manifest) -> key_scheduler::Registration {
    let mut r = key_scheduler::Registration::new(&m.id, &m.name, m.layer);
    if let Some(request) = &m.scheduling {
        r.request = request.clone();
    }
    r.actions = declared_actions(m);
    r.events = m.events.iter().map(|e| e.event.clone()).collect();
    r.sandboxed = is_sandboxed(m);
    r
}

impl Kernel {
    /// Starts the kernel over declared plugins: every first-party plugin the person has not
    /// turned off, every third-party plugin they turned on, dependencies first.
    pub fn new(registry: Registry, audit: Audit, choices_path: Option<PathBuf>) -> Self {
        Kernel::open(registry, audit, choices_path, Bus::memory())
    }

    /// As [`Kernel::new`], over a bus with its journal on disk.
    pub fn open(registry: Registry, audit: Audit, choices_path: Option<PathBuf>, bus: Bus) -> Self {
        let choices = choices_path
            .as_ref()
            .and_then(|p| std::fs::read_to_string(p).ok())
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default();
        let workspace_grants = workspaces::WorkspaceGrants::open(choices_path.as_ref().and_then(|p| p.parent()).map(|d| d.join("workspace-grants.json")));
        let package_pins = pins::PackagePins::open(choices_path.as_ref().and_then(|p| p.parent()).map(|d| d.join("package-pins.json")));
        let installed_digests = pins::PackagePins::open(choices_path.as_ref().and_then(|p| p.parent()).map(|d| d.join("installed-digests.json")));
        let settings = choices_path.as_ref().and_then(|p| p.parent()).map_or_else(plugin_settings::SettingsStore::memory, |d| plugin_settings::SettingsStore::open(d.join("plugin-settings.json")));
        let conflicts = choices_path.as_ref().and_then(|p| p.parent()).map_or_else(conflicts::Conflicts::memory, |d| conflicts::Conflicts::open(d.join("sync-conflicts.json")));
        let mut kernel = Kernel {
            registry,
            register: Register::new(),
            seams: Seams::new(),
            audit,
            callers: BTreeMap::new(),
            agents: BTreeMap::new(),
            permissions: Permissions::memory(),
            choices,
            choices_path,
            pending: BTreeMap::new(),
            events: Vec::new(),
            scheduler: key_scheduler::Scheduler::new(key_scheduler::Policy::for_machine()),
            memory_site_grants: BTreeMap::new(),
            workspace_grants,
            package_pins,
            installed_digests,
            permits: ledger::Permits::default(),
            bus,
            hooks: Hooks::new(),
            settings,
            conflicts,
            started: false,
            fonts: Vec::new(),
            system_fonts: std::sync::OnceLock::new(),
        };
        kernel.install_fonts();
        for (seam, plugin) in kernel.choices.providers.clone() {
            kernel.seams.restore(&seam, &plugin);
        }
        for id in kernel.registry.order().to_vec() {
            let m = kernel.registry.manifest(&id).cloned().expect("declared");
            kernel.register.declare(&id, &declared_actions(&m));
            if matches!(m.runtime, key_plugin_api::Runtime::Rust { .. }) {
                kernel.register.declare_native(&m.contributes.actions);
            } else if m.publisher.id == "org.key" {
                // A first-party package without a host crate (the browser bridge) runs its typed
                // actions in its main part.
                let main: Vec<_> = m.contributes.actions.iter().filter(|a| a.target == Some(key_plugin_api::ActionTarget::Main)).cloned().collect();
                kernel.register.declare_native(&main);
            } else {
                // A third-party plugin's actions run in its runtime; its manifest states their facts.
                kernel.register.declare_facts(&m.contributes.actions);
            }
            // An installed package whose files changed since it was installed stays off (M2).
            let changed = kernel.verify_installed(&id).is_err();
            if !changed && kernel.wanted(&id) && kernel.registry.requires(&id).iter().all(|d| kernel.registry.is_on(d)) {
                let _ = kernel.turn_on(&id);
            } else {
                kernel.registry.set_state(&id, PluginState::Disabled);
            }
        }
        kernel.scheduler.register(kernel_jobs(), now_ms());
        kernel.events.clear();
        kernel.started = true;
        kernel
    }

    /// The kernel with its persisted permissions (`key-kernel-host` opens
    /// `<data-dir>/permissions.json`).
    pub fn with_permissions(mut self, permissions: Permissions) -> Self {
        if let Some(e) = &permissions.recovered {
            self.audit.append("caller", "kernel", "kernel.permissions", None, "recovered", Some(e.clone()));
        }
        self.permissions = permissions;
        self
    }

    /// The enabled plugins' data declarations (manifest `data`), for main to declare in each
    /// open workspace (`plugin.data.declare`, run as the plugin) when a plugin is enabled or a
    /// workspace opens.
    pub fn data_declarations(&self) -> Vec<Value> {
        self.registry
            .list()
            .iter()
            .filter(|p| self.registry.is_on(&p.id))
            .filter_map(|p| self.registry.manifest(&p.id).and_then(|m| m.data.as_ref().map(|d| json!({"plugin": m.id, "data": d}))))
            .collect()
    }

    /// A due job ran (main reports it): the ledger waits a full period for the next run, or
    /// `next_in` ms when the job asked for a pace of its own.
    pub fn job_done(&mut self, plugin: &str, job: &str, ok: bool, next_in: Option<u64>) -> Result<(), String> {
        self.scheduler.job_done_next(plugin, job, ok, next_in, now_ms()).map_err(|e| e.to_string())
    }

    /// A plugin asks to run its own job now (a window got focus): queued for the next tick, and
    /// main is told to ask for due jobs at once. Answers whether it was queued.
    pub fn run_job_now(&mut self, plugin: &str, job: &str) -> Result<bool, String> {
        if !self.registry.is_on(plugin) {
            return Err(format!("{plugin} is turned off"));
        }
        let queued = self.scheduler.run_now(plugin, job).map_err(|e| e.to_string())?;
        if queued {
            self.events.push(KernelEvent { name: "scheduler.jobs.wake".into(), payload: json!({"plugin": plugin, "job": job}) });
        }
        Ok(queued)
    }

    /// When main should next ask for due jobs (ms on the kernel's clock), if any job can run.
    pub fn next_job_at(&self) -> Option<u64> {
        self.scheduler.next_job_at(now_ms())
    }

    fn wanted(&self, id: &str) -> bool {
        let Some(m) = self.registry.manifest(id) else { return false };
        registry::always_on(m.layer)
            || if m.layer == Layer::User { self.choices.enabled.contains(id) } else { !self.choices.disabled.contains(id) }
    }

    fn save_choices(&self) {
        if let Some(path) = &self.choices_path {
            if let Some(dir) = path.parent() {
                let _ = std::fs::create_dir_all(dir);
            }
            let tmp = path.with_extension("tmp");
            if let Ok(text) = serde_json::to_string_pretty(&self.choices)
                && std::fs::write(&tmp, text).is_ok()
            {
                let _ = std::fs::rename(&tmp, path);
            }
        }
    }

    pub fn take_events(&mut self) -> Vec<KernelEvent> {
        std::mem::take(&mut self.events)
    }

    fn changed(&mut self, id: &str) {
        let state = self.registry.state(id);
        let payload = json!({"id": id, "state": state});
        self.events.push(KernelEvent { name: "plugin.stateChanged".into(), payload: payload.clone() });
        if self.started {
            let mut draft = Draft::new("plugin.stateChanged", None, payload);
            draft.context = bus::context_of(&draft.data);
            self.publish(draft, "kernel");
        }
        // The active theme's plugin turned off or on: every window applies the theme again
        // (a live event in main, never a fact; themes.rs).
        if self.choices.appearance.theme.as_deref().is_some_and(|t| t.starts_with(&format!("{id}/"))) {
            self.events.push(KernelEvent { name: "theme.changed".into(), payload: json!(self.choices.appearance) });
        }
    }

    /// Enables one plugin whose requirements are on: its manifest's registrations become effects.
    fn turn_on(&mut self, id: &str) -> Result<(), String> {
        let m = self.registry.manifest(id).cloned().ok_or_else(|| format!("No plugin {id}"))?;
        self.registry.set_state(id, PluginState::Enabled);
        let claims = declared_actions(&m);
        let mut failures = Vec::new();
        if !claims.is_empty() {
            self.register.claim(id, &claims);
            self.registry.push_effect(id, Effect::Actions { patterns: claims })?;
        }
        for p in &m.provides {
            match self.seams.provide(id, &p.seam, &p.version, p.priority) {
                Ok(()) => self.registry.push_effect(id, Effect::Seam { seam: p.seam.clone() })?,
                Err(e) => failures.push(e),
            }
        }
        for u in &m.consumes {
            self.seams.consume(id, &u.seam);
            self.registry.push_effect(id, Effect::Consumer { seam: u.seam.clone() })?;
        }
        let sandboxed = is_sandboxed(&m);
        for h in &m.hooks {
            match self.hooks.listen(id, &h.hook, h.priority, sandboxed, h.when.clone()) {
                Ok(()) => self.registry.push_effect(id, Effect::Hook { hook: h.hook.clone() })?,
                Err(e) => failures.push(e),
            }
        }
        if !m.events.is_empty() {
            self.bus.subscribe(id, m.events.iter().map(Filter::from).collect(), true, None);
        }
        if !registry::always_on(m.layer) {
            self.scheduler.register(registration(&m), now_ms());
        }
        self.audit.append("lifecycle", "kernel", id, None, "enabled", None);
        self.changed(id);
        if failures.is_empty() { Ok(()) } else { Err(failures.join("; ")) }
    }

    /// Undoes a plugin's registrations in reverse order and marks it disabled.
    fn turn_off(&mut self, id: &str) {
        for effect in self.registry.take_effects(id).into_iter().rev() {
            self.undo(id, &effect);
        }
        self.registry.set_state(id, PluginState::Disabled);
        self.bus.unsubscribe(id);
        self.scheduler.unregister(id);
        self.callers.remove(&Caller::Plugin { plugin_id: id.into() }.to_string());
        // Its external callers stop: agent sessions end, attached client grants are dropped.
        let gone: Vec<String> = self.callers.keys().filter(|k| caller_key_plugin(k) == Some(id)).cloned().collect();
        for key in gone {
            self.callers.remove(&key);
            self.audit.append("caller", &key, "caller", None, "closed", Some(format!("{id} turned off")));
        }
        if id == "org.key.agent" {
            self.agents.clear();
        }
        self.audit.append("lifecycle", "kernel", id, None, "disabled", None);
        self.changed(id);
    }

    fn undo(&mut self, id: &str, effect: &Effect) {
        match effect {
            Effect::Actions { .. } => self.register.release(id),
            Effect::Seam { seam } => self.seams.withdraw(id, seam),
            Effect::Consumer { seam } => self.seams.withdraw_consumer(id, seam),
            Effect::Hook { hook } => self.hooks.forget(id, Some(hook)),
            Effect::External { .. } => {}
        }
    }

    /// Turns a plugin on, with the plugins it requires. Returns every plugin turned on.
    pub fn enable(&mut self, id: &str) -> Result<Vec<String>, String> {
        self.verify_installed(id)?;
        let m = self.registry.manifest(id).ok_or_else(|| format!("No plugin {id}"))?;
        let user = m.layer == Layer::User;
        if self.registry.is_on(id) {
            return Ok(Vec::new());
        }
        let mut on = Vec::new();
        for dep in self.registry.requires(id) {
            if self.registry.manifest(&dep).is_none() {
                return Err(format!("{id} needs {dep}, which is not installed"));
            }
            on.extend(self.enable(&dep)?);
        }
        if user {
            self.choices.enabled.insert(id.into());
        } else {
            self.choices.disabled.remove(id);
        }
        self.save_choices();
        self.turn_on(id)?;
        on.push(id.into());
        Ok(on)
    }

    /// Turns a plugin off, after every plugin that requires it. Kernel and shell refuse.
    /// Returns every plugin turned off, dependents first.
    pub fn disable(&mut self, id: &str) -> Result<Vec<String>, String> {
        let m = self.registry.manifest(id).ok_or_else(|| format!("No plugin {id}"))?;
        if registry::always_on(m.layer) {
            return Err(format!("{} is always on", m.name));
        }
        let mut off = Vec::new();
        if !self.registry.is_on(id) {
            return Ok(off);
        }
        for dependent in self.registry.required_by(id) {
            off.extend(self.disable(&dependent)?);
        }
        let user = self.registry.manifest(id).is_some_and(|m| m.layer == Layer::User);
        if user {
            self.choices.enabled.remove(id);
        } else {
            self.choices.disabled.insert(id.into());
        }
        self.save_choices();
        self.turn_off(id);
        off.push(id.into());
        Ok(off)
    }

    /// Uninstalls an installed (user-layer) plugin: it is turned off with what needs it, unloaded
    /// from the ledger, and what the kernel keeps for it goes (its package pin, settings values,
    /// workspace grants and site grants); then it leaves the registry. Key's own plugins are
    /// switched off, never uninstalled. Its data in each workspace is the person's choice
    /// ([`DataChoice`]): the answer names the plugin data action main runs in every workspace.
    pub fn uninstall(&mut self, id: &str, data: DataChoice) -> Result<Uninstalled, String> {
        let m = self.registry.manifest(id).ok_or_else(|| format!("not_found: No plugin {id} is installed"))?;
        if m.layer != Layer::User {
            return Err(format!("invalid_params: {} is part of Key: switch it off in Settings › Plugins instead", m.name));
        }
        let name = m.name.clone();
        let mut turned_off = self.disable(id)?;
        turned_off.retain(|o| o != id);
        self.scheduler.unregister(id);
        self.package_pins.forget(id)?;
        self.installed_digests.forget(id)?;
        self.settings.forget(id)?;
        self.workspace_grants.forget(id);
        if self.site_grants().contains_key(id) {
            self.revoke_site(id, None);
        }
        self.callers.remove(&Caller::Plugin { plugin_id: id.into() }.to_string());
        if self.permissions.plugin_grant(id).is_some() {
            self.permissions.set_plugin_grant(id, permissions::PluginGrant::default())?;
        }
        let root = self.registry.roots.get(id).cloned();
        self.registry.remove(id);
        // A package installed through `plugin.install` leaves with it (M2); a developer folder stays.
        self.remove_installed_copy(root);
        self.audit.append("lifecycle", "kernel", id, None, "uninstalled", Some(format!("data: {}", data.label())));
        let (action, params) = match data {
            DataChoice::Keep => ("plugin.data.uninstall", json!({"plugin": id, "choice": "keep"})),
            DataChoice::ExportThenDelete => ("plugin.data.uninstall", json!({"plugin": id, "choice": "exportThenDelete"})),
            DataChoice::Delete => ("plugin.data.delete", json!({"plugin": id})),
        };
        Ok(Uninstalled { plugin: id.into(), name, turned_off, data: DataStep { action: action.into(), params } })
    }

    /// An instance started serving (on its first trigger).
    pub fn activate(&mut self, id: &str) -> Result<(), String> {
        match self.registry.state(id) {
            Some(PluginState::Enabled | PluginState::Idle | PluginState::Active) => {
                let _ = self.scheduler.activate(id, key_scheduler::Trigger::Work, now_ms());
                self.registry.set_state(id, PluginState::Active);
                self.changed(id);
                Ok(())
            }
            Some(_) => Err(format!("{id} is turned off")),
            None => Err(format!("No plugin {id}")),
        }
    }

    /// An instance was unloaded after idling; its registrations stay.
    pub fn idle(&mut self, id: &str) -> Result<(), String> {
        if self.registry.state(id) != Some(PluginState::Active) {
            return Err(format!("{id} is not active"));
        }
        self.registry.set_state(id, PluginState::Idle);
        let _ = self.scheduler.unload(id, now_ms());
        self.changed(id);
        Ok(())
    }

    /// A registration made at run time (a seam a runtime offers, a hook, a contribution main
    /// keeps). It is undone with the plugin's other effects.
    pub fn register_effect(&mut self, id: &str, effect: Effect) -> Result<(), String> {
        let m = self.registry.manifest(id).cloned().ok_or_else(|| format!("No plugin {id}"))?;
        if !self.registry.is_on(id) {
            return Err(format!("{} is turned off", m.name));
        }
        let first_party = m.publisher.id == "org.key";
        match &effect {
            Effect::Seam { seam } => self.seams.provide(id, seam, &m.version, 0)?,
            Effect::Consumer { seam } => self.seams.consume(id, seam),
            Effect::Hook { hook } => {
                if hook_definition(hook).is_none() {
                    return Err(format!("{hook} is not a hook"));
                }
                let granted = m.permissions.iter().any(|p| matches!(&p.permission, Permission::Intercept { hooks } if hooks.contains(hook)));
                if !first_party && !granted {
                    return Err(format!("{id} has no intercept permission for {hook}"));
                }
                self.hooks.listen(id, hook, 0, is_sandboxed(&m), None)?;
            }
            Effect::Actions { patterns } => {
                for p in patterns {
                    if !first_party && !p.starts_with(&format!("{id}.")) {
                        return Err(format!("{id} can only register actions under its own id"));
                    }
                    if let Some(seam) = register::sealed_seam(p) {
                        return Err(format!("{p} belongs to {seam}, which is sealed"));
                    }
                }
                self.register.claim(id, patterns);
            }
            Effect::External { .. } => {}
        }
        self.audit.append("lifecycle", &Caller::Plugin { plugin_id: id.into() }.to_string(), id, None, "registered", serde_json::to_string(&effect).ok());
        self.registry.push_effect(id, effect)
    }

    /// Plugins intercepting `action.run` for an action, in order; none for sealed seams' actions.
    pub fn interceptors(&self, action: &str) -> Vec<String> {
        if register::sealed_seam(action).is_some() {
            return Vec::new();
        }
        self.hooks.order_of("action.run", &self.action_context(action)).into_iter().filter(|id| self.registry.is_on(id)).collect()
    }

    /// The operation hooks (`item.create`, `export.write`, …) an action runs that a plugin that
    /// is on listens to; none for sealed seams' actions.
    pub fn operation_hooks(&self, action: &str) -> Vec<operation_hooks::OperationHook> {
        if register::sealed_seam(action).is_some() {
            return Vec::new();
        }
        let cx = self.action_context(action);
        operation_hooks::hooks_of(action).into_iter().filter(|h| self.hooks.order_of(&h.hook, &cx).iter().any(|id| self.registry.is_on(id))).collect()
    }

    /// The context keys `action.run` listeners' when-conditions see.
    fn action_context(&self, action: &str) -> BTreeMap<String, Value> {
        let mut cx = BTreeMap::new();
        cx.insert("action".into(), Value::String(action.into()));
        if let Some(owner) = self.register.owner(action) {
            cx.insert("owner".into(), Value::String(owner.into()));
        }
        cx
    }

    /// Refuses an external caller whose app plugin (`org.key.api`, `.cli`, `.agent`) is off.
    fn caller_plugin_refusal(&self, caller: &Caller) -> Option<Verdict> {
        let plugin = caller_plugin(caller)?;
        let m = self.registry.manifest(plugin)?;
        (!self.registry.is_on(plugin)).then(|| refuse(403, "plugin_disabled", format!("{} is turned off. Turn it on in Settings › Plugins.", m.name)))
    }

    /// Opens an agent session caller: the kernel defines its grant.
    pub fn open_agent(&mut self, session_id: &str, workspace_id: &str, folder: Option<&str>) -> Grant {
        let folder = folder.filter(|f| f.starts_with('/') && *f != "/").map(str::to_string);
        self.store_agent(session_id, workspace_id, folder, "Agent session", None)
    }

    /// Opens an agent session for `org.key.agent`: the working folder is canonicalised and
    /// held here (an existing directory other than `/`, or no files at all), and the session
    /// is listed by `callers.list`. Refused while the agent plugin is off.
    pub fn open_agent_session(&mut self, session_id: &str, workspace_id: &str, folder: Option<&str>, name: Option<&str>, opened_at: Option<&str>) -> Result<Grant, String> {
        if session_id.is_empty() || session_id.len() > 128 || workspace_id.is_empty() || workspace_id == "all" {
            return Err("An agent session needs an id and one workspace".into());
        }
        if let Some(Verdict::Refuse { message, .. }) = self.caller_plugin_refusal(&Caller::Agent { session_id: session_id.into() }) {
            return Err(message);
        }
        let folder = folder.and_then(permissions::canonical_folder);
        let name = name.map(str::trim).filter(|n| !n.is_empty()).map(|n| n.chars().take(200).collect::<String>()).unwrap_or_else(|| "Agent session".into());
        Ok(self.store_agent(session_id, workspace_id, folder, &name, opened_at))
    }

    fn store_agent(&mut self, session_id: &str, workspace_id: &str, folder: Option<String>, name: &str, opened_at: Option<&str>) -> Grant {
        let grant = Grant::agent_session(workspace_id, folder.as_deref());
        let caller = Caller::Agent { session_id: session_id.into() }.to_string();
        self.callers.insert(caller.clone(), grant.clone());
        let session = AgentSession {
            session_id: session_id.into(),
            name: name.into(),
            workspace_id: workspace_id.into(),
            folder: grant.file_roots.first().cloned(),
            opened_at: opened_at.map_or_else(permissions::iso_now, str::to_string),
            order: self.agents.values().map(|a| a.order + 1).max().unwrap_or(0),
        };
        self.agents.insert(session_id.into(), session);
        self.audit.append("caller", &caller, "agent.session", Some(workspace_id), "opened", None);
        grant
    }

    /// The open agent sessions, oldest first (Settings › Local API › Agent sessions).
    pub fn agent_sessions(&self) -> Vec<AgentSession> {
        let mut list: Vec<_> = self.agents.values().cloned().collect();
        list.sort_by(|a, b| (&a.opened_at, a.order).cmp(&(&b.opened_at, b.order)));
        list
    }

    /// Forgets a caller (a revoked client, a closed session): its calls are refused.
    pub fn close_caller(&mut self, caller: &Caller) {
        let key = caller.to_string();
        if let Caller::Agent { session_id } = caller {
            self.agents.remove(session_id);
        }
        if self.callers.remove(&key).is_some() {
            self.audit.append("caller", &key, "caller", None, "closed", None);
        }
    }

    /// Issues an API client (Settings › Local API) or a CLI client (`key login` pairing).
    pub fn issue_client(&mut self, name: &str, grant: Grant, kind: ClientKind) -> Result<(ClientInfo, String), String> {
        let plugin = if kind == ClientKind::Cli { "org.key.cli" } else { "org.key.api" };
        if let Some(m) = self.registry.manifest(plugin)
            && !self.registry.is_on(plugin)
        {
            return Err(format!("{} is turned off. Turn it on in Settings › Plugins.", m.name));
        }
        let (info, token) = self.permissions.issue(name, grant, kind)?;
        self.audit.append("caller", &info.caller().to_string(), "client", None, "issued", None);
        Ok((info, token))
    }

    /// Revokes a client: its token and grant are gone at once. `false` when there was none.
    pub fn revoke_client(&mut self, id: &str) -> Result<bool, String> {
        let caller = self.permissions.client(id).map(ClientInfo::caller);
        let revoked = self.permissions.revoke(id)?;
        for key in [Caller::Api { client_id: id.into() }, Caller::Cli { client_id: id.into() }] {
            self.callers.remove(&key.to_string());
        }
        if let Some(caller) = caller.filter(|_| revoked) {
            self.audit.append("caller", &caller.to_string(), "client", None, "revoked", None);
            self.events.push(KernelEvent { name: "client.revoked".into(), payload: json!({"id": id}) });
        }
        Ok(revoked)
    }

    /// Changes a client's grant; takes effect on its next call.
    pub fn update_client(&mut self, id: &str, grant: Grant) -> Result<ClientInfo, String> {
        let info = self.permissions.update(id, grant)?;
        self.audit.append("caller", &info.caller().to_string(), "client", None, "updated", None);
        Ok(info)
    }

    /// Narrows a plugin's grant to some workspaces and actions (Q13); takes effect on its next call.
    pub fn set_plugin_grant(&mut self, plugin: &str, grant: PluginGrant) -> Result<(), String> {
        if self.registry.manifest(plugin).is_none() {
            return Err(format!("No plugin {plugin}"));
        }
        self.permissions.set_plugin_grant(plugin, grant)?;
        self.audit.append("caller", &Caller::Plugin { plugin_id: plugin.into() }.to_string(), "grant", None, "updated", None);
        Ok(())
    }

    /// The grant a caller runs under now; `None` refuses it. A stored client's grant is the
    /// kernel's own: anything main attaches is ignored. A grant main attaches is honoured only
    /// for a client id the kernel has never issued nor revoked (in-process test doubles).
    fn grant_for(&mut self, call: &Call) -> Option<Grant> {
        match &call.caller {
            Caller::Ui { .. } | Caller::Main => Some(Grant::person()),
            Caller::Api { client_id } | Caller::Cli { client_id } => {
                if let Some(client) = self.permissions.client(client_id) {
                    return (client.caller() == call.caller).then(|| client.grant.clone());
                }
                if self.permissions.is_revoked(client_id) {
                    return None;
                }
                let key = call.caller.to_string();
                match &call.grant {
                    Some(g) => {
                        self.callers.insert(key, g.clone());
                        Some(g.clone())
                    }
                    None => self.callers.get(&key).cloned(),
                }
            }
            Caller::Agent { .. } => self.callers.get(&call.caller.to_string()).cloned(),
            Caller::Plugin { plugin_id } => {
                if !self.registry.is_on(plugin_id) {
                    return None;
                }
                let mut grant = self.registry.manifest(plugin_id).map(Grant::from_manifest)?;
                if let Some(narrow) = self.permissions.plugin_grant(plugin_id) {
                    grant.workspace_ids = narrow.workspace_ids.clone();
                }
                // Q13: a third-party plugin has only the workspaces the person allowed it.
                if !self.first_party(plugin_id) {
                    let asked = self.workspace_grants.workspace_ids(plugin_id);
                    grant.workspace_ids = match (grant.workspace_ids.take(), asked) {
                        (None, asked) => asked,
                        (narrow, None) => narrow,
                        (Some(narrow), Some(asked)) => Some(narrow.into_iter().filter(|w| asked.contains(w)).collect()),
                    };
                }
                Some(grant)
            }
        }
    }

    /// A plugin's per-action narrowing (`PluginGrant::action_names`), on top of its manifest.
    fn plugin_action_refusal(&self, caller: &Caller, action: &str) -> Option<String> {
        let Caller::Plugin { plugin_id } = caller else { return None };
        let names = self.permissions.plugin_grant(plugin_id)?.action_names.as_ref()?;
        (!names.iter().any(|p| pattern_matches(p, action))).then(|| format!("{action} is not among the actions you allowed this plugin"))
    }

    /// M2: a third-party plugin calls an open seam's actions (`media.transcribe*` for
    /// `media.transcriber`) only when its manifest `consumes` that seam or provides it. Its
    /// `actions` permission, the workspace grant and `itemsWrite` for a mutating call are
    /// checked after this as for any other action; the provider being off is refused before.
    fn seam_use_refusal(&self, caller: &Caller, action: &str) -> Option<String> {
        let Caller::Plugin { plugin_id } = caller else { return None };
        let seam = key_plugin_api::seam_of_action(action)?;
        let m = self.registry.manifest(plugin_id)?;
        if m.publisher.id == "org.key" || m.consumes.iter().any(|u| u.seam == seam) || m.provides.iter().any(|p| p.seam == seam) {
            return None;
        }
        Some(format!("{} does not declare that it uses {seam}; add it to the manifest's consumes", m.name))
    }

    /// Picks the active provider of a `single` seam (Settings › Plugins) and keeps the choice.
    /// Picking the seam's default provider again clears it.
    pub fn choose_provider(&mut self, seam: &str, plugin: &str) -> Result<(), String> {
        self.seams.choose(seam, plugin)?;
        self.choices.providers.insert(seam.into(), plugin.into());
        self.save_choices();
        self.audit.append("lifecycle", "main", seam, None, "providerChosen", Some(plugin.into()));
        Ok(())
    }

    /// M2: where a call to an open seam's action (`media.transcribe*`) goes. With no choice, or
    /// the default provider chosen, it stays with the action's owner. With another provider
    /// chosen it runs as the action that provider maps it to in its manifest
    /// (`provides[].actions`); when that provider is off, uninstalled or does not offer the
    /// action, the default answers and the notice says why.
    pub fn seam_route(&self, action: &str) -> SeamRoute {
        let Some(seam) = key_plugin_api::seam_of_action(action) else { return SeamRoute::Own };
        let Some(chosen) = self.seams.chosen(seam) else { return SeamRoute::Own };
        let default = self.register.owner(action);
        if default == Some(chosen) {
            return SeamRoute::Own;
        }
        let fallback = default.and_then(|d| self.registry.manifest(d)).map_or_else(|| "Key's own provider".to_string(), |m| format!("Key's {}", m.name));
        let Some(m) = self.registry.manifest(chosen) else {
            return SeamRoute::Fallback { notice: format!("{chosen}, the {seam} you picked, is no longer installed, so {fallback} answered {action}. Pick another in Settings › Plugins.") };
        };
        if !self.registry.is_on(chosen) {
            return SeamRoute::Fallback { notice: format!("{}, the {seam} you picked, is turned off, so {fallback} answered {action}. Turn it on in Settings › Plugins to use it again.", m.name) };
        }
        match m.provides.iter().find(|p| p.seam == seam).and_then(|p| p.actions.get(action)) {
            Some(target) => SeamRoute::Provider { action: target.clone(), plugin: chosen.to_string() },
            None => SeamRoute::Fallback { notice: format!("{} does not offer {action}, so {fallback} answered it.", m.name) },
        }
    }

    /// The owner and route a call executes on: the action's own, or the chosen seam
    /// provider's mapped action.
    fn execution(&self, action: &str) -> (String, Option<String>, Option<Route>, Option<String>) {
        match self.seam_route(action) {
            SeamRoute::Provider { action: target, .. } => {
                let owner = self.register.owner(&target).map(str::to_string);
                let route = self.register.route(&target);
                (target, owner, route, None)
            }
            other => {
                let notice = match other {
                    SeamRoute::Fallback { notice } => Some(notice),
                    _ => None,
                };
                (action.to_string(), self.register.owner(action).map(str::to_string), self.register.route(action), notice)
            }
        }
    }

    /// The decision for one call, recorded in the audit log.
    pub fn decide(&mut self, call: Call) -> Decision {
        let (action, params) = register::resolve_call(&call.action, call.params.clone());
        // The caller's grant is checked for the action it named; the call runs where the
        // seam's chosen provider answers it (M2).
        let (target, owner, route, notice) = self.execution(&action);
        let facts = self.register.facts(&action, call.spec.as_ref());
        let verdict = self.verdict(&call, &action, &params, owner.as_deref(), facts.as_ref(), route);
        let caller = call.caller.to_string();
        let (outcome, detail) = match &verdict {
            Verdict::Allow => ("allow", None),
            Verdict::Confirm { reason, .. } => ("confirm", Some(reason.clone())),
            Verdict::Refuse { code, .. } => ("refuse", Some(code.clone())),
        };
        let id = self.audit.append_via("decision", &caller, &action, call.workspace_id.as_deref(), outcome, detail, call.via.as_deref());
        if matches!(verdict, Verdict::Allow) {
            // On-demand activation: the call wakes its owner in the ledger and the registry.
            if let Some(owner) = self.scheduler.invoke(&action, now_ms())
                && matches!(self.registry.state(&owner), Some(PluginState::Enabled | PluginState::Idle))
            {
                self.registry.set_state(&owner, PluginState::Active);
                self.changed(&owner);
            }
            if self.pending.len() > 4096
                && let Some(first) = self.pending.keys().next().copied()
            {
                self.pending.remove(&first);
            }
            let mut decided = call.clone();
            decided.action = action.clone();
            decided.params = params.clone();
            self.pending.insert(id, Pending { caller, action: action.clone(), workspace: call.workspace_id.clone(), via: call.via.clone(), call: decided });
        }
        let allowed = matches!(verdict, Verdict::Allow);
        let interceptors = if allowed { self.interceptors(&action) } else { Vec::new() };
        let hooks = if allowed { self.operation_hooks(&action) } else { Vec::new() };
        if let Some(notice) = &notice
            && allowed
        {
            self.audit.append("decision", "kernel", &action, call.workspace_id.as_deref(), "fallback", Some(notice.clone()));
        }
        let seam_action = (target != action).then(|| action.clone());
        Decision { id, action: target, params, owner, route, known: facts.is_some(), mutates: facts.is_some_and(|f| f.mutates), verdict, interceptors, hooks, seam_action, notice }
    }

    fn verdict(&mut self, call: &Call, action: &str, params: &Value, owner: Option<&str>, facts: Option<&register::Facts>, route: Option<Route>) -> Verdict {
        if action.is_empty() {
            return refuse(400, "invalid_params", "Name an action");
        }
        if let Some(owner) = owner
            && !self.registry.is_on(owner)
        {
            let name = self.registry.manifest(owner).map_or(owner.to_string(), |m| m.name.clone());
            return refuse(403, "plugin_disabled", format!("{name} is turned off. Turn it on in Settings › Plugins to use {action}."));
        }
        // Shell-only actions (`shellOnly`): in Key's own windows, only the workspace shell runs
        // them (not a view, a page window or main). Other callers ask the person (below).
        if facts.is_some_and(|f| f.shell_only) && call.caller.is_person() && !(matches!(call.caller, Caller::Ui { .. }) && call.facts.origin == Some(policy::Origin::Shell)) {
            return refuse(403, "scope_denied", format!("Only you can run {action}, in Key's Settings"));
        }
        if call.caller.is_person() {
            return Verdict::Allow;
        }
        // Installing code into Key is the person's act alone (M2's install sheet): no plugin,
        // agent or API client installs a plugin, whatever its grant.
        if action == "plugin.install" {
            return refuse(403, "scope_denied", "Only you install plugins, in Key's Settings › Plugins");
        }
        // Every action is exposed to clients unless a third-party plugin opted it out.
        if call.caller.is_external() && facts.is_some_and(|f| f.hidden) {
            return refuse(403, "scope_denied", format!("{action} is not offered to API, MCP or CLI clients"));
        }
        if let Some(v) = self.caller_plugin_refusal(&call.caller) {
            return v;
        }
        if let Some(reason) = self.plugin_action_refusal(&call.caller, action) {
            return refuse(403, "scope_denied", reason);
        }
        if let Some(reason) = self.seam_use_refusal(&call.caller, action) {
            return refuse(403, "scope_denied", reason);
        }
        let Some(grant) = self.grant_for(call) else {
            return match &call.caller {
                Caller::Plugin { plugin_id } => refuse(403, "plugin_disabled", format!("{plugin_id} is turned off")),
                Caller::Agent { .. } => refuse(401, "unauthorized", "This agent session has ended"),
                _ => refuse(401, "unauthorized", "API client has been revoked"),
            };
        };
        let manifest = match &call.caller {
            Caller::Plugin { plugin_id } => self.registry.manifest(plugin_id),
            _ => None,
        };
        if let Some(verdict) = policy::plugin_data_verdict(call, action, params, manifest) {
            return verdict;
        }
        if !matches!(call.caller, Caller::Plugin { .. })
            && let Some(verdict) = policy::plugin_namespace_refusal(&grant, action, params)
        {
            return verdict;
        }
        // Q13: a third-party plugin asks once in each workspace before it reaches Key's data
        // there. Its own actions and its own plugin data (checked above) are not asked for.
        let mut grant = grant;
        if let Caller::Plugin { plugin_id } = &call.caller
            && !self.first_party(plugin_id)
            && owner != Some(plugin_id.as_str())
            && !action.starts_with("plugin.data.")
            && action != "scheduler.job.run"
            && !facts.is_some_and(|f| f.app_scope)
            && let Some(ws) = call.workspace_id.as_deref().or_else(|| params.get("workspaceId").and_then(Value::as_str))
            && !self.workspace_grants.allowed(plugin_id, ws)
        {
            // Nothing is asked for a call its manifest refuses anyway.
            if let Some(reason) = policy::grant_refusal(&grant, action, facts.unwrap_or(&register::Facts::default())) {
                return refuse(403, "scope_denied", reason);
            }
            if !call.confirmed {
                return Verdict::Confirm { by: policy::Asker::Key, reason: "workspace".into() };
            }
            let all = call.grant_scope.as_deref() == Some("all");
            self.workspace_grants.set(plugin_id, if all { None } else { Some(ws) }, true);
            self.audit.append("grant", &call.caller.to_string(), plugin_id, Some(ws), if all { "allWorkspaces" } else { "workspace" }, None);
            grant.workspace_ids = self.workspace_grants.workspace_ids(plugin_id);
        }
        // A plugin always runs its own actions, writes included: those its manifest declares and,
        // first party, those it owns in Key's catalogue (its scheduled jobs run as it).
        // And it may ask to run its own scheduled jobs now (`scheduler.job.run` names only the
        // caller's jobs).
        if let Caller::Plugin { plugin_id } = &call.caller
            && (owner == Some(plugin_id.as_str()) || action == "scheduler.job.run")
        {
            grant.read_only = false;
            if let Some(names) = grant.action_names.as_mut() {
                names.push(action.to_string());
            }
        }
        policy::decide_granted(call, &grant, action, params, facts, route)
    }

    /// Plugins Key ships are granted every workspace at build time.
    fn first_party(&self, plugin: &str) -> bool {
        self.registry.manifest(plugin).is_some_and(|m| m.publisher.id == "org.key")
    }

    /// Allows a plugin one workspace (or all, with `None`), or stops allowing it (Settings ›
    /// Plugins › Permissions, or the sheet's choice). Takes effect on the next call.
    pub fn grant_workspace(&mut self, plugin: &str, workspace: Option<&str>, granted: bool) -> Result<(), String> {
        if self.registry.manifest(plugin).is_none() {
            return Err(format!("No plugin {plugin}"));
        }
        self.workspace_grants.set(plugin, workspace, granted);
        let outcome = match (workspace, granted) {
            (None, true) => "allWorkspaces",
            (None, false) => "revokedAll",
            (Some(_), true) => "workspace",
            (Some(_), false) => "revoked",
        };
        self.audit.append("grant", "main", plugin, workspace, outcome, None);
        Ok(())
    }

    /// How an approved call ended: `ok`, `error` (with its code) or `declined`.
    pub fn complete(&mut self, decision: u64, outcome: &str, code: Option<&str>) -> Result<(), String> {
        let pending = self.pending.remove(&decision).ok_or_else(|| format!("No open decision {decision}"))?;
        let detail = Some(match code {
            Some(c) => format!("decision {decision}: {c}"),
            None => format!("decision {decision}"),
        });
        self.audit.append_via("result", &pending.caller, &pending.action, pending.workspace.as_deref(), outcome, detail, pending.via.as_deref());
        Ok(())
    }

    /// An approved decision whose result is not in yet: `(caller, action, workspace)`. Native
    /// services open their tickets only on one of these.
    pub fn approved(&self, decision: u64) -> Option<(String, String, Option<String>)> {
        self.pending.get(&decision).map(|p| (p.caller.clone(), p.action.clone(), p.workspace.clone()))
    }

    /// The windows of `windows` this caller's grant may see (results of `ui.*` reads).
    pub fn scope_windows(&mut self, caller: &Caller, grant: Option<Grant>, windows: &[WindowFacts]) -> Result<Vec<u64>, Verdict> {
        if let Some(v) = self.caller_plugin_refusal(caller) {
            return Err(v);
        }
        let call = Call { caller: caller.clone(), grant, action: String::new(), params: Value::Null, workspace_id: None, spec: None, facts: CallFacts::default(), confirmed: false, grant_scope: None, via: None };
        let Some(grant) = self.grant_for(&call) else { return Err(refuse(401, "unauthorized", "API client has been revoked")) };
        Ok(windows.iter().filter(|w| policy::window_allowed(&grant, w)).map(|w| w.window_id).collect())
    }

    /// Whether a caller may use a workspace at all (event streams, discovery).
    pub fn scope_workspace(&mut self, caller: &Caller, grant: Option<Grant>, workspace_id: &str) -> Verdict {
        if let Some(v) = self.caller_plugin_refusal(caller) {
            return v;
        }
        let call = Call { caller: caller.clone(), grant, action: String::new(), params: Value::Null, workspace_id: Some(workspace_id.into()), spec: None, facts: CallFacts::default(), confirmed: false, grant_scope: None, via: None };
        match self.grant_for(&call) {
            None => refuse(401, "unauthorized", "API client has been revoked"),
            Some(g) if !g.workspace_allowed(workspace_id) => refuse(403, "scope_denied", "Workspace is outside this client's grant"),
            Some(_) => Verdict::Allow,
        }
    }

    /// `scope_workspace` before a named call: a refusal is audited as that call's decision, so
    /// calls refused before they are decided (plugin off, workspace outside the grant) appear
    /// in the caller's activity.
    pub fn scope_workspace_for(&mut self, caller: &Caller, grant: Option<Grant>, workspace_id: &str, action: Option<&str>, via: Option<&str>) -> Verdict {
        let verdict = self.scope_workspace(caller, grant, workspace_id);
        if let (Verdict::Refuse { code, .. }, Some(action)) = (&verdict, action) {
            let (action, _) = register::resolve_call(action, Value::Null);
            self.audit.append_via("decision", &caller.to_string(), &action, Some(workspace_id), "refuse", Some(code.clone()), via);
        }
        verdict
    }

    /// Which of these actions a caller may see (discovery: REST, MCP `tools/list`, agents).
    /// Actions of turned-off plugins are hidden from everyone. Returns `(name, mutates)`.
    pub fn visible(&mut self, caller: &Caller, grant: Option<Grant>, specs: &[SpecFacts]) -> Result<Vec<(String, bool)>, Verdict> {
        let call = Call { caller: caller.clone(), grant, action: String::new(), params: Value::Null, workspace_id: None, spec: None, facts: CallFacts::default(), confirmed: false, grant_scope: None, via: None };
        if let Some(v) = self.caller_plugin_refusal(caller) {
            return Err(v);
        }
        let grant = if caller.is_person() { Grant::person() } else { self.grant_for(&call).ok_or_else(|| refuse(401, "unauthorized", "API client has been revoked"))? };
        Ok(specs
            .iter()
            .filter_map(|s| {
                let facts = self.register.facts(&s.name, Some(s)).unwrap_or_default();
                let on = self.register.owner(&s.name).is_none_or(|o| self.registry.is_on(o));
                // Every action is listed unless a third-party plugin opted it out for clients.
                let exposed = !facts.hidden || !caller.is_external();
                (on && exposed && policy::grant_refusal(&grant, &s.name, &facts).is_none() && self.plugin_action_refusal(caller, &s.name).is_none()).then(|| (s.name.clone(), facts.mutates))
            })
            .collect())
    }

    /// The ledger's tick: plugins past their idle timeout unload (registry `idle`); due jobs
    /// are reported for main to run (`scheduler.jobs.due`, which reports each done).
    pub fn tick(&mut self) -> key_scheduler::Tick {
        let tick = self.scheduler.tick(now_ms());
        self.after_tick(tick)
    }

    /// The tick without the due jobs, for callers that do not run them (the permit clock, the
    /// activity monitor): they stay due for `scheduler.jobs.due`.
    pub fn housekeep(&mut self) -> key_scheduler::Tick {
        let tick = self.scheduler.housekeep(now_ms());
        self.after_tick(tick)
    }

    fn after_tick(&mut self, tick: key_scheduler::Tick) -> key_scheduler::Tick {
        // Named once (`preemptions`): the hosts holding them hear it now.
        self.forward_preemptions(&tick.preempt);
        for id in &tick.unload {
            if self.registry.state(id) == Some(PluginState::Active) && !self.registry.manifest(id).is_some_and(|m| registry::always_on(m.layer)) {
                self.registry.set_state(id, PluginState::Idle);
                self.changed(id);
            }
        }
        tick
    }

    /// Whether `name` is a fact the journal takes.
    pub fn is_fact(&self, name: &str) -> bool {
        bus::is_fact(name, &|n| self.registry.order().iter().any(|id| n.len() > id.len() && n.starts_with(id.as_str()) && n.as_bytes()[id.len()] == b'.'))
    }

    /// Journals facts and wakes the plugins whose declared filters take them. `source` is
    /// `kernel`, `main`, `host` or a plugin caller (which may only publish its own facts).
    pub fn publish(&mut self, draft: Draft, source: &str) -> Fact {
        let (fact, wake) = self.bus.append(draft, source);
        let now = now_ms();
        for plugin in wake {
            if !self.registry.is_on(&plugin) || !self.may_receive(&plugin, &fact) || !self.bus.should_wake(&plugin, now) {
                continue;
            }
            let _ = self.scheduler.activate(&plugin, key_scheduler::Trigger::Event(fact.name.clone()), now);
            if matches!(self.registry.state(&plugin), Some(PluginState::Enabled | PluginState::Idle)) {
                self.registry.set_state(&plugin, PluginState::Active);
                self.changed(&plugin);
            }
            self.events.push(KernelEvent { name: "events.wake".into(), payload: json!({"plugin": plugin, "event": fact.name, "cursor": fact.seq}) });
        }
        fact
    }

    /// Whether a plugin may receive a fact (K6, plugins.md §2.5 "read grant for the data in the
    /// event"): its own facts always; another plugin's with a `pluginData` grant to read it;
    /// lifecycle facts (`plugin.*`, `workspace.*`) always; annotations with `annotationsRead`,
    /// files with `filesRead`, everything else about the library with `itemsRead`. A
    /// third-party plugin hears a workspace's facts only once the person allowed it there (Q13).
    pub fn may_receive(&self, plugin: &str, fact: &Fact) -> bool {
        let Some(m) = self.registry.manifest(plugin) else { return false };
        if m.publisher.id == "org.key" && matches!(m.runtime, key_plugin_api::Runtime::Rust { .. }) {
            return true;
        }
        if let Some(ws) = fact.workspace_id.as_deref()
            && !self.first_party(plugin)
            && !self.workspace_grants.allowed(plugin, ws)
        {
            return false;
        }
        let name = fact.name.as_str();
        if name.len() > plugin.len() && name.starts_with(plugin) && name.as_bytes()[plugin.len()] == b'.' {
            return true;
        }
        let holds = |want: &dyn Fn(&Permission) -> bool| m.permissions.iter().any(|r| !r.optional && want(&r.permission));
        if let Some(other) = self.registry.order().iter().find(|id| name.len() > id.len() && name.starts_with(id.as_str()) && name.as_bytes()[id.len()] == b'.') {
            return holds(&|p| matches!(p, Permission::PluginData { plugin: o, .. } if o == other));
        }
        let family = name.split('.').next().unwrap_or_default();
        match family {
            "plugin" | "workspace" => true,
            "annotation" => holds(&|p| matches!(p, Permission::AnnotationsRead | Permission::AnnotationsWrite)),
            "file" => holds(&|p| matches!(p, Permission::FilesRead { .. })),
            _ => holds(&|p| matches!(p, Permission::ItemsRead { .. } | Permission::ItemsWrite { .. })),
        }
    }

    /// A consumer's next batch: a plugin's holds only the facts it may receive (the cursor
    /// still passes the rest).
    pub fn read_events(&mut self, consumer: &str, limit: usize, redeliver: bool) -> Result<bus::Batch, bus::ReplayExpired> {
        let mut batch = self.bus.read(consumer, limit, redeliver)?;
        if self.registry.manifest(consumer).is_some() {
            batch.events.retain(|f| self.may_receive(consumer, f));
        }
        Ok(batch)
    }

    /// Checks a publisher's facts: known names; a plugin only its own `<id>.*`.
    pub fn check_fact(&self, name: &str, source: &Caller) -> Result<(), String> {
        match source {
            Caller::Plugin { plugin_id } if !name.starts_with(&format!("{plugin_id}.")) => Err(format!("{plugin_id} can only publish events under its own id")),
            Caller::Plugin { plugin_id } if !self.registry.is_on(plugin_id) => Err(format!("{plugin_id} is turned off")),
            Caller::Main | Caller::Plugin { .. } if self.is_fact(name) => Ok(()),
            Caller::Main | Caller::Plugin { .. } => Err(format!("{name} is not a fact the journal takes")),
            _ => Err("Only main and plugins publish facts".into()),
        }
    }

    /// Facts of a host command that succeeded, journaled, with how main delivers each.
    pub fn command_facts(&mut self, command: &str, args: &Value, result: &Value, workspace: &str) -> (Vec<(Option<Fact>, facts::Notice)>, bool) {
        let notices = facts::command_notices(command, args, result, workspace);
        let follow = notices.follow_shared_files;
        (self.journal_notices(notices.notices, "main"), follow)
    }

    /// A desktop host's own event, journaled when it is a fact.
    pub fn host_facts(&mut self, workspace: &str, name: &str, result: &Value) -> Vec<(Option<Fact>, facts::Notice)> {
        let notices = facts::host_notices(workspace, name, result);
        self.journal_notices(notices, "host")
    }

    fn journal_notices(&mut self, notices: Vec<facts::Notice>, source: &str) -> Vec<(Option<Fact>, facts::Notice)> {
        notices
            .into_iter()
            .map(|n| {
                let fact = self.is_fact(&n.name).then(|| {
                    let mut draft = Draft::new(&n.name, n.workspace_id.as_deref(), n.payload.clone());
                    draft.context = bus::context_of(&n.payload);
                    // The change name the local API's stream sent live, so a client resuming
                    // from a kernel cursor after a restart hears the same change.
                    if let Some(change) = &n.change {
                        draft.context.insert("change".into(), serde_json::Value::String(change.clone()));
                    }
                    self.publish(draft, source)
                });
                (fact, n)
            })
            .collect()
    }

    /// Attaches an in-process listener for a plugin that is on. Wrapping (around) is for
    /// first-party Rust only; sandboxed plugins act before the operation.
    pub fn listen_local(&mut self, plugin: &str, hook: &str, priority: i32, listener: LocalListener) -> Result<(), String> {
        let m = self.registry.manifest(plugin).cloned().ok_or_else(|| format!("No plugin {plugin}"))?;
        if !self.registry.is_on(plugin) {
            return Err(format!("{} is turned off", m.name));
        }
        let granted = m.publisher.id == "org.key" || m.permissions.iter().any(|p| matches!(&p.permission, Permission::Intercept { hooks } if hooks.iter().any(|h| h == hook)));
        if !granted {
            return Err(format!("{plugin} has no intercept permission for {hook}"));
        }
        let fresh = !self.hooks.list().iter().any(|l| l.plugin == plugin && l.hook == hook);
        if let Err(e) = self.hooks.listen_local(plugin, hook, priority, listener, may_wrap(&m), is_sandboxed(&m)) {
            self.audit.append("hook", &Caller::Plugin { plugin_id: plugin.into() }.to_string(), hook, None, "rejected", Some(e.clone()));
            return Err(e);
        }
        if fresh {
            self.registry.push_effect(plugin, Effect::Hook { hook: hook.into() })?;
        }
        Ok(())
    }

    /// Runs a hook in this process (kernel-dispatched hooks; first-party Rust may wrap).
    /// `remote` answers for listeners outside the process. Every decision is audited.
    pub fn run_hook(&mut self, hook: &str, subject: &str, caller: &Caller, context: &BTreeMap<String, Value>, value: Value, remote: &mut dyn FnMut(&str, &Value) -> HookResult) -> Result<Outcome, String> {
        if hook == "action.run" && register::sealed_seam(subject).is_some() {
            self.audit.append("hook", &caller.to_string(), &format!("{hook} {subject}"), None, "sealed", None);
            return Ok(Outcome::Continue { value });
        }
        let (outcome, steps) = self.hooks.run_local(hook, context, value, remote)?;
        let label = if subject.is_empty() { hook.to_string() } else { format!("{hook} {subject}") };
        for step in steps {
            self.audit.append("hook", &Caller::Plugin { plugin_id: step.plugin.clone() }.to_string(), &label, None, step.outcome, step.detail);
        }
        self.audit_outcome(&caller.to_string(), &label, None, &outcome);
        Ok(outcome)
    }

    fn audit_outcome(&mut self, caller: &str, label: &str, workspace: Option<&str>, outcome: &Outcome) {
        let (o, detail) = match outcome {
            Outcome::Continue { .. } => ("continue", None),
            Outcome::Answered { by, .. } => ("answered", Some(format!("by {by}"))),
            Outcome::Vetoed { reason, by } => ("vetoed", Some(format!("by {by}: {reason}"))),
        };
        self.audit.append("hook", caller, label, workspace, o, detail);
    }

    /// Starts a hook run main steps through (its out-of-process listeners). For `action.run`,
    /// `decision` names the approved call; the value is `{action, params}`.
    #[allow(clippy::too_many_arguments)]
    pub fn hook_begin(&mut self, hook: &str, subject: &str, caller: &Caller, workspace: Option<&str>, mut context: BTreeMap<String, Value>, value: Value, decision: Option<u64>) -> Result<hooks::Begun, String> {
        let sealed = hook == "action.run" && register::sealed_seam(subject).is_some();
        if hook == "action.run" {
            if decision.is_none_or(|d| !self.pending.contains_key(&d)) {
                return Err("action.run runs for an approved decision".into());
            }
            context.extend(self.action_context(subject));
        } else if decision.is_some() {
            context.extend(self.action_context(subject));
        }
        // An approved call's run is audited under that call's caller.
        let caller = decision.and_then(|d| self.pending.get(&d)).map_or_else(|| caller.to_string(), |p| p.caller.clone());
        let mut begun = self.hooks.begin(hook, subject, &caller, workspace, &context, value, decision, sealed)?;
        begun.listeners.retain(|l| self.registry.is_on(&l.plugin));
        if sealed {
            self.audit.append("hook", &caller, &format!("{hook} {subject}"), workspace, "sealed", None);
        }
        Ok(begun)
    }

    /// One out-of-process listener's answer. A sandboxed listener that answers after the
    /// operation is refused; rewritten `action.run` params are decided again.
    pub fn hook_step(&mut self, run: u64, plugin: &str, result: HookResult, elapsed_ms: Option<u64>) -> Result<hooks::Stepped, String> {
        let (step, mut stepped, info) = self.hooks.step(run, plugin, result, elapsed_ms)?;
        let label = if info.subject.is_empty() { info.hook.to_string() } else { format!("{} {}", info.hook, info.subject) };
        self.audit.append("hook", &Caller::Plugin { plugin_id: plugin.into() }.to_string(), &label, info.workspace.as_deref(), step.outcome, step.detail);
        if let (Some(Outcome::Continue { value }), Some(decision)) = (&stepped.done, info.decision)
            && let Some(pending) = self.pending.get(&decision)
            && value.get("params") != Some(&pending.call.params)
        {
            let mut call = pending.call.clone();
            call.params = value.get("params").cloned().unwrap_or_else(bus::object);
            let action = call.action.clone();
            let (_, owner, route, _) = self.execution(&action);
            let facts = self.register.facts(&action, call.spec.as_ref());
            if !matches!(self.verdict(&call, &action, &call.params, owner.as_deref(), facts.as_ref(), route), Verdict::Allow) {
                stepped.done = Some(Outcome::Vetoed { reason: "The rewritten parameters need the caller's approval again or are outside its grant".into(), by: plugin.into() });
            } else if let Some(p) = self.pending.get_mut(&decision) {
                p.call.params = call.params;
            }
        }
        if let Some(done) = stepped.done.clone() {
            self.audit_outcome(&info.caller, &label, info.workspace.as_deref(), &done);
        }
        Ok(stepped)
    }

    pub fn status(&self) -> Value {
        json!({
            "protocolVersion": PROTOCOL_VERSION,
            "plugins": self.registry.list().len(),
            "issues": self.registry.issues,
            "auditSeq": self.audit.last_seq(),
            "eventSeq": self.bus.last_seq(),
        })
    }
}
