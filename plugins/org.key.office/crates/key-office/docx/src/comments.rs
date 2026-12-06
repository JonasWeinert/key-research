//! Rich Word comments (R21). `review.newComment`, `review.reply` and `review.editComment` also
//! take `markdown`, note Markdown (key_office_kit::comment): the engine writes the comment as it
//! does for `text`, then its story becomes the Markdown's paragraphs: bold, italic,
//! strikethrough and code as run formatting, hyperlinks as the comment's hyperlinks and Key
//! citations as Key's citation links (cite.rs), which `cite.list` finds and `cite.apply` formats
//! like the body's. One undo step. `review.comments` gives every comment's `markdown` beside its
//! `text`, so an edit starts from what the comment holds.

use key_office_kit::comment::{self, Para, Span};
use serde_json::{Value, json};
use wordcraft_doc::para::OBJ;
use wordcraft_doc::{CharProps, Document, Paragraph, StoryRef, para_block};
use wordcraft_engine::Session;

/// The font code is set in.
pub const CODE_FONT: &str = "Consolas";
/// Fonts read back as code.
const MONOSPACE: &[&str] = &[
    "consolas",
    "courier new",
    "courier",
    "menlo",
    "monaco",
    "sf mono",
    "source code pro",
    "lucida console",
    "cascadia code",
    "cascadia mono",
    "dejavu sans mono",
    "fira code",
    "jetbrains mono",
];

/// The commands that take `markdown`.
pub fn takes_markdown(id: &str) -> bool {
    matches!(id, "review.newComment" | "review.reply" | "review.editComment")
}

/// The params documented for `commands.list`.
pub fn params_doc(id: &str) -> Option<&'static str> {
    Some(match id {
        "review.newComment" => {
            r#"{"text"?: string, "markdown"?: string (note Markdown: **bold**, *italic*, ~~strike~~, `code`, [text](url) hyperlinks, [formatted citation](key://source/… or the public citation page) citations; wins over text)}"#
        }
        "review.reply" => {
            r#"{"id": non-negative 32-bit JSON integer, "text"?: string, "markdown"?: string (note Markdown, as review.newComment; one of text or markdown)}"#
        }
        "review.editComment" => {
            r#"{"id": non-negative 32-bit JSON integer, "text"?: string, "markdown"?: string (note Markdown, as review.newComment; one of text or markdown)}"#
        }
        _ => return None,
    })
}

/// A comment's paragraphs as Word paragraphs.
pub fn paragraphs(paras: &[Para]) -> Vec<Paragraph> {
    paras
        .iter()
        .map(|spans| {
            let mut p = Paragraph::new();
            let mut off = 0;
            for s in spans {
                let props = props_of(s);
                // A failed insert leaves the paragraph as far as it got; the text is never lost to a
                // panic.
                if let Ok(n) = p.insert_text(off, &s.text, &props) {
                    off += n;
                }
            }
            p.touch();
            p
        })
        .collect()
}

fn props_of(s: &Span) -> CharProps {
    let on = |b: bool| b.then_some(true);
    let mut c = CharProps { bold: on(s.bold), italic: on(s.italic), strike: on(s.strike), ..Default::default() };
    if s.code {
        c.font = Some(CODE_FONT.into());
    }
    if let Some(href) = &s.link {
        c.link = Some(href.clone());
        // A hyperlink looks like one; a citation is text (as `cite.insert` writes it).
        if !s.is_citation() {
            c.style = Some("Hyperlink".into());
        }
    }
    c
}

/// A comment story's paragraphs as spans: deleted text left out, a field as its result.
pub fn spans_of(doc: &Document, story: StoryRef) -> Vec<Para> {
    doc.para_paths(story)
        .iter()
        .filter_map(|path| doc.para(story, path))
        .map(|p| {
            let mut out: Para = Vec::new();
            let mut objects = 0usize;
            for (range, props) in p.run_ranges() {
                let Some(text) = p.text.get(range.clone()) else { continue };
                let mut t = String::with_capacity(text.len());
                for ch in text.chars() {
                    if ch == OBJ {
                        if props.del.is_none()
                            && let Some(o) = p.objects.get(objects)
                        {
                            t.push_str(o.plain_text());
                        }
                        objects += 1;
                    } else if props.del.is_none() {
                        t.push(ch);
                    }
                }
                let font = props.font.as_deref().map(str::to_ascii_lowercase);
                out.push(Span {
                    text: t,
                    bold: props.bold == Some(true),
                    italic: props.italic == Some(true),
                    strike: props.strike == Some(true) || props.double_strike == Some(true),
                    code: font.is_some_and(|f| MONOSPACE.contains(&f.as_str())),
                    link: props.link.clone(),
                });
            }
            comment::merge(out)
        })
        .collect()
}

/// A comment's note Markdown, by comment id.
pub fn markdown_of(doc: &Document, id: u32) -> Option<String> {
    let c = doc.comments.get(&id)?;
    Some(comment::to_markdown(&spans_of(doc, StoryRef::Part(c.part))))
}

/// `review.comments`' list with each comment's `markdown`.
pub fn with_markdown(doc: &Document, mut list: Value) -> Value {
    if let Some(items) = list.as_array_mut() {
        for it in items {
            let Some(id) = it.get("id").and_then(Value::as_u64).and_then(|x| u32::try_from(x).ok()) else { continue };
            if let Some(md) = markdown_of(doc, id) {
                it["markdown"] = json!(md);
            }
        }
    }
    list
}

/// `review.newComment` / `review.reply` / `review.editComment` with `markdown`: the engine's
/// command with the Markdown's plain text, then the comment's story set to its paragraphs, in the
/// same undo step. `None`: no `markdown`, the engine's command runs as it is.
pub fn run(s: &mut Session, id: &str, params: &Value) -> Result<Option<Value>, String> {
    if !takes_markdown(id) {
        return Ok(None);
    }
    let Some(md) = params.get("markdown").and_then(Value::as_str) else { return Ok(None) };
    let paras = comment::from_markdown(md);
    let mut plain = params.clone();
    if let Some(o) = plain.as_object_mut() {
        o.remove("markdown");
        o.insert("text".into(), json!(comment::plain_text(&paras)));
    }
    let v = s.run(id, &plain).map_err(|e| e.to_string())?;
    let cid =
        v.get("id").and_then(Value::as_u64).and_then(|x| u32::try_from(x).ok()).ok_or_else(|| format!("{id}: the engine gave no comment id"))?;
    let part = s.doc.comments.get(&cid).map(|c| c.part).ok_or("no such comment")?;
    let blocks = paragraphs(&paras).into_iter().map(para_block).collect();
    s.doc.set_story(StoryRef::Part(part), blocks).map_err(|e| e.to_string())?;
    s.touch();
    s.clamp_selection();
    Ok(Some(v))
}
