//! The pointer on the page, ported from the egui canvas (`canvas/input.rs`, `objects.rs`,
//! `table_mouse.rs`, `table_resize.rs`): click, double-click word, triple-click paragraph,
//! Shift+click extends, drag selects (by word/paragraph/line after a multi-click), Alt+drag a
//! column, the selection bar, links, header/footer and note stories, equations, table selection
//! areas and border drags, and object select/move/resize/rotate.

use serde_json::{Value, json};
use wordcraft_doc::para::OBJ;
use wordcraft_doc::{InlineObject, PartKind, Pos, StoryRef};
use wordcraft_engine::Session;
use wordcraft_layout::DocLayout;
use wordcraft_layout::hit::ObjectHit;

use wordcraft_engine::cmd::table_resize::{Edge, ResizeTarget};

use crate::crop::Sides;
use crate::protocol::{Handle, Hover, Modifiers, PageRect};

/// The command modifier: ⌘ on macOS, Ctrl elsewhere.
pub fn cmd_key(m: &Modifiers) -> bool {
    if cfg!(target_os = "macos") { m.meta } else { m.ctrl }
}

#[derive(Clone, Debug)]
struct UnitDrag {
    unit: &'static str,
    start: Pos,
    end: Pos,
    last: Pos,
}

#[derive(Clone, Debug)]
enum ObjMode {
    Move,
    /// Handle 0..8 clockwise from the top left (nw, n, ne, e, se, s, sw, w).
    Resize(usize),
    Rotate,
}

#[derive(Clone, Debug)]
struct ObjDrag {
    obj: ObjectHit,
    mode: ObjMode,
    from: (f32, f32),
    to: (usize, f32, f32),
    moved: bool,
    copy: bool,
    keep_aspect: bool,
    size_only: bool,
    movable: bool,
}

#[derive(Clone, Debug)]
enum Gesture {
    Text {
        unit: Option<UnitDrag>,
        column_from: Option<(usize, f32, f32)>,
    },
    Object(ObjDrag),
    TableSelect {
        page: usize,
        from: (f32, f32),
        sent: (f32, f32),
        reach: f32,
        extend: bool,
        handle: bool,
        movable: bool,
        /// The table's drawn geometry (the move handle's outline follows it).
        geom: Box<ResizeTarget>,
    },
    TableResize {
        page: usize,
        from: (f32, f32),
        shift: bool,
        ctrl: bool,
        target: Box<ResizeTarget>,
    },
    /// A crop handle (0..8 clockwise from the top left) of the picture in crop mode.
    Crop {
        handle: usize,
        moved: bool,
    },
    /// A whole-document selection from a press: the release is not a click.
    Hold,
}

#[derive(Clone, Debug, Default)]
pub struct PointerState {
    gesture: Option<Gesture>,
    /// The object frame as the drag would leave it: (page, rect, degrees).
    pub live: Option<(usize, wordcraft_geom::Rect, f32)>,
    /// Feedback for a table drag the UI draws: where the table or a border goes.
    pub table_live: Vec<Handle>,
    /// The picture in crop mode (Picture Format › Crop).
    pub crop: Option<Pos>,
    /// Its crop frame as the handle being dragged would leave it.
    pub crop_frame: Option<Sides>,
}

impl PointerState {
    pub fn active(&self) -> bool {
        self.gesture.is_some()
    }
}

/// What a pointer call wants the UI to do besides applying the patch.
#[derive(Default)]
pub struct Outcome {
    pub cursor: Option<String>,
    pub capture: bool,
    pub hover: Option<Hover>,
    /// UI requests the host adds (open a link, show a citation).
    pub requests: Vec<Value>,
    /// Handles the pointer shows (a table's move and resize handles under it).
    pub handles: Vec<Handle>,
}

fn page_rect(page: usize, r: &wordcraft_geom::Rect) -> PageRect {
    PageRect { page, x: r.x, y: r.y, w: r.w, h: r.h }
}

fn mark(kind: &str, page: usize, r: &wordcraft_geom::Rect) -> Handle {
    Handle { kind: kind.into(), rect: page_rect(page, r), rotation: None }
}

/// The crop handle of the picture in crop mode at (x, y): its index, 0..8 clockwise from the
/// top left.
fn crop_handle_at(s: &Session, frame: &Sides, x: f32, y: f32) -> Option<usize> {
    let e = edge(s) * 1.6;
    let r = wordcraft_geom::Rect::new(frame.x0, frame.y0, frame.w(), frame.h());
    handle_points(&r).iter().position(|(hx, hy)| (x - hx).abs() <= e && (y - hy).abs() <= e).or_else(|| {
        // Anywhere along a side, as Word's crop bars.
        let inside_x = x > frame.x0 + e && x < frame.x1 - e;
        let inside_y = y > frame.y0 + e && y < frame.y1 - e;
        if inside_x && (y - frame.y0).abs() <= e {
            Some(1)
        } else if inside_y && (x - frame.x1).abs() <= e {
            Some(3)
        } else if inside_x && (y - frame.y1).abs() <= e {
            Some(5)
        } else if inside_y && (x - frame.x0).abs() <= e {
            Some(7)
        } else {
            None
        }
    })
}

const CROP_CURSORS: [&str; 8] = ["nwse-resize", "ns-resize", "nesw-resize", "ew-resize", "nwse-resize", "ns-resize", "nesw-resize", "ew-resize"];

/// The picture in crop mode, while it is still the selection (crop mode ends otherwise).
pub fn crop_picture(s: &Session, st: &mut PointerState, layout: &DocLayout) -> Option<crate::crop::Picture> {
    let at = st.crop.clone()?;
    match crate::crop::picture(s, layout) {
        Ok(p) if p.pos == at => Some(p),
        _ => {
            st.crop = None;
            st.crop_frame = None;
            None
        }
    }
}

fn edge(s: &Session) -> f32 {
    5.0 / s.view.zoom.max(0.1)
}

fn run(s: &mut Session, id: &str, params: Value) -> bool {
    s.run(id, &params).is_ok()
}

fn pos_json(p: &Pos) -> Value {
    serde_json::to_value(p).unwrap_or(Value::Null)
}

fn part_kind(s: &Session, story: StoryRef) -> Option<PartKind> {
    match story {
        StoryRef::Part(id) => s.doc.parts.get(&id).map(|p| p.kind),
        StoryRef::Body => None,
    }
}

/// The story a press at (x, y) edits (egui's `pointer_story`, without text-box hosts in headers).
fn pointer_story(s: &Session, layout: &DocLayout, page: usize, x: f32, y: f32, story: StoryRef) -> StoryRef {
    let is_note = |st| matches!(part_kind(s, st), Some(PartKind::Footnote | PartKind::Endnote));
    let is_box = |st| part_kind(s, st) == Some(PartKind::TextBox);
    let in_hf = matches!(part_kind(s, story), Some(PartKind::Header | PartKind::Footer));
    let hf_box = if in_hf { layout.header_footer_text_box_at(page, x, y).map(StoryRef::Part) } else { None };
    match (hf_box, layout.story_at(page, x, y)) {
        (Some(b), _) => b,
        (None, Some(st)) if is_note(st) => st,
        (None, Some(st)) if is_box(st) && !in_hf => st,
        (None, Some(StoryRef::Body)) if is_note(story) || is_box(story) => StoryRef::Body,
        _ => story,
    }
}

fn hf_zone(s: &Session, layout: &DocLayout, page: usize, y: f32) -> Option<(Option<StoryRef>, bool)> {
    if s.view.mode == wordcraft_layout::ViewMode::Print && !s.view.read_mode { layout.header_footer_zone(page, y) } else { None }
}

/// The hyperlink under (x, y) and the range it covers, when the point is on a linked character.
pub fn link_at(s: &Session, layout: &DocLayout, page: usize, x: f32, y: f32) -> Option<(String, Pos, Pos)> {
    let story = s.sel.focus.story;
    let pos = layout.hit(page, x, y, story)?;
    let para = s.doc.para_at(&pos)?;
    let at = wordcraft_geom::Point::new(x, y);
    for (a, b) in [(pos.off, para.next_boundary(pos.off)), (para.prev_boundary(pos.off), pos.off)] {
        if a >= b {
            continue;
        }
        let Some(link) = para.props_of_char(a).link.clone().filter(|l| !l.is_empty()) else { continue };
        let (from, to) = (Pos { off: a, ..pos.clone() }, Pos { off: b, ..pos.clone() });
        if !layout.selection_rects(&s.doc, &from, &to, page).into_iter().any(|(pi, r)| pi == page && r.contains(at)) {
            continue;
        }
        let (start, end) = link_extent(para, a, &link);
        return Some((link, Pos { off: start, ..pos.clone() }, Pos { off: end, ..pos }));
    }
    None
}

/// The run of characters around `off` carrying `link`.
pub fn link_extent(para: &wordcraft_doc::Paragraph, off: usize, link: &str) -> (usize, usize) {
    let same = |o: usize| para.props_of_char(o).link.as_deref() == Some(link);
    let mut start = off;
    while start > 0 {
        let p = para.prev_boundary(start);
        if p >= start || !same(p) {
            break;
        }
        start = p;
    }
    let mut end = off;
    while end < para.text.len() && same(end) {
        let n = para.next_boundary(end);
        if n <= end {
            break;
        }
        end = n;
    }
    (start, end)
}

fn union_rect(rects: &[(usize, wordcraft_geom::Rect)], page: usize) -> Option<PageRect> {
    let on: Vec<_> = rects.iter().filter(|(p, _)| *p == page).map(|(_, r)| *r).collect();
    let first = on.first()?;
    let (mut x0, mut y0, mut x1, mut y1) = (first.x, first.y, first.x + first.w, first.y + first.h);
    for r in &on {
        x0 = x0.min(r.x);
        y0 = y0.min(r.y);
        x1 = x1.max(r.x + r.w);
        y1 = y1.max(r.y + r.h);
    }
    Some(PageRect { page, x: x0, y: y0, w: x1 - x0, h: y1 - y0 })
}

/// Following a link: a bookmark in this document moves the caret; anything else goes to the UI.
fn follow(s: &mut Session, link: &str, out: &mut Outcome) {
    if let Some(name) = link.strip_prefix('#') {
        if run(s, "edit.goto", json!({"bookmark": name})) {
            let _ = s.run("select.collapse", &json!({}));
        }
    } else if crate::cite::is_key_link(link) {
        out.requests.push(json!({"kind": "citation", "href": link}));
    } else if wordcraft_doc::link::is_web_or_mail_link(link) {
        out.requests.push(json!({"kind": "openUrl", "url": link}));
    }
}

fn selected_object(s: &Session) -> Option<(Pos, InlineObject)> {
    wordcraft_engine::cmd::objects::object_selection(s).map(|(p, o)| (p, o.clone()))
}

fn selectable_story(s: &Session, story: StoryRef) -> bool {
    match story {
        StoryRef::Body => true,
        StoryRef::Part(_) => matches!(part_kind(s, story), Some(PartKind::Header | PartKind::Footer)),
    }
}

fn active_story(s: &Session) -> StoryRef {
    let story = s.sel.focus.story;
    if part_kind(s, story) == Some(PartKind::TextBox) { StoryRef::Body } else { story }
}

fn object_of<'a>(s: &'a Session, hit: &ObjectHit) -> Option<&'a InlineObject> {
    let pos = hit.pos();
    s.doc.para_at(&pos).and_then(|p| p.object_at(pos.off))
}

fn size_only(o: &InlineObject) -> bool {
    matches!(o, InlineObject::Graphic { graphic, .. } if graphic.chart.is_some() || graphic.smart_art.is_some())
}

fn fixed(o: &InlineObject) -> bool {
    matches!(o, InlineObject::Graphic { .. }) && !size_only(o)
}

/// The eight resize handle points of a frame (unturned), clockwise from the top left.
fn handle_points(r: &wordcraft_geom::Rect) -> [(f32, f32); 8] {
    let (x0, y0, x1, y1) = (r.x, r.y, r.x + r.w, r.y + r.h);
    let (cx, cy) = ((x0 + x1) / 2.0, (y0 + y1) / 2.0);
    [(x0, y0), (cx, y0), (x1, y0), (x1, cy), (x1, y1), (cx, y1), (x0, y1), (x0, cy)]
}

const RESIZE_CURSORS: [&str; 8] = ["nwse-resize", "ns-resize", "nesw-resize", "ew-resize", "nwse-resize", "ns-resize", "nesw-resize", "ew-resize"];

/// Which handle of the selected object's frame `hit` is at (x, y), if any.
fn handle_at(s: &Session, hit: &ObjectHit, x: f32, y: f32) -> Option<ObjMode> {
    let e = edge(s);
    let p = hit.unspin(x, y);
    let r = hit.rect;
    let o = object_of(s, hit)?;
    if fixed(o) {
        return None;
    }
    if !size_only(o) && (p.x - (r.x + r.w / 2.0)).abs() <= e && (p.y - (r.y - 18.0 / s.view.zoom.max(0.1))).abs() <= e {
        return Some(ObjMode::Rotate);
    }
    handle_points(&r).iter().position(|(hx, hy)| (p.x - hx).abs() <= e && (p.y - hy).abs() <= e).map(ObjMode::Resize)
}

/// The object a press at (x, y) grabs: the selected one's frame first, then any in the story.
fn grab_at(s: &Session, layout: &DocLayout, page: usize, x: f32, y: f32) -> Option<ObjectHit> {
    let e = edge(s);
    if let Some((pos, _)) = selected_object(s)
        && let Some(hit) = layout.object(&pos, s.page_hint)
        && hit.page == page
    {
        let p = hit.unspin(x, y);
        if hit.rect.expand(e).contains(p) || handle_at(s, &hit, x, y).is_some() {
            return Some(hit);
        }
    }
    layout.object_at_in(page, x, y, e, active_story(s))
}

#[allow(clippy::too_many_arguments)]
pub fn down(s: &mut Session, st: &mut PointerState, page: usize, x: f32, y: f32, clicks: u32, button: u8, mods: Modifiers) -> Outcome {
    let mut out = Outcome::default();
    st.gesture = None;
    st.live = None;
    st.table_live.clear();
    st.crop_frame = None;
    let layout = s.layout();
    let clicks = clicks.clamp(1, 3) as u8;
    let cmd = cmd_key(&mods);
    // Crop mode: its handles crop, a press on the picture keeps it, one off the picture leaves it.
    if let Some(p) = crop_picture(s, st, &layout) {
        if button == 0 && page == p.page {
            if let Some(h) = crop_handle_at(s, &p.frame, x, y) {
                st.gesture = Some(Gesture::Crop { handle: h, moved: false });
                out.capture = true;
                out.cursor = Some(CROP_CURSORS[h].into());
                return out;
            }
            if x >= p.frame.x0 && x <= p.frame.x1 && y >= p.frame.y0 && y <= p.frame.y1 {
                return out;
            }
        }
        st.crop = None;
    }
    if button == 2 {
        secondary(s, &layout, page, x, y);
        return out;
    }
    if button != 0 {
        return out;
    }
    // Table selection areas, insert buttons and the move handle.
    let story = s.sel.focus.story;
    let reach = 3.0 / s.view.zoom.max(0.1);
    if let Some(t) = wordcraft_engine::cmd::table_mouse::target_at(&layout, &s.doc, story, page, x, y, reach) {
        use wordcraft_engine::cmd::table_mouse::Spot;
        match t.spot {
            Spot::InsertRow(_) | Spot::InsertColumn(_) => {
                let _ = s.run("table.insertAt", &json!({"page": page, "x": x, "y": y, "reach": reach}));
                return out;
            }
            Spot::Row(_) if !mods.shift && (clicks >= 3 || cmd) => {
                let _ = s.run("select.all", &json!({"whole": true}));
                st.gesture = Some(Gesture::Hold);
                out.capture = true;
                return out;
            }
            spot => {
                let extend = matches!(spot, Spot::Row(_)) && mods.shift;
                let handle = spot == Spot::Handle;
                if !handle {
                    let _ = s.run("table.selectAt", &json!({"page": page, "x": x, "y": y, "reach": reach, "extend": extend}));
                }
                let movable = wordcraft_engine::cmd::table_mouse::movable(&t.geom);
                st.gesture = Some(Gesture::TableSelect { page, from: (x, y), sent: (x, y), reach, extend, handle, movable, geom: Box::new(t.geom) });
                out.capture = true;
                out.cursor = Some(if handle { "move" } else { "default" }.into());
                return out;
            }
        }
    }
    // Table borders.
    if let Some(target) = wordcraft_engine::cmd::table_resize::resize_target(&layout, &s.doc, page, x, y, reach) {
        if clicks == 2 {
            let _ = s.run("table.fitColumn", &json!({"page": page, "x": x, "y": y, "reach": reach}));
            return out;
        }
        st.gesture = Some(Gesture::TableResize { page, from: (x, y), shift: mods.shift, ctrl: cmd, target: Box::new(target) });
        out.capture = true;
        return out;
    }
    // Objects.
    if let Some(hit) = grab_at(s, &layout, page, x, y)
        && selectable_story(s, hit.story)
        && !(hit.behind() && layout.hit(page, x, y, story).is_some() && selected_object(s).is_none_or(|(p, _)| p != hit.pos()))
        && press_object(s, st, &layout, hit, page, x, y, clicks, mods, &mut out)
    {
        return out;
    }
    press_text(s, st, &layout, page, x, y, clicks, mods, &mut out);
    out
}

#[allow(clippy::too_many_arguments)]
fn press_object(
    s: &mut Session,
    st: &mut PointerState,
    layout: &DocLayout,
    hit: ObjectHit,
    page: usize,
    x: f32,
    y: f32,
    clicks: u8,
    mods: Modifiers,
    out: &mut Outcome,
) -> bool {
    let cmd = cmd_key(&mods);
    let pos = hit.pos();
    let Some(obj) = object_of(s, &hit).cloned() else { return false };
    if cmd
        && !mods.shift
        && let Some(link) = s.doc.para_at(&pos).and_then(|p| p.props_of_char(pos.off).link.clone()).filter(|l| !l.is_empty())
    {
        follow(s, &link, out);
        return true;
    }
    if clicks >= 2 && wordcraft_engine::cmd::smart_art::selected_smart_art(s).is_some() {
        let _ = s.run("smartArt.textPane", &json!({"value": true}));
        return true;
    }
    let already = selected_object(s).is_some_and(|(p, _)| p == pos);
    if (mods.shift || cmd) && selected_object(s).is_some() && !already {
        let _ = s.run("select.addObject", &json!({"pos": pos}));
        return true;
    }
    // A double-click on a text box goes into its text.
    if clicks >= 2 && hit.text_box.is_some() {
        if let Some(id) = hit.text_box {
            let story = StoryRef::Part(id);
            if let Some(p) = layout.hit(page, x, y, story) {
                let _ = s.run("caret.set", &json!({"pos": pos_json(&p)}));
            }
        }
        return true;
    }
    let mode = if already { handle_at(s, &hit, x, y) } else { None };
    // Inside a text box's frame (off its border) the press edits its text.
    if mode.is_none() && hit.text_box.is_some() && !already {
        let e = edge(s);
        let inner = hit.rect.expand(-e * 1.5);
        if inner.w > 0.0 && inner.h > 0.0 && inner.contains(hit.unspin(x, y)) {
            return false;
        }
    }
    if !already {
        let end = Pos { off: pos.off + OBJ.len_utf8(), ..pos.clone() };
        let _ = s.run("select.range", &json!({"anchor": pos_json(&pos), "focus": pos_json(&end)}));
        s.page_hint = hit.page;
    }
    if selected_object(s).is_none() || fixed(&obj) {
        return true;
    }
    let movable = (hit.path.depth() == 0) && selectable_story(s, hit.story);
    let mode = mode.unwrap_or(ObjMode::Move);
    if matches!(mode, ObjMode::Move) && (size_only(&obj) || !movable) {
        return true;
    }
    out.cursor = Some(match &mode {
        ObjMode::Move => "move".into(),
        ObjMode::Resize(i) => RESIZE_CURSORS[*i].into(),
        ObjMode::Rotate => "grab".into(),
    });
    st.gesture = Some(Gesture::Object(ObjDrag {
        mode,
        from: (x, y),
        to: (page, x, y),
        moved: false,
        copy: cmd,
        keep_aspect: matches!(obj, InlineObject::Image { .. }),
        size_only: size_only(&obj),
        movable,
        obj: hit,
    }));
    out.capture = true;
    true
}

#[allow(clippy::too_many_arguments)]
fn press_text(
    s: &mut Session,
    st: &mut PointerState,
    layout: &DocLayout,
    page: usize,
    x: f32,
    y: f32,
    clicks: u8,
    mods: Modifiers,
    out: &mut Outcome,
) {
    let cmd = cmd_key(&mods);
    let current = s.sel.focus.story;
    let zone = hf_zone(s, layout, page, y);
    let in_hf = matches!(part_kind(s, current), Some(PartKind::Header | PartKind::Footer));
    // Equations: a click edits the equation there.
    if !mods.shift
        && let Some((at, inner)) = layout.equation_hit(page, x, y, current)
    {
        s.set_selection(wordcraft_engine::Selection::caret(at));
        let _ = s.run("equation.edit", &json!({"pos": serde_json::to_value(&inner).unwrap_or_default()}));
        s.page_hint = page;
        return;
    }
    if s.math.is_some() {
        let _ = s.run("equation.exit", &json!({}));
    }
    // Outline view symbols.
    if s.view.mode == wordcraft_layout::ViewMode::Outline
        && let Some(block) = layout.outline_symbol_at(page, x, y)
    {
        let id = if clicks >= 2 { "outline.toggle" } else { "outline.selectSubtree" };
        let _ = s.run(id, &json!({"block": block}));
        return;
    }
    // Headers and footers: a double-click in the band edits it, one in the body leaves it.
    if clicks == 2 && !mods.shift {
        if let Some((_, header)) = zone
            && !(in_hf && layout.header_footer_at(page, y).is_some_and(|(story, _)| story == current))
        {
            let id = if header { "insert.editHeader" } else { "insert.editFooter" };
            if run(s, id, json!({"page": page})) {
                let to = s.sel.focus.story;
                if let Some(pos) = s.layout().hit(page, x, y, to) {
                    s.set_selection(wordcraft_engine::Selection::caret(pos));
                }
                s.page_hint = page;
            }
            return;
        }
        if in_hf && zone.is_none() {
            let _ = s.run("insert.closeHeader", &json!({}));
            if let Some(pos) = s.layout().hit(page, x, y, StoryRef::Body) {
                s.set_selection(wordcraft_engine::Selection::caret(pos));
            }
            return;
        }
    }
    // A press in the header/footer band from the body leaves the caret where it is (#2103).
    if zone.is_some() && current == StoryRef::Body && !mods.shift {
        return;
    }
    // While editing a header, a press in another header/footer band edits that one.
    if in_hf
        && !mods.shift
        && let Some((Some(other), header)) = zone
        && other != current
    {
        let id = if header { "insert.editHeader" } else { "insert.editFooter" };
        if run(s, id, json!({"page": page})) {
            let to = s.sel.focus.story;
            if let Some(pos) = s.layout().hit(page, x, y, to) {
                s.set_selection(wordcraft_engine::Selection::caret(pos));
            }
        }
        return;
    }
    let story = pointer_story(s, layout, page, x, y, current);
    // The selection bar.
    if story == StoryRef::Body
        && !mods.alt
        && let Some(line) = layout.selection_bar_at(page, x, y)
    {
        s.page_hint = page;
        let lj = pos_json(&line);
        let (unit, start, end) = if mods.shift {
            let anchor = s.sel.anchor.clone();
            let aj = pos_json(&anchor);
            let _ = s.run("select.dragUnit", &json!({"unit": "line", "start": aj, "end": aj, "pos": lj}));
            ("line", anchor.clone(), anchor)
        } else {
            let unit = match clicks {
                _ if cmd => "document",
                3.. => "document",
                2 => "paragraph",
                _ => "line",
            };
            let _ = s.run("caret.set", &json!({"pos": lj}));
            let (id, params) = match unit {
                "document" => ("select.all", json!({"whole": true})),
                "paragraph" => ("select.paragraph", json!({})),
                _ => ("select.line", json!({})),
            };
            let _ = s.run(id, &params);
            let (a, b) = s.sel.ordered();
            (unit, a, b)
        };
        st.gesture = Some(Gesture::Text { unit: Some(UnitDrag { unit, start, end, last: line }), column_from: None });
        out.capture = true;
        out.cursor = Some("default".into());
        return;
    }
    let Some(pos) = layout.hit(page, x, y, story) else { return };
    if cmd
        && !mods.shift
        && let Some((link, _, _)) = link_at(s, layout, page, x, y)
    {
        follow(s, &link, out);
        return;
    }
    let pj = pos_json(&pos);
    if mods.alt && !mods.shift && !cmd {
        let _ = s.run("caret.set", &json!({"pos": pj}));
        s.page_hint = page;
        st.gesture = Some(Gesture::Text { unit: None, column_from: Some((page, x, y)) });
        out.capture = true;
        return;
    }
    let _ = s.run("caret.set", &json!({"pos": pj, "extend": mods.shift}));
    let unit = match clicks {
        _ if mods.shift => None,
        3 => Some("paragraph"),
        2 => {
            // Double-click a field showing its code: edit the code.
            if let Some(field) = field_showing_code(s, &pos) {
                s.set_selection(wordcraft_engine::Selection::caret(field));
                let _ = s.run("fields.setCode", &json!({}));
                return;
            }
            Some("word")
        }
        1 if cmd => Some("sentence"),
        _ => None,
    };
    let mut drag = None;
    if let Some(unit) = unit {
        let params = if unit == "paragraph" { json!({"cell": true}) } else { json!({}) };
        let _ = s.run(&format!("select.{unit}"), &params);
        let (a, b) = s.sel.ordered();
        drag = Some(UnitDrag { unit, start: a, end: b, last: pos });
    }
    s.page_hint = page;
    st.gesture = Some(Gesture::Text { unit: drag, column_from: None });
    out.capture = true;
}

fn field_showing_code(s: &Session, pos: &Pos) -> Option<Pos> {
    let para = s.doc.para_at(pos)?;
    let width = OBJ.len_utf8();
    [Some(pos.off), pos.off.checked_sub(width)].into_iter().flatten().find_map(|off| match para.object_at(off) {
        Some(InlineObject::Field { code, .. }) if *code != s.view.field_codes => Some(Pos { off, ..pos.clone() }),
        _ => None,
    })
}

/// A right click: the selection the context menu acts on (egui's `handle_secondary_selection`).
fn secondary(s: &mut Session, layout: &DocLayout, page: usize, x: f32, y: f32) {
    let point = wordcraft_geom::Point::new(x, y);
    if let Some(range) = s.cell_range() {
        let on = wordcraft_engine::cmd::table_mouse::cell_rects(layout, &s.doc, range).iter().any(|(pi, r)| *pi == page && r.contains(point));
        if on {
            return;
        }
    }
    if let Some(hit) = grab_at(s, layout, page, x, y)
        && selectable_story(s, hit.story)
    {
        let pos = hit.pos();
        let end = Pos { off: pos.off + OBJ.len_utf8(), ..pos.clone() };
        let _ = s.run("select.range", &json!({"anchor": pos_json(&pos), "focus": pos_json(&end)}));
        return;
    }
    if !s.sel.is_collapsed() {
        let (a, b) = s.sel.ordered();
        if layout.selection_rects(&s.doc, &a, &b, page).into_iter().any(|(pi, r)| pi == page && r.contains(point)) {
            return;
        }
    }
    if let Some(pos) = layout.hit(page, x, y, s.sel.focus.story) {
        s.set_selection(wordcraft_engine::Selection::caret(pos));
        s.page_hint = page;
    }
}

pub fn moved(s: &mut Session, st: &mut PointerState, page: usize, x: f32, y: f32, mods: Modifiers, buttons: u32) -> (bool, Outcome) {
    let mut out = Outcome::default();
    let Some(g) = st.gesture.clone() else {
        if buttons == 0 {
            hover(s, page, x, y, mods, &mut out);
        }
        return (false, out);
    };
    out.capture = true;
    let layout = s.layout();
    match g {
        Gesture::Hold => (false, out),
        Gesture::Text { unit, column_from } => {
            let story = s.sel.focus.story;
            if let Some(from) = column_from {
                let _ = s.run(
                    "select.column",
                    &json!({"from": {"page": from.0, "x": from.1, "y": from.2}, "to": {"page": page, "x": x, "y": y}, "story": story}),
                );
                return (true, out);
            }
            if let Some(mut d) = unit {
                let target = match d.unit {
                    "line" => layout.body_line_at(page, y),
                    "document" => None,
                    _ => layout.hit(page, x, y, story),
                };
                if let Some(pos) = target
                    && pos != d.last
                {
                    d.last = pos.clone();
                    let _ = s.run(
                        "select.dragUnit",
                        &json!({"unit": d.unit, "start": pos_json(&d.start), "end": pos_json(&d.end), "pos": pos_json(&pos)}),
                    );
                    s.page_hint = page;
                    st.gesture = Some(Gesture::Text { unit: Some(d), column_from: None });
                    return (true, out);
                }
                return (false, out);
            }
            if let Some(pos) = layout.hit(page, x, y, story)
                && pos != s.sel_ends().focus
            {
                let _ = s.run("caret.set", &json!({"pos": pos_json(&pos), "extend": true}));
                s.page_hint = page;
                return (true, out);
            }
            (false, out)
        }
        Gesture::TableSelect { page: p0, from, sent, reach, extend, handle, movable, geom } => {
            if handle {
                out.cursor = Some("move".into());
                // Where the table goes: its outline, dashed.
                if movable {
                    let (tx, ty) = wordcraft_engine::cmd::table_mouse::moved_to(&layout, p0, &geom, x - from.0, y - from.1);
                    let r = wordcraft_geom::Rect::new(tx, ty, geom.right() - geom.left(), geom.bottom() - geom.top());
                    st.table_live = vec![mark("tableOutline", p0, &r)];
                }
                return (true, out);
            }
            if (x, y) != sent && page == p0 {
                let _ = s.run("table.selectAt", &json!({"page": p0, "x": from.0, "y": from.1, "toX": x, "toY": y, "reach": reach, "extend": extend}));
                st.gesture = Some(Gesture::TableSelect { page: p0, from, sent: (x, y), reach, extend, handle, movable, geom });
                return (true, out);
            }
            (false, out)
        }
        Gesture::TableResize { page: p0, target, .. } => {
            // Where the border goes: a dashed line (the corner: the table's new outline).
            let (left, top, right, bottom) = (target.left(), target.top(), target.right(), target.bottom());
            let (live, cursor) = match target.edge {
                Edge::Column(_) => (mark("guideV", p0, &wordcraft_geom::Rect::new(x, top, 0.0, bottom - top)), "col-resize"),
                Edge::Row(_) => (mark("guideH", p0, &wordcraft_geom::Rect::new(left, y, right - left, 0.0)), "row-resize"),
                Edge::Corner => {
                    let (w, h) = ((x - left).max(4.0), (y - top).max(4.0));
                    (mark("tableOutline", p0, &wordcraft_geom::Rect::new(left, top, w, h)), "nwse-resize")
                }
            };
            st.table_live = vec![live];
            out.cursor = Some(cursor.into());
            (true, out)
        }
        Gesture::Crop { handle: h, .. } => {
            if let Some(p) = crop_picture(s, st, &layout) {
                st.crop_frame = Some(crate::crop::dragged(&p, h, x, y));
                st.gesture = Some(Gesture::Crop { handle: h, moved: true });
            }
            out.cursor = Some(CROP_CURSORS[h].into());
            (true, out)
        }
        Gesture::Object(mut d) => {
            d.moved = true;
            d.to = (page, x, y);
            d.copy = cmd_key(&mods) && d.obj.member.is_none();
            st.live = live_frame(&d, mods.shift);
            out.cursor = Some(match &d.mode {
                ObjMode::Move => if d.copy { "copy" } else { "move" }.into(),
                ObjMode::Resize(i) => RESIZE_CURSORS[*i].into(),
                ObjMode::Rotate => "grabbing".into(),
            });
            st.gesture = Some(Gesture::Object(d));
            (true, out)
        }
    }
}

/// Where the dragged frame is now: (page, frame, degrees).
fn live_frame(d: &ObjDrag, shift: bool) -> Option<(usize, wordcraft_geom::Rect, f32)> {
    let r = d.obj.rect;
    let (page, x, y) = d.to;
    match d.mode {
        ObjMode::Move => {
            let (dx, dy) = (x - d.from.0, y - d.from.1);
            Some((page, wordcraft_geom::Rect::new(r.x + dx, r.y + dy, r.w, r.h), d.obj.spin.deg))
        }
        ObjMode::Rotate => {
            let (cx, cy) = (r.x + r.w / 2.0, r.y + r.h / 2.0);
            let mut deg = (y - cy).atan2(x - cx).to_degrees() + 90.0;
            if shift {
                deg = (deg / 15.0).round() * 15.0;
            }
            Some((d.obj.page, r, wordcraft_geom::normalize_degrees(deg)))
        }
        ObjMode::Resize(i) => {
            let p = d.obj.unspin(x, y);
            let (mut x0, mut y0, mut x1, mut y1) = (r.x, r.y, r.x + r.w, r.y + r.h);
            match i {
                0 => (x0, y0) = (p.x, p.y),
                1 => y0 = p.y,
                2 => (x1, y0) = (p.x, p.y),
                3 => x1 = p.x,
                4 => (x1, y1) = (p.x, p.y),
                5 => y1 = p.y,
                6 => (x0, y1) = (p.x, p.y),
                _ => x0 = p.x,
            }
            let min = 4.0;
            if x1 - x0 < min {
                if matches!(i, 0 | 6 | 7) { x0 = x1 - min } else { x1 = x0 + min }
            }
            if y1 - y0 < min {
                if matches!(i, 0..=2) { y0 = y1 - min } else { y1 = y0 + min }
            }
            if (d.keep_aspect || shift) && matches!(i, 0 | 2 | 4 | 6) && r.w > 0.0 && r.h > 0.0 {
                let k = ((x1 - x0) / r.w).max((y1 - y0) / r.h);
                let (w, h) = (r.w * k, r.h * k);
                if matches!(i, 0 | 6) {
                    x0 = x1 - w
                } else {
                    x1 = x0 + w
                }
                if matches!(i, 0 | 2) { y0 = y1 - h } else { y1 = y0 + h }
            }
            Some((d.obj.page, wordcraft_geom::Rect::new(x0, y0, x1 - x0, y1 - y0), d.obj.spin.deg))
        }
    }
}

pub fn up(s: &mut Session, st: &mut PointerState, page: usize, x: f32, y: f32, mods: Modifiers) -> Outcome {
    let out = Outcome::default();
    let g = st.gesture.take();
    st.live = None;
    st.table_live.clear();
    let crop_frame = st.crop_frame.take();
    match g {
        Some(Gesture::Crop { handle: h, moved }) => {
            let layout = s.layout();
            if moved
                && crop_frame.is_some()
                && let Some(p) = crop_picture(s, st, &layout)
            {
                let frame = crate::crop::dragged(&p, h, x, y);
                let _ = s.run("picture.crop", &crate::crop::params(&p, frame));
            }
        }
        Some(Gesture::Object(mut d)) => {
            if !d.moved {
                return out;
            }
            d.to = (page, x, y);
            let Some((to_page, r, deg)) = live_frame(&d, mods.shift) else { return out };
            let o = &d.obj;
            match d.mode {
                ObjMode::Rotate => {
                    let _ = s.run("arrange.rotation", &json!({"degrees": deg}));
                }
                ObjMode::Move => {
                    if !o.floating() {
                        // An inline object lands in the text at the pointer.
                        if let Some(to) = s.layout().hit(page, x, y, o.story) {
                            let pos = o.pos();
                            let on_itself = to.story == pos.story && to.path == pos.path && (to.off == pos.off || to.off == pos.off + OBJ.len_utf8());
                            if d.copy {
                                let _ = s.run("arrange.copyTo", &json!({"to": pos_json(&to)}));
                            } else if !on_itself {
                                let _ = s.run("arrange.bounds", &json!({"to": pos_json(&to)}));
                            }
                        }
                    } else if !(to_page == o.page && (r.x - o.rect.x).abs() < 0.01 && (r.y - o.rect.y).abs() < 0.01) {
                        let id = if d.copy { "arrange.copyTo" } else { "arrange.bounds" };
                        let _ = s.run(id, &json!({"page": to_page, "x": r.x, "y": r.y}));
                    }
                }
                ObjMode::Resize(_) => {
                    if d.size_only {
                        let _ = s.run("picture.size", &json!({"width": r.w, "height": r.h, "lockAspect": false}));
                    } else if o.floating() && d.movable {
                        let _ = s.run("arrange.bounds", &json!({"width": r.w, "height": r.h, "page": o.page, "x": r.x, "y": r.y}));
                    } else {
                        let _ = s.run("arrange.bounds", &json!({"width": r.w, "height": r.h}));
                    }
                }
            }
        }
        Some(Gesture::TableSelect { page: p0, from, reach, extend, handle, movable, .. }) => {
            if handle {
                let moved = (x - from.0).abs() >= 0.5 || (y - from.1).abs() >= 0.5;
                let id = if moved && movable { "table.moveDrag" } else { "table.selectAt" };
                let _ = s.run(id, &json!({"page": p0, "x": from.0, "y": from.1, "toX": x, "toY": y, "reach": reach, "extend": extend}));
            }
        }
        Some(Gesture::TableResize { page: p0, from, shift, ctrl, .. }) => {
            if (x - from.0).abs() >= 0.25 || (y - from.1).abs() >= 0.25 {
                let _ = s.run("table.resizeDrag", &json!({"page": p0, "x": from.0, "y": from.1, "toX": x, "toY": y, "shift": shift, "ctrl": ctrl}));
            }
        }
        Some(Gesture::Text { .. }) => {
            if s.painter.is_some() {
                let _ = s.run("edit.pasteFormat", &json!({}));
            }
        }
        Some(Gesture::Hold) | None => {}
    }
    out
}

/// No button held: the cursor and what is under the pointer.
fn hover(s: &mut Session, page: usize, x: f32, y: f32, mods: Modifiers, out: &mut Outcome) {
    let layout = s.layout();
    let reach = 3.0 / s.view.zoom.max(0.1);
    // A table under the pointer shows its move and resize handles, as in Word (the caret's
    // table shows them anyway: they come with the selection).
    let story = s.sel.focus.story;
    let caret_table = s.sel.focus.path.cell().map(|(tp, _, _)| tp);
    if let Some(g) = wordcraft_engine::cmd::table_mouse::handle_table(&layout, &s.doc, story, page, x, y, reach)
        && caret_table.as_ref() != Some(&g.table)
    {
        out.handles.push(mark("tableMove", page, &wordcraft_engine::cmd::table_mouse::handle(&g)));
    }
    if let Some(g) = wordcraft_engine::cmd::table_resize::table_under(&layout, &s.doc, page, x, y, reach)
        && g.ends_here
        && g.resizable_columns()
        && caret_table.as_ref() != Some(&g.table)
    {
        out.handles.push(mark("tableResize", page, &g.handle()));
    }
    if let Some(t) = wordcraft_engine::cmd::table_mouse::target_at(&layout, &s.doc, s.sel.focus.story, page, x, y, reach) {
        use wordcraft_engine::cmd::table_mouse::Spot;
        out.cursor = Some(
            match t.spot {
                Spot::Handle => "move",
                Spot::InsertRow(_) | Spot::InsertColumn(_) => "pointer",
                Spot::Column(_) => "s-resize",
                _ => "e-resize",
            }
            .into(),
        );
        return;
    }
    if let Some(t) = wordcraft_engine::cmd::table_resize::resize_target(&layout, &s.doc, page, x, y, reach) {
        use wordcraft_engine::cmd::table_resize::Edge;
        out.cursor = Some(
            match t.edge {
                Edge::Column(_) => "col-resize",
                Edge::Row(_) => "row-resize",
                Edge::Corner => "nwse-resize",
            }
            .into(),
        );
        return;
    }
    if let Some(hit) = grab_at(s, &layout, page, x, y)
        && selectable_story(s, hit.story)
    {
        let selected = selected_object(s).is_some_and(|(p, _)| p == hit.pos());
        out.cursor = Some(match selected.then(|| handle_at(s, &hit, x, y)).flatten() {
            Some(ObjMode::Resize(i)) => RESIZE_CURSORS[i].into(),
            Some(ObjMode::Rotate) => "grab".into(),
            _ if hit.text_box.is_some() && !selected => "text".into(),
            _ => "move".into(),
        });
        return;
    }
    if let Some((link, a, b)) = link_at(s, &layout, page, x, y) {
        let rects = layout.selection_rects(&s.doc, &a, &b, page);
        if let Some(rect) = union_rect(&rects, page) {
            let key = crate::cite::is_key_link(&link);
            out.hover = Some(Hover {
                kind: if key { "citation" } else { "link" }.into(),
                rect,
                text: Some(s.doc.para_at(&a).and_then(|p| p.text.get(a.off..b.off)).unwrap_or("").to_string()),
                href: Some(link),
                ..Default::default()
            });
        }
        out.cursor = Some(if cmd_key(&mods) { "pointer" } else { "text" }.into());
        return;
    }
    if s.sel.focus.story == StoryRef::Body && !mods.alt && layout.selection_bar_at(page, x, y).is_some() {
        out.cursor = Some("default".into());
        return;
    }
    out.cursor = Some(if s.painter.is_some() { "copy" } else { "text" }.into());
}
