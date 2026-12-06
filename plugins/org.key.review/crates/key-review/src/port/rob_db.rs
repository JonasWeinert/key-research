//! The assessor model of risk of bias (rob.rs: several assessors, blinding, custom tools,
//! quotes, study plans, completion, consensus) in the review's risk-of-bias databases.
//!
//! - Each tool used gets the database of its package (`rob::classic`): one row per study, a
//!   sub-row per result assessed separately. The agreed judgements are its typed cells
//!   (`<domain>.judgement`, `overall.judgement`, the consensus note in `<domain>.support`);
//!   each assessor's judgements (`<domain>.by`), answers (`q.<item>.by`), quotes (`quotes`) and
//!   completion (`done`) are blind person cells; `assessor` (each assessor's answers, quotes and
//!   completion as given) and `final` (the consensus judgements) are audited, and their history
//!   is projected back as the events, so every change and its version round-trip.
//! - Study plans (which tool, which results): the records database's audited `robPlan` cell.
//! - Saved tools and the set-up: the review's spec (`extra.robTools`, `extra.robSetup`), each
//!   save as made; saved tools are offered by `review.rob.tools` and `review.rob.setup`.
use super::derive::State;
use super::events::Event;
use super::form_db::{self, SYSTEM, Writer, events_in, typed};
use super::rob::{self as v1, Key};
use crate::dbs::{self, Databases, column, set};
use crate::rob::classic;
use crate::spec::ReviewSpec;
use key_store::databases::{CellHistoryEntry, Column, DatabaseOp, Schema, SnapshotRow, person_entries};
use serde_json::{Value as Json, json};
use std::collections::{BTreeMap, HashMap};

pub const KINDS: &[&str] = &["rob.tool", "rob.setup", "rob.study", "rob.answer", "rob.evidence", "rob.complete", "rob.final"];
const ASSESSED: &[&str] = &["rob.answer", "rob.evidence", "rob.complete", "rob.final"];

fn person(blind: bool, reveal: &[String], audit: bool) -> Json {
    json!({ "blind": blind, "required": 1, "revealTo": reveal, "audit": audit })
}

/// The assessor model's columns beside the package's.
fn extras(t: &crate::rob::Tool, blind: bool, reveal: &[String]) -> Vec<Column> {
    let mut cols = vec![
        column("record", "Record", "text", json!({})),
        column("result", "Result", "text", json!({})),
        column("assessor", "Assessments (each assessor)", "personCell", person(blind, reveal, true)),
        column("final", "Consensus", "text", json!({ "json": true, "audit": true })),
    ];
    for d in &t.domains {
        cols.push(column(&format!("{}.by", d.id), &format!("{} (each assessor)", d.short), "personCell", person(blind, reveal, true)));
        for i in &d.items {
            cols.push(column(&format!("{}.by", crate::rob::db::q(&i.id)), &format!("{} {} (each assessor)", d.short, i.label), "personCell", person(blind, reveal, true)));
        }
    }
    cols.push(column("overall.by", "Overall (each assessor)", "personCell", person(blind, reveal, true)));
    cols.push(column("quotes", "Quotes (each assessor)", "personCell", person(blind, reveal, true)));
    cols.push(column("done", "Done", "personCell", json!({ "required": 1 })));
    cols
}

/// The tool's database (made on first use), its columns up to date.
fn ensure(dbs: &dyn Databases, spec: &mut ReviewSpec, state: &State, t: &v1::Tool) -> Result<(String, Schema, crate::rob::Tool), String> {
    let conv = classic::convert(t);
    let base = crate::rob::db::schema(&conv);
    let mut cols = base.columns.clone();
    cols.extend(extras(&conv, v1::blind(state), &spec.arbiters()));
    let id = match spec.databases.rob.get(&conv.id) {
        Some(id) => id.clone(),
        None => {
            let schema = Schema { columns: cols, title_column: "study".into(), done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None, views: base.views };
            let id = dbs.create(&format!("{} · {}", spec.title, t.name), &schema)?;
            spec.databases.rob.insert(conv.id.clone(), id.clone());
            return Ok((id, schema, conv));
        }
    };
    let current = dbs.schema(&id)?;
    let mut ops = Vec::new();
    for w in cols {
        match current.columns.iter().find(|c| c.id == w.id) {
            None => ops.push(DatabaseOp::AddColumn { column: w, index: None }),
            Some(c) if c.kind == w.kind && c.config != w.config => ops.push(DatabaseOp::UpdateColumn { column: w }),
            Some(_) => {}
        }
    }
    if ops.is_empty() {
        return Ok((id, current, conv));
    }
    dbs.apply(&id, &ops, None)?;
    Ok((id.clone(), dbs.schema(&id)?, conv))
}

/// A result's sub-row under its study.
fn result_row(rows: &mut Vec<SnapshotRow>, parent: usize, result: &str, last: &mut Option<String>, ops: &mut Vec<DatabaseOp>) -> Result<usize, String> {
    let pid = rows[parent].id.clone();
    if let Some(i) = rows.iter().position(|r| r.parent_id.as_deref() == Some(pid.as_str()) && dbs::text(&r.cells, "result") == result) {
        return Ok(i);
    }
    let mut cells = serde_json::Map::new();
    cells.insert("study".into(), json!(v1::result_label(result)));
    cells.insert("result".into(), json!(result));
    cells.insert("record".into(), rows[parent].cells.get("record").cloned().unwrap_or(Json::Null));
    let id = key_store::new_id();
    let rank = dbs::next_rank(last)?;
    ops.push(DatabaseOp::AddRow { row_id: Some(id.clone()), rank: rank.clone(), subject: None, cells: cells.clone(), body: String::new(), parent_id: Some(pid.clone()) });
    rows.push(form_db::snapshot(&id, Some(&pid), None, cells, rank));
    Ok(rows.len() - 1)
}

/// Writes risk-of-bias events: tools and set-up to the spec, plans to the records database,
/// assessments to the tools' databases. Answers the events it could not place.
pub fn mirror(dbs: &dyn Databases, spec: &mut ReviewSpec, state: &State, events: &[Event]) -> Result<Vec<Event>, String> {
    let mut unplaced = Vec::new();
    for e in events {
        let list = match e.kind.as_str() {
            "rob.tool" => &mut spec.extra.rob_tools,
            "rob.setup" => &mut spec.extra.rob_setup,
            _ => continue,
        };
        if !list.iter().any(|v| v["id"] == json!(e.id)) {
            list.push(serde_json::to_value(e).map_err(|x| x.to_string())?);
        }
    }
    // Study plans.
    let plans: Vec<&Event> = events.iter().filter(|e| e.kind == "rob.study").collect();
    if !plans.is_empty() {
        let records = spec.databases.records.clone();
        let mut w = Writer::default();
        let mut rows: HashMap<String, SnapshotRow> = HashMap::new();
        for e in plans {
            let Some(id) = e.record_id.clone() else {
                unplaced.push(e.clone());
                continue;
            };
            if !rows.contains_key(&id) {
                match dbs.row(&records, &id) {
                    Ok(r) => {
                        rows.insert(id.clone(), form_db::snapshot(&r.id, None, None, r.cells, r.rank));
                    }
                    Err(_) => {
                        unplaced.push(e.clone());
                        continue;
                    }
                }
            }
            w.put(&rows[&id], "robPlan", None, e);
        }
        if !w.ops.is_empty() {
            dbs.apply(&records, &w.ops, None)?;
        }
    }
    // Assessments, by tool.
    let mut by_tool: BTreeMap<String, Vec<&Event>> = BTreeMap::new();
    for e in events.iter().filter(|e| ASSESSED.contains(&e.kind.as_str())) {
        by_tool.entry(e.payload["tool"].as_str().unwrap_or("").to_string()).or_default().push(e);
    }
    for (tool_id, evs) in by_tool {
        let Some(t) = v1::tool(state, &tool_id) else {
            unplaced.extend(evs.into_iter().cloned());
            continue;
        };
        let (db, schema, conv) = ensure(dbs, spec, state, &t)?;
        let mut rows = dbs.rows(&db)?;
        let mut last = dbs::last_rank(&rows);
        let mut add = Vec::new();
        let mut w = Writer::default();
        let mut touched: BTreeMap<(String, String), usize> = BTreeMap::new();
        for e in &evs {
            let Some(study) = e.record_id.clone() else {
                unplaced.push((*e).clone());
                continue;
            };
            let result = e.payload["result"].as_str().unwrap_or("").to_string();
            let i = match touched.get(&(study.clone(), result.clone())) {
                Some(i) => *i,
                None => {
                    let i = form_db::study_row(dbs, spec, state, &mut rows, &mut last, &study, &mut add)?;
                    let i = if result.is_empty() { i } else { result_row(&mut rows, i, &result, &mut last, &mut add)? };
                    touched.insert((study.clone(), result.clone()), i);
                    i
                }
            };
            if e.kind == "rob.final" {
                w.put(&rows[i], "final", None, e);
            } else {
                w.put(&rows[i], "assessor", Some(&e.actor), e);
            }
        }
        let actor = evs.iter().map(|e| e.actor.as_str()).find(|a| !a.is_empty() && *a != SYSTEM);
        add.extend(std::mem::take(&mut w.ops));
        if !add.is_empty() {
            dbs.apply(&db, &add, actor)?;
        }
        let mut ops = Vec::new();
        for ((study, result), i) in &touched {
            show(&mut ops, &schema, &conv, &rows[*i], state, &Key { study: study.clone(), result: result.clone(), tool: tool_id.clone() });
        }
        if !ops.is_empty() {
            dbs.apply(&db, &ops, Some(SYSTEM))?;
        }
    }
    Ok(unplaced)
}

/// What an assessment reads as: each assessor's side, the agreed judgements.
fn show(ops: &mut Vec<DatabaseOp>, schema: &Schema, conv: &crate::rob::Tool, row: &SnapshotRow, state: &State, key: &Key) {
    let empty = v1::Assessment::default();
    let a = state.rob.assessments.get(key).unwrap_or(&empty);
    let persons = |ops: &mut Vec<DatabaseOp>, id: &str, want: BTreeMap<String, Json>| {
        if !schema.columns.iter().any(|c| c.id == id) {
            return;
        }
        let have: BTreeMap<String, Json> = person_entries(row.cells.get(id).unwrap_or(&Json::Null)).into_iter().map(|(p, v)| (p.to_string(), v.clone())).collect();
        for (p, v) in &want {
            if have.get(p) != Some(v) {
                ops.push(DatabaseOp::SetPersonCell { row_id: row.id.clone(), column_id: id.into(), person: p.clone(), value: v.clone() });
            }
        }
        for p in have.keys().filter(|p| !want.contains_key(*p)) {
            ops.push(DatabaseOp::SetPersonCell { row_id: row.id.clone(), column_id: id.into(), person: p.clone(), value: Json::Null });
        }
    };
    let cell = |ops: &mut Vec<DatabaseOp>, id: &str, v: Json| {
        if let Some(c) = schema.columns.iter().find(|c| c.id == id) {
            let v = typed(c, &v);
            if row.cells.get(id).cloned().unwrap_or(Json::Null) != v {
                ops.push(set(&row.id, id, v));
            }
        }
    };
    let (agreed, _, _) = v1::agreed(state, a);
    let domains: Vec<String> = conv.domains.iter().map(|d| d.id.clone()).chain(std::iter::once("overall".to_string())).collect();
    for d in &domains {
        persons(ops, &format!("{d}.by"), a.by.iter().filter_map(|(p, w)| w.judgements.get(d).map(|j| (p.clone(), json!(j.value)))).collect());
        cell(ops, &format!("{d}.judgement"), agreed.get(d).map(|v| json!(v)).unwrap_or(Json::Null));
        if d != "overall" {
            cell(ops, &format!("{d}.support"), a.finals.get(d).map(|j| json!(j.support)).filter(|s| s != "").unwrap_or(Json::Null));
        }
    }
    for d in &conv.domains {
        for i in &d.items {
            let slot = format!("{}/{}", d.id, i.id.strip_prefix(&format!("{}.", d.id)).unwrap_or(&i.id));
            persons(ops, &format!("{}.by", crate::rob::db::q(&i.id)), a.by.iter().filter_map(|(p, w)| w.answers.get(&slot).map(|v| (p.clone(), json!(v)))).collect());
        }
    }
    persons(ops, "quotes", a.by.iter().filter(|(_, w)| !w.evidence.is_empty()).map(|(p, w)| (p.clone(), json!(serde_json::to_string(&w.evidence).unwrap_or_default()))).collect());
    persons(ops, "done", a.by.iter().filter(|(_, w)| w.complete).map(|(p, _)| (p.clone(), json!(true))).collect());
}

// ── Reading ────────────────────────────────────────────────────────────────────────────

/// The tools and set-up events the spec keeps.
pub fn project_spec(spec: &ReviewSpec) -> Vec<Event> {
    spec.extra.rob_tools.iter().chain(&spec.extra.rob_setup).filter_map(|v| serde_json::from_value::<Event>(v.clone()).ok()).map(|mut e| {
        e.review_id = spec.id.clone();
        e
    }).collect()
}

/// The study plans in the records database's history.
pub fn project_plans(review: &str, records_history: &[CellHistoryEntry]) -> Vec<Event> {
    events_in(review, records_history, |c| c == "robPlan")
}

/// The assessments a tool's database holds.
pub fn project(review: &str, history: &[CellHistoryEntry]) -> Vec<Event> {
    events_in(review, history, |c| c == "assessor" || c == "final")
}

/// Agreed judgements someone changed in the database itself (`review.rob.judge`, a cell
/// edit): that person's consensus judgement, with the override reason as its note.
pub fn edits(state: &State, key: &str, schema: &Schema, rows: &[SnapshotRow], history: &[CellHistoryEntry]) -> Vec<Event> {
    let tool_id = classic::classic_id(key).to_string();
    let Some(t) = v1::tool(state, &tool_id) else { return Vec::new() };
    let mut latest: HashMap<(&str, &str), &CellHistoryEntry> = HashMap::new();
    for h in history.iter().filter(|h| h.person.is_none()) {
        latest.insert((h.row_id.as_str(), h.column_id.as_str()), h);
    }
    let mut out = Vec::new();
    let domains: Vec<String> = t.domains.iter().map(|d| d.id.clone()).chain(std::iter::once("overall".to_string())).collect();
    for row in rows {
        let study = dbs::text(&row.cells, "record");
        if study.is_empty() || state.record(&study).is_none() {
            continue;
        }
        let result = dbs::text(&row.cells, "result");
        let k = Key { study: study.clone(), result: result.clone(), tool: tool_id.clone() };
        let empty = v1::Assessment::default();
        let (agreed, _, _) = v1::agreed(state, state.rob.assessments.get(&k).unwrap_or(&empty));
        for d in &domains {
            let col_id = format!("{d}.judgement");
            let Some(col) = schema.columns.iter().find(|c| c.id == col_id) else { continue };
            let Some(h) = latest.get(&(row.id.as_str(), col_id.as_str())) else { continue };
            let actor = h.actor.clone().unwrap_or_default();
            if actor == SYSTEM {
                continue;
            }
            let cell = row.cells.get(&col_id).cloned().unwrap_or(Json::Null);
            if typed(col, &agreed.get(d).map(|v| json!(v)).unwrap_or(Json::Null)) == cell {
                continue;
            }
            let note = dbs::text(&row.cells, &format!("{d}.reason"));
            let payload = json!({ "result": result, "tool": tool_id, "toolVersion": t.version, "domain": d, "value": cell.as_str().unwrap_or(""), "note": note, "edited": true });
            out.push(Event { id: super::bridge::stable_id(&format!("re-{}-{col_id}-{}", row.id, h.seq)), review_id: state.info.id.clone(), at: h.at, actor: if actor.is_empty() { SYSTEM.into() } else { actor }, device: "key".into(), kind: "rob.final".into(), version: state.version.clone(), record_id: Some(study.clone()), payload });
        }
    }
    out
}

