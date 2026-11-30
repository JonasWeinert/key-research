//! Key's kernel authority (docs/architecture/plugins.md §2, docs/architecture/kernel-api.md).
//!
//! One [`Kernel`] holds the plugin registry and lifecycle, the action register (owners,
//! routes, facts, aliases), callers and their grants, the seam registry and the audit log.
//! `key-kernel-host` serves it to main over the hosts' framed stdio protocol; main stamps
//! every call with its caller and executes only what [`Kernel::decide`] approves.
pub mod audit;
pub mod caller;
pub mod host;
pub mod ledger;
pub mod native;
pub mod os;
pub mod policy;
pub mod register;
pub mod registry;
pub mod seams;
pub mod secrets;
pub mod workspaces;

pub use audit::{Audit, AuditEntry};
pub use caller::{Caller, Grant, pattern_matches};
pub use policy::{Asker, Call, CallFacts, Decision, DocumentFacts, Verdict, WindowFacts};
pub use register::{Register, Route, SpecFacts};
pub use registry::{Effect, LoadIssue, PluginInfo, PluginState, Registry};
pub use seams::Seams;

use key_plugin_api::{Layer, Permission, hook_definition};
use policy::refuse;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;

/// The kernel's protocol version (`kernel.status`).
pub const PROTOCOL_VERSION: u32 = 1;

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
}

struct Pending {
    caller: String,
    action: String,
    workspace: Option<String>,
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
    /// Grants the kernel holds: agent sessions (opened through it) and the last grant record
    /// main attached for each API client.
    callers: BTreeMap<String, Grant>,
    choices: Choices,
    choices_path: Option<PathBuf>,
    pending: BTreeMap<u64, Pending>,
    events: Vec<KernelEvent>,
    /// The app-wide `kernel.scheduler` ledger (crates/key-scheduler): every plugin that is on
    /// is registered, every approved call activates its owner, idle plugins unload.
    pub scheduler: key_scheduler::Scheduler,
    /// Which workspaces each third-party plugin may use (Q13).
    pub workspace_grants: workspaces::WorkspaceGrants,
    /// The hosts' background permits, waiting or running in [`Kernel::scheduler`].
    pub permits: ledger::Permits,
}

pub(crate) fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// The ledger's registration for a plugin, from its manifest.
/// The kernel's own idle jobs on the app-wide ledger (K2): plugin data upgrades in bulk and
/// the sweep that purges deletions past undo. Main runs each in every open workspace.
pub const KERNEL_JOBS: &[(&str, &str, u32)] = &[("pluginDataUpgrade", "plugin.data.upgrade.step", 3_600), ("pluginDataSweep", "plugin.data.sweep", 86_400)];

fn kernel_jobs() -> key_scheduler::Registration {
    let mut r = key_scheduler::Registration::new("org.key.kernel", "Kernel", Layer::Kernel);
    r.request.jobs = KERNEL_JOBS
        .iter()
        .map(|(id, action, every)| key_plugin_api::ScheduledJob { id: (*id).into(), action: (*action).into(), every_secs: *every, class: key_plugin_api::Class::Idle, when: None })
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
    r.sandboxed = matches!(m.runtime, key_plugin_api::Runtime::Wasm { .. } | key_plugin_api::Runtime::JsWorker { .. });
    r
}

impl Kernel {
    /// Starts the kernel over declared plugins: every first-party plugin the person has not
    /// turned off, every third-party plugin they turned on, dependencies first.
    pub fn new(registry: Registry, audit: Audit, choices_path: Option<PathBuf>) -> Self {
        let choices = choices_path
            .as_ref()
            .and_then(|p| std::fs::read_to_string(p).ok())
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default();
        let workspace_grants = workspaces::WorkspaceGrants::open(choices_path.as_ref().and_then(|p| p.parent()).map(|d| d.join("workspace-grants.json")));
        let mut kernel = Kernel {
            registry,
            register: Register::new(),
            seams: Seams::new(),
            audit,
            callers: BTreeMap::new(),
            choices,
            choices_path,
            pending: BTreeMap::new(),
            events: Vec::new(),
            scheduler: key_scheduler::Scheduler::new(key_scheduler::Policy::for_machine()),
            workspace_grants,
            permits: ledger::Permits::default(),
        };
        for id in kernel.registry.order().to_vec() {
            let m = kernel.registry.manifest(&id).cloned().expect("declared");
            kernel.register.declare(&id, &declared_actions(&m));
            if kernel.wanted(&id) && kernel.registry.requires(&id).iter().all(|d| kernel.registry.is_on(d)) {
                let _ = kernel.turn_on(&id);
            } else {
                kernel.registry.set_state(&id, PluginState::Disabled);
            }
        }
        kernel.scheduler.register(kernel_jobs(), now_ms());
        kernel.events.clear();
        kernel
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

    /// A due job ran (main reports it): the ledger waits a full period for the next run.
    pub fn job_done(&mut self, plugin: &str, job: &str, ok: bool) -> Result<(), String> {
        self.scheduler.job_done(plugin, job, ok, now_ms()).map_err(|e| e.to_string())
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
        self.events.push(KernelEvent { name: "plugin.stateChanged".into(), payload: json!({"id": id, "state": state}) });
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
        for h in &m.hooks {
            self.registry.push_effect(id, Effect::Hook { hook: h.hook.clone() })?;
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
        self.scheduler.unregister(id);
        self.callers.remove(&Caller::Plugin { plugin_id: id.into() }.to_string());
        self.audit.append("lifecycle", "kernel", id, None, "disabled", None);
        self.changed(id);
    }

    fn undo(&mut self, id: &str, effect: &Effect) {
        match effect {
            Effect::Actions { .. } => self.register.release(id),
            Effect::Seam { seam } => self.seams.withdraw(id, seam),
            Effect::Consumer { seam } => self.seams.withdraw_consumer(id, seam),
            Effect::Hook { .. } | Effect::External { .. } => {}
        }
    }

    /// Turns a plugin on, with the plugins it requires. Returns every plugin turned on.
    pub fn enable(&mut self, id: &str) -> Result<Vec<String>, String> {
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
        self.registry
            .order()
            .iter()
            .filter(|id| self.registry.is_on(id) && self.registry.effects(id).iter().any(|e| matches!(e, Effect::Hook { hook } if hook == "action.run")))
            .cloned()
            .collect()
    }

    /// Opens an agent session caller: the kernel defines its grant.
    pub fn open_agent(&mut self, session_id: &str, workspace_id: &str, folder: Option<&str>) -> Grant {
        let grant = Grant::agent_session(workspace_id, folder);
        let caller = Caller::Agent { session_id: session_id.into() }.to_string();
        self.callers.insert(caller.clone(), grant.clone());
        self.audit.append("caller", &caller, "agent.session", Some(workspace_id), "opened", None);
        grant
    }

    /// Forgets a caller (a revoked client, a closed session): its calls are refused.
    pub fn close_caller(&mut self, caller: &Caller) {
        let key = caller.to_string();
        if self.callers.remove(&key).is_some() {
            self.audit.append("caller", &key, "caller", None, "closed", None);
        }
    }

    /// The grant a caller runs under now; `None` refuses it.
    fn grant_for(&mut self, call: &Call) -> Option<Grant> {
        match &call.caller {
            Caller::Ui { .. } | Caller::Main => Some(Grant::person()),
            Caller::Api { .. } | Caller::Cli { .. } => {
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
                if !self.first_party(plugin_id) {
                    grant.workspace_ids = self.workspace_grants.workspace_ids(plugin_id);
                }
                Some(grant)
            }
        }
    }

    /// The decision for one call, recorded in the audit log.
    pub fn decide(&mut self, call: Call) -> Decision {
        let (action, params) = register::resolve_call(&call.action, call.params.clone());
        let owner = self.register.owner(&action).map(str::to_string);
        let route = self.register.route(&action);
        let facts = self.register.facts(&action, call.spec.as_ref());
        let verdict = self.verdict(&call, &action, &params, owner.as_deref(), facts.as_ref(), route);
        let caller = call.caller.to_string();
        let (outcome, detail) = match &verdict {
            Verdict::Allow => ("allow", None),
            Verdict::Confirm { reason, .. } => ("confirm", Some(reason.clone())),
            Verdict::Refuse { code, .. } => ("refuse", Some(code.clone())),
        };
        let id = self.audit.append("decision", &caller, &action, call.workspace_id.as_deref(), outcome, detail);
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
            self.pending.insert(id, Pending { caller, action: action.clone(), workspace: call.workspace_id.clone() });
        }
        Decision { id, action, params, owner, route, known: facts.is_some(), mutates: facts.is_some_and(|f| f.mutates), verdict }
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
        if call.caller.is_person() {
            return Verdict::Allow;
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
        // Q13: a third-party plugin asks once in each workspace before it reaches Key's data
        // there. Its own actions and its own plugin data (checked above) are not asked for.
        let mut grant = grant;
        if let Caller::Plugin { plugin_id } = &call.caller
            && !self.first_party(plugin_id)
            && owner != Some(plugin_id.as_str())
            && !action.starts_with("plugin.data.")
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
        self.audit.append("result", &pending.caller, &pending.action, pending.workspace.as_deref(), outcome, detail);
        Ok(())
    }

    /// An approved decision whose result is not in yet: `(caller, action, workspace)`. Native
    /// services open their tickets only on one of these.
    pub fn approved(&self, decision: u64) -> Option<(String, String, Option<String>)> {
        self.pending.get(&decision).map(|p| (p.caller.clone(), p.action.clone(), p.workspace.clone()))
    }

    /// The windows of `windows` this caller's grant may see (results of `ui.*` reads).
    pub fn scope_windows(&mut self, caller: &Caller, grant: Option<Grant>, windows: &[WindowFacts]) -> Result<Vec<u64>, Verdict> {
        let call = Call { caller: caller.clone(), grant, action: String::new(), params: Value::Null, workspace_id: None, spec: None, facts: CallFacts::default(), confirmed: false, grant_scope: None };
        let Some(grant) = self.grant_for(&call) else { return Err(refuse(401, "unauthorized", "API client has been revoked")) };
        Ok(windows.iter().filter(|w| policy::window_allowed(&grant, w)).map(|w| w.window_id).collect())
    }

    /// Whether a caller may use a workspace at all (event streams, discovery).
    pub fn scope_workspace(&mut self, caller: &Caller, grant: Option<Grant>, workspace_id: &str) -> Verdict {
        let call = Call { caller: caller.clone(), grant, action: String::new(), params: Value::Null, workspace_id: Some(workspace_id.into()), spec: None, facts: CallFacts::default(), confirmed: false, grant_scope: None };
        match self.grant_for(&call) {
            None => refuse(401, "unauthorized", "API client has been revoked"),
            Some(g) if !g.workspace_allowed(workspace_id) => refuse(403, "scope_denied", "Workspace is outside this client's grant"),
            Some(_) => Verdict::Allow,
        }
    }

    /// Which of these actions a caller may see (discovery: REST, MCP `tools/list`, agents).
    /// Actions of turned-off plugins are hidden from everyone. Returns `(name, mutates)`.
    pub fn visible(&mut self, caller: &Caller, grant: Option<Grant>, specs: &[SpecFacts]) -> Result<Vec<(String, bool)>, Verdict> {
        let call = Call { caller: caller.clone(), grant, action: String::new(), params: Value::Null, workspace_id: None, spec: None, facts: CallFacts::default(), confirmed: false, grant_scope: None };
        let grant = if caller.is_person() { Grant::person() } else { self.grant_for(&call).ok_or_else(|| refuse(401, "unauthorized", "API client has been revoked"))? };
        Ok(specs
            .iter()
            .filter_map(|s| {
                let facts = self.register.facts(&s.name, Some(s)).unwrap_or_default();
                let on = self.register.owner(&s.name).is_none_or(|o| self.registry.is_on(o));
                (on && policy::grant_refusal(&grant, &s.name, &facts).is_none()).then(|| (s.name.clone(), facts.mutates))
            })
            .collect())
    }

    /// The ledger's tick: plugins past their idle timeout unload (registry `idle`); due jobs
    /// are reported for main to run.
    pub fn tick(&mut self) -> key_scheduler::Tick {
        let tick = self.scheduler.tick(now_ms());
        for id in &tick.unload {
            if self.registry.state(id) == Some(PluginState::Active) && !self.registry.manifest(id).is_some_and(|m| registry::always_on(m.layer)) {
                self.registry.set_state(id, PluginState::Idle);
                self.changed(id);
            }
        }
        tick
    }

    pub fn status(&self) -> Value {
        json!({
            "protocolVersion": PROTOCOL_VERSION,
            "plugins": self.registry.list().len(),
            "issues": self.registry.issues,
            "auditSeq": self.audit.last_seq(),
        })
    }
}
