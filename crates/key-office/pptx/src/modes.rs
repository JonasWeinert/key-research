//! Pointer modes the host keeps beside DeckCraft's tools, as egui's canvas does: Picture Format ›
//! Color › Set Transparent Color (the next click on the picture takes its colour there), Table
//! Design › Draw Table (the pencil: each drag splits the cells it crosses) and Eraser (each click
//! merges the cells on either side of the border under it). The ribbon's commands without their
//! parameters turn a mode on or off (`picture.transparentColor`, `table.drawLine`,
//! `table.eraseLine`); with them they run as the engine's. Esc, another tool or crop mode ends one.

use deckcraft_engine::Session;
use serde_json::{Value, json};

use crate::protocol::{Feedback, PageRect, Pt};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Mode {
    /// One click on a selected picture.
    TransparentColor,
    /// The pencil, with the drag under way (from, to).
    DrawTable(Option<((f64, f64), (f64, f64))>),
    TableEraser,
}

impl Mode {
    /// The engine command that turns it on.
    pub fn command(self) -> &'static str {
        match self {
            Mode::TransparentColor => "picture.transparentColor",
            Mode::DrawTable(_) => "table.drawLine",
            Mode::TableEraser => "table.eraseLine",
        }
    }
}

/// The mode `id` without its parameters turns on (`None` when they are given: the engine runs it).
pub fn mode_of(id: &str, p: &Value) -> Option<Mode> {
    let given = |keys: &[&str]| keys.iter().any(|k| p.get(k).is_some_and(|v| !v.is_null()));
    match id {
        "picture.transparentColor" if !given(&["color", "at", "none"]) => Some(Mode::TransparentColor),
        "table.drawLine" if !given(&["from", "to"]) => Some(Mode::DrawTable(None)),
        "table.eraseLine" if !given(&["at"]) => Some(Mode::TableEraser),
        _ => None,
    }
}

/// Turns `mode` on, or off when it is on (`value` says which). Set Transparent Color needs a
/// selected picture.
pub fn toggle(current: &mut Option<Mode>, s: &Session, mode: Mode, value: Option<bool>) -> Result<Value, String> {
    let on = value.unwrap_or(current.is_none_or(|m| m.command() != mode.command()));
    if on && mode == Mode::TransparentColor && !picture_selected(s) {
        return Err("select a picture first".into());
    }
    *current = on.then_some(mode);
    Ok(json!({"mode": on.then(|| mode.command())}))
}

fn picture_selected(s: &Session) -> bool {
    s.active().is_some_and(|d| {
        d.selection.shapes.iter().any(|id| d.shape(*id).is_some_and(|sh| matches!(sh.kind, deckcraft_engine::model::ShapeKind::Picture { .. })))
    })
}

/// A press in a mode at slide point `(x, y)`: what the pointer then does. `Ok(true)` when the mode
/// took it.
pub fn down(mode: &mut Option<Mode>, s: &mut Session, x: f64, y: f64, tol: f64) -> Result<bool, String> {
    match *mode {
        None => Ok(false),
        Some(Mode::TransparentColor) => {
            // One click, as in PowerPoint: the mode ends whatever it hit.
            *mode = None;
            s.execute("picture.transparentColor", &json!({"at": [x, y]})).map_err(|e| e.to_string())?;
            Ok(true)
        }
        Some(Mode::DrawTable(_)) => {
            if !table_at(s, x, y) {
                // Off the tables: the pencil is put away.
                *mode = None;
                return Ok(false);
            }
            *mode = Some(Mode::DrawTable(Some(((x, y), (x, y)))));
            Ok(true)
        }
        Some(Mode::TableEraser) => {
            if !table_at(s, x, y) {
                *mode = None;
                return Ok(false);
            }
            // A click between borders merges nothing: the eraser stays on.
            let _ = s.execute("table.eraseLine", &json!({"at": [x, y], "tol": tol.max(6.0)}));
            Ok(true)
        }
    }
}

/// A drag in the pencil's mode.
pub fn drag(mode: &mut Option<Mode>, x: f64, y: f64) -> bool {
    match mode {
        Some(Mode::DrawTable(Some((_, to)))) => {
            *to = (x, y);
            true
        }
        Some(Mode::TransparentColor | Mode::TableEraser) => true,
        _ => false,
    }
}

/// The release: the pencil's line splits the cells it crossed (a click draws nothing).
pub fn up(mode: &mut Option<Mode>, s: &mut Session, x: f64, y: f64, tol: f64) -> Result<bool, String> {
    match *mode {
        Some(Mode::DrawTable(Some((from, _)))) => {
            *mode = Some(Mode::DrawTable(None));
            if (from.0 - x).hypot(from.1 - y) > tol.max(2.0) {
                s.execute("table.drawLine", &json!({"from": [from.0, from.1], "to": [x, y]})).map_err(|e| e.to_string())?;
            }
            Ok(true)
        }
        Some(_) => Ok(true),
        None => Ok(false),
    }
}

/// Whether a table on the edited surface is under `(x, y)`.
fn table_at(s: &Session, x: f64, y: f64) -> bool {
    s.active().is_some_and(|d| {
        d.shapes().iter().any(|sh| match (&sh.kind, sh.xfrm) {
            (deckcraft_engine::model::ShapeKind::Table(t), Some(b)) => x >= b.x && y >= b.y && x <= b.x + t.width() && y <= b.y + t.height(),
            _ => false,
        })
    })
}

/// The pencil's line while it is drawn, as a line tool's preview.
pub fn feedback(mode: Option<Mode>, page: usize, mut f: Option<Feedback>) -> Option<Feedback> {
    let Some(Mode::DrawTable(Some((a, b)))) = mode else { return f };
    let rect = PageRect { page, x: a.0.min(b.0), y: a.1.min(b.1), w: (a.0 - b.0).abs(), h: (a.1 - b.1).abs() };
    let ends: [Pt; 2] = [[a.0, a.1], [b.0, b.1]];
    f.get_or_insert_with(Feedback::default).preview = Some(json!({"rect": rect, "preset": "line", "ends": ends}));
    f
}

/// The cursor a mode shows.
pub fn cursor(mode: Option<Mode>) -> Option<&'static str> {
    mode.map(|m| match m {
        Mode::TransparentColor => "crosshair",
        Mode::DrawTable(_) => "crosshair",
        Mode::TableEraser => "cell",
    })
}
