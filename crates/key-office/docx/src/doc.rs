//! One open document: its engine session, what the UI was last told, and the patch that tells it
//! what changed since.

use std::collections::BTreeMap;
use std::hash::{Hash, Hasher};
use std::sync::Arc;

use serde_json::{Value, json};
use wordcraft_doc::{Document, PartKind, StoryRef};
use wordcraft_engine::{Selection, Session};
use wordcraft_layout::{DocLayout, Page, Placed, ViewMode};

use crate::protocol::{
    Caret, ChangedPages, CommandState, DocId, FormatState, Handle, ListState, PageRect, PageSize, Patch, SelectionGeometry, ViewState,
};
use crate::render::{RenderSnap, Snapshots};
use crate::states;

/// What the last patch told the UI.
#[derive(Default)]
struct Sent {
    document_id: u64,
    pages: Vec<PageSize>,
    prints: Vec<u64>,
    /// Kept alive so the paragraph-layout pointers in `prints` cannot be reused.
    layout: Option<Arc<DocLayout>>,
    render_key: u64,
    commands: BTreeMap<String, CommandState>,
    view: Option<ViewState>,
    title: String,
    sel: Option<Selection>,
    words: Option<(u64, usize)>,
    words_at: Option<std::time::Instant>,
    /// Proofing issues and missing fonts, counted with the words.
    checks: Option<(usize, usize)>,
}

/// A live preview (gallery hover): the document as the command would leave it.
pub struct Preview {
    pub doc: Document,
    pub sel: Selection,
    pub layout: Arc<DocLayout>,
}

pub struct DocEntry {
    pub id: DocId,
    pub s: Session,
    pub format: String,
    pub read_only: bool,
    /// The host's revision: bumped whenever the pages' pictures may have changed.
    pub rev: u64,
    /// The revision each page last changed at (tiles of unchanged pages stay cached).
    pub page_revs: Vec<u64>,
    pub preview: Option<Preview>,
    pub preedit: Option<(String, usize)>,
    pub pointer: crate::pointer::PointerState,
    pub cites: crate::cite::CiteIds,
    /// The word count shown is older than the document: the idle tick counts again and sends it.
    pub stats_pending: bool,
    /// Word's sources part as the file had it, and the sources and citation style as they
    /// opened: saves put it back (see `package::restore_sources`).
    pub kept_sources: Option<(crate::package::KeptSources, Vec<wordcraft_doc::Source>, Option<String>)>,
    /// The recovery record last announced (`doc.recovery`).
    pub recovery_sent: Option<String>,
    sent: Sent,
}

impl DocEntry {
    pub fn new(id: DocId, s: Session, format: &str) -> Self {
        DocEntry {
            id,
            s,
            format: format.to_string(),
            read_only: false,
            rev: 1,
            page_revs: Vec::new(),
            preview: None,
            preedit: None,
            pointer: Default::default(),
            cites: Default::default(),
            stats_pending: false,
            kept_sources: None,
            recovery_sent: None,
            sent: Sent::default(),
        }
    }

    pub fn title(&self) -> String {
        self.s.documents().into_iter().find(|d| d.active).map(|d| d.title).unwrap_or_else(|| "Document".into())
    }

    pub fn page_sizes(&mut self) -> Vec<PageSize> {
        self.s.layout().pages.iter().map(|p| PageSize { w: p.w, h: p.h }).collect()
    }

    /// The layout the pages are drawn from now (a preview's while one shows).
    pub fn shown_layout(&mut self) -> Arc<DocLayout> {
        match &self.preview {
            Some(p) => p.layout.clone(),
            None => self.s.layout(),
        }
    }

    /// Builds the patch for what changed since the last one. `full` sends every command state;
    /// `reveal` asks the UI to scroll to the caret when the selection moved.
    pub fn patch(&mut self, snaps: &Snapshots, full: bool, reveal: bool) -> Patch {
        let trace = std::env::var_os("KEY_DOCX_TRACE").is_some();
        let t0 = std::time::Instant::now();
        let layout = self.shown_layout();
        let t_layout = t0.elapsed();
        let pages: Vec<PageSize> = layout.pages.iter().map(|p| PageSize { w: p.w, h: p.h }).collect();
        let prints: Vec<u64> = layout.pages.iter().map(page_print).collect();
        let opts = render_options(&self.s);
        let render_key = options_key(&self.s, &opts, self.preview.is_some());
        let replaced = self.sent.document_id != self.s.document_id();
        let all = replaced || render_key != self.sent.render_key || self.sent.layout.is_none();
        let changed: Vec<usize> = if all {
            (0..pages.len()).collect()
        } else {
            (0..pages.len()).filter(|&i| self.sent.prints.get(i) != prints.get(i) || self.sent.pages.get(i) != pages.get(i)).collect()
        };
        let pages_changed = pages != self.sent.pages;
        let mut patch = Patch { doc: self.id, ..Default::default() };
        if !changed.is_empty() || pages_changed || all {
            self.rev += 1;
            self.page_revs.resize(pages.len(), self.rev);
            for &i in &changed {
                self.page_revs[i] = self.rev;
            }
            let doc = match &self.preview {
                Some(p) => p.doc.clone(),
                None => self.s.doc.clone(),
            };
            snaps.put(self.id, RenderSnap { rev: self.rev, doc: Arc::new(doc), layout: layout.clone(), opts, page_revs: self.page_revs.clone() });
            if !all {
                let old = self.sent.layout.clone();
                let mut rects = Vec::new();
                for &i in &changed {
                    let (Some(new_page), Some(old_page)) = (layout.pages.get(i), old.as_ref().and_then(|l| l.pages.get(i))) else {
                        if let Some(p) = layout.pages.get(i) {
                            rects.push(PageRect { page: i, x: 0.0, y: 0.0, w: p.w, h: p.h });
                        }
                        continue;
                    };
                    rects.extend(changed_rects(i, old_page, new_page));
                }
                patch.changed_rects = Some(rects);
            }
            patch.changed_pages = Some(if all { ChangedPages::All("all".into()) } else { ChangedPages::List(changed) });
        }
        if pages_changed || full {
            patch.pages = Some(pages.clone());
        }
        self.sent.document_id = self.s.document_id();
        self.sent.pages = pages;
        self.sent.prints = prints;
        self.sent.layout = Some(layout.clone());
        self.sent.render_key = render_key;
        patch.rev = self.rev;
        patch.dirty = self.s.dirty;
        let t_pages = t0.elapsed();
        patch.selection = self.selection(&layout);
        patch.format = self.format_state(&layout);
        let t_format = t0.elapsed();
        // Commands.
        let now = states::all(&mut self.s);
        if trace {
            eprintln!(
                "patch: layout {:?} pages {:?} sel+format {:?} states {:?}",
                t_layout,
                t_pages - t_layout,
                t_format - t_pages,
                t0.elapsed() - t_format
            );
        }
        let diff: BTreeMap<String, CommandState> = if full {
            now.clone()
        } else {
            now.iter().filter(|(k, v)| self.sent.commands.get(*k) != Some(*v)).map(|(k, v)| (k.clone(), v.clone())).collect()
        };
        self.sent.commands = now;
        if !diff.is_empty() {
            patch.commands = Some(diff);
        }
        // Engine requests.
        let requests: Vec<Value> = std::mem::take(&mut self.s.ui_requests).into_iter().map(ui_request).collect();
        if !requests.is_empty() {
            patch.ui_requests = Some(requests);
        }
        let view = view_state(&self.s);
        if full || self.sent.view.as_ref() != Some(&view) {
            patch.view = Some(view.clone());
        }
        self.sent.view = Some(view);
        let title = self.title();
        if full || title != self.sent.title {
            patch.title = Some(title.clone());
        }
        self.sent.title = title;
        let sel = self.s.sel.clone();
        if reveal && self.sent.sel.as_ref() != Some(&sel) {
            patch.reveal = patch
                .selection
                .caret
                .as_ref()
                .map(|c| PageRect { page: c.page, x: c.x, y: c.y, w: 1.0, h: c.h })
                .or_else(|| patch.selection.rects.first().cloned());
        }
        self.sent.sel = Some(sel);
        patch
    }

    fn selection(&mut self, layout: &DocLayout) -> SelectionGeometry {
        let s = &self.s;
        let sel = self.preview.as_ref().map_or(&s.sel, |p| &p.sel);
        let doc = self.preview.as_ref().map_or(&s.doc, |p| &p.doc);
        let hint = s.page_hint;
        let mut g = SelectionGeometry { collapsed: sel.is_collapsed(), ..Default::default() };
        let mut handles = Vec::new();
        // The caret.
        if let Some(m) = s.math.as_ref().filter(|_| self.preview.is_none())
            && let Some(bx) = layout.equation_box(&m.at, hint)
        {
            if let Some(slot) = bx.math.slot(&m.pos.path, m.pos.off) {
                g.caret = Some(Caret { page: bx.page, x: bx.x + slot.x, y: bx.base - slot.y - slot.a, h: slot.a + slot.d, rtl: None, slant: None });
            }
            g.collapsed = true;
            handles.push(Handle {
                kind: "equation".into(),
                rect: PageRect { page: bx.page, x: bx.x, y: bx.top, w: bx.math.width, h: bx.bottom - bx.top },
                rotation: None,
            });
        } else if let Some(c) = layout.caret_on(&sel.focus, hint) {
            let rtl = doc.para_at(&sel.focus).and_then(|p| p.props.bidi).filter(|b| *b);
            g.caret = Some(Caret { page: c.page, x: c.x, y: c.top, h: c.height.max(c.width), rtl, slant: None });
        }
        // Range rects.
        let object = wordcraft_engine::cmd::objects::object_selection(s).map(|(p, o)| (p, o.clone()));
        if self.preview.is_some() {
            let (a, b) = sel.ordered();
            if a != b {
                g.rects = rects(wordcraft_engine::cmd::table_mouse::selection_rects(layout, doc, &a, &b, hint));
            }
        } else if let Some((pos, obj)) = &object {
            if let Some(hit) = layout.object(pos, hint) {
                let kind = match obj {
                    wordcraft_doc::InlineObject::Image { .. } => "picture",
                    wordcraft_doc::InlineObject::Shape { story: Some(_), .. } => "textBox",
                    wordcraft_doc::InlineObject::Graphic { graphic, .. } if graphic.chart.is_some() => "chart",
                    _ => "shape",
                };
                let spin = hit.spin.deg;
                handles.push(Handle {
                    kind: kind.into(),
                    rect: PageRect { page: hit.page, x: hit.rect.x, y: hit.rect.y, w: hit.rect.w, h: hit.rect.h },
                    rotation: (spin.abs() > 0.01).then_some(spin),
                });
            }
            for other in wordcraft_engine::cmd::objects::picked_objects(s) {
                if other == *pos {
                    continue;
                }
                if let Some(hit) = layout.object(&other, hint) {
                    handles.push(Handle {
                        kind: "shape".into(),
                        rect: PageRect { page: hit.page, x: hit.rect.x, y: hit.rect.y, w: hit.rect.w, h: hit.rect.h },
                        rotation: None,
                    });
                }
            }
        } else if let Some(range) = s.cell_range() {
            let cells = rects(wordcraft_engine::cmd::table_mouse::cell_rects(layout, &s.doc, range));
            handles.extend(cells.iter().map(|r| Handle { kind: "cell".into(), rect: r.clone(), rotation: None }));
            g.rects = cells;
        } else if !sel.is_collapsed() {
            g.rects = match s.column_segments() {
                Some(segs) => {
                    let r: Vec<_> = segs.iter().flat_map(|(a, b)| layout.selection_rects(&s.doc, a, b, hint)).collect();
                    let r = rects(r);
                    handles.extend(r.iter().map(|r| Handle { kind: "column".into(), rect: r.clone(), rotation: None }));
                    r
                }
                None => {
                    let (a, b) = sel.ordered();
                    rects(wordcraft_engine::cmd::table_mouse::selection_rects(layout, &s.doc, &a, &b, hint))
                }
            };
        }
        if !sel.is_collapsed() && self.preview.is_none() {
            let text = s.selected_text();
            g.text = Some(text.chars().take(10_000).collect());
        }
        if let Some((page, r, deg)) = self.pointer.live
            && let Some(h) = handles.first_mut()
            && matches!(h.kind.as_str(), "picture" | "shape" | "textBox" | "chart")
        {
            h.rect = PageRect { page, x: r.x, y: r.y, w: r.w, h: r.h };
            h.rotation = (deg.abs() > 0.01).then_some(deg);
        }
        if !handles.is_empty() {
            g.handles = Some(handles);
        }
        g
    }

    /// The proofing issues the layout marks (each paragraph once).
    fn issue_count(layout: &wordcraft_layout::DocLayout) -> usize {
        let mut seen = std::collections::HashSet::new();
        let mut issues = 0;
        for p in &layout.pages {
            for it in &p.items {
                if let Placed::Lines { para, .. } = it
                    && seen.insert(Arc::as_ptr(para) as usize)
                {
                    issues += para.issues.len();
                }
            }
        }
        issues
    }

    /// Counts the proofing issues again (the spelling checker's answers came in), not the words.
    pub fn count_issues(&mut self) {
        let layout = self.s.layout();
        if let Some((issues, _)) = &mut self.sent.checks {
            *issues = Self::issue_count(&layout);
        }
    }

    /// Counts the words now.
    pub fn count_words(&mut self) -> usize {
        let w = self.s.word_count();
        let layout = self.s.layout();
        let issues = Self::issue_count(&layout);
        let missing = wordcraft_engine::cmd::font::missing_fonts(&self.s.doc, &layout).len();
        self.sent.checks = Some((issues, missing));
        self.sent.words = Some((self.s.rev(), w));
        self.sent.words_at = Some(std::time::Instant::now());
        self.stats_pending = false;
        w
    }

    fn format_state(&mut self, layout: &DocLayout) -> FormatState {
        let st = wordcraft_engine::cmd::format::state(&self.s);
        let b = |k: &str| st.get(k).and_then(Value::as_bool);
        let str_ = |k: &str| st.get(k).and_then(Value::as_str).map(str::to_string);
        let rp = wordcraft_engine::cmd::para::selection_para(&self.s);
        let lists = wordcraft_engine::cmd::para::list_buttons(&self.s.doc, rp.numbering);
        let align = match rp.align.visual(rp.bidi) {
            wordcraft_doc::props::Align::Left => "left",
            wordcraft_doc::props::Align::Center => "center",
            wordcraft_doc::props::Align::Right => "right",
            wordcraft_doc::props::Align::Justify => "justify",
            wordcraft_doc::props::Align::Distribute => "distribute",
        };
        let line_spacing = match rp.line_spacing {
            wordcraft_doc::props::LineSpacing::Multiple(m) => Some(m),
            _ => None,
        };
        let list = rp.numbering.filter(|n| n.num != 0).map(|n| ListState {
            kind: if lists.multilevel {
                "multilevel"
            } else if lists.bullets {
                "bullet"
            } else {
                "number"
            }
            .into(),
            level: u32::from(n.level),
        });
        let mut extra = BTreeMap::new();
        for k in ["fontShownAs", "fontEastAsia", "styleName", "underlineColor", "spacing", "kern", "hidden", "noProof", "border", "emphasisMark"] {
            if let Some(v) = st.get(k) {
                extra.insert(k.to_string(), v.clone());
            }
        }
        extra.insert("contexts".into(), json!(contexts(&self.s)));
        extra.insert("detectLanguage".into(), json!(self.s.prefs.detect_language));
        extra.insert(
            "para".into(),
            json!({"left": rp.indent_left, "right": rp.indent_right, "firstLine": rp.indent_first, "before": rp.space_before, "after": rp.space_after}),
        );
        if let Some((_, o)) = wordcraft_engine::cmd::objects::object_selection(&self.s)
            && let Some((w, h, _)) = o.frame()
        {
            extra.insert("objectSize".into(), json!({"width": w, "height": h}));
        }
        if let Some(c) = cell_rect(&self.s, layout) {
            extra.insert("cellSize".into(), json!({"width": c.w, "height": c.h}));
        }
        if let Some(sect) = crate::states::section_at(&self.s) {
            extra.insert("headerFooter".into(), json!({"header": sect.header, "footer": sect.footer}));
        }
        if let Some(link) = link_at_selection(&self.s) {
            extra.insert("link".into(), json!(link));
        }
        let (in_field, in_toc) = field_at(&self.s);
        extra.insert("inField".into(), json!(in_field));
        extra.insert("inToc".into(), json!(in_toc));
        if let Some((issues, missing)) = self.sent.checks {
            extra.insert("proofingIssues".into(), json!(issues));
            extra.insert("missingFonts".into(), json!(missing));
        }
        extra.insert("inTable".into(), json!(self.s.sel.focus.path.0.len() >= 4));
        extra.insert("bidi".into(), json!(rp.bidi));
        extra.insert("lineSpacingRule".into(), serde_json::to_value(rp.line_spacing).unwrap_or(Value::Null));
        let rev = self.s.rev();
        let recent = self.sent.words_at.is_some_and(|t| t.elapsed() < std::time::Duration::from_millis(1500));
        let words = match self.sent.words {
            Some((r, w)) if r == rev => w,
            // Counting a long document on every keystroke costs; the idle tick catches up.
            Some((_, w)) if recent => {
                self.stats_pending = true;
                w
            }
            _ => self.count_words(),
        };
        extra.insert("stats".into(), json!({"words": words}));
        extra.insert("page".into(), json!(layout.caret_on(&self.s.sel.focus, self.s.page_hint).map(|c| c.page)));
        extra.insert("story".into(), json!(story_kind(&self.s)));
        extra.insert("trackChanges".into(), json!(self.s.doc.settings.track_changes));
        extra.insert("formatPainter".into(), json!(self.s.painter.as_ref().map(|(_, _, sticky)| if *sticky { "sticky" } else { "once" })));
        if let Some((text, cursor)) = &self.preedit {
            let typing = layout.typing_style(&self.s.sel.focus, self.s.page_hint);
            extra.insert(
                "composition".into(),
                json!({
                    "text": text, "cursor": cursor,
                    "size": typing.as_ref().map(|(r, _)| r.size),
                    "baseline": typing.as_ref().map(|(_, b)| *b),
                    "font": st.get("font"),
                }),
            );
        }
        FormatState {
            font: str_("font"),
            size: st.get("size").and_then(Value::as_f64).map(|v| v as f32),
            bold: b("bold"),
            italic: b("italic"),
            underline: Some(if b("underline") == Some(true) { "single" } else { "none" }.into()),
            strike: b("strike"),
            double_strike: Some(false),
            superscript: b("superscript"),
            subscript: b("subscript"),
            small_caps: b("smallCaps"),
            all_caps: b("caps"),
            color: str_("color"),
            highlight: str_("highlight"),
            style: str_("styleName").or_else(|| str_("style")),
            char_style: None,
            align: Some(align.into()),
            line_spacing,
            list,
            lang: Some(str_("lang")),
            extra: Some(extra),
        }
    }
}

fn rects(r: Vec<(usize, wordcraft_geom::Rect)>) -> Vec<PageRect> {
    r.into_iter().map(|(page, r)| PageRect { page, x: r.x, y: r.y, w: r.w, h: r.h }).collect()
}

/// The kind of story the caret is in.
pub fn story_kind(s: &Session) -> &'static str {
    match s.sel.focus.story {
        StoryRef::Body => "body",
        StoryRef::Part(id) => match s.doc.parts.get(&id).map(|p| p.kind) {
            Some(PartKind::Header) => "header",
            Some(PartKind::Footer) => "footer",
            Some(PartKind::Footnote) => "footnote",
            Some(PartKind::Endnote) => "endnote",
            Some(PartKind::TextBox) => "textBox",
            _ => "other",
        },
    }
}

/// The contextual ribbon tabs the selection calls for.
pub fn contexts(s: &Session) -> Vec<&'static str> {
    let mut out = Vec::new();
    if s.sel.focus.path.0.len() >= 4 || s.cell_range().is_some() {
        out.push("table");
    }
    if let Some((_, o)) = wordcraft_engine::cmd::objects::object_selection(s) {
        match o {
            wordcraft_doc::InlineObject::Image { .. } => out.push("picture"),
            wordcraft_doc::InlineObject::Shape { story: Some(_), .. } => {
                out.push("shape");
                out.push("textBox");
            }
            wordcraft_doc::InlineObject::Graphic { graphic, .. } if graphic.chart.is_some() => out.push("chart"),
            wordcraft_doc::InlineObject::Graphic { graphic, .. } if graphic.smart_art.is_some() => out.push("smartArt"),
            o if o.is_canvas() => {
                out.push("shape");
                out.push("canvas");
            }
            _ => out.push("shape"),
        }
    } else if story_kind(s) == "textBox" {
        out.push("shape");
        out.push("textBox");
    }
    if s.math.is_some() {
        out.push("equation");
    }
    if matches!(story_kind(s), "header" | "footer") {
        out.push("headerFooter");
    }
    out
}

/// An engine UI request as the protocol's `UiRequest`: `{open: X, …}` becomes a dialog request.
pub fn ui_request(v: Value) -> Value {
    let Value::Object(mut m) = v else { return json!({"kind": "value", "value": v}) };
    if let Some(Value::String(name)) = m.get("open").cloned() {
        m.insert("kind".into(), json!("dialog"));
        m.insert("id".into(), json!(name));
    } else if !m.contains_key("kind") {
        let first = m.keys().next().cloned().unwrap_or_else(|| "unknown".into());
        m.insert("kind".into(), json!(first));
    }
    Value::Object(m)
}

pub fn view_state(s: &Session) -> ViewState {
    let v = &s.view;
    let mode = if v.read_mode {
        "read"
    } else if v.focus_mode {
        "focus"
    } else {
        match v.mode {
            ViewMode::Print => "print",
            ViewMode::Web => "web",
            ViewMode::Draft => "draft",
            ViewMode::Read => "read",
            ViewMode::Outline => "outline",
        }
    };
    let mut extra = BTreeMap::new();
    extra.insert("fit".into(), json!(v.fit));
    extra.insert("singleColumn".into(), json!(v.single_column));
    extra.insert("multiPage".into(), json!(v.multi_page));
    extra.insert("readMode".into(), json!(v.read_mode));
    extra.insert("focusMode".into(), json!(v.focus_mode));
    extra.insert("fullScreen".into(), json!(v.full_screen || v.full_screen_view));
    extra.insert("hideWhiteSpace".into(), json!(v.hide_white_space));
    extra.insert("fieldCodes".into(), json!(v.field_codes));
    extra.insert("showMarkup".into(), json!(v.show_markup));
    extra.insert("darkMode".into(), json!(v.dark_mode));
    extra.insert("tableGridlines".into(), json!(v.table_gridlines));
    extra.insert("stylesPane".into(), json!(v.styles_pane));
    extra.insert("commentsPane".into(), json!(v.comments_pane));
    extra.insert("trackChangesPane".into(), json!(v.track_changes_pane));
    extra.insert("proofing".into(), json!(v.proofing));
    ViewState {
        mode: mode.into(),
        zoom: v.zoom,
        show_marks: v.marks,
        rulers: v.ruler,
        gridlines: v.gridlines,
        navigation_pane: v.nav_pane,
        page_movement: Some(if v.multi_page { "sideToSide" } else { "vertical" }.into()),
        dark_page: Some(dark_page(s)),
        extra: Some(extra),
    }
}

fn dark_page(s: &Session) -> bool {
    use wordcraft_engine::cmd::view::ReadPageColor;
    let v = &s.view;
    if v.read_mode { v.read_page_color == ReadPageColor::Inverse } else { v.dark_mode }
}

/// Render options for on-screen pages (egui's `page_render_options`).
pub fn render_options(s: &Session) -> wordcraft_render::RenderOptions {
    let mut opts = wordcraft_render::RenderOptions {
        text_darkening: cfg!(target_os = "macos"),
        hinting: cfg!(all(unix, not(target_os = "macos"))),
        ..Default::default()
    };
    opts.display.marks = s.view.marks;
    opts.display.always = s.prefs.marks;
    opts.display.placeholders = true;
    opts.display.markup = s.view.show_markup;
    opts.display.hide_ink = s.view.hide_ink || s.view.draw.replay;
    opts.display.revisions = s.prefs.markup.clone();
    opts.dark = dark_page(s);
    opts.dark_paper = wordcraft_render::DARK_PAPER;
    if !opts.dark {
        opts.paper = s.prefs.paper_color.color();
    }
    if s.view.read_mode {
        use wordcraft_engine::cmd::view::ReadPageColor;
        opts.read_paper = Some(match s.view.read_page_color {
            ReadPageColor::None => s.prefs.paper_color.color(),
            ReadPageColor::Sepia => wordcraft_render::SEPIA_PAPER,
            ReadPageColor::Inverse => wordcraft_doc::props::Rgb::WHITE,
        });
    }
    let dim_body = matches!(story_kind(s), "header" | "footer");
    opts.display.dim_header = !dim_body;
    opts.display.dim_body = dim_body;
    opts
}

/// What, besides the layout, changes every page's picture: the render options and the
/// document-wide page look (page colour, watermark, page borders).
fn options_key(s: &Session, opts: &wordcraft_render::RenderOptions, preview: bool) -> u64 {
    let mut h = std::collections::hash_map::DefaultHasher::new();
    format!("{opts:?}").hash(&mut h);
    format!("{:?}{:?}", s.doc.settings.page_color, s.doc.settings.watermark).hash(&mut h);
    preview.hash(&mut h);
    h.finish()
}

/// A cheap fingerprint of what a page draws: paragraph layouts by identity (the layout cache
/// keeps an unchanged paragraph's), everything else by value.
fn page_print(p: &Page) -> u64 {
    let mut h = std::collections::hash_map::DefaultHasher::new();
    (p.w.to_bits(), p.h.to_bits(), p.number, p.markup.to_bits()).hash(&mut h);
    for list in [&p.items, &p.header, &p.footer] {
        list.len().hash(&mut h);
        for it in list {
            item_print(it, &mut h);
        }
    }
    h.finish()
}

/// Hashes formatted text without building a string (every placed item of every page is hashed on
/// each patch: a long document's thousands of small allocations a keystroke).
fn debug_hash(h: &mut impl Hasher, args: std::fmt::Arguments<'_>) {
    struct W<'a, H: Hasher>(&'a mut H);
    impl<H: Hasher> std::fmt::Write for W<'_, H> {
        fn write_str(&mut self, s: &str) -> std::fmt::Result {
            self.0.write(s.as_bytes());
            Ok(())
        }
    }
    let _ = std::fmt::Write::write_fmt(&mut W(h), args);
}

fn item_print(it: &Placed, h: &mut impl Hasher) {
    let rect = |r: &wordcraft_geom::Rect, h: &mut _| [r.x, r.y, r.w, r.h].map(f32::to_bits).hash(h);
    match it {
        // The common items hashed field by field (formatting every item of every page cost
        // milliseconds a keystroke on a long document).
        Placed::Lines { story, path, para, l0, l1, x, y, turn } => {
            0u8.hash(h);
            (Arc::as_ptr(para) as usize, l0, l1, x.to_bits(), y.to_bits(), story, path, turn).hash(h);
        }
        Placed::Graphic { rect: r, graphic, path, off, spin, .. } => {
            1u8.hash(h);
            (Arc::as_ptr(graphic) as usize, off, path).hash(h);
            rect(r, h);
            debug_hash(h, format_args!("{spin:?}"));
        }
        Placed::Cell { rect: r, covered, table, row, cell, story, clip } => {
            3u8.hash(h);
            (covered, table, row, cell, story, clip).hash(h);
            rect(r, h);
        }
        Placed::Rule { x0, y0, x1, y1, border } => {
            4u8.hash(h);
            [x0, y0, x1, y1, &border.width, &border.space].map(|v| v.to_bits()).hash(h);
            (border.style, border.color).hash(h);
        }
        Placed::Fill { rect: r, color } => {
            5u8.hash(h);
            color.hash(h);
            rect(r, h);
        }
        Placed::Clip { rect, spin, items } => {
            2u8.hash(h);
            debug_hash(h, format_args!("{rect:?}{spin:?}"));
            for i in items {
                item_print(i, h);
            }
        }
        other => debug_hash(h, format_args!("{other:?}")),
    }
}

fn item_hash(it: &Placed) -> u64 {
    let mut h = std::collections::hash_map::DefaultHasher::new();
    item_print(it, &mut h);
    h.finish()
}

/// Where an item draws on its page (points), `None` when it can't tell (the whole page then).
fn item_rect(it: &Placed, page: &Page) -> Option<(f32, f32, f32, f32)> {
    let r = |r: &wordcraft_geom::Rect| Some((r.x, r.y, r.x + r.w, r.y + r.h));
    match it {
        Placed::Lines { para, l0, l1, y, turn, .. } => {
            if format!("{turn:?}") != format!("{:?}", wordcraft_doc::props::TextDirection::default()) {
                return None;
            }
            let first = para.lines.get(*l0)?;
            let last = para.lines.get(l1.saturating_sub(1).max(*l0))?;
            // Whole width: labels, marks and squiggles reach past the text.
            Some((0.0, *y - 2.0, page.w, *y + (last.top + last.height - first.top) + 2.0))
        }
        Placed::Fill { rect, .. } | Placed::Cell { rect, .. } => r(rect),
        Placed::Rule { x0, y0, x1, y1, .. } => Some((x0.min(*x1) - 3.0, y0.min(*y1) - 3.0, x0.max(*x1) + 3.0, y0.max(*y1) + 3.0)),
        Placed::Image { rect, spin, .. }
        | Placed::Shape { rect, spin, .. }
        | Placed::Graphic { rect, spin, .. }
        | Placed::Clip { rect, spin, .. } => {
            if spin.deg.abs() > 0.01 {
                let (cx, cy) = (rect.x + rect.w / 2.0, rect.y + rect.h / 2.0);
                let d = (rect.w * rect.w + rect.h * rect.h).sqrt() / 2.0;
                return Some((cx - d, cy - d, cx + d, cy + d));
            }
            // Shadows and glows reach a little past the frame.
            Some((rect.x - 12.0, rect.y - 12.0, rect.x + rect.w + 12.0, rect.y + rect.h + 12.0))
        }
        _ => None,
    }
}

/// The areas of a page that differ between two layouts of it: the items only one of them has.
fn changed_rects(index: usize, old: &Page, new: &Page) -> Vec<PageRect> {
    let whole = vec![PageRect { page: index, x: 0.0, y: 0.0, w: new.w, h: new.h }];
    if old.w != new.w || old.h != new.h || old.number != new.number {
        return whole;
    }
    let items = |p: &Page| -> Vec<(u64, Option<(f32, f32, f32, f32)>)> {
        p.items.iter().chain(&p.header).chain(&p.footer).map(|it| (item_hash(it), item_rect(it, p))).collect()
    };
    let (a, b) = (items(old), items(new));
    let mut counts: std::collections::HashMap<u64, i64> = std::collections::HashMap::new();
    for (h, _) in &a {
        *counts.entry(*h).or_default() += 1;
    }
    let mut out = Vec::new();
    let mut seen_new: std::collections::HashMap<u64, i64> = std::collections::HashMap::new();
    for (h, rect) in &b {
        let c = counts.entry(*h).or_default();
        if *c > 0 {
            *c -= 1;
            *seen_new.entry(*h).or_default() += 1;
            continue;
        }
        match rect {
            Some(r) => out.push(*r),
            None => return whole,
        }
    }
    for (h, rect) in &a {
        let c = seen_new.entry(*h).or_default();
        if *c > 0 {
            *c -= 1;
            continue;
        }
        match rect {
            Some(r) => out.push(*r),
            None => return whole,
        }
    }
    if out.is_empty() || out.len() > 64 {
        return whole;
    }
    out.into_iter()
        .map(|(x0, y0, x1, y1)| {
            let (x0, y0) = (x0.max(0.0), y0.max(0.0));
            let (x1, y1) = (x1.min(new.w), y1.min(new.h));
            PageRect { page: index, x: x0, y: y0, w: (x1 - x0).max(0.0), h: (y1 - y0).max(0.0) }
        })
        .filter(|r| r.w > 0.0 && r.h > 0.0)
        .collect()
}

/// The caret's table cell as laid out.
fn cell_rect(s: &Session, layout: &DocLayout) -> Option<wordcraft_geom::Rect> {
    let path = &s.sel.focus.path.0;
    if path.len() < 4 {
        return None;
    }
    let (table, row, cell) = (&path[..path.len() - 3], path[path.len() - 3] as usize, path[path.len() - 2] as usize);
    let page = layout.caret_on(&s.sel.focus, s.page_hint)?.page;
    layout.pages.get(page)?.items.iter().find_map(|it| match it {
        Placed::Cell { rect, table: t, row: r, cell: c, story, .. } if t.0 == table && *r == row && *c == cell && *story == s.sel.focus.story => {
            Some(*rect)
        }
        _ => None,
    })
}

/// The hyperlink at the selection: on the character after the caret, else before it.
fn link_at_selection(s: &Session) -> Option<String> {
    let (a, _) = s.sel.ordered();
    let p = s.doc.para_at(&a)?;
    let at = |off: usize| p.props_of_char(off).link.clone().filter(|l| !l.is_empty());
    let after = (a.off < p.text.len()).then(|| at(a.off)).flatten();
    if after.is_some() || !s.sel.is_collapsed() {
        return after;
    }
    (a.off > 0).then(|| at(p.prev_boundary(a.off))).flatten()
}

/// Whether the caret is in a field, and in a table of contents.
fn field_at(s: &Session) -> (bool, bool) {
    let c = &s.sel.focus;
    let mut in_field = false;
    let mut in_toc = false;
    for r in s.doc.field_ranges(c.story) {
        if r.start <= *c && *c <= r.end {
            in_field = true;
            in_toc |= r.instr.trim_start().to_ascii_uppercase().starts_with("TOC");
        }
    }
    if !in_field && let Some(p) = s.doc.para_at(c) {
        let w = wordcraft_doc::para::OBJ.len_utf8();
        in_field = [Some(c.off), c.off.checked_sub(w)]
            .into_iter()
            .flatten()
            .any(|o| matches!(p.object_at(o), Some(wordcraft_doc::InlineObject::Field { .. })));
    }
    (in_field, in_toc)
}
