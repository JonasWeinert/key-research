//! Slides: list, look at one, add from a layout, duplicate, move, delete, speaker notes. Slides
//! are named by their 0-based index or their anchor (`slide:<key>`, stable while the deck is
//! edited and in its file); shapes by their id, name or placeholder.

use serde_json::{Value, json};

use crate::schema::{any, array, boolean, doc, integer, object, open_object, slide, string};
use crate::{Ctx, PPTX, Spec, doc_of, str_of};

fn slide_info_schema() -> Value {
    object(
        json!({"index": integer("0-based"), "id": integer("The engine's id"), "key": string(""), "anchor": string("slide:<key>")}),
        &["index", "anchor"],
    )
}

pub fn specs() -> Vec<Spec> {
    vec![
        Spec {
            name: "slides.list",
            title: "List slides",
            description: "The deck's slides in order (index, anchor, id, title, layout, section, hidden, whether it has notes, a transition, animations, comments) and its sections.",
            kinds: PPTX,
            mutates: false,
            params: || object(json!({"doc": doc()}), &["doc"]),
            result: || open_object(json!({"slides": array(any(""), ""), "sections": array(any(""), "")}), ""),
            run: list,
        },
        Spec {
            name: "slides.get",
            title: "Slide",
            description: "One slide: its layout, title, shapes (id, name, kind, placeholder, text, box [x, y, w, h] in points, hidden) and speaker notes. Shape ids and names address text.insert, text.set and citations.insert.",
            kinds: PPTX,
            mutates: false,
            params: || object(json!({"doc": doc(), "slide": slide()}), &["doc", "slide"]),
            result: || {
                open_object(
                    json!({"index": integer(""), "anchor": string(""), "layout": string(""), "title": string(""), "shapes": array(open_object(json!({"id": integer(""), "name": string(""), "kind": string(""), "placeholder": string(""), "text": string("")}), ""), ""), "notes": string(""), "hidden": boolean("")}),
                    "",
                )
            },
            run: get,
        },
        Spec {
            name: "slides.add",
            title: "Add slide",
            description: "Adds a slide from a layout (title, titleAndContent, sectionHeader, twoContent, comparison, titleOnly, blank, contentWithCaption, pictureWithCaption, or a layout's name), after `after` (default: at the end), with its title, body (one paragraph per line; leading tabs indent) and notes, as one undo step.",
            kinds: PPTX,
            mutates: true,
            params: || {
                object(
                    json!({"doc": doc(), "layout": string("Default titleAndContent"), "after": slide(), "title": string(""), "body": string(""), "notes": string("")}),
                    &["doc"],
                )
            },
            result: slide_info_schema,
            run: add,
        },
        Spec {
            name: "slides.duplicate",
            title: "Duplicate slide",
            description: "Copies a slide; the copy comes right after it (with an anchor of its own).",
            kinds: PPTX,
            mutates: true,
            params: || object(json!({"doc": doc(), "slide": slide()}), &["doc", "slide"]),
            result: slide_info_schema,
            run: duplicate,
        },
        Spec {
            name: "slides.move",
            title: "Move slide",
            description: "Moves a slide to index `to` (counted without it). Its anchor stays.",
            kinds: PPTX,
            mutates: true,
            params: || object(json!({"doc": doc(), "slide": slide(), "to": integer("The 0-based index it goes to")}), &["doc", "slide", "to"]),
            result: slide_info_schema,
            run: move_slide,
        },
        Spec {
            name: "slides.delete",
            title: "Delete slide",
            description: "Deletes a slide.",
            kinds: PPTX,
            mutates: true,
            params: || object(json!({"doc": doc(), "slide": slide()}), &["doc", "slide"]),
            result: || object(json!({"slides": integer("Slides left")}), &["slides"]),
            run: delete,
        },
        Spec {
            name: "slides.notes",
            title: "Speaker notes",
            description: "A slide's speaker notes; with `text`, replaces them first (untouched notes keep their formatting).",
            kinds: PPTX,
            mutates: true,
            params: || object(json!({"doc": doc(), "slide": slide(), "text": string("The new notes; \\n starts a paragraph")}), &["doc", "slide"]),
            result: || object(json!({"notes": string("")}), &["notes"]),
            run: notes,
        },
    ]
}

/// Every slide's key, by index.
pub(crate) fn keys(c: &Ctx, doc: u64) -> Result<Vec<String>, String> {
    let v = c.call("slides.list", json!({"doc": doc}))?;
    Ok(v["slides"].as_array().into_iter().flatten().map(|s| s["key"].as_str().unwrap_or("").to_string()).collect())
}

/// A slide's index from its index or anchor.
pub(crate) fn index_of(c: &Ctx, doc: u64, r: &Value) -> Result<usize, String> {
    match r {
        Value::Number(n) => {
            let i = n.as_u64().ok_or("a slide's index is 0 or more")? as usize;
            let count = keys(c, doc)?.len();
            if i >= count {
                return Err(format!("no slide {i}: the deck has {count}"));
            }
            Ok(i)
        }
        Value::String(s) => {
            let v = c
                .call("slides.resolve", json!({"doc": doc, "anchor": s}))
                .map_err(|_| format!("no slide `{s}` (document.outline lists the anchors)"))?;
            v["index"].as_u64().map(|i| i as usize).ok_or_else(|| format!("no slide `{s}`"))
        }
        _ => Err("`slide` is an index or an anchor".into()),
    }
}

/// The slide at an index, as actions answer it.
fn info_at(c: &Ctx, doc: u64, index: usize) -> Result<Value, String> {
    let v = c.call("slides.list", json!({"doc": doc}))?;
    let s = v["slides"].get(index).ok_or_else(|| format!("no slide {index}"))?;
    let key = s["key"].as_str().unwrap_or("");
    Ok(json!({"index": index, "id": s["id"], "key": key, "anchor": format!("slide:{key}")}))
}

/// Where text goes in a deck: a slide, and one of its shapes or its notes (`shape: None`).
pub(crate) struct Target {
    pub index: usize,
    pub anchor: String,
    pub shape: Option<u64>,
    /// What it holds now.
    pub text: String,
}

const NOT_BODY: [&str; 7] = ["title", "ctrTitle", "subTitle", "dt", "ftr", "sldNum", "hdr"];

/// The slide (`slide`, else `anchor`) and the shape (`shape`, default body then title) or the
/// notes (`notes: true`) an action writes in.
pub(crate) fn target(c: &Ctx, doc: u64, p: &Value) -> Result<Target, String> {
    let r = p.get("slide").or_else(|| p.get("anchor")).ok_or("name the slide (`slide` or `anchor`; document.outline lists them)")?;
    let index = index_of(c, doc, r)?;
    let s = c.query(doc, "slide.inspect", json!({"index": index}))?;
    let anchor = info_at(c, doc, index)?["anchor"].as_str().unwrap_or("").to_string();
    if p.get("notes").and_then(Value::as_bool) == Some(true) {
        return Ok(Target { index, anchor, shape: None, text: s["notes"].as_str().unwrap_or("").to_string() });
    }
    let shapes = s["shapes"].as_array().cloned().unwrap_or_default();
    let ph = |sh: &Value| sh["placeholder"].as_str().unwrap_or("").to_string();
    let by_kind = |kinds: &[&str]| shapes.iter().find(|sh| kinds.contains(&ph(sh).as_str())).cloned();
    let body = || {
        by_kind(&["body", "obj"])
            .or_else(|| shapes.iter().find(|sh| sh.get("placeholder").is_some() && !NOT_BODY.contains(&ph(sh).as_str())).cloned())
    };
    let found = match p.get("shape") {
        None | Some(Value::Null) => body().or_else(|| by_kind(&["title", "ctrTitle"])),
        Some(Value::Number(n)) => shapes.iter().find(|sh| sh["id"].as_u64() == n.as_u64()).cloned(),
        Some(Value::String(name)) => match name.as_str() {
            "title" => by_kind(&["title", "ctrTitle"]),
            "subtitle" => by_kind(&["subTitle"]),
            "body" => body(),
            other => shapes.iter().find(|sh| sh["name"].as_str() == Some(other)).cloned(),
        },
        Some(_) => None,
    };
    let sh = found.ok_or_else(|| format!("slide {index} has no such shape (slides.get lists them)"))?;
    let id = sh["id"].as_u64().ok_or("the shape has no id")?;
    Ok(Target { index, anchor, shape: Some(id), text: sh["text"].as_str().unwrap_or("").to_string() })
}

fn list(c: &Ctx, p: &Value) -> Result<Value, String> {
    let v = c.call("slides.list", json!({"doc": doc_of(p)?}))?;
    let slides: Vec<Value> = v["slides"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|s| {
            let mut s = s.clone();
            s["anchor"] = json!(format!("slide:{}", s["key"].as_str().unwrap_or("")));
            if let Some(o) = s.as_object_mut() {
                o.remove("thumbRev");
            }
            s
        })
        .collect();
    Ok(json!({"slides": slides, "sections": v["sections"]}))
}

fn get(c: &Ctx, p: &Value) -> Result<Value, String> {
    let doc = doc_of(p)?;
    let index = index_of(c, doc, &p["slide"])?;
    let s = c.query(doc, "slide.inspect", json!({"index": index}))?;
    let shapes: Vec<Value> = s["shapes"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|sh| {
            let mut o = json!({"id": sh["id"], "name": sh["name"], "kind": sh["kind"], "box": sh["box"]});
            for k in ["placeholder", "text", "hidden", "altText"] {
                if let Some(v) = sh.get(k) {
                    o[k] = v.clone();
                }
            }
            o
        })
        .collect();
    let info = info_at(c, doc, index)?;
    Ok(
        json!({"index": index, "anchor": info["anchor"], "id": info["id"], "layout": s["layout"], "title": s["title"], "shapes": shapes, "notes": s["notes"], "hidden": s["hidden"]}),
    )
}

fn add(c: &Ctx, p: &Value) -> Result<Value, String> {
    let doc = doc_of(p)?;
    let at = match p.get("after").filter(|v| !v.is_null()) {
        Some(r) => index_of(c, doc, r)? + 1,
        None => keys(c, doc)?.len(),
    };
    let mut new = json!({"layout": str_of(p, "layout").unwrap_or("titleAndContent"), "at": at});
    crate::copy(p, &mut new, &[("title", "title"), ("body", "body")]);
    let mut steps = vec![("slide.new", new)];
    if let Some(notes) = str_of(p, "notes").filter(|n| !n.is_empty()) {
        steps.push(("slide.notes", json!({"index": at, "text": notes})));
    }
    c.steps(doc, &steps)?;
    info_at(c, doc, at)
}

fn duplicate(c: &Ctx, p: &Value) -> Result<Value, String> {
    let doc = doc_of(p)?;
    let index = index_of(c, doc, &p["slide"])?;
    c.cmd(doc, "slide.duplicate", json!({"index": index}))?;
    info_at(c, doc, index + 1)
}

fn move_slide(c: &Ctx, p: &Value) -> Result<Value, String> {
    let doc = doc_of(p)?;
    let index = index_of(c, doc, &p["slide"])?;
    let to = p["to"].as_u64().ok_or("`to` is an index")? as usize;
    let count = keys(c, doc)?.len();
    if to >= count {
        return Err(format!("`to` is 0 to {}", count.saturating_sub(1)));
    }
    c.cmd(doc, "slide.move", json!({"from": index, "to": to}))?;
    info_at(c, doc, to)
}

fn delete(c: &Ctx, p: &Value) -> Result<Value, String> {
    let doc = doc_of(p)?;
    let index = index_of(c, doc, &p["slide"])?;
    c.cmd(doc, "slide.delete", json!({"index": index}))?;
    Ok(json!({"slides": keys(c, doc)?.len()}))
}

fn notes(c: &Ctx, p: &Value) -> Result<Value, String> {
    let doc = doc_of(p)?;
    let index = index_of(c, doc, &p["slide"])?;
    if let Some(text) = str_of(p, "text") {
        c.cmd(doc, "slide.notes", json!({"index": index, "text": text}))?;
    }
    let s = c.query(doc, "slide.inspect", json!({"index": index}))?;
    Ok(json!({"notes": s["notes"]}))
}
