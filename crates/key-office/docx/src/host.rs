//! Request routing: tiles and thumbnails go to the render workers, everything else runs in order
//! on one command thread that owns the engine sessions.

use std::collections::BTreeMap;
use std::sync::Arc;
use std::sync::mpsc;

use base64::Engine as _;
use serde_json::{Value, json};
use wordcraft_engine::Session;

use crate::doc::{DocEntry, Preview};
use crate::ipc::{Envelope, Reply, Sink, encode_event, encode_response};
use crate::protocol::{CommandInfo, DocId, DocInfo, Modifiers, Patch};
use crate::render::{Job, Prio, Renderer, Snapshots, TilePlace};

/// Commands the host implements itself (not engine commands), runnable through `cmd.run`.
pub const HOST_COMMANDS: &[&str] = &["view.shownZoom"];
// (`cmd.runSteps` is a protocol command, not a `cmd.run` id.)

/// Largest text one `input.text`/commit/paste carries.
const MAX_TEXT: usize = 8 * 1024 * 1024;
const MAX_PREEDIT: usize = 64 * 1024;

pub struct Host {
    renderer: Arc<Renderer>,
    tx: mpsc::Sender<(Envelope, Vec<u8>)>,
    sink: Arc<dyn Sink>,
}

impl Host {
    pub fn start(sink: Arc<dyn Sink>) -> Host {
        let snaps = Arc::new(Snapshots::default());
        let renderer = Renderer::start(snaps.clone(), sink.clone());
        let (tx, rx) = mpsc::channel::<(Envelope, Vec<u8>)>();
        let r = renderer.clone();
        let out = sink.clone();
        let _ = std::thread::Builder::new().name("key-docx-commands".into()).spawn(move || {
            let mut core = Core::new(snaps, r, out.clone());
            loop {
                match rx.recv_timeout(std::time::Duration::from_millis(400)) {
                    Ok((env, bin)) => {
                        let result = core.dispatch_safe(&env.command, &env.args, &bin);
                        out.send(encode_response(env.id, result));
                    }
                    Err(mpsc::RecvTimeoutError::Timeout) => core.idle(),
                    Err(mpsc::RecvTimeoutError::Disconnected) => break,
                }
                core.flush_events();
            }
        });
        Host { renderer, tx, sink }
    }

    pub fn handle(&self, env: Envelope, bin: Vec<u8>) {
        match env.command.as_str() {
            "render.tile" | "render.thumb" => match Job::parse(&env.command, &env.args) {
                Ok(job) => {
                    let prio = Prio::parse(&job, &env.args);
                    self.renderer.submit(env.id, job, prio);
                }
                Err(e) => self.sink.send(encode_response(env.id, Err(e))),
            },
            // Answered at once on this thread: they only change what the render workers do next.
            "render.cancel" | "render.release" | "render.stats" => {
                let result = self.render_control(&env.command, &env.args);
                self.sink.send(encode_response(env.id, result));
            }
            "host_priority_table" => self.sink.send(encode_response(env.id, Ok(Reply::json(priority_table())))),
            _ => {
                let id = env.id;
                if self.tx.send((env, bin)).is_err() {
                    self.sink.send(encode_response(id, Err("the host is shutting down".into())));
                }
            }
        }
    }

    pub fn close(&self) {
        self.renderer.close();
    }

    fn render_control(&self, command: &str, a: &Value) -> Result<Reply, String> {
        if command == "render.stats" {
            return Ok(Reply::json(self.renderer.stats()));
        }
        let doc = arg_doc(a)?;
        if command == "render.release" {
            return Ok(Reply::json(json!({"cancelled": self.renderer.release(doc)})));
        }
        // `tiles`: [{page, scale, tx, ty}] (none: every waiting job of the document).
        let places: Option<Vec<TilePlace>> = a.get("tiles").and_then(Value::as_array).map(|list| {
            list.iter()
                .filter_map(|t| {
                    let n = |k: &str| t.get(k).and_then(Value::as_f64);
                    Some((doc, n("page")? as usize, (n("scale")? as f32).to_bits(), n("tx")? as u32, n("ty")? as u32))
                })
                .collect()
        });
        Ok(Reply::json(json!({"cancelled": self.renderer.cancel(doc, places.as_deref())})))
    }
}

fn priority_table() -> Value {
    json!({
        "default": "interactive",
        "classes": {"render.tile": "visible", "render.thumb": "background", "render.cancel": "interactive", "render.release": "interactive", "render.stats": "background", "doc.open": "foreground", "doc.openBytes": "foreground", "doc.save": "foreground", "doc.export": "foreground"},
        "slowPrefixes": ["doc.", "cite.list"],
        "quick": [],
    })
}

/// The sessions and everything that runs on the command thread.
pub struct Core {
    pub docs: BTreeMap<DocId, DocEntry>,
    next: DocId,
    pub snaps: Arc<Snapshots>,
    pub renderer: Arc<Renderer>,
    keys: crate::keys::Keys,
    sink: Arc<dyn Sink>,
    events: Vec<Value>,
}

fn arg_doc(a: &Value) -> Result<DocId, String> {
    a.get("doc").and_then(Value::as_u64).ok_or_else(|| "`doc` is required".to_string())
}

fn arg_str<'a>(a: &'a Value, k: &str) -> Option<&'a str> {
    a.get(k).and_then(Value::as_str)
}

fn arg_f32(a: &Value, k: &str) -> Result<f32, String> {
    a.get(k).and_then(Value::as_f64).map(|v| v as f32).filter(|v| v.is_finite()).ok_or_else(|| format!("`{k}` (number) is required"))
}

fn mods(a: &Value) -> Modifiers {
    a.get("mods").and_then(|m| serde_json::from_value(m.clone()).ok()).unwrap_or_default()
}

fn to_json<T: serde::Serialize>(v: &T) -> Value {
    serde_json::to_value(v).unwrap_or(Value::Null)
}

fn ext_of(name: &str) -> String {
    std::path::Path::new(name).extension().and_then(|e| e.to_str()).unwrap_or("docx").to_ascii_lowercase()
}

/// An engine error message, with Key's markers for the password cases.
fn open_error(e: String) -> String {
    if wordcraft_engine::io::wrong_password(&e) {
        format!("PASSWORD_WRONG: {e}")
    } else if wordcraft_engine::io::needs_password(&e) {
        format!("PASSWORD_REQUIRED: {e}")
    } else {
        e
    }
}

impl Core {
    pub fn new(snaps: Arc<Snapshots>, renderer: Arc<Renderer>, sink: Arc<dyn Sink>) -> Core {
        Core { docs: BTreeMap::new(), next: 1, snaps, renderer, keys: Default::default(), sink, events: Vec::new() }
    }

    /// Work left for a quiet moment: word counts behind the document. Sent as `doc.patch` events.
    pub fn idle(&mut self) {
        self.renderer.idle();
        let snaps = self.snaps.clone();
        for e in self.docs.values_mut() {
            if e.stats_pending && !e.pointer.active() {
                let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    e.count_words();
                    e.patch(&snaps, false, false)
                }));
                if let Ok(patch) = r {
                    self.events.push(json!({"event": "doc.patch", "patch": to_json(&patch)}));
                }
            }
        }
    }

    fn flush_events(&mut self) {
        for e in std::mem::take(&mut self.events) {
            self.sink.send(encode_event(&e));
        }
    }

    /// Runs a request; a panic anywhere in it becomes an error answer.
    pub fn dispatch_safe(&mut self, command: &str, args: &Value, bin: &[u8]) -> Result<Reply, String> {
        let t0 = std::time::Instant::now();
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| self.dispatch(command, args, bin)));
        if std::env::var_os("KEY_DOCX_TRACE").is_some() {
            eprintln!("{command}: {:?}", t0.elapsed());
        }
        match r {
            Ok(r) => r,
            Err(p) => {
                let msg = p.downcast_ref::<&str>().map(|s| s.to_string()).or_else(|| p.downcast_ref::<String>().cloned()).unwrap_or_default();
                log::error!("{command} panicked: {msg}");
                Err(format!("{command} failed inside the editor: {msg}"))
            }
        }
    }

    fn entry(&mut self, a: &Value) -> Result<&mut DocEntry, String> {
        let id = arg_doc(a)?;
        self.docs.get_mut(&id).ok_or_else(|| format!("no open document {id}"))
    }

    fn patch_of(&mut self, a: &Value, full: bool, reveal: bool) -> Result<Patch, String> {
        let snaps = self.snaps.clone();
        let e = self.entry(a)?;
        Ok(e.patch(&snaps, full, reveal))
    }

    fn add(&mut self, s: Session, format: &str) -> Value {
        let id = self.next;
        self.next += 1;
        let mut e = DocEntry::new(id, s, format);
        let patch = e.patch(&self.snaps, true, false);
        let info = DocInfo {
            doc: id,
            title: e.title(),
            path: e.s.path.as_ref().map(|p| p.to_string_lossy().to_string()),
            format: e.format.clone(),
            read_only: e.read_only,
            pages: patch.pages.clone().unwrap_or_default(),
        };
        self.docs.insert(id, e);
        let mut v = to_json(&info);
        v["patch"] = to_json(&patch);
        v
    }

    pub fn dispatch(&mut self, command: &str, a: &Value, bin: &[u8]) -> Result<Reply, String> {
        let j = |v: Value| Ok(Reply::json(v));
        match command {
            "hello" => j(json!({"version": env!("CARGO_PKG_VERSION"), "engine": format!("wordcraft-engine {}", env!("CARGO_PKG_VERSION"))})),
            "commands.list" => {
                let reg = wordcraft_engine::cmd::registry();
                let mut list: Vec<CommandInfo> = reg
                    .all()
                    .iter()
                    .map(|s| CommandInfo {
                        id: s.id.into(),
                        label: s.label.into(),
                        location: s.location.into(),
                        shortcut: s.shortcut.into(),
                        params: s.params.into(),
                        mutates: s.mutates,
                    })
                    .collect();
                list.push(CommandInfo {
                    id: "view.shownZoom".into(),
                    label: "Shown Zoom".into(),
                    location: String::new(),
                    shortcut: String::new(),
                    params: r#"{"value": percent} (the zoom a fit mode shows; keeps the fit mode)"#.into(),
                    mutates: false,
                });
                j(to_json(&list))
            }
            "doc.new" => {
                let mut s = Session::new(wordcraft_engine::blank_document(&wordcraft_geom::Region::default()));
                if let Some(t) = arg_str(a, "template").filter(|t| !t.is_empty() && *t != "blank") {
                    let first = s.document_id();
                    s.run("file.new", &json!({"template": t})).map_err(|e| e.to_string())?;
                    if s.document_id() != first {
                        let _ = s.close_document(first);
                    }
                }
                s.reset_history();
                s.dirty = false;
                j(self.add(s, "docx"))
            }
            "doc.open" | "doc.openBytes" => {
                let mut s = Session::new(wordcraft_engine::blank_document(&wordcraft_geom::Region::default()));
                let mut params = json!({});
                let name = if command == "doc.open" {
                    let path = arg_str(a, "path").ok_or("`path` is required")?;
                    params["path"] = json!(path);
                    path.to_string()
                } else {
                    let name = arg_str(a, "name").ok_or("`name` is required")?;
                    if bin.is_empty() {
                        return Err("doc.openBytes needs the file's bytes".into());
                    }
                    params["path"] = json!(name);
                    params["data"] = json!(base64::engine::general_purpose::STANDARD.encode(bin));
                    name.to_string()
                };
                if let Some(pw) = arg_str(a, "password") {
                    params["password"] = json!(pw);
                }
                // EndNote's field data moves into its field codes, where the engine keeps it, and
                // Word's sources part is kept for saving back.
                let mut kept = None;
                if is_word_package(&name) {
                    let read;
                    let bytes: Option<&[u8]> = if command == "doc.open" {
                        read = std::fs::read(&name).ok();
                        read.as_deref()
                    } else {
                        Some(bin)
                    };
                    if let Some(bytes) = bytes {
                        kept = crate::package::kept_sources(bytes);
                        if let Some(b) = crate::package::prepare(bytes) {
                            params["data"] = json!(base64::engine::general_purpose::STANDARD.encode(b));
                        }
                    }
                }
                let first = s.document_id();
                s.run("file.open", &params).map_err(|e| open_error(e.to_string()))?;
                if s.document_id() != first {
                    let _ = s.close_document(first);
                }
                if command == "doc.openBytes" {
                    // Bytes have no place on disk to save back to.
                    s.file_name = Some(name.clone());
                    s.path = None;
                }
                s.dirty = false;
                let kept = kept.map(|k| (k, s.doc.sources.clone(), s.doc.settings.bib_style.clone()));
                let v = self.add(s, &ext_of(&name));
                if let Some(e) = v["doc"].as_u64().and_then(|id| self.docs.get_mut(&id)) {
                    e.kept_sources = kept;
                }
                j(v)
            }
            "doc.save" => {
                let e = self.entry(a)?;
                let path = arg_str(a, "path").map(str::to_string).or_else(|| e.s.path.as_ref().map(|p| p.to_string_lossy().to_string()));
                let Some(path) = path else { return Err("no path to save to: pass `path`".into()) };
                let mut params = json!({"path": path});
                if let Some(f) = arg_str(a, "format") {
                    params["format"] = json!(f);
                }
                e.s.run("file.save", &params).map_err(|e| e.to_string())?;
                e.format = ext_of(&path);
                if is_word_package(&path) {
                    restore_sources_file(e, std::path::Path::new(&path))?;
                }
                let patch = self.patch_of(a, false, false)?;
                j(json!({"path": path, "patch": patch}))
            }
            "doc.export" => {
                let e = self.entry(a)?;
                let format = arg_str(a, "format").unwrap_or("docx").trim_start_matches('.').to_ascii_lowercase();
                let pw = e.s.password.as_ref().map(|p| p.as_str().to_string());
                let mut bytes = wordcraft_engine::io::save_bytes_with(&format!("document.{format}"), &e.s.doc, pw.as_deref(), &Default::default())?;
                if is_word_package(&format!(".{format}"))
                    && let Some(b) = restored_sources(e, &bytes)
                {
                    bytes = b;
                }
                Ok(Reply::with_bytes(json!({"bytes": bytes.len()}), bytes))
            }
            "doc.close" => {
                let id = arg_doc(a)?;
                self.docs.remove(&id);
                self.renderer.forget(id);
                j(json!({}))
            }
            "doc.state" => j(to_json(&self.patch_of(a, true, false)?)),
            "cmd.run" => {
                let id = arg_str(a, "id").ok_or("`id` is required")?.to_string();
                let params = a.get("params").cloned().filter(|p| !p.is_null()).unwrap_or_else(|| json!({}));
                let e = self.entry(a)?;
                e.preview = None;
                let value = if id == "view.shownZoom" {
                    let pct = params.get("value").and_then(Value::as_f64).ok_or("`value` (percent) is required")? as f32;
                    if !(1.0..=1000.0).contains(&pct) {
                        return Err("zoom must be 1–1000%".into());
                    }
                    e.s.view.zoom = pct / 100.0;
                    json!(null)
                } else {
                    let v = e.s.run(&id, &params).map_err(|e| e.to_string())?;
                    after_engine_save(e, &id)?;
                    v
                };
                let patch = self.patch_of(a, false, true)?;
                j(json!({"value": value, "patch": patch}))
            }
            "cmd.runSteps" => {
                let steps: Vec<Value> = a.get("commands").and_then(Value::as_array).cloned().unwrap_or_default();
                if steps.len() > 1000 {
                    return Err("too many steps".into());
                }
                let e = self.entry(a)?;
                e.preview = None;
                let snapshot = e.s.edit_snapshot();
                let mut values = Vec::new();
                for (i, step) in steps.iter().enumerate() {
                    let id = arg_str(step, "id").ok_or("each step needs an `id`")?;
                    let params = step.get("params").cloned().filter(|p| !p.is_null()).unwrap_or_else(|| json!({}));
                    if i > 0 {
                        e.s.join_next_undo();
                    }
                    match e.s.run(id, &params) {
                        Ok(v) => {
                            after_engine_save(e, id)?;
                            values.push(v)
                        }
                        Err(err) => {
                            e.s.restore(snapshot);
                            return Err(format!("{id}: {err}"));
                        }
                    }
                }
                let patch = self.patch_of(a, false, true)?;
                j(json!({"values": values, "patch": patch}))
            }
            "cmd.states" => {
                let ids: Vec<String> = a.get("ids").and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or_default();
                let e = self.entry(a)?;
                j(to_json(&crate::states::some(&mut e.s, &ids)))
            }
            "cmd.preview" => {
                let e = self.entry(a)?;
                match arg_str(a, "id") {
                    None => e.preview = None,
                    Some(id) => {
                        let params = a.get("params").cloned().filter(|p| !p.is_null()).unwrap_or_else(|| json!({}));
                        e.preview = e.s.preview_layout(id, &params).map(|(doc, sel, layout)| Preview { doc, sel, layout });
                    }
                }
                let patch = self.patch_of(a, false, false)?;
                j(json!({"patch": patch}))
            }
            "input.text" => {
                let text = arg_str(a, "text").ok_or("`text` is required")?;
                if text.len() > MAX_TEXT {
                    return Err("text too long".into());
                }
                let e = self.entry(a)?;
                e.preview = None;
                type_text(&mut e.s, text, false);
                j(json!({"patch": self.patch_of(a, false, true)?}))
            }
            "input.key" => {
                let key = arg_str(a, "key").unwrap_or("").to_string();
                let code = arg_str(a, "code").unwrap_or("").to_string();
                let m = mods(a);
                let id = arg_doc(a)?;
                let e = self.docs.get_mut(&id).ok_or("no such document")?;
                e.preview = None;
                let o = crate::keys::handle(&mut self.keys, &mut e.s, &key, &code, m);
                if let Some(c) = o.command.as_deref() {
                    after_engine_save(e, c)?;
                }
                let clipboard = o.clipboard.map(|_| clipboard_of(&e.s));
                let patch = self.patch_of(a, false, true)?;
                let mut r = json!({"handled": o.handled, "patch": patch});
                if let Some(c) = o.command {
                    r["command"] = json!(c);
                }
                if let Some(c) = clipboard {
                    r["clipboard"] = c;
                }
                j(r)
            }
            "input.compose" => {
                let text = arg_str(a, "text").unwrap_or("");
                let cursor = a.get("cursor").and_then(Value::as_u64).unwrap_or(0) as usize;
                let e = self.entry(a)?;
                e.preedit = (!text.is_empty() && text.len() <= MAX_PREEDIT).then(|| (text.to_string(), cursor.min(text.chars().count())));
                j(json!({"patch": self.patch_of(a, false, false)?}))
            }
            "input.commitComposition" => {
                let text = arg_str(a, "text").unwrap_or("");
                if text.len() > MAX_TEXT {
                    return Err("text too long".into());
                }
                let e = self.entry(a)?;
                e.preedit = None;
                type_text(&mut e.s, text, true);
                j(json!({"patch": self.patch_of(a, false, true)?}))
            }
            "input.paste" => {
                let e = self.entry(a)?;
                e.preview = None;
                paste(&mut e.s, a, bin)?;
                j(json!({"patch": self.patch_of(a, false, true)?}))
            }
            "input.copy" => {
                let cut = a.get("cut").and_then(Value::as_bool).unwrap_or(false);
                let e = self.entry(a)?;
                let id = if cut { "edit.cut" } else { "edit.copy" };
                if e.s.sel.is_collapsed() && wordcraft_engine::cmd::objects::object_selection(&e.s).is_none() {
                    let patch = self.patch_of(a, false, false)?;
                    return j(json!({"html": "", "text": "", "patch": patch}));
                }
                e.s.run(id, &json!({})).map_err(|e| e.to_string())?;
                let mut r = clipboard_of(&e.s);
                r["patch"] = to_json(&self.patch_of(a, false, cut)?);
                j(r)
            }
            "pointer.down" | "pointer.move" | "pointer.up" => self.pointer(command, a),
            "query.styles" => {
                let e = self.entry(a)?;
                j(crate::query::styles(&e.s))
            }
            "query.fonts" => j(crate::query::fonts()),
            "query.outline" => {
                let e = self.entry(a)?;
                j(crate::query::outline(&mut e.s))
            }
            "query.comments" => {
                let e = self.entry(a)?;
                j(crate::query::comments(&mut e.s))
            }
            "query.revisions" => {
                let e = self.entry(a)?;
                j(crate::query::revisions(&mut e.s))
            }
            "query" => {
                let name = arg_str(a, "name").ok_or("`name` is required")?.to_string();
                let params = a.get("params").cloned().unwrap_or(Value::Null);
                let e = self.entry(a)?;
                j(crate::query::run(e, &name, &params)?)
            }
            c if c.starts_with("cite.") => {
                let snaps = self.snaps.clone();
                let e = self.entry(a)?;
                j(crate::cite::dispatch(e, &snaps, c, a)?)
            }
            other => Err(format!("unknown command `{other}`")),
        }
    }

    fn pointer(&mut self, command: &str, a: &Value) -> Result<Reply, String> {
        let page = a.get("page").and_then(Value::as_u64).ok_or("`page` is required")? as usize;
        let (x, y) = (arg_f32(a, "x")?, arg_f32(a, "y")?);
        let m = mods(a);
        let e = self.entry(a)?;
        e.preview = None;
        let rev_before = (e.s.rev(), e.s.sel.clone(), e.pointer.live);
        let (changed, o) = match command {
            "pointer.down" => {
                let clicks = a.get("clicks").and_then(Value::as_u64).unwrap_or(1) as u32;
                let button = a.get("button").and_then(Value::as_u64).unwrap_or(0) as u8;
                (true, crate::pointer::down(&mut e.s, &mut e.pointer, page, x, y, clicks, button, m))
            }
            "pointer.move" => {
                let buttons = a.get("buttons").and_then(Value::as_u64).unwrap_or(0) as u32;
                crate::pointer::moved(&mut e.s, &mut e.pointer, page, x, y, m, buttons)
            }
            _ => (true, crate::pointer::up(&mut e.s, &mut e.pointer, page, x, y, m)),
        };
        let changed = changed || rev_before != (e.s.rev(), e.s.sel.clone(), e.pointer.live);
        let requests = o.requests;
        let mut r = json!({});
        if changed || command != "pointer.move" {
            let mut patch = self.patch_of(a, false, false)?;
            if !requests.is_empty() {
                patch.ui_requests.get_or_insert_with(Vec::new).extend(requests);
            }
            r["patch"] = to_json(&patch);
        }
        if let Some(c) = o.cursor {
            r["cursor"] = json!(c);
        }
        if command == "pointer.down" {
            r["capture"] = json!(o.capture);
        }
        if let Some(h) = o.hover {
            r["hover"] = to_json(&h);
        }
        Ok(Reply::json(r))
    }
}

/// What the last copy put on the clipboard.
fn clipboard_of(s: &Session) -> Value {
    let mut r = json!({"html": s.clipboard_html, "text": s.clipboard_text});
    if !s.clipboard_rtf.is_empty() {
        r["rtf"] = json!(s.clipboard_rtf);
    }
    r
}

/// Typed text or a committed composition: into the equation being edited, a selected text box,
/// or the text.
fn type_text(s: &mut Session, text: &str, ime: bool) {
    let text: String = text.chars().filter(|c| !c.is_control() || *c == '\t').collect();
    if text.is_empty() {
        s.clear_ime_text_join();
        return;
    }
    if s.math.is_some() {
        let id = "equation.type";
        let _ = if ime { s.run_ime(id, &json!({"text": text})) } else { s.run(id, &json!({"text": text})) };
        return;
    }
    crate::keys::enter_text_box(s);
    crate::cite::leave_for_typing(s);
    let _ = if ime { s.run_ime("text.insert", &json!({"text": text})) } else { s.run("text.insert", &json!({"text": text})) };
}

fn paste(s: &mut Session, a: &Value, bin: &[u8]) -> Result<(), String> {
    let mut params = json!({});
    for k in ["html", "text", "rtf"] {
        if let Some(v) = arg_str(a, k) {
            if v.len() > MAX_TEXT {
                return Err(format!("{k} too long"));
            }
            params[k] = json!(v);
        }
    }
    if s.math.is_some() {
        if let Some(t) = arg_str(a, "text") {
            s.run("equation.type", &json!({"text": t})).map_err(|e| e.to_string())?;
        }
        return Ok(());
    }
    if !bin.is_empty() && arg_str(a, "html").is_none() && arg_str(a, "rtf").is_none() {
        let data = base64::engine::general_purpose::STANDARD.encode(bin);
        s.run("edit.pasteSpecial", &json!({"as": "picture", "picture": data})).map_err(|e| e.to_string())?;
        return Ok(());
    }
    let id = match arg_str(a, "mode") {
        Some("textOnly") => {
            params = json!({"text": arg_str(a, "text").unwrap_or("")});
            "edit.pasteText"
        }
        Some("merge") => "edit.pasteMerge",
        _ => "edit.paste",
    };
    s.run(id, &params).map_err(|e| e.to_string())?;
    Ok(())
}

/// A Word package (.docx and its macro and template kinds).
fn is_word_package(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    [".docx", ".docm", ".dotx", ".dotm"].iter().any(|e| n.ends_with(e))
}

/// A saved Word package with the document's original sources part put back (see
/// `package::restore_sources`), or `None` when nothing changes.
fn restored_sources(e: &DocEntry, saved: &[u8]) -> Option<Vec<u8>> {
    let (kept, sources, style) = e.kept_sources.as_ref()?;
    crate::package::restore_sources(saved, kept, e.s.doc.sources != *sources, e.s.doc.settings.bib_style != *style)
}

/// After an engine save that didn't go through `doc.save` (the Save button, ⌘S, Save As), put
/// Word's original sources part back the same way `doc.save` does.
fn after_engine_save(e: &mut DocEntry, id: &str) -> Result<(), String> {
    if !matches!(id, "file.save" | "file.saveAs") {
        return Ok(());
    }
    let Some(path) = e.s.path.clone() else { return Ok(()) };
    let name = path.to_string_lossy().to_string();
    e.format = ext_of(&name);
    if is_word_package(&name) {
        restore_sources_file(e, &path)?;
    }
    Ok(())
}

/// The same for a file just saved: rewritten in place (through a temporary file beside it).
fn restore_sources_file(e: &DocEntry, path: &std::path::Path) -> Result<(), String> {
    if e.kept_sources.is_none() {
        return Ok(());
    }
    let Ok(saved) = std::fs::read(path) else { return Ok(()) };
    let Some(b) = restored_sources(e, &saved) else { return Ok(()) };
    let tmp = path.with_extension("key-sources.tmp");
    std::fs::write(&tmp, &b).map_err(|err| format!("saving Word's sources: {err}"))?;
    std::fs::rename(&tmp, path).map_err(|err| {
        let _ = std::fs::remove_file(&tmp);
        format!("saving Word's sources: {err}")
    })
}
