//! Key's office host, the PPTX back-end: DeckCraft sessions (vendor/key-pptx) behind the kit's
//! router. Wave 0 of docs/office/office-architecture.md: new, open (path or bytes), run an engine
//! command, save, close, slide text, tiles and thumbnails, and `--extract`. Patches with selection
//! and caret geometry, pointer and keys, command states, autosave, recovery and citations follow
//! the DOCX back-end's protocol in the next waves.
//!
//! Slides are pages: `pages` are slide sizes, `render.tile {page: slide}` draws a tile of the
//! slide in the editor look (placeholder prompts), `render.thumb` the slide sorter's thumbnail.
//! A slide's revision is kept while its `Arc<Slide>` (and the masters) are the same object, so an
//! edit re-renders only the slides it changed (DeckCraft's history shares unchanged slides).
#![deny(clippy::unwrap_used, clippy::expect_used)]

use std::collections::HashMap;
use std::sync::mpsc;
use std::sync::{Arc, Mutex};

use deckcraft_engine::model::Presentation;
use deckcraft_engine::render::{RenderOpts, needs_filters, render_slide};
use deckcraft_engine::{DocState, Session};
use key_office_kit::DocId;
use key_office_kit::host::Backend;
use key_office_kit::ipc::{Envelope, Reply, Sink, encode_response};
use key_office_kit::render::{Renderer, Snap, TileSource};
use serde_json::{Value, json};

/// The engine kind PPTX documents' ids are allocated under, and that `host.engines` names.
pub const KIND: &str = "pptx";
pub const EXTENSIONS: &[&str] = &["pptx", "potx", "ppsx", "pptm", "ppt", "deckcraft"];

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

struct PptxSnap {
    rev: u64,
    pres: Arc<Presentation>,
    slide_revs: Vec<u64>,
}

impl Snap for PptxSnap {
    fn rev(&self) -> u64 {
        self.rev
    }
    fn pages(&self) -> usize {
        self.pres.slides.len()
    }
    fn page_size(&self, page: usize) -> Option<(f32, f32)> {
        (page < self.pres.slides.len()).then(|| (self.pres.slide_size.width as f32, self.pres.slide_size.height as f32))
    }
    fn page_rev(&self, page: usize) -> u64 {
        self.slide_revs.get(page).copied().unwrap_or(self.rev)
    }
    fn draw(&self, page: usize, scale: f32, (x0, y0, w, h): (u32, u32, u32, u32), _dark: bool) -> Result<(Vec<u8>, u32, u32), String> {
        let slide = self.pres.slides.get(page).ok_or("no such slide")?;
        // Blur-based effects need a worker thread of the slide renderer's own; others draw here.
        let threads = if needs_filters(&self.pres, slide) { 1 } else { 0 };
        let opts =
            RenderOpts { scale: scale as f64, edit: true, offset: (-(x0 as f64), -(y0 as f64)), size: Some((w, h)), threads, ..Default::default() };
        let img = render_slide(&self.pres, page, &opts);
        Ok((img.to_straight(), img.width, img.height))
    }
    fn thumb(&self, page: usize, max_w: u32, max_h: u32) -> Result<(Vec<u8>, u32, u32), String> {
        let slide = self.pres.slides.get(page).ok_or("no such slide")?;
        let (sw, sh) = (self.pres.slide_size.width.max(1.0), self.pres.slide_size.height.max(1.0));
        let scale = (f64::from(max_w) / sw).min(f64::from(max_h) / sh).max(0.01);
        let threads = if needs_filters(&self.pres, slide) { 1 } else { 0 };
        let img = render_slide(&self.pres, page, &RenderOpts { scale, threads, ..Default::default() });
        Ok((img.to_straight(), img.width, img.height))
    }
}

/// The snapshots the command thread publishes, which the shared renderer draws.
#[derive(Default)]
struct Snaps(Mutex<HashMap<DocId, Arc<PptxSnap>>>);

impl Snaps {
    fn get(&self, doc: DocId) -> Option<Arc<PptxSnap>> {
        lock(&self.0).get(&doc).cloned()
    }
    /// Publishes the document's state; answers which slides changed since the last snapshot.
    fn put(&self, doc: DocId, rev: u64, pres: Arc<Presentation>) -> Vec<usize> {
        let mut map = lock(&self.0);
        let old = map.get(&doc).cloned();
        let same_masters = old.as_ref().is_some_and(|o| {
            o.pres.slide_size == pres.slide_size
                && o.pres.masters.len() == pres.masters.len()
                && o.pres.masters.iter().zip(&pres.masters).all(|(a, b)| Arc::ptr_eq(a, b))
        });
        let mut changed = vec![];
        let slide_revs = pres
            .slides
            .iter()
            .enumerate()
            .map(|(i, s)| match &old {
                Some(o) if same_masters && o.pres.slides.get(i).is_some_and(|p| Arc::ptr_eq(p, s)) => o.page_rev(i),
                _ => {
                    changed.push(i);
                    rev
                }
            })
            .collect();
        map.insert(doc, Arc::new(PptxSnap { rev, pres, slide_revs }));
        changed
    }
    fn remove(&self, doc: DocId) {
        lock(&self.0).remove(&doc);
    }
}

struct PptxTiles(Arc<Snaps>);

impl TileSource for PptxTiles {
    fn snapshot(&self, doc: DocId) -> Option<Arc<dyn Snap>> {
        self.0.get(doc).map(|s| s as Arc<dyn Snap>)
    }
    fn forget(&self, doc: DocId) {
        self.0.remove(doc);
    }
}

/// The command thread's documents: one engine session each, as the DOCX back-end keeps them.
struct Core {
    docs: HashMap<DocId, Session>,
    snaps: Arc<Snaps>,
    renderer: Arc<Renderer>,
}

fn pages(p: &Presentation) -> Value {
    json!(p.slides.iter().map(|_| json!({"w": p.slide_size.width, "h": p.slide_size.height})).collect::<Vec<_>>())
}

fn doc_arg(a: &Value) -> Result<DocId, String> {
    a.get("doc").and_then(Value::as_u64).ok_or_else(|| "`doc` is required".into())
}

/// Every slide's text and notes in reading order, for Key's index: one section per slide (anchor
/// `slide:<n>`, so a search hit opens the slide), its title as the heading.
pub fn slide_text(p: &Presentation) -> Value {
    fn walk(shapes: &[deckcraft_engine::model::Shape], out: &mut Vec<String>, title: &mut String) {
        for sh in shapes {
            if let Some(t) = &sh.text {
                let is_title = sh.ph.as_ref().is_some_and(|ph| format!("{:?}", ph.kind).to_ascii_lowercase().contains("title"));
                for para in &t.paragraphs {
                    let text = para.text().trim().to_string();
                    if text.is_empty() {
                        continue;
                    }
                    if is_title && title.is_empty() {
                        *title = text;
                    } else {
                        out.push(text);
                    }
                }
            }
            if let deckcraft_engine::model::ShapeKind::Group { children, .. } = &sh.kind {
                walk(children, out, title);
            }
        }
    }
    let mut sections = vec![];
    for (i, s) in p.slides.iter().enumerate() {
        let (mut paragraphs, mut title) = (vec![], String::new());
        walk(&s.shapes, &mut paragraphs, &mut title);
        let notes: Vec<String> = s.notes.paragraphs.iter().map(|p| p.text().trim().to_string()).filter(|t| !t.is_empty()).collect();
        sections.push(
            json!({"anchor": format!("slide:{}", i + 1), "heading": title, "level": 1, "paragraphs": paragraphs, "notes": notes, "hidden": s.hidden}),
        );
    }
    json!({"version": 1, "title": p.props.title, "sections": sections})
}

/// Writes beside the file, then renames over it: a failed write leaves the old file.
fn write_atomic(path: &str, bytes: &[u8]) -> Result<(), String> {
    let tmp = format!("{path}.key-tmp");
    std::fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        e.to_string()
    })
}

fn title_of(path: &str) -> String {
    std::path::Path::new(path).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default()
}

impl Core {
    fn publish(&self, doc: DocId) -> Value {
        let Some(d) = self.docs.get(&doc).and_then(Session::active) else { return Value::Null };
        let changed = self.snaps.put(doc, d.revision, d.doc.clone());
        json!({"doc": doc, "rev": d.revision, "dirty": d.is_dirty(), "pages": pages(&d.doc), "changedPages": changed})
    }

    fn open(&mut self, pres: Presentation, path: Option<String>, title: String) -> Result<Reply, String> {
        let mut s = Session::new();
        s.add_document(DocState::new(pres, path, title));
        self.add(s)
    }

    /// A session's (one) presentation as a document of this process: what `doc.open` answers.
    fn add(&mut self, s: Session) -> Result<Reply, String> {
        let doc = self.renderer.ids().alloc(KIND);
        self.docs.insert(doc, s);
        let patch = self.publish(doc);
        let d = self.docs.get(&doc).and_then(Session::active).ok_or("not opened")?;
        Ok(Reply::json(
            json!({"doc": doc, "title": d.title, "path": d.path, "format": "pptx", "readOnly": false, "pages": pages(&d.doc), "patch": patch}),
        ))
    }

    fn request(&mut self, command: &str, a: &Value, bin: &[u8]) -> Result<Reply, String> {
        match command {
            "doc.open" => {
                let path = a.get("path").and_then(Value::as_str).ok_or("`path` is required")?;
                let bytes = std::fs::read(path).map_err(|e| format!("{path}: {e}"))?;
                let pres = deckcraft_engine::cmd::file::open_presentation(path, &bytes).map_err(|e| e.to_string())?;
                self.open(pres, Some(path.to_string()), title_of(path))
            }
            "doc.new" => self.add(Session::with_new()),
            "doc.openBytes" => {
                let name = a.get("name").and_then(Value::as_str).unwrap_or("Presentation.pptx");
                let pres = deckcraft_engine::cmd::file::open_presentation(name, bin).map_err(|e| e.to_string())?;
                self.open(pres, None, title_of(name))
            }
            "doc.close" => {
                let doc = doc_arg(a)?;
                self.docs.remove(&doc);
                self.renderer.forget(doc);
                Ok(Reply::json(json!({})))
            }
            "doc.state" => {
                let doc = doc_arg(a)?;
                if !self.docs.contains_key(&doc) {
                    return Err(format!("no open document {doc}"));
                }
                Ok(Reply::json(self.publish(doc)))
            }
            "cmd.run" => {
                let doc = doc_arg(a)?;
                let id = a.get("id").and_then(Value::as_str).ok_or("`id` is required")?;
                let s = self.docs.get_mut(&doc).ok_or_else(|| format!("no open document {doc}"))?;
                let result = s.execute(id, a.get("params").unwrap_or(&Value::Null)).map_err(|e| e.to_string())?;
                Ok(Reply::json(json!({"result": result, "patch": self.publish(doc)})))
            }
            "commands.list" => {
                let s = Session::new();
                Ok(Reply::json(json!(s.commands().iter().map(|c| json!({"id": c.id, "label": c.label})).collect::<Vec<_>>())))
            }
            "doc.save" => {
                let doc = doc_arg(a)?;
                let s = self.docs.get_mut(&doc).ok_or_else(|| format!("no open document {doc}"))?;
                let d = s.active().ok_or("no such document")?;
                let path =
                    a.get("path").and_then(Value::as_str).map(str::to_string).or_else(|| d.path.clone()).ok_or("no path to save to: pass `path`")?;
                let bytes = deckcraft_engine::cmd::file::save_bytes(&d.doc, "pptx").map_err(|e| e.to_string())?;
                write_atomic(&path, &bytes)?;
                Ok(Reply::json(json!({"path": path, "bytes": bytes.len()})))
            }
            "query.text" => {
                let doc = doc_arg(a)?;
                let d = self.docs.get(&doc).and_then(Session::active).ok_or_else(|| format!("no open document {doc}"))?;
                Ok(Reply::json(slide_text(&d.doc)))
            }
            _ => Err(format!("`{command}` is not in the presentation editor's commands yet")),
        }
    }
}

/// The PPTX back-end behind the kit's router: requests run in order on one command thread that
/// owns the sessions. (The DOCX back-end's idle tick trims the shared tile cache.)
pub struct Pptx {
    tx: Mutex<Option<mpsc::Sender<(Envelope, Vec<u8>)>>>,
    thread: Mutex<Option<std::thread::JoinHandle<()>>>,
}

/// Starts the PPTX back-end on the process's renderer ([`key_office_kit::host::StartBackend`]).
pub fn start(renderer: Arc<Renderer>, sink: Arc<dyn Sink>) -> Arc<dyn Backend> {
    let snaps = Arc::new(Snaps::default());
    renderer.register(KIND, Arc::new(PptxTiles(snaps.clone())));
    let (tx, rx) = mpsc::channel::<(Envelope, Vec<u8>)>();
    let thread = std::thread::Builder::new()
        .name("key-pptx-commands".into())
        .spawn(move || {
            let mut core = Core { docs: HashMap::new(), snaps, renderer };
            while let Ok((env, bin)) = rx.recv() {
                let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| core.request(&env.command, &env.args, &bin)))
                    .unwrap_or_else(|_| Err(format!("{} failed inside the presentation editor", env.command)));
                sink.send(encode_response(env.id, result));
            }
        })
        .ok();
    Arc::new(Pptx { tx: Mutex::new(Some(tx)), thread: Mutex::new(thread) })
}

impl Backend for Pptx {
    fn kind(&self) -> &'static str {
        KIND
    }
    fn extensions(&self) -> &'static [&'static str] {
        EXTENSIONS
    }
    fn submit(&self, env: Envelope, bin: Vec<u8>) -> bool {
        lock(&self.tx).as_ref().is_some_and(|tx| tx.send((env, bin)).is_ok())
    }
    fn close(&self) {
        lock(&self.tx).take();
        if let Some(t) = lock(&self.thread).take() {
            let _ = t.join();
        }
    }
    fn priorities(&self) -> Value {
        json!({"doc.open": "foreground", "doc.openBytes": "foreground", "doc.save": "foreground"})
    }
}

/// `--extract`: slide text and notes, no session, no renderer.
pub fn extract(path: &std::path::Path) -> Result<Value, String> {
    let bytes = std::fs::read(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let pres = deckcraft_engine::cmd::file::open_presentation(&path.to_string_lossy(), &bytes).map_err(|e| e.to_string())?;
    Ok(slide_text(&pres))
}
