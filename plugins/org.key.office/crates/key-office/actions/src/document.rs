//! Documents: open, new, save, export, close; what they are (info, outline, text) and their
//! properties.

use serde_json::{Value, json};

use crate::schema::{any, array, boolean, doc, integer, object, one_of, open_object, string};
use crate::{BOTH, Ctx, Spec, copy, count_words, doc_of, str_of};

pub fn specs() -> Vec<Spec> {
    vec![
        Spec {
            name: "document.open",
            title: "Open document",
            description: "Opens a Word document (.docx .dotx .docm .dotm .doc .odt .rtf) or a deck (.pptx .potx .ppsx .pptm .ppt) from a path. Answers its `doc`, which every other action takes. An encrypted file needs `password` (the error starts PASSWORD_REQUIRED: without one). A Word file with Zotero, Mendeley, Word or EndNote citations opens in round-trip mode: they are Key citations while it is open and are saved back in that manager's format (`roundTrip: false` keeps them as they are instead; citations.list says which).",
            kinds: BOTH,
            mutates: false,
            params: || {
                object(
                    json!({"path": string("The file"), "password": string("The file's password, if it is encrypted"), "roundTrip": boolean("DOCX: other managers' citations as Key's, saved back in their format (default true)")}),
                    &["path"],
                )
            },
            result: opened_schema,
            run: open,
        },
        Spec {
            name: "document.new",
            title: "New document",
            description: "Makes a new, unsaved document: a Word document (`kind: docx`, optionally from a template) or a deck (`kind: pptx`, optionally with a theme). Save it with document.save and a path.",
            kinds: BOTH,
            mutates: false,
            params: || {
                object(
                    json!({
                        "kind": one_of(&["docx", "pptx"], "A Word document or a deck"),
                        "template": string("DOCX: blank, letter, resume, report…; PPTX: a template name"),
                        "theme": string("PPTX: DeckCraft, Harbor, Ember, Meadow, Nocturne, Paper, Coral Reef, Slate"),
                    }),
                    &["kind"],
                )
            },
            result: opened_schema,
            run: new,
        },
        Spec {
            name: "document.save",
            title: "Save document",
            description: "Writes the document to its file, or to `path` (which becomes its file; `format` from the extension unless given). Word's and PowerPoint's formats keep everything; PDF and other copies are document.export's.",
            kinds: BOTH,
            mutates: true,
            params: || {
                object(
                    json!({"doc": doc(), "path": string("Where to save; its own file when left out"), "format": string("docx, odt, rtf, pptx, potx… (default: from the path)")}),
                    &["doc"],
                )
            },
            result: || object(json!({"path": string("The file written")}), &["path"]),
            run: save,
        },
        Spec {
            name: "document.export",
            title: "Export document",
            description: "Writes a copy in another format; the document keeps its own file. Word documents: pdf, docx, odt, rtf, html, md, txt. Decks: pdf (params.layout slides | notes | handouts, params.perPage, params.slides \"1-3,5\"), pptx, potx, txt and rtf (outline), png (params.slide, params.scale).",
            kinds: BOTH,
            mutates: true,
            params: || {
                object(
                    json!({
                        "doc": doc(),
                        "format": string("The copy's format: pdf, docx, odt, rtf, html, md, txt, pptx, potx, png"),
                        "path": string("Where to write it (not the document's own file)"),
                        "params": open_object(json!({"citations": one_of(&["zotero", "word", "plain", "key"], "Copies' citations: for Zotero, as Word's own, as plain text, or Key's (default: as the document saves them). Decks: plain or key")}), "The engine's export options (decks: layout, perPage, slides, slide, scale; Word copies: citations)"),
                    }),
                    &["doc", "format", "path"],
                )
            },
            result: || object(json!({"path": string("The file written"), "bytes": integer("Its size")}), &["path"]),
            run: export,
        },
        Spec {
            name: "document.exportFor",
            title: "Export for a citation manager",
            description: "Writes a .docx copy whose citations are another manager's: for Zotero (Zotero fields with every work's details, Zotero's style preferences, a Zotero bibliography), for EndNote (EndNote's fields with every work's record, no EndNote record numbers: EndNote matches the works when it next formats), for Word (Word's CITATION fields and sources, a BIBLIOGRAPHY field) or plain (citations and bibliography as static text, links and fields removed). The document and its file stay as they are. Key opens any of them again (Zotero's and Word's as round-trip citations). Decks: plain only (a .pptx copy whose citations are static text); no citation manager has a citation form in PowerPoint files.",
            kinds: BOTH,
            mutates: false,
            params: || {
                object(
                    json!({
                        "doc": doc(),
                        "target": one_of(&["zotero", "endnote", "word", "plain"], "For Zotero, for EndNote, for Word, or plain citations"),
                        "path": string("Where to write the copy, .docx (a deck's: .pptx), not the document's own file"),
                    }),
                    &["doc", "target", "path"],
                )
            },
            result: || object(json!({"path": string("The file written"), "bytes": integer("Its size")}), &["path"]),
            run: export_for,
        },
        Spec {
            name: "document.close",
            title: "Close document",
            description: "Closes the document without saving (unsaved changes and their recovery copy go).",
            kinds: BOTH,
            mutates: false,
            params: || object(json!({"doc": doc()}), &["doc"]),
            result: || object(json!({}), &[]),
            run: |c, p| c.call("doc.close", json!({"doc": doc_of(p)?})).map(|_| json!({})),
        },
        Spec {
            name: "document.info",
            title: "Document info",
            description: "What the document is: kind, title, file, unsaved changes, statistics (pages or slides, words, paragraphs, comments, sections; decks also hidden slides, words in the notes and slides with notes) and its properties under the same names for both kinds (title, subject, author, keywords, category, comments, …).",
            kinds: BOTH,
            mutates: false,
            params: || object(json!({"doc": doc()}), &["doc"]),
            result: || {
                open_object(
                    json!({
                        "kind": one_of(&["docx", "pptx"], ""),
                        "title": string(""),
                        "path": string("Its file (null: not saved yet)"),
                        "dirty": boolean("Unsaved changes"),
                        "pages": integer("DOCX"),
                        "slides": integer("PPTX"),
                        "hiddenSlides": integer("PPTX"),
                        "sections": integer(""),
                        "words": integer(""),
                        "paragraphs": integer("DOCX"),
                        "comments": integer("DOCX"),
                        "notesWords": integer("PPTX: words in the speaker notes"),
                        "slidesWithNotes": integer("PPTX"),
                        "encrypted": boolean("DOCX"),
                        "properties": open_object(json!({"title": string(""), "subject": string(""), "author": string(""), "keywords": string(""), "category": string(""), "comments": string("")}), "The document's properties"),
                    }),
                    "",
                )
            },
            run: info,
        },
        Spec {
            name: "document.setProperties",
            title: "Set document properties",
            description: "Changes the document's properties (the same names for Word documents and decks). Only those given change.",
            kinds: BOTH,
            mutates: true,
            params: || {
                object(
                    json!({"doc": doc(), "title": string(""), "subject": string(""), "author": string(""), "keywords": string(""), "category": string(""), "comments": string("")}),
                    &["doc"],
                )
            },
            result: || object(json!({}), &[]),
            run: set_properties,
        },
        Spec {
            name: "document.outline",
            title: "Document outline",
            description: "The document's structure with the anchors other actions take: a Word document's headings (`heading:<slug>`, level 1 = Heading 1, with their page) and bookmarks (`bookmark:<name>`); a deck's slides (`slide:<key>`, with index, title, layout, section, hidden) and sections. Anchors are the ones Key's links and search index use.",
            kinds: BOTH,
            mutates: false,
            params: || object(json!({"doc": doc()}), &["doc"]),
            result: || {
                open_object(
                    json!({
                        "kind": one_of(&["docx", "pptx"], ""),
                        "items": array(open_object(json!({"anchor": string(""), "level": integer(""), "text": string(""), "page": integer("DOCX, 0-based"), "index": integer("PPTX, 0-based"), "id": integer("PPTX: the slide's engine id"), "key": string("PPTX"), "layout": string("PPTX"), "hidden": boolean("PPTX"), "section": integer("PPTX")}), ""), "Headings or slides, in order"),
                        "bookmarks": array(open_object(json!({"name": string(""), "anchor": string("")}), ""), "DOCX"),
                        "sections": array(any(""), "PPTX: the deck's sections"),
                    }),
                    "",
                )
            },
            run: outline,
        },
        Spec {
            name: "document.text",
            title: "Document text",
            description: "The document's text by section, as Key's search index reads it: a Word document's sections under each heading (the text before the first one has anchor \"\"), a deck's slides with their notes. `anchor` gives just that section.",
            kinds: BOTH,
            mutates: false,
            params: || object(json!({"doc": doc(), "anchor": string("Only this section (heading:…, slide:…)")}), &["doc"]),
            result: || {
                open_object(
                    json!({
                        "title": string(""),
                        "sections": array(open_object(json!({"anchor": string(""), "heading": string(""), "level": integer(""), "paragraphs": array(string(""), ""), "notes": array(string(""), "PPTX"), "number": integer("PPTX: 1-based")}), ""), ""),
                        "bookmarks": array(any(""), "DOCX"),
                    }),
                    "",
                )
            },
            run: text,
        },
    ]
}

fn opened_schema() -> Value {
    open_object(
        json!({
            "doc": integer("The open document"),
            "kind": one_of(&["docx", "pptx"], ""),
            "title": string(""),
            "path": string("Its file (null: not saved yet)"),
            "format": string(""),
            "readOnly": boolean("Opened read-only (.doc, .ppt: save as another format)"),
            "pages": integer("DOCX: pages laid out"),
            "slides": integer("PPTX"),
        }),
        "",
    )
}

/// `doc.open`'s answer without its patch: what a caller needs.
fn opened(c: &Ctx, v: Value) -> Result<Value, String> {
    let doc = v.get("doc").and_then(Value::as_u64).ok_or("the engine opened no document")?;
    let kind = c.kind(doc)?;
    let mut out = json!({"doc": doc, "kind": kind, "title": v["title"], "path": v["path"], "format": v["format"], "readOnly": v["readOnly"]});
    if kind == "pptx" {
        out["slides"] = json!(v["slides"].as_array().map_or(0, Vec::len));
    } else {
        out["pages"] = json!(v["pages"].as_array().map_or(0, Vec::len));
    }
    Ok(out)
}

fn open(c: &Ctx, p: &Value) -> Result<Value, String> {
    let path = str_of(p, "path").unwrap_or_default();
    if !std::path::Path::new(path).is_file() {
        return Err(format!("{path}: no such file"));
    }
    let mut args = json!({"path": path});
    copy(p, &mut args, &[("password", "password"), ("roundTrip", "roundTrip")]);
    let v = c.call("doc.open", args)?;
    opened(c, v)
}

fn new(c: &Ctx, p: &Value) -> Result<Value, String> {
    let mut args = json!({"format": str_of(p, "kind").unwrap_or("docx")});
    copy(p, &mut args, &[("template", "template"), ("theme", "theme")]);
    let v = c.call("doc.new", args)?;
    opened(c, v)
}

fn save(c: &Ctx, p: &Value) -> Result<Value, String> {
    let mut args = json!({"doc": doc_of(p)?});
    copy(p, &mut args, &[("path", "path"), ("format", "format")]);
    let v = c.call("doc.save", args)?;
    Ok(json!({"path": v["path"]}))
}

/// The document's own file, if it has one.
fn own_path(c: &Ctx, doc: u64) -> Option<String> {
    c.query(doc, "file.info", json!({})).ok().and_then(|v| v.get("path").and_then(Value::as_str).map(str::to_string))
}

/// Writes bytes next to their place first, so a reader never sees half a file.
pub(crate) fn write_atomic(path: &std::path::Path, bytes: &[u8]) -> Result<(), String> {
    let dir = path.parent().filter(|d| !d.as_os_str().is_empty()).unwrap_or(std::path::Path::new("."));
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).ok_or("the path names no file")?;
    let temp = dir.join(format!(".{name}.key-export"));
    std::fs::write(&temp, bytes).map_err(|e| format!("{}: {e}", temp.display()))?;
    std::fs::rename(&temp, path).map_err(|e| {
        let _ = std::fs::remove_file(&temp);
        format!("{}: {e}", path.display())
    })
}

fn same_file(a: &str, b: &str) -> bool {
    let canon = |p: &str| std::fs::canonicalize(p).unwrap_or_else(|_| std::path::PathBuf::from(p));
    canon(a) == canon(b)
}

fn export(c: &Ctx, p: &Value) -> Result<Value, String> {
    let doc = doc_of(p)?;
    let format = str_of(p, "format").unwrap_or("").trim_start_matches('.').to_ascii_lowercase();
    let path = str_of(p, "path").unwrap_or("");
    if format.is_empty() || path.is_empty() {
        return Err("`format` and `path` are required".into());
    }
    if own_path(c, doc).is_some_and(|own| same_file(&own, path)) {
        return Err("choose another name: the export would replace the document itself".into());
    }
    let params = p.get("params").cloned().filter(Value::is_object).unwrap_or_else(|| json!({}));
    if c.kind(doc)? == "docx" && format == "pdf" {
        // The engine's own PDF writer goes to the file itself.
        let mut args = params.clone();
        args["path"] = json!(path);
        c.cmd(doc, "file.exportPdf", args)?;
    } else {
        let mut args = json!({"doc": doc, "format": format, "params": params});
        // Decks' png: the slide and scale beside the format; Word copies' citations.
        copy(&params, &mut args, &[("slide", "slide"), ("scale", "scale"), ("citations", "citations")]);
        let (_, bytes) = c.host.request("doc.export", args)?;
        let bytes = bytes.filter(|b| !b.is_empty()).ok_or("the engine gave nothing to export")?;
        write_atomic(std::path::Path::new(path), &bytes)?;
    }
    let bytes = std::fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    Ok(json!({"path": path, "bytes": bytes}))
}

fn export_for(c: &Ctx, p: &Value) -> Result<Value, String> {
    let target = str_of(p, "target").unwrap_or("");
    if !["zotero", "endnote", "word", "plain"].contains(&target) {
        return Err("`target` is zotero, endnote, word or plain".into());
    }
    let doc = doc_of(p)?;
    let format = if c.kind(doc)? == "pptx" {
        if target != "plain" {
            return Err(format!("decks have no {target} citations: PowerPoint files only take them plain"));
        }
        "pptx"
    } else {
        "docx"
    };
    let mut q = json!({"doc": doc, "format": format, "params": {"citations": target}});
    copy(p, &mut q, &[("path", "path")]);
    export(c, &q)
}

/// The properties under one set of names: a Word document's core properties as a deck's.
fn properties(kind: &str, raw: &Value) -> Value {
    let mut out = raw.as_object().cloned().unwrap_or_default();
    if kind == "docx" {
        for (from, to) in [("creator", "author"), ("description", "comments")] {
            if let Some(v) = out.remove(from) {
                out.insert(to.into(), v);
            }
        }
    }
    Value::Object(out)
}

fn info(c: &Ctx, p: &Value) -> Result<Value, String> {
    let doc = doc_of(p)?;
    let kind = c.kind(doc)?;
    let raw = c.query(doc, "file.info", json!({}))?;
    let mut out = json!({"kind": kind, "path": raw["path"], "dirty": raw["dirty"], "properties": properties(&kind, &raw["properties"])});
    let keep: &[&str] = if kind == "pptx" {
        &["title", "format", "slides", "hiddenSlides", "sections", "bytes"]
    } else {
        &["pages", "words", "paragraphs", "comments", "sections", "encrypted", "trackChanges"]
    };
    for k in keep {
        if let Some(v) = raw.get(*k).filter(|v| !v.is_null()) {
            out[*k] = v.clone();
        }
    }
    if kind == "pptx" {
        let text = c.call("query.text", json!({"doc": doc}))?;
        let sections = text["sections"].as_array().cloned().unwrap_or_default();
        let strings = |v: &Value| v.as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_string).collect::<Vec<_>>();
        let words: usize = sections
            .iter()
            .map(|s| count_words(s["heading"].as_str().unwrap_or("")) + strings(&s["paragraphs"]).iter().map(|t| count_words(t)).sum::<usize>())
            .sum();
        let notes: usize = sections.iter().map(|s| strings(&s["notes"]).iter().map(|t| count_words(t)).sum::<usize>()).sum();
        out["words"] = json!(words);
        out["notesWords"] = json!(notes);
        out["slidesWithNotes"] = json!(sections.iter().filter(|s| strings(&s["notes"]).iter().any(|n| !n.trim().is_empty())).count());
    } else {
        // As the index names it: the title property, else the first heading, else the file's name.
        out["title"] = c.call("query.text", json!({"doc": doc})).ok().and_then(|t| t.get("title").cloned()).unwrap_or(Value::Null);
    }
    if out["title"].is_null() {
        out["title"] = out["properties"]["title"].clone();
    }
    Ok(out)
}

fn set_properties(c: &Ctx, p: &Value) -> Result<Value, String> {
    let doc = doc_of(p)?;
    let mut args = json!({});
    copy(
        p,
        &mut args,
        &[
            ("title", "title"),
            ("subject", "subject"),
            ("author", "author"),
            ("keywords", "keywords"),
            ("category", "category"),
            ("comments", "comments"),
        ],
    );
    if args.as_object().is_none_or(|o| o.is_empty()) {
        return Ok(json!({}));
    }
    c.cmd(doc, "file.properties", args)?;
    Ok(json!({}))
}

fn outline(c: &Ctx, p: &Value) -> Result<Value, String> {
    let doc = doc_of(p)?;
    let kind = c.kind(doc)?;
    if kind == "pptx" {
        let v = c.call("slides.list", json!({"doc": doc}))?;
        let items: Vec<Value> = v["slides"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|s| {
                json!({"anchor": format!("slide:{}", s["key"].as_str().unwrap_or("")), "level": 1, "text": s["title"], "index": s["index"], "id": s["id"], "key": s["key"], "layout": s["layout"], "hidden": s["hidden"], "section": s["section"]})
            })
            .collect();
        return Ok(json!({"kind": kind, "items": items, "sections": v["sections"]}));
    }
    let headings = c.call("query.outline", json!({"doc": doc}))?;
    let items: Vec<Value> = headings
        .as_array()
        .into_iter()
        .flatten()
        .map(|h| json!({"anchor": h["anchor"], "level": h["level"].as_u64().unwrap_or(0) + 1, "text": h["text"], "page": h["page"]}))
        .collect();
    let bookmarks: Vec<Value> = c
        .query(doc, "bookmarks.list", json!({}))?
        .as_array()
        .into_iter()
        .flatten()
        .filter(|b| b["hidden"] != json!(true))
        .filter_map(|b| b["name"].as_str().map(|n| json!({"name": n, "anchor": format!("bookmark:{n}")})))
        .collect();
    Ok(json!({"kind": kind, "items": items, "bookmarks": bookmarks}))
}

fn text(c: &Ctx, p: &Value) -> Result<Value, String> {
    let doc = doc_of(p)?;
    let mut v = c.call("query.text", json!({"doc": doc}))?;
    if let Some(anchor) = str_of(p, "anchor") {
        let all = v["sections"].as_array().cloned().unwrap_or_default();
        let one: Vec<Value> = all.into_iter().filter(|s| s["anchor"].as_str() == Some(anchor)).collect();
        if one.is_empty() {
            return Err(format!("no section `{anchor}` (document.outline lists the anchors)"));
        }
        v["sections"] = json!(one);
    }
    if let Some(o) = v.as_object_mut() {
        o.remove("version");
    }
    Ok(v)
}
