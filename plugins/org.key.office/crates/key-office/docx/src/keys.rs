//! Keys the UI did not handle itself, decided as egui's `keys/canvas.rs` does: navigation and
//! editing keys as the platform's editor moves (Shift extends; ⌥/Ctrl by word, ⌘ by line on the
//! Mac), the equation being edited and a selected object first; every other chord through the
//! keymap of the registry's shortcuts with the user's Customize Keyboard changes.

use craft_keymap::{Chord, Keymap};
use serde_json::{Value, json};
use wordcraft_doc::{PartKind, Pos, StoryRef};
use wordcraft_engine::Session;

use crate::protocol::Modifiers;

/// The keymap, rebuilt when the user's overrides change.
#[derive(Default)]
pub struct Keys {
    built: Option<(craft_keymap::Overrides, Keymap)>,
}

impl Keys {
    fn keymap(&mut self, s: &Session) -> &Keymap {
        if self.built.as_ref().is_none_or(|(o, _)| o != s.keymap()) {
            let km = wordcraft_engine::keymap::registry_keymap(&s.registry, s.keymap());
            self.built = Some((s.keymap().clone(), km));
        }
        match &self.built {
            Some((_, km)) => km,
            None => unreachable_keymap(),
        }
    }
}

#[allow(clippy::panic)]
fn unreachable_keymap() -> ! {
    panic!("keymap was just built")
}

/// The registry's name for a key from `KeyboardEvent.code` (layout-independent) or `key`.
pub fn key_name(key: &str, code: &str) -> Option<String> {
    let named = match code {
        "ArrowLeft" => "Left",
        "ArrowRight" => "Right",
        "ArrowUp" => "Up",
        "ArrowDown" => "Down",
        "Home" | "End" | "PageUp" | "PageDown" | "Enter" | "Tab" | "Backspace" | "Delete" | "Escape" | "Space" | "Insert" => code,
        "NumpadEnter" => "Enter",
        "Equal" => "=",
        "Minus" | "NumpadSubtract" => "-",
        "NumpadAdd" => "+",
        "Period" | "NumpadDecimal" => ".",
        "Comma" => ",",
        "BracketLeft" => "[",
        "BracketRight" => "]",
        "Backslash" => "\\",
        "Semicolon" => ";",
        "Quote" => "'",
        "Backquote" => "`",
        "Slash" | "NumpadDivide" => "/",
        _ => "",
    };
    if !named.is_empty() {
        return Some(named.to_string());
    }
    if let Some(c) = code.strip_prefix("Key").filter(|c| c.len() == 1) {
        return Some(c.to_string());
    }
    if let Some(d) = code.strip_prefix("Digit").or_else(|| code.strip_prefix("Numpad")).filter(|d| d.len() == 1) {
        return Some(d.to_string());
    }
    if code.starts_with('F') && code[1..].parse::<u8>().is_ok() {
        return Some(code.to_string());
    }
    // No usable code (synthetic events): the key itself.
    match key {
        "ArrowLeft" => Some("Left".into()),
        "ArrowRight" => Some("Right".into()),
        "ArrowUp" => Some("Up".into()),
        "ArrowDown" => Some("Down".into()),
        " " => Some("Space".into()),
        k if k.chars().count() == 1 => Some(k.to_uppercase()),
        k if !k.is_empty() => Some(k.to_string()),
        _ => None,
    }
}

/// The chord as the registry writes it (`Mod+Shift+K`).
pub fn chord_text(name: &str, m: &Modifiers, with_shift: bool) -> String {
    let mac = cfg!(target_os = "macos");
    let mut s = String::new();
    if (mac && m.meta) || (!mac && m.ctrl) {
        s.push_str("Mod+");
    }
    if mac && m.ctrl {
        s.push_str("Ctrl+");
    }
    if m.alt {
        s.push_str("Alt+");
    }
    if m.shift && with_shift {
        s.push_str("Shift+");
    }
    s.push_str(name);
    s
}

pub struct KeyOutcome {
    pub handled: bool,
    pub command: Option<String>,
    /// A copy or cut the UI should put on the system clipboard.
    pub clipboard: Option<Value>,
}

fn ran(s: &mut Session, id: &str, params: Value) -> KeyOutcome {
    let ok = s.run(id, &params);
    KeyOutcome { handled: true, command: Some(id.to_string()), clipboard: ok.ok().filter(|_| matches!(id, "edit.copy" | "edit.cut")) }
}

fn not_handled() -> KeyOutcome {
    KeyOutcome { handled: false, command: None, clipboard: None }
}

pub fn handle(keys: &mut Keys, s: &mut Session, key: &str, code: &str, m: Modifiers) -> KeyOutcome {
    let Some(name) = key_name(key, code) else { return not_handled() };
    let mac = cfg!(target_os = "macos");
    let cmd = if mac { m.meta } else { m.ctrl };
    let word = if mac { m.alt && !m.meta && !m.ctrl } else { m.ctrl && !m.alt };
    if s.view.read_mode {
        return read_mode(s, &name, m);
    }
    let nav = matches!(name.as_str(), "Left" | "Right" | "Up" | "Down" | "Home" | "End" | "PageUp" | "PageDown");
    // The equation being edited takes the editing keys.
    if s.math.is_some()
        && let Some(o) = equation_key(s, &name, m, word)
    {
        return o;
    }
    if let Some(o) = object_key(s, &name, m, cmd) {
        return o;
    }
    if nav && !(m.ctrl && mac) && !s.column_mode {
        let prev = s.sel.focus.clone();
        if let Some(o) = nav_key(s, &name, m, cmd, word) {
            crate::cite::snap_after_move(s, &prev, m.shift);
            return o;
        }
    }
    if nav
        && !(m.ctrl && mac)
        && let Some(o) = nav_key(s, &name, m, cmd, word)
    {
        return o;
    }
    // Next to a citation, Backspace/Delete select it first, then remove it whole.
    if matches!(name.as_str(), "Backspace" | "Delete")
        && !cmd
        && !m.shift
        && let Some(id) = crate::cite::delete_key(s, name == "Delete")
    {
        return KeyOutcome { handled: true, command: Some(id.to_string()), clipboard: None };
    }
    if name == "Escape" && !cmd && !m.alt && !m.shift {
        return escape(s);
    }
    // Enter and Tab never split a citation: they go after it, as typing does.
    if matches!(name.as_str(), "Enter" | "Tab") && !cmd && !m.alt && s.math.is_none() && wordcraft_engine::cmd::objects::object_selection(s).is_none()
    {
        crate::cite::leave_for_typing(s);
    }
    // Shift+Delete with a selection cuts (Word for Windows).
    if name == "Delete" && m.shift && !cmd && !m.alt {
        if !s.sel.is_collapsed() {
            return ran(s, "edit.cut", json!({}));
        }
        return KeyOutcome { handled: true, command: None, clipboard: None };
    }
    // Every other chord: the keymap.
    let text = chord_text(&name, &m, true);
    if let Some(id) = lookup(keys, s, &text) {
        if matches!(id.as_str(), "edit.cut" | "edit.copy") && s.why_disabled(&id).is_some() {
            return KeyOutcome { handled: true, command: None, clipboard: None };
        }
        // Typing into a selected text box: Enter and Tab go into its text.
        return ran(s, &id, json!({}));
    }
    // Plain editing keys the keymap doesn't bind (word deletes on the Mac).
    let id = match name.as_str() {
        "Backspace" if word => "text.deleteWordBack",
        "Delete" if word => "text.deleteWordForward",
        "Backspace" => "text.backspace",
        "Delete" => "text.delete",
        "Enter" if m.shift => "text.lineBreak",
        "Enter" => "text.newParagraph",
        "Tab" if m.shift => "text.backTab",
        "Tab" => "text.tab",
        _ => "",
    };
    if !id.is_empty() && !cmd {
        return ran(s, id, json!({}));
    }
    not_handled()
}

/// A selected object: arrows nudge a floating one, Enter goes into a text box.
fn object_key(s: &mut Session, name: &str, m: Modifiers, cmd: bool) -> Option<KeyOutcome> {
    wordcraft_engine::cmd::objects::object_selection(s)?;
    {
        let step = if m.ctrl || m.alt || m.meta { 1.0 } else { 7.2 };
        let d = match name {
            "Left" => Some((-step, 0.0)),
            "Right" => Some((step, 0.0)),
            "Up" => Some((0.0, -step)),
            "Down" => Some((0.0, step)),
            _ => None,
        };
        if let Some((dx, dy)) = d
            && s.run("arrange.nudge", &json!({"dx": dx, "dy": dy})).is_ok()
        {
            return Some(KeyOutcome { handled: true, command: Some("arrange.nudge".into()), clipboard: None });
        }
        if name == "Enter" && !cmd && enter_text_box(s) {
            return Some(KeyOutcome { handled: true, command: Some("caret.set".into()), clipboard: None });
        }
    }
    None
}

/// Arrows, Home, End, Page Up and Down as the platform's editor moves.
fn nav_key(s: &mut Session, name: &str, m: Modifiers, cmd: bool, word: bool) -> Option<KeyOutcome> {
    let mac = cfg!(target_os = "macos");
    let extend = m.shift;
    let id = match name {
        "Left" if cmd && mac => "caret.home",
        "Right" if cmd && mac => "caret.end",
        "Up" if cmd && mac => "caret.docStart",
        "Down" if cmd && mac => "caret.docEnd",
        "Left" if word => "caret.wordLeft",
        "Right" if word => "caret.wordRight",
        "Up" if word => "caret.paraUp",
        "Down" if word => "caret.paraDown",
        "Home" if cmd => "caret.docStart",
        "End" if cmd => "caret.docEnd",
        "Left" => "caret.left",
        "Right" => "caret.right",
        "Up" => "caret.up",
        "Down" => "caret.down",
        "Home" => "caret.home",
        "End" => "caret.end",
        "PageUp" if !cmd => "caret.pageUp",
        "PageDown" if !cmd => "caret.pageDown",
        _ => "",
    };
    if !id.is_empty() {
        if s.column_mode {
            return Some(ran(s, id, json!({"extend": true})));
        }
        return Some(ran(s, id, json!({"extend": extend})));
    }
    None
}

fn lookup(keys: &mut Keys, s: &Session, text: &str) -> Option<String> {
    let chord = Chord::parse(text).ok()?;
    let km = keys.keymap(s);
    let c = km.holder(&chord)?;
    let id = c.id.clone();
    s.registry.get(&id).map(|_| id)
}

fn read_mode(s: &mut Session, name: &str, m: Modifiers) -> KeyOutcome {
    match name {
        "Escape" => {
            let _ = s.run("view.readMode", &json!({"value": false}));
            KeyOutcome { handled: true, command: Some("view.readMode".into()), clipboard: None }
        }
        "C" if crate::pointer::cmd_key(&m) => {
            let text = s.selected_text();
            KeyOutcome { handled: true, command: Some("edit.copy".into()), clipboard: Some(json!({"text": text})) }
        }
        "Left" | "PageUp" | "Up" => ran(s, "caret.pageUp", json!({})),
        "Right" | "PageDown" | "Down" | "Space" => ran(s, "caret.pageDown", json!({})),
        _ => not_handled(),
    }
}

fn equation_key(s: &mut Session, name: &str, m: Modifiers, word: bool) -> Option<KeyOutcome> {
    let cmd = crate::pointer::cmd_key(&m);
    if cmd || word {
        return None;
    }
    let (id, params) = match name {
        "Left" => ("equation.move", json!({"dir": "left"})),
        "Right" => ("equation.move", json!({"dir": "right"})),
        "Up" => ("equation.move", json!({"dir": "up"})),
        "Down" => ("equation.move", json!({"dir": "down"})),
        "Home" => ("equation.move", json!({"dir": "home"})),
        "End" => ("equation.move", json!({"dir": "end"})),
        "Tab" if m.shift => ("equation.move", json!({"dir": "prev"})),
        "Tab" => ("equation.move", json!({"dir": "next"})),
        "Backspace" => ("equation.backspace", json!({})),
        "Delete" => ("equation.delete", json!({})),
        "Enter" => ("equation.enter", json!({})),
        "Escape" => ("equation.exit", json!({})),
        _ => return None,
    };
    Some(ran(s, id, params))
}

pub fn enter_text_box(s: &mut Session) -> bool {
    let Some((_, wordcraft_doc::InlineObject::Shape { story: Some(id), .. })) =
        wordcraft_engine::cmd::objects::object_selection(s).map(|(p, o)| (p, o.clone()))
    else {
        return false;
    };
    if s.doc.parts.get(&id).is_none_or(|p| p.kind != PartKind::TextBox) {
        return false;
    }
    let id = s.doc.text_box_chain(id).and_then(|c| c.first().copied()).unwrap_or(id);
    let end = s.doc.end_of(StoryRef::Part(id));
    s.run("caret.set", &json!({"pos": serde_json::to_value(&end).unwrap_or_default()})).is_ok()
}

/// Escape: the nearest thing that takes it (egui's `cancel`).
fn escape(s: &mut Session) -> KeyOutcome {
    let done = |id: &str| KeyOutcome { handled: true, command: Some(id.to_string()), clipboard: None };
    if s.painter.is_some() {
        s.painter = None;
        return done("edit.formatPainter");
    }
    if s.view.draw.mode != wordcraft_engine::cmd::draw::DrawMode::Select {
        let _ = s.run("draw.select", &json!({}));
        return done("draw.select");
    }
    if let StoryRef::Part(id) = s.sel.focus.story
        && s.doc.parts.get(&id).is_some_and(|p| p.kind == PartKind::TextBox)
        && let Some(end) = s.doc.text_box_anchor(id)
        && let Some(off) = end.off.checked_sub(wordcraft_doc::para::OBJ.len_utf8())
    {
        let start = Pos { off, ..end.clone() };
        let _ = s.run("select.range", &json!({"anchor": start, "focus": end}));
        return done("select.range");
    }
    if matches!(s.sel.focus.story, StoryRef::Part(_)) && s.sel.is_collapsed() {
        let _ = s.run("insert.closeHeader", &json!({}));
        return done("insert.closeHeader");
    }
    if s.view.focus_mode {
        return ran(s, "view.focus", json!({"value": false}));
    }
    if s.view.full_screen_view {
        return ran(s, "view.fullScreenView", json!({"value": false}));
    }
    if !s.sel.is_collapsed() {
        return ran(s, "select.collapse", json!({}));
    }
    not_handled()
}
