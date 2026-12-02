//! Keys, typing, the clipboard and the pointer, through DeckCraft's own paths (`Session::key`,
//! `Session::type_text`, `Session::pointer`), the same ones its egui canvas drives
//! (`ui-egui/src/canvas/input.rs`): one gesture is one undo step, as there.

use std::sync::Arc;

use deckcraft_engine::geom::Point;
use deckcraft_engine::model::edit as ed;
use deckcraft_engine::tools::{Hit, Mods, PointerEvent, PointerKind, ToolKind};
use deckcraft_engine::{Session, Target};
use key_office_kit::cite::is_key_link;
use serde_json::{Value, json};

use crate::crop::CropMode;
use crate::doc::DocEntry;
use crate::protocol::Modifiers;

/// Largest text one `input.text`/commit/paste carries.
pub const MAX_TEXT: usize = 8 * 1024 * 1024;

/// Key's modifiers as DeckCraft's: ⌘ is its `cmd` on the Mac (Ctrl elsewhere).
pub fn mods(m: Modifiers) -> Mods {
    Mods { shift: m.shift, alt: m.alt, cmd: m.meta || (m.ctrl && !cfg!(target_os = "macos")) }
}

/// The key DeckCraft names: `KeyboardEvent.key` for named keys; with ⌘ or ⌥ the key's own
/// character from `code` (⌥B types "∫", ⌘⇧] reports "}").
pub fn key_name(key: &str, code: &str, m: Mods) -> String {
    let single = key.chars().count() == 1;
    if single && (m.cmd || m.alt) {
        if let Some(c) = code.strip_prefix("Key") {
            return c.to_ascii_lowercase();
        }
        if let Some(d) = code.strip_prefix("Digit") {
            return d.to_string();
        }
        let punct = match code {
            "BracketLeft" => "[",
            "BracketRight" => "]",
            "Period" => ".",
            "Comma" => ",",
            "Minus" => "-",
            "Equal" => "=",
            "Slash" => "/",
            "Backslash" => "\\",
            "Semicolon" => ";",
            "Quote" => "'",
            "Backquote" => "`",
            "Space" => "Space",
            _ => "",
        };
        if !punct.is_empty() {
            return punct.to_string();
        }
    }
    match key {
        " " => "Space".into(),
        "Esc" => "Escape".into(),
        k => k.to_string(),
    }
}

/// What `input.key` did.
pub struct KeyOutcome {
    pub handled: bool,
    pub command: Option<String>,
    /// Copy or Cut ran: what goes on the system clipboard.
    pub clipboard: Option<Value>,
}

/// One key the UI didn't handle itself.
pub fn key(e: &mut DocEntry, key: &str, code: &str, m: Modifiers) -> Result<KeyOutcome, String> {
    let dm = mods(m);
    let name = key_name(key, code, dm);
    // Crop mode: Enter and Esc leave it, keeping the crop.
    if e.crop.is_some() && matches!(name.as_str(), "Enter" | "Escape") && !dm.cmd && !dm.alt {
        e.crop = None;
        return Ok(KeyOutcome { handled: true, command: Some("picture.cropMode".into()), clipboard: None });
    }
    // Esc puts a pointer mode away.
    if let Some(m) = e.mode.filter(|_| name == "Escape" && !dm.cmd && !dm.alt) {
        e.mode = None;
        return Ok(KeyOutcome { handled: true, command: Some(m.command().into()), clipboard: None });
    }
    // Lines in the notes: the engine has no layout of them.
    if let Some(r) = crate::notes::line_key(&mut e.s, e.notes_view.width, &name, dm) {
        r?;
        return Ok(KeyOutcome { handled: true, command: Some("text.move".into()), clipboard: None });
    }
    // The Mac's Redo.
    if dm.cmd && dm.shift && !dm.alt && name == "z" {
        e.s.execute("edit.redo", &json!({})).map_err(|e| e.to_string())?;
        return Ok(KeyOutcome { handled: true, command: Some("edit.redo".into()), clipboard: None });
    }
    if matches!(name.as_str(), "Enter" | "Tab") && !dm.cmd && !dm.alt {
        leave_citation(&mut e.s);
    }
    let r = e.s.key(&name, dm).map_err(|e| e.to_string())?;
    let command = r.get("command").and_then(Value::as_str).map(str::to_string);
    if command.as_deref().is_some_and(crate::states::declined) {
        return Err(crate::states::KEY_OWNS_FILES.into());
    }
    let clipboard = match command.as_deref() {
        Some("edit.copy" | "edit.cut") => r.get("result").map(clipboard_of),
        _ => None,
    };
    Ok(KeyOutcome { handled: r.get("handled").and_then(Value::as_bool).unwrap_or(false), command, clipboard })
}

/// What `edit.copy`/`edit.cut` answered, as the system clipboard takes it.
pub fn clipboard_of(v: &Value) -> Value {
    json!({"text": v.get("text").and_then(Value::as_str).unwrap_or(""), "html": v.get("html").and_then(Value::as_str).unwrap_or("")})
}

/// The Key citation the caret is just after (its link would run on into typed text).
fn after_citation(s: &Session) -> bool {
    let Some(st) = s.active() else { return false };
    let Some(ts) = &st.selection.text else { return false };
    if ts.is_range() {
        return false;
    }
    let Some(body) = deckcraft_engine::cmd::text::body_of(st, ts) else { return false };
    ed::props_at(body, ts.caret)
        .link
        .as_ref()
        .is_some_and(|l| matches!(&l.action, deckcraft_engine::model::text::Action::Url { url } if is_key_link(url)))
}

/// Typed text never lands inside a citation: text typed right after one isn't part of its link.
fn unlink_typed(s: &mut Session, from: (usize, usize)) {
    let Some(st) = s.active_mut() else { return };
    let Some(ts) = st.selection.text.clone() else { return };
    let to = ts.caret;
    if to <= from {
        return;
    }
    let mut p = (*st.doc).clone();
    let sel = st.selection.clone();
    let body = match (ts.notes, ts.cell) {
        (true, _) => p.slides.get_mut(sel.slide).map(|s| &mut Arc::make_mut(s).notes),
        (false, cell) => deckcraft_engine::shapes_mut(&mut p, &sel)
            .and_then(|shapes| deckcraft_engine::model::find_shape_mut(shapes, ts.shape))
            .and_then(|sh| match (cell, &mut sh.kind) {
                (Some((r, c)), deckcraft_engine::model::ShapeKind::Table(t)) => {
                    t.rows.get_mut(r).and_then(|row| row.cells.get_mut(c)).map(|c| &mut c.text)
                }
                (None, _) => sh.text.as_mut(),
                _ => None,
            }),
    };
    if let Some(body) = body {
        ed::format(body, from, to, &|r| r.link = None);
        st.doc = Arc::new(p);
    }
}

/// Typing, pasting, Enter and Tab never land inside a citation (DOCX's rule): a caret inside one,
/// or a selection within one or of it whole, moves to just after it first; a selection reaching
/// into one from outside takes it in whole. Text put inside a citation's link would split it in
/// two citations of the same works, each formatted in full at the next render.
pub fn leave_citation(s: &mut Session) {
    let Some(st) = s.active() else { return };
    let Some(ts) = st.selection.text.clone() else { return };
    let Some(body) = deckcraft_engine::cmd::text::body_of(st, &ts) else { return };
    let spans = |para: usize| -> Vec<(usize, usize)> {
        body.paragraphs.get(para).map(|p| crate::cite::in_paragraph(p).into_iter().map(|(_, _, a, b)| (a, b)).collect()).unwrap_or_default()
    };
    let (from, to) = ts.ordered();
    let (anchor, caret) = if !ts.is_range() {
        let Some((_, b)) = spans(from.0).into_iter().find(|(a, b)| *a < from.1 && from.1 < *b) else { return };
        ((from.0, b), (from.0, b))
    } else {
        let first = spans(from.0).into_iter().find(|(a, b)| *a <= from.1 && from.1 < *b);
        let last = spans(to.0).into_iter().find(|(a, b)| *a < to.1 && to.1 <= *b);
        if from.0 == to.0
            && let (Some(x), Some(y)) = (first, last)
            && x == y
        {
            ((from.0, x.1), (from.0, x.1))
        } else {
            let f = first.filter(|(a, _)| *a < from.1).map_or(from, |(a, _)| (from.0, a));
            let t = last.filter(|(_, b)| to.1 < *b).map_or(to, |(_, b)| (to.0, b));
            if (f, t) == (from, to) {
                return;
            }
            if ts.anchor <= ts.caret { (f, t) } else { (t, f) }
        }
    };
    let _ = s.execute("text.select", &json!({"anchor": [anchor.0, anchor.1], "caret": [caret.0, caret.1]}));
}

/// Typed text (or an input method's commit): into the text being edited, or a selected shape's.
pub fn type_text(s: &mut Session, text: &str, commit: bool) -> Result<Value, String> {
    let text: String = text.chars().filter(|c| !c.is_control() || *c == '\t' || *c == '\n').collect();
    if text.is_empty() && !commit {
        return Ok(json!({"handled": false}));
    }
    leave_citation(s);
    let unlink = after_citation(s).then(|| s.active().and_then(|d| d.selection.text.as_ref()).map(|t| t.caret)).flatten();
    let r = if commit { s.commit_text(&text) } else { s.type_text(&text) }.map_err(|e| e.to_string())?;
    if let Some(from) = unlink {
        unlink_typed(s, from);
    }
    Ok(r)
}

/// Paste: `text`/`html` (DeckCraft reads the HTML other apps put on the clipboard), or a picture
/// as the binary payload.
pub fn paste(s: &mut Session, a: &Value, bin: &[u8]) -> Result<(), String> {
    let str_of = |k: &str| a.get(k).and_then(Value::as_str);
    for k in ["html", "text"] {
        if str_of(k).is_some_and(|v| v.len() > MAX_TEXT) {
            return Err(format!("{k} too long"));
        }
    }
    if !bin.is_empty() && str_of("html").is_none() {
        use base64::Engine as _;
        let data = base64::engine::general_purpose::STANDARD.encode(bin);
        let name = match str_of("imageMime") {
            Some("image/jpeg") => "pasted.jpg",
            Some("image/gif") => "pasted.gif",
            _ => "pasted.png",
        };
        s.execute("insert.picture", &json!({"data": data, "name": name})).map_err(|e| e.to_string())?;
        return Ok(());
    }
    let mut params = json!({});
    for k in ["html", "text"] {
        if let Some(v) = str_of(k) {
            params[k] = json!(v);
        }
    }
    let id = match str_of("mode") {
        Some("textOnly") => "edit.pasteText",
        _ => "edit.paste",
    };
    leave_citation(s);
    s.execute(id, &params).map_err(|e| e.to_string())?;
    Ok(())
}

/// The cursor for what is under the pointer (the egui canvas's choice, as CSS names).
pub fn cursor(s: &Session) -> &'static str {
    if s.painter.is_some() || s.anim_painter.is_some() {
        return "copy";
    }
    match (&s.tool.kind, &s.tool.hover) {
        (ToolKind::Shape { .. } | ToolKind::Ink { .. }, _) => "crosshair",
        (ToolKind::TextBox, _) => "text",
        (_, Some(Hit::Resize { id, handle })) => resize_cursor(s, *id, *handle),
        (_, Some(Hit::Rotate { .. })) => "alias",
        (_, Some(Hit::TableColumn { .. })) => "col-resize",
        (_, Some(Hit::TableRow { .. })) => "row-resize",
        (_, Some(Hit::Adjust { .. } | Hit::Warp { .. } | Hit::LineEnd { .. } | Hit::Vertex { .. } | Hit::Handle { .. })) => "pointer",
        (_, Some(Hit::Shape { text: true, .. })) if s.active().is_some_and(|d| d.selection.text.is_some()) => "text",
        (_, Some(Hit::Shape { .. } | Hit::Frame { .. })) => "move",
        _ => match s.tool.guide_drag.map(|g| g.0).or(s.tool.guide_hover) {
            Some(i) if s.active().and_then(|d| d.doc.guides.get(i)).is_some_and(|g| g.vertical) => "ew-resize",
            Some(_) => "ns-resize",
            None => "default",
        },
    }
}

/// A resize handle's cursor along the axis it resizes, through the shape's rotation and flips.
fn resize_cursor(s: &Session, id: deckcraft_engine::model::ShapeId, handle: u8) -> &'static str {
    let Some(d) = s.active() else { return "default" };
    let Some(sh) = d.shape(id) else { return "default" };
    let x = deckcraft_engine::cmd::xfrm_of(&d.doc, &d.selection, sh);
    let (dx, dy): (f64, f64) = match handle {
        0 => (-1.0, -1.0),
        1 => (0.0, -1.0),
        2 => (1.0, -1.0),
        3 => (1.0, 0.0),
        4 => (1.0, 1.0),
        5 => (0.0, 1.0),
        6 => (-1.0, 1.0),
        _ => (-1.0, 0.0),
    };
    let c = Point::new(x.x + x.w / 2.0, x.y + x.h / 2.0);
    let a = x.affine();
    let v = a * Point::new(c.x + dx, c.y + dy) - a * c;
    if !(v.x.is_finite() && v.y.is_finite()) || v.hypot() < 1e-12 {
        return "default";
    }
    let mut deg = v.y.atan2(v.x).to_degrees();
    if deg < 0.0 {
        deg += 180.0;
    }
    if (22.5..67.5).contains(&deg) {
        "nwse-resize"
    } else if (67.5..112.5).contains(&deg) {
        "ns-resize"
    } else if (112.5..157.5).contains(&deg) {
        "nesw-resize"
    } else {
        "ew-resize"
    }
}

/// Makes surface `page` the edited one (a click on another slide in a sorter, or on a layout in
/// Slide Master view).
fn go_to_surface(s: &mut Session, page: usize) -> Result<(), String> {
    let Some(st) = s.active() else { return Err("no presentation open".into()) };
    let target = st.selection.target;
    if crate::geometry::edited_surface(st) == page {
        return Ok(());
    }
    match crate::render::surfaces(&st.doc, target).get(page).copied() {
        Some(crate::render::Surface::Slide(i)) => s.execute("slide.go", &json!({"index": i})).map(|_| ()).map_err(|e| e.to_string()),
        Some(crate::render::Surface::Layout { master, layout }) => {
            let p = match layout {
                Some(l) => json!({"master": master, "layout": l}),
                None => json!({"master": master}),
            };
            s.execute("view.slideMaster", &p).map(|_| ()).map_err(|e| e.to_string())
        }
        _ if target == Target::Slides => Err("no such slide".into()),
        _ => Ok(()),
    }
}

/// What a pointer call did, besides the patch.
#[derive(Default)]
pub struct PointerOutcome {
    pub changed: bool,
    pub capture: bool,
    pub requests: Vec<Value>,
    /// A link or Key citation under the pointer (hover).
    pub hover: Option<Value>,
}

/// The link under a point of the current surface's text: its address and rectangles.
pub fn link_at(s: &Session, x: f64, y: f64, tol: f64) -> Option<(String, Vec<crate::protocol::PageRect>)> {
    use deckcraft_engine::model::text::Action;
    let st = s.active()?;
    let p = Point::new(x, y);
    let Some(Hit::Shape { id, .. }) = s.hit_test(p, tol) else { return None };
    let sh = st.shape(id)?;
    let body = sh.text.as_ref()?;
    let (para, ch) = deckcraft_engine::tools::text_pos(st, sh, p);
    let par = body.paragraphs.get(para)?;
    // Runs linked to the same address, side by side, are one link.
    let mut spans: Vec<(String, usize, usize)> = Vec::new();
    let mut at = 0;
    for r in &par.runs {
        let n = r.char_len();
        if let Some(Action::Url { url }) = r.props.link.as_ref().map(|l| &l.action) {
            match spans.last_mut() {
                Some(last) if last.0 == *url && last.2 == at => last.2 = at + n,
                _ => spans.push((url.clone(), at, at + n)),
            }
        }
        at += n;
    }
    let (href, start, end) = spans.into_iter().find(|(_, a, b)| (*a..=*b).contains(&ch))?;
    let ts = deckcraft_engine::TextSel { shape: id, anchor: (para, start), caret: (para, end), ..Default::default() };
    let (l, m) = deckcraft_engine::cmd::text::text_frame(st, &ts)?;
    let page = crate::geometry::edited_surface(st);
    let inv = m.inverse() * p;
    let rects = l.selection_rects(deckcraft_text::Pos { para, ch: start }, deckcraft_text::Pos { para, ch: end });
    if !rects.iter().any(|r| r.contains(inv)) {
        return None;
    }
    let out = rects
        .iter()
        .map(|r| {
            let q = [Point::new(r.x0, r.y0), Point::new(r.x1, r.y0), Point::new(r.x1, r.y1), Point::new(r.x0, r.y1)].map(|q| m * q);
            let (x0, x1) = q.iter().fold((f64::MAX, f64::MIN), |(a, b), p| (a.min(p.x), b.max(p.x)));
            let (y0, y1) = q.iter().fold((f64::MAX, f64::MIN), |(a, b), p| (a.min(p.y), b.max(p.y)));
            crate::protocol::PageRect { page, x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
        })
        .collect();
    Some((href, out))
}

fn hover_of(href: &str, rects: &[crate::protocol::PageRect]) -> Value {
    json!({"kind": if is_key_link(href) { "citation" } else { "link" }, "href": href, "rect": rects.first()})
}

fn event(kind: PointerKind, x: f64, y: f64, m: Mods, tol: f64) -> PointerEvent {
    PointerEvent { kind, x, y, mods: m, tol, pressure: None }
}

/// `pointer.down`: `clicks` 2 and 3 are the double and triple click (run at the release, as egui
/// does), `button` 2 the context click.
#[allow(clippy::too_many_arguments)]
pub fn down(e: &mut DocEntry, page: usize, x: f64, y: f64, clicks: u32, button: u8, m: Modifiers, tol: f64) -> Result<PointerOutcome, String> {
    go_to_surface(&mut e.s, page)?;
    let dm = mods(m);
    let p = Point::new(x, y);
    if let Some(c) = e.crop.as_mut() {
        let st = e.s.active().ok_or("no presentation open")?;
        if button == 0 && c.down(st, p, tol) {
            return Ok(PointerOutcome { changed: true, capture: true, ..Default::default() });
        }
        e.crop = None;
    }
    if button == 0 && crate::modes::down(&mut e.mode, &mut e.s, x, y, tol)? {
        e.press = None;
        e.pending_click = None;
        return Ok(PointerOutcome { changed: true, capture: true, ..Default::default() });
    }
    if button == 2 {
        e.s.pointer(event(PointerKind::ContextClick, x, y, dm, tol)).map_err(|e| e.to_string())?;
        return Ok(PointerOutcome { changed: true, capture: false, ..Default::default() });
    }
    e.s.pointer(event(PointerKind::Down, x, y, dm, tol)).map_err(|e| e.to_string())?;
    e.press = Some((x, y));
    e.pending_click = match clicks {
        0 | 1 => None,
        2 => Some(PointerKind::DoubleClick),
        _ => Some(PointerKind::TripleClick),
    };
    Ok(PointerOutcome { changed: true, capture: true, ..Default::default() })
}

/// `pointer.move`: a drag while a button is down, else a hover.
pub fn moved(e: &mut DocEntry, x: f64, y: f64, m: Modifiers, buttons: u32, tol: f64) -> Result<PointerOutcome, String> {
    let dm = mods(m);
    if let Some(c) = e.crop.as_mut()
        && c.drag.is_some()
    {
        c.drag(Point::new(x, y));
        return Ok(PointerOutcome { changed: true, ..Default::default() });
    }
    if buttons & 1 == 1 && crate::modes::drag(&mut e.mode, x, y) {
        return Ok(PointerOutcome { changed: true, ..Default::default() });
    }
    let dragging = buttons & 1 == 1 && e.s.tool.dragging();
    let before = (e.s.active().map(|d| d.revision), crate::geometry::feedback(&e.s), format!("{:?}", e.s.tool.hover));
    let kind = if dragging { PointerKind::Drag } else { PointerKind::Move };
    e.s.pointer(event(kind, x, y, dm, tol)).map_err(|e| e.to_string())?;
    let after = (e.s.active().map(|d| d.revision), crate::geometry::feedback(&e.s), format!("{:?}", e.s.tool.hover));
    let hover = if dragging { None } else { link_at(&e.s, x, y, tol).map(|(href, rects)| hover_of(&href, &rects)) };
    Ok(PointerOutcome { changed: dragging || before.0 != after.0 || before.1 != after.1, hover, ..Default::default() })
}

/// `pointer.up`: ends the gesture (one undo step); a pending double or triple click runs first.
pub fn up(e: &mut DocEntry, x: f64, y: f64, m: Modifiers, tol: f64) -> Result<PointerOutcome, String> {
    let dm = mods(m);
    if let Some(c) = e.crop.as_mut()
        && c.drag.is_some()
    {
        let steps = c.up();
        if !steps.is_empty() {
            crate::doc::run_steps(&mut e.s, "Crop", &steps)?;
        }
        return Ok(PointerOutcome { changed: true, ..Default::default() });
    }
    if crate::modes::up(&mut e.mode, &mut e.s, x, y, tol)? {
        return Ok(PointerOutcome { changed: true, ..Default::default() });
    }
    // A click (no drag) on a Key citation asks the UI for its card; ⌘-click on a web link opens it.
    let click = e.press.take().is_some_and(|(px, py)| (px - x).hypot(py - y) <= tol.max(2.0)) && e.pending_click.is_none();
    let mut requests = Vec::new();
    if click && let Some((href, _)) = link_at(&e.s, x, y, tol) {
        if is_key_link(&href) {
            requests.push(json!({"kind": "citation", "href": href}));
        } else if dm.cmd {
            requests.push(json!({"kind": "openUrl", "url": href}));
        }
    }
    if let Some(kind) = e.pending_click.take() {
        e.s.pointer(event(kind, x, y, dm, tol)).map_err(|e| e.to_string())?;
    }
    e.s.pointer(event(PointerKind::Up, x, y, dm, tol)).map_err(|e| e.to_string())?;
    Ok(PointerOutcome { changed: true, requests, ..Default::default() })
}

/// Picture Format › Crop on the slide: on for the selected picture, or off.
pub fn crop_mode(e: &mut DocEntry, on: Option<bool>) -> Result<Value, String> {
    let on = on.unwrap_or(e.crop.is_none());
    e.crop = if on { Some(CropMode::start(&e.s)?) } else { None };
    Ok(json!({"crop": e.crop.is_some()}))
}
