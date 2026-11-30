//! Key's kernel authority (docs/architecture/plugins.md §2, docs/architecture/kernel-api.md).
//!
//! One [`Kernel`] holds the plugin registry and lifecycle, the action register (owners,
//! routes, facts, aliases), callers and their grants, the seam registry and the audit log.
//! `key-kernel-host` serves it to main over the hosts' framed stdio protocol; main stamps
//! every call with its caller and executes only what [`Kernel::decide`] approves.
pub mod audit;
pub mod caller;
pub mod host;
pub mod os;
pub mod permissions;
pub mod policy;
pub mod register;
pub mod registry;
pub mod seams;
pub mod secrets;

pub use audit::{Activity, Audit, AuditEntry};
pub use caller::{Caller, Grant, pattern_matches};
pub use policy::{Asker, Call, CallFacts, Decision, DocumentFacts, Verdict, WindowFacts};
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
    events: Vec<KernelEvent>,
    /// The app-wide `kernel.scheduler` ledger (crates/key-scheduler): every plugin that is on
    /// is registered, every approved call activates its owner, idle plugins unload.
    pub scheduler: key_scheduler::Scheduler,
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
            self.pending.insert(id, Pending { caller, action: action.clone(), workspace: call.workspace_id.clone(), via: call.via.clone() });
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
        if let Some(v) = self.caller_plugin_refusal(&call.caller) {
            return v;
        }
        if let Some(reason) = self.plugin_action_refusal(&call.caller, action) {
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
        policy::decide_granted(call, &grant, action, params, facts, route)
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

    /// The windows of `windows` this caller's grant may see (results of `ui.*` reads).
    pub fn scope_windows(&mut self, caller: &Caller, grant: Option<Grant>, windows: &[WindowFacts]) -> Result<Vec<u64>, Verdict> {
        if let Some(v) = self.caller_plugin_refusal(caller) {
            return Err(v);
        }
        let call = Call { caller: caller.clone(), grant, action: String::new(), params: Value::Null, workspace_id: None, spec: None, facts: CallFacts::default(), confirmed: false, via: None };
        let Some(grant) = self.grant_for(&call) else { return Err(refuse(401, "unauthorized", "API client has been revoked")) };
        Ok(windows.iter().filter(|w| policy::window_allowed(&grant, w)).map(|w| w.window_id).collect())
    }

    /// Whether a caller may use a workspace at all (event streams, discovery).
    pub fn scope_workspace(&mut self, caller: &Caller, grant: Option<Grant>, workspace_id: &str) -> Verdict {
        if let Some(v) = self.caller_plugin_refusal(caller) {
            return v;
        }
        let call = Call { caller: caller.clone(), grant, action: String::new(), params: Value::Null, workspace_id: Some(workspace_id.into()), spec: None, facts: CallFacts::default(), confirmed: false, via: None };
        match self.grant_for(&call) {
            None => refuse(401, "unauthorized", "API client has been revoked"),
            Some(g) if !g.workspace_allowed(workspace_id) => refuse(403, "scope_denied", "Workspace is outside this client's grant"),
            Some(_) => Verdict::Allow,
        }
    }

    /// Which of these actions a caller may see (discovery: REST, MCP `tools/list`, agents).
    /// Actions of turned-off plugins are hidden from everyone. Returns `(name, mutates)`.
    pub fn visible(&mut self, caller: &Caller, grant: Option<Grant>, specs: &[SpecFacts]) -> Result<Vec<(String, bool)>, Verdict> {
        let call = Call { caller: caller.clone(), grant, action: String::new(), params: Value::Null, workspace_id: None, spec: None, facts: CallFacts::default(), confirmed: false, via: None };
        if let Some(v) = self.caller_plugin_refusal(caller) {
            return Err(v);
        }
        let grant = if caller.is_person() { Grant::person() } else { self.grant_for(&call).ok_or_else(|| refuse(401, "unauthorized", "API client has been revoked"))? };
        Ok(specs
            .iter()
            .filter_map(|s| {
                let facts = self.register.facts(&s.name, Some(s)).unwrap_or_default();
                let on = self.register.owner(&s.name).is_none_or(|o| self.registry.is_on(o));
                (on && policy::grant_refusal(&grant, &s.name, &facts).is_none() && self.plugin_action_refusal(caller, &s.name).is_none()).then(|| (s.name.clone(), facts.mutates))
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
