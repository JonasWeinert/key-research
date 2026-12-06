//! Rich PowerPoint comments (R21). A PPTX comment is plain text, so `comment.add` and
//! `comment.reply` with `markdown` (note Markdown, key_office_kit::comment) write the Markdown's
//! plain text into the file, citations as their formatted text and hyperlinks followed by their
//! address, and answer the rich comment as a plugin record for the caller to keep:
//! `{"rich": {"collection": "comments", "id": <comment key>, "data": {"markdown", "text"}}}`,
//! org.key.office's `comments` collection, `item` scope, the deck's library item.
//!
//! `comment.list` takes the records back (`rich: {<key>: {markdown, text}}`) and gives each
//! comment and reply its `key` and `markdown`: the record's while the file's text is still the
//! text written with it, otherwise the file's text as Markdown (someone changed the comment
//! outside Key; the file wins, and `staleRecord` says the record no longer applies).
//!
//! A comment's key: its slide's key (`slides::key_of`, the one Key's slide links use), date,
//! author and how many comments before it on the slide share both
//! (`256:2026-12-06T10:00:00Z:Ada Lovelace:0`); a reply's adds its own to its comment's
//! (`…>2026-12-06T10:05:00Z:Ben:0`). The file keeps no comment ids; these stay put when other
//! comments are added or deleted and when slides move.

use deckcraft_engine::Session;
use key_office_kit::comment;
use serde_json::{Map, Value, json};

/// The plugin data collection the rich comments are kept in.
pub const COLLECTION: &str = "comments";

/// The params documented for `commands.list`.
pub fn params_doc(id: &str) -> Option<&'static str> {
    Some(match id {
        "comment.add" => {
            "{text? | markdown?: note Markdown (the file gets its plain text, citations formatted; answers rich: {collection, id, data: {markdown, text}} to keep as a plugin record), x?, y?, id?: shape}"
        }
        "comment.reply" => "{index, text? | markdown? (as comment.add)}",
        "comment.list" => "{slide?, rich?: {<key>: {markdown, text}} (the kept records)} → comments, each with key and markdown",
        _ => return None,
    })
}

/// `comment.add` / `comment.reply` with `markdown`, and `comment.list`; `None` for the rest.
pub fn run(s: &mut Session, id: &str, p: &Value) -> Result<Option<Value>, String> {
    match id {
        "comment.list" => list(s, p).map(Some),
        "comment.add" | "comment.reply" => {
            let Some(md) = p.get("markdown").and_then(Value::as_str) else { return Ok(None) };
            let paras = comment::from_markdown(md);
            let text = comment::plain_text(&paras);
            let mut params = p.clone();
            if let Some(o) = params.as_object_mut() {
                o.remove("markdown");
                o.insert("text".into(), json!(text));
            }
            let v = s.execute(id, &params).map_err(|e| e.to_string())?;
            let st = s.active().ok_or("no presentation open")?;
            let slide = st.selection.slide;
            let list = engine_list(s, slide)?;
            let key = if id == "comment.add" {
                let i = v.get("index").and_then(Value::as_u64).and_then(|i| usize::try_from(i).ok()).ok_or("comment.add gave no index")?;
                key_of(s, slide, &list, i, None)?
            } else {
                let i = p.get("index").and_then(Value::as_u64).and_then(|i| usize::try_from(i).ok()).ok_or("missing `index`")?;
                let parent = key_of(s, slide, &list, i, None)?;
                let replies = list.get(i).and_then(|c| c.get("replies")).and_then(Value::as_array).cloned().unwrap_or_default();
                let last = replies.len().checked_sub(1).ok_or("the reply was not written")?;
                key_of(s, slide, &replies, last, Some(&parent))?
            };
            let mut out = if v.is_object() { v } else { json!({}) };
            out["rich"] = json!({"collection": COLLECTION, "id": key, "data": {"markdown": comment::to_markdown(&paras), "text": text}});
            Ok(Some(out))
        }
        _ => Ok(None),
    }
}

fn engine_list(s: &mut Session, slide: usize) -> Result<Vec<Value>, String> {
    let v = s.execute("comment.list", &json!({"slide": slide})).map_err(|e| e.to_string())?;
    Ok(v.as_array().cloned().unwrap_or_default())
}

fn slide_id(s: &Session, slide: usize) -> Result<String, String> {
    let st = s.active().ok_or("no presentation open")?;
    st.doc.slides.get(slide).map(|sl| crate::slides::key_of(sl)).ok_or_else(|| "no such slide".into())
}

fn str_of<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}

/// The key of `siblings[i]`: under `parent` for a reply, else on the slide.
fn key_of(s: &Session, slide: usize, siblings: &[Value], i: usize, parent: Option<&str>) -> Result<String, String> {
    let c = siblings.get(i).ok_or("no such comment")?;
    let (date, author) = (str_of(c, "date"), str_of(c, "author"));
    let before = siblings[..i].iter().filter(|o| str_of(o, "date") == date && str_of(o, "author") == author).count();
    let own = format!("{date}:{author}:{before}");
    Ok(match parent {
        Some(p) => format!("{p}>{own}"),
        None => format!("{}:{own}", slide_id(s, slide)?),
    })
}

/// `comment.list` with each comment's and reply's `key` and `markdown`.
pub fn list(s: &mut Session, p: &Value) -> Result<Value, String> {
    let st = s.active().ok_or("no presentation open")?;
    let slide = p.get("slide").and_then(Value::as_u64).and_then(|i| usize::try_from(i).ok()).unwrap_or(st.selection.slide);
    let mut list = engine_list(s, slide)?;
    let empty = Map::new();
    let rich = p.get("rich").and_then(Value::as_object).unwrap_or(&empty);
    let keys: Vec<String> = (0..list.len()).map(|i| key_of(s, slide, &list, i, None)).collect::<Result<_, _>>()?;
    for (c, key) in list.iter_mut().zip(keys) {
        let replies = c.get("replies").and_then(Value::as_array).cloned().unwrap_or_default();
        let reply_keys: Vec<String> = (0..replies.len()).map(|j| key_of(s, slide, &replies, j, Some(&key))).collect::<Result<_, _>>()?;
        annotate(c, &key, rich);
        if let Some(rs) = c.get_mut("replies").and_then(Value::as_array_mut) {
            for (r, k) in rs.iter_mut().zip(reply_keys) {
                annotate(r, &k, rich);
            }
        }
    }
    Ok(Value::Array(list))
}

/// `key` and `markdown` on one comment: the record's Markdown while the file's text is what was
/// written with it.
fn annotate(c: &mut Value, key: &str, rich: &Map<String, Value>) {
    let text = str_of(c, "text").to_string();
    let record = rich.get(key);
    let kept =
        record.filter(|r| r.get("text").and_then(Value::as_str) == Some(text.as_str())).and_then(|r| r.get("markdown")).and_then(Value::as_str);
    let markdown = kept.map_or_else(|| comment::markdown_of_plain(&text), str::to_string);
    let Some(o) = c.as_object_mut() else { return };
    o.insert("key".into(), json!(key));
    o.insert("markdown".into(), json!(markdown));
    if record.is_some() && kept.is_none() {
        o.insert("staleRecord".into(), json!(true));
    }
}
