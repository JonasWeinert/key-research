//! Text: find, replace every match, insert or replace text at an anchor, apply a style.

use serde_json::{Value, json};

use crate::schema::{array, boolean, doc, integer, object, one_of, open_object, slide, string};
use crate::slides::{self, Target};
use crate::{BOTH, Ctx, DOCX, Spec, copy, doc_of, str_of};

/// Where text goes: an anchor in a Word document, a slide's shape or notes in a deck.
fn place_props(extra: Value) -> Value {
    let mut props = json!({
        "doc": doc(),
        "anchor": string("DOCX: heading:<slug>, bookmark:<name>, start, end, document or bibliography (document.outline lists them); PPTX: the slide, slide:<key>"),
        "slide": slide(),
        "shape": json!({"type": ["integer", "string"], "description": "PPTX: the shape's id, its name, or title, body or subtitle (its placeholder); default body, else title"}),
        "notes": boolean("PPTX: the slide's speaker notes"),
    });
    if let (Some(p), Some(more)) = (props.as_object_mut(), extra.as_object()) {
        p.extend(more.clone());
    }
    props
}

pub fn specs() -> Vec<Spec> {
    vec![
        Spec {
            name: "text.find",
            title: "Find text",
            description: "Every match of `text`: in a Word document's body, with the words around it and its page; in a deck's slides (shapes, table cells) and notes, with the slide's anchor. The editor's selection and its Find pane stay as they were.",
            kinds: BOTH,
            mutates: false,
            params: || {
                object(
                    json!({
                        "doc": doc(),
                        "text": string("What to find"),
                        "matchCase": boolean(""),
                        "wholeWord": boolean(""),
                        "regex": boolean("DOCX: `text` is a regular expression"),
                        "limit": integer("At most this many matches (default 200)"),
                    }),
                    &["doc", "text"],
                )
            },
            result: || {
                object(
                    json!({
                        "count": integer("Matches in all"),
                        "matches": array(open_object(json!({"text": string(""), "before": string("DOCX"), "after": string("DOCX"), "page": integer("DOCX, 0-based"), "anchor": string("PPTX: the slide"), "slide": integer("PPTX, 0-based"), "shape": integer("PPTX: the shape's id (null: the notes)"), "inNotes": boolean("PPTX")}), ""), ""),
                    }),
                    &["count", "matches"],
                )
            },
            run: find,
        },
        Spec {
            name: "text.replaceAll",
            title: "Replace all",
            description: "Replaces every match of `text` with `with` (a Word document's body; a deck's slides and notes), as one undo step. Word documents take ^p ^t … codes and, with `regex`, $1 groups in `with`.",
            kinds: BOTH,
            mutates: true,
            params: || {
                object(
                    json!({"doc": doc(), "text": string("What to find"), "with": string("What replaces it"), "matchCase": boolean(""), "wholeWord": boolean(""), "regex": boolean("DOCX")}),
                    &["doc", "text", "with"],
                )
            },
            result: || object(json!({"replaced": integer("How many")}), &["replaced"]),
            run: replace_all,
        },
        Spec {
            name: "text.insert",
            title: "Insert text",
            description: "Adds text at the start or end of a place, as one undo step. A Word document's heading section, the whole document and the bibliography take whole paragraphs (each line of `text` one paragraph, after or before what is there); a bookmark takes the text where it starts or ends. In a deck: a shape's text or the slide's notes (lines are paragraphs).",
            kinds: BOTH,
            mutates: true,
            params: || {
                object(
                    place_props(json!({"position": one_of(&["start", "end"], "Default end"), "text": string("The text; \\n starts a paragraph")})),
                    &["doc", "text"],
                )
            },
            result: || open_object(json!({"anchor": string("Where it went")}), ""),
            run: insert,
        },
        Spec {
            name: "text.set",
            title: "Replace text",
            description: "Replaces what a place holds with `text` (one undo step): a Word document's section under its heading (`part: content`, the default), the heading itself (`part: heading`) or both (`all`), a bookmark's text, the whole document; in a deck, a shape's text (its first run's formatting kept) or the slide's notes.",
            kinds: BOTH,
            mutates: true,
            params: || {
                object(
                    place_props(
                        json!({"part": one_of(&["content", "heading", "all"], "DOCX: what of a heading's section (default content)"), "text": string("The text; \\n starts a paragraph")}),
                    ),
                    &["doc", "text"],
                )
            },
            result: || open_object(json!({"anchor": string("")}), ""),
            run: set,
        },
        Spec {
            name: "style.apply",
            title: "Apply style",
            description: "Applies a paragraph or character style (by name or id: \"Heading 2\", \"Quote\", \"Emphasis\") to a place in a Word document: a heading's section (`part: content`), the heading (`heading`, the default for a heading), both (`all`), a bookmark's text or the whole document.",
            kinds: DOCX,
            mutates: true,
            params: || {
                object(
                    json!({"doc": doc(), "anchor": string("heading:<slug>, bookmark:<name>, document or bibliography"), "style": string("The style's name or id"), "part": one_of(&["content", "heading", "all"], "")}),
                    &["doc", "anchor", "style"],
                )
            },
            result: || object(json!({"style": string(""), "text": string("The text it went on")}), &["style"]),
            run: apply_style,
        },
    ]
}

fn find(c: &Ctx, p: &Value) -> Result<Value, String> {
    let doc = doc_of(p)?;
    let limit = p.get("limit").and_then(Value::as_u64).unwrap_or(200) as usize;
    if c.kind(doc)? == "docx" {
        let mut args = json!({"text": p["text"], "limit": limit});
        copy(p, &mut args, &[("matchCase", "matchCase"), ("wholeWord", "wholeWord"), ("regex", "regex")]);
        let v = c.query(doc, "text.search", args)?;
        let matches: Vec<Value> = v["matches"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|m| json!({"text": m["text"], "before": m["before"], "after": m["after"], "page": m["page"], "start": m["start"], "end": m["end"]}))
            .collect();
        return Ok(json!({"count": v["count"], "matches": matches}));
    }
    let mut args = json!({"text": p["text"]});
    copy(p, &mut args, &[("matchCase", "matchCase"), ("wholeWord", "wholeWords")]);
    let found = c.query(doc, "text.find", args)?;
    let keys = slides::keys(c, doc)?;
    let all = found.as_array().cloned().unwrap_or_default();
    let matches: Vec<Value> = all
        .iter()
        .take(limit)
        .map(|m| {
            let i = m["slide"].as_u64().unwrap_or(0) as usize;
            let mut o = m.clone();
            o["anchor"] = json!(keys.get(i).map(|k| format!("slide:{k}")));
            o["inNotes"] = json!(m["shape"].is_null());
            o["text"] = p["text"].clone();
            o
        })
        .collect();
    Ok(json!({"count": all.len(), "matches": matches}))
}

fn replace_all(c: &Ctx, p: &Value) -> Result<Value, String> {
    let doc = doc_of(p)?;
    if c.kind(doc)? == "docx" {
        // In the body, wherever the caret was.
        c.cmd(doc, "anchor.select", json!({"anchor": "start"}))?;
        let mut args = json!({"text": p["text"], "with": p["with"]});
        copy(p, &mut args, &[("matchCase", "matchCase"), ("wholeWord", "wholeWord"), ("regex", "regex")]);
        let v = c.cmd(doc, "edit.replaceAll", args)?;
        return Ok(json!({"replaced": v["replaced"].as_u64().unwrap_or(0)}));
    }
    let mut args = json!({"text": p["text"], "with": p["with"]});
    copy(p, &mut args, &[("matchCase", "matchCase"), ("wholeWord", "wholeWords")]);
    match c.cmd(doc, "text.replace", args) {
        Ok(v) => Ok(json!({"replaced": v["replaced"].as_u64().unwrap_or(0)})),
        Err(e) if e.contains("no matches") => Ok(json!({"replaced": 0})),
        Err(e) => Err(e),
    }
}

/// Paragraph-level places take whole paragraphs: the line breaks that keep `text` apart from
/// what is there.
fn as_paragraphs(text: &str, position: &str, empty: bool) -> String {
    match (position, empty) {
        (_, true) => text.to_string(),
        ("start", false) => format!("{text}\n"),
        _ => format!("\n{text}"),
    }
}

fn insert(c: &Ctx, p: &Value) -> Result<Value, String> {
    let doc = doc_of(p)?;
    let text = str_of(p, "text").unwrap_or("");
    let position = str_of(p, "position").unwrap_or("end");
    if c.kind(doc)? == "docx" {
        let anchor = str_of(p, "anchor").unwrap_or("end");
        let at = c.cmd(doc, "anchor.select", json!({"anchor": anchor, "part": position}))?;
        let text = match at["kind"].as_str() {
            Some("bookmark") => text.to_string(),
            // A heading with nothing under it: after the heading.
            Some("heading") if at["empty"] == json!(true) => format!("\n{text}"),
            _ => as_paragraphs(text, position, at["empty"] == json!(true)),
        };
        c.cmd(doc, "text.insert", json!({"text": text, "raw": true, "paragraphs": true}))?;
        return Ok(json!({"anchor": anchor}));
    }
    let t = slides::target(c, doc, p)?;
    let empty = t.text.trim().is_empty();
    let text = as_paragraphs(text, position, empty);
    let edit = edit_params(&t, position == "start");
    c.steps(doc, &[("slide.go", json!({"index": t.index})), ("text.edit", edit), ("text.insert", json!({"text": text})), ("text.exit", json!({}))])?;
    Ok(json!({"anchor": t.anchor}))
}

/// `text.edit`'s parameters for a target: its shape or the notes, at its start or end.
pub(crate) fn edit_params(t: &Target, at_start: bool) -> Value {
    let mut edit = match t.shape {
        Some(id) => json!({"id": id}),
        None => json!({"notes": true}),
    };
    if at_start {
        edit["at"] = json!([0, 0]);
    } else {
        edit["end"] = json!(true);
    }
    edit
}

fn set(c: &Ctx, p: &Value) -> Result<Value, String> {
    let doc = doc_of(p)?;
    let text = str_of(p, "text").unwrap_or("");
    if c.kind(doc)? == "docx" {
        let anchor = str_of(p, "anchor").ok_or("`anchor` is required (document.outline lists them)")?;
        let part = str_of(p, "part").unwrap_or("content");
        let at = c.cmd(doc, "anchor.select", json!({"anchor": anchor, "part": part}))?;
        // A heading with nothing under it gets its content after it.
        let text = if at["kind"] == "heading" && part == "content" && at["empty"] == json!(true) { format!("\n{text}") } else { text.to_string() };
        if text.is_empty() {
            if !at["text"].as_str().unwrap_or("").is_empty() {
                c.cmd(doc, "text.delete", json!({}))?;
            }
        } else {
            c.cmd(doc, "text.insert", json!({"text": text, "raw": true, "paragraphs": true}))?;
        }
        return Ok(json!({"anchor": anchor}));
    }
    let t = slides::target(c, doc, p)?;
    match t.shape {
        Some(id) => c.steps(doc, &[("slide.go", json!({"index": t.index})), ("text.set", json!({"id": id, "text": text}))])?,
        None => vec![c.cmd(doc, "slide.notes", json!({"index": t.index, "text": text}))?],
    };
    Ok(json!({"anchor": t.anchor}))
}

fn apply_style(c: &Ctx, p: &Value) -> Result<Value, String> {
    let doc = doc_of(p)?;
    let anchor = str_of(p, "anchor").unwrap_or("");
    let part = str_of(p, "part").unwrap_or(if anchor.starts_with("heading:") { "heading" } else { "content" });
    let at = c.cmd(doc, "anchor.select", json!({"anchor": anchor, "part": part}))?;
    c.cmd(doc, "styles.apply", json!({"style": p["style"]}))?;
    Ok(json!({"style": p["style"], "text": at["text"]}))
}
