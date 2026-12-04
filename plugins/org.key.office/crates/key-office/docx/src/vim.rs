//! Key's Vim layer for documents (`vim.text`, `vim.edit`): the renderer's Vim core reads the
//! paragraphs around the caret as plain lines and edits them back through the engine's own
//! commands. Lines are the caret story's paragraphs in document order (table cells included),
//! a window `radius` paragraphs either side; columns are UTF-16 units, as JavaScript counts
//! them. `base` names the window (story and the ordinal of its first paragraph), so positions
//! after an edit resolve against the paragraphs as they are then.
//!
//! `vim.edit` runs its steps as one undo step: `{"select": {"anchor": [line, col], "head":
//! [line, col]}}` places the selection (no undo entry), any other step is a registry command
//! `{"id", "params"}`. Nothing is applied when a step fails. With `"insert": true` (a change
//! that enters insert mode: `cw`, `o`, `S`) what is typed next joins that undo step until the
//! insert ends (`ends_insert`: the next Vim command, a click, a caret key), as in Vim.
//!
//! `vim.text` with `"display": n` also says where `j`/`k` go: the caret `n` drawn (wrapped)
//! lines down and up, from the layout, and the column they keep (`goal`, given back next time).
//!
//! The window reaches the whole story when asked (`MAX_RADIUS`): reading 20,000 paragraphs
//! takes milliseconds (see tests/vim.rs), and the renderer asks for that much only for a jump to
//! the story's ends, a line number or a long count.

use serde_json::{Value, json};
use wordcraft_doc::{Pos, StoryRef};
use wordcraft_engine::Session;

/// Most paragraphs either side of the caret one `vim.text` reads: in practice the whole story.
pub const MAX_RADIUS: usize = 1_000_000;
/// Most drawn lines one `j`/`k` moves.
const MAX_DISPLAY: usize = 10_000;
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
pub fn text(s: &mut Session, a: &Value) -> Value {
    let radius = a.get("radius").and_then(Value::as_u64).map_or(DEFAULT_RADIUS, |r| (r as usize).min(MAX_RADIUS));
    let focus = s.sel.focus.clone();
    let story = focus.story;
    // `j`/`k`: where the layout takes the caret, drawn line by drawn line.
    let display = a.get("display").and_then(Value::as_u64).map(|n| (n as usize).clamp(1, MAX_DISPLAY)).map(|n| {
        let goal = a.get("goal").and_then(Value::as_f64).map(|g| g as f32).or(s.goal_x);
        let layout = s.layout();
        let hint = s.page_hint;
        let walk = |dir: i32| {
            let (mut at, mut gx) = (focus.clone(), goal);
            for _ in 0..n {
                match layout.vertical(&at, gx, dir, hint) {
                    Some((p, g)) if p.story == story && p != at => {
                        at = p;
                        gx = Some(g);
                    }
                    _ => break,
                }
            }
            (at, gx)
        };
        let (down, g1) = walk(1);
        let (up, g2) = walk(-1);
        (down, up, g1.or(g2))
    });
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
    let display = display.map(|(down, up, goal)| json!({"down": at(&down), "up": at(&up), "goal": goal}));
    json!({
        "display": display,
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

/// The undo history as a change that enters insert mode found it: what is typed until the
/// insert ends folds into the change's undo step.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct InsertMark(pub u64);

/// Ends an insert a change began: the change and what was typed after it become one undo step.
pub fn end_insert(s: &mut Session, mark: &mut Option<InsertMark>) {
    if let Some(InsertMark(m)) = mark.take()
        && s.undo_mark() > m + 1
    {
        s.merge_undo_since(m);
    }
}

/// Does host command `command` end Vim's insert (anything but typing into the text: the next
/// Vim command, a click, a caret key, a shortcut, a ribbon command)?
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
    // `j`/`k` keep their column across lines of other lengths (given back by `vim.text`).
    if let Some(goal) = a.get("goal").and_then(Value::as_f64) {
        s.goal_x = Some(goal as f32);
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
