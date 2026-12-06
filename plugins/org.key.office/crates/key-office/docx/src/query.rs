//! Read-only queries for panes and dialogs. `query {name}` answers host-provided names first,
//! then runs any pure (non-mutating) engine command read-only: its selection, view and UI
//! requests are put back as they were.

use serde_json::{Value, json};
use wordcraft_doc::{Block, StoryRef};
use wordcraft_engine::Session;

use crate::doc::DocEntry;

/// The host-provided query names (`query {name}`), besides every pure engine command.
pub const NAMES: &[&str] = &[
    "para.state",
    "char.state",
    "styles.get",
    "bookmarks.list",
    "page.setup",
    "fields.list",
    "session.props",
    "doc.props",
    "doc.settings",
    "ruler",
    "selection",
    "protection.state",
    "selection.altText",
    "find.results",
    "references.field",
    "references.captionLabels",
    "math.symbols",
    "icons.list",
    "tableStyles",
    "ribbonLayout",
    "smartArt.selected",
    "format.encloseState",
    "phonetic.state",
    "dropCap.state",
    "chart.get",
    "table.info",
    "textBox.body",
    "table.textLines",
    "picture.selected",
    "mailings.fields",
    "font.chars",
    "view",
    "doc.digest",
    "anchor.resolve",
    "text.search",
    "names",
];

pub fn run(e: &mut DocEntry, name: &str, params: &Value) -> Result<Value, String> {
    let s = &mut e.s;
    match name {
        "names" => {
            let pure: Vec<&str> = s.registry.all().iter().filter(|c| !c.mutates).map(|c| c.id).collect();
            Ok(json!({"host": NAMES, "engine": pure}))
        }
        "para.state" => Ok(serde_json::to_value(wordcraft_engine::cmd::para::selection_para(s)).unwrap_or(Value::Null)),
        "char.state" => Ok(wordcraft_engine::cmd::format::state(s)),
        "styles.get" => {
            let name = params.get("name").or_else(|| params.get("id")).and_then(Value::as_str).ok_or("`name` is required")?;
            // A built-in style the document doesn't define yet (TOC 1 without a table of
            // contents) is answered as it would be added on first use (`styles.modify`/`apply`);
            // the document itself doesn't change.
            let latent;
            let styles = if s.doc.styles.styles.iter().any(|st| st.name == name || st.id == name) {
                &*s.doc.styles
            } else {
                let mut sheet = (*s.doc.styles).clone();
                sheet.find_or_add_builtin(name).ok_or_else(|| format!("no style `{name}`"))?;
                latent = sheet;
                &latent
            };
            let st = styles
                .styles
                .iter()
                .find(|st| st.name == name || st.id == name)
                .or_else(|| styles.find(name))
                .ok_or_else(|| format!("no style `{name}`"))?;
            let mut v = serde_json::to_value(st).unwrap_or(Value::Null);
            let probe = wordcraft_doc::props::ParaProps { style: Some(st.id.clone()), ..Default::default() };
            v["resolvedPara"] = serde_json::to_value(styles.resolve_para(&probe)).unwrap_or(Value::Null);
            let para_style = matches!(st.kind, wordcraft_doc::styles::StyleKind::Paragraph).then_some(st.id.as_str());
            let chr = if para_style.is_some() {
                wordcraft_doc::CharProps::default()
            } else {
                wordcraft_doc::CharProps { style: Some(st.id.clone()), ..Default::default() }
            };
            v["resolvedChr"] = serde_json::to_value(styles.resolve_char(para_style, &chr)).unwrap_or(Value::Null);
            Ok(v)
        }
        "bookmarks.list" => Ok(bookmarks(s)),
        "page.setup" => Ok(serde_json::to_value(crate::states::section_at(s)).unwrap_or(Value::Null)),
        "fields.list" => Ok(fields(s)),
        "session.props" => Ok(json!({
            "author": s.author, "initials": s.initials, "bibStyle": s.bib_style, "autosave": s.autosave,
            "prefs": serde_json::to_value(&s.prefs).unwrap_or(Value::Null),
            "path": s.path, "fileName": s.file_name, "dirty": s.dirty, "canUndo": s.can_undo(), "canRedo": s.can_redo(),
            "undoLabel": s.undo_label(), "redoLabel": s.redo_label(), "status": s.status,
        })),
        "doc.props" => Ok(json!({
            "core": serde_json::to_value(&s.doc.core).unwrap_or(Value::Null),
            "custom": serde_json::to_value(&s.doc.custom_props).unwrap_or(Value::Null),
            "words": s.word_count(),
            "paragraphs": s.doc.paragraph_count(),
        })),
        "doc.settings" => Ok(serde_json::to_value(&s.doc.settings).unwrap_or(Value::Null)),
        "doc.digest" => Ok(digest(&s.doc)),
        "review.comments" => Ok(comments(s)),
        "anchor.resolve" => crate::anchors::describe_anchor(s, params),
        "text.search" => crate::anchors::search(s, params),
        "view" => Ok(serde_json::to_value(&s.view).unwrap_or(Value::Null)),
        "selection" => Ok(
            json!({"anchor": s.sel.anchor, "focus": s.sel.focus, "text": s.selected_text().chars().take(100_000).collect::<String>(), "story": crate::doc::story_kind(s)}),
        ),
        "ruler" => Ok(ruler(s)),
        "format.encloseState" => Ok(match wordcraft_engine::cmd::format::enclose_target(s) {
            Ok(t) => json!({
                "text": t.text,
                "current": t.current.map(|e| json!({"style": format!("{:?}", e.style).to_lowercase(), "shape": format!("{:?}", e.shape).to_lowercase()})),
            }),
            Err(e) => json!({"text": "", "current": null, "error": e.to_string()}),
        }),
        "phonetic.state" => Ok(wordcraft_engine::cmd::phonetic::state(s)),
        "dropCap.state" => {
            let d = wordcraft_engine::cmd::insert::drop_cap_state(s);
            Ok(json!({"position": d.position, "font": d.font, "textFont": d.text_font, "lines": d.lines, "distance": d.distance}))
        }
        "chart.get" => Ok(wordcraft_engine::cmd::chart::selected_chart(s).map_or(Value::Null, |c| serde_json::to_value(&*c).unwrap_or(Value::Null))),
        "table.info" => Ok(table_info(s)),
        "textBox.body" => Ok(text_box_body(s)),
        "table.textLines" => {
            let (a, b) = s.sel.ordered();
            let lines: Vec<String> = s.doc.paths_between(&a, &b).iter().filter_map(|p| s.doc.para(a.story, p)).map(|p| p.plain_text()).collect();
            Ok(json!(lines))
        }
        "picture.selected" => Ok(picture(s)),
        "mailings.fields" => Ok(json!(s.merge.headers)),
        "font.chars" => {
            let family = params.get("family").and_then(Value::as_str).filter(|f| !f.is_empty() && f.len() < 256).ok_or("`family` is required")?;
            let face = wordcraft_fonts::FontDb::global().face(family, "Regular");
            Ok(json!(face.chars().into_iter().take(200_000).map(|(c, _)| c as u32).collect::<Vec<u32>>()))
        }
        "protection.state" => Ok(wordcraft_engine::cmd::protect::state(s)),
        "selection.altText" => Ok(alt_text(s)),
        "find.results" => Ok(find_results(s, params.get("limit").and_then(Value::as_u64).unwrap_or(1000).min(10_000) as usize)),
        "references.field" => Ok(reference_field(s, params.get("name").and_then(Value::as_str).unwrap_or("TOC"))),
        "references.captionLabels" => Ok(caption_labels(s)),
        "math.symbols" => Ok(Value::Array(wordcraft_doc::math_symbols::SYMBOLS.iter().map(|(n, c)| json!([n, c.to_string()])).collect())),
        "tableStyles" => Ok(table_styles(s)),
        "icons.list" => Ok(icons()),
        "ribbonLayout" => Ok(json!({
            "tabs": serde_json::to_value(s.ribbon.tabs()).unwrap_or(Value::Null),
            "qat": s.ribbon.qat(),
            "ribbonDefault": s.ribbon.ribbon_is_default(),
            "qatDefault": s.ribbon.qat.is_none(),
        })),
        "smartArt.selected" => Ok(match wordcraft_engine::cmd::smart_art::selected_smart_art(s) {
            Some(g) => json!({
                "items": g.items.iter().map(|i| json!({"text": i.text, "level": i.level, "color": i.color.map(|c| c.hex())})).collect::<Vec<_>>(),
                "layout": serde_json::to_value(&g.layout).unwrap_or(Value::Null),
                "colors": serde_json::to_value(&g.colors).unwrap_or(Value::Null),
            }),
            None => Value::Null,
        }),
        _ => engine_query(s, name, params),
    }
}

/// A pure engine command, run read-only.
fn engine_query(s: &mut Session, name: &str, params: &Value) -> Result<Value, String> {
    let spec = s.registry.get(name).ok_or_else(|| format!("unknown query `{name}`"))?;
    if spec.mutates {
        return Err(format!("`{name}` changes the document: run it with cmd.run"));
    }
    let (sel, view, requests, hint) = (s.sel.clone(), s.view.clone(), s.ui_requests.len(), s.page_hint);
    let params = if params.is_null() { json!({}) } else { params.clone() };
    let r = s.run(name, &params).map_err(|e| e.to_string());
    s.set_selection(sel);
    s.view = view;
    s.page_hint = hint;
    s.ui_requests.truncate(requests);
    r
}

pub fn styles(s: &Session) -> Value {
    let mut used = std::collections::HashSet::new();
    for b in s.doc.body.iter() {
        if let Block::Para(p) = &**b
            && let Some(st) = &p.props.style
        {
            used.insert(st.clone());
        }
    }
    Value::Array(
        s.doc
            .styles
            .styles
            .iter()
            .filter(|st| !st.hidden)
            .map(|st| {
                let kind = match (st.kind, &st.linked) {
                    (wordcraft_doc::styles::StyleKind::Paragraph, Some(_)) => "linked",
                    (wordcraft_doc::styles::StyleKind::Paragraph, None) => "paragraph",
                    (wordcraft_doc::styles::StyleKind::Character, _) => "character",
                    (wordcraft_doc::styles::StyleKind::Table, _) => "table",
                    (wordcraft_doc::styles::StyleKind::Numbering, _) => "list",
                };
                json!({"name": st.name, "id": st.id, "kind": kind, "quick": st.quick, "builtIn": st.builtin, "inUse": used.contains(&st.id) || st.default, "basedOn": st.based_on, "priority": st.priority})
            })
            .collect(),
    )
}

pub fn fonts() -> Value {
    let db = wordcraft_fonts::FontDb::global().families();
    Value::Array(db.into_iter().map(|f| json!({"family": f, "installed": true})).collect())
}

pub fn outline(s: &mut Session) -> Value {
    let layout = s.layout();
    let doc = &s.doc;
    let mut out = Vec::new();
    // The same anchors as `--extract` gives the index (Key's `heading:<slug>` links).
    let mut anchors = crate::extract::Anchors::default();
    for path in doc.para_paths(StoryRef::Body) {
        let Some(p) = doc.para(StoryRef::Body, &path) else { continue };
        let Some((level, text)) = crate::extract::heading_of(doc, p) else { continue };
        let pos = wordcraft_doc::Pos { story: StoryRef::Body, path: path.clone(), off: 0 };
        let page = layout.page_of(&pos).unwrap_or(0);
        let anchor = anchors.next(&text);
        out.push(json!({"level": level, "text": text.chars().take(300).collect::<String>(), "page": page, "target": {"pos": pos}, "anchor": anchor}));
        if out.len() >= 5000 {
            break;
        }
    }
    Value::Array(out)
}

/// The comments in reading order, each with its note Markdown (`markdown`, R21) beside its text.
pub fn comments(s: &mut Session) -> Value {
    match engine_query(s, "review.comments", &json!({})) {
        Ok(v) => crate::comments::with_markdown(&s.doc, v),
        Err(_) => serde_json::to_value(&s.doc.comments).unwrap_or(Value::Null),
    }
}

pub fn revisions(s: &mut Session) -> Value {
    serde_json::to_value(&s.doc.revisions).unwrap_or(Value::Null)
}

/// A hash of each part of the document (body, styles, sections…), so a caller can tell what a
/// command changed and that undo put it back.
fn digest(doc: &wordcraft_doc::Document) -> Value {
    use std::hash::{Hash, Hasher};
    fn h<T: serde::Serialize + ?Sized>(v: &T) -> String {
        let mut st = std::collections::hash_map::DefaultHasher::new();
        serde_json::to_vec(v).unwrap_or_default().hash(&mut st);
        format!("{:016x}", st.finish())
    }
    let media: Vec<(&String, usize)> = doc.media.iter().map(|(k, v)| (k, v.len())).collect();
    let parts = json!({
        "body": h(&doc.body), "section": h(&doc.last_section), "parts": h(&doc.parts), "styles": h(&*doc.styles),
        "numbering": h(&*doc.numbering), "comments": h(&doc.comments), "revisions": h(&doc.revisions), "settings": h(&doc.settings),
        "core": h(&doc.core), "sources": h(&doc.sources), "custom": h(&doc.custom_props), "glossary": h(&doc.glossary), "media": h(&media),
    });
    json!({"all": h(&parts), "parts": parts})
}

fn bookmarks(s: &Session) -> Value {
    let caret = &s.sel.focus;
    let ends = bookmark_ends(&s.doc);
    Value::Array(
        s.doc
            .bookmarks()
            .into_iter()
            .take(10_000)
            .map(|(name, pos)| {
                let at = pos.story == caret.story && pos <= *caret && ends.get(&name).is_some_and(|e| *caret <= *e);
                json!({"hidden": name.starts_with('_'), "atCaret": at, "name": name, "pos": pos})
            })
            .collect(),
    )
}

fn fields(s: &Session) -> Value {
    let mut out = Vec::new();
    for (pos, instr) in crate::cite::all_fields(&s.doc) {
        if out.len() >= 10_000 {
            break;
        }
        out.push(json!({"pos": pos, "code": instr}));
    }
    Value::Array(out)
}

/// The ruler for the caret's paragraph and page (points).
fn ruler(s: &mut Session) -> Value {
    let layout = s.layout();
    let rp = wordcraft_engine::cmd::para::selection_para(s);
    let caret = layout.caret_on(&s.sel.focus, s.page_hint);
    let page = caret.as_ref().map_or(s.page_hint, |c| c.page);
    let sect = crate::states::section_at(s);
    let pg = layout.pages.get(page);
    let body = pg.map(|p| p.body);
    let tabs: Vec<Value> = rp.tabs.iter().map(|t| serde_json::to_value(t).unwrap_or(Value::Null)).collect();
    json!({
        "page": page,
        "margins": sect.as_ref().map(|x| json!({"top": x.margin_top, "bottom": x.margin_bottom, "left": x.margin_left, "right": x.margin_right})),
        "column": body.map(|b| json!({"x": b.x, "w": b.w})),
        "rtl": rp.bidi,
        "indents": {"left": rp.indent_left, "firstLine": rp.indent_first, "right": rp.indent_right},
        "tabs": tabs,
        "gutter": sect.as_ref().map(|x| x.gutter),
        "columns": sect.as_ref().map(|x| json!({"count": x.columns.count, "space": x.columns.space, "widths": x.columns.widths})),
    })
}

/// The innermost table around the caret.
fn caret_table(s: &Session) -> Option<&wordcraft_doc::Table> {
    let path = &s.sel.focus.path.0;
    (path.len() >= 4).then(|| s.doc.table(s.sel.focus.story, &wordcraft_doc::Path(path[..path.len() - 3].to_vec()))).flatten()
}

fn alt_text(s: &Session) -> Value {
    if let Some((_, o)) = wordcraft_engine::cmd::objects::selected(s) {
        let (title, decorative) = o.frame().map_or((String::new(), false), |(_, _, f)| (f.alt.title.clone(), f.alt.decorative));
        return json!({"kind": "object", "text": o.alt_text(), "title": title, "decorative": decorative});
    }
    match caret_table(s) {
        Some(t) => json!({"kind": "table", "title": t.props.caption, "text": t.props.description}),
        None => Value::Null,
    }
}

pub(crate) fn find_results(s: &mut Session, limit: usize) -> Value {
    let layout = s.layout();
    let results: Vec<_> = s.find.results.iter().take(limit).cloned().collect();
    Value::Array(
        results
            .into_iter()
            .map(|(a, b)| {
                let p = s.doc.para_at(&a);
                let text = p.map(|p| p.text.as_str()).unwrap_or("");
                let clean = |t: &str| t.chars().filter(|c| *c != wordcraft_doc::para::OBJ).collect::<String>();
                let start = a.off.min(text.len());
                let end = if b.path == a.path { b.off.min(text.len()).max(start) } else { text.len() };
                let before: String = text.get(..start).unwrap_or("").chars().rev().take(30).collect::<Vec<_>>().into_iter().rev().collect();
                let after: String = text.get(end..).unwrap_or("").chars().take(40).collect();
                json!({"start": a, "end": b, "before": clean(&before), "text": clean(text.get(start..end).unwrap_or("")), "after": clean(&after), "page": layout.page_of(&a)})
            })
            .collect(),
    )
}

fn reference_field(s: &Session, name: &str) -> Value {
    let want = name.to_ascii_uppercase();
    let found = crate::cite::all_fields(&s.doc)
        .into_iter()
        .filter(|(pos, _)| pos.story == StoryRef::Body)
        .find(|(_, instr)| instr.split_whitespace().next().is_some_and(|w| w.eq_ignore_ascii_case(&want)));
    let Some((_, instr)) = found else { return Value::Null };
    let mut out = json!({"instr": instr.trim()});
    if want == "TOC" {
        // The leader the TOC paragraphs' right tab uses.
        let leader = s.doc.para_paths(StoryRef::Body).into_iter().find_map(|path| {
            let p = s.doc.para(StoryRef::Body, &path)?;
            let rp = s.doc.styles.resolve_para(&p.props);
            if !rp.style.to_ascii_uppercase().starts_with("TOC") {
                return None;
            }
            rp.tabs.last().map(|t| serde_json::to_value(t.leader).unwrap_or(Value::Null))
        });
        out["leader"] = match leader.as_ref().and_then(Value::as_str) {
            Some(l) if l.contains("dot") => json!("dot"),
            Some(l) if l.contains("hyphen") => json!("hyphen"),
            Some(l) if l.contains("underscore") => json!("underscore"),
            Some(_) => json!("none"),
            None => Value::Null,
        };
    }
    out
}

fn caption_labels(s: &Session) -> Value {
    let mut labels: Vec<String> = Vec::new();
    for (_, instr) in crate::cite::all_fields(&s.doc) {
        let mut words = instr.split_whitespace();
        if words.next().is_some_and(|w| w.eq_ignore_ascii_case("SEQ"))
            && let Some(label) = words.next()
        {
            let label = label.trim_matches('"').replace('_', " ");
            if !labels.contains(&label) {
                labels.push(label);
            }
        }
    }
    json!(labels)
}

/// Insert › Icons' library: each icon with its flattened geometry (24-unit grid) to draw a preview.
fn icons() -> Value {
    use wordcraft_render::icon_lib::ICONS;
    let round = |v: f32| (v * 100.0).round() / 100.0;
    Value::Array(
        ICONS
            .iter()
            .map(|i| {
                let pieces: Vec<Value> = i
                    .pieces()
                    .iter()
                    .map(|p| json!({"points": p.points.iter().map(|[x, y]| [round(*x), round(*y)]).collect::<Vec<_>>(), "closed": p.closed, "fill": p.fill}))
                    .collect();
                json!({"id": i.id, "name": i.name, "category": i.category.name(), "keywords": i.keywords, "pieces": pieces})
            })
            .collect(),
    )
}

/// Table styles with the caret's table's style and look (regions: not yet, see the report).
fn table_styles(s: &Session) -> Value {
    let t = caret_table(s);
    json!({
        "current": t.and_then(|t| t.props.style.clone()),
        "look": t.map(|t| serde_json::to_value(t.props.look).unwrap_or(Value::Null)),
        "styles": s.doc.styles.styles.iter().filter(|st| matches!(st.kind, wordcraft_doc::styles::StyleKind::Table)).map(|st| json!({"id": st.id, "name": st.name, "basedOn": st.based_on})).collect::<Vec<_>>(),
    })
}

pub(crate) fn bookmark_ends(doc: &wordcraft_doc::Document) -> std::collections::HashMap<String, wordcraft_doc::Pos> {
    let mut out = std::collections::HashMap::new();
    for story in crate::cite::stories(doc) {
        for path in doc.para_paths(story) {
            let Some(p) = doc.para(story, &path) else { continue };
            for (off, o) in p.objects_with_offsets() {
                if let wordcraft_doc::InlineObject::BookmarkEnd { name } = o {
                    out.insert(name.clone(), wordcraft_doc::Pos { story, path: path.clone(), off });
                }
            }
        }
    }
    out
}

fn table_info(s: &Session) -> Value {
    let Some(t) = caret_table(s) else { return Value::Null };
    let path = &s.sel.focus.path.0;
    let (row, col) = (path[path.len() - 3], path[path.len() - 2]);
    let cells: Vec<Vec<String>> = t
        .rows
        .iter()
        .map(|r| r.cells.iter().map(|c| c.blocks.iter().filter_map(|b| b.as_para()).map(|p| p.plain_text()).collect::<Vec<_>>().join("\n")).collect())
        .collect();
    json!({
        "row": row, "col": col, "cells": cells,
        "headerRow": t.rows.first().is_some_and(|r| r.props.header),
        "cellMargins": t.props.cell_margins.unwrap_or([0.0, 5.4, 0.0, 5.4]),
        "rows": t.rows.len(), "cols": t.grid.len(), "grid": t.grid,
        "split": split_info(s, t),
    })
}

/// What Split Cells' defaults follow (egui `SplitCellsForm::read`): the cells it would split (a
/// vertically merged cell once), the selected rows, the most cells selected in one row, and for one
/// cell its column span and the rows it covers.
fn split_info(s: &Session, t: &wordcraft_doc::Table) -> Value {
    let mut cells = wordcraft_engine::cmd::table::selected_cells(s);
    cells.sort_unstable();
    cells.dedup();
    let mut rows: Vec<usize> = cells.iter().map(|&(r, _)| r).collect();
    rows.dedup();
    let per_row = rows.iter().map(|&r| cells.iter().filter(|c| c.0 == r).count()).max().unwrap_or(1);
    let targets = wordcraft_engine::cmd::table::split_targets(s);
    let (span, height) = match targets.as_slice() {
        [(top, g)] => t
            .cell_at_grid(*top, *g)
            .map(|ci| (t.rows.get(*top).and_then(|row| row.cells.get(ci)).map_or(1, |c| c.span()), t.vertical_extent(*top, ci).map_or(1, |(_, k)| k)))
            .unwrap_or((1, 1)),
        _ => (1, 1),
    };
    json!({"targets": targets.len().max(1), "rows": rows.len().max(1), "perRow": per_row.max(1), "span": span, "height": height})
}

/// The selected text boxes' body (Format Shape › Text Box): the first one's vertical alignment
/// and text direction as `shape.alignText` / `shape.textDirection` take them, and whether the
/// others differ. Null when no text box is selected or being typed in.
fn text_box_body(s: &Session) -> Value {
    use wordcraft_doc::props::{TextVert, VAlign};
    let bodies: Vec<wordcraft_doc::TextBody> =
        wordcraft_engine::cmd::objects::text_box_targets(s).into_iter().filter_map(|(_, id)| s.doc.parts.get(&id).map(|p| p.body)).collect();
    let Some(first) = bodies.first() else { return Value::Null };
    let anchor = match first.anchor {
        VAlign::Top => "t",
        VAlign::Center => "ctr",
        VAlign::Bottom => "b",
    };
    let vert = match first.vert {
        TextVert::Horz => "horz",
        TextVert::Vert => "vert",
        TextVert::Vert270 => "vert270",
        TextVert::Stacked => "wordArtVert",
    };
    json!({
        "anchor": anchor, "vert": vert, "count": bodies.len(),
        "anchorMixed": bodies.windows(2).any(|w| w[0].anchor != w[1].anchor),
        "vertMixed": bodies.windows(2).any(|w| w[0].vert != w[1].vert),
    })
}

fn picture(s: &Session) -> Value {
    let Some((_, o)) = wordcraft_engine::cmd::objects::selected(s) else { return Value::Null };
    let wordcraft_doc::InlineObject::Image { media, w, h, .. } = &o else { return Value::Null };
    let pixels = s.doc.media.get(media).and_then(|b| wordcraft_render::image_size(b));
    let original = s.originals.get(media).cloned();
    json!({"width": w, "height": h, "image": media, "original": original, "pixels": pixels.map(|(a, b)| [a, b])})
}
