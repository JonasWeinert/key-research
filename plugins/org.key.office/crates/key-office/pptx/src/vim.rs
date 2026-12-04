//! Key's Vim layer for decks (`vim.text`, `vim.edit`), as the DOCX back-end's: the text being
//! edited (a shape's, a table cell's or the speaker notes) as plain lines, one per paragraph,
//! with UTF-16 columns, and one command's steps as one undo step. `{"select": {"anchor": [line,
//! col], "head": [line, col]}}` places the selection; any other step is a registry command.
//! Without text being edited there is nothing to read (null) or edit (an error).
//! `"display": n` on `vim.text` says where `j`/`k` go by drawn line, and `"insert": true` on
//! `vim.edit` joins what is typed next to the change's undo step, as the DOCX back-end's.

use std::sync::Arc;

use deckcraft_engine::Session;
use deckcraft_engine::model::Presentation;
use serde_json::{Value, json};

/// UTF-16 units of the first `chars` characters of `text`.
fn utf16_of(text: &str, chars: usize) -> usize {
    text.chars().take(chars).map(char::len_utf16).sum()
}

/// The characters before UTF-16 column `col` of `text` (inside a pair: the one before it).
fn chars_of(text: &str, col: usize) -> usize {
    let mut units = 0;
    for (n, c) in text.chars().enumerate() {
        if units + c.len_utf16() > col {
            return n;
        }
        units += c.len_utf16();
    }
    text.chars().count()
}

fn lines(s: &Session) -> Option<Vec<String>> {
    let st = s.active()?;
    let ts = st.selection.text.as_ref()?;
    let body = deckcraft_engine::cmd::text::body_of(st, ts)?;
    Some(body.paragraphs.iter().map(|p| p.text()).collect())
}

/// Where `j`/`k` take the caret `n` drawn lines down and up, and the column they keep.
fn display(s: &Session, ts: &deckcraft_engine::TextSel, n: usize, goal: Option<f64>) -> Option<((usize, usize), (usize, usize), f64)> {
    use deckcraft_text::{Affinity, Pos};
    let st = s.active()?;
    let (l, _) = deckcraft_engine::cmd::text::text_frame(st, ts)?;
    let aff = if ts.at_line_end() { Affinity::Upstream } else { Affinity::Downstream };
    let from = Pos { para: ts.caret.0, ch: ts.caret.1 };
    let x = goal.or_else(|| l.caret_drawn(from, aff).map(|c| c.0))?;
    let walk = |down: bool| {
        let (mut at, mut a) = (from, aff);
        for _ in 0..n {
            let (p, b) = l.vertical_affine(at, a, down, x);
            if p == at {
                break;
            }
            (at, a) = (p, b);
        }
        (at.para, at.ch)
    };
    Some((walk(true), walk(false), x))
}

/// The text being edited, or null.
pub fn text(s: &Session, a: &Value) -> Value {
    let (Some(lines), Some(ts)) = (lines(s), s.active().and_then(|st| st.selection.text.clone())) else { return Value::Null };
    let at = |(p, o): (usize, usize)| -> [usize; 2] {
        let p = p.min(lines.len().saturating_sub(1));
        [p, utf16_of(lines.get(p).map_or("", String::as_str), o)]
    };
    let shown = a.get("display").and_then(Value::as_u64).and_then(|n| display(s, &ts, (n as usize).clamp(1, 10_000), a.get("goal").and_then(Value::as_f64)));
    json!({
        "display": shown.map(|(down, up, goal)| json!({"down": at(down), "up": at(up), "goal": goal})),
        "lines": lines,
        "head": at(ts.caret),
        "anchor": at(ts.anchor),
        "base": {"first": 0},
        "atStart": true,
        "atEnd": true,
    })
}

fn place(s: &Session, at: Option<&Value>) -> Result<[usize; 2], String> {
    let lines = lines(s).ok_or("no text is being edited")?;
    let n = |i: usize| at.and_then(|a| a.get(i)).and_then(Value::as_u64).map(|v| v as usize).ok_or("a position is [line, column]");
    let line = n(0)?.min(lines.len().saturating_sub(1));
    Ok([line, chars_of(lines.get(line).map_or("", String::as_str), n(1)?)])
}

/// A change that entered insert mode: the undo step it made (the deck it put back), so what is
/// typed until the insert ends folds into it.
#[derive(Clone, Debug)]
pub struct InsertMark {
    uid: u64,
    at: usize,
    before: Arc<Presentation>,
}

/// The change `vim.edit` just made, when it made an undo step (`undo` was `depth` long before).
pub fn insert_mark(s: &Session, depth: usize) -> Option<InsertMark> {
    let st = s.active()?;
    let entry = st.history.undo.get(depth).filter(|_| st.history.undo.len() == depth + 1)?;
    Some(InsertMark { uid: st.uid, at: depth, before: entry.doc.clone() })
}

/// The undo depth now (for `insert_mark`).
pub fn undo_depth(s: &Session) -> usize {
    s.active().map_or(0, |st| st.history.undo.len())
}

/// Ends an insert a change began: the change and what was typed after it become one undo step.
pub fn end_insert(s: &mut Session, mark: &mut Option<InsertMark>) {
    let Some(m) = mark.take() else { return };
    let Some(st) = s.active_mut() else { return };
    let still = st.uid == m.uid && st.history.undo.get(m.at).is_some_and(|e| Arc::ptr_eq(&e.doc, &m.before));
    if still && st.history.undo.len() > m.at + 1 {
        st.history.undo.truncate(m.at + 1);
    }
}

/// Does host command `command` end Vim's insert (anything but typing into the text)? As the
/// DOCX back-end's.
pub fn ends_insert(command: &str, a: &Value) -> bool {
    match command {
        "input.text" | "input.compose" | "input.commitComposition" | "input.paste" => false,
        "input.key" => {
            let m = |k: &str| a.get("mods").and_then(|m| m.get(k)).and_then(Value::as_bool).unwrap_or(false);
            let key = a.get("key").and_then(Value::as_str).unwrap_or("");
            m("ctrl") || m("meta") || matches!(key, "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown" | "Home" | "End" | "PageUp" | "PageDown" | "Tab")
        }
        "vim.text" | "vim.edit" | "pointer.down" | "cmd.run" | "cmd.runSteps" | "input.copy" | "doc.close" => true,
        _ => false,
    }
}

/// The steps of one Vim command as one undo step; `clipboard` when a step copied or cut.
pub fn edit(s: &mut Session, a: &Value) -> Result<Value, String> {
    let steps = a.get("steps").and_then(Value::as_array).ok_or("`steps` is required")?.clone();
    if steps.len() > 1000 {
        return Err("too many steps".into());
    }
    if lines(s).is_none() {
        return Err("no text is being edited".into());
    }
    let mut clipboard = None;
    crate::doc::as_one_step(s, "Vim", |s| {
        for step in &steps {
            if let Some(sel) = step.get("select") {
                let anchor = place(s, sel.get("anchor"))?;
                let caret = place(s, sel.get("head"))?;
                s.execute("text.select", &json!({"anchor": anchor, "caret": caret})).map_err(|e| format!("text.select: {e}"))?;
                continue;
            }
            let id = step.get("id").and_then(Value::as_str).ok_or("each step needs an `id` or `select`")?;
            if crate::states::declined(id) {
                return Err(format!("{id}: {}", crate::states::KEY_OWNS_FILES));
            }
            let params = step.get("params").cloned().filter(|p| !p.is_null()).unwrap_or_else(|| json!({}));
            let v = s.execute(id, &params).map_err(|e| format!("{id}: {e}"))?;
            if matches!(id, "edit.copy" | "edit.cut") {
                clipboard = Some(crate::input::clipboard_of(&v));
            }
        }
        Ok(())
    })?;
    Ok(match clipboard {
        Some(c) => json!({"clipboard": c}),
        None => json!({}),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn columns_are_utf16_units() {
        let t = "a\u{1F600}b";
        assert_eq!(utf16_of(t, 2), 3);
        assert_eq!(chars_of(t, 3), 2);
        assert_eq!(chars_of(t, 2), 1, "inside a pair: the character before it");
        assert_eq!(chars_of(t, 99), 3);
    }
}
