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
    "view",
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
            let st = s.doc.styles.styles.iter().find(|st| st.name == name || st.id == name).ok_or_else(|| format!("no style `{name}`"))?;
            let mut v = serde_json::to_value(st).unwrap_or(Value::Null);
            let styles = &s.doc.styles;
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
        "view" => Ok(serde_json::to_value(&s.view).unwrap_or(Value::Null)),
        "selection" => Ok(
            json!({"anchor": s.sel.anchor, "focus": s.sel.focus, "text": s.selected_text().chars().take(100_000).collect::<String>(), "story": crate::doc::story_kind(s)}),
        ),
        "ruler" => Ok(ruler(s)),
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
    for path in doc.para_paths(StoryRef::Body) {
        let Some(p) = doc.para(StoryRef::Body, &path) else { continue };
        let rp = doc.styles.resolve_para(&p.props);
        let Some(level) = rp.outline_level else { continue };
        let text = p.plain_text().trim().to_string();
        if text.is_empty() || rp.style.starts_with("TOC") {
            continue;
        }
        let pos = wordcraft_doc::Pos { story: StoryRef::Body, path: path.clone(), off: 0 };
        let page = layout.page_of(&pos).unwrap_or(0);
        out.push(json!({"level": level, "text": text.chars().take(300).collect::<String>(), "page": page, "target": {"pos": pos}}));
        if out.len() >= 5000 {
            break;
        }
    }
    Value::Array(out)
}

pub fn comments(s: &mut Session) -> Value {
    match engine_query(s, "review.comments", &json!({})) {
        Ok(v) => v,
        Err(_) => serde_json::to_value(&s.doc.comments).unwrap_or(Value::Null),
    }
}

pub fn revisions(s: &mut Session) -> Value {
    serde_json::to_value(&s.doc.revisions).unwrap_or(Value::Null)
}

fn bookmarks(s: &Session) -> Value {
    Value::Array(
        s.doc.bookmarks().into_iter().take(10_000).map(|(name, pos)| json!({"hidden": name.starts_with('_'), "name": name, "pos": pos})).collect(),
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
