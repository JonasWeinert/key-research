//! Citations at the level of the document: list them (Key's and other managers': Zotero,
//! Mendeley, EndNote, Citavi, Word, Papers, Paperpile, RefWorks…), insert Key citations of
//! library works, rewrite them, convert other managers' into Key's, remove them, the
//! document's citation data, and the bibliography. Formatting is Key's (key-cite): these take
//! the formatted text; `main/office-actions.ts` composes them with Key's library.

use key_office_kit::cite::{CiteItemRef, validated_cite_href};
use serde_json::{Value, json};

use crate::schema::{any, array, boolean, cite_item, doc, integer, object, one_of, open_object, slide, string};
use crate::{BOTH, Ctx, DOCX, Spec, copy, doc_of, str_of};

fn items_of(p: &Value, k: &str) -> Result<Vec<CiteItemRef>, String> {
    let v = p.get(k).cloned().unwrap_or(Value::Null);
    let items: Vec<CiteItemRef> = serde_json::from_value(v).map_err(|e| format!("`{k}`: {e}"))?;
    if items.iter().all(|i| i.id.trim().is_empty()) {
        return Err(format!("`{k}` needs at least one work"));
    }
    Ok(items)
}

/// A citation's pieces (`{text, href?}`, one link per work, as library.cite.render gives them),
/// checked: each link is Key's and cites the citation's works.
fn pieces_of(items: &[CiteItemRef], v: Option<&Value>) -> Result<Option<Value>, String> {
    use key_office_kit::cite::{Piece, is_key_link, pieces};
    let Some(v) = v.filter(|v| !v.is_null()) else { return Ok(None) };
    let list: Vec<Piece> = serde_json::from_value(v.clone()).map_err(|e| format!("`pieces`: {e}"))?;
    if list.is_empty() {
        return Ok(None);
    }
    let ids: Vec<&str> = items.iter().map(|i| i.id.as_str()).collect();
    for href in list.iter().filter_map(|p| p.href.as_deref()) {
        let read = pieces::read(href).filter(|_| is_key_link(href)).ok_or("`pieces`: a link is not Key's citation address")?;
        if read.items.iter().map(|i| i["id"].as_str().unwrap_or("")).ne(ids.iter().copied()) {
            return Err("`pieces`: a link cites other works than `items`".into());
        }
    }
    Ok(Some(serde_json::to_value(list).map_err(|e| e.to_string())?))
}

fn pieces_schema() -> Value {
    array(any("{text, href?}"), "One link per work, as library.cite.render gives them (Key's format); default: one link for the citation")
}

fn entries_schema() -> Value {
    array(
        object(
            json!({"id": string("The work's id"), "text": string("The entry as plain text"), "html": string("The entry as key-cite's HTML (italics…); default: the text")}),
            &["text"],
        ),
        "The bibliography's entries in the style's order, as key-cite formats them",
    )
}

/// key-cite's entries as the engines take them (`{id, text, html}`).
fn entries(p: &Value) -> Vec<Value> {
    let escape = |t: &str| t.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
    p.get("entries")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .map(|e| {
            let text = e["text"].as_str().unwrap_or("");
            json!({"id": e["id"].as_str().unwrap_or(""), "text": text, "html": e["html"].as_str().map_or_else(|| escape(text), str::to_string)})
        })
        .collect()
}

pub fn specs() -> Vec<Spec> {
    vec![
        Spec {
            name: "citations.list",
            title: "List citations",
            description: "Every citation in the document, in order: Key's (`kind: key`, with the works it cites) and other managers' (`foreign: true`: zotero, mendeley, endnote, citavi, word, other with `manager`), with their text, the works they embed (CSL-JSON, DOI…), note number, page or slide.",
            kinds: BOTH,
            mutates: false,
            params: || object(json!({"doc": doc()}), &["doc"]),
            result: || {
                object(
                    json!({"hasBibliography": boolean("The document has Key's bibliography (citations.bibliography rewrites it)"), "roundTrip": open_object(json!({"format": string("zotero, mendeley, word, endnote, citavi, other"), "manager": string(""), "support": one_of(&["full", "partial", "weak"], ""), "notice": string("")}), "DOCX in round-trip mode: the manager its citations are saved back for"), "citations": array(open_object(json!({"id": string("Stable while the document is open"), "kind": string("key, zotero, mendeley, endnote, citavi, word, other"), "foreign": boolean(""), "manager": string(""), "origin": string("Round-trip mode: the manager a Key citation is saved back as"), "text": string(""), "items": array(cite_item(), "Key's: the works it cites"), "embedded": array(any(""), "Works the citation carries (CSL-JSON)"), "noteIndex": integer("Footnote number; 0 in the text"), "page": integer("DOCX, 0-based"), "slide": integer("PPTX, 0-based"), "inNotes": boolean("PPTX"), "group": string("Key's, one link per work: the group id its links carry"), "legacy": boolean("Key's older one-link form: written per work when next rewritten"), "repair": boolean("Key's: its links no longer match it (split or edited by hand); refreshing rewrites them")}), ""), "")}),
                    &["citations", "hasBibliography"],
                )
            },
            run: list,
        },
        Spec {
            name: "citations.insert",
            title: "Insert citation",
            description: "Inserts a Key citation of library works with the text Key formatted for it (key-cite), at a place (DOCX: an anchor and position, default where the caret is; PPTX: a slide's shape or notes, at the end of its text), optionally in a footnote or endnote (DOCX), or in place of plain text (DOCX `replace`, from citations.scan). Answers the new citation's id.",
            kinds: BOTH,
            mutates: true,
            params: || {
                object(
                    json!({
                        "doc": doc(),
                        "items": array(cite_item(), "The works it cites, in order"),
                        "href": string("Public citation hyperlink built by Key; must match items"),
                        "text": string("The formatted citation (\"(Doe 2020, p. 4)\")"),
                        "pieces": pieces_schema(),
                        "anchor": string("DOCX: heading:<slug>, bookmark:<name>, start, end; PPTX: the slide"),
                        "position": one_of(&["start", "end"], "DOCX: of the anchor's place (default end)"),
                        "slide": slide(),
                        "shape": json!({"type": ["integer", "string"], "description": "PPTX: the shape (id, name, title, body, subtitle)"}),
                        "notes": boolean("PPTX: in the slide's notes"),
                        "note": integer("DOCX: 1 footnote, 2 endnote, 0 in the text (default)"),
                        "replace": replace_schema(),
                    }),
                    &["doc", "items", "text"],
                )
            },
            result: || object(json!({"id": string("The new citation"), "href": string("Its citation hyperlink")}), &["id", "href"]),
            run: insert,
        },
        Spec {
            name: "citations.update",
            title: "Update citations",
            description: "Rewrites Key citations' texts (after a style change, or with new works: `items`), and the bibliography's entries with them, as one undo step. Citations keep their ids.",
            kinds: BOTH,
            mutates: true,
            params: || {
                object(
                    json!({
                        "doc": doc(),
                        "updates": array(object(json!({"id": string("From citations.list"), "text": string("The new formatted text"), "items": array(cite_item(), "Cite these works now"), "href": string("Public hyperlink matching items"), "pieces": pieces_schema()}), &["id", "text"]), ""),
                        "bibliography": object(json!({"entries": entries_schema(), "hangingIndent": boolean("")}), &["entries"]),
                    }),
                    &["doc", "updates"],
                )
            },
            result: || object(json!({"updated": integer("")}), &["updated"]),
            run: update,
        },
        Spec {
            name: "citations.convert",
            title: "Convert citations",
            description: "Makes other managers' citations Key citations of library works: each replaced by a Key citation of `items` with `text` (default: the text it shows). A citation with no text to give it stays as it is and is listed in `skipped`.",
            kinds: BOTH,
            mutates: true,
            params: || {
                object(
                    json!({"doc": doc(), "conversions": array(object(json!({"id": string("A foreign citation's id (citations.list)"), "items": array(cite_item(), "The library works it cites"), "text": string("The Key-formatted text"), "href": string("Public hyperlink matching items")}), &["id", "items"]), "")}),
                    &["doc", "conversions"],
                )
            },
            result: || object(json!({"converted": integer(""), "skipped": array(string(""), "Ids left as they were")}), &["converted", "skipped"]),
            run: convert,
        },
        Spec {
            name: "citations.remove",
            title: "Remove citation",
            description: "Takes a citation out of the document (Key's or another manager's, with its field, control or bookmark).",
            kinds: BOTH,
            mutates: true,
            params: || object(json!({"doc": doc(), "id": string("From citations.list")}), &["doc", "id"]),
            result: || object(json!({}), &[]),
            run: |c, p| c.call("cite.remove", json!({"doc": doc_of(p)?, "id": p["id"]})).map(|_| json!({})),
        },
        Spec {
            name: "citations.useKeyFormat",
            title: "Switch to Key format",
            description: "Round-trip mode off: a Word file opened with Zotero, Mendeley, Word or EndNote citations saves them as Key citations from now on (with Key's citation data), not back in that manager's format. Answers the manager it was saved for (`was`, null when it wasn't in round-trip mode).",
            kinds: DOCX,
            mutates: true,
            params: || object(json!({"doc": doc()}), &["doc"]),
            result: || object(json!({"was": string("Zotero, Mendeley, Word, EndNote… or null")}), &[]),
            run: use_key_format,
        },
        Spec {
            name: "citations.setFormat",
            title: "Set citation format",
            description: "The document's citation format: `key` (Key's citations, one link per work, the default), `zotero` or `endnote` (saved as that manager's citation fields, so Zotero or EndNote reads them; EndNote's carry no record numbers). Switching converts the citations already in the document when it is saved, not only new ones. A document that came with Zotero or EndNote citations keeps that format until it is changed here.",
            kinds: DOCX,
            mutates: true,
            params: || object(json!({"doc": doc(), "format": one_of(&["key", "zotero", "endnote"], "The format to save citations in")}), &["doc", "format"]),
            result: || object(json!({"format": string("The format now"), "changed": boolean("Whether it changed")}), &["format", "changed"]),
            run: |c, p| {
                let v = c.call("cite.setFormat", json!({"doc": doc_of(p)?, "format": str_of(p, "format").ok_or("`format` is required")?}))?;
                Ok(json!({"format": v["format"], "changed": v["changed"]}))
            },
        },
        Spec {
            name: "citations.getData",
            title: "Citation data",
            description: "The citation data Key keeps in the document (its style, locale, works known only to this document, decided matches), or null.",
            kinds: BOTH,
            mutates: false,
            params: || object(json!({"doc": doc()}), &["doc"]),
            result: || object(json!({"data": any("Key's citation data, or null")}), &["data"]),
            run: |c, p| c.call("cite.getData", json!({"doc": doc_of(p)?})).map(|v| json!({"data": v})),
        },
        Spec {
            name: "citations.setData",
            title: "Set citation data",
            description: "Replaces the citation data Key keeps in the document (Word: a custom XML part; decks: a tag).",
            kinds: BOTH,
            mutates: true,
            params: || object(json!({"doc": doc(), "data": open_object(json!({}), "Key's citation data")}), &["doc", "data"]),
            result: || object(json!({}), &[]),
            run: |c, p| c.call("cite.setData", json!({"doc": doc_of(p)?, "data": p["data"]})).map(|_| json!({})),
        },
        Spec {
            name: "citations.bibliography",
            title: "Bibliography",
            description: "Puts the bibliography's entries in the document: rewrites the one there, else inserts one (DOCX: at `anchor`, default the end; PPTX: on `slide`, default a new slide at the end titled `title`).",
            kinds: BOTH,
            mutates: true,
            params: || {
                object(
                    json!({
                        "doc": doc(),
                        "entries": entries_schema(),
                        "hangingIndent": boolean("Default true"),
                        "anchor": string("DOCX: where a new one goes (heading:…, bookmark:…, start, end)"),
                        "position": one_of(&["start", "end"], "DOCX: of the anchor's place (default end)"),
                        "slide": slide(),
                        "title": string("PPTX: the new slide's title (default References)"),
                    }),
                    &["doc", "entries"],
                )
            },
            result: || object(json!({"inserted": boolean("A new one (false: the one there was rewritten)")}), &["inserted"]),
            run: bibliography,
        },
        Spec {
            name: "citations.field",
            title: "Citation in a document format",
            description: "A citation of library works in the format chosen for the document, for an app Key does not edit (Key's Word and LibreOffice add-ins). `key` (the default): its `pieces`, one link per work, each carrying the citation's `group` and all its works (pass `pieces` from library.cite.render, or `text` with its `parts`). `zotero`: `code`, Word's field code (` ADDIN ZOTERO_ITEM CSL_CITATION {…} `), and `mark`, a LibreOffice reference mark's name, so Zotero and Key's round-trip mode read it. `endnote` (Word only): `code`, Word's EndNote field, and a `notice` (no EndNote record numbers: EndNote matches the works when it next formats). `csl` carries the works as CSL-JSON; `text` is the citation as key-cite formatted it. Replaces citations.zoteroField (office.citation.zoteroField), which is this with `format: zotero`.",
            kinds: BOTH,
            mutates: false,
            params: || {
                object(
                    json!({
                        "items": array(cite_item(), "The works it cites, with locators"),
                        "csl": array(any("A work as CSL-JSON, with its library `id`"), "The cited works"),
                        "text": string("The citation as formatted"),
                        "parts": array(any("{text, item?}: the formatted text cut by work, as library.cite.render gives it"), "Key's format: where each work's text is"),
                        "pieces": array(any("{text, href}: one link per work, as library.cite.render gives them"), "Key's format: the citation's links"),
                        "group": string("Key's format: the citation's group id (kept when it is written again)"),
                        "format": one_of(&["key", "zotero", "endnote"], "The document's citation format (default key)"),
                        "target": one_of(&["word", "libreoffice"], "Where it goes (default word)"),
                        "noteIndex": integer("Footnote number; 0 or absent in the text"),
                    }),
                    &["items"],
                )
            },
            result: || {
                open_object(json!({
                    "format": one_of(&["key", "zotero", "endnote"], "The format written"),
                    "pieces": array(any("{text, href?}"), "Key's format: one link per work"),
                    "group": string("Key's format: the group id its links carry"),
                    "text": string("Key's format: the citation's text"),
                    "code": string("Zotero, EndNote: Word's field code"),
                    "mark": string("Zotero: LibreOffice's reference mark name"),
                    "notice": string("EndNote: what Key could not write"),
                }), "The citation in that format")
            },
            run: |c, p| {
                items_of(p, "items")?;
                c.call("cite.field", p.clone())
            },
        },
        Spec {
            name: "citations.read",
            title: "Read an app's citations",
            description: "The citations in a document Key does not edit (Key's Word and LibreOffice add-ins read their document with it), and its citation format. `links`: the document's Key links in order, each `{href, text, between?}` (`between`: the text since the link before; absent at a paragraph's start); adjacent links of one group are one citation, a lone or older one-link citation its own, and a citation whose links no longer match it is marked `repair`. `fields`: its citation field codes (Word's, or LibreOffice's reference mark names), Zotero's and EndNote's. `format` is zotero or endnote when the document holds those, key when it holds Key's links, else absent.",
            kinds: BOTH,
            mutates: false,
            params: || {
                object(
                    json!({
                        "links": array(any("{href, text, between?}"), "The document's Key links in order"),
                        "fields": array(string("A field code or reference mark name"), "The document's Zotero and EndNote citation fields"),
                    }),
                    &[],
                )
            },
            result: || {
                object(
                    json!({
                        "format": one_of(&["key", "zotero", "endnote"], "The document's citation format; absent when it has no citations yet"),
                        "citations": array(any("{format, items, group?, text?, links?, legacy?, repair?}"), "Its citations: fields first, then Key's"),
                    }),
                    &["citations"],
                )
            },
            run: |c, p| c.call("cite.read", p.clone()),
        },
    ]
}

fn list(c: &Ctx, p: &Value) -> Result<Value, String> {
    let doc = doc_of(p)?;
    let v = c.call("cite.list", json!({"doc": doc}))?;
    let citations: Vec<Value> = v
        .as_array()
        .into_iter()
        .flatten()
        .map(|f| {
            let mut o = json!({"id": f["id"], "kind": f["kind"], "foreign": f["kind"] != "key", "text": f["text"], "noteIndex": f["noteIndex"]});
            for k in ["manager", "origin", "href", "items", "embedded", "slide", "group", "legacy", "repair"] {
                if let Some(x) = f.get(k).filter(|x| !x.is_null()) {
                    o[k] = x.clone();
                }
            }
            if let Some(page) = f["where"].get("page").filter(|x| !x.is_null() && f.get("slide").is_none()) {
                o["page"] = page.clone();
            }
            if f["notes"] == json!(true) {
                o["inNotes"] = json!(true);
            }
            o
        })
        .collect();
    let bibliography = if c.kind(doc)? == "docx" {
        c.query(doc, "anchor.resolve", json!({"anchor": "bibliography"})).is_ok()
    } else {
        deck_has_bibliography(c, doc)?
    };
    let mut out = json!({"citations": citations, "hasBibliography": bibliography});
    // Round-trip mode: the manager the citations are saved back for.
    if c.kind(doc)? == "docx"
        && let Some(rt) = c.call("cite.getData", json!({"doc": doc}))?.get("roundTrip").filter(|r| r.is_object())
    {
        out["roundTrip"] = rt.clone();
    }
    Ok(out)
}

fn use_key_format(c: &Ctx, p: &Value) -> Result<Value, String> {
    let v = c.call("cite.useKeyFormat", json!({"doc": doc_of(p)?}))?;
    Ok(json!({"was": v["was"]}))
}

/// Puts the caret where a citation or bibliography goes.
/// `replace`: plain text the citation takes the place of (citations.scan's `text` and
/// `occurrence`).
pub fn replace_schema() -> Value {
    object(
        json!({"text": string("The text, exactly as in the document"), "occurrence": integer("Which match of it in the body, 0-based (default 0)")}),
        &["text"],
    )
}

/// Selects the `occurrence`th match of `text` in a Word document's body.
fn select_text(c: &Ctx, doc: u64, r: &Value) -> Result<(), String> {
    let text = str_of(r, "text").filter(|t| !t.is_empty()).ok_or("`replace.text` is required")?;
    let n = r.get("occurrence").and_then(Value::as_u64).unwrap_or(0) as usize;
    let found = c.query(doc, "text.search", json!({"text": text, "matchCase": true, "limit": n + 1}))?;
    let m = found["matches"].get(n).ok_or_else(|| format!("\"{text}\" is not in the document (any more)"))?;
    if m["text"].as_str() != Some(text) {
        return Err(format!("\"{text}\" spans paragraphs or fields; convert it by hand"));
    }
    c.cmd(doc, "select.range", json!({"anchor": m["start"], "focus": m["end"]})).map(|_| ())
}

fn place(c: &Ctx, doc: u64, p: &Value) -> Result<(), String> {
    if c.kind(doc)? == "docx" {
        if let Some(r) = p.get("replace").filter(|r| !r.is_null()) {
            return select_text(c, doc, r);
        }
        if let Some(anchor) = str_of(p, "anchor") {
            c.cmd(doc, "anchor.select", json!({"anchor": anchor, "part": str_of(p, "position").unwrap_or("end")}))?;
        }
        return Ok(());
    }
    if p.get("slide").is_some() || p.get("anchor").is_some() {
        let t = crate::slides::target(c, doc, p)?;
        c.steps(doc, &[("slide.go", json!({"index": t.index})), ("text.edit", crate::text::edit_params(&t, false))])?;
    }
    Ok(())
}

fn insert(c: &Ctx, p: &Value) -> Result<Value, String> {
    let doc = doc_of(p)?;
    let items = items_of(p, "items")?;
    let href = validated_cite_href(&items, str_of(p, "href"))?;
    let pieces = pieces_of(&items, p.get("pieces"))?;
    place(c, doc, p)?;
    let mut args = json!({"doc": doc, "href": href, "text": p["text"]});
    // PPTX: a named slide or shape takes the citation at the end of its text.
    if c.kind(doc)? != "docx" && (p.get("slide").is_some() || p.get("anchor").is_some()) {
        args["append"] = json!(true);
    }
    if let Some(pieces) = pieces {
        args["pieces"] = pieces;
    }
    copy(p, &mut args, &[("note", "note")]);
    let v = c.call("cite.insert", args)?;
    Ok(json!({"id": v["id"], "href": href}))
}

fn update(c: &Ctx, p: &Value) -> Result<Value, String> {
    let doc = doc_of(p)?;
    let mut updates = Vec::new();
    for u in p["updates"].as_array().into_iter().flatten() {
        let mut o = json!({"id": u["id"], "text": u["text"]});
        if u.get("items").is_some_and(|i| !i.is_null()) || u.get("href").is_some() {
            let items = items_of(u, "items")?;
            o["href"] = json!(validated_cite_href(&items, str_of(u, "href"))?);
            if let Some(pieces) = pieces_of(&items, u.get("pieces"))? {
                o["pieces"] = pieces;
            }
        }
        updates.push(o);
    }
    let mut args = json!({"doc": doc, "updates": updates});
    if let Some(b) = p.get("bibliography").filter(|b| !b.is_null()) {
        args["bibliography"] = json!({"entries": entries(b), "hangingIndent": b["hangingIndent"].as_bool().unwrap_or(true)});
    }
    c.call("cite.apply", args)?;
    Ok(json!({"updated": updates.len()}))
}

fn convert(c: &Ctx, p: &Value) -> Result<Value, String> {
    let doc = doc_of(p)?;
    let mut conversions = Vec::new();
    for x in p["conversions"].as_array().into_iter().flatten() {
        let mut o = json!({"id": x["id"], "href": validated_cite_href(&items_of(x, "items")?, str_of(x, "href"))?});
        copy(x, &mut o, &[("text", "text")]);
        conversions.push(o);
    }
    let v = c.call("cite.convert", json!({"doc": doc, "conversions": conversions}))?;
    let skipped: Vec<Value> = v["skipped"].as_array().cloned().unwrap_or_default();
    Ok(json!({"converted": conversions.len().saturating_sub(skipped.len()), "skipped": skipped}))
}

fn bibliography(c: &Ctx, p: &Value) -> Result<Value, String> {
    let doc = doc_of(p)?;
    let entries = entries(p);
    let hanging = p["hangingIndent"].as_bool().unwrap_or(true);
    if c.kind(doc)? == "docx" {
        let exists = c.query(doc, "anchor.resolve", json!({"anchor": "bibliography"})).is_ok();
        if exists && p.get("anchor").is_none() {
            c.call("cite.apply", json!({"doc": doc, "updates": [], "bibliography": {"entries": entries, "hangingIndent": hanging}}))?;
            return Ok(json!({"inserted": false}));
        }
        c.cmd(doc, "anchor.select", json!({"anchor": str_of(p, "anchor").unwrap_or("end"), "part": str_of(p, "position").unwrap_or("end")}))?;
        c.call("cite.insertBibliography", json!({"doc": doc, "entries": entries, "hangingIndent": hanging}))?;
        return Ok(json!({"inserted": !exists}));
    }
    // A deck's bibliography is a text box of its own: rewritten where it is when there is one.
    let exists = deck_has_bibliography(c, doc)?;
    if !exists {
        let index = match p.get("slide").filter(|s| !s.is_null()) {
            Some(r) => crate::slides::index_of(c, doc, r)?,
            None => {
                let title = str_of(p, "title").unwrap_or("References");
                // Title Only where the deck has it (the entries' box goes below the title).
                let mut added = Err(String::new());
                for layout in ["titleOnly", "titleAndContent", "blank"] {
                    added = crate::run(c.host, "slides.add", json!({"doc": doc, "layout": layout, "title": title}));
                    if added.is_ok() {
                        break;
                    }
                }
                added?["index"].as_u64().unwrap_or(0) as usize
            }
        };
        c.cmd(doc, "slide.go", json!({"index": index}))?;
    }
    c.call("cite.insertBibliography", json!({"doc": doc, "entries": entries, "hangingIndent": hanging}))?;
    Ok(json!({"inserted": !exists}))
}

/// Whether a slide has the deck's bibliography (its text box is named so).
fn deck_has_bibliography(c: &Ctx, doc: u64) -> Result<bool, String> {
    let count = crate::slides::keys(c, doc)?.len();
    for index in 0..count {
        let s = c.query(doc, "slide.inspect", json!({"index": index}))?;
        if s["shapes"].as_array().into_iter().flatten().any(|sh| sh["name"] == "Bibliography") {
            return Ok(true);
        }
    }
    Ok(false)
}
