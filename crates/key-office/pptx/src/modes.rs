//! Pointer modes the host keeps beside DeckCraft's tools, as egui's canvas does: Picture Format ›
//! Color › Set Transparent Color (the next click on the picture takes its colour there), Table
//! Design › Draw Table (the pencil: each drag on a table splits the cells it crosses, a box dragged
//! on an empty part of the slide draws a one-cell table there, as PowerPoint's pencil does) and
//! Eraser (each click merges the cells on either side of the border under it). The ribbon's commands without their
//! parameters turn a mode on or off (`picture.transparentColor`, `table.drawLine`,
//! `table.eraseLine`); with them they run as the engine's. Esc, another tool or crop mode ends one.

use deckcraft_engine::Session;
use serde_json::{Value, json};

use crate::protocol::{Feedback, PageRect, Pt};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Mode {
    /// One click on a selected picture.
    TransparentColor,
    /// The pencil, with the drag under way.
    DrawTable(Option<Stroke>),
    TableEraser,
}

/// The pencil's drag: a line on a table, or a new table's box off one.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Stroke {
    pub from: (f64, f64),
    pub to: (f64, f64),
    /// Begun off a table: the corners of a table to draw.
    pub new_table: bool,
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
            // Off the tables, the drag is a new table's box (a click there puts the pencil away).
            *mode = Some(Mode::DrawTable(Some(Stroke { from: (x, y), to: (x, y), new_table: !table_at(s, x, y) })));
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
        Some(Mode::DrawTable(Some(stroke))) => {
            stroke.to = (x, y);
            true
        }
        Some(Mode::TransparentColor | Mode::TableEraser) => true,
        _ => false,
    }
}

/// The release: the pencil's line splits the cells it crossed, its box off a table draws a
/// one-cell table (the engine's `table.drawLine` does either); a click on a table draws nothing,
/// one off the tables puts the pencil away.
pub fn up(mode: &mut Option<Mode>, s: &mut Session, x: f64, y: f64, tol: f64) -> Result<bool, String> {
    match *mode {
        Some(Mode::DrawTable(Some(Stroke { from, new_table, .. }))) => {
            let dragged = (from.0 - x).hypot(from.1 - y) > tol.max(2.0);
            *mode = (dragged || !new_table).then_some(Mode::DrawTable(None));
            if dragged {
                let r = s.execute("table.drawLine", &json!({"from": [from.0, from.1], "to": [x, y]}));
                // Too small a box makes no table, and isn't an error to show.
                if !new_table {
                    r.map_err(|e| e.to_string())?;
                }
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

/// The pencil's line while it is drawn, as a line tool's preview; a new table's box as a
/// rectangle's.
pub fn feedback(mode: Option<Mode>, page: usize, mut f: Option<Feedback>) -> Option<Feedback> {
    let Some(Mode::DrawTable(Some(Stroke { from: a, to: b, new_table }))) = mode else { return f };
    let rect = PageRect { page, x: a.0.min(b.0), y: a.1.min(b.1), w: (a.0 - b.0).abs(), h: (a.1 - b.1).abs() };
    let preview = if new_table {
        json!({"rect": rect, "preset": "rect"})
    } else {
        let ends: [Pt; 2] = [[a.0, a.1], [b.0, b.1]];
        json!({"rect": rect, "preset": "line", "ends": ends})
    };
    f.get_or_insert_with(Feedback::default).preview = Some(preview);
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
