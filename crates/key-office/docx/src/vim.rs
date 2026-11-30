//! Key's Vim layer for documents (`vim.text`, `vim.edit`): the renderer's Vim core reads the
//! paragraphs around the caret as plain lines and edits them back through the engine's own
//! commands. Lines are the caret story's paragraphs in document order (table cells included),
//! a window `radius` paragraphs either side; columns are UTF-16 units, as JavaScript counts
//! them. `base` names the window (story and the ordinal of its first paragraph), so positions
//! after an edit resolve against the paragraphs as they are then.
//!
//! `vim.edit` runs its steps as one undo step: `{"select": {"anchor": [line, col], "head":
//! [line, col]}}` places the selection (no undo entry), any other step is a registry command
//! `{"id", "params"}`. Nothing is applied when a step fails.

use serde_json::{Value, json};
use wordcraft_doc::{Pos, StoryRef};
use wordcraft_engine::Session;

/// Most paragraphs either side of the caret one `vim.text` reads.
pub const MAX_RADIUS: usize = 5000;
const DEFAULT_RADIUS: usize = 400;

/// UTF-16 units before byte `off` of `text` (clamped to a character boundary).
pub fn utf16_of(text: &str, off: usize) -> usize {
    text.char_indices().take_while(|(i, _)| *i < off).map(|(_, c)| c.len_utf16()).sum()
}

/// The byte offset of UTF-16 column `col` in `text` (a column inside a pair, or past the end,
/// takes the boundary before it).
pub fn byte_of(text: &str, col: usize) -> usize {
    let mut units = 0;
    for (i, c) in text.char_indices() {
        if units + c.len_utf16() > col {
            return i;
        }
        units += c.len_utf16();
    }
    text.len()
}

/// The caret story's paragraphs around the caret, or null without a text caret.
pub fn text(s: &Session, a: &Value) -> Value {
    let radius = a.get("radius").and_then(Value::as_u64).map_or(DEFAULT_RADIUS, |r| (r as usize).min(MAX_RADIUS));
    let focus = s.sel.focus.clone();
    let story = focus.story;
    let paths = s.doc.para_paths(story);
    let Some(i) = paths.iter().position(|p| *p == focus.path) else { return Value::Null };
    let first = i.saturating_sub(radius);
    let last = (i + radius).min(paths.len() - 1);
    let window = &paths[first..=last];
    let lines: Vec<&str> = window.iter().map(|p| s.doc.para(story, p).map_or("", |q| q.text.as_str())).collect();
    let at = |p: &Pos| -> Option<[usize; 2]> {
        if p.story != story {
            return None;
        }
        let k = window.iter().position(|x| *x == p.path)?;
        Some([k, utf16_of(lines[k], p.off)])
    };
    let head = at(&focus);
    let anchor = at(&s.sel.anchor).or(head);
    json!({
        "lines": lines,
        "head": head,
        "anchor": anchor,
        "base": {"story": story, "first": first},
        "atStart": first == 0,
        "atEnd": last + 1 == paths.len(),
    })
}

fn place(s: &Session, story: StoryRef, first: usize, at: &Value) -> Result<Pos, String> {
    let n = |i: usize| at.get(i).and_then(Value::as_u64).map(|v| v as usize).ok_or("a position is [line, column]");
    let (line, col) = (n(0)?, n(1)?);
    let paths = s.doc.para_paths(story);
    let path = paths.get(first + line).or(paths.last()).ok_or("the story has no paragraphs")?.clone();
    let text = s.doc.para(story, &path).map_or("", |p| p.text.as_str());
    Ok(Pos { story, path, off: byte_of(text, col) })
}

/// Commands that change nothing (selection, caret, copy): they never join an undo step.
fn pure(id: &str) -> bool {
    id == "edit.copy" || id.starts_with("select.") || id.starts_with("caret.")
}

/// The steps of one Vim command, as one undo step; `clipboard` when a step copied or cut.
pub fn edit(s: &mut Session, a: &Value) -> Result<Value, String> {
    let base = a.get("base").ok_or("`base` is required")?;
    let story: StoryRef = serde_json::from_value(base.get("story").cloned().unwrap_or(Value::Null)).map_err(|e| format!("base.story: {e}"))?;
    let first = base.get("first").and_then(Value::as_u64).ok_or("base.first is required")? as usize;
    let steps = a.get("steps").and_then(Value::as_array).ok_or("`steps` is required")?;
    if steps.len() > 1000 {
        return Err("too many steps".into());
    }
    let snapshot = s.edit_snapshot();
    let mut edited = false;
    let mut copied = false;
    for step in steps {
        let r = if let Some(sel) = step.get("select") {
            let anchor = place(s, story, first, sel.get("anchor").unwrap_or(&Value::Null));
            let head = place(s, story, first, sel.get("head").unwrap_or(&Value::Null));
            match (anchor, head) {
                (Ok(anchor), Ok(focus)) => s.run("select.range", &json!({"anchor": anchor, "focus": focus})).map(|_| ()).map_err(|e| e.to_string()),
                (Err(e), _) | (_, Err(e)) => Err(e),
            }
        } else {
            let id = step.get("id").and_then(Value::as_str).ok_or("each step needs an `id` or `select`")?;
            let params = step.get("params").cloned().filter(|p| !p.is_null()).unwrap_or_else(|| json!({}));
            if !pure(id) && edited {
                s.join_next_undo();
            }
            let r = s.run(id, &params).map(|_| ()).map_err(|e| format!("{id}: {e}"));
            if r.is_ok() {
                copied |= matches!(id, "edit.copy" | "edit.cut");
                edited |= !pure(id);
            }
            r
        };
        if let Err(e) = r {
            s.restore(snapshot);
            return Err(e);
        }
    }
    let mut out = json!({});
    if copied {
        out["clipboard"] = json!({"html": s.clipboard_html, "text": s.clipboard_text});
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn columns_are_utf16_units_and_bytes_round_trip() {
        let t = "a\u{e9}\u{1F600}b";
        assert_eq!(utf16_of(t, 0), 0);
        assert_eq!(utf16_of(t, 1), 1);
        assert_eq!(utf16_of(t, 3), 2);
        assert_eq!(utf16_of(t, 7), 4);
        assert_eq!(byte_of(t, 4), 7);
        assert_eq!(byte_of(t, 3), 3, "inside a surrogate pair: the boundary before it");
        assert_eq!(byte_of(t, 99), t.len());
    }
}
