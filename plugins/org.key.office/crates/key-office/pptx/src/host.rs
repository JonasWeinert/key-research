//! The PPTX back-end's command thread: every request but `render.*` (the kit's router answers
//! those on the shared renderer) runs here in order, on the decks it owns. The protocol is the
//! DOCX back-end's where the two have the same thing (docs/office/host-protocol.md), plus slides.

use std::sync::Arc;

use deckcraft_engine::model::{Presentation, Rgba};
use deckcraft_engine::{DocState, Session};
use key_office_kit::DocId;
use key_office_kit::ipc::{Reply, Sink, encode_event, encode_response};
use key_office_kit::render::Renderer;
use serde_json::{Value, json};

use crate::doc::{DocEntry, Docs, KEEP_AUTOSAVED};
use crate::protocol::{CommandInfo, Modifiers, Patch};
use crate::render::Snaps;
use crate::save::{AUTOSAVE_FORMATS, Recovery, SaveJob, Saver, format_of};

/// The engine kind PPTX documents' ids are allocated under, and that `host.engines` names.
pub const KIND: &str = "pptx";
/// The files this back-end opens.
pub const EXTENSIONS: &[&str] = &["pptx", "potx", "ppsx", "pptm", "ppt", "pps", "pot", "deckcraft"];

fn arg_doc(a: &Value) -> Result<DocId, String> {
    a.get("doc").and_then(Value::as_u64).ok_or_else(|| "`doc` is required".into())
}

fn arg_str<'a>(a: &'a Value, k: &str) -> Option<&'a str> {
    a.get(k).and_then(Value::as_str)
}

fn arg_f64(a: &Value, k: &str) -> Result<f64, String> {
    a.get(k).and_then(Value::as_f64).filter(|v| v.is_finite()).ok_or_else(|| format!("`{k}` (number) is required"))
}

fn mods(a: &Value) -> Modifiers {
    a.get("mods").and_then(|m| serde_json::from_value(m.clone()).ok()).unwrap_or_default()
}

fn to_json<T: serde::Serialize>(v: &T) -> Value {
    serde_json::to_value(v).unwrap_or(Value::Null)
}

fn params_of(a: &Value) -> Value {
    a.get("params").cloned().filter(|p| !p.is_null()).unwrap_or_else(|| json!({}))
}

/// A copy's citation form: `citations`, beside the format or in its `params`.
fn citations_of(a: &Value) -> Option<&str> {
    a.get("citations").or_else(|| a.get("params").and_then(|p| p.get("citations"))).and_then(Value::as_str)
}

fn title_of(path: &str) -> String {
    std::path::Path::new(path).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default()
}

/// A command's hit tolerance: `tol` in points, else 4 screen pixels at `zoom` (1 = 100 %, where
/// a point is 4/3 px).
fn tolerance(a: &Value) -> f64 {
    if let Some(t) = a.get("tol").and_then(Value::as_f64).filter(|t| t.is_finite() && *t > 0.0) {
        return t.min(100.0);
    }
    let zoom = a.get("zoom").and_then(Value::as_f64).filter(|z| z.is_finite() && *z > 0.01).unwrap_or(1.0);
    4.0 / (zoom * 4.0 / 3.0)
}

pub struct Core {
    pub docs: Docs,
    pub snaps: Arc<Snaps>,
    pub renderer: Arc<Renderer>,
    sink: Arc<dyn Sink>,
    events: Vec<Value>,
    settings: key_office_kit::Settings,
    saver: Option<Saver>,
    recovery: Option<Recovery>,
    shows: crate::show::Shows,
    /// The proofing worker's answers and the dictionaries as the decks' marks were last made.
    proof_seen: (u64, u64, u64),
    /// Key's app-wide Check spelling as you type, as last given to the decks.
    check_seen: bool,
    /// The decoded pictures were trimmed in the current idle stretch.
    pictures_trimmed: bool,
}

/// Decoded pictures kept once drawing has been idle (a slide's worth of large pictures).
const IDLE_PICTURE_BYTES: usize = 48 << 20;

impl Core {
    pub fn new(snaps: Arc<Snaps>, renderer: Arc<Renderer>, sink: Arc<dyn Sink>, settings: key_office_kit::Settings) -> Core {
        let recovery = settings.recovery_dir.as_deref().map(Recovery::start);
        Core {
            docs: Docs::new(),
            snaps,
            renderer,
            sink,
            events: Vec::new(),
            settings,
            saver: None,
            recovery,
            shows: Default::default(),
            proof_seen: (0, 0, 0),
            check_seen: key_office_kit::proof::check_as_you_type(),
            pictures_trimmed: false,
        }
    }

    fn entry(&mut self, a: &Value) -> Result<&mut DocEntry, String> {
        let id = arg_doc(a)?;
        self.docs.get_mut(&id).ok_or_else(|| format!("no open document {id}"))
    }

    fn patch_of(&mut self, a: &Value, full: bool, reveal: bool) -> Result<Patch, String> {
        let snaps = self.snaps.clone();
        let e = self.entry(a)?;
        e.after_edit();
        Ok(e.patch(&snaps, full, reveal))
    }

    /// A session's presentation as a document of this process: what `doc.open` answers.
    fn add(&mut self, mut s: Session, format: &str, extra: Value) -> Value {
        if let Some(name) = &self.settings.author {
            s.prefs.author = name.clone();
        }
        // Slides get their link keys as the deck opens: part of the file as it is, not an edit.
        if let Some(st) = s.active_mut()
            && crate::slides::needs_keys(&st.doc)
        {
            let clean = !st.is_dirty();
            let mut p = (*st.doc).clone();
            crate::slides::ensure_keys(&mut p);
            st.doc = Arc::new(p);
            if clean {
                st.saved_doc = st.doc.clone();
            }
        }
        let id = self.renderer.ids().alloc(KIND);
        let mut e = DocEntry::new(id, s, format);
        e.read_only = extra.get("readOnly").and_then(Value::as_bool).unwrap_or(false);
        let patch = e.patch(&self.snaps, true, false);
        let mut v = json!({
            "doc": id,
            "title": e.title(),
            "path": e.path(),
            "format": format,
            "readOnly": e.read_only,
            "pages": patch.pages.clone().unwrap_or_default(),
            "slides": patch.slides.clone().unwrap_or_default(),
            "patch": to_json(&patch),
        });
        if let (Some(o), Some(more)) = (v.as_object_mut(), extra.as_object()) {
            for (k, x) in more {
                o.entry(k.clone()).or_insert_with(|| x.clone());
            }
        }
        self.docs.insert(id, e);
        v
    }

    fn open(&mut self, name: &str, bytes: &[u8], path: Option<String>) -> Result<Value, String> {
        let (mut pres, damage) = deckcraft_engine::cmd::file::open_checked(name, bytes).map_err(|e| e.to_string())?;
        crate::slides::adopt_file_ids(&mut pres, bytes);
        let mut s = Session::new();
        let title = title_of(name);
        let mut st = DocState::new(pres, path, title);
        st.missing_fonts = Vec::new();
        s.add_document(st);
        let mut extra = json!({});
        if !damage.is_empty() {
            extra["damage"] = json!({"media": damage.media, "slides": damage.slides, "warnings": damage.warnings});
        }
        Ok(self.add(s, &format_of(name), extra))
    }

    /// One request: `None` when the answer comes later (`doc.autosave`, from its writer).
    pub fn request(&mut self, id: u64, command: &str, a: &Value, bin: &[u8]) -> Option<Result<Reply, String>> {
        let out = if matches!(command, "show.frame" | "show.previewFrame") && self.renderer.has_workers() {
            self.frame_later(id, command, a)
        } else if command == "doc.autosave" {
            std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| self.autosave(id, a)))
                .unwrap_or_else(|_| Some(Err("doc.autosave failed inside the presentation editor".into())))
        } else {
            Some(
                std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| self.dispatch(command, a, bin)))
                    .unwrap_or_else(|_| Err(format!("{command} failed inside the presentation editor"))),
            )
        };
        self.recovery_tick(false);
        out.map(|r| r.map_err(|e| self.branded(&e)))
    }

    /// `cmd.run`: a host command or the engine's; the ribbon's Previous / Next Comment step from
    /// the comment they last went to.
    fn run_command(&mut self, a: &Value) -> Result<Reply, String> {
        let id = arg_str(a, "id").ok_or("`id` is required")?.to_string();
        let mut params = params_of(a);
        let e = self.entry(a)?;
        e.preview = None;
        let comment = matches!(id.as_str(), "comment.next" | "comment.prev");
        // The ribbon's Previous / Next step from the comment they last went to.
        if comment
            && params.get("slide").is_none()
            && params.get("index").is_none()
            && let (Some((slide, index)), Some(obj)) = (crate::states::comment_focus(&e.s, e.comment_at), params.as_object_mut())
        {
            obj.insert("slide".into(), json!(slide));
            obj.insert("index".into(), json!(index));
        }
        let value = host_command(e, &id, &params)?.map_or_else(
            || {
                if crate::states::declined(&id) {
                    return Err(format!("{id}: {}", crate::states::KEY_OWNS_FILES));
                }
                e.s.execute(&id, &params).map_err(|e| e.to_string())
            },
            Ok,
        )?;
        if comment {
            let at = |k: &str| value.get(k).and_then(Value::as_u64).and_then(|v| usize::try_from(v).ok());
            e.comment_at = at("slide").zip(at("index"));
        }
        Ok(Reply::json(json!({"value": value, "patch": self.patch_of(a, false, true)?})))
    }

    /// A show frame drawn on the shared render workers (as tiles are), so the command thread goes
    /// on with the next click or edit while it is drawn; `None` once it is queued.
    fn frame_later(&mut self, id: u64, command: &str, a: &Value) -> Option<Result<Reply, String>> {
        let docs = &self.docs;
        let doc_of = |d: DocId| docs.get(&d).and_then(|e| e.s.active()).map(|st| st.doc.clone());
        let draw = match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| self.shows.frame(command, a, &doc_of))) {
            Ok(Ok(draw)) => draw,
            Ok(Err(e)) => return Some(Err(e)),
            Err(_) => return Some(Err(format!("{command} failed inside the presentation editor"))),
        };
        let doc = a.get("doc").and_then(Value::as_u64).unwrap_or(0) as DocId;
        let task = key_office_kit::render::Task::new(move || draw().map(|(v, bytes)| Reply::with_bytes(v, bytes)));
        self.renderer.submit(id, key_office_kit::render::Job::Task { doc, task }, key_office_kit::render::Prio::Caret);
        None
    }

    /// A message with the engine's name replaced by the embedding app's (`KEY_DOCX_APP_NAME`).
    fn branded(&self, message: &str) -> String {
        match self.settings.app_name.as_deref().map(str::trim).filter(|n| !n.is_empty()) {
            Some(name) if message.contains("DeckCraft") => message.replace("DeckCraft", name),
            _ => message.to_string(),
        }
    }

    fn autosave(&mut self, id: u64, a: &Value) -> Option<Result<Reply, String>> {
        let job = match self.autosave_job(id, a) {
            Ok(Some(job)) => job,
            Ok(None) => return Some(Ok(Reply::json(json!({"saved": false})))),
            Err(e) => return Some(Err(e)),
        };
        let sink = self.sink.clone();
        let saver = self.saver.get_or_insert_with(|| Saver::start(sink));
        saver.send(job).map(|r| r.map(Reply::json))
    }

    fn autosave_job(&mut self, id: u64, a: &Value) -> Result<Option<SaveJob>, String> {
        let e = self.entry(a)?;
        e.after_edit();
        let own = e.path();
        let path = arg_str(a, "path").map(str::to_string).or_else(|| own.clone()).ok_or("no path to save to: pass `path`")?;
        let st = e.s.active().ok_or("no presentation open")?;
        if !st.is_dirty() && own.as_deref() == Some(path.as_str()) {
            return Ok(None);
        }
        let ext = format_of(&path);
        if !AUTOSAVE_FORMATS.contains(&ext.as_str()) {
            return Err(format!("AUTOSAVE_UNSUPPORTED: .{ext} files are saved with doc.save as another format"));
        }
        let expect = a.get("expect").filter(|x| !x.is_null()).map(|x| {
            (x.get("mtime").and_then(Value::as_f64).unwrap_or(-1.0).floor() as i64, x.get("size").and_then(Value::as_u64).unwrap_or(u64::MAX))
        });
        let (pres, revision) = (st.doc.clone(), st.revision);
        e.autosaved.push((revision, pres.clone()));
        if e.autosaved.len() > KEEP_AUTOSAVED {
            e.autosaved.remove(0);
        }
        Ok(Some(SaveJob { id, path, pres, revision, expect }))
    }

    /// Writes a deck's recovery copy when it is dirty and changed (at most every
    /// [`crate::save::RECOVERY_EVERY`], at once when `now`), drops it once it is clean, and tells
    /// the UI which record each deck's copy is in (`doc.recovery`).
    pub fn recovery_tick(&mut self, now: bool) {
        let Some(rec) = &self.recovery else { return };
        for e in self.docs.values_mut() {
            let Some(st) = e.s.active() else { continue };
            let uid = st.uid;
            if st.is_dirty() {
                let changed = e.recovery_copied.as_ref().is_none_or(|(p, _)| !Arc::ptr_eq(p, &st.doc));
                let due = e.recovery_copied.as_ref().is_none_or(|(_, at)| at.elapsed() >= crate::save::RECOVERY_EVERY);
                if changed && (due || now) {
                    rec.write(uid, st.doc.clone(), st.path.clone(), st.title());
                    e.recovery_copied = Some((st.doc.clone(), std::time::Instant::now()));
                }
            } else if e.recovery_copied.take().is_some() || e.recovery_sent.is_some() {
                rec.discard(uid);
            }
            let id = e.recovery_copied.as_ref().map(|_| uid.to_string());
            if id != e.recovery_sent {
                e.recovery_sent = id.clone();
                self.events.push(json!({"event": "doc.recovery", "doc": e.id, "id": id}));
            }
        }
    }

    pub fn idle(&mut self) {
        self.renderer.idle();
        // Once drawing has paused as long as the tile cache waits, the decoded pictures shrink to
        // a screenful too (DeckCraft's picture cache is the process's, up to 512 MB).
        let idle = self.renderer.idle_for().is_some_and(|d| d >= key_office_kit::render::IDLE_TRIM_AFTER);
        if idle && !self.pictures_trimmed {
            deckcraft_engine::render::release_unused_pictures();
            deckcraft_engine::render::trim_pictures(IDLE_PICTURE_BYTES);
        }
        self.pictures_trimmed = idle;
        self.recovery_tick(false);
        self.proof_tick();
    }

    /// Whether marks are still coming: the command loop then ticks sooner.
    pub fn proof_waiting(&self) -> bool {
        self.docs.values().any(|e| e.proof_pending)
    }

    /// Marks the proofing worker found since the last patch go out as `doc.patch` events.
    pub fn proof_tick(&mut self) {
        let now = (key_office_kit::proof::proofer().answered(), key_office_kit::proof::generation(), key_office_kit::proof::answered());
        if now == self.proof_seen {
            return;
        }
        self.proof_seen = now;
        // Key turned Check spelling as you type on or off for every deck.
        let check = key_office_kit::proof::check_as_you_type();
        let check_changed = check != self.check_seen;
        self.check_seen = check;
        let snaps = self.snaps.clone();
        for e in self.docs.values_mut() {
            if check_changed {
                e.proof_on = check;
            }
            let patch = e.patch(&snaps, false, false);
            if patch.proofing.is_some() || patch.ui_requests.is_some() || patch.changed_pages.is_some() {
                self.events.push(json!({"event": "doc.patch", "patch": patch}));
            }
        }
    }

    pub fn flush_events(&mut self) {
        for e in std::mem::take(&mut self.events) {
            self.sink.send(encode_event(&e));
        }
    }

    /// Before the process exits: autosaves under way are written; unsaved decks keep a fresh
    /// recovery copy, saved ones' go.
    pub fn finish(&mut self) {
        if let Some(s) = self.saver.as_mut() {
            s.finish();
        }
        self.recovery_tick(true);
        if let Some(r) = self.recovery.as_mut() {
            r.flush();
            r.finish();
        }
    }

    fn recovery(&self) -> Result<&Recovery, String> {
        self.recovery.as_ref().ok_or_else(|| "recovery is off (no KEY_DOCX_RECOVERY_DIR)".into())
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
            "hello" => j(json!({"version": env!("CARGO_PKG_VERSION"), "engine": "deckcraft-engine"})),
            "commands.list" => j(commands_list()),
            "doc.new" => {
                let mut s = Session::new();
                let mut params = json!({});
                for k in ["theme", "template", "size", "blank"] {
                    if let Some(v) = a.get(k).filter(|v| !v.is_null() && v.as_str() != Some("blank")) {
                        params[k] = v.clone();
                    }
                }
                s.execute("file.new", &params).map_err(|e| e.to_string())?;
                if let Some(st) = s.active_mut() {
                    st.history = Default::default();
                    st.history.limit = 500;
                    st.saved_doc = st.doc.clone();
                }
                j(self.add(s, "pptx", json!({})))
            }
            "doc.open" => {
                let path = arg_str(a, "path").ok_or("`path` is required")?.to_string();
                let bytes = std::fs::read(&path).map_err(|e| format!("{path}: {e}"))?;
                j(self.open(&path, &bytes, Some(path.clone()))?)
            }
            "doc.openBytes" => {
                let name = arg_str(a, "name").unwrap_or("Presentation.pptx").to_string();
                if bin.is_empty() {
                    return Err("doc.openBytes needs the file's bytes".into());
                }
                j(self.open(&name, bin, None)?)
            }
            "doc.save" => {
                let e = self.entry(a)?;
                e.after_edit();
                let st = e.s.active_mut().ok_or("no presentation open")?;
                let path = arg_str(a, "path").map(str::to_string).or_else(|| st.path.clone()).ok_or("no path to save to: pass `path`")?;
                let format = arg_str(a, "format").map(str::to_string).unwrap_or_else(|| format_of(&path));
                if deckcraft_engine::cmd::file::writable_format_for_path(&format!("x.{format}")).is_none() {
                    return Err(format!(".{format} files can't be written; save as .pptx"));
                }
                let bytes = crate::save::encode(&st.doc, &format)?;
                crate::save::write_atomic(&path, &bytes)?;
                // A copy to another format doesn't become the deck's file.
                if AUTOSAVE_FORMATS.contains(&format.as_str()) {
                    st.saved_doc = st.doc.clone();
                    st.path = Some(path.clone());
                    e.format = format;
                }
                let patch = self.patch_of(a, false, false)?;
                j(json!({"path": path, "bytes": bytes.len(), "patch": patch}))
            }
            "doc.export" => {
                let e = self.entry(a)?;
                let format = arg_str(a, "format").unwrap_or("pptx").trim_start_matches('.').to_ascii_lowercase();
                let st = e.s.active().ok_or("no presentation open")?;
                let bytes = match format.as_str() {
                    "pdf" => deckcraft_engine::cmd::file::pdf_bytes(&st.doc, &params_of(a)).map_err(|e| e.to_string())?,
                    "png" => {
                        let slide = a.get("slide").and_then(Value::as_u64).map_or(st.selection.slide, |s| s as usize);
                        let scale = a.get("scale").and_then(Value::as_f64).unwrap_or(2.0);
                        deckcraft_engine::cmd::file::render_png(&st.doc, slide, deckcraft_engine::cmd::file::image_scale(&st.doc, scale), false).0
                    }
                    // A copy with its citations as plain text (`citations: "plain"`). Decks have
                    // no Zotero or Word citation form; Key's is the default.
                    f => match citations_of(a) {
                        Some("plain") => crate::save::encode(&crate::cite::flattened(&st.doc), f)?,
                        None | Some("key") => crate::save::encode(&st.doc, f)?,
                        Some(other) => return Err(format!("decks have no {other} citations: export them plain or as Key's")),
                    },
                };
                Ok(Reply::with_bytes(json!({"bytes": bytes.len()}), bytes))
            }
            "doc.close" => {
                let id = arg_doc(a)?;
                if let Some(e) = self.docs.remove(&id) {
                    if let (Some(r), Some(st)) = (&self.recovery, e.s.active()) {
                        // Key saves before it closes: the unsaved changes go with their copy.
                        r.discard(st.uid);
                    }
                    if e.recovery_sent.is_some() {
                        self.events.push(json!({"event": "doc.recovery", "doc": id, "id": null}));
                    }
                }
                self.renderer.forget(id);
                self.shows.forget(id);
                // Its pictures, decoded for its slides, go with it.
                deckcraft_engine::render::release_unused_pictures();
                j(json!({}))
            }
            "doc.state" => j(to_json(&self.patch_of(a, true, false)?)),
            "doc.attach" => {
                let snaps = self.snaps.clone();
                let e = self.entry(a)?;
                let patch = e.patch(&snaps, true, false);
                j(
                    json!({"doc": e.id, "title": e.title(), "path": e.path(), "format": e.format, "readOnly": e.read_only, "pages": patch.pages.clone().unwrap_or_default(), "slides": patch.slides.clone().unwrap_or_default(), "patch": patch}),
                )
            }
            "doc.nameHint" => {
                let e = self.entry(a)?;
                let st = e.s.active().ok_or("no presentation open")?;
                j(json!({"name": crate::extract::name_hint(&st.doc)}))
            }
            "doc.markSaved" => {
                let revision = a.get("revision").and_then(Value::as_u64).ok_or("`revision` is required")?;
                let e = self.entry(a)?;
                let written = e.autosaved.iter().find(|(r, _)| *r == revision).map(|(_, p)| p.clone());
                let st = e.s.active_mut().ok_or("no presentation open")?;
                // Clean when the deck is the one written (selection changes bump the revision too).
                match written {
                    Some(p) => {
                        if Arc::ptr_eq(&p, &st.doc) || st.revision == revision {
                            st.saved_doc = st.doc.clone();
                        } else {
                            st.saved_doc = p;
                        }
                    }
                    None if st.revision == revision => st.saved_doc = st.doc.clone(),
                    None => {}
                }
                if let Some(path) = arg_str(a, "path").filter(|p| !p.is_empty()) {
                    st.path = Some(path.to_string());
                    e.format = format_of(path);
                }
                let patch = self.patch_of(a, false, false)?;
                j(json!({"patch": patch}))
            }
            "doc.recoverable" => {
                let open: Vec<u64> = self.docs.values().filter_map(|e| e.s.active().map(|d| d.uid)).collect();
                j(json!(self.recovery()?.list(&open)))
            }
            "doc.discardRecovered" => {
                let id = arg_str(a, "id").ok_or("`id` is required")?;
                let uid: u64 = id.parse().map_err(|_| "no such recovery copy")?;
                let r = self.recovery()?;
                r.discard(uid);
                r.flush();
                j(json!({}))
            }
            "doc.openRecovered" => {
                let id = arg_str(a, "id").ok_or("`id` is required")?.to_string();
                let uid: u64 = id.parse().map_err(|_| "no such recovery copy")?;
                let open: Vec<u64> = self.docs.values().filter_map(|e| e.s.active().map(|d| d.uid)).collect();
                let r = self.recovery()?;
                let info = r.list(&open).into_iter().find(|c| c["id"] == json!(id)).ok_or("no such recovery copy")?;
                let (pres, path, title) = r.load(uid)?;
                let format = path.as_deref().map_or_else(|| "pptx".to_string(), format_of);
                let mut st = DocState::new(pres, path, title);
                // The copy keeps its record; it is unsaved work.
                st.uid = uid;
                st.saved_doc = Arc::new(Presentation::clone(&st.doc));
                st.revision += 1;
                let mut s = Session::new();
                s.add_document(st);
                let v = self.add(s, &format, json!({"recovered": info}));
                if let Some(e) = v["doc"].as_u64().and_then(|d| self.docs.get_mut(&d))
                    && let Some(st) = e.s.active()
                {
                    // Its copy is the record it came from until the next one is written.
                    e.recovery_copied = Some((st.doc.clone(), std::time::Instant::now()));
                }
                j(v)
            }
            "doc.slideOf" | "slides.resolve" => {
                let e = self.entry(a)?;
                let st = e.s.active().ok_or("no presentation open")?;
                let i = crate::slides::resolve(&st.doc, a).ok_or("no such slide")?;
                let s = &st.doc.slides[i];
                j(json!({"index": i, "id": s.id.0, "key": crate::slides::key_of(s)}))
            }
            "slides.list" => {
                let snaps = self.snaps.clone();
                let e = self.entry(a)?;
                let st = e.s.active().ok_or("no presentation open")?;
                // The revisions of the slides as last published (a patch publishes them).
                let revs: Vec<u64> = match snaps.get(e.id) {
                    Some(sn) if st.selection.target == deckcraft_engine::Target::Slides => sn.surfaces.iter().map(|s| s.rev).collect(),
                    _ => vec![],
                };
                j(json!({"slides": crate::slides::list(&st.doc, &revs), "sections": crate::slides::sections(&st.doc)}))
            }
            "masters.list" => {
                let e = self.entry(a)?;
                let st = e.s.active().ok_or("no presentation open")?;
                j(crate::slides::masters(&st.doc))
            }
            // A layout's picture for galleries (New Slide, Layout): straight RGBA8 as the binary.
            "layout.thumb" => {
                let e = self.entry(a)?;
                let st = e.s.active().ok_or("no presentation open")?;
                let master = a.get("master").and_then(Value::as_u64).unwrap_or(0) as usize;
                let layout = a.get("layout").and_then(Value::as_u64).map(|l| l as usize);
                let (mw, mh) = (arg_f64(a, "maxW")?.clamp(1.0, 1024.0), arg_f64(a, "maxH")?.clamp(1.0, 1024.0));
                let p = &st.doc;
                if p.masters.get(master).is_none_or(|m| layout.is_some_and(|l| l >= m.layouts.len())) {
                    return Err("no such layout".into());
                }
                let scale = (mw / p.slide_size.width.max(1.0)).min(mh / p.slide_size.height.max(1.0));
                let img = deckcraft_engine::render::render_layout(
                    p,
                    master,
                    layout,
                    &deckcraft_engine::render::RenderOpts { scale, edit: true, ..Default::default() },
                );
                Ok(Reply::with_bytes(json!({"w": img.width, "h": img.height}), img.to_straight()))
            }
            "cmd.run" => self.run_command(a),
            "cmd.runSteps" => {
                let steps: Vec<(String, Value)> = a
                    .get("commands")
                    .and_then(Value::as_array)
                    .map(|v| v.iter().map(|s| (arg_str(s, "id").unwrap_or("").to_string(), params_of(s))).collect())
                    .unwrap_or_default();
                if steps.len() > 1000 {
                    return Err("too many steps".into());
                }
                if steps.iter().any(|(id, _)| id.is_empty()) {
                    return Err("each step needs an `id`".into());
                }
                let label = arg_str(a, "label")
                    .map(str::to_string)
                    .or_else(|| steps.first().and_then(|(id, _)| deckcraft_engine::find_command(id)).map(|c| c.label.to_string()))
                    .unwrap_or_default();
                let e = self.entry(a)?;
                e.preview = None;
                let values = crate::doc::run_steps(&mut e.s, &label, &steps)?;
                j(json!({"values": values, "patch": self.patch_of(a, false, true)?}))
            }
            "cmd.states" => {
                let ids: Vec<String> = a.get("ids").and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or_default();
                let e = self.entry(a)?;
                let f = crate::geometry::format_state(&mut e.s);
                j(to_json(&crate::states::some(&e.s, &f, e.host_view(), &ids)))
            }
            // Gallery hover: the deck drawn as if the command ran; the document is unchanged.
            "cmd.preview" => {
                let e = self.entry(a)?;
                e.preview = match arg_str(a, "id") {
                    None => None,
                    Some(id) if crate::states::declined(id) => None,
                    Some(id) => preview(&mut e.s, id, &params_of(a)),
                };
                j(json!({"patch": self.patch_of(a, false, false)?}))
            }
            "input.text" => {
                let text = arg_str(a, "text").ok_or("`text` is required")?;
                if text.len() > crate::input::MAX_TEXT {
                    return Err("text too long".into());
                }
                let e = self.entry(a)?;
                e.preview = None;
                let r = crate::input::type_text(&mut e.s, text, false)?;
                j(json!({"handled": r.get("handled").and_then(Value::as_bool).unwrap_or(true), "patch": self.patch_of(a, false, true)?}))
            }
            "input.key" => {
                let key = arg_str(a, "key").unwrap_or("").to_string();
                let code = arg_str(a, "code").unwrap_or("").to_string();
                let m = mods(a);
                let e = self.entry(a)?;
                e.preview = None;
                let o = crate::input::key(e, &key, &code, m)?;
                let mut r = json!({"handled": o.handled, "patch": self.patch_of(a, false, true)?});
                if let Some(c) = o.command {
                    r["command"] = json!(c);
                }
                if let Some(c) = o.clipboard {
                    r["clipboard"] = c;
                }
                j(r)
            }
            "input.compose" => {
                let text = arg_str(a, "text").unwrap_or("");
                if text.len() > 64 * 1024 {
                    return Err("composition too long".into());
                }
                let active =
                    a.get("active").and_then(Value::as_array).and_then(|v| Some((v.first()?.as_u64()? as usize, v.get(1)?.as_u64()? as usize)));
                let e = self.entry(a)?;
                e.s.compose_text(text, active).map_err(|e| e.to_string())?;
                j(json!({"patch": self.patch_of(a, false, false)?}))
            }
            "input.commitComposition" => {
                let text = arg_str(a, "text").unwrap_or("");
                if text.len() > crate::input::MAX_TEXT {
                    return Err("text too long".into());
                }
                let e = self.entry(a)?;
                crate::input::type_text(&mut e.s, text, true)?;
                j(json!({"patch": self.patch_of(a, false, true)?}))
            }
            "input.paste" => {
                let e = self.entry(a)?;
                e.preview = None;
                crate::input::paste(&mut e.s, a, bin)?;
                j(json!({"patch": self.patch_of(a, false, true)?}))
            }
            "input.copy" => {
                let cut = a.get("cut").and_then(Value::as_bool).unwrap_or(false);
                let e = self.entry(a)?;
                let st = e.s.active().ok_or("no presentation open")?;
                let sel = &st.selection;
                let nothing =
                    sel.shapes.is_empty() && sel.slides.is_empty() && sel.cells.is_none() && sel.text.as_ref().is_none_or(|t| !t.is_range());
                if nothing {
                    return j(json!({"html": "", "text": "", "patch": self.patch_of(a, false, false)?}));
                }
                // Slides selected in the rail (no shapes, no text): the slides are what is copied.
                let params =
                    if sel.shapes.is_empty() && sel.text.is_none() && !sel.slides.is_empty() { json!({"scope": "slides"}) } else { json!({}) };
                let v = e.s.execute(if cut { "edit.cut" } else { "edit.copy" }, &params).map_err(|e| e.to_string())?;
                let mut r = crate::input::clipboard_of(&v);
                r["patch"] = to_json(&self.patch_of(a, false, cut)?);
                j(r)
            }
            "pointer.down" | "pointer.move" | "pointer.up" => self.pointer(command, a),
            "notes.view" | "notes.render" => self.notes_command(command, a),
            "query.text" => {
                let e = self.entry(a)?;
                let st = e.s.active().ok_or("no presentation open")?;
                j(crate::extract::slide_text(&st.doc))
            }
            // Any engine query (`slide.inspect`, `document.inspect`, `format.ruler`, `design.themes`…),
            // read-only: what it changes is put back.
            "query" => {
                let name = arg_str(a, "name").ok_or("`name` is required")?.to_string();
                let params = a.get("params").cloned().unwrap_or(Value::Null);
                let e = self.entry(a)?;
                j(query(&mut e.s, &name, &params)?)
            }
            // Key's Vim layer (vim.rs): the text being edited as lines, and one command's edit.
            "vim.text" => {
                let e = self.entry(a)?;
                j(crate::vim::text(&e.s, a))
            }
            "vim.edit" => {
                let e = self.entry(a)?;
                e.preview = None;
                let depth = crate::vim::undo_depth(&e.s);
                let mut r = crate::vim::edit(&mut e.s, a)?;
                if a.get("insert").and_then(Value::as_bool) == Some(true) {
                    e.vim_insert = crate::vim::insert_mark(&e.s, depth);
                }
                r["patch"] = to_json(&self.patch_of(a, false, true)?);
                j(r)
            }
            c if c.starts_with("cite.") => self.cite_command(c, a),
            c if c.starts_with("show.") => self.show_command(c, a),
            c if c.starts_with("proof.") => self.proof_command(c, a),
            other => Err(format!("`{other}` is not in the presentation editor's commands")),
        }
    }

    /// `cite.*` ([`crate::cite::dispatch`]), with the patch after the ones that change something.
    fn cite_command(&mut self, c: &str, a: &Value) -> Result<Reply, String> {
        let e = self.entry(a)?;
        let mut v = crate::cite::dispatch(e, c, a)?;
        if c != "cite.list" && c != "cite.at" && c != "cite.getData" && c != "cite.context" {
            let patch = to_json(&self.patch_of(a, false, matches!(c, "cite.select" | "cite.insert"))?);
            if let Some(o) = v.as_object_mut() {
                o.insert("patch".into(), patch);
            }
        }
        Ok(Reply::json(v))
    }

    /// `proof.*` ([`crate::spell::dispatch`]), with the patch after the ones that change something.
    fn proof_command(&mut self, command: &str, a: &Value) -> Result<Reply, String> {
        let e = self.entry(a)?;
        let mut v = crate::spell::dispatch(e, command, a)?;
        if command != "proof.list" && command != "proof.suggest" {
            v["patch"] = to_json(&self.patch_of(a, false, false)?);
        }
        Ok(Reply::json(v))
    }

    /// `show.*` on the decks' current state.
    fn show_command(&mut self, command: &str, a: &Value) -> Result<Reply, String> {
        let docs = &self.docs;
        let (v, bytes) = self.shows.dispatch(command, a, &|d| docs.get(&d).and_then(|e| e.s.active()).map(|st| st.doc.clone()))?;
        Ok(if bytes.is_empty() { Reply::json(v) } else { Reply::with_bytes(v, bytes) })
    }

    /// `notes.view {width, ink?}` (the notes pane's text width and the theme's text colour,
    /// `#rrggbb`, for text in the automatic colour) and `notes.render {scale}`.
    fn notes_command(&mut self, command: &str, a: &Value) -> Result<Reply, String> {
        if command == "notes.view" {
            let width = arg_f64(a, "width")?;
            if !(1.0..=10_000.0).contains(&width) {
                return Err("`width` must be 1 to 10000 points".into());
            }
            let ink = match a.get("ink") {
                None | Some(Value::Null) => None,
                Some(v) => Some(v.as_str().and_then(Rgba::from_hex).filter(|c| c.a == 255).ok_or("`ink` must be #rrggbb")?),
            };
            let e = self.entry(a)?;
            e.notes_view.width = width;
            e.notes_view.ink = ink;
            return Ok(Reply::json(json!({"patch": self.patch_of(a, false, false)?})));
        }
        let scale = arg_f64(a, "scale")?;
        let e = self.entry(a)?;
        let width = e.notes_view.width;
        if width < 1.0 {
            return Err("give the notes pane's width first (notes.view)".into());
        }
        let st = e.s.active().ok_or("no presentation open")?;
        let (px, w, h) = crate::notes::render(st, width, e.notes_view.ink, scale)?;
        Ok(Reply::with_bytes(json!({"w": w, "h": h, "rev": e.notes_view.rev}), px))
    }

    /// The pointer in the notes area (`story: "notes"`, notes points): places the caret, drags a
    /// selection, double and triple clicks select a word and a paragraph.
    fn notes_pointer(&mut self, command: &str, a: &Value) -> Result<Reply, String> {
        let (x, y) = (arg_f64(a, "x")?, arg_f64(a, "y")?);
        let m = mods(a);
        let e = self.entry(a)?;
        e.preview = None;
        e.crop = None;
        let width = e.notes_view.width;
        if width < 1.0 {
            return Err("give the notes pane's width first (notes.view)".into());
        }
        match command {
            "pointer.down" => {
                let clicks = a.get("clicks").and_then(Value::as_u64).unwrap_or(1) as u32;
                crate::notes::pointer(&mut e.s, width, x, y, clicks, m.shift)?;
                e.press = Some((x, y));
            }
            "pointer.move" if a.get("buttons").and_then(Value::as_u64).unwrap_or(0) & 1 == 1 && e.press.is_some() => {
                crate::notes::pointer(&mut e.s, width, x, y, 1, true)?;
            }
            "pointer.move" => return Ok(Reply::json(json!({"cursor": "text"}))),
            _ => e.press = None,
        }
        let mut r = json!({"cursor": "text", "patch": self.patch_of(a, false, false)?});
        if command == "pointer.down" {
            r["capture"] = json!(true);
        }
        Ok(Reply::json(r))
    }

    fn pointer(&mut self, command: &str, a: &Value) -> Result<Reply, String> {
        if arg_str(a, "story") == Some("notes") {
            return self.notes_pointer(command, a);
        }
        let page = a.get("page").and_then(Value::as_u64).ok_or("`page` is required")? as usize;
        let (x, y) = (arg_f64(a, "x")?, arg_f64(a, "y")?);
        let m = mods(a);
        let tol = tolerance(a);
        let e = self.entry(a)?;
        e.preview = None;
        let o = match command {
            "pointer.down" => {
                let clicks = a.get("clicks").and_then(Value::as_u64).unwrap_or(1) as u32;
                let button = a.get("button").and_then(Value::as_u64).unwrap_or(0) as u8;
                crate::input::down(e, page, x, y, clicks, button, m, tol)?
            }
            "pointer.move" => {
                let buttons = a.get("buttons").and_then(Value::as_u64).unwrap_or(0) as u32;
                crate::input::moved(e, x, y, m, buttons, tol)?
            }
            _ => crate::input::up(e, x, y, m, tol)?,
        };
        let cursor = crate::modes::cursor(e.mode).unwrap_or_else(|| crate::input::cursor(&e.s));
        let mut r = json!({"cursor": if e.crop.is_some() { "crosshair" } else { cursor }});
        if o.changed || command != "pointer.move" {
            let mut patch = self.patch_of(a, false, false)?;
            if !o.requests.is_empty() {
                patch.ui_requests.get_or_insert_with(Vec::new).extend(o.requests);
            }
            r["patch"] = to_json(&patch);
        }
        if command == "pointer.down" {
            r["capture"] = json!(o.capture);
        }
        if let Some(h) = o.hover {
            r["hover"] = h;
        }
        Ok(Reply::json(r))
    }
}

/// Commands the host runs itself through `cmd.run` (`states::HOST_COMMANDS`); `None` for the
/// engine's.
/// `commands.list`: the engine's commands Key keeps (the comment commands' params with `markdown`)
/// and the host's own.
fn commands_list() -> Value {
    let mut list: Vec<CommandInfo> = deckcraft_engine::command_specs()
        .iter()
        .filter(|c| !crate::states::declined(c.id))
        .map(|c| CommandInfo {
            id: c.id.into(),
            label: c.label.into(),
            location: c.menu.join(" › "),
            shortcut: c.shortcut.unwrap_or("").replace("Cmd+", "Mod+"),
            params: crate::comments::params_doc(c.id).unwrap_or(c.params).into(),
            mutates: c.undoable,
        })
        .collect();
    for (id, label, params, mutates) in [
        ("picture.cropMode", "Crop", "{value?: bool} (crop marks on the selected picture; off without value toggles)", false),
        ("slide.setTitle", "Slide Title", "{index? | id? | key?, text} (the slide's title placeholder)", true),
        ("tool.select", "Pointer Tool", "{tool: select|textBox|shape|pen|highlighter|eraser|<preset>, preset?}", false),
        ("view.prefs", "Snapping", "{snapToGrid?, gridSpacing?: pt, smartGuides?: bool}", false),
    ] {
        list.push(CommandInfo {
            id: id.into(),
            label: label.into(),
            location: String::new(),
            shortcut: String::new(),
            params: params.into(),
            mutates,
        });
    }
    to_json(&list)
}

fn host_command(e: &mut DocEntry, id: &str, p: &Value) -> Result<Option<Value>, String> {
    // Rich comments (R21): `markdown` on New Comment and Reply; the list with keys and Markdown.
    if let Some(v) = crate::comments::run(&mut e.s, id, p)? {
        return Ok(Some(v));
    }
    if let Some(mode) = crate::modes::mode_of(id, p) {
        e.crop = None;
        return crate::modes::toggle(&mut e.mode, &e.s, mode, p.get("value").and_then(Value::as_bool)).map(Some);
    }
    Ok(Some(match id {
        // The engine's own dictionary commands are the kit's here, so a deck adds to and checks
        // with the user dictionary every document reads (not DeckCraft's file and word list).
        "review.addToDictionary" => crate::spell::dispatch(e, "proof.learn", p)?,
        "review.spelling" => {
            let st = e.s.active().ok_or("no presentation open")?;
            json!(crate::spell::list(&st.doc, true))
        }
        "review.dictionary" => key_office_kit::proof::command("proof.dictionary", &json!({})).unwrap_or(Ok(json!(null)))?,
        "picture.cropMode" => {
            e.mode = None;
            crate::input::crop_mode(e, p.get("value").and_then(Value::as_bool))?
        }
        "slide.setTitle" => {
            let text = arg_str(p, "text").ok_or("`text` is required")?;
            let st = e.s.active().ok_or("no presentation open")?;
            let i = crate::slides::target_index(&st.doc, p, st.selection.slide).ok_or("no such slide")?;
            let slide = &st.doc.slides[i];
            let title = slide
                .shapes
                .iter()
                .find(|s| s.ph.as_ref().is_some_and(|ph| ph.kind.is_title()))
                .map(|s| s.id)
                .ok_or("this slide has no title placeholder")?;
            if i != st.selection.slide {
                e.s.execute("slide.go", &json!({"index": i})).map_err(|e| e.to_string())?;
            }
            e.s.execute("text.set", &json!({"id": title.0, "text": text})).map_err(|e| e.to_string())?
        }
        "tool.select" => {
            let name = arg_str(p, "tool").ok_or("`tool` is required")?;
            let kind = deckcraft_engine::ToolKind::named(name, arg_str(p, "preset")).ok_or_else(|| format!("unknown tool `{name}`"))?;
            e.s.set_tool(kind);
            e.mode = None;
            e.s.tool.sticky = p.get("sticky").and_then(Value::as_bool).unwrap_or(false);
            json!({"tool": name})
        }
        "view.prefs" => {
            if let Some(v) = p.get("snapToGrid").and_then(Value::as_bool) {
                e.s.prefs.snap_to_grid = v;
            }
            if let Some(v) = p.get("gridSpacing").and_then(Value::as_f64) {
                e.s.prefs.grid_spacing = v;
            }
            if let Some(v) = p.get("smartGuides").and_then(Value::as_bool) {
                e.s.prefs.smart_guides = v;
            }
            e.s.prefs = std::mem::take(&mut e.s.prefs).sanitized();
            json!({})
        }
        _ => return Ok(None),
    }))
}

/// The deck as if `id` ran, the session put back as it was.
fn preview(s: &mut Session, id: &str, params: &Value) -> Option<Arc<Presentation>> {
    let before = s.active()?.clone();
    let requests = s.ui_requests.len();
    let r = s.execute(id, params);
    let st = s.active_mut()?;
    let doc = st.doc.clone();
    *st = before;
    s.ui_requests.truncate(requests);
    r.ok().map(|_| doc)
}

/// An engine query (or any command) run read-only: the deck, selection and history put back.
fn query(s: &mut Session, name: &str, params: &Value) -> Result<Value, String> {
    if crate::states::declined(name) {
        return Err(crate::states::KEY_OWNS_FILES.into());
    }
    if name == "comment.list" {
        return crate::comments::list(s, params);
    }
    let before = s.active().ok_or("no presentation open")?.clone();
    let requests = s.ui_requests.len();
    let r = s.execute(name, params);
    if let Some(st) = s.active_mut()
        && !Arc::ptr_eq(&st.doc, &before.doc)
    {
        *st = before;
    }
    s.ui_requests.truncate(requests);
    r.map_err(|e| e.to_string())
}

/// The PPTX back-end behind the kit's router: requests run in order on one command thread that
/// owns the decks.
pub struct Pptx {
    tx: std::sync::Mutex<Option<std::sync::mpsc::Sender<(key_office_kit::ipc::Envelope, Vec<u8>)>>>,
    thread: std::sync::Mutex<Option<std::thread::JoinHandle<()>>>,
}

fn lock<T>(m: &std::sync::Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// Starts the PPTX back-end on the process's renderer ([`key_office_kit::host::StartBackend`]).
pub fn start(renderer: Arc<Renderer>, sink: Arc<dyn Sink>) -> Arc<dyn key_office_kit::host::Backend> {
    let snaps = Arc::new(Snaps::default());
    renderer.register(KIND, Arc::new(crate::render::PptxTiles(snaps.clone())));
    let (tx, rx) = std::sync::mpsc::channel::<(key_office_kit::ipc::Envelope, Vec<u8>)>();
    let settings = key_office_kit::Settings::from_env();
    // Key's Language packs for spelling (the DOCX back-end says the same; once per process).
    key_office_kit::proof::configure(&settings);
    let thread = std::thread::Builder::new()
        .name("key-pptx-commands".into())
        .spawn(move || {
            let mut core = Core::new(snaps, renderer, sink.clone(), settings);
            loop {
                // Sooner while proofing marks are still coming in.
                let wait = if core.proof_waiting() { 60 } else { 400 };
                match rx.recv_timeout(std::time::Duration::from_millis(wait)) {
                    Ok((env, bin)) => {
                        if let Some(result) = core.request(env.id, &env.command, &env.args, &bin) {
                            sink.send(encode_response(env.id, result));
                        }
                    }
                    Err(std::sync::mpsc::RecvTimeoutError::Timeout) => core.idle(),
                    Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
                }
                core.flush_events();
            }
            core.finish();
            core.flush_events();
        })
        .ok();
    Arc::new(Pptx { tx: std::sync::Mutex::new(Some(tx)), thread: std::sync::Mutex::new(thread) })
}

impl key_office_kit::host::Backend for Pptx {
    fn kind(&self) -> &'static str {
        KIND
    }
    fn extensions(&self) -> &'static [&'static str] {
        EXTENSIONS
    }
    fn submit(&self, env: key_office_kit::ipc::Envelope, bin: Vec<u8>) -> bool {
        lock(&self.tx).as_ref().is_some_and(|tx| tx.send((env, bin)).is_ok())
    }
    fn close(&self) {
        lock(&self.tx).take();
        if let Some(t) = lock(&self.thread).take() {
            let _ = t.join();
        }
    }
    fn priorities(&self) -> Value {
        json!({"doc.open": "foreground", "doc.openBytes": "foreground", "doc.save": "foreground", "doc.export": "foreground", "cite.list": "background", "show.frame": "foreground", "show.previewFrame": "foreground", "show.next": "foreground", "show.prev": "foreground", "show.goto": "foreground"})
    }
}
