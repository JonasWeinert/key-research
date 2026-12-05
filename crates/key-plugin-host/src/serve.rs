//! The process: main's commands on stdin, events and replies on stdout, and the
//! `metadata.extractors` seam on a private Unix socket for workspace hosts.
use crate::bridge::{Bridge, CallError};
use crate::frame::{read_frame, write_frame};
use crate::host::{Host, Limits, Snapshot};
use crate::net::{FetchRequest, NetService};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::io::{self, Read, Write};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::Duration;

type Writer = Arc<Mutex<Box<dyn Write + Send>>>;

fn send(writer: &Writer, value: &Value) {
    let mut w = writer.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let _ = write_frame(&mut *w, value);
}

/// Main at the other end of stdout: plugin requests go out as `plugin.call` events and come
/// back as `calls.reply` commands.
pub struct StdioBridge {
    writer: Writer,
    next: AtomicU64,
    pending: Mutex<BTreeMap<u64, Sender<Result<Value, CallError>>>>,
}

impl StdioBridge {
    pub fn new(writer: Box<dyn Write + Send>) -> Arc<Self> {
        Arc::new(Self { writer: Arc::new(Mutex::new(writer)), next: AtomicU64::new(1), pending: Mutex::new(BTreeMap::new()) })
    }

    fn reply(&self, call: u64, result: Result<Value, CallError>) -> bool {
        let sender = self.pending.lock().unwrap_or_else(std::sync::PoisonError::into_inner).remove(&call);
        sender.is_some_and(|s| s.send(result).is_ok())
    }
}

impl Bridge for StdioBridge {
    fn call(&self, plugin_id: &str, request: Value, timeout: Duration) -> Result<Value, CallError> {
        let call = self.next.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = channel();
        self.pending.lock().unwrap_or_else(std::sync::PoisonError::into_inner).insert(call, tx);
        let mut payload = request;
        if let Value::Object(map) = &mut payload {
            map.insert("call".into(), json!(call));
            map.insert("pluginId".into(), json!(plugin_id));
        }
        send(&self.writer, &json!({"id": 0, "event": "plugin.call", "result": payload, "binaryLength": 0}));
        let result = rx.recv_timeout(timeout).unwrap_or_else(|_| Err(CallError::new("timed_out", "Key did not answer the plugin's request in time")));
        self.pending.lock().unwrap_or_else(std::sync::PoisonError::into_inner).remove(&call);
        result
    }

    fn event(&self, name: &str, payload: Value) {
        send(&self.writer, &json!({"id": 0, "event": name, "result": payload, "binaryLength": 0}));
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Id {
    id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SetEnabled {
    id: String,
    enabled: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SetLimits {
    id: String,
    #[serde(flatten)]
    limits: Limits,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RunAction {
    plugin_id: String,
    action: String,
    #[serde(default)]
    params: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DataUpgrade {
    plugin_id: String,
    version: u32,
    #[serde(default)]
    record: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct HookRun {
    plugin_id: String,
    hook: String,
    #[serde(default)]
    value: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Deliver {
    plugin_id: String,
    events: Vec<Value>,
}

/// `ui.render`: a kit surface's tree.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UiRender {
    plugin_id: String,
    surface: String,
    component: String,
    #[serde(default)]
    props: Value,
}

/// `ui.event`: a handler in a surface's tree fired.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UiEvent {
    plugin_id: String,
    surface: String,
    handler: String,
    #[serde(default)]
    args: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NetFetch {
    plugin_id: String,
    request: FetchRequest,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Reply {
    call: u64,
    ok: bool,
    #[serde(default)]
    result: Value,
    #[serde(default)]
    code: Option<String>,
    #[serde(default)]
    message: Option<String>,
}

fn args<T: for<'de> Deserialize<'de>>(value: Value) -> Result<T, String> {
    serde_json::from_value(value).map_err(|e| format!("Invalid arguments: {e}"))
}

fn outcome(result: Result<Value, CallError>) -> Value {
    match result {
        Ok(value) => json!({"ok": true, "result": value}),
        Err(e) => json!({"ok": false, "code": e.code, "message": e.message}),
    }
}

/// Runs every matching extractor over a snapshot. Failures are reported, never fatal.
pub fn extract_page(host: &Host, snapshot: &Snapshot) -> Value {
    let (mut proposals, mut errors) = (Vec::new(), Vec::new());
    for id in host.extractors_for(&snapshot.url) {
        match host.extract(&id, snapshot) {
            Ok(list) => proposals.extend(list),
            Err(e) => errors.push(json!({"plugin": id, "code": e.code, "message": e.message})),
        }
    }
    json!({"proposals": proposals, "errors": errors})
}

/// Commands that answer at once. `None` for the long ones (run on their own thread).
fn immediate(host: &Host, bridge: &StdioBridge, packages: &Value, command: &str, a: Value) -> Option<Result<Value, String>> {
    Some((|| -> Result<Value, String> {
        Ok(match command {
            "host.status" => host.status(),
            "plugins.list" => packages.clone(),
            "plugins.set" => {
                let s: SetEnabled = args(a)?;
                host.set_enabled(&s.id, s.enabled).map_err(|e| e.message)?;
                json!({})
            }
            "plugins.limits" => {
                let s: SetLimits = args(a)?;
                host.set_limits(&s.id, s.limits).map_err(|e| e.message)?;
                json!({})
            }
            "plugins.unload" => json!({"unloaded": host.unload(&args::<Id>(a)?.id)}),
            "calls.reply" => {
                let r: Reply = args(a)?;
                let result = if r.ok { Ok(r.result) } else { Err(CallError::new(r.code.unwrap_or_else(|| "execution_failed".into()), r.message.unwrap_or_default())) };
                json!({"delivered": bridge.reply(r.call, result)})
            }
            _ => return Err(format!("Unknown plugin host command: {command}")),
        })
    })())
    .filter(|_| !matches!(command, "actions.run" | "extract.page" | "hooks.run" | "data.upgrade" | "events.deliver" | "net.fetch" | "ui.render" | "ui.event"))
}

/// The plugin a command stops, if it does.
fn stopping_plugin(command: &str, a: &Value) -> Option<String> {
    let stops = match command {
        "plugins.unload" => true,
        "plugins.set" => a.get("enabled").and_then(Value::as_bool) == Some(false),
        _ => false,
    };
    stops.then(|| a.get("id").and_then(Value::as_str).map(str::to_string)).flatten()
}

/// Serves main on stdin/stdout until stdin closes.
pub fn serve_stdio(host: Arc<Host>, bridge: Arc<StdioBridge>, packages: Value, reader: &mut impl Read) -> io::Result<()> {
    // The `net` service's transport: one hop per `net.fetch`, after the kernel allowed it.
    let net = Arc::new(NetService::new());
    while let Some(frame) = read_frame(reader)? {
        let id = frame.get("id").and_then(Value::as_u64).filter(|id| *id > 0).ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "Invalid request identifier"))?;
        let command = frame.get("command").and_then(Value::as_str).unwrap_or_default().to_string();
        let a = frame.get("args").cloned().unwrap_or(json!({}));
        let writer = bridge.writer.clone();
        let reply = move |r: Result<Value, String>| {
            send(&writer, &match r {
                Ok(result) => json!({"id": id, "ok": true, "result": result, "binaryLength": 0}),
                Err(error) => json!({"id": id, "ok": false, "error": error, "binaryLength": 0}),
            })
        };
        // A plugin that stops (unloaded or turned off) loses its network hops in flight.
        if let Some(stopped) = stopping_plugin(&command, &a) {
            net.stop(&stopped);
        }
        if let Some(r) = immediate(&host, &bridge, &packages, &command, a.clone()) {
            reply(r);
            continue;
        }
        // Long calls run on their own thread so `calls.reply` keeps flowing while they wait.
        let host = host.clone();
        let net = net.clone();
        std::thread::spawn(move || {
            let r = match command.as_str() {
                "net.fetch" => args::<NetFetch>(a).map(|f| outcome(net.fetch(&f.plugin_id, &f.request))),
                "actions.run" => args::<RunAction>(a).map(|c| outcome(host.run_action(&c.plugin_id, &c.action, &c.params))),
                "hooks.run" => args::<HookRun>(a).map(|h| outcome(host.run_hook(&h.plugin_id, &h.hook, &h.value))),
                "data.upgrade" => args::<DataUpgrade>(a).map(|u| outcome(host.upgrade_record(&u.plugin_id, u.version, &u.record))),
                "events.deliver" => args::<Deliver>(a).map(|d| outcome(host.deliver(&d.plugin_id, &d.events).map(|()| json!({})))),
                "ui.render" => args::<UiRender>(a).map(|u| outcome(host.render(&u.plugin_id, &u.surface, &u.component, &u.props))),
                "ui.event" => args::<UiEvent>(a).map(|u| outcome(host.ui_event(&u.plugin_id, &u.surface, &u.handler, &u.args))),
                "extract.page" => args::<Snapshot>(a.get("snapshot").cloned().unwrap_or(Value::Null)).map(|s| extract_page(&host, &s)),
                _ => Err(format!("Unknown plugin host command: {command}")),
            };
            reply(r);
        });
    }
    Ok(())
}

/// The `metadata.extractors` seam for workspace hosts: `extract.page` only, on a socket in a
/// folder only this user can open.
#[cfg(unix)]
pub fn serve_socket(host: Arc<Host>, path: &std::path::Path) -> io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    use std::os::unix::net::UnixListener;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))?;
    }
    let _ = std::fs::remove_file(path);
    let listener = UnixListener::bind(path)?;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))?;
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let host = host.clone();
            std::thread::spawn(move || {
                let mut reader = match stream.try_clone() {
                    Ok(r) => r,
                    Err(_) => return,
                };
                let mut writer = stream;
                while let Ok(Some(frame)) = read_frame(&mut reader) {
                    let id = frame.get("id").cloned().unwrap_or(json!(0));
                    let reply = if frame.get("command").and_then(Value::as_str) == Some("extract.page") {
                        match serde_json::from_value::<Snapshot>(frame["args"]["snapshot"].clone()) {
                            Ok(s) => json!({"id": id, "ok": true, "result": extract_page(&host, &s)}),
                            Err(e) => json!({"id": id, "ok": false, "error": format!("Invalid snapshot: {e}")}),
                        }
                    } else {
                        json!({"id": id, "ok": false, "error": "The extractor socket serves extract.page only"})
                    };
                    if write_frame(&mut writer, &reply).is_err() {
                        break;
                    }
                }
            });
        }
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Clone, Default)]
    struct Shared(Arc<Mutex<Vec<u8>>>);
    impl Write for Shared {
        fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
            self.0.lock().unwrap().extend_from_slice(buf);
            Ok(buf.len())
        }
        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    #[test]
    fn unloading_or_turning_off_a_plugin_stops_its_network_hops() {
        assert_eq!(stopping_plugin("plugins.unload", &json!({"id": "org.example.a"})).as_deref(), Some("org.example.a"));
        assert_eq!(stopping_plugin("plugins.set", &json!({"id": "org.example.a", "enabled": false})).as_deref(), Some("org.example.a"));
        assert_eq!(stopping_plugin("plugins.set", &json!({"id": "org.example.a", "enabled": true})), None);
        assert_eq!(stopping_plugin("plugins.limits", &json!({"id": "org.example.a"})), None);
    }

    /// `net.fetch` runs off the stdin loop and answers in the threaded commands' shape; a
    /// refused hop never reaches the network.
    #[test]
    fn net_fetch_answers_off_the_loop_with_the_outcome_shape() {
        let out = Shared::default();
        let bridge = StdioBridge::new(Box::new(out.clone()));
        let host = Arc::new(Host::new(bridge.clone()).unwrap());
        let mut input = Vec::new();
        write_frame(&mut input, &json!({"id": 7, "command": "net.fetch", "args": {"pluginId": "org.example.a", "request": {"method": "GET", "url": "http://example.org/", "headers": []}}})).unwrap();
        write_frame(&mut input, &json!({"id": 8, "command": "net.fetch", "args": {"pluginId": "org.example.a", "request": {"method": "GET", "url": "https://127.0.0.1/", "headers": []}}})).unwrap();
        serve_stdio(host, bridge, json!({}), &mut io::Cursor::new(input)).unwrap();
        let mut replies = BTreeMap::new();
        for _ in 0..200 {
            let bytes = out.0.lock().unwrap().clone();
            let mut reader = io::Cursor::new(bytes);
            replies.clear();
            while let Ok(Some(frame)) = read_frame(&mut reader) {
                replies.insert(frame["id"].as_u64().unwrap(), frame);
            }
            if replies.len() == 2 {
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        for id in [7, 8] {
            let reply = &replies[&id];
            assert_eq!(reply["ok"], true, "{reply}");
            assert_eq!(reply["result"]["ok"], false, "{reply}");
            assert_eq!(reply["result"]["code"], "scope_denied", "{reply}");
        }
    }
}
