//! The DOCX back-end: every request but `render.*` (the kit's router answers those on the shared
//! renderer) runs in order on one command thread that owns the engine sessions; opening a file
//! is read, parsed and laid out on an opener thread first (`prepare_open`).

use std::collections::BTreeMap;
use std::sync::Arc;
use std::sync::mpsc;

use base64::Engine as _;
use serde_json::{Value, json};
use wordcraft_engine::Session;

use crate::doc::{DocEntry, Preview};
use key_office_kit::host::Backend;

use crate::ipc::{Envelope, Reply, Sink, encode_event, encode_response};
use crate::protocol::{CommandInfo, DocId, DocInfo, Modifiers, Patch};
use crate::render::{Renderer, Snapshots};

/// Commands the host implements itself (not engine commands), runnable through `cmd.run`.
pub const HOST_COMMANDS: &[&str] = &["view.shownZoom", "picture.cropMode", "find.highlight", "anchor.select"];
// (`cmd.runSteps` is a protocol command, not a `cmd.run` id.)

/// Largest text one `input.text`/commit/paste carries.
const MAX_TEXT: usize = 8 * 1024 * 1024;
const MAX_PREEDIT: usize = 64 * 1024;

/// The engine kind DOCX documents' ids are allocated under, and that `host.engines` names.
pub const KIND: &str = "docx";
/// The files this back-end opens (`doc.open` without a `doc` goes here for these).
pub const EXTENSIONS: &[&str] = &["docx", "dotx", "docm", "dotm", "doc", "odt", "rtf"];

/// The DOCX back-end behind the kit's router: everything but `render.*` runs in order on one
/// command thread that owns the engine sessions ([`Core`]). Opening a file is the exception:
/// it is read, parsed and laid out on an opener thread of its own, so typing in the documents
/// already open is answered meanwhile, and the command thread only adds the ready session.
pub struct Docx {
    /// The command thread's queue. Shared with the command thread, which hands each opener a
    /// clone while it runs: once `close` takes it, the queue disconnects when the last opener
    /// has sent its document, and the command thread ends.
    tx: Arc<std::sync::Mutex<Option<mpsc::Sender<Msg>>>>,
    commands: std::sync::Mutex<Option<std::thread::JoinHandle<()>>>,
}

/// What the command thread's queue carries.
enum Msg {
    /// A request from the router.
    Request(Envelope, Vec<u8>),
    /// A document an opener thread made ready for request `id` (`prepare_open`).
    Opened { id: u64, command: String, result: Result<Box<Opened>, String> },
}

/// Whether a request opens a file (on an opener thread, `prepare_open`).
fn opens_file(command: &str) -> bool {
    matches!(command, "doc.open" | "doc.openBytes")
}

/// Starts the DOCX back-end on the process's renderer ([`key_office_kit::host::StartBackend`]).
pub fn start(renderer: Arc<Renderer>, sink: Arc<dyn Sink>) -> Arc<dyn Backend> {
    let snaps = Arc::new(Snapshots::default());
    renderer.register(KIND, Arc::new(crate::render::DocxTiles::new(snaps.clone())));
    let (tx, rx) = mpsc::channel::<Msg>();
    let tx = Arc::new(std::sync::Mutex::new(Some(tx)));
    let queue = tx.clone();
    let settings = key_office_kit::Settings::from_env();
    // The Language packs Key ships (spelling and hyphenation beyond the embedded English).
    key_office_kit::proof::configure(&settings);
    // macOS's own spell checker for the languages Key ships no dictionary for.
    crate::spell::install();
    let commands = std::thread::Builder::new().name("key-docx-commands".into()).spawn(move || {
        let mut core = Core::new(snaps, renderer, sink.clone());
        // Crash recovery copies (engine `recovery`), when Key gives them a folder.
        core.set_recovery_dir(settings.recovery_dir);
        core.set_identity(settings.author, settings.app_name);
        loop {
            match rx.recv_timeout(std::time::Duration::from_millis(400)) {
                Ok(Msg::Request(env, bin)) => {
                    // Opening goes to an opener thread while the host takes requests (the
                    // queue's sender is there); once it is closing, it runs here.
                    let opener = if opens_file(&env.command) { queue.lock().ok().and_then(|q| q.clone()) } else { None };
                    if let Some(back) = opener {
                        open_elsewhere(&core, env, bin, back, &sink);
                    } else if let Some(result) = core.request(env.id, &env.command, &env.args, &bin) {
                        // `doc.autosave` answers from its worker, later.
                        sink.send(encode_response(env.id, result));
                    }
                }
                Ok(Msg::Opened { id, command, result }) => {
                    let result = core.finish_open(&command, result);
                    sink.send(encode_response(id, result));
                }
                Err(mpsc::RecvTimeoutError::Timeout) => core.idle(),
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
            }
            core.flush_events();
        }
        core.finish();
    });
    Arc::new(Docx { tx, commands: std::sync::Mutex::new(commands.ok()) })
}

/// Dropped without `close` (a router let go of): the command thread still ends, once the queue
/// is drained, as it did when it held no sender of its own.
impl Drop for Docx {
    fn drop(&mut self) {
        if let Ok(mut tx) = self.tx.lock() {
            tx.take();
        }
    }
}

/// Runs [`prepare_open`] for request `env` on an opener thread, which sends the ready document
/// back to the command thread through `back` (and then lets go of it).
fn open_elsewhere(core: &Core, env: Envelope, bin: Vec<u8>, back: mpsc::Sender<Msg>, sink: &Arc<dyn Sink>) {
    let (id, command) = (env.id, env.command.clone());
    let ctx = core.open_context();
    let spawned = std::thread::Builder::new().name("key-docx-open".into()).spawn(move || {
        let t0 = std::time::Instant::now();
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| prepare_open(&ctx, &env.command, &env.args, &bin)))
            .unwrap_or_else(|p| Err(panicked(&env.command, p.as_ref())))
            .map(Box::new);
        if std::env::var_os("KEY_DOCX_TRACE").is_some() {
            eprintln!("{} (opener thread): {:?}", env.command, t0.elapsed());
        }
        let _ = back.send(Msg::Opened { id, command: env.command, result });
    });
    if let Err(e) = spawned {
        sink.send(encode_response(id, Err(format!("{command}: the opener thread did not start: {e}"))));
    }
}

/// What a panic in `command` answers.
fn panicked(command: &str, p: &(dyn std::any::Any + Send)) -> String {
    let msg = p.downcast_ref::<&str>().map(|s| s.to_string()).or_else(|| p.downcast_ref::<String>().cloned()).unwrap_or_default();
    log::error!("{command} panicked: {msg}");
    format!("{command} failed inside the editor: {msg}")
}

impl Backend for Docx {
    fn kind(&self) -> &'static str {
        KIND
    }
    fn extensions(&self) -> &'static [&'static str] {
        EXTENSIONS
    }
    fn submit(&self, env: Envelope, bin: Vec<u8>) -> bool {
        self.tx.lock().ok().and_then(|tx| tx.as_ref().map(|tx| tx.send(Msg::Request(env, bin)).is_ok())).unwrap_or(false)
    }
    /// Stops taking requests and lets the command thread finish (opens under way answered,
    /// autosaves under way written, recovery copies settled).
    fn close(&self) {
        if let Ok(mut tx) = self.tx.lock() {
            tx.take();
        }
        if let Some(t) = self.commands.lock().ok().and_then(|mut t| t.take()) {
            let _ = t.join();
        }
    }
    fn priorities(&self) -> Value {
        json!({"doc.open": "foreground", "doc.openBytes": "foreground", "doc.save": "foreground", "doc.export": "foreground"})
    }
}

/// The sessions and everything that runs on the command thread.
pub struct Core {
    pub docs: BTreeMap<DocId, DocEntry>,
    pub snaps: Arc<Snapshots>,
    pub renderer: Arc<Renderer>,
    keys: crate::keys::Keys,
    sink: Arc<dyn Sink>,
    events: Vec<Value>,
    /// Where recovery copies go (`KEY_DOCX_RECOVERY_DIR`); none: no copies.
    recovery_dir: Option<std::path::PathBuf>,
    /// The embedding app's user (`KEY_DOCX_AUTHOR`): signs new comments and tracked changes.
    author: Option<String>,
    /// The embedding app's name (`KEY_DOCX_APP_NAME`): messages the engine words as "WordCraft" carry it.
    app_name: Option<String>,
    /// A session of its own that lists, opens and discards copies an earlier run left.
    probe: Option<Session>,
    /// The spelling provider's answers the documents were last proofed with ([`crate::spell::answered`]),
    /// when, and what that refresh cost.
    spelling_seen: u64,
    spelling_at: Option<std::time::Instant>,
    spelling_cost: std::time::Duration,
    /// The background autosave writer (`doc.autosave`), started with the first autosave.
    saver: Option<(mpsc::Sender<Box<SaveJob>>, std::thread::JoinHandle<()>)>,
}

/// What `doc.autosave` hands its writer: everything the write needs, taken on the command thread.
struct SaveJob {
    id: u64,
    path: String,
    doc: wordcraft_doc::Document,
    password: Option<String>,
    opts: wordcraft_engine::io::ExportOptions,
    /// Word's sources part to put back, and whether the sources / citation style changed.
    kept: Option<(crate::package::KeptSources, bool, bool)>,
    revision: u64,
    expect: Option<(i64, u64)>,
}

/// Formats an autosave writes (the engine's full-fidelity ones).
const AUTOSAVE_FORMATS: [&str; 6] = ["docx", "docm", "dotx", "dotm", "odt", "rtf"];

/// A file's modification time in whole milliseconds (as Key compares it) and size.
pub fn file_stamp(path: &std::path::Path) -> Option<(i64, u64)> {
    let meta = std::fs::metadata(path).ok()?;
    let mtime = meta.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as i64;
    Some((mtime, meta.len()))
}

/// The writer's half of `doc.autosave`: encode, put Word's sources back, check the file is still
/// the one Key saw, write atomically.
fn write_autosave(job: &SaveJob) -> Result<Value, String> {
    let mut bytes = wordcraft_engine::io::save_bytes_with(&job.path, &job.doc, job.password.as_deref(), &job.opts)?;
    if is_word_package(&job.path)
        && let Some(b) = finish_package(&bytes, &job.doc, job.kept.as_ref().map(|(k, sources, style)| (k, *sources, *style)))
    {
        bytes = b;
    }
    if round_trips(&job.path)
        && job.password.is_none()
        && let Some(b) = crate::package::zotero_reference_marks(&job.path, &bytes)
    {
        bytes = b;
    }
    let target = std::path::Path::new(&job.path);
    if let Some((mtime, size)) = job.expect {
        match file_stamp(target) {
            None => return Err(format!("MISSING_ON_DISK: {} is not there any more", job.path)),
            Some((m, z)) if m != mtime || z != size => return Err(format!("CHANGED_ON_DISK: {} was changed by another app", job.path)),
            Some(_) => {}
        }
    }
    wordcraft_engine::io::write_file(&job.path, &bytes)?;
    let (mtime, size) = file_stamp(target).ok_or_else(|| format!("{}: saved, but it can't be read back", job.path))?;
    Ok(json!({"saved": true, "path": job.path, "revision": job.revision, "mtime": mtime, "size": size}))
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
pub fn open_error(e: String) -> String {
    if wordcraft_engine::io::wrong_password(&e) {
        format!("PASSWORD_WRONG: {e}")
    } else if wordcraft_engine::io::needs_password(&e) {
        format!("PASSWORD_REQUIRED: {e}")
    } else {
        e
    }
}

/// Recovery copies for `s` in `dir`, when there is one.
fn with_recovery(dir: Option<&std::path::PathBuf>, s: &mut Session) {
    if let Some(dir) = dir
        && let Err(e) = s.enable_recovery(dir.clone(), Arc::new(|| {}))
    {
        log::warn!("recovery: {e}");
    }
}

/// The embedding app's user signs the session's new comments and tracked changes.
fn set_author(s: &mut Session, author: Option<&str>) {
    if let Some(name) = author {
        let _ = s.run("file.setAuthor", &json!({"name": name}));
    }
}

/// What opening a document needs from [`Core`], taken on the command thread.
struct OpenContext {
    recovery_dir: Option<std::path::PathBuf>,
    author: Option<String>,
}

/// A document [`prepare_open`] read, parsed and laid out: ready to become an entry.
struct Opened {
    s: Session,
    format: String,
    kept: Option<(crate::package::KeptSources, Vec<wordcraft_doc::Source>, Option<String>)>,
    roundtrip: Option<crate::roundtrip::RoundTrip>,
}

/// `doc.open`/`doc.openBytes` up to the entry: reads the file, moves EndNote's field data and
/// keeps Word's sources part (`package`), opens it in a session of its own, sets up its recovery
/// copy, author and proofing, and lays it out, so adding it on the command thread is quick. Needs
/// nothing of [`Core`], so it runs on an opener thread while the command thread goes on.
fn prepare_open(ctx: &OpenContext, command: &str, a: &Value, bin: &[u8]) -> Result<Opened, String> {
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
    // EndNote's field data moves into its field codes, where the engine keeps it, and Word's
    // sources part is kept for saving back.
    let mut kept = None;
    let mut long_tags = None;
    let mut endnote = None;
    let mut field_codes = None;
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
            let prepared = crate::package::prepare(bytes);
            if let Some(b) = prepared.bytes {
                params["data"] = json!(base64::engine::general_purpose::STANDARD.encode(b));
            }
            long_tags = prepared.long_tags;
            endnote = prepared.endnote;
            field_codes = prepared.field_codes;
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
    // Long content control tags (Mendeley Cite's): the engine keeps placeholders, the document
    // the tags (see `package`).
    if let Some(t) = long_tags {
        s.doc.passthrough.insert(crate::package::LONG_TAGS.into(), std::sync::Arc::new(t.into_bytes()));
    }
    // EndNote fields whose data was inlined: put back as they were on every save.
    if let Some(t) = endnote {
        s.doc.passthrough.insert(crate::package::ENDNOTE_DATA.into(), std::sync::Arc::new(t.into_bytes()));
    }
    // Citation field codes the engine would space otherwise: put back as the file had them.
    if let Some(t) = field_codes {
        s.doc.passthrough.insert(crate::package::FIELD_CODES.into(), std::sync::Arc::new(t.into_bytes()));
    }
    let roundtrip = open_round_trip(&mut s, &name, a);
    s.dirty = false;
    with_recovery(ctx.recovery_dir.as_ref(), &mut s);
    let kept = kept.map(|k| (k, s.doc.sources.clone(), s.doc.settings.bib_style.clone()));
    // What `Core::add` does before the entry exists, then the layout its first patch needs.
    set_author(&mut s, ctx.author.as_deref());
    crate::spell::prepare(&mut s);
    s.layout();
    Ok(Opened { s, format: ext_of(&name), kept, roundtrip })
}

impl Core {
    pub fn new(snaps: Arc<Snapshots>, renderer: Arc<Renderer>, sink: Arc<dyn Sink>) -> Core {
        Core {
            docs: BTreeMap::new(),
            snaps,
            renderer,
            keys: Default::default(),
            sink,
            events: Vec::new(),
            recovery_dir: None,
            author: None,
            app_name: None,
            probe: None,
            spelling_seen: 0,
            spelling_at: None,
            spelling_cost: std::time::Duration::ZERO,
            saver: None,
        }
    }

    /// Turns crash recovery copies on (documents opened from now on), in `dir`.
    pub fn set_recovery_dir(&mut self, dir: Option<std::path::PathBuf>) {
        self.recovery_dir = dir;
    }

    fn with_recovery(&self, s: &mut Session) {
        with_recovery(self.recovery_dir.as_ref(), s);
    }

    /// One request: `None` when the answer comes later (`doc.autosave`, from its writer).
    /// Recovery copies are kept up after each request for a document (cheap when none is due).
    pub fn request(&mut self, id: u64, command: &str, args: &Value, bin: &[u8]) -> Option<Result<Reply, String>> {
        let out = if command == "doc.autosave" {
            match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| self.autosave(id, args))) {
                Ok(r) => r,
                Err(_) => Some(Err("doc.autosave failed inside the editor".into())),
            }
        } else {
            Some(self.dispatch_safe(command, args, bin))
        };
        if let Some(e) = args.get("doc").and_then(Value::as_u64).and_then(|d| self.docs.get_mut(&d)) {
            e.s.recovery_tick();
        }
        self.recovery_events();
        out
    }

    /// `doc.recovery {doc, id}` for each document whose recovery copy is now kept in another
    /// record (its first copy, or none once it is saved): a host app that restarts the host
    /// reopens that document's own copy.
    fn recovery_events(&mut self) {
        for e in self.docs.values_mut() {
            let id = e.s.recovery_id();
            if id != e.recovery_sent.as_deref() {
                e.recovery_sent = id.map(str::to_string);
                self.events.push(json!({"event": "doc.recovery", "doc": e.id, "id": e.recovery_sent}));
            }
        }
    }

    /// `doc.autosave`: see docs/key/host-protocol.md. Takes the copy here, writes it on the
    /// writer thread, which answers request `id`.
    fn autosave(&mut self, id: u64, a: &Value) -> Option<Result<Reply, String>> {
        let job = match self.autosave_job(id, a) {
            Ok(Some(job)) => job,
            Ok(None) => return Some(Ok(Reply::json(json!({"saved": false})))),
            Err(e) => return Some(Err(e)),
        };
        if self.saver.is_none() {
            let (tx, rx) = mpsc::channel::<Box<SaveJob>>();
            let sink = self.sink.clone();
            let thread = std::thread::Builder::new().name("key-docx-autosave".into()).spawn(move || {
                while let Ok(job) = rx.recv() {
                    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| write_autosave(&job)))
                        .unwrap_or_else(|_| Err("the autosave failed inside the editor".into()));
                    sink.send(encode_response(job.id, r.map(Reply::json)));
                }
            });
            match thread {
                Ok(t) => self.saver = Some((tx, t)),
                Err(e) => return Some(Err(e.to_string())),
            }
        }
        let sent = self.saver.as_ref().map(|(tx, _)| tx.send(Box::new(job)));
        match sent {
            Some(Ok(())) => None,
            Some(Err(mpsc::SendError(job))) => Some(write_autosave(&job).map(Reply::json)),
            None => Some(Err("the autosave writer is not running".into())),
        }
    }

    fn autosave_job(&mut self, id: u64, a: &Value) -> Result<Option<SaveJob>, String> {
        let e = self.entry(a)?;
        let own = e.s.path.as_ref().map(|p| p.to_string_lossy().to_string());
        let path = arg_str(a, "path").map(str::to_string).or_else(|| own.clone()).ok_or("no path to save to: pass `path`")?;
        if !e.s.dirty && own.as_deref() == Some(path.as_str()) {
            return Ok(None);
        }
        let ext = ext_of(&path);
        if !AUTOSAVE_FORMATS.contains(&ext.as_str()) {
            return Err(format!("AUTOSAVE_UNSUPPORTED: .{ext} files are saved with doc.save"));
        }
        let expect = a.get("expect").filter(|x| !x.is_null()).map(|x| {
            (x.get("mtime").and_then(Value::as_f64).unwrap_or(-1.0).floor() as i64, x.get("size").and_then(Value::as_u64).unwrap_or(u64::MAX))
        });
        // As `file.save` does: Word's save stamps, then the copy without headers just made empty.
        e.s.stamp_save();
        let mut doc = wordcraft_engine::cmd::insert::saved_copy(&e.s).unwrap_or_else(|| e.s.doc.clone());
        // Round-trip documents: the citations go back to their manager's format.
        if let Some(rt) = e.roundtrip.as_ref().filter(|_| round_trips(&path)) {
            doc = rt.write_back(&doc);
        }
        let opts = wordcraft_engine::cmd::file::export_options(&e.s, &json!({}));
        let kept = e.kept_sources.as_ref().map(|(k, sources, style)| (k.clone(), doc.sources != *sources, doc.settings.bib_style != *style));
        Ok(Some(SaveJob { id, path, doc, password: e.s.password.as_ref().map(|p| p.as_str().to_string()), opts, kept, revision: e.s.rev(), expect }))
    }

    /// Before the process exits: autosaves under way are written, and each document's recovery
    /// copy is settled (saved documents' go; unsaved ones keep theirs for the next run).
    pub fn finish(&mut self) {
        if let Some((tx, thread)) = self.saver.take() {
            drop(tx);
            let _ = thread.join();
        }
        for e in self.docs.values_mut() {
            e.s.finish_recovery();
        }
        if let Some(p) = &mut self.probe {
            p.finish_recovery();
        }
    }

    /// The session that answers for copies an earlier run left, once its scan is done.
    fn probe(&mut self) -> Result<&mut Session, String> {
        if self.recovery_dir.is_none() {
            return Err("recovery is off (no KEY_DOCX_RECOVERY_DIR)".into());
        }
        if self.probe.is_none() {
            let mut s = Session::new(wordcraft_engine::blank_document(&wordcraft_geom::Region::default()));
            self.with_recovery(&mut s);
            s.reset_history();
            s.dirty = false;
            self.probe = Some(s);
        }
        let p = self.probe.as_mut().ok_or("recovery is unavailable")?;
        settle_recovery(p)?;
        Ok(p)
    }

    /// Work left for a quiet moment: word counts behind the document. Sent as `doc.patch` events.
    pub fn idle(&mut self) {
        self.renderer.idle();
        self.refresh_spelling();
        let snaps = self.snaps.clone();
        // A word added or ignored elsewhere (a deck, another document): marks made again.
        for e in self.docs.values_mut() {
            if e.pointer.active() {
                continue;
            }
            let r =
                std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| crate::spell::refresh_dictionary(e).then(|| e.patch(&snaps, false, false))));
            if let Ok(Some(patch)) = r {
                self.events.push(json!({"event": "doc.patch", "patch": to_json(&patch)}));
            }
        }
        for e in self.docs.values_mut() {
            e.s.recovery_tick();
        }
        self.recovery_events();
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

    /// Once the spelling provider has new answers: the paragraphs that waited for them are laid
    /// out again through incremental layout (the others keep their layouts and pages) and their
    /// pages sent as `doc.patch` events: when the checker has caught up, else while it works
    /// through a long document every 2 s, or less often when a refresh costs more (at most 5 % of
    /// the time). A document being dragged in waits for the next tick.
    pub fn refresh_spelling(&mut self) {
        let answered = crate::spell::answered();
        let every = std::time::Duration::from_secs(2).max(self.spelling_cost * 20);
        let due = self.spelling_at.is_none_or(|t| t.elapsed() >= every);
        if answered == self.spelling_seen || !(crate::spell::caught_up() || due) {
            return;
        }
        let t0 = std::time::Instant::now();
        self.spelling_at = Some(t0);
        let snaps = self.snaps.clone();
        let mut all = true;
        for e in self.docs.values_mut() {
            if e.pointer.active() {
                all = false;
                continue;
            }
            let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                let t = std::time::Instant::now();
                if !e.s.refresh_proofing() {
                    return None;
                }
                e.s.layout();
                let laid = t.elapsed();
                // The status bar's count of proofing issues changes too.
                e.count_issues();
                let counted = t.elapsed();
                let patch = e.patch(&snaps, false, false);
                if std::env::var_os("KEY_DOCX_TRACE").is_some() {
                    eprintln!(
                        "spelling refresh of {}: layout {laid:?} (incremental: {}), count {:?}, patch {:?}",
                        e.id,
                        e.s.layout_was_incremental(),
                        counted - laid,
                        t.elapsed() - counted
                    );
                }
                Some(patch)
            }));
            if let Ok(Some(patch)) = r {
                self.events.push(json!({"event": "doc.patch", "patch": to_json(&patch)}));
            }
        }
        if all {
            self.spelling_seen = answered;
        }
        self.spelling_cost = t0.elapsed();
        if std::env::var_os("KEY_DOCX_TRACE").is_some() {
            eprintln!("spelling refresh: {:?}", self.spelling_cost);
        }
    }

    pub fn flush_events(&mut self) {
        for e in std::mem::take(&mut self.events) {
            self.sink.send(encode_event(&e));
        }
    }

    /// Runs a request; a panic anywhere in it becomes an error answer.
    /// Who the embedding app's user is and what the app is called (blank values are ignored).
    pub fn set_identity(&mut self, author: Option<String>, app_name: Option<String>) {
        let clean = |v: Option<String>| v.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
        self.author = clean(author);
        self.app_name = clean(app_name);
    }

    pub fn dispatch_safe(&mut self, command: &str, args: &Value, bin: &[u8]) -> Result<Reply, String> {
        let t0 = std::time::Instant::now();
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| self.dispatch(command, args, bin)));
        if std::env::var_os("KEY_DOCX_TRACE").is_some() {
            eprintln!("{command}: {:?}", t0.elapsed());
        }
        match r {
            Ok(r) => r.map_err(|e| self.branded(&e)),
            Err(p) => Err(self.branded(&panicked(command, p.as_ref()))),
        }
    }

    /// What opening a document needs from the command thread (`prepare_open`).
    fn open_context(&self) -> OpenContext {
        OpenContext { recovery_dir: self.recovery_dir.clone(), author: self.author.clone() }
    }

    /// The command thread's half of `doc.open`/`doc.openBytes`: the document an opener thread
    /// made ready becomes an entry, with its first patch (its layout is already made).
    fn finish_open(&mut self, command: &str, prepared: Result<Box<Opened>, String>) -> Result<Reply, String> {
        let r = prepared
            .and_then(|o| std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| self.add_opened(*o))).map_err(|p| panicked(command, p.as_ref())));
        self.recovery_events();
        r.map(Reply::json).map_err(|e| self.branded(&e))
    }

    fn add_opened(&mut self, o: Opened) -> Value {
        let Opened { s, format, kept, roundtrip } = o;
        let v = self.add_ready(s, &format);
        if let Some(e) = v["doc"].as_u64().and_then(|id| self.docs.get_mut(&id)) {
            e.kept_sources = kept;
            e.roundtrip = roundtrip;
        }
        v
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
        let mut s = s;
        set_author(&mut s, self.author.as_deref());
        crate::spell::prepare(&mut s);
        self.add_ready(s, format)
    }

    /// As [`Core::add`], for a session that has its author and proofing set up already.
    fn add_ready(&mut self, s: Session, format: &str) -> Value {
        // From the process's allocator: unique across the engines.
        let id = self.renderer.ids().alloc(KIND);
        let mut e = DocEntry::prepared(id, s, format);
        let patch = e.patch(&self.snaps, true, false);
        let v = opened(&e, &patch);
        self.docs.insert(id, e);
        v
    }

    /// Documents a command opened beside entry `doc`'s own (Mailings › Envelopes / Labels › New
    /// Document, Finish & Merge › Edit Individual Documents, Compare / Combine into a new
    /// document, File › New or Open run as engine commands): each becomes an entry of its own,
    /// and the entry's own document (`home`, active when the command started) is active again
    /// with its undo history, so a tab never swaps its document for another. The new entries'
    /// ids, for `{kind: "openDocument", doc}` requests: the UI opens each in a tab of its own.
    fn split_new_documents(&mut self, doc: DocId, home: u64) -> Vec<DocId> {
        let Some(e) = self.docs.get_mut(&doc) else { return Vec::new() };
        // A command that replaced or closed the document leaves the one it made in its place.
        let keep = if e.s.is_open(home) { home } else { e.s.document_id() };
        let others: Vec<u64> = e.s.documents().iter().map(|d| d.id).filter(|id| *id != keep).collect();
        if others.is_empty() {
            return Vec::new();
        }
        let mut taken = Vec::new();
        for id in others {
            if e.s.switch_document(id).is_err() {
                continue;
            }
            taken.push((e.s.doc.clone(), e.s.path.clone(), e.s.file_name.clone()));
            let _ = e.s.switch_document(keep);
            let _ = e.s.close_document(id);
        }
        let _ = e.s.switch_document(keep);
        let mut made = Vec::new();
        for (d, path, file_name) in taken {
            let mut s = Session::new(d);
            let format = path.as_ref().map(|p| ext_of(&p.to_string_lossy())).unwrap_or_else(|| "docx".into());
            s.path = path;
            s.file_name = file_name;
            s.reset_history();
            // Made by a command, never saved: unsaved work (Key saves it as a new document).
            s.dirty = true;
            self.with_recovery(&mut s);
            if let Some(id) = self.add(s, &format)["doc"].as_u64() {
                made.push(id);
            }
        }
        made
    }

    /// The entry's patch, with an `openDocument` request for each document a command split off.
    fn patch_opening(&mut self, a: &Value, made: &[DocId]) -> Result<Patch, String> {
        let mut patch = self.patch_of(a, false, true)?;
        if !made.is_empty() {
            let requests = made.iter().map(|id| {
                let title = self.docs.get(id).map(DocEntry::title);
                json!({"kind": "openDocument", "doc": id, "title": title})
            });
            patch.ui_requests.get_or_insert_with(Vec::new).extend(requests);
        }
        Ok(patch)
    }

    pub fn dispatch(&mut self, command: &str, a: &Value, bin: &[u8]) -> Result<Reply, String> {
        let j = |v: Value| Ok(Reply::json(v));
        // Vim: a change's insert ends at anything but typing; its typing joins the change's step.
        if crate::vim::ends_insert(command, a)
            && let Ok(e) = self.entry(a)
        {
            crate::vim::end_insert(&mut e.s, &mut e.vim_insert);
        }
        match command {
            "hello" => j(json!({"version": env!("CARGO_PKG_VERSION"), "engine": format!("wordcraft-engine {}", env!("CARGO_PKG_VERSION"))})),
            "commands.list" => j(commands_list()),
            "doc.new" => {
                let mut s = new_session(arg_str(a, "template"))?;
                self.with_recovery(&mut s);
                j(self.add(s, "docx"))
            }
            // In the host these run on an opener thread (`start`); called here, they open in place.
            "doc.open" | "doc.openBytes" => {
                let o = prepare_open(&self.open_context(), command, a, bin)?;
                j(self.add_opened(o))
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
                    finish_word_save(e, std::path::Path::new(&path))?;
                } else if round_trips(&path) {
                    finish_open_document_save(e, std::path::Path::new(&path))?;
                }
                let patch = self.patch_of(a, false, false)?;
                j(json!({"path": path, "patch": patch}))
            }
            "doc.export" => {
                let e = self.entry(a)?;
                let format = arg_str(a, "format").unwrap_or("docx").trim_start_matches('.').to_ascii_lowercase();
                let pw = e.s.password.as_ref().map(|p| p.as_str().to_string());
                let word = is_word_package(&format!(".{format}"));
                let converted = if round_trips(&format!(".{format}")) { exported_citations(e, a)? } else { None };
                let doc = converted.as_ref().unwrap_or(&e.s.doc);
                let mut bytes = wordcraft_engine::io::save_bytes_with(&format!("document.{format}"), doc, pw.as_deref(), &Default::default())?;
                if word && let Some(b) = restored_sources_for(e, doc, &bytes) {
                    bytes = b;
                } else if !word
                    && pw.is_none()
                    && round_trips(&format!(".{format}"))
                    && let Some(b) = crate::package::zotero_reference_marks(&format!("document.{format}"), &bytes)
                {
                    bytes = b;
                }
                Ok(Reply::with_bytes(json!({"bytes": bytes.len()}), bytes))
            }
            "doc.close" => {
                let id = arg_doc(a)?;
                // Closing lets its unsaved changes go (Key saves first): its recovery copy too.
                if let Some(e) = self.docs.get_mut(&id) {
                    e.s.discard_recovery_copy();
                    e.s.finish_recovery();
                }
                self.docs.remove(&id);
                self.renderer.forget(id);
                j(json!({}))
            }
            "doc.state" => j(to_json(&self.patch_of(a, true, false)?)),
            // A document the host already has open (one a command split off): what `doc.open`
            // answers, for the editor that shows it.
            "doc.attach" => {
                let snaps = self.snaps.clone();
                let e = self.entry(a)?;
                let patch = e.patch(&snaps, true, false);
                j(opened(e, &patch))
            }
            // What a new document would be called: its title property, else its first line.
            "doc.nameHint" => {
                let e = self.entry(a)?;
                j(json!({"name": crate::extract::name_hint(&e.s.doc)}))
            }
            "doc.markSaved" => {
                let revision = a.get("revision").and_then(Value::as_u64).ok_or("`revision` is required")?;
                let e = self.entry(a)?;
                if e.s.rev() == revision {
                    e.s.dirty = false;
                }
                if let Some(path) = arg_str(a, "path").filter(|p| !p.is_empty()) {
                    let path = std::path::PathBuf::from(path);
                    if e.s.path.as_ref() != Some(&path) {
                        e.format = ext_of(&path.to_string_lossy());
                        e.s.file_name = None;
                        e.s.path = Some(path);
                    }
                }
                let patch = self.patch_of(a, false, false)?;
                j(json!({"patch": patch}))
            }
            "doc.recoverable" => {
                let p = self.probe()?;
                p.run("file.recover", &json!({"refresh": true})).map_err(|e| e.to_string())?;
                settle_recovery(p)?;
                j(to_json(&p.recovery_documents()))
            }
            "doc.discardRecovered" => {
                let id = arg_str(a, "id").ok_or("`id` is required")?.to_string();
                let p = self.probe()?;
                p.run("file.recover", &json!({"discard": id})).map_err(|e| e.to_string())?;
                settle_recovery(p)?;
                j(json!({}))
            }
            "doc.openRecovered" => {
                let id = arg_str(a, "id").ok_or("`id` is required")?.to_string();
                let p = self.probe()?;
                let info = p.recovery_documents().into_iter().find(|d| d.id == id).ok_or("no such recovery copy")?;
                p.run("file.recover", &json!({"restore": id})).map_err(|e| e.to_string())?;
                // The copy loads on the recovery worker and replaces the probe's blank document.
                let end = std::time::Instant::now() + std::time::Duration::from_secs(60);
                while !p.dirty {
                    p.recovery_tick();
                    if let Some(e) = p.recovery_error().filter(|_| !p.recovery_busy()) {
                        return Err(e.to_string());
                    }
                    if std::time::Instant::now() > end {
                        return Err("the recovery copy did not load".into());
                    }
                    std::thread::sleep(std::time::Duration::from_millis(5));
                }
                let mut s = self.probe.take().ok_or("recovery is unavailable")?;
                // Saving goes back to the file it came from.
                let format = info.path.as_deref().map(ext_of).unwrap_or_else(|| "docx".into());
                if let Some(path) = &info.path {
                    s.path = Some(std::path::PathBuf::from(path));
                } else {
                    s.file_name = Some(info.name.clone());
                }
                s.dirty = true;
                let mut v = self.add(s, &format);
                v["recovered"] = to_json(&info);
                j(v)
            }
            // The proofing commands both editors answer alike (languages, Key's user dictionary).
            c if c.starts_with("proof.") => match key_office_kit::proof::command(c, a) {
                Some(r) => j(r?),
                None => Err(format!("`{c}` is not a proofing command")),
            },
            "cmd.run" => {
                let id = arg_str(a, "id").ok_or("`id` is required")?.to_string();
                let params = a.get("params").cloned().filter(|p| !p.is_null()).unwrap_or_else(|| json!({}));
                let doc = arg_doc(a)?;
                let e = self.entry(a)?;
                e.preview = None;
                let home = e.s.document_id();
                let value = match host_command(e, &id, &params)? {
                    Some(v) => v,
                    None => {
                        let v = e.s.run(&id, &params);
                        // Even a failed command may have opened a document.
                        let made = self.split_new_documents(doc, home);
                        let v = v.map_err(|e| e.to_string())?;
                        let e = self.entry(a)?;
                        after_engine_save(e, &id)?;
                        return j(json!({"value": v, "patch": self.patch_opening(a, &made)?}));
                    }
                };
                let patch = self.patch_of(a, false, true)?;
                j(json!({"value": value, "patch": patch}))
            }
            "cmd.runSteps" => {
                let steps: Vec<Value> = a.get("commands").and_then(Value::as_array).cloned().unwrap_or_default();
                if steps.len() > 1000 {
                    return Err("too many steps".into());
                }
                let doc = arg_doc(a)?;
                let e = self.entry(a)?;
                e.preview = None;
                let snapshot = e.s.edit_snapshot();
                let home = e.s.document_id();
                let mut values = Vec::new();
                let mut made = Vec::new();
                for (i, step) in steps.iter().enumerate() {
                    let id = arg_str(step, "id").ok_or("each step needs an `id`")?;
                    let params = step.get("params").cloned().filter(|p| !p.is_null()).unwrap_or_else(|| json!({}));
                    let e = self.entry(a)?;
                    if i > 0 {
                        e.s.join_next_undo();
                    }
                    let r = e.s.run(id, &params);
                    // Each step runs in the entry's own document.
                    made.extend(self.split_new_documents(doc, home));
                    let e = self.entry(a)?;
                    match r {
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
                let patch = self.patch_opening(a, &made)?;
                j(json!({"values": values, "patch": patch}))
            }
            "cmd.states" => {
                let ids: Vec<String> = a.get("ids").and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or_default();
                let e = self.entry(a)?;
                let mut st = crate::states::some(&mut e.s, &ids);
                for (id, v) in e.host_states() {
                    if ids.contains(&id) {
                        st.insert(id, v);
                    }
                }
                j(to_json(&st))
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
            "input.key" => self.input_key(a),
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
            // Every section's text by anchor, as `--extract` gives the index (PPTX's `query.text`).
            "query.text" => {
                let e = self.entry(a)?;
                let stem = e.s.path.as_ref().and_then(|p| p.file_stem()).map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| e.title());
                j(crate::extract::extract(&e.s.doc, &stem))
            }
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
            // Key's Vim layer (vim.rs): the lines around the caret, and one command's edit.
            "vim.text" => {
                let e = self.entry(a)?;
                j(crate::vim::text(&mut e.s, a))
            }
            "vim.edit" => {
                let e = self.entry(a)?;
                e.preview = None;
                let mark = e.s.undo_mark();
                let mut r = crate::vim::edit(&mut e.s, a)?;
                if a.get("insert").and_then(Value::as_bool) == Some(true) && e.s.undo_mark() > mark {
                    e.vim_insert = Some(crate::vim::InsertMark(mark));
                }
                r["patch"] = to_json(&self.patch_of(a, false, true)?);
                j(r)
            }
            // What Key's Word and LibreOffice add-ins insert: needs no open document.
            "cite.zoteroField" => j(crate::roundtrip::zotero_field_command(a)?),
            "cite.field" => j(crate::roundtrip::citation_field_command(a)?),
            "cite.read" => j(crate::roundtrip::citation_read_command(a)?),
            c if c.starts_with("cite.") => {
                let snaps = self.snaps.clone();
                let e = self.entry(a)?;
                j(crate::cite::dispatch(e, &snaps, c, a)?)
            }
            other => Err(format!("unknown command `{other}`")),
        }
    }

    fn input_key(&mut self, a: &Value) -> Result<Reply, String> {
        let key = arg_str(a, "key").unwrap_or("").to_string();
        let code = arg_str(a, "code").unwrap_or("").to_string();
        let m = mods(a);
        let id = arg_doc(a)?;
        let e = self.docs.get_mut(&id).ok_or("no such document")?;
        e.preview = None;
        // Enter and Esc leave crop mode, keeping the crop.
        if e.pointer.crop.is_some() && matches!(key.as_str(), "Enter" | "Escape") && !m.shift && !m.alt && !m.ctrl && !m.meta {
            e.pointer.crop = None;
            e.pointer.crop_frame = None;
            let patch = self.patch_of(a, false, false)?;
            return Ok(Reply::json(json!({"handled": true, "command": "picture.cropMode", "patch": patch})));
        }
        let home = e.s.document_id();
        let o = crate::keys::handle(&mut self.keys, &mut e.s, &key, &code, m);
        // A key that ran a command making a document (⌘N…) opens it beside this one.
        let made = self.split_new_documents(id, home);
        let e = self.docs.get_mut(&id).ok_or("no such document")?;
        if let Some(c) = o.command.as_deref() {
            after_engine_save(e, c)?;
        }
        let clipboard = o.clipboard.map(|_| clipboard_of(&e.s));
        let patch = self.patch_opening(a, &made)?;
        let mut r = json!({"handled": o.handled, "patch": patch});
        if let Some(c) = o.command {
            r["command"] = json!(c);
        }
        if let Some(c) = clipboard {
            r["clipboard"] = c;
        }
        Ok(Reply::json(r))
    }

    fn pointer(&mut self, command: &str, a: &Value) -> Result<Reply, String> {
        let page = a.get("page").and_then(Value::as_u64).ok_or("`page` is required")? as usize;
        let (x, y) = (arg_f32(a, "x")?, arg_f32(a, "y")?);
        let m = mods(a);
        let e = self.entry(a)?;
        e.preview = None;
        let rev_before = (e.s.rev(), e.s.sel.clone(), e.pointer.live, e.pointer.table_live.clone(), e.pointer.crop_frame, e.pointer.crop.clone());
        let (changed, o) = match command {
            "pointer.down" => {
                let clicks = a.get("clicks").and_then(Value::as_u64).unwrap_or(1) as u32;
                let button = a.get("button").and_then(Value::as_u64).unwrap_or(0) as u8;
                (true, crate::pointer::down(&mut e.s, &mut e.pointer, page, x, y, clicks, button, m))
            }
            "pointer.move" => {
                let buttons = a.get("buttons").and_then(Value::as_u64).unwrap_or(0) as u32;
                let (changed, mut o) = crate::pointer::moved(&mut e.s, &mut e.pointer, page, x, y, m, buttons);
                // Notes, tracked changes, comments, fields and other managers' citations.
                if buttons == 0 && !e.pointer.active() {
                    let link = o.hover.clone().filter(|h| h.kind == "link" || h.kind == "citation");
                    if let Some(h) = crate::hover::at(e, page, x, y, link.as_ref()) {
                        o.hover = Some(h);
                    }
                }
                (changed, o)
            }
            _ => (true, crate::pointer::up(&mut e.s, &mut e.pointer, page, x, y, m)),
        };
        let changed = changed
            || rev_before != (e.s.rev(), e.s.sel.clone(), e.pointer.live, e.pointer.table_live.clone(), e.pointer.crop_frame, e.pointer.crop.clone());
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
        if !o.handles.is_empty() {
            r["handles"] = to_json(&o.handles);
        }
        Ok(Reply::json(r))
    }
}

/// Another manager's citations in a Word file just opened are Key's for the session, and go back
/// to its format on every save (`roundTrip: false` keeps them as they are).
fn open_round_trip(s: &mut Session, name: &str, a: &Value) -> Option<crate::roundtrip::RoundTrip> {
    if !round_trips(name) || a.get("roundTrip").and_then(Value::as_bool) == Some(false) {
        return None;
    }
    let rt = crate::roundtrip::open(&mut s.doc)?;
    s.touch();
    s.reset_history();
    s.clamp_selection();
    Some(rt)
}

/// A Word copy's citations: as `citations` asks (zotero, word, plain, key), else as the document
/// saves them (round-trip documents in their manager's format). `None`: the document as it is.
fn exported_citations(e: &DocEntry, a: &Value) -> Result<Option<wordcraft_doc::Document>, String> {
    let citations = arg_str(a, "citations").or_else(|| a.get("params").and_then(|p| p.get("citations")).and_then(Value::as_str));
    Ok(match (citations, &e.roundtrip) {
        (Some(t), rt) => Some(crate::roundtrip::export(&e.s.doc, rt.as_ref(), t)?),
        (None, Some(rt)) => Some(rt.write_back(&e.s.doc)),
        _ => None,
    })
}

/// What `doc.open` answers for an entry: its `DocInfo` and the patch.
fn opened(e: &DocEntry, patch: &Patch) -> Value {
    let info = DocInfo {
        doc: e.id,
        title: e.title(),
        path: e.s.path.as_ref().map(|p| p.to_string_lossy().to_string()),
        format: e.format.clone(),
        read_only: e.read_only,
        pages: patch.pages.clone().unwrap_or_default(),
    };
    let mut v = to_json(&info);
    v["patch"] = to_json(patch);
    v
}

/// Commands the host runs itself through `cmd.run` (`HOST_COMMANDS`); `None` for engine ones.
fn host_command(e: &mut DocEntry, id: &str, params: &Value) -> Result<Option<Value>, String> {
    // Rich comments (R21): `markdown` on New Comment, Reply and Edit Comment; the list with each
    // comment's Markdown.
    if let Some(v) = crate::comments::run(&mut e.s, id, params)? {
        return Ok(Some(v));
    }
    Ok(Some(match id {
        "review.comments" => crate::query::comments(&mut e.s),
        "anchor.select" => crate::anchors::select(&mut e.s, params)?,
        "view.shownZoom" => {
            let pct = params.get("value").and_then(Value::as_f64).ok_or("`value` (percent) is required")? as f32;
            if !(1.0..=1000.0).contains(&pct) {
                return Err("zoom must be 1–1000%".into());
            }
            e.s.view.zoom = pct / 100.0;
            json!(null)
        }
        // Crop mode on the page (Picture Format › Crop): on for the selected unturned picture, or off.
        "picture.cropMode" => {
            let on = params.get("value").and_then(Value::as_bool).unwrap_or(e.pointer.crop.is_none());
            e.pointer.crop = if on {
                let layout = e.s.layout();
                Some(crate::crop::picture(&e.s, &layout)?.pos)
            } else {
                None
            };
            e.pointer.crop_frame = None;
            json!({"crop": e.pointer.crop.is_some()})
        }
        // Every match of the current search highlighted (the Navigation pane's search; Find's Reading Highlight).
        "find.highlight" => {
            let on = params.get("value").and_then(Value::as_bool).unwrap_or(!e.s.find.highlight);
            e.s.find.highlight = on;
            e.s.find.highlights = None;
            json!({"highlight": on})
        }
        _ => return crate::spell::host_command(e, id, params),
    }))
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
    crate::cite::leave_for_typing(s);
    s.run(id, &params).map_err(|e| e.to_string())?;
    Ok(())
}

/// Waits (bounded) until the session's recovery worker is ready and idle.
fn settle_recovery(s: &mut Session) -> Result<(), String> {
    let end = std::time::Instant::now() + std::time::Duration::from_secs(30);
    loop {
        s.recovery_tick();
        if s.recovery_ready() && !s.recovery_busy() {
            return Ok(());
        }
        if std::time::Instant::now() > end {
            return Err(s.recovery_error().unwrap_or("recovery did not answer").to_string());
        }
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
}

/// A Word package (.docx and its macro and template kinds).
fn is_word_package(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    [".docx", ".docm", ".dotx", ".dotm"].iter().any(|e| n.ends_with(e))
}

/// Files whose other managers' citations open in round-trip mode: Word packages, and
/// OpenDocument text (Zotero's reference marks, as LibreOffice and Key's LibreOffice add-in write them).
fn round_trips(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    is_word_package(&n) || [".odt", ".fodt"].iter().any(|e| n.ends_with(e))
}

/// A saved Word package with the document's original sources part put back (see
/// `package::restore_sources`), or `None` when nothing changes.
fn restored_sources(e: &DocEntry, saved: &[u8]) -> Option<Vec<u8>> {
    restored_sources_for(e, &e.s.doc, saved)
}

/// The same for a copy `doc` of the document (a round-trip save's, an export's).
fn restored_sources_for(e: &DocEntry, doc: &wordcraft_doc::Document, saved: &[u8]) -> Option<Vec<u8>> {
    let kept = e.kept_sources.as_ref().map(|(kept, sources, style)| (kept, doc.sources != *sources, doc.settings.bib_style != *style));
    finish_package(saved, doc, kept)
}

/// A Word package the engine saved `doc` as, as Key leaves it: Word's sources part put back
/// (`kept`, with whether the sources and the style changed) or, for sources Key wrote, their
/// content type fixed; long content control tags back in place of their placeholders (see
/// `package`). `None` when nothing changes.
fn finish_package(saved: &[u8], doc: &wordcraft_doc::Document, kept: Option<(&crate::package::KeptSources, bool, bool)>) -> Option<Vec<u8>> {
    let sources = match kept {
        Some((kept, edited, style)) => crate::package::restore_sources(saved, kept, edited, style),
        None if !doc.sources.is_empty() => crate::package::sources_content_type(saved),
        None => None,
    };
    let tags = doc.passthrough.get(crate::package::LONG_TAGS).and_then(|t| crate::package::restore_long_tags(sources.as_deref().unwrap_or(saved), t));
    let tags = tags.or(sources);
    let endnote = doc.passthrough.get(crate::package::ENDNOTE_DATA).and_then(|t| crate::package::restore_endnote_data(tags.as_deref().unwrap_or(saved), t));
    let endnote = endnote.or(tags);
    let codes = doc.passthrough.get(crate::package::FIELD_CODES).and_then(|t| crate::package::restore_field_codes(endnote.as_deref().unwrap_or(saved), t));
    codes.or(endnote)
}

/// After the engine saved OpenDocument text: a round-trip document's file is written again with
/// its citations as Zotero's reference marks.
fn finish_open_document_save(e: &mut DocEntry, path: &std::path::Path) -> Result<(), String> {
    let name = path.to_string_lossy().to_string();
    let bytes = match &e.roundtrip {
        Some(rt) => {
            let doc = wordcraft_engine::cmd::insert::saved_copy(&e.s).unwrap_or_else(|| e.s.doc.clone());
            let doc = rt.write_back(&doc);
            let opts = wordcraft_engine::cmd::file::export_options(&e.s, &json!({}));
            let bytes = wordcraft_engine::io::save_bytes_with(&name, &doc, None, &opts)?;
            crate::package::zotero_reference_marks(&name, &bytes).unwrap_or(bytes)
        }
        None if e.s.password.is_none() => {
            let saved = std::fs::read(path).map_err(|e| format!("{name}: {e}"))?;
            let Some(bytes) = crate::package::zotero_reference_marks(&name, &saved) else { return Ok(()) };
            bytes
        }
        None => return Ok(()),
    };
    std::fs::write(path, bytes).map_err(|e| format!("{name}: {e}"))
}

/// After the engine saved a Word package: a round-trip document's file is written again with its
/// citations in their manager's format; any other gets Word's sources part back.
fn finish_word_save(e: &mut DocEntry, path: &std::path::Path) -> Result<(), String> {
    let Some(rt) = &e.roundtrip else { return restore_sources_file(e, path) };
    let name = path.to_string_lossy().to_string();
    let doc = wordcraft_engine::cmd::insert::saved_copy(&e.s).unwrap_or_else(|| e.s.doc.clone());
    let doc = rt.write_back(&doc);
    let opts = wordcraft_engine::cmd::file::export_options(&e.s, &json!({}));
    let pw = e.s.password.as_ref().map(|p| p.as_str().to_string());
    let mut bytes = wordcraft_engine::io::save_bytes_with(&name, &doc, pw.as_deref(), &opts)?;
    if let Some(b) = restored_sources_for(e, &doc, &bytes) {
        bytes = b;
    }
    wordcraft_engine::io::write_file(&name, &bytes)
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
        finish_word_save(e, &path)?;
    }
    Ok(())
}

/// The same for a file just saved: rewritten in place (through a temporary file beside it).
fn restore_sources_file(e: &DocEntry, path: &std::path::Path) -> Result<(), String> {
    if e.kept_sources.is_none() && e.s.doc.sources.is_empty() && !e.s.doc.passthrough.contains_key(crate::package::LONG_TAGS)
        && !e.s.doc.passthrough.contains_key(crate::package::ENDNOTE_DATA)
        && !e.s.doc.passthrough.contains_key(crate::package::FIELD_CODES)
    {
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

impl Core {
    /// A message with the engine's name replaced by the embedding app's.
    fn branded(&self, message: &str) -> String {
        match &self.app_name {
            Some(name) if message.contains("WordCraft") => message.replace("WordCraft", name),
            _ => message.to_string(),
        }
    }
}

/// `doc.new`: a blank document, or one from a template, with no history and nothing unsaved.
fn new_session(template: Option<&str>) -> Result<Session, String> {
    let mut s = Session::new(wordcraft_engine::blank_document(&wordcraft_geom::Region::default()));
    if let Some(t) = template.filter(|t| !t.is_empty() && *t != "blank") {
        let first = s.document_id();
        s.run("file.new", &json!({"template": t})).map_err(|e| e.to_string())?;
        if s.document_id() != first {
            let _ = s.close_document(first);
        }
    }
    s.reset_history();
    s.dirty = false;
    Ok(s)
}

/// `commands.list`: the engine's registry (the comment commands' params with `markdown`), and the
/// host's own `view.shownZoom`.
fn commands_list() -> Value {
    let reg = wordcraft_engine::cmd::registry();
    let mut list: Vec<CommandInfo> = reg
        .all()
        .iter()
        .map(|s| CommandInfo {
            id: s.id.into(),
            label: s.label.into(),
            location: s.location.into(),
            shortcut: s.shortcut.into(),
            params: crate::comments::params_doc(s.id).unwrap_or(s.params).into(),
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
    to_json(&list)
}
