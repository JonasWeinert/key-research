//! Key's Vim layer for decks (`vim.text`, `vim.edit`), as the DOCX back-end's: the text being
//! edited (a shape's, a table cell's or the speaker notes) as plain lines, one per paragraph,
//! with UTF-16 columns, and one command's steps as one undo step. `{"select": {"anchor": [line,
//! col], "head": [line, col]}}` places the selection; any other step is a registry command.
//! Without text being edited there is nothing to read (null) or edit (an error).

use deckcraft_engine::Session;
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

/// The text being edited, or null.
pub fn text(s: &Session) -> Value {
    let (Some(lines), Some(ts)) = (lines(s), s.active().and_then(|st| st.selection.text.clone())) else { return Value::Null };
    let at = |(p, o): (usize, usize)| -> [usize; 2] {
        let p = p.min(lines.len().saturating_sub(1));
        [p, utf16_of(lines.get(p).map_or("", String::as_str), o)]
    };
    json!({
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
