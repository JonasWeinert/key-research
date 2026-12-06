//! A risk-of-bias database per tool: one row per study (bound to its library source), one
//! select column per signalling question, and per domain the algorithm's suggestion, the
//! reviewer's judgement, the reason for an override and the supporting text.
use super::algorithms::{self, Answers};
use super::Tool;
use crate::dbs::{self, Databases, column, set};
use crate::spec::ReviewSpec;
use key_store::databases::{Column, Schema};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json, json};

pub fn q(item: &str) -> String {
    format!("q.{item}")
}

fn levels(tool: &Tool) -> Json {
    Json::Array(tool.levels.iter().map(|l| json!({ "id": l.id, "label": l.label })).collect())
}

pub fn schema(tool: &Tool) -> Schema {
    let mut columns: Vec<Column> = vec![column("study", "Study", "title", json!({}))];
    let audit = |mut c: Column| {
        c.config["audit"] = json!(true);
        c
    };
    for d in &tool.domains {
        for item in &d.items {
            let choices = Json::Array(tool.choices(item).iter().map(|c| json!({ "id": c.id, "label": c.label })).collect());
            columns.push(audit(column(&q(&item.id), &format!("{} {}", item.id, item.label), "select", json!({ "options": choices }))));
        }
        if tool.scored {
            columns.push(column(&format!("{}.stars", d.id), &format!("{} stars", d.label), "number", json!({})));
            continue;
        }
        columns.push(column(&format!("{}.suggested", d.id), &format!("{} (suggested)", d.short), "select", json!({ "options": levels(tool) })));
        columns.push(column(&format!("{}.why", d.id), &format!("{} (why suggested)", d.short), "text", json!({})));
        columns.push(audit(column(&format!("{}.judgement", d.id), &format!("{} {}", d.short, d.label), "select", json!({ "options": levels(tool) }))));
        columns.push(audit(column(&format!("{}.reason", d.id), &format!("{} override reason", d.short), "text", json!({}))));
        columns.push(column(&format!("{}.support", d.id), &format!("{} support", d.short), "text", json!({})));
        if d.applicability {
            let app = json!({ "options": [{ "id": "low", "label": "Low concern" }, { "id": "high", "label": "High concern" }, { "id": "unclear", "label": "Unclear concern" }] });
            columns.push(audit(column(&format!("{}.applicability", d.id), &format!("{} applicability", d.short), "select", app)));
        }
    }
    if tool.scored {
        columns.push(column("overall.stars", "Total stars", "number", json!({})));
    } else {
        columns.push(column("overall.suggested", "Overall (suggested)", "select", json!({ "options": levels(tool) })));
        columns.push(column("overall.why", "Overall (why suggested)", "text", json!({})));
        columns.push(audit(column("overall.judgement", "Overall", "select", json!({ "options": levels(tool) }))));
        columns.push(audit(column("overall.reason", "Overall override reason", "text", json!({}))));
    }
    let summary: Vec<String> = std::iter::once("study".to_string())
        .chain(tool.domains.iter().map(|d| if tool.scored { format!("{}.stars", d.id) } else { format!("{}.judgement", d.id) }))
        .chain(std::iter::once(if tool.scored { "overall.stars".to_string() } else { "overall.judgement".to_string() }))
        .collect();
    let view = |id: &str, name: &str, ids: Vec<String>| json!({ "id": id, "name": name, "layout": "table", "filter": null, "sorts": [], "group": null,
        "columns": ids.iter().map(|c| json!({ "id": c, "width": if c == "study" { 240 } else { 120 }, "hidden": false, "pinned": c == "study" })).collect::<Vec<_>>() });
    let all: Vec<String> = columns.iter().map(|c| c.id.clone()).collect();
    Schema { columns, title_column: "study".into(), done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None, views: vec![view("summary", "Summary", summary), view("assessment", "Assessment", all)] }
}

/// Sets up a tool for the review: its database, and the tool's reference in the library so its
/// citation token resolves in documents.
pub fn setup(dbs: &dyn Databases, spec: &mut ReviewSpec, tool: &Tool) -> Result<String, String> {
    if let Some(id) = spec.databases.rob.get(&tool.id) {
        return Ok(id.clone());
    }
    let id = dbs.create(&format!("{} · {}", spec.title, tool.name), &schema(tool))?;
    spec.databases.rob.insert(tool.id.clone(), id.clone());
    // A review's own tool cites nothing.
    if !tool.citation.token.is_empty() {
        ensure_reference(dbs.store(), tool)?;
    }
    Ok(id)
}

/// Adds the tool's paper to the library (once), with the citation key its token uses.
pub fn ensure_reference(store: &key_store::Store, tool: &Tool) -> Result<String, String> {
    let key = tool.citation.key();
    let csl = &tool.citation.csl;
    let doi = csl.get("DOI").and_then(Json::as_str);
    let existing = store.find_duplicates_for(&[key_store::duplicates::Work {
        title: csl.get("title").and_then(Json::as_str).map(str::to_string),
        doi: doi.map(str::to_lowercase),
        year: csl.pointer("/issued/date-parts/0/0").and_then(Json::as_i64),
        ..Default::default()
    }])?;
    if let Some(found) = existing.first().and_then(|m| m.iter().find(|m| m.kind == key_store::duplicates::MatchKind::Exact)) {
        return Ok(found.source_id.clone());
    }
    let mut fields = Map::new();
    let put = |fields: &mut Map<String, Json>, k: &str, v: Option<&Json>| {
        if let Some(v) = v.filter(|v| !v.is_null()) {
            fields.insert(k.into(), v.clone());
        }
    };
    fields.insert("itemType".into(), json!(if csl.get("type").and_then(Json::as_str) == Some("webpage") { "webpage" } else { "article" }));
    put(&mut fields, "title", csl.get("title"));
    put(&mut fields, "containerTitle", csl.get("container-title"));
    put(&mut fields, "volume", csl.get("volume"));
    put(&mut fields, "issue", csl.get("issue"));
    put(&mut fields, "pages", csl.get("page"));
    put(&mut fields, "url", csl.get("URL"));
    put(&mut fields, "publisher", csl.get("publisher"));
    if let Some(doi) = doi {
        fields.insert("doi".into(), json!(doi.to_lowercase()));
    }
    if let Some(year) = csl.pointer("/issued/date-parts/0/0") {
        fields.insert("year".into(), year.clone());
    }
    fields.insert("citationKey".into(), json!(key));
    let creators = csl.get("author").and_then(Json::as_array).map(|a| a.iter().map(|p| key_store::Creator {
        family: p.get("family").and_then(Json::as_str).map(str::to_string),
        given: p.get("given").and_then(Json::as_str).map(str::to_string),
        literal: None,
        role: "author".into(),
        person_id: None,
    }).collect()).unwrap_or_default();
    let source = store.insert_source(key_store::SourceInput { kind: "reference".into(), creators, origin: Some("org.key.review".into()), fields, ..Default::default() })?;
    Ok(source.id)
}

/// The answers in a row, by item id.
pub fn answers(tool: &Tool, cells: &Map<String, Json>) -> Answers {
    tool.domains.iter().flat_map(|d| &d.items).filter_map(|i| cells.get(&q(&i.id)).and_then(Json::as_str).map(|v| (i.id.clone(), v.to_string()))).collect()
}

/// Recomputes suggestions after answers change; clears answers to items no longer asked.
fn recompute(tool: &Tool, cells: &Map<String, Json>, answers: &mut Answers) -> Vec<(String, Json)> {
    let mut out = Vec::new();
    // Items whose condition no longer holds lose their answers (in order, so chains clear).
    for item in tool.domains.iter().flat_map(|d| &d.items) {
        if answers.contains_key(&item.id) && !Tool::asked(item, answers) {
            answers.remove(&item.id);
            out.push((q(&item.id), Json::Null));
        }
    }
    let mut finals = Vec::new();
    for d in &tool.domains {
        let mine: Answers = d.items.iter().filter_map(|i| answers.get(&i.id).map(|a| (i.id.clone(), a.clone()))).collect();
        if tool.scored {
            out.push((format!("{}.stars", d.id), json!(algorithms::stars(&mine))));
            continue;
        }
        let suggestion = algorithms::suggest(d, &mine);
        out.push((format!("{}.suggested", d.id), suggestion.level.clone().map(Json::from).unwrap_or(Json::Null)));
        out.push((format!("{}.why", d.id), json!(suggestion.why)));
        let judged = cells.get(&format!("{}.judgement", d.id)).and_then(Json::as_str).map(str::to_string);
        finals.push(judged.or(suggestion.level));
    }
    if tool.scored {
        out.push(("overall.stars".into(), json!(algorithms::stars(answers))));
    } else {
        let overall = algorithms::overall(tool, &finals, answers);
        out.push(("overall.suggested".into(), overall.level.map(Json::from).unwrap_or(Json::Null)));
        out.push(("overall.why".into(), json!(overall.why)));
    }
    out
}

fn database(spec: &ReviewSpec, tool: &Tool) -> Result<String, String> {
    spec.databases.rob.get(&tool.id).cloned().ok_or_else(|| format!("{} is not set up for this review", tool.name))
}

/// Answers one signalling question (null clears it); suggestions follow.
pub fn answer(dbs: &dyn Databases, spec: &ReviewSpec, tool: &Tool, row: &str, item: &str, value: Option<&str>, person: &str) -> Result<Assessment, String> {
    spec.person(person)?;
    let db = database(spec, tool)?;
    let (_, it) = tool.item(item).ok_or_else(|| format!("{} has no item {item}", tool.name))?;
    if let Some(v) = value {
        if !tool.choices(it).iter().any(|c| c.id == v) {
            return Err(format!("{item} takes {}", tool.choices(it).iter().map(|c| c.id.as_str()).collect::<Vec<_>>().join(", ")));
        }
    }
    let current = dbs.row(&db, row)?;
    let mut answers = answers(tool, &current.cells);
    match value {
        Some(v) => {
            if !Tool::asked(it, &answers) {
                return Err(format!("{item} is not asked given the answers so far"));
            }
            answers.insert(item.into(), v.into());
        }
        None => {
            answers.remove(item);
        }
    }
    let mut ops = vec![set(row, &q(item), value.map(Json::from).unwrap_or(Json::Null))];
    ops.extend(recompute(tool, &current.cells, &mut answers).into_iter().map(|(c, v)| set(row, &c, v)));
    dbs.apply(&db, &ops, Some(person))?;
    read(dbs, spec, tool, row)
}

/// A domain's (or `overall`'s) judgement. Differing from the suggestion needs a reason.
pub fn judge(dbs: &dyn Databases, spec: &ReviewSpec, tool: &Tool, row: &str, domain: &str, level: Option<&str>, reason: Option<&str>, support: Option<&str>, person: &str) -> Result<Assessment, String> {
    spec.person(person)?;
    if tool.scored {
        return Err(format!("{} is scored with stars, not judged", tool.name));
    }
    let db = database(spec, tool)?;
    if domain != "overall" && tool.domain(domain).is_none() {
        return Err(format!("{} has no domain {domain}", tool.name));
    }
    if let Some(l) = level {
        tool.level(l).ok_or_else(|| format!("{} judges {}", tool.name, tool.levels.iter().map(|l| l.id.as_str()).collect::<Vec<_>>().join(", ")))?;
    }
    let current = dbs.row(&db, row)?;
    let suggested = current.cells.get(&format!("{domain}.suggested")).and_then(Json::as_str);
    let reason = reason.map(str::trim).filter(|r| !r.is_empty());
    if let (Some(l), Some(s)) = (level, suggested) {
        if l != s && reason.is_none() {
            return Err(format!("The algorithm suggests {}: say why you judge {}", tool.level(s).map(|x| x.label.as_str()).unwrap_or(s), tool.level(l).map(|x| x.label.as_str()).unwrap_or(l)));
        }
    }
    let mut ops = vec![set(row, &format!("{domain}.judgement"), level.map(Json::from).unwrap_or(Json::Null)), set(row, &format!("{domain}.reason"), reason.map(Json::from).unwrap_or(Json::Null))];
    if let Some(text) = support {
        if domain != "overall" {
            ops.push(set(row, &format!("{domain}.support"), json!(text)));
        }
    }
    if domain != "overall" {
        let mut cells = current.cells.clone();
        cells.insert(format!("{domain}.judgement"), level.map(Json::from).unwrap_or(Json::Null));
        let mut answers = answers(tool, &cells);
        ops.extend(recompute(tool, &cells, &mut answers).into_iter().filter(|(c, _)| c.starts_with("overall.")).map(|(c, v)| set(row, &c, v)));
    }
    dbs.apply(&db, &ops, Some(person))?;
    read(dbs, spec, tool, row)
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DomainState {
    pub id: String,
    pub label: String,
    pub suggested: Option<String>,
    pub why: String,
    pub judgement: Option<String>,
    pub reason: Option<String>,
    pub support: Option<String>,
    pub stars: Option<u32>,
    /// Items still to answer (asked, unanswered), in order.
    pub open: Vec<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Assessment {
    pub row_id: String,
    pub study: String,
    pub source: Option<String>,
    pub answers: Answers,
    pub domains: Vec<DomainState>,
    pub overall: DomainState,
}

fn opt(cells: &Map<String, Json>, id: &str) -> Option<String> {
    cells.get(id).and_then(Json::as_str).map(str::to_string)
}

pub fn assessment(tool: &Tool, row_id: &str, cells: &Map<String, Json>, source: Option<String>) -> Assessment {
    let answers = answers(tool, cells);
    let domains = tool
        .domains
        .iter()
        .map(|d| DomainState {
            id: d.id.clone(),
            label: d.label.clone(),
            suggested: opt(cells, &format!("{}.suggested", d.id)),
            why: opt(cells, &format!("{}.why", d.id)).unwrap_or_default(),
            judgement: opt(cells, &format!("{}.judgement", d.id)),
            reason: opt(cells, &format!("{}.reason", d.id)),
            support: opt(cells, &format!("{}.support", d.id)),
            stars: cells.get(&format!("{}.stars", d.id)).and_then(Json::as_u64).map(|s| s as u32),
            open: d.items.iter().filter(|i| !answers.contains_key(&i.id) && Tool::asked(i, &answers)).map(|i| i.id.clone()).collect(),
        })
        .collect();
    let overall = DomainState {
        id: "overall".into(),
        label: "Overall".into(),
        suggested: opt(cells, "overall.suggested"),
        why: opt(cells, "overall.why").unwrap_or_default(),
        judgement: opt(cells, "overall.judgement"),
        reason: opt(cells, "overall.reason"),
        stars: cells.get("overall.stars").and_then(Json::as_u64).map(|s| s as u32),
        ..Default::default()
    };
    Assessment { row_id: row_id.into(), study: dbs::text(cells, "study"), source, answers, domains, overall }
}

pub fn read(dbs: &dyn Databases, spec: &ReviewSpec, tool: &Tool, row: &str) -> Result<Assessment, String> {
    let r = dbs.row(&database(spec, tool)?, row)?;
    Ok(assessment(tool, row, &r.cells, r.subject.map(|s| s.id)))
}

pub fn all(dbs: &dyn Databases, spec: &ReviewSpec, tool: &Tool) -> Result<Vec<Assessment>, String> {
    Ok(dbs.rows(&database(spec, tool)?)?.into_iter().map(|r| assessment(tool, &r.id, &r.cells, r.subject.map(|s| s.id))).collect())
}
