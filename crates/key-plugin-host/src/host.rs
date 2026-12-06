//! The plugin host: verified packages, on-demand instances, grant-scoped linking, safety
//! limits, crash isolation and idle unload (plugins.md §3.2).
use crate::bindings::{extractor, listener, plugin, ui_plugin, upgrading};
use crate::bridge::{Bridge, CallError};
use crate::catalogue::{self, ApiTable};
use key_extension_package::{DenyAllSignatureVerifier, PackageLimits, PackageLoader, SignaturePolicy};
use key_extension_wasm::{Sandboxed, WasmDiagnosticCode, WasmRuntime, WasmRuntimeLimits, WasmStage, map_wasmtime_error};
use key_plugin_api::{Manifest, Permission, Runtime};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use wasmtime::component::{Component, HasSelf, Linker, Val};
use wasmtime::{Store, UpdateDeadline};

/// K3's safety limits for one plugin (`key_scheduler::Limits`): wall time per call and memory
/// per instance. The person can raise them; never below the defaults.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Limits {
    pub call_ms: u32,
    pub memory_mb: u32,
}

impl Default for Limits {
    fn default() -> Self {
        Self { call_ms: 5_000, memory_mb: 32 }
    }
}

/// The file in a packages folder that pins each package's content digest.
pub const DIGESTS: &str = "digests.json";
/// Crashes within this window that put a plugin in quarantine.
const CRASH_WINDOW: Duration = Duration::from_secs(600);
const CRASHES_TO_QUARANTINE: usize = 3;

/// A package that passed `key-extension-package`'s checks and whose content digest matches
/// the pinned one.
#[derive(Clone, Debug)]
pub struct Package {
    pub manifest: Manifest,
    pub component: Arc<[u8]>,
    pub sha256: String,
    pub dir: PathBuf,
}

/// Loads one package folder and verifies its canonical content digest against `expected`.
pub fn load_package(dir: &Path, expected: Option<&str>) -> Result<Package, String> {
    let loader = PackageLoader::new(PackageLimits::default(), SignaturePolicy { require_signed_archives: true, allow_unsigned_development_directories: true });
    let loaded = loader.load_development_directory(dir, &DenyAllSignatureVerifier).map_err(|e| e.to_string())?;
    let sha256 = loaded.content_sha256().to_hex();
    match expected {
        None => return Err(format!("{} has no pinned digest", dir.display())),
        Some(pin) if !pin.eq_ignore_ascii_case(&sha256) => return Err(format!("{} does not match its pinned digest (found {sha256})", dir.display())),
        Some(_) => {}
    }
    let manifest = loaded.manifest().clone();
    if !matches!(manifest.runtime, Runtime::Wasm { .. }) {
        return Err(format!("{} is not a WASM plugin", manifest.id));
    }
    let component = loaded.component().ok_or_else(|| format!("{} has no component", manifest.id))?.bytes().into();
    Ok(Package { manifest, component, sha256, dir: dir.to_path_buf() })
}

/// Every package folder under `root` (one per plugin, named by its id), verified against
/// `root/digests.json`. Returns the packages and the problems.
pub fn discover(root: &Path) -> (Vec<Package>, Vec<String>) {
    let pins: BTreeMap<String, String> = std::fs::read_to_string(root.join(DIGESTS)).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
    let mut dirs: Vec<PathBuf> = std::fs::read_dir(root).map(|r| r.filter_map(|e| e.ok()).map(|e| e.path()).filter(|p| p.join("manifest.json").is_file()).collect()).unwrap_or_default();
    dirs.sort();
    let (mut packages, mut issues) = (Vec::new(), Vec::new());
    for dir in dirs {
        let name = dir.file_name().unwrap_or_default().to_string_lossy().into_owned();
        match load_package(&dir, pins.get(&name).map(String::as_str)) {
            Ok(p) if p.manifest.id == name => packages.push(p),
            Ok(p) => issues.push(format!("{name}: the folder must be named after the plugin id {}", p.manifest.id)),
            Err(e) => issues.push(e),
        }
    }
    (packages, issues)
}

#[derive(Clone, Debug, Default)]
struct Grants {
    actions: bool,
    secrets: bool,
    /// The manifest declares `data`: its own store (`plugin.data.*`) is linked.
    data: bool,
    hosts: Vec<String>,
    /// `localService`: loopback ports (M2).
    local_ports: Vec<u16>,
}

fn grants(m: &Manifest) -> Grants {
    let mut g = Grants { data: m.data.is_some(), ..Grants::default() };
    for request in &m.permissions {
        match &request.permission {
            Permission::Actions { .. } => g.actions = true,
            Permission::Secrets => g.secrets = true,
            Permission::Network { hosts } => g.hosts.extend(hosts.iter().cloned()),
            Permission::LocalService { ports } => g.local_ports.extend(ports.iter().copied()),
            _ => {}
        }
    }
    g
}

/// `*.crossref.org` matches subdomains; anything else matches exactly.
pub fn host_allowed(patterns: &[String], host: &str) -> bool {
    let host = host.to_ascii_lowercase();
    patterns.iter().any(|p| {
        let p = p.to_ascii_lowercase();
        match p.strip_prefix("*.") {
            Some(base) => host.ends_with(&format!(".{base}")),
            None => host == p,
        }
    })
}

/// A `*` glob over a whole URL (`https://link.springer.com/*`).
pub fn url_matches(pattern: &str, url: &str) -> bool {
    let parts: Vec<&str> = pattern.split('*').collect();
    if parts.len() == 1 {
        return pattern == url;
    }
    let (first, last) = (parts[0], parts[parts.len() - 1]);
    if !url.starts_with(first) || !url[first.len()..].ends_with(last) || url.len() < first.len() + last.len() {
        return false;
    }
    let mut rest = &url[first.len()..url.len() - last.len()];
    for part in &parts[1..parts.len() - 1] {
        match rest.find(part) {
            Some(i) => rest = &rest[i + part.len()..],
            None => return false,
        }
    }
    true
}

/// What one instance's host functions know: who it is, what it may reach, and the clock of
/// the call in progress (time spent in main does not count against the plugin).
pub struct State {
    pub plugin_id: String,
    grants: Grants,
    bridge: Arc<dyn Bridge>,
    started: Option<Instant>,
    host_time: Duration,
    limit: Duration,
}

impl State {
    fn remaining(&self) -> Duration {
        let used = self.started.map(|s| s.elapsed().saturating_sub(self.host_time)).unwrap_or_default();
        self.limit.saturating_sub(used).max(Duration::from_millis(250))
    }

    /// A request to main, as `plugin:<id>`; its time is the host's, not the plugin's.
    fn ask(&mut self, request: Value) -> Result<Value, CallError> {
        let t = Instant::now();
        let r = self.bridge.call(&self.plugin_id, request, self.remaining().max(Duration::from_secs(30)));
        self.host_time += t.elapsed();
        r
    }

    pub fn call_action(&mut self, action: &str, params: Value) -> Result<Value, CallError> {
        self.ask(json!({"kind": "action", "action": action, "params": params}))
    }
}

fn api_error(action: &str, e: CallError) -> plugin::key::api::types::ActionError {
    use plugin::key::api::types::{ActionError, ErrorCode};
    let code = match catalogue::error_code(&e.code) {
        "unknown-action" => ErrorCode::UnknownAction,
        "invalid-params" => ErrorCode::InvalidParams,
        "target-unavailable" => ErrorCode::TargetUnavailable,
        "permission-denied" => ErrorCode::PermissionDenied,
        "timed-out" => ErrorCode::TimedOut,
        _ => ErrorCode::ExecutionFailed,
    };
    ActionError { action: action.into(), code, message: e.message }
}

impl plugin::key::api::types::Host for Sandboxed<State> {}
impl extractor::key::plugin::types::Host for Sandboxed<State> {}

impl plugin::key::api::actions::Host for Sandboxed<State> {
    fn run(&mut self, name: String, params: String) -> Result<String, plugin::key::api::types::ActionError> {
        if self.budget.charge_host_call().is_err() {
            return Err(api_error(&name, CallError::new("execution_failed", "Too many host calls in one call")));
        }
        let params: Value = serde_json::from_str(&params).map_err(|e| api_error(&name, CallError::new("invalid_params", format!("params are not JSON: {e}"))))?;
        self.host.call_action(&name, params).map(|v| v.to_string()).map_err(|e| api_error(&name, e))
    }
}

impl plugin::key::plugin::secrets::Host for Sandboxed<State> {
    fn has(&mut self, name: String) -> bool {
        self.budget.charge_host_call().is_ok() && self.host.ask(json!({"kind": "secrets.has", "name": name})).ok().and_then(|v| v.as_bool()).unwrap_or(false)
    }
}

impl plugin::key::plugin::net::Host for Sandboxed<State> {
    fn fetch(&mut self, request: plugin::key::plugin::net::Request) -> Result<plugin::key::plugin::net::Response, plugin::key::api::types::ActionError> {
        use base64::Engine as _;
        use plugin::key::plugin::net::{Header, Method, Response};
        let fail = |code: &str, message: String| api_error("net.fetch", CallError::new(code, message));
        if self.budget.charge_host_call().is_err() {
            return Err(fail("execution_failed", "Too many host calls in one call".into()));
        }
        let url = url::Url::parse(&request.url).map_err(|e| fail("invalid_params", format!("Invalid URL: {e}")))?;
        let host = url.host_str().unwrap_or_default();
        // A local service the manifest's `localService` lists (the kernel decides it again).
        let local = matches!(host, "127.0.0.1" | "localhost" | "[::1]") && url.port().is_some_and(|p| self.host.grants.local_ports.contains(&p)) && matches!(url.scheme(), "http" | "https");
        if !local && url.scheme() != "https" {
            return Err(fail("permission_denied", "Plugins fetch over HTTPS only".into()));
        }
        if !local && !host_allowed(&self.host.grants.hosts, host) {
            return Err(fail("permission_denied", format!("{host} is not among the hosts this plugin's network grant lists")));
        }
        let method = match request.method {
            Method::Get => "GET",
            Method::Post => "POST",
            Method::Put => "PUT",
            Method::Patch => "PATCH",
            Method::Delete => "DELETE",
        };
        let body = request.body.as_ref().map(|b| base64::engine::general_purpose::STANDARD.encode(b));
        let secret = request.secret.as_ref().map(|s| json!({"name": s.name, "query": s.query, "header": s.header}));
        let reply = self
            .host
            .ask(json!({"kind": "net", "request": {"method": method, "url": request.url, "headers": request.headers.iter().map(|h| json!({"name": h.name, "value": h.value})).collect::<Vec<_>>(), "body": body, "secret": secret, "hosts": self.host.grants.hosts}}))
            .map_err(|e| api_error("net.fetch", e))?;
        let body = reply["body"].as_str().and_then(|b| base64::engine::general_purpose::STANDARD.decode(b).ok()).unwrap_or_default();
        let headers = reply["headers"].as_array().map(|h| h.iter().map(|h| Header { name: h["name"].as_str().unwrap_or_default().into(), value: h["value"].as_str().unwrap_or_default().into() }).collect()).unwrap_or_default();
        Ok(Response { status: reply["status"].as_u64().unwrap_or(0) as u16, headers, body })
    }
}

impl plugin::key::plugin::log::Host for Sandboxed<State> {
    fn write(&mut self, level: plugin::key::plugin::log::Level, message: String) {
        use plugin::key::plugin::log::Level;
        if self.budget.charge_host_call().is_err() {
            return;
        }
        let level = match level {
            Level::Debug => "debug",
            Level::Info => "info",
            Level::Warn => "warn",
            Level::Error => "error",
        };
        let mut message = message;
        if message.len() > 4096 {
            let mut end = 4096;
            while !message.is_char_boundary(end) {
                end -= 1;
            }
            message.truncate(end);
        }
        self.host.bridge.event("plugin.log", json!({"pluginId": self.host.plugin_id, "level": level, "message": message}));
    }
}

type DataResult<T> = Result<T, plugin::key::api::types::ActionError>;

impl State {
    /// One `plugin.data.*` action as this plugin (the kernel stamps it); `workspace` goes as
    /// the call's `workspaceId`.
    fn data_call(&mut self, action: &str, workspace: String, mut params: Value) -> DataResult<Value> {
        params["workspaceId"] = json!(workspace);
        self.call_action(action, params).map_err(|e| api_error(action, e))
    }
}

fn item_json(item: &plugin::key::plugin::data::ItemRef) -> Value {
    json!({"kind": item.kind, "id": item.id})
}

fn parse_json(action: &str, text: &str) -> DataResult<Value> {
    serde_json::from_str(text).map_err(|e| api_error(action, CallError::new("invalid_params", format!("not JSON: {e}"))))
}

fn optional_json(v: Value) -> Option<String> {
    (!v.is_null()).then(|| v.to_string())
}

fn charged(s: &mut Sandboxed<State>, action: &str) -> DataResult<()> {
    {
        s.budget.charge_host_call().map_err(|_| api_error(action, CallError::new("execution_failed", "Too many host calls in one call")))
    }
}

impl plugin::key::plugin::data::Host for Sandboxed<State> {
    fn field_get(&mut self, workspace: String, item: plugin::key::plugin::data::ItemRef, field: String) -> DataResult<Option<String>> {
        charged(self, "plugin.data.field.get")?;
        self.host.data_call("plugin.data.field.get", workspace, json!({"item": item_json(&item), "field": field})).map(optional_json)
    }
    fn field_set(&mut self, workspace: String, item: plugin::key::plugin::data::ItemRef, field: String, value: String, expected_revision: Option<u64>) -> DataResult<u64> {
        const A: &str = "plugin.data.field.set";
        charged(self, A)?;
        let data = parse_json(A, &value)?;
        let r = self.host.data_call(A, workspace, json!({"item": item_json(&item), "field": field, "data": data, "expectedRevision": expected_revision}))?;
        Ok(r.as_u64().unwrap_or(0))
    }
    fn field_delete(&mut self, workspace: String, item: plugin::key::plugin::data::ItemRef, field: String) -> DataResult<bool> {
        charged(self, "plugin.data.field.delete")?;
        self.host.data_call("plugin.data.field.delete", workspace, json!({"item": item_json(&item), "field": field})).map(|v| v.as_bool().unwrap_or(false))
    }
    fn record_get(&mut self, workspace: String, collection: String, id: String) -> DataResult<Option<String>> {
        charged(self, "plugin.data.record.get")?;
        self.host.data_call("plugin.data.record.get", workspace, json!({"collection": collection, "id": id})).map(optional_json)
    }
    fn record_put(&mut self, workspace: String, collection: String, id: Option<String>, item: Option<plugin::key::plugin::data::ItemRef>, value: String, expected_revision: Option<u64>) -> DataResult<String> {
        const A: &str = "plugin.data.record.put";
        charged(self, A)?;
        let data = parse_json(A, &value)?;
        let r = self.host.data_call(A, workspace, json!({"collection": collection, "id": id, "item": item.as_ref().map(item_json), "data": data, "expectedRevision": expected_revision}))?;
        Ok(r.to_string())
    }
    fn record_delete(&mut self, workspace: String, collection: String, id: String) -> DataResult<bool> {
        charged(self, "plugin.data.record.delete")?;
        self.host.data_call("plugin.data.record.delete", workspace, json!({"collection": collection, "id": id})).map(|v| v.as_bool().unwrap_or(false))
    }
    fn record_list(&mut self, workspace: String, collection: String, item_id: Option<String>, limit: Option<u32>, cursor: Option<String>) -> DataResult<String> {
        charged(self, "plugin.data.record.list")?;
        self.host.data_call("plugin.data.record.list", workspace, json!({"collection": collection, "itemId": item_id, "limit": limit, "cursor": cursor})).map(|v| v.to_string())
    }
    fn query(&mut self, workspace: String, collection: Option<String>, index: String, equals: String, limit: Option<u32>, cursor: Option<String>) -> DataResult<String> {
        const A: &str = "plugin.data.query";
        charged(self, A)?;
        let equals = parse_json(A, &equals)?;
        self.host.data_call(A, workspace, json!({"collection": collection, "index": index, "equals": equals, "limit": limit, "cursor": cursor})).map(|v| v.to_string())
    }
}

enum Bound {
    Plugin(plugin::Plugin),
    /// A plugin that also exports `listeners` (events and before-hooks).
    Listener(listener::Listener),
    Extractor(extractor::Extractor),
}

struct Live {
    store: Store<Sandboxed<State>>,
    bound: Bound,
    /// The `ui` export, for a plugin with kit surfaces (world `ui-plugin`).
    ui: Option<ui_plugin::exports::key::plugin::ui::Guest>,
    /// The `data-upgrade` export, for a plugin whose stored data has versions (world `upgrading`).
    upgrade: Option<upgrading::exports::key::plugin::data_upgrade::Guest>,
    since: Instant,
}

/// One plugin's row in `host.status`.
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Stats {
    pub calls: u64,
    pub errors: u64,
    pub crashes: u64,
    pub memory_bytes: u64,
    pub last_error: Option<String>,
}

struct Entry {
    package: Package,
    enabled: bool,
    limits: Limits,
    compiled: Option<Component>,
    linker: Option<Arc<Linker<Sandboxed<State>>>>,
    live: Option<Live>,
    crashes: Vec<Instant>,
    quarantined: bool,
    stats: Stats,
}

/// The result of one guest call with what it cost.
pub struct Usage {
    pub wall_ms: u64,
    pub memory_bytes: u64,
}

pub struct Host {
    runtime: WasmRuntime,
    bridge: Arc<dyn Bridge>,
    api: Arc<ApiTable>,
    entries: Mutex<BTreeMap<String, Arc<Mutex<Entry>>>>,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

impl Host {
    pub fn new(bridge: Arc<dyn Bridge>) -> Result<Self, String> {
        let runtime = WasmRuntime::new(key_extension_wasm::EPOCH_TICK, 1024 * 1024).map_err(|e| e.to_string())?;
        Ok(Self { runtime, bridge, api: Arc::new(catalogue::table()), entries: Mutex::new(BTreeMap::new()) })
    }

    /// Declares a verified package. It stays off until the kernel's state says it is on.
    pub fn add(&self, package: Package) {
        let id = package.manifest.id.clone();
        let entry = Entry { package, enabled: false, limits: Limits::default(), compiled: None, linker: None, live: None, crashes: Vec::new(), quarantined: false, stats: Stats::default() };
        lock(&self.entries).insert(id, Arc::new(Mutex::new(entry)));
    }

    fn entry(&self, id: &str) -> Result<Arc<Mutex<Entry>>, CallError> {
        lock(&self.entries).get(id).cloned().ok_or_else(|| CallError::new("target_unavailable", format!("No WASM plugin {id} is installed")))
    }

    pub fn ids(&self) -> Vec<String> {
        lock(&self.entries).keys().cloned().collect()
    }

    pub fn manifest(&self, id: &str) -> Option<Manifest> {
        self.entry(id).ok().map(|e| lock(&e).package.manifest.clone())
    }

    /// The kernel turned the plugin on or off. Off unloads it and clears a quarantine.
    pub fn set_enabled(&self, id: &str, on: bool) -> Result<(), CallError> {
        let entry = self.entry(id)?;
        let mut e = lock(&entry);
        e.enabled = on;
        e.quarantined = false;
        e.crashes.clear();
        if !on {
            e.live = None;
        }
        Ok(())
    }

    /// New safety limits apply from the next instance.
    pub fn set_limits(&self, id: &str, limits: Limits) -> Result<(), CallError> {
        let d = Limits::default();
        if limits.call_ms < d.call_ms || limits.memory_mb < d.memory_mb {
            return Err(CallError::new("invalid_params", "Safety limits can be raised, never set below the defaults"));
        }
        let entry = self.entry(id)?;
        let mut e = lock(&entry);
        e.limits = limits;
        e.live = None;
        Ok(())
    }

    /// Any limits, below the defaults too: only for tests that must not wait seconds.
    #[doc(hidden)]
    pub fn set_limits_for_tests(&self, id: &str, limits: Limits) {
        if let Ok(entry) = self.entry(id) {
            let mut e = lock(&entry);
            e.limits = limits;
            e.live = None;
        }
    }

    /// Idle unload (the kernel's ledger tick): drops the instance; the next call starts a new one.
    pub fn unload(&self, id: &str) -> bool {
        self.entry(id).map(|entry| lock(&entry).live.take().is_some()).unwrap_or(false)
    }

    pub fn status(&self) -> Value {
        let entries: Vec<_> = lock(&self.entries).iter().map(|(id, e)| (id.clone(), e.clone())).collect();
        let plugins: Vec<Value> = entries
            .into_iter()
            .map(|(id, e)| {
                let e = lock(&e);
                json!({
                    "id": id, "enabled": e.enabled, "loaded": e.live.is_some(), "quarantined": e.quarantined,
                    "world": match &e.package.manifest.runtime { Runtime::Wasm { world, .. } => world.clone(), _ => String::new() },
                    "sha256": e.package.sha256, "limits": e.limits, "stats": e.stats,
                    "loadedForMs": e.live.as_ref().map(|l| l.since.elapsed().as_millis() as u64),
                })
            })
            .collect();
        json!({ "plugins": plugins })
    }

    fn linker(&self, e: &mut Entry) -> Result<Arc<Linker<Sandboxed<State>>>, CallError> {
        if let Some(l) = &e.linker {
            return Ok(l.clone());
        }
        let g = grants(&e.package.manifest);
        let mut linker = self.runtime.linker::<State>();
        let wire = |r: wasmtime::Result<()>| r.map_err(|err| CallError::new("execution_failed", format!("Cannot link the plugin's interfaces: {err:#}")));
        // Type-only interfaces and the log are always linked; the rest only when granted.
        wire(plugin::key::api::types::add_to_linker::<_, HasSelf<_>>(&mut linker, |s| s))?;
        wire(extractor::key::plugin::types::add_to_linker::<_, HasSelf<_>>(&mut linker, |s| s))?;
        wire(plugin::key::plugin::log::add_to_linker::<_, HasSelf<_>>(&mut linker, |s| s))?;
        if g.secrets {
            wire(plugin::key::plugin::secrets::add_to_linker::<_, HasSelf<_>>(&mut linker, |s| s))?;
        }
        if g.data {
            wire(plugin::key::plugin::data::add_to_linker::<_, HasSelf<_>>(&mut linker, |s| s))?;
        }
        if !g.hosts.is_empty() || !g.local_ports.is_empty() {
            wire(plugin::key::plugin::net::add_to_linker::<_, HasSelf<_>>(&mut linker, |s| s))?;
        }
        if g.actions {
            wire(plugin::key::api::actions::add_to_linker::<_, HasSelf<_>>(&mut linker, |s| s))?;
            for (interface, functions) in self.api.iter() {
                let mut instance = linker
                    .instance(&format!("key:api/{interface}@{}", catalogue::API_PACKAGE_VERSION))
                    .map_err(|err| CallError::new("execution_failed", format!("Cannot link key:api/{interface}: {err:#}")))?;
                for (function, typed) in functions {
                    let typed = typed.clone();
                    wire(instance.func_new(function, move |mut cx, _ty, args: &[Val], results: &mut [Val]| {
                        let params = args.first().map(|v| catalogue::to_json(v, Some(&typed.fields))).unwrap_or_else(|| json!({}));
                        let charged = cx.data_mut().budget.charge_host_call().is_ok();
                        let result = if charged { cx.data_mut().host.call_action(&typed.action, params) } else { Err(CallError::new("execution_failed", "Too many host calls in one call")) };
                        if let Some(slot) = results.first_mut() {
                            *slot = catalogue::result_val(&typed.action, result);
                        }
                        Ok(())
                    }))?;
                }
            }
        }
        let linker = Arc::new(linker);
        e.linker = Some(linker.clone());
        Ok(linker)
    }

    fn sandbox_limits(limits: Limits) -> WasmRuntimeLimits {
        WasmRuntimeLimits::for_safety_limits(limits.call_ms, limits.memory_mb)
    }

    /// Starts an instance if none is loaded (on-demand activation).
    fn ensure_live(&self, e: &mut Entry) -> Result<(), CallError> {
        if e.live.is_some() {
            return Ok(());
        }
        let limits = Self::sandbox_limits(e.limits);
        if e.compiled.is_none() {
            e.compiled = Some(self.runtime.compile(&e.package.component, &limits).map_err(|d| CallError::new("execution_failed", d.to_string()))?);
        }
        let linker = self.linker(e)?;
        let component = e.compiled.clone().expect("compiled above");
        let id = e.package.manifest.id.clone();
        let state = State { plugin_id: id.clone(), grants: grants(&e.package.manifest), bridge: self.bridge.clone(), started: Some(Instant::now()), host_time: Duration::ZERO, limit: Duration::from_millis(u64::from(e.limits.call_ms)) };
        let mut store = self.runtime.store(&limits, state);
        let _tick = self.begin(&mut store)?;
        let world = match &e.package.manifest.runtime {
            Runtime::Wasm { world, .. } => world.clone(),
            _ => String::new(),
        };
        let refused = |err: wasmtime::Error| {
            let d = map_wasmtime_error(err, WasmStage::Instantiation);
            if d.code == WasmDiagnosticCode::MissingImport || d.message.contains("matching implementation was not found") {
                CallError::new("permission_denied", format!("{id} imports an interface its manifest does not grant: {}", d.message))
            } else {
                CallError::new("execution_failed", d.to_string())
            }
        };
        let failed = |err: wasmtime::Error| CallError::new("execution_failed", format!("{err:#}"));
        let (mut ui, mut upgrade) = (None, None);
        let bound = if world.starts_with("key:plugin/extractor") {
            Bound::Extractor(extractor::Extractor::instantiate(&mut store, &component, &linker).map_err(refused)?)
        } else if ["key:plugin/plugin", "key:plugin/listener", "key:plugin/ui-plugin"].iter().any(|w| world.starts_with(w)) {
            let exports: Vec<String> = component.component_type().exports(self.runtime.engine()).map(|(name, _)| name.to_string()).collect();
            let instance = linker.instantiate(&mut store, &component).map_err(refused)?;
            // Kit surfaces: the `ui` export, when the component has one.
            if exports.iter().any(|n| n.starts_with("key:plugin/ui@")) {
                let indices = ui_plugin::exports::key::plugin::ui::GuestIndices::new(&instance.instance_pre(&store)).map_err(failed)?;
                ui = Some(indices.load(&mut store, &instance).map_err(failed)?);
            }
            // Its own data's upgrades: the `data-upgrade` export, when it has one.
            if exports.iter().any(|n| n.starts_with("key:plugin/data-upgrade@")) {
                let indices = upgrading::exports::key::plugin::data_upgrade::GuestIndices::new(&instance.instance_pre(&store)).map_err(failed)?;
                upgrade = Some(indices.load(&mut store, &instance).map_err(failed)?);
            }
            if exports.iter().any(|n| n.starts_with("key:plugin/listeners@")) {
                let p = listener::Listener::new(&mut store, &instance).map_err(failed)?;
                p.key_plugin_lifecycle().call_activate(&mut store, "action").map_err(failed)?;
                Bound::Listener(p)
            } else {
                let p = plugin::Plugin::new(&mut store, &instance).map_err(failed)?;
                p.key_plugin_lifecycle().call_activate(&mut store, "action").map_err(failed)?;
                Bound::Plugin(p)
            }
        } else {
            return Err(CallError::new("execution_failed", format!("{id} targets an unknown world {world}")));
        };
        e.live = Some(Live { store, bound, ui, upgrade, since: Instant::now() });
        Ok(())
    }

    /// Fresh fuel and a deadline that counts only the plugin's own time.
    fn begin(&self, store: &mut Store<Sandboxed<State>>) -> Result<key_extension_wasm::ActiveEpochCall, CallError> {
        let tick = self.runtime.begin_call(store).map_err(|d| CallError::new("execution_failed", d.to_string()))?;
        let host = &mut store.data_mut().host;
        host.started = Some(Instant::now());
        host.host_time = Duration::ZERO;
        store.epoch_deadline_callback(|cx| {
            let s = &cx.data().host;
            let used = s.started.map(|t| t.elapsed().saturating_sub(s.host_time)).unwrap_or_default();
            Ok(if used > s.limit { UpdateDeadline::Interrupt } else { UpdateDeadline::Continue(1) })
        });
        store.set_epoch_deadline(1);
        Ok(tick)
    }

    /// One guest call with limits, accounting and crash isolation: a trap or a panic ends
    /// this instance only, never the host or another plugin.
    fn call<R>(&self, id: &str, run: impl FnOnce(&mut Live) -> wasmtime::Result<R>) -> Result<(R, Usage), CallError> {
        let entry = self.entry(id)?;
        let mut e = lock(&entry);
        if !e.enabled {
            return Err(CallError::new("plugin_disabled", format!("{id} is turned off")));
        }
        if e.quarantined {
            return Err(CallError::new("plugin_disabled", format!("{id} stopped after crashing {CRASHES_TO_QUARANTINE} times; turn it off and on again in Settings › Plugins")));
        }
        e.stats.calls += 1;
        let started = Instant::now();
        let outcome = match self.ensure_live(&mut e) {
            Err(err) => Err(Err(err)),
            Ok(()) => {
                let live = e.live.as_mut().expect("live");
                match self.begin(&mut live.store) {
                    Err(err) => Err(Err(err)),
                    Ok(tick) => {
                        let r = catch_unwind(AssertUnwindSafe(|| run(live)));
                        drop(tick);
                        match r {
                            Ok(Ok(value)) => Ok(value),
                            Ok(Err(trap)) => Err(Ok(trap)),
                            Err(_) => Err(Err(CallError::new("execution_failed", format!("{id} crashed the host thread")))),
                        }
                    }
                }
            }
        };
        let memory_bytes = e.live.as_ref().map(|l| l.store.data().memory_bytes() as u64).unwrap_or(0);
        e.stats.memory_bytes = memory_bytes;
        let usage = Usage { wall_ms: started.elapsed().as_millis() as u64, memory_bytes };
        let result = match outcome {
            Ok(value) => Ok(value),
            Err(Err(err)) => Err(err),
            Err(Ok(trap)) => {
                // The instance is gone; whatever it held is dropped with its store.
                e.live = None;
                let d = map_wasmtime_error(trap, WasmStage::Invocation);
                let interrupted = matches!(d.code, WasmDiagnosticCode::DeadlineExceeded | WasmDiagnosticCode::FuelExhausted);
                let limit = if interrupted { "time" } else if d.code == WasmDiagnosticCode::MemoryLimitExceeded { "memory" } else { "" };
                e.stats.crashes += 1;
                let now = Instant::now();
                e.crashes.retain(|t| now.duration_since(*t) < CRASH_WINDOW);
                e.crashes.push(now);
                if e.crashes.len() >= CRASHES_TO_QUARANTINE {
                    e.quarantined = true;
                }
                self.bridge.event("plugin.crashed", json!({"pluginId": id, "code": format!("{:?}", d.code), "limit": limit, "quarantined": e.quarantined, "message": d.message}));
                let message = match limit {
                    "time" => format!("{id} ran past its {} ms limit and was stopped", e.limits.call_ms),
                    "memory" => format!("{id} needed more than its {} MB memory limit and was stopped", e.limits.memory_mb),
                    _ => format!("{id} stopped with an error: {}", d.message),
                };
                Err(CallError::new(if interrupted { "timed_out" } else { "execution_failed" }, message))
            }
        };
        if let Err(err) = &result {
            e.stats.errors += 1;
            e.stats.last_error = Some(err.message.clone());
        }
        self.bridge.event("plugin.usage", json!({"pluginId": id, "wallMs": usage.wall_ms, "memoryBytes": usage.memory_bytes, "ok": result.is_ok()}));
        result.map(|r| (r, usage))
    }

    /// Input larger than the sandbox takes is refused here, before it is copied into the guest:
    /// it never reaches the plugin, starts no instance and counts as none of its crashes.
    fn admit(&self, id: &str, bytes: usize) -> Result<(), CallError> {
        let entry = self.entry(id)?;
        let limit = Self::sandbox_limits(lock(&entry).limits).maximum_input_bytes;
        if bytes > limit {
            return Err(CallError::new("invalid_params", format!("The input for {id} is {bytes} bytes; a plugin takes at most {limit} bytes")));
        }
        Ok(())
    }

    /// One of the plugin's own actions, as the kernel approved it.
    pub fn run_action(&self, id: &str, action: &str, params: &Value) -> Result<Value, CallError> {
        let params = params.to_string();
        self.admit(id, action.len() + params.len())?;
        let (r, _) = self.call(id, |live| match &live.bound {
            Bound::Plugin(p) => p.key_plugin_handlers().call_run_action(&mut live.store, action, &params),
            Bound::Listener(p) => p.key_plugin_handlers().call_run_action(&mut live.store, action, &params),
            Bound::Extractor(_) => Ok(Err(plugin::key::api::types::ActionError { action: action.into(), code: plugin::key::api::types::ErrorCode::UnknownAction, message: "An extractor has no actions".into() })),
        })?;
        match r {
            Ok(text) => serde_json::from_str(&text).map_err(|e| CallError::new("execution_failed", format!("{id} answered with invalid JSON: {e}"))),
            Err(e) => {
                use plugin::key::api::types::ErrorCode;
                let code = match e.code {
                    ErrorCode::UnknownAction => "unknown_action",
                    ErrorCode::InvalidParams => "invalid_params",
                    ErrorCode::TargetUnavailable => "target_unavailable",
                    ErrorCode::PermissionDenied => "unauthorized",
                    ErrorCode::TimedOut => "timed_out",
                    ErrorCode::ExecutionFailed => "execution_failed",
                };
                Err(CallError::new(code, e.message))
            }
        }
    }

    /// A before-hook (K6): the listener's answer as the kernel's `HookResult`
    /// (`{kind: next|answer|veto, …}`). Plugins without `listeners` pass.
    pub fn run_hook(&self, id: &str, hook: &str, value: &Value) -> Result<Value, CallError> {
        use listener::exports::key::plugin::listeners::HookResult;
        let text = value.to_string();
        self.admit(id, hook.len() + text.len())?;
        let (r, _) = self.call(id, |live| match &live.bound {
            Bound::Listener(l) => l.key_plugin_listeners().call_on_hook(&mut live.store, hook, &text).map(Some),
            _ => Ok(None),
        })?;
        let parse = |t: &str| serde_json::from_str::<Value>(t).map_err(|e| CallError::new("execution_failed", format!("{id} answered the hook with invalid JSON: {e}")));
        Ok(match r {
            None => json!({"kind": "next", "value": value}),
            Some(Ok(HookResult::Next(t))) => json!({"kind": "next", "value": parse(&t)?}),
            Some(Ok(HookResult::Answered(t))) => json!({"kind": "answer", "value": parse(&t)?}),
            Some(Ok(HookResult::Veto(reason))) => json!({"kind": "veto", "reason": reason}),
            Some(Err(e)) => json!({"kind": "error", "message": e.message}),
        })
    }

    /// Facts that passed the plugin's filters (K6), in journal order. Ok when it took them.
    pub fn deliver(&self, id: &str, events: &[Value]) -> Result<(), CallError> {
        let list: Vec<String> = events.iter().map(Value::to_string).collect();
        self.admit(id, list.iter().map(String::len).sum())?;
        let (r, _) = self.call(id, |live| match &live.bound {
            Bound::Listener(l) => l.key_plugin_listeners().call_on_events(&mut live.store, &list).map(Some),
            _ => Ok(None),
        })?;
        match r {
            None | Some(Ok(())) => Ok(()),
            Some(Err(e)) => Err(CallError::new("execution_failed", e.message)),
        }
    }

    /// The kit tree for one of the plugin's contributed components, mounted as `surface`
    /// (world `ui-plugin`). The shell draws it with Key's own components.
    pub fn render(&self, id: &str, surface: &str, component: &str, props: &Value) -> Result<Value, CallError> {
        let text = props.to_string();
        self.admit(id, surface.len() + component.len() + text.len())?;
        let (r, _) = self.call(id, |live| match &live.ui {
            Some(ui) => ui.call_render(&mut live.store, surface, component, &text).map(Some),
            None => Ok(None),
        })?;
        Self::tree(id, r)
    }

    /// A handler in a surface's tree fired with `args`: the surface's next tree.
    pub fn ui_event(&self, id: &str, surface: &str, handler: &str, args: &Value) -> Result<Value, CallError> {
        let text = args.to_string();
        self.admit(id, surface.len() + handler.len() + text.len())?;
        let (r, _) = self.call(id, |live| match &live.ui {
            Some(ui) => ui.call_on_ui_event(&mut live.store, surface, handler, &text).map(Some),
            None => Ok(None),
        })?;
        Self::tree(id, r)
    }

    /// One step of the plugin's own data upgrade (plugins.md §2.8): `record` as stored at
    /// `version`, returned at `version + 1` by its `data-upgrade` export. The store checks the
    /// answer against the current schema when main writes it back.
    pub fn upgrade_record(&self, id: &str, version: u32, record: &Value) -> Result<Value, CallError> {
        let text = record.to_string();
        self.admit(id, text.len())?;
        let (r, _) = self.call(id, |live| match &live.upgrade {
            Some(upgrade) => upgrade.call_upgrade_record(&mut live.store, version, &text).map(Some),
            None => Ok(None),
        })?;
        match r {
            None => Err(CallError::new("unknown_action", format!("{id} cannot upgrade its data (it does not export key:plugin/data-upgrade)"))),
            Some(Err(e)) => Err(CallError::new("execution_failed", e.message)),
            Some(Ok(text)) => serde_json::from_str(&text).map_err(|e| CallError::new("execution_failed", format!("{id} upgraded a value into invalid JSON: {e}"))),
        }
    }

    fn tree(id: &str, r: Option<Result<String, plugin::key::api::types::ActionError>>) -> Result<Value, CallError> {
        match r {
            None => Err(CallError::new("unknown_action", format!("{id} has no kit surfaces (it does not export key:plugin/ui)"))),
            Some(Err(e)) => Err(CallError::new("execution_failed", e.message)),
            Some(Ok(text)) => {
                let tree: Value = serde_json::from_str(&text).map_err(|e| CallError::new("execution_failed", format!("{id} drew an invalid tree: {e}")))?;
                // Only the kit's components, props and `$handler` references reach the shell.
                if !tree.is_null() {
                    let node: key_plugin_api::ui::Node = serde_json::from_value(tree.clone()).map_err(|e| CallError::new("execution_failed", format!("{id} drew something that is not a kit tree: {e}")))?;
                    node.validate().map_err(|e| CallError::new("execution_failed", format!("{id} drew an invalid kit tree: {e}")))?;
                }
                Ok(tree)
            }
        }
    }

    /// Every turned-on extractor whose `contributes.extractors[].matches` covers the page.
    pub fn extractors_for(&self, url: &str) -> Vec<String> {
        let entries: Vec<_> = lock(&self.entries).values().cloned().collect();
        entries
            .into_iter()
            .filter_map(|e| {
                let e = lock(&e);
                let m = &e.package.manifest;
                (e.enabled && m.contributes.extractors.iter().any(|x| x.matches.iter().any(|p| url_matches(p, url)))).then(|| m.id.clone())
            })
            .collect()
    }

    /// Runs one extractor over a page snapshot (`metadata.extractors`).
    pub fn extract(&self, id: &str, page: &Snapshot) -> Result<Vec<Value>, CallError> {
        self.admit(id, serde_json::to_string(page).map_or(usize::MAX, |s| s.len()))?;
        let snapshot = page.to_wit();
        let (r, _) = self.call(id, |live| match &live.bound {
            Bound::Extractor(x) => x.key_plugin_extract().call_extract(&mut live.store, &snapshot),
            Bound::Plugin(_) | Bound::Listener(_) => Ok(Err(extractor::key::plugin::types::ExtractError::NotApplicable)),
        })?;
        use extractor::key::plugin::types::ExtractError;
        match r {
            Ok(proposals) => Ok(proposals
                .into_iter()
                .map(|p| json!({"plugin": id, "source": p.source, "confidence": p.confidence, "fields": serde_json::from_str::<Value>(&p.fields).unwrap_or(Value::Null)}))
                .collect()),
            Err(ExtractError::NotApplicable) => Ok(Vec::new()),
            Err(ExtractError::Malformed(m)) => Err(CallError::new("invalid_params", m)),
            Err(ExtractError::Failed(m)) => Err(CallError::new("execution_failed", m)),
        }
    }
}

/// A page snapshot as JSON (from the browser add-on's capabilities or Key's HTML reading).
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Snapshot {
    pub url: String,
    pub title: String,
    pub meta: Vec<MetaTag>,
    pub json_ld: Vec<String>,
    pub identifiers: Vec<Identifier>,
    pub selection: Option<String>,
    pub document: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct MetaTag {
    pub name: String,
    pub content: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Identifier {
    pub kind: String,
    pub value: String,
}

impl Snapshot {
    fn to_wit(&self) -> extractor::key::plugin::types::PageSnapshot {
        use extractor::key::plugin::types as t;
        t::PageSnapshot {
            url: self.url.clone(),
            title: self.title.clone(),
            meta: self.meta.iter().map(|m| t::MetaTag { name: m.name.clone(), content: m.content.clone() }).collect(),
            json_ld: self.json_ld.clone(),
            identifiers: self.identifiers.iter().map(|i| t::Identifier { kind: i.kind.clone(), value: i.value.clone() }).collect(),
            selection: self.selection.clone(),
            document: self.document.clone(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn globs_and_hosts() {
        assert!(url_matches("https://link.springer.com/*", "https://link.springer.com/book/10.1007/x"));
        assert!(!url_matches("https://link.springer.com/*", "https://link.springer.com.evil.test/x"));
        assert!(url_matches("https://*.example.org/*/x", "https://a.example.org/b/x"));
        assert!(host_allowed(&["*.crossref.org".into()], "api.crossref.org"));
        assert!(!host_allowed(&["*.crossref.org".into()], "crossref.org.evil.test"));
        assert!(host_allowed(&["api.springernature.com".into()], "API.springernature.com"));
    }
}
