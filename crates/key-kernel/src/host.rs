//! `key-kernel-host`: the kernel served to main over the hosts' framed stdio protocol
//! (`main/rust-bridge.ts`): a little-endian u32 length, then a JSON frame. Requests are
//! `{id, command, args}`; replies `{id, ok, result | error, binaryLength: 0}`; events
//! `{id: 0, event, result, binaryLength: 0}`. Only main writes to stdin, so every caller in a
//! request was stamped by main. See docs/architecture/kernel-api.md for the commands.
use crate::caller::{Caller, Grant};
use crate::permissions::{ClientKind, LegacyClient, PluginGrant};
use crate::policy::{Call, WindowFacts};
use crate::register::SpecFacts;
use crate::registry::Effect;
use crate::secrets::{ImportEntry, SecretStore};
use crate::Kernel;
use crate::native::Native;
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::io::{self, Read, Write};

pub const MAX_FRAME: usize = 1024 * 1024;

pub fn read_frame<R: Read>(reader: &mut R) -> io::Result<Option<Value>> {
    let mut prefix = [0u8; 4];
    loop {
        match reader.read(&mut prefix[..1]) {
            Ok(0) => return Ok(None),
            Ok(_) => break,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(e),
        }
    }
    reader.read_exact(&mut prefix[1..])?;
    let length = u32::from_le_bytes(prefix) as usize;
    if length == 0 || length > MAX_FRAME {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "Invalid kernel frame length"));
    }
    let mut bytes = vec![0; length];
    reader.read_exact(&mut bytes)?;
    serde_json::from_slice(&bytes).map(Some).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))
}

pub fn write_frame<W: Write>(writer: &mut W, value: &Value) -> io::Result<()> {
    let mut bytes = serde_json::to_vec(value).map_err(io::Error::other)?;
    if bytes.len() > MAX_FRAME {
        let id = value.get("id").cloned().unwrap_or(Value::from(0));
        bytes = serde_json::to_vec(&json!({"id": id, "ok": false, "error": "Kernel result exceeds the frame limit", "binaryLength": 0}))?;
    }
    writer.write_all(&(bytes.len() as u32).to_le_bytes())?;
    writer.write_all(&bytes)?;
    writer.flush()
}

pub struct Host {
    pub kernel: Kernel,
    pub secrets: Option<SecretStore>,
    /// Native OS services: tickets for main's presenters, share copies, the platform.
    pub native: Native,
    /// The Services menu provider (`os.services.provide`, services.rs).
    pub services: crate::services::Services,
}

fn args<T: for<'de> Deserialize<'de>>(value: Value) -> Result<T, String> {
    serde_json::from_value(value).map_err(|e| format!("Invalid arguments: {e}"))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct JobDone {
    plugin: String,
    job: String,
    #[serde(default = "yes")]
    ok: bool,
    /// The job's own pace: run next this many ms from now.
    #[serde(default, rename = "nextInMs")]
    next_in_ms: Option<u64>,
}
fn yes() -> bool {
    true
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SettingsSet {
    id: String,
    values: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SettingsImport {
    settings: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Id {
    id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ServiceReply {
    request: u64,
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    error: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PluginSecret {
    plugin_id: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    value: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PlaceSecret {
    plugin_id: String,
    url: String,
    secret: crate::plugin_secrets::Placement,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NetCall {
    plugin_id: String,
    url: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PageCall {
    plugin_id: String,
    capability: key_plugin_api::PageCapability,
    url: String,
    #[serde(default)]
    confirmed: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SiteRevoke {
    plugin_id: String,
    #[serde(default)]
    site: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UsageReport {
    id: String,
    wall_ms: u64,
    memory_bytes: u64,
    #[serde(default = "yes")]
    ok: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LimitsSet {
    id: String,
    #[serde(flatten)]
    limits: key_scheduler::Limits,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Complete {
    decision: u64,
    outcome: String,
    #[serde(default)]
    code: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Scoped {
    caller: Caller,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ScopeWindows {
    caller: Caller,
    #[serde(default)]
    grant: Option<Grant>,
    windows: Vec<WindowFacts>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ScopeWorkspace {
    caller: Caller,
    #[serde(default)]
    grant: Option<Grant>,
    workspace_id: String,
    /// The call this check is for; a refusal is then audited as its decision.
    #[serde(default)]
    action: Option<String>,
    #[serde(default)]
    via: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Visible {
    caller: Caller,
    #[serde(default)]
    grant: Option<Grant>,
    actions: Vec<SpecFacts>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OpenAgent {
    session_id: String,
    workspace_id: String,
    #[serde(default)]
    folder: Option<String>,
    #[serde(default)]
    name: Option<String>,
    /// A restarted kernel is told when the session first opened.
    #[serde(default)]
    opened_at: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Issue {
    name: String,
    grant: Grant,
    #[serde(default)]
    kind: ClientKind,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Token {
    token: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpdateClient {
    id: String,
    grant: Grant,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ImportClients {
    clients: Vec<LegacyClient>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ActivityOf {
    #[serde(default)]
    id: Option<String>,
    #[serde(default)]
    caller: Option<Caller>,
    #[serde(default = "fifty")]
    limit: usize,
}
fn fifty() -> usize {
    50
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PluginGrantArgs {
    plugin: String,
    #[serde(flatten)]
    grant: PluginGrant,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Plugin {
    plugin: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RegisterEffect {
    plugin: String,
    effect: Effect,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Choose {
    seam: String,
    plugin: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AuditRead {
    #[serde(default)]
    after: Option<u64>,
    #[serde(default = "hundred")]
    limit: usize,
}
fn hundred() -> usize {
    100
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Publish {
    events: Vec<crate::bus::Draft>,
    #[serde(default)]
    source: Option<Caller>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CommandDone {
    command: String,
    #[serde(default)]
    args: Value,
    #[serde(default)]
    result: Value,
    workspace_id: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct HostEvent {
    workspace_id: String,
    name: String,
    #[serde(default)]
    result: Value,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Subscribe {
    consumer: String,
    #[serde(default)]
    filters: Vec<crate::bus::Filter>,
    #[serde(default)]
    from: Option<u64>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadEvents {
    consumer: String,
    #[serde(default = "hundred")]
    limit: usize,
    #[serde(default)]
    redeliver: bool,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Replay {
    after: u64,
    #[serde(default)]
    filters: Vec<crate::bus::Filter>,
    #[serde(default = "hundred")]
    limit: usize,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Ack {
    consumer: String,
    cursor: u64,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Live {
    name: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct HookBegin {
    hook: String,
    #[serde(default)]
    subject: String,
    /// Who runs the operation; an `action.run` run takes its decision's caller.
    #[serde(default = "main_caller")]
    caller: Caller,
    #[serde(default)]
    workspace_id: Option<String>,
    #[serde(default)]
    context: BTreeMap<String, Value>,
    #[serde(default)]
    value: Value,
    #[serde(default)]
    decision: Option<u64>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct HookStep {
    run: u64,
    plugin: String,
    result: crate::hooks::HookResult,
    #[serde(default)]
    elapsed_ms: Option<u64>,
}

fn main_caller() -> Caller {
    Caller::Main
}

/// A notice as main delivers it, with its cursor when journaled.
fn notices(list: Vec<(Option<crate::bus::Fact>, crate::facts::Notice)>) -> Value {
    Value::Array(
        list.into_iter()
            .map(|(fact, notice)| {
                let mut v = serde_json::to_value(notice).unwrap_or_default();
                if let (Some(fact), Value::Object(map)) = (fact, &mut v) {
                    map.insert("seq".into(), json!(fact.seq));
                }
                v
            })
            .collect(),
    )
}

/// Main-side readers name themselves `main:<name>`; plugin consumers are the kernel's.
fn reader(consumer: &str) -> Result<&str, String> {
    if consumer.starts_with("main:") && consumer.len() > 5 && consumer.len() <= 128 { Ok(consumer) } else { Err(format!("{consumer:?} is not a reader name (main:<name>)")) }
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReportConflicts {
    owner: String,
    workspace_id: String,
    #[serde(default)]
    conflicts: Vec<crate::conflicts::SyncConflict>,
    #[serde(default)]
    replace: bool,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ListConflicts {
    #[serde(default)]
    workspace_id: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ResolveConflict {
    owner: String,
    workspace_id: String,
    id: String,
    choice: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TakeConflicts {
    owner: String,
    workspace_id: String,
}
#[derive(Deserialize)]
struct Name {
    name: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SetSecret {
    name: String,
    value: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ImportSecrets {
    secrets: BTreeMap<String, ImportEntry>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OsPath {
    path: String,
    #[serde(default)]
    app: Option<String>,
    #[serde(default)]
    caller: Option<Caller>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PermitRequest {
    host: String,
    ticket: u64,
    plugin: String,
    #[serde(default)]
    class: Option<String>,
    #[serde(default)]
    kind: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PermitFinish {
    task: u64,
    #[serde(default)]
    usage: key_scheduler::Usage,
    #[serde(default = "yes")]
    ok: bool,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Reports {
    reports: Vec<crate::ledger::Report>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct HostName {
    host: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SchedulerAction {
    name: String,
    #[serde(default = "empty")]
    params: Value,
    /// Who asked (main passes it on): `scheduler.job.run` runs the calling plugin's own job.
    #[serde(default)]
    caller: Option<Caller>,
}
/// `packages.pin`: a third-party WASM package's digest at load (K7).
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PinPackage {
    id: String,
    sha256: String,
    #[serde(default)]
    repin: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GrantWorkspace {
    plugin: String,
    /// None: All workspaces.
    #[serde(default)]
    workspace_id: Option<String>,
    granted: bool,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OsCall {
    decision: u64,
    #[serde(default = "empty")]
    request: Value,
}
fn empty() -> Value {
    json!({})
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OsFinish {
    ticket: u64,
    #[serde(default = "empty")]
    result: Value,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OsCopy {
    decision: u64,
    name: String,
    extension: String,
}

/// The scheduler's test cadence (`KEY_SCHEDULER_TEST_CADENCE_MS`, in ms), taken only in test
/// mode (`KEY_KERNEL_OS=fake`, which main sets for `KEY_TEST_MODE=1`): anywhere else it is
/// ignored, so no setting can make a person's jobs run more often than their manifests say.
pub fn test_cadence(os: Option<&str>, cadence: Option<&str>) -> Option<u64> {
    if os != Some("fake") {
        return None;
    }
    cadence?.trim().parse::<u64>().ok().filter(|ms| *ms > 0)
}

impl Host {
    /// A host over `kernel` with the process's native platform (the fake one when
    /// `KEY_KERNEL_OS=fake`). Copies a crashed run left behind are swept.
    pub fn new(kernel: Kernel, secrets: Option<SecretStore>) -> Self {
        let mut native = Native::for_process();
        native.sweep(crate::native::SHARE_COPY_TTL_MS);
        let mut kernel = kernel;
        // The Mac's signals lend idle capacity; tests and KEY_SCHEDULER_SIGNALS=off see a user
        // at the keyboard on power.
        if cfg!(target_os = "macos") && std::env::var("KEY_SCHEDULER_SIGNALS").map_or(true, |v| v != "off") {
            kernel.permits.signals = Some(Box::new(key_scheduler::signals::SystemSignals));
        }
        // Smoke runs ask for a shorter job cadence; only test mode gets it.
        kernel.scheduler.set_test_cadence(test_cadence(std::env::var("KEY_KERNEL_OS").ok().as_deref(), std::env::var("KEY_SCHEDULER_TEST_CADENCE_MS").ok().as_deref()));
        Host { kernel, secrets, native, services: Default::default() }
    }

    fn secrets(&mut self) -> Result<&mut SecretStore, String> {
        self.secrets.as_mut().ok_or_else(|| "Secrets are not configured for this kernel".to_string())
    }

    /// One command. Errors are messages for main, never values.
    pub fn dispatch(&mut self, command: &str, a: Value) -> Result<Value, String> {
        let k = &mut self.kernel;
        Ok(match command {
            "kernel.status" => k.status(),
            "host_priority_table" => json!({"default": "interactive", "classes": {}, "slowPrefixes": [], "quick": []}),
            "plugins.list" => json!({"plugins": k.registry.list(), "issues": k.registry.issues}),
            // K2: what main declares in each workspace, and the ledger's due jobs for main to run.
            "plugins.data" => json!({"declarations": k.data_declarations()}),
            "scheduler.jobs.due" => {
                let tick = k.tick();
                // When to ask again, as a wait from now: the next job's run, so sub-minute
                // cadences and a job's own pace are kept without polling every second.
                let now = crate::now_ms();
                json!({"jobs": tick.jobs, "nextInMs": k.next_job_at().map(|at| at.saturating_sub(now))})
            }
            "scheduler.jobs.done" => {
                let d: JobDone = args(a)?;
                k.job_done(&d.plugin, &d.job, d.ok, d.next_in_ms)?;
                json!({})
            }
            "plugins.enable" => json!({"enabled": k.enable(&args::<Id>(a)?.id)?}),
            "plugins.disable" => json!({"disabled": k.disable(&args::<Id>(a)?.id)?}),
            // M2: main asks before it loads an installed package's code; a changed package is
            // turned off and kept listed with the reason.
            "plugins.verifyInstalled" => match k.verify_installed(&args::<Id>(a)?.id) {
                Ok(()) => json!({"ok": true}),
                Err(reason) => json!({"ok": false, "reason": reason}),
            },
            "plugins.activate" => {
                k.activate(&args::<Id>(a)?.id)?;
                json!({})
            }
            "plugins.idle" => {
                k.idle(&args::<Id>(a)?.id)?;
                json!({})
            }
            "plugins.register" => {
                let r: RegisterEffect = args(a)?;
                k.register_effect(&r.plugin, r.effect)?;
                json!({"effects": k.registry.effects(&r.plugin)})
            }
            "plugins.effects" => json!({"effects": k.registry.effects(&args::<Id>(a)?.id)}),
            // K2: each plugin's settings values, kept by the kernel (plugin_settings.rs). Main
            // stamps the plugin (its port) or acts for the person (Settings).
            "plugins.settings.get" => {
                let id = args::<Id>(a)?.id;
                let m = k.registry.manifest(&id).ok_or_else(|| format!("unknown_action: No plugin {id}"))?;
                json!({"values": k.settings.get(m)})
            }
            "plugins.settings.set" => {
                let s: SettingsSet = args(a)?;
                let m = k.registry.manifest(&s.id).cloned().ok_or_else(|| format!("unknown_action: No plugin {}", s.id))?;
                let values = k.settings.set(&m, &s.values)?;
                k.audit.append("settings", &format!("plugin:{}", s.id), &s.id, None, "set", None);
                json!({"values": values})
            }
            "plugins.settings.import" => {
                let i: SettingsImport = args(a)?;
                let registry = &k.registry;
                let result = k.settings.import(&i.settings, &|id| registry.manifest(id).cloned())?;
                serde_json::to_value(result).map_err(|e| e.to_string())?
            }
            // Sandboxed runtimes (K8): the `net` service, page capabilities, limits and usage.
            "net.decide" => {
                let c: NetCall = args(a)?;
                serde_json::to_value(k.decide_net(&c.plugin_id, &c.url)).map_err(|e| e.to_string())?
            }
            "browser.decide" => {
                let c: PageCall = args(a)?;
                serde_json::to_value(k.decide_page(&c.plugin_id, c.capability, &c.url, c.confirmed)).map_err(|e| e.to_string())?
            }
            "browser.sites" => json!({"sites": k.site_grant_list()}),
            "browser.revoke" => {
                let r: SiteRevoke = args(a)?;
                k.revoke_site(&r.plugin_id, r.site.as_deref());
                json!({"sites": k.site_grant_list()})
            }
            "plugins.usage" => {
                let u: UsageReport = args(a)?;
                k.plugin_usage(&u.id, u.wall_ms, u.memory_bytes, u.ok)
            }
            "plugins.limits" => json!({"limits": k.plugin_limits(&args::<Id>(a)?.id).unwrap_or_default()}),
            "plugins.limits.set" => {
                let l: LimitsSet = args(a)?;
                k.set_plugin_limits(&l.id, l.limits)?;
                json!({"limits": l.limits})
            }
            "actions.decide" => serde_json::to_value(k.decide(args::<Call>(a)?)).map_err(|e| e.to_string())?,
            "actions.complete" => {
                let c: Complete = args(a)?;
                k.complete(c.decision, &c.outcome, c.code.as_deref())?;
                json!({})
            }
            "actions.visible" => {
                let v: Visible = args(a)?;
                let list = k.visible(&v.caller, v.grant, &v.actions).map_err(|e| serde_json::to_string(&e).unwrap_or_default())?;
                json!({"actions": list.into_iter().map(|(name, mutates)| json!({"name": name, "mutates": mutates})).collect::<Vec<_>>()})
            }
            "actions.sync" => {
                let specs: Vec<SpecFacts> = args::<BTreeMap<String, Vec<SpecFacts>>>(a)?.remove("actions").unwrap_or_default();
                k.register.sync(&specs);
                json!({"actions": specs.len()})
            }
            "actions.owner" => {
                let n: Name = args(a)?;
                let (name, _) = crate::register::resolve_call(&n.name, Value::Null);
                json!({"action": name, "owner": k.register.owner(&name), "route": k.register.route(&name), "interceptors": k.interceptors(&name)})
            }
            "scope.windows" => {
                let s: ScopeWindows = args(a)?;
                match k.scope_windows(&s.caller, s.grant, &s.windows) {
                    Ok(ids) => json!({"windowIds": ids}),
                    Err(v) => serde_json::to_value(v).map_err(|e| e.to_string())?,
                }
            }
            "scope.workspace" => {
                let s: ScopeWorkspace = args(a)?;
                serde_json::to_value(k.scope_workspace_for(&s.caller, s.grant, &s.workspace_id, s.action.as_deref(), s.via.as_deref())).map_err(|e| e.to_string())?
            }
            "callers.openAgent" => {
                let o: OpenAgent = args(a)?;
                json!({"grant": k.open_agent_session(&o.session_id, &o.workspace_id, o.folder.as_deref(), o.name.as_deref(), o.opened_at.as_deref())?})
            }
            "callers.list" => json!({"agents": k.agent_sessions()}),
            "clients.list" => json!({"clients": k.permissions.list()}),
            "clients.issue" => {
                let i: Issue = args(a)?;
                let (client, token) = k.issue_client(&i.name, i.grant, i.kind)?;
                json!({"client": client, "token": token})
            }
            "clients.authenticate" => {
                // Main asks with every bearer it receives; the answer names the caller to stamp.
                let client = k.permissions.authenticate(&args::<Token>(a)?.token);
                json!({"caller": client.as_ref().map(|c| c.caller()), "client": client})
            }
            "clients.get" => json!({"client": k.permissions.client(&args::<Id>(a)?.id)}),
            "clients.update" => {
                let u: UpdateClient = args(a)?;
                json!({"client": k.update_client(&u.id, u.grant)?})
            }
            "clients.revoke" => json!({"revoked": k.revoke_client(&args::<Id>(a)?.id)?}),
            "clients.import" => {
                let count = k.permissions.import(args::<ImportClients>(a)?.clients)?;
                if count > 0 {
                    k.audit.append("caller", "main", "kernel.permissions", None, "imported", Some(format!("{count} clients")));
                }
                json!({"imported": count})
            }
            "clients.activity" | "callers.activity" => {
                let r: ActivityOf = args(a)?;
                let callers = match (r.id, r.caller) {
                    (Some(id), _) => vec![Caller::Api { client_id: id.clone() }.to_string(), Caller::Cli { client_id: id }.to_string()],
                    (None, Some(c)) => vec![c.to_string()],
                    _ => return Err("Name a client id or a caller".into()),
                };
                json!({"activity": k.audit.activity(&callers, r.limit.min(500))})
            }
            "grants.plugins" => json!({"plugins": k.permissions.plugin_grants()}),
            "grants.plugin.get" => json!({"grant": k.permissions.plugin_grant(&args::<Plugin>(a)?.plugin)}),
            "grants.plugin.set" => {
                let g: PluginGrantArgs = args(a)?;
                k.set_plugin_grant(&g.plugin, g.grant)?;
                json!({})
            }
            "callers.close" => {
                k.close_caller(&args::<Scoped>(a)?.caller);
                json!({})
            }
            "scheduler.activity.list" | "kernel.activity.list" => {
                // Looking takes no job: due ones stay due for main to run.
                k.housekeep();
                let now = crate::now_ms();
                let due = k.scheduler.due_jobs(now);
                let mut activity = serde_json::to_value(k.scheduler.activity(now)).map_err(|e| e.to_string())?;
                if let Value::Object(map) = &mut activity {
                    map.insert("jobsDue".into(), json!(due.iter().map(|j| json!({"plugin": j.plugin, "job": j.job})).collect::<Vec<_>>()));
                }
                activity
            }
            // The one ledger across processes (crate::ledger): hosts' permits and reports, the
            // monitor's controls, and the `scheduler.*` actions main routes here.
            "scheduler.permit.request" => {
                let r: PermitRequest = args(a)?;
                k.permit_request(&r.host, r.ticket, &r.plugin, r.class.as_deref(), r.kind.as_deref())
            }
            "scheduler.permit.finish" => {
                let f: PermitFinish = args(a)?;
                k.permit_finish(f.task, f.usage, f.ok)?;
                json!({})
            }
            "scheduler.permits.release" => {
                k.permits_release_host(&args::<HostName>(a)?.host);
                json!({})
            }
            "scheduler.report" => json!({"booked": k.report(args::<Reports>(a)?.reports)}),
            "scheduler.control" => {
                k.control(args(a)?)?;
                serde_json::to_value(k.scheduler.activity(crate::now_ms())).map_err(|e| e.to_string())?
            }
            "scheduler.held" => k.held_state(),
            "scheduler.tick" => {
                // The permit clock: due jobs are main's to take (`scheduler.jobs.due`).
                let tick = k.housekeep();
                json!({"unload": tick.unload, "waiting": k.waiting_permits()})
            }
            "scheduler.action" => {
                let mut r: SchedulerAction = args(a)?;
                // The action's closed input, checked as its host would (the ledger needs no workspace).
                if let Value::Object(m) = &mut r.params
                    && !m.contains_key("workspaceId")
                {
                    m.insert("workspaceId".into(), json!("kernel"));
                }
                let prepared = key_actions::prepare(&r.name, r.params.clone()).map_err(|e| format!("{}: {}", serde_json::to_value(e.code).ok().and_then(|c| c.as_str().map(String::from)).unwrap_or_default(), e.message))?;
                r.params = prepared.args;
                let plugin = r.params.get("plugin").and_then(Value::as_str).unwrap_or_default().to_string();
                let control = |c: &str| -> Result<crate::ledger::Control, String> {
                    let mut p = r.params.clone();
                    if let Value::Object(m) = &mut p {
                        m.insert("control".into(), json!(c));
                        m.remove("workspaceId");
                    }
                    serde_json::from_value(p).map_err(|e| format!("Invalid arguments: {e}"))
                };
                match r.name.as_str() {
                    "scheduler.activity.list" | "kernel.activity.list" => {}
                    "scheduler.plugin.pause" => k.control(control("pause")?)?,
                    "scheduler.plugin.resume" => k.control(control("resume")?)?,
                    "scheduler.plugin.unload" => k.control(control("unload")?)?,
                    "scheduler.limits.set" => k.control(control("limits")?)?,
                    "scheduler.resident.set" => k.control(control("resident")?)?,
                    "scheduler.job.run" => {
                        let Some(Caller::Plugin { plugin_id }) = &r.caller else {
                            return Err("invalid_params: Only a plugin runs its own jobs".into());
                        };
                        let job = r.params.get("job").and_then(Value::as_str).unwrap_or_default().to_string();
                        return Ok(json!({"queued": k.run_job_now(plugin_id, &job)?}));
                    }
                    // The lifecycle's last step (K4's uninstall sheet): main runs the answer's
                    // data step in every workspace.
                    "plugin.uninstall" => {
                        let data: crate::DataChoice = serde_json::from_value(r.params.get("data").cloned().unwrap_or_default()).map_err(|e| format!("invalid_params: {e}"))?;
                        let done = k.uninstall(&plugin, data)?;
                        if let Some(store) = self.secrets.as_mut() {
                            self.kernel.plugin_secret_delete(store, &plugin, None)?;
                        }
                        return serde_json::to_value(done).map_err(|e| e.to_string());
                    }
                    // M2's sideloading: the install sheet's list (`dryRun`), then the copy,
                    // declared off until the person turns it on.
                    "plugin.install" => {
                        let path = r.params.get("path").and_then(Value::as_str).unwrap_or_default().to_string();
                        let dry_run = r.params.get("dryRun").and_then(Value::as_bool).unwrap_or(false);
                        return serde_json::to_value(k.install_package(std::path::Path::new(&path), dry_run)?).map_err(|e| e.to_string());
                    }
                    "scheduler.residency.set" => {
                        let target = r.params.get("databaseId").or_else(|| r.params.get("target")).and_then(Value::as_str).unwrap_or_default().to_string();
                        let state = r.params.get("state").and_then(Value::as_str).unwrap_or("putAway").to_string();
                        let owner = if plugin.is_empty() { "org.key.databases".to_string() } else { plugin };
                        k.report(vec![crate::ledger::Report::Residency { plugin: owner, target, state }]);
                    }
                    other => return Err(format!("{other} is not a scheduler action")),
                }
                serde_json::to_value(k.scheduler.activity(crate::now_ms())).map_err(|e| e.to_string())?
            }
            "themes.list" => k.themes_list(),
            "themes.active" => k.themes_active(),
            "themes.choose" => k.themes_choose(args::<crate::themes::Choose>(a)?)?,
            "events.publish" => {
                let p: Publish = args(a)?;
                let source = p.source.unwrap_or(Caller::Main);
                for d in &p.events {
                    k.check_fact(&d.name, &source)?;
                }
                let label = if matches!(source, Caller::Main) { "main".to_string() } else { source.to_string() };
                json!({"events": p.events.into_iter().map(|d| k.publish(d, &label)).collect::<Vec<_>>()})
            }
            "events.command" => {
                let c: CommandDone = args(a)?;
                let (list, follow) = k.command_facts(&c.command, &c.args, &c.result, &c.workspace_id);
                json!({"notices": notices(list), "followSharedFiles": follow})
            }
            "events.host" => {
                let h: HostEvent = args(a)?;
                json!({"notices": notices(k.host_facts(&h.workspace_id, &h.name, &h.result))})
            }
            "events.live" => {
                let l: Live = args(a)?;
                crate::bus::check_live(&l.name, k.is_fact(&l.name))?;
                json!({})
            }
            "events.subscribe" => {
                let s: Subscribe = args(a)?;
                k.bus.subscribe(reader(&s.consumer)?, s.filters, false, s.from);
                json!({"cursor": k.bus.cursor(&s.consumer), "last": k.bus.last_seq()})
            }
            "events.read" => {
                let r: ReadEvents = args(a)?;
                match k.read_events(&r.consumer, r.limit, r.redeliver) {
                    Ok(batch) => serde_json::to_value(batch).map_err(|e| e.to_string())?,
                    Err(expired) => return Err(format!("replay_unavailable: events before {} have expired", expired.oldest + 1)),
                }
            }
            "events.replay" => {
                let r: Replay = args(a)?;
                match k.bus.replay(r.after, &r.filters, r.limit) {
                    Ok(batch) => serde_json::to_value(batch).map_err(|e| e.to_string())?,
                    Err(expired) => return Err(format!("replay_unavailable: events before {} have expired", expired.oldest + 1)),
                }
            }
            "events.ack" => {
                let r: Ack = args(a)?;
                json!({"cursor": k.bus.ack(&r.consumer, r.cursor)?})
            }
            "events.subscriptions" => json!({
                "subscriptions": k.bus.subscriptions().into_iter().map(|(consumer, filters, cursor)| json!({"consumer": consumer, "filters": filters, "cursor": cursor})).collect::<Vec<_>>(),
                "last": k.bus.last_seq(),
            }),
            "hooks.list" => json!({"listeners": k.hooks.list()}),
            "hooks.begin" => {
                let b: HookBegin = args(a)?;
                serde_json::to_value(k.hook_begin(&b.hook, &b.subject, &b.caller, b.workspace_id.as_deref(), b.context, b.value, b.decision)?).map_err(|e| e.to_string())?
            }
            "hooks.step" => {
                let s: HookStep = args(a)?;
                serde_json::to_value(k.hook_step(s.run, &s.plugin, s.result, s.elapsed_ms)?).map_err(|e| e.to_string())?
            }
            "seams.list" => json!({"seams": k.seams.list()}),
            "seams.choose" => {
                let c: Choose = args(a)?;
                k.choose_provider(&c.seam, &c.plugin)?;
                json!({})
            }
            "audit.read" => {
                let r: AuditRead = args(a)?;
                json!({"entries": k.audit.recent(r.after, r.limit.min(2048)), "last": k.audit.last_seq()})
            }
            // kernel.sync.conflicts: main reports and takes for the syncing plugins; the
            // person lists and settles through main's UI.
            "sync.conflicts.report" => {
                let r: ReportConflicts = args(a)?;
                json!({"open": k.conflicts.report(&r.owner, &r.workspace_id, r.conflicts, r.replace)?})
            }
            "sync.conflicts.list" => {
                let r: ListConflicts = args(a)?;
                json!({"conflicts": k.conflicts.list(r.workspace_id.as_deref())})
            }
            "sync.conflicts.resolve" => {
                let r: ResolveConflict = args(a)?;
                let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
                k.conflicts.resolve(&r.owner, &r.workspace_id, &r.id, &r.choice, now)?;
                k.audit.append("syncConflict", "main", &r.owner, Some(&r.workspace_id), "resolved", Some(format!("{} → {}", r.id, r.choice)));
                json!({})
            }
            "sync.conflicts.take" => {
                let r: TakeConflicts = args(a)?;
                json!({"settled": k.conflicts.take(&r.owner, &r.workspace_id)?})
            }
            "secrets.status" => serde_json::to_value(self.secrets()?.status()).map_err(|e| e.to_string())?,
            // Plugins' namespaces are theirs (plugin_secrets.rs): never listed or read here.
            "secrets.list" => json!({"secrets": self.secrets()?.list().into_iter().filter(|s| !crate::plugin_secrets::is_plugin_name(&s.name)).collect::<Vec<_>>()}),
            "secrets.values" => {
                // Main only: it places keys in the hosts' requests (prelude), never in env.
                let store = self.secrets()?;
                let names: Vec<String> = store.list().into_iter().map(|s| s.name).filter(|n| !crate::plugin_secrets::is_plugin_name(n)).collect();
                let values: BTreeMap<String, String> = names.into_iter().filter_map(|n| store.get(&n).map(|v| (n.clone(), v.to_string()))).collect();
                self.kernel.audit.append("secret", "main", "*", None, "read", Some(format!("{} values", values.len())));
                json!({"values": values})
            }
            "secrets.set" => {
                let s: SetSecret = args(a)?;
                if crate::plugin_secrets::is_plugin_name(&s.name) {
                    return Err("A plugin's secrets are set with secrets.plugin.set".into());
                }
                self.secrets()?.set(&s.name, &s.value)?;
                self.kernel.audit.append("secret", "main", &s.name, None, "set", None);
                json!({})
            }
            "secrets.delete" => {
                let n: Name = args(a)?;
                let had = self.secrets()?.delete(&n.name)?;
                self.kernel.audit.append("secret", "main", &n.name, None, "deleted", None);
                json!({"deleted": had})
            }
            "secrets.clear" => {
                self.secrets()?.clear()?;
                self.kernel.audit.append("secret", "main", "*", None, "cleared", None);
                json!({})
            }
            "secrets.unlock" => serde_json::to_value(self.secrets()?.unlock()).map_err(|e| e.to_string())?,
            "secrets.import" => {
                let i: ImportSecrets = args(a)?;
                let count = self.secrets()?.import(i.secrets)?;
                self.kernel.audit.append("secret", "main", "*", None, "imported", Some(format!("{count} values")));
                json!({"imported": count})
            }
            "os.file.open" | "os.file.reveal" | "os.file.openWith" | "os.file.apps" => {
                let p: OsPath = args(a)?;
                let caller = p.caller.map_or("main".to_string(), |c| c.to_string());
                let platform = &mut self.native.platform;
                let result = match command {
                    "os.file.open" => platform.open(&p.path).map(|_| json!({})),
                    "os.file.reveal" => platform.reveal(&p.path).map(|_| json!({})),
                    "os.file.openWith" => platform.open_with(&p.path, p.app.as_deref().unwrap_or_default()).map(|_| json!({})),
                    _ => platform.apps(&p.path).map(|apps| json!({"apps": apps})),
                };
                let outcome = if result.is_ok() { "ok" } else { "error" };
                self.kernel.audit.append("os", &caller, command, None, outcome, None);
                result?
            }
            // Window-bound services: an approved decision becomes the presenter's instruction,
            // and the presenter's result comes back here (docs/architecture/kernel-api.md).
            "os.prepare" => {
                let c: OsCall = args(a)?;
                serde_json::to_value(self.native.prepare(&mut self.kernel, c.decision, c.request)?).map_err(|e| e.to_string())?
            }
            "os.finish" => {
                let f: OsFinish = args(a)?;
                self.native.finish(&mut self.kernel, f.ticket, f.result)?
            }
            "os.share.copyPath" => {
                let c: OsCopy = args(a)?;
                json!({"path": self.native.copy_path(&mut self.kernel, c.decision, &c.name, &c.extension)?})
            }
            // Services the kernel performs itself.
            "os.mail.compose" => {
                let c: OsCall = args(a)?;
                self.native.compose_mail(&mut self.kernel, c.decision, c.request)?
            }
            "os.services.invoke" => {
                let c: OsCall = args(a)?;
                self.native.invoke_service(&mut self.kernel, c.decision, c.request)?
            }
            // Main ran a plugin's Services menu entry (`os.services.requested`).
            "os.services.reply" => {
                let r: ServiceReply = args(a)?;
                self.services.reply(&mut self.kernel, r.request, r.text, r.error)?;
                json!({})
            }
            "os.services.provided" => json!({"services": crate::services::info_plist(self.kernel.registry.order().iter().filter(|id| self.kernel.registry.is_on(id)).filter_map(|id| self.kernel.registry.manifest(id))), "serving": self.services.connected()}),
            // Install-time digest pinning of third-party WASM packages (crates/key-kernel/src/pins.rs).
            "packages.pin" => {
                let p: PinPackage = args(a)?;
                if p.id.starts_with("org.key.") {
                    return Err("Key's own packages are pinned in the repository".into());
                }
                if k.registry.manifest(&p.id).is_none() {
                    return Err(format!("No plugin {} is declared", p.id));
                }
                let outcome = k.package_pins.check(&p.id, &p.sha256, p.repin, crate::now_ms())?;
                let (label, detail) = match &outcome {
                    crate::pins::PinOutcome::Pinned { sha256 } => ("pinned", sha256.clone()),
                    crate::pins::PinOutcome::Verified { sha256 } => ("verified", sha256.clone()),
                    crate::pins::PinOutcome::Repinned { sha256, previous } => ("repinned", format!("{previous} -> {sha256}")),
                    crate::pins::PinOutcome::Changed { pinned, found } => ("changed", format!("pinned {pinned}, found {found}")),
                };
                k.audit.append("package", "main", &p.id, None, label, Some(detail));
                serde_json::to_value(outcome).map_err(|e| e.to_string())?
            }
            "packages.pins" => json!({"pins": k.package_pins.list()}),
            "packages.unpin" => {
                let id = args::<Id>(a)?.id;
                let removed = k.package_pins.forget(&id)?;
                if removed {
                    k.audit.append("package", "main", &id, None, "unpinned", None);
                }
                json!({"unpinned": removed})
            }
            "grants.workspaces.get" => serde_json::to_value(k.workspace_grants.get(&args::<Id>(a)?.id)).map_err(|e| e.to_string())?,
            "grants.workspaces.set" => {
                let g: GrantWorkspace = args(a)?;
                k.grant_workspace(&g.plugin, g.workspace_id.as_deref(), g.granted)?;
                serde_json::to_value(k.workspace_grants.get(&g.plugin)).map_err(|e| e.to_string())?
            }
            // kernel.secrets per plugin (plugin_secrets.rs): `has` and `place` for the plugin's
            // runtime (main stamps the plugin), `list`, `set`, `delete` for the person in Settings.
            "secrets.plugin.has" => {
                let c: PluginSecret = args(a)?;
                let has = match self.secrets.as_ref() {
                    Some(store) => self.kernel.plugin_secret_has(store, &c.plugin_id, c.name.as_deref().unwrap_or_default()),
                    None => false,
                };
                json!({"has": has})
            }
            "secrets.plugin.list" => {
                let c: PluginSecret = args(a)?;
                let store = self.secrets.as_ref().ok_or("Secrets are not configured for this kernel")?;
                json!({"secrets": self.kernel.plugin_secret_list(store, &c.plugin_id)})
            }
            "secrets.plugin.set" => {
                let c: PluginSecret = args(a)?;
                let store = self.secrets.as_mut().ok_or("Secrets are not configured for this kernel")?;
                self.kernel.plugin_secret_set(store, &c.plugin_id, c.name.as_deref().unwrap_or_default(), c.value.as_deref().unwrap_or_default())?;
                json!({"secrets": self.kernel.plugin_secret_list(store, &c.plugin_id)})
            }
            "secrets.plugin.delete" => {
                let c: PluginSecret = args(a)?;
                let store = self.secrets.as_mut().ok_or("Secrets are not configured for this kernel")?;
                json!({"deleted": self.kernel.plugin_secret_delete(store, &c.plugin_id, c.name.as_deref())?})
            }
            "secrets.plugin.place" => {
                let c: PlaceSecret = args(a)?;
                let store = self.secrets.as_ref().ok_or("Secrets are not configured for this kernel")?;
                match self.kernel.plugin_secret_place(store, &c.plugin_id, &c.url, &c.secret) {
                    Ok(insert) => json!({"verdict": "allow", "insert": insert}),
                    Err(verdict) => serde_json::to_value(verdict).map_err(|e| e.to_string())?,
                }
            }
            "os.fake.calls" => json!({"calls": self.native.platform.recorded()}),
            other => return Err(format!("Unknown kernel command: {other}")),
        })
    }

    /// Answers main's requests in order, on this thread. Frames are read on a thread of their
    /// own, so work that waits on the person runs off this one: `secrets.unlock` (a Keychain
    /// prompt that can stay open for minutes) is answered when it ends, and every other
    /// request, action decisions included, goes on meanwhile.
    pub fn serve(&mut self, reader: &mut (impl Read + Send), writer: &mut impl Write) -> io::Result<()> {
        enum In {
            Frame(u64, String, Value),
            End(io::Result<()>),
            Unlocked(Box<dyn crate::secrets::KeyStore + Send>, Result<Option<[u8; 32]>, String>),
            /// A Services menu request from the helper: (its id, NSUserData, text).
            Service(u64, String, String),
        }
        let (send, receive) = std::sync::mpsc::channel::<In>();
        let result = std::thread::scope(|scope| -> io::Result<()> {
            let frames = send.clone();
            scope.spawn(move || {
                let end = loop {
                    let frame = match read_frame(reader) {
                        Ok(Some(frame)) => frame,
                        Ok(None) => break Ok(()),
                        Err(e) => break Err(e),
                    };
                    let Some(id) = frame.get("id").and_then(Value::as_u64).filter(|id| *id > 0) else {
                        break Err(io::Error::new(io::ErrorKind::InvalidData, "Invalid request identifier"));
                    };
                    if frame.get("binaryLength").and_then(Value::as_u64).is_some_and(|n| n != 0) {
                        break Err(io::Error::new(io::ErrorKind::InvalidData, "The kernel does not accept binary payloads"));
                    }
                    let command = frame.get("command").and_then(Value::as_str).unwrap_or_default().to_string();
                    if frames.send(In::Frame(id, command, frame.get("args").cloned().unwrap_or(json!({})))).is_err() {
                        return;
                    }
                };
                let _ = frames.send(In::End(end));
            });
            // The Services menu helper, when a plugin offers an entry (macOS, not test mode).
            #[cfg(target_os = "macos")]
            if !self.services.connected() && crate::services::any_declared(&self.kernel) && std::env::var("KEY_KERNEL_OS").map_or(true, |v| v != "fake") {
                let requests = send.clone();
                if let Ok(exe) = std::env::current_exe()
                    && let Ok(mut child) = std::process::Command::new(exe).args(["--os-helper", "services"]).stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::inherit()).spawn()
                    && let (Some(stdin), Some(stdout)) = (child.stdin.take(), child.stdout.take())
                {
                    self.services.connect(Box::new(stdin));
                    std::thread::spawn(move || {
                        use std::io::BufRead;
                        for line in std::io::BufReader::new(stdout).lines().map_while(Result::ok) {
                            let Ok(v) = serde_json::from_str::<Value>(&line) else { continue };
                            let (Some(id), Some(user)) = (v.get("id").and_then(Value::as_u64), v.get("userData").and_then(Value::as_str)) else { continue };
                            let text = v.get("text").and_then(Value::as_str).unwrap_or_default().to_string();
                            if requests.send(In::Service(id, user.to_string(), text)).is_err() {
                                break;
                            }
                        }
                        let _ = child.wait();
                    });
                }
            }
            // Requests waiting for the unlock under way.
            let mut unlocking: Vec<u64> = Vec::new();
            let mut ended: Option<io::Result<()>> = None;
            while ended.is_none() || !unlocking.is_empty() {
                let Ok(incoming) = receive.recv() else { break };
                let replies: Vec<Value> = match incoming {
                    In::End(end) => {
                        ended = Some(end);
                        continue;
                    }
                    In::Frame(id, command, _) if command == "secrets.unlock" && !unlocking.is_empty() => {
                        unlocking.push(id);
                        continue;
                    }
                    In::Frame(id, command, a) => {
                        if command == "secrets.unlock" {
                            if let Some(keys) = self.secrets.as_mut().and_then(|s| s.begin_unlock()) {
                                unlocking.push(id);
                                let done = send.clone();
                                scope.spawn(move || {
                                    let loaded = keys.load();
                                    let _ = done.send(In::Unlocked(keys, loaded));
                                });
                                continue;
                            }
                        }
                        let reply = match self.dispatch(&command, a) {
                            Ok(result) => json!({"id": id, "ok": true, "result": result, "binaryLength": 0}),
                            Err(error) => json!({"id": id, "ok": false, "error": error, "binaryLength": 0}),
                        };
                        vec![reply]
                    }
                    In::Service(id, user, text) => {
                        self.services.requested(&mut self.kernel, id, &user, text);
                        Vec::new()
                    }
                    In::Unlocked(keys, loaded) => {
                        let status = self.secrets.as_mut().map(|s| s.finish_unlock(keys, loaded));
                        let result = serde_json::to_value(status).unwrap_or(Value::Null);
                        unlocking.drain(..).map(|id| json!({"id": id, "ok": true, "result": result, "binaryLength": 0})).collect()
                    }
                };
                self.native.expire(crate::now_ms());
                self.kernel.pump();
                self.kernel.audit.flush();
                self.kernel.bus.flush();
                for reply in &replies {
                    write_frame(writer, reply)?;
                }
                for event in self.kernel.take_events() {
                    write_frame(writer, &json!({"id": 0, "event": event.name, "result": event.payload, "binaryLength": 0}))?;
                }
            }
            ended.unwrap_or(Ok(()))
        });
        // Main closed the pipe (Key quits): copies made only to be shared go now.
        self.native.clear();
        result
    }
}
