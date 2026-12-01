//! The ported actions: `actions.json` names each v2 action, the engine command it runs, its
//! title and description (the manifest's entries are generated from it and checked against
//! it). Parameters use v2's names (`rowId`, `rowIds`, `person`, `phase` with `tiab`/`ft`);
//! the engine reads its own (`recordId`, `recordIds`, `actor`/`viewer`, `stage` with `ta`/`ft`).
use serde_json::{Value as Json, json};
use std::sync::OnceLock;

pub const TABLE: &str = include_str!("actions.json");

/// Host commands without an action of their own: main's steps around the AI service
/// (`review_ai_*`), the RevMan file check and the reader following a shared file.
pub const DIRECT: &[&str] = &["review_ai_request", "review_ai_answer", "review_ai_extract_request", "review_ai_extract_answer", "review_revman_check", "review_fulltext_info"];

pub struct Ported {
    pub action: String,
    pub engine: String,
    pub title: String,
    pub description: String,
}

pub fn table() -> &'static [Ported] {
    static T: OnceLock<Vec<Ported>> = OnceLock::new();
    T.get_or_init(|| {
        let rows: Vec<Vec<String>> = serde_json::from_str(TABLE).expect("port/actions.json");
        rows.into_iter().map(|r| Ported { action: r[0].clone(), engine: r[1].clone(), title: r[2].clone(), description: r[3].clone() }).collect()
    })
}

/// `review.links.forSource` → `review_links_for_source`.
pub fn command_of(action: &str) -> String {
    let mut out = String::new();
    for c in action.chars() {
        match c {
            '.' => out.push('_'),
            c if c.is_ascii_uppercase() => {
                out.push('_');
                out.push(c.to_ascii_lowercase());
            }
            c => out.push(c),
        }
    }
    out
}

/// The engine command a v2 command runs.
pub fn classic_command(command: &str) -> Option<String> {
    if DIRECT.contains(&command) {
        return Some(command.to_string());
    }
    table().iter().find(|p| command_of(&p.action) == command).map(|p| format!("review_{}", command_of(&p.engine)))
}

/// v2's parameter names as the engine reads them.
pub fn classic_args(args: &Json) -> Json {
    let mut out = args.clone();
    let Some(m) = out.as_object_mut() else { return out };
    // A list's query may be absent or null: the engine reads an empty one (its defaults).
    if m.get("query").is_none_or(Json::is_null) {
        m.insert("query".into(), json!({}));
    }
    for (from, to) in [("rowId", "recordId"), ("rowIds", "recordIds")] {
        if let Some(v) = m.get(from).cloned() {
            m.entry(to.to_string()).or_insert(v);
        }
    }
    if let Some(p) = m.get("person").cloned() {
        m.entry("actor".to_string()).or_insert(p.clone());
        m.entry("viewer".to_string()).or_insert(p);
    }
    if let Some(phase) = m.get("phase").and_then(Json::as_str).map(str::to_string) {
        let stage = if phase == "tiab" { "ta".to_string() } else { phase };
        m.entry("stage".to_string()).or_insert(json!(stage));
    }
    if m.get("stage").and_then(Json::as_str) == Some("tiab") {
        m.insert("stage".into(), json!("ta"));
    }
    out
}

/// A file named by `path` read as the `text` the engine reads (records files, review files,
/// other tools' exports), with its name as `fileName`.
pub fn read_path(args: &mut Json) -> Result<(), String> {
    let Some(path) = args.get("path").and_then(Json::as_str).map(str::to_string) else { return Ok(()) };
    if args.get("text").and_then(Json::as_str).is_some_and(|t| !t.is_empty()) {
        return Ok(());
    }
    let bytes = std::fs::read(&path).map_err(|e| format!("Could not read {path}: {e}"))?;
    let text = String::from_utf8_lossy(&bytes).into_owned();
    args["text"] = json!(text);
    if args.get("fileName").and_then(Json::as_str).is_none_or(str::is_empty) {
        let name = std::path::Path::new(&path).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        args["fileName"] = json!(name);
    }
    Ok(())
}
