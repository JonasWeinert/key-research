//! `key-kernel-host`: the kernel served to main over the hosts' framed stdio protocol
//! (`main/rust-bridge.ts`): a little-endian u32 length, then a JSON frame. Requests are
//! `{id, command, args}`; replies `{id, ok, result | error, binaryLength: 0}`; events
//! `{id: 0, event, result, binaryLength: 0}`. Only main writes to stdin, so every caller in a
//! request was stamped by main. See docs/architecture/kernel-api.md for the commands.
use crate::caller::{Caller, Grant};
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
}
fn yes() -> bool {
    true
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Id {
    id: String,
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
        Host { kernel, secrets, native }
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
                json!({"jobs": tick.jobs})
            }
            "scheduler.jobs.done" => {
                let d: JobDone = args(a)?;
                k.job_done(&d.plugin, &d.job, d.ok)?;
                json!({})
            }
            "plugins.enable" => json!({"enabled": k.enable(&args::<Id>(a)?.id)?}),
            "plugins.disable" => json!({"disabled": k.disable(&args::<Id>(a)?.id)?}),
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
                serde_json::to_value(k.scope_workspace(&s.caller, s.grant, &s.workspace_id)).map_err(|e| e.to_string())?
            }
            "callers.openAgent" => {
                let o: OpenAgent = args(a)?;
                json!({"grant": k.open_agent(&o.session_id, &o.workspace_id, o.folder.as_deref())})
            }
            "callers.close" => {
                k.close_caller(&args::<Scoped>(a)?.caller);
                json!({})
            }
            "scheduler.activity.list" | "kernel.activity.list" => {
                let tick = k.tick();
                let mut activity = serde_json::to_value(k.scheduler.activity(crate::now_ms())).map_err(|e| e.to_string())?;
                if let Value::Object(map) = &mut activity {
                    map.insert("jobsDue".into(), json!(tick.jobs.iter().map(|j| json!({"plugin": j.plugin, "job": j.job})).collect::<Vec<_>>()));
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
                let tick = k.tick();
                json!({"unload": tick.unload, "waiting": k.waiting_permits()})
            }
            "scheduler.action" => {
                let r: SchedulerAction = args(a)?;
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
            "seams.list" => json!({"seams": k.seams.list()}),
            "seams.choose" => {
                let c: Choose = args(a)?;
                k.seams.choose(&c.seam, &c.plugin)?;
                json!({})
            }
            "audit.read" => {
                let r: AuditRead = args(a)?;
                json!({"entries": k.audit.recent(r.after, r.limit.min(2048)), "last": k.audit.last_seq()})
            }
            "secrets.status" => serde_json::to_value(self.secrets()?.status()).map_err(|e| e.to_string())?,
            "secrets.list" => json!({"secrets": self.secrets()?.list()}),
            "secrets.values" => {
                // Main only: it places keys in the hosts' requests (prelude), never in env.
                let store = self.secrets()?;
                let names: Vec<String> = store.list().into_iter().map(|s| s.name).collect();
                let values: BTreeMap<String, String> = names.into_iter().filter_map(|n| store.get(&n).map(|v| (n.clone(), v.to_string()))).collect();
                self.kernel.audit.append("secret", "main", "*", None, "read", Some(format!("{} values", values.len())));
                json!({"values": values})
            }
            "secrets.set" => {
                let s: SetSecret = args(a)?;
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
            "grants.workspaces.get" => serde_json::to_value(k.workspace_grants.get(&args::<Id>(a)?.id)).map_err(|e| e.to_string())?,
            "grants.workspaces.set" => {
                let g: GrantWorkspace = args(a)?;
                k.grant_workspace(&g.plugin, g.workspace_id.as_deref(), g.granted)?;
                serde_json::to_value(k.workspace_grants.get(&g.plugin)).map_err(|e| e.to_string())?
            }
            "os.fake.calls" => json!({"calls": self.native.platform.recorded()}),
            other => return Err(format!("Unknown kernel command: {other}")),
        })
    }

    pub fn serve(&mut self, reader: &mut impl Read, writer: &mut impl Write) -> io::Result<()> {
        while let Some(frame) = read_frame(reader)? {
            let id = frame.get("id").and_then(Value::as_u64).filter(|id| *id > 0).ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "Invalid request identifier"))?;
            if frame.get("binaryLength").and_then(Value::as_u64).is_some_and(|n| n != 0) {
                return Err(io::Error::new(io::ErrorKind::InvalidData, "The kernel does not accept binary payloads"));
            }
            let command = frame.get("command").and_then(Value::as_str).unwrap_or_default().to_string();
            let a = frame.get("args").cloned().unwrap_or(json!({}));
            let reply = match self.dispatch(&command, a) {
                Ok(result) => json!({"id": id, "ok": true, "result": result, "binaryLength": 0}),
                Err(error) => json!({"id": id, "ok": false, "error": error, "binaryLength": 0}),
            };
            self.native.expire(crate::now_ms());
            self.kernel.pump();
            self.kernel.audit.flush();
            write_frame(writer, &reply)?;
            for event in self.kernel.take_events() {
                write_frame(writer, &json!({"id": 0, "event": event.name, "result": event.payload, "binaryLength": 0}))?;
            }
        }
        // Main closed the pipe (Key quits): copies made only to be shared go now.
        self.native.clear();
        Ok(())
    }
}
