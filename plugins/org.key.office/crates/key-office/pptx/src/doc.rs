//! One open deck: its engine session (one presentation) and what the UI was last told, so each
//! patch carries only what changed.

use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;

use deckcraft_engine::model::Presentation;
use deckcraft_engine::{HistoryEntry, PointerKind, Session, Target};
use serde_json::{Value, json};

use crate::crop::CropMode;
use crate::protocol::{ChangedPages, CommandState, DocId, PageRect, PageSize, Patch, SectionInfo, SlideInfo, ViewState};
use crate::render::{Snaps, Surface};

/// What was last sent to the UI.
#[derive(Default)]
pub struct Sent {
    commands: BTreeMap<String, CommandState>,
    pages: Vec<PageSize>,
    slides: Vec<SlideInfo>,
    sections: Vec<SectionInfo>,
    view: Option<ViewState>,
    title: String,
    notes: Option<(u64, String)>,
    proofing: Option<crate::spell::Proofing>,
}

pub struct DocEntry {
    /// Vim: the change whose insert is being typed (`vim::end_insert`).
    pub vim_insert: Option<crate::vim::InsertMark>,
    pub id: DocId,
    pub s: Session,
    pub format: String,
    pub read_only: bool,
    pub sent: Sent,
    pub cites: key_office_kit::cite::CiteIds,
    pub crop: Option<CropMode>,
    /// A double or triple click pressed: run at the release, as egui's canvas does.
    pub pending_click: Option<PointerKind>,
    /// Where the pointer went down (a click is a press and release in one place).
    pub press: Option<(f64, f64)>,
    /// Live preview (`cmd.preview`): the deck as if a command ran.
    pub preview: Option<Arc<Presentation>>,
    /// The copies autosaves wrote, by the revision they answered with (for `doc.markSaved`).
    pub autosaved: Vec<(u64, Arc<Presentation>)>,
    /// The recovery record the UI was told about (`doc.recovery`).
    pub recovery_sent: Option<String>,
    /// The deck the recovery copy was last written from, and when.
    pub recovery_copied: Option<(Arc<Presentation>, std::time::Instant)>,
    /// When the deck first became dirty since its last copy.
    pub dirty_since: Option<std::time::Instant>,
    /// The notes pane: the width the notes are laid out at (`notes.view`).
    pub notes_view: crate::notes::NotesView,
    /// Check spelling as you type (`proof.check`).
    pub proof_on: bool,
    /// The marks' squiggles as last laid out.
    pub proof_lines: crate::spell::Lines,
    /// The language runs without one are checked in, for the deck it was found in.
    pub proof_lang: Option<(usize, String)>,
    /// Paragraphs of the last patch's marks were still being checked.
    pub proof_pending: bool,
    /// The comment Previous / Next Comment last went to (`(slide, index)`), where the ribbon's
    /// buttons step from.
    pub comment_at: Option<(usize, usize)>,
    /// Set Transparent Color, Draw Table or the table Eraser ([`crate::modes`]).
    pub mode: Option<crate::modes::Mode>,
}

/// The deck's slide revisions by slide id, for thumbnails while a master view shows.
fn slide_revs(snaps: &Snaps, doc: DocId, sent: &[SlideInfo], p: &Presentation, target: Target) -> Vec<u64> {
    let snap = snaps.get(doc);
    p.slides
        .iter()
        .enumerate()
        .map(|(i, s)| {
            if target == Target::Slides
                && let Some(sn) = &snap
                && let Some(ss) = sn.surfaces.get(i).filter(|ss| ss.surface == Surface::Slide(i))
            {
                return ss.rev;
            }
            sent.iter().find(|x| x.id == u64::from(s.id.0)).map_or(0, |x| x.thumb_rev)
        })
        .collect()
}

fn view_state(s: &Session) -> ViewState {
    let Some(st) = s.active() else { return ViewState::default() };
    let p = &st.doc;
    let target = st.selection.target;
    let mode = match target {
        Target::Slides => "slides",
        Target::Master { .. } | Target::Layout { .. } => "slideMaster",
        Target::Handout => "handoutMaster",
        Target::NotesMaster => "notesMaster",
    };
    let surfaces = (target != Target::Slides).then(|| {
        crate::render::surfaces(p, target)
            .into_iter()
            .map(|sf| match sf {
                Surface::Layout { master, layout } => {
                    let m = p.masters.get(master);
                    let name = match layout {
                        Some(l) => m.and_then(|m| m.layouts.get(l)).map(|l| l.name.clone()),
                        None => m.map(|m| m.name.clone()),
                    };
                    json!({"kind": if layout.is_some() { "layout" } else { "master" }, "master": master, "layout": layout, "name": name})
                }
                Surface::PageMaster(t) => json!({"kind": if t == Target::Handout { "handout" } else { "notesMaster" }, "master": 0}),
                Surface::Slide(i) => json!({"kind": "slide", "index": i}),
            })
            .collect()
    });
    ViewState {
        mode: mode.into(),
        current: crate::geometry::edited_surface(st),
        surfaces,
        tool: serde_json::to_value(&s.tool.kind).unwrap_or(Value::Null),
        guides: p.guides.iter().map(|g| json!({"vertical": g.vertical, "pos": g.pos})).collect(),
        snap_to_grid: s.prefs.snap_to_grid,
        grid_spacing: s.prefs.grid_spacing,
        smart_guides: s.prefs.smart_guides,
        extra: None,
    }
}

impl DocEntry {
    pub fn new(id: DocId, s: Session, format: &str) -> DocEntry {
        DocEntry {
            id,
            s,
            format: format.into(),
            read_only: false,
            sent: Sent::default(),
            cites: Default::default(),
            crop: None,
            pending_click: None,
            press: None,
            preview: None,
            autosaved: Vec::new(),
            recovery_sent: None,
            recovery_copied: None,
            dirty_since: None,
            notes_view: Default::default(),
            proof_on: key_office_kit::proof::check_as_you_type(),
            proof_lines: Default::default(),
            proof_lang: None,
            proof_pending: false,
            comment_at: None,
            mode: None,
            vim_insert: None,
        }
    }

    /// What the commands' states read beside the session.
    pub fn host_view(&self) -> crate::states::HostView {
        crate::states::HostView {
            crop: self.crop.is_some(),
            comment_at: self.comment_at,
            proof_on: self.proof_on,
            mode: self.mode.map(|m| m.command()),
        }
    }

    /// The proofing marks the UI was last sent.
    pub fn sent_proofing(&self) -> &[crate::spell::ProofMark] {
        self.sent.proofing.as_ref().map_or(&[], |p| p.marks.as_slice())
    }

    pub fn title(&self) -> String {
        self.s.active().map(|d| d.title()).unwrap_or_default()
    }

    pub fn path(&self) -> Option<String> {
        self.s.active().and_then(|d| d.path.clone())
    }

    pub fn dirty(&self) -> bool {
        self.s.active().is_some_and(|d| d.is_dirty())
    }

    /// After anything that may have changed the deck: every slide keeps a link key of its own
    /// (a duplicated or pasted slide gets a new one). Part of the edit that made the slide: no
    /// undo step of its own.
    pub fn after_edit(&mut self) {
        let Some(st) = self.s.active_mut() else { return };
        if crate::slides::needs_keys(&st.doc) {
            let mut p = (*st.doc).clone();
            crate::slides::ensure_keys(&mut p);
            st.doc = Arc::new(p);
        }
        // Leaving crop mode when its picture is gone or no longer the selection.
        if let Some(c) = &self.crop
            && (st.selection.shapes.as_slice() != [c.id] || st.shape(c.id).is_none())
        {
            self.crop = None;
        }
    }

    /// The patch after a call: `full` sends everything (open, `doc.state`), `reveal` asks the UI
    /// to show the selection.
    pub fn patch(&mut self, snaps: &Snaps, full: bool, reveal: bool) -> Patch {
        if full {
            self.sent = Sent::default();
        }
        let format = crate::geometry::format_state(&mut self.s);
        let requests: Vec<Value> =
            std::mem::take(&mut self.s.ui_requests).into_iter().map(|r| serde_json::to_value(r).unwrap_or(Value::Null)).collect();
        let Some(st) = self.s.active() else { return Patch { doc: self.id, ..Default::default() } };
        let target = st.selection.target;
        let pres = self.preview.clone().unwrap_or_else(|| st.doc.clone());
        let editing = st.selection.text.as_ref().filter(|t| !t.notes).map(|t| t.shape);
        let current = crate::geometry::edited_surface(st);
        let published = snaps.put(self.id, st.revision, pres.clone(), target, current, editing);
        let snap = snaps.get(self.id);
        let pages: Vec<PageSize> = snap.as_ref().map(|s| s.surfaces.iter().map(|x| x.page_size()).collect()).unwrap_or_default();
        let mut patch = Patch {
            doc: self.id,
            rev: st.revision,
            dirty: st.is_dirty(),
            current: st.selection.slide,
            selection: crate::geometry::selection(&self.s, self.crop.as_ref()),
            feedback: crate::modes::feedback(self.mode, current, crate::geometry::feedback(&self.s)),
            ..Default::default()
        };
        if full || published.layout_changed || pages != self.sent.pages {
            patch.pages = Some(pages.clone());
            self.sent.pages = pages;
        }
        if !published.changed.is_empty() && !full {
            patch.changed_pages = Some(ChangedPages::List(published.changed));
            patch.changed_rects =
                Some(published.rects.iter().map(|(page, r)| PageRect { page: *page, x: r.x0, y: r.y0, w: r.width(), h: r.height() }).collect());
        }
        let revs = slide_revs(snaps, self.id, &self.sent.slides, &pres, target);
        let slides = crate::slides::list(&pres, &revs);
        if full || slides != self.sent.slides {
            patch.slides = Some(slides.clone());
            self.sent.slides = slides;
        }
        let sections = crate::slides::sections(&pres);
        if full || sections != self.sent.sections {
            patch.sections = Some(sections.clone());
            self.sent.sections = sections;
        }
        let view = view_state(&self.s);
        if full || self.sent.view.as_ref() != Some(&view) {
            patch.view = Some(view.clone());
            self.sent.view = Some(view);
        }
        let title = self.title();
        if full || title != self.sent.title {
            patch.title = Some(title.clone());
            self.sent.title = title;
        }
        if let Some(st) = self.s.active()
            && let Some(sl) = st.current_slide()
        {
            let notes = (u64::from(sl.id.0), sl.notes_text());
            if full || self.sent.notes.as_ref() != Some(&notes) {
                patch.notes = Some(notes.1.clone());
                self.sent.notes = Some(notes);
            }
        }
        if let Some(st) = self.s.active() {
            let width = self.notes_view.width;
            let changed = self.notes_view.changed(st);
            patch.notes_layout = if full && changed.is_none() { self.notes_view.now(st) } else { changed };
            if width >= 1.0 {
                patch.selection.notes = crate::notes::geometry(st, width);
            }
        }
        if let Some(st) = self.s.active() {
            let key = Arc::as_ptr(&st.doc) as usize;
            if self.proof_lang.as_ref().is_none_or(|(k, _)| *k != key) {
                self.proof_lang = Some((key, crate::spell::default_lang(&st.doc)));
            }
            let lang = self.proof_lang.as_ref().map_or("en-US", |(_, l)| l.as_str());
            let marks = if self.proof_on {
                crate::spell::marks(st, lang, self.notes_view.width, &mut self.proof_lines)
            } else {
                crate::spell::Proofing { surface: st.selection.slide, ..Default::default() }
            };
            self.proof_pending = marks.pending;
            if full || self.sent.proofing.as_ref() != Some(&marks) {
                patch.proofing = Some(marks.clone());
                self.sent.proofing = Some(marks);
            }
        }
        if reveal {
            patch.reveal = reveal_rect(&patch);
        }
        let now = crate::states::all(&self.s, &format, self.host_view());
        let diff: BTreeMap<String, CommandState> = if full {
            now.clone()
        } else {
            now.iter().filter(|(k, v)| self.sent.commands.get(*k) != Some(*v)).map(|(k, v)| (k.clone(), v.clone())).collect()
        };
        self.sent.commands = now;
        if !diff.is_empty() {
            patch.commands = Some(diff);
        }
        if !requests.is_empty() {
            patch.ui_requests = Some(requests);
        }
        patch.format = format;
        patch
    }
}

/// What to scroll to: the caret, else the selected objects.
fn reveal_rect(p: &Patch) -> Option<PageRect> {
    if let Some(c) = &p.selection.caret {
        return Some(PageRect { page: c.page, x: c.x, y: c.y, w: 1.0, h: c.h });
    }
    let hs = p.selection.handles.as_ref()?;
    let first = hs.first()?;
    let (mut x0, mut y0, mut x1, mut y1) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
    for h in hs {
        x0 = x0.min(h.rect.x);
        y0 = y0.min(h.rect.y);
        x1 = x1.max(h.rect.x + h.rect.w);
        y1 = y1.max(h.rect.y + h.rect.h);
    }
    Some(PageRect { page: first.rect.page, x: x0, y: y0, w: x1 - x0, h: y1 - y0 })
}

/// Runs `f` as one undo step called `label`: the engine commands it runs and its direct edits
/// alike. On an error the deck, selection and history are as they were.
pub fn as_one_step<T>(s: &mut Session, label: &str, f: impl FnOnce(&mut Session) -> Result<T, String>) -> Result<T, String> {
    s.settle_composition();
    let before = s.active().cloned().ok_or("no presentation open")?;
    let r = f(s);
    let Some(st) = s.active_mut() else { return r };
    if st.uid != before.uid {
        return r;
    }
    match r {
        Err(e) => {
            if !Arc::ptr_eq(&st.doc, &before.doc) {
                st.doc = before.doc;
                st.selection = before.selection;
                st.revision += 1;
            }
            st.history = before.history;
            Err(e)
        }
        Ok(v) => {
            if !Arc::ptr_eq(&before.doc, &st.doc) {
                st.history = before.history;
                st.history.undo.push(HistoryEntry { label: label.into(), doc: before.doc, selection: before.selection, vertex_kind: None });
                st.history.redo.clear();
                if st.history.undo.len() > st.history.limit.max(1) {
                    st.history.undo.remove(0);
                }
            }
            Ok(v)
        }
    }
}

/// Engine commands run as one undo step (`cmd.runSteps`, a crop drop): all or nothing.
pub fn run_steps(s: &mut Session, label: &str, steps: &[(String, Value)]) -> Result<Vec<Value>, String> {
    as_one_step(s, label, |s| {
        let mut out = Vec::with_capacity(steps.len());
        for (id, params) in steps {
            if crate::states::declined(id) {
                return Err(format!("{id}: {}", crate::states::KEY_OWNS_FILES));
            }
            out.push(s.execute(id, params).map_err(|e| format!("{id}: {e}"))?);
        }
        Ok(out)
    })
}

/// A direct edit of the deck as one undo step.
pub fn host_edit<T>(
    s: &mut Session,
    label: &str,
    f: impl FnOnce(&mut Presentation, &mut deckcraft_engine::Selection) -> Result<T, String>,
) -> Result<T, String> {
    as_one_step(s, label, |s| {
        let mut err = None;
        let r = s.edit(|p, sel| {
            f(p, sel).map_err(|e| {
                err = Some(e.clone());
                deckcraft_engine::EngineError::Other(e)
            })
        });
        r.map_err(|e| err.unwrap_or_else(|| e.to_string()))
    })
}

/// Autosaved copies kept for `doc.markSaved`.
pub const KEEP_AUTOSAVED: usize = 8;

/// The open decks, by id.
pub type Docs = HashMap<DocId, DocEntry>;
