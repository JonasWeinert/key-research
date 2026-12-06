//! Answers to the protocol's extraction forms, in an extraction database per form (the form is
//! the schema). One row per study (bound to its library source when it has one); each field's
//! final answer in a typed cell (a table field's rows as sub-rows of the study); and in hidden
//! columns each reviewer's side: `<field>.by` (their value, blind as screening is),
//! `<field>.detail` (the answer as given: value, quote, page, place in the document, the AI
//! call), `<field>.final` (the agreed answer), `complete` (who finished the form) and `done`.
//!
//! The detail, final and complete columns are audited: their history is every answer given,
//! each kept whole, projected back as the events that gave it, so the state and the audit trail
//! round-trip (`tests::extraction_round_trips_through_its_databases`). A typed cell changed in
//! the database itself (not by Key), or a table's sub-row added or deleted there, reads as that
//! person's agreed answer (`edits`).
use super::derive::{Extracted, State};
use super::events::Event;
use super::model::{Field, Form};
use crate::dbs::{self, Databases, column, set};
use crate::spec::ReviewSpec;
use key_store::ItemRef;
use key_store::databases::{CellHistoryEntry, Column, DatabaseOp, ROW_HISTORY, Schema, SnapshotRow, column_type, person_entries};
use serde_json::{Map, Value as Json, json};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

pub const KINDS: &[&str] = &["extract.value", "extract.final", "extract.complete"];
/// Who Key's own writes of typed cells are made as (other writers are people editing them).
pub const SYSTEM: &str = "system";
const RESERVED: &[&str] = &["study", "record", "table", "complete", "done"];

/// The typed column of a field.
pub fn typed_id(field: &str) -> String {
    if RESERVED.contains(&field) { format!("field.{field}") } else { field.to_string() }
}

/// The typed column of a table's column (on its sub-rows).
pub fn sub_id(table: &str, col: &str) -> String {
    if matches!(col, "by" | "detail" | "final") { format!("{table}.col.{col}") } else { format!("{table}.{col}") }
}

// ── Events kept in audited cells ───────────────────────────────────────────────────────

/// An event as an audited cell holds it (JSON text of the whole event).
pub fn cell_of(e: &Event) -> Json {
    json!(serde_json::to_string(e).unwrap_or_default())
}

pub fn event_in(v: &Json) -> Option<Event> {
    v.as_str().and_then(|s| serde_json::from_str(s).ok())
}

/// The events in the history of the columns `wanted` names (each once).
pub fn events_in(review: &str, history: &[CellHistoryEntry], wanted: impl Fn(&str) -> bool) -> Vec<Event> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for h in history.iter().filter(|h| wanted(&h.column_id)) {
        if let Some(mut e) = event_in(&h.after) {
            if seen.insert(e.id.clone()) {
                e.review_id = review.into();
                out.push(e);
            }
        }
    }
    out
}

/// Writes events into cells in their order, each one recorded in the column's history; the
/// cell keeps the latest by (at, id): an older event merged in late is written, then the newer
/// one again.
#[derive(Default)]
pub struct Writer {
    current: HashMap<(String, String, Option<String>), Json>,
    pub ops: Vec<DatabaseOp>,
}

impl Writer {
    pub fn now(&self, row: &SnapshotRow, col: &str, person: Option<&str>) -> Json {
        let key = (row.id.clone(), col.to_string(), person.map(str::to_string));
        self.current.get(&key).cloned().unwrap_or_else(|| {
            let v = row.cells.get(col).cloned().unwrap_or(Json::Null);
            match person {
                Some(p) => v.get(p).cloned().unwrap_or(Json::Null),
                None => v,
            }
        })
    }

    fn op(row: &str, col: &str, person: Option<&str>, value: Json) -> DatabaseOp {
        match person {
            Some(p) => DatabaseOp::SetPersonCell { row_id: row.into(), column_id: col.into(), person: p.into(), value },
            None => set(row, col, value),
        }
    }

    pub fn put(&mut self, row: &SnapshotRow, col: &str, person: Option<&str>, e: &Event) {
        let prev = self.now(row, col, person);
        let value = cell_of(e);
        if prev == value {
            return;
        }
        self.ops.push(Self::op(&row.id, col, person, value.clone()));
        let key = (row.id.clone(), col.to_string(), person.map(str::to_string));
        match event_in(&prev).filter(|p| p.order_key() > e.order_key()) {
            Some(_) => self.ops.push(Self::op(&row.id, col, person, prev)),
            None => {
                self.current.insert(key, value);
            }
        }
    }
}

// ── Rows ───────────────────────────────────────────────────────────────────────────────

pub fn snapshot(id: &str, parent: Option<&str>, subject: Option<&str>, cells: Map<String, Json>, rank: String) -> SnapshotRow {
    SnapshotRow { id: id.into(), parent_id: parent.map(str::to_string), child_count: 0, child_done: 0, depth: 0, context: false, rank, subject: subject.map(|s| ItemRef::new("source", s, None)), cells, revision: 0, created_at: 0, updated_at: 0 }
}

/// The row of a study (the record's), found by its record or its library source, or added.
pub fn study_row(dbs: &dyn Databases, spec: &ReviewSpec, state: &State, rows: &mut Vec<SnapshotRow>, last: &mut Option<String>, record: &str, ops: &mut Vec<DatabaseOp>) -> Result<usize, String> {
    if let Some(i) = rows.iter().position(|r| r.parent_id.is_none() && dbs::text(&r.cells, "record") == record) {
        return Ok(i);
    }
    let source = state.record(record).and_then(|r| r.source_id.clone());
    if let Some(src) = &source {
        if let Some(i) = rows.iter().position(|r| r.parent_id.is_none() && r.subject.as_ref().is_some_and(|s| s.id == *src) && dbs::text(&r.cells, "record").is_empty()) {
            ops.push(set(&rows[i].id, "record", json!(record)));
            rows[i].cells.insert("record".into(), json!(record));
            return Ok(i);
        }
    }
    let taken = source.as_ref().is_some_and(|s| rows.iter().any(|r| r.subject.as_ref().is_some_and(|x| x.id == *s)));
    let subject = source.filter(|_| !taken);
    let label = dbs.row(&spec.databases.records, record).map(|r| crate::extraction::study_label(&r.cells)).unwrap_or_else(|_| record.to_string());
    let mut cells = Map::new();
    cells.insert("study".into(), json!(label));
    cells.insert("record".into(), json!(record));
    let id = key_store::new_id();
    let rank = dbs::next_rank(last)?;
    ops.push(DatabaseOp::AddRow { row_id: Some(id.clone()), rank: rank.clone(), subject: subject.as_ref().map(|s| ItemRef::new("source", s, None)), cells: cells.clone(), body: String::new(), parent_id: None });
    rows.push(snapshot(&id, None, subject.as_deref(), cells, rank));
    Ok(rows.len() - 1)
}

// ── Typed cells ────────────────────────────────────────────────────────────────────────

fn options(list: &[String]) -> Json {
    Json::Array(list.iter().map(|o| json!({ "id": o, "label": o })).collect())
}

fn kind_of(f: &Field) -> (&'static str, Json) {
    match f.kind.as_str() {
        "number" => ("number", json!({ "audit": true })),
        "choice" => ("select", json!({ "options": options(&f.options), "audit": true })),
        "multi" => ("multiSelect", json!({ "options": options(&f.options), "audit": true })),
        "date" => ("date", json!({ "audit": true })),
        "yesno" => ("checkbox", json!({ "audit": true })),
        _ => ("text", json!({ "audit": true })),
    }
}

/// A value as a typed column holds it (null when it cannot: the detail keeps it as given).
pub fn typed(col: &Column, v: &Json) -> Json {
    if v.is_null() {
        return Json::Null;
    }
    let v = match col.kind.as_str() {
        "checkbox" => match v {
            Json::Bool(_) => v.clone(),
            Json::String(s) => match s.trim().to_lowercase().as_str() {
                "yes" | "true" => json!(true),
                "no" | "false" => json!(false),
                _ => Json::Null,
            },
            _ => Json::Null,
        },
        "text" | "title" => match v {
            Json::String(_) => v.clone(),
            other => json!(super::export::value_text(other)),
        },
        _ => v.clone(),
    };
    let Some(t) = column_type(&col.kind) else { return Json::Null };
    if t.valid(&v, &col.config) {
        return t.normalize(&v);
    }
    t.convert(&v, "text", &col.config).filter(|c| t.valid(c, &col.config)).unwrap_or(Json::Null)
}

/// A reviewer's value as their person cell shows it (person cells hold scalars).
fn scalar(v: &Json) -> Json {
    match v {
        Json::Null | Json::String(_) | Json::Number(_) | Json::Bool(_) => v.clone(),
        other => json!(other.to_string()),
    }
}

// ── Schema ─────────────────────────────────────────────────────────────────────────────

fn person(blind: bool, reveal: &[String], audit: bool) -> Json {
    json!({ "blind": blind, "required": 1, "revealTo": reveal, "audit": audit })
}

/// The form's fields, and fields answered that the form no longer has (kept as text).
fn fields(form: Option<&Form>, seen: &BTreeSet<String>) -> Vec<Field> {
    let mut out: Vec<Field> = form.map(|f| f.fields().cloned().collect()).unwrap_or_default();
    for id in seen {
        if !out.iter().any(|f| f.id == *id) {
            out.push(Field { id: id.clone(), label: id.clone(), kind: "text".into(), ..Default::default() });
        }
    }
    out
}

fn columns(fields: &[Field], blind: bool, reveal: &[String]) -> Vec<Column> {
    let mut cols = vec![column("study", "Study", "title", json!({})), column("record", "Record", "text", json!({}))];
    let mut tables = false;
    for f in fields {
        if f.kind == "table" {
            tables = true;
            for c in &f.columns {
                let (kind, config) = kind_of(c);
                cols.push(column(&sub_id(&f.id, &c.id), &format!("{}: {}", f.label, c.label), kind, config));
            }
        } else {
            let (kind, config) = kind_of(f);
            cols.push(column(&typed_id(&f.id), &f.label, kind, config));
        }
        cols.push(column(&format!("{}.by", f.id), &format!("{} (each reviewer)", f.label), "personCell", person(blind, reveal, true)));
        cols.push(column(&format!("{}.detail", f.id), &format!("{} (answers as given)", f.label), "personCell", person(blind, reveal, true)));
        cols.push(column(&format!("{}.final", f.id), &format!("{} (agreed)", f.label), "text", json!({ "json": true, "audit": true })));
    }
    if tables {
        cols.push(column("table", "Table", "text", json!({})));
    }
    cols.push(column("complete", "Completed by", "personCell", json!({ "required": 1, "audit": true })));
    cols.push(column("done", "Done", "personCell", json!({ "required": 1 })));
    cols
}

/// The columns the form's view shows: the study and the typed answers.
fn shown(cols: &[Column]) -> Json {
    let ids: Vec<&str> = cols.iter().map(|c| c.id.as_str()).filter(|id| *id != "record" && *id != "complete" && *id != "done" && !id.ends_with(".by") && !id.ends_with(".detail") && !id.ends_with(".final")).collect();
    Json::Array(ids.iter().map(|id| json!({ "id": id, "width": if *id == "study" { 240 } else { 140 }, "hidden": false, "pinned": *id == "study" })).collect())
}

fn view(cols: &[Column]) -> Json {
    json!({ "id": "form", "name": "Studies", "layout": "table", "filter": null, "sorts": [], "group": null, "nested": true, "columns": shown(cols) })
}

fn seen_fields(state: &State, form: &str) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    for ex in state.extraction.values() {
        out.extend(ex.values.keys().chain(ex.finals.keys()).filter(|(f, _)| f == form).map(|(_, x)| x.clone()));
    }
    out
}

/// Brings a form database's columns to the form (columns are added, never removed: answers to
/// a field the form dropped stay readable).
fn sync_schema(dbs: &dyn Databases, db: &str, wanted: &[Column]) -> Result<Schema, String> {
    let current = dbs.schema(db)?;
    let mut ops = Vec::new();
    for w in wanted {
        match current.columns.iter().find(|c| c.id == w.id) {
            None => ops.push(DatabaseOp::AddColumn { column: w.clone(), index: None }),
            Some(c) if c.kind == w.kind && c.config != w.config => ops.push(DatabaseOp::UpdateColumn { column: w.clone() }),
            Some(_) => {}
        }
    }
    let mut all: Vec<Column> = current.columns.clone();
    for w in wanted {
        if !all.iter().any(|c| c.id == w.id) {
            all.push(w.clone());
        }
    }
    if let Some(have) = current.views.iter().find(|v| v["id"] == "form") {
        let want = shown(&all);
        if have["columns"].as_array().map(|a| a.iter().map(|c| c["id"].clone()).collect::<Vec<_>>()) != want.as_array().map(|a| a.iter().map(|c| c["id"].clone()).collect::<Vec<_>>()) {
            let mut next = have.clone();
            next["columns"] = want;
            ops.push(DatabaseOp::UpdateView { view: next });
        }
    }
    if !ops.is_empty() {
        dbs.apply(db, &ops, None)?;
        return dbs.schema(db);
    }
    Ok(current)
}

fn wanted(spec: &ReviewSpec, state: &State, form_id: &str) -> (Vec<Field>, Vec<Column>) {
    let form = state.protocol.forms.iter().find(|f| f.id == form_id);
    let fields = fields(form, &seen_fields(state, form_id));
    let cols = columns(&fields, state.protocol.rules.blind, &spec.arbiters());
    (fields, cols)
}

// ── Writing ────────────────────────────────────────────────────────────────────────────

/// Writes extraction events to the forms' databases (making a form's database on its first
/// answer). Answers the events it could not place (a form the protocol never had).
pub fn mirror(dbs: &dyn Databases, spec: &mut ReviewSpec, state: &State, events: &[Event]) -> Result<Vec<Event>, String> {
    let mut unplaced = Vec::new();
    let mut by_form: BTreeMap<String, Vec<&Event>> = BTreeMap::new();
    for e in events.iter().filter(|e| KINDS.contains(&e.kind.as_str())) {
        by_form.entry(e.payload["formId"].as_str().unwrap_or("").to_string()).or_default().push(e);
    }
    // A changed protocol or team: the forms' columns (fields, options, blinding) follow.
    if events.iter().any(|e| matches!(e.kind.as_str(), "protocol.set" | "team.set")) {
        for (form, db) in spec.databases.forms.clone() {
            let (_, cols) = wanted(spec, state, &form);
            sync_schema(dbs, &db, &cols)?;
        }
    }
    for (form_id, evs) in by_form {
        let form = state.protocol.forms.iter().find(|f| f.id == form_id);
        let (fields, cols) = wanted(spec, state, &form_id);
        let db = match spec.databases.forms.get(&form_id) {
            Some(d) => d.clone(),
            None => match form {
                Some(f) => {
                    let schema = Schema { columns: cols.clone(), title_column: "study".into(), done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None, views: vec![view(&cols)] };
                    schema.validate()?;
                    let id = dbs.create(&format!("{} · {}", spec.title, if f.name.is_empty() { "Extraction" } else { &f.name }), &schema)?;
                    spec.databases.extraction.push(id.clone());
                    spec.databases.forms.insert(form_id.clone(), id.clone());
                    id
                }
                None => {
                    unplaced.extend(evs.into_iter().cloned());
                    continue;
                }
            },
        };
        let schema = sync_schema(dbs, &db, &cols)?;
        let mut rows = dbs.rows(&db)?;
        let mut last = dbs::last_rank(&rows);
        let mut add = Vec::new();
        let mut w = Writer::default();
        let mut touched: BTreeMap<String, usize> = BTreeMap::new();
        for e in &evs {
            let Some(record) = e.record_id.clone() else {
                unplaced.push((*e).clone());
                continue;
            };
            let i = match touched.get(&record) {
                Some(i) => *i,
                None => {
                    let i = study_row(dbs, spec, state, &mut rows, &mut last, &record, &mut add)?;
                    touched.insert(record.clone(), i);
                    i
                }
            };
            let field = e.payload["fieldId"].as_str().unwrap_or("");
            match e.kind.as_str() {
                "extract.value" => w.put(&rows[i], &format!("{field}.detail"), Some(&e.actor), e),
                "extract.final" => w.put(&rows[i], &format!("{field}.final"), None, e),
                _ => w.put(&rows[i], "complete", Some(&e.actor), e),
            }
        }
        // Answers the state holds that the cells do not (merged from elsewhere, or edited in
        // the database): written as the state has them.
        for (record, i) in &touched {
            catch_up(&mut w, &rows[*i], state, &form_id, record, &fields);
        }
        let actor = evs.iter().map(|e| e.actor.as_str()).find(|a| !a.is_empty() && *a != "ai" && *a != SYSTEM);
        add.extend(std::mem::take(&mut w.ops));
        if !add.is_empty() {
            dbs.apply(&db, &add, actor)?;
        }
        // What the answers read as: each reviewer's value, the final answers, who is done.
        let mut ops = Vec::new();
        for (record, i) in &touched {
            show(&mut ops, &schema, &rows, *i, state, &form_id, record, &fields, &mut last)?;
        }
        if !ops.is_empty() {
            dbs.apply(&db, &ops, Some(SYSTEM))?;
        }
    }
    Ok(unplaced)
}

fn extracted_event(state: &State, kind: &str, record: &str, form: &str, field: &str, x: &Extracted) -> Event {
    let payload = json!({ "formId": form, "fieldId": field, "value": x.value, "quote": x.quote, "page": x.page, "sourceId": x.source_id, "sourcePos": x.source_pos, "suggested": x.suggested });
    Event { id: x.event.clone(), review_id: state.info.id.clone(), at: x.at, actor: x.reviewer.clone(), device: "key".into(), kind: kind.into(), version: state.version.clone(), record_id: Some(record.into()), payload }
}

fn catch_up(w: &mut Writer, row: &SnapshotRow, state: &State, form: &str, record: &str, fields: &[Field]) {
    let Some(ex) = state.extraction.get(record) else { return };
    for f in fields {
        let key = (form.to_string(), f.id.clone());
        for (who, x) in ex.values.get(&key).into_iter().flatten() {
            let col = format!("{}.detail", f.id);
            if event_in(&w.now(row, &col, Some(who))).is_none_or(|e| e.id != x.event) {
                w.put(row, &col, Some(who), &extracted_event(state, "extract.value", record, form, &f.id, x));
            }
        }
        if let Some(x) = ex.finals.get(&key) {
            let col = format!("{}.final", f.id);
            if event_in(&w.now(row, &col, None)).is_none_or(|e| e.id != x.event) {
                w.put(row, &col, None, &extracted_event(state, "extract.final", record, form, &f.id, x));
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn show(ops: &mut Vec<DatabaseOp>, schema: &Schema, rows: &[SnapshotRow], i: usize, state: &State, form: &str, record: &str, fields: &[Field], last: &mut Option<String>) -> Result<(), String> {
    let row = &rows[i];
    let ex = state.extraction.get(record);
    let col = |id: &str| schema.columns.iter().find(|c| c.id == id);
    let persons = |ops: &mut Vec<DatabaseOp>, id: &str, want: BTreeMap<String, Json>| {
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
    for f in fields {
        let key = (form.to_string(), f.id.clone());
        let by: BTreeMap<String, Json> = ex.and_then(|e| e.values.get(&key)).into_iter().flatten().filter(|(who, _)| who.as_str() != "ai").map(|(who, x)| (who.clone(), scalar(&x.value))).filter(|(_, v)| !v.is_null()).collect();
        persons(ops, &format!("{}.by", f.id), by);
        let resolved = super::export::resolved_value(state, record, form, &f.id).map(|(v, _)| v).unwrap_or(Json::Null);
        if f.kind == "table" {
            table_rows(ops, schema, rows, &row.id, f, &resolved, last)?;
        } else if let Some(c) = col(&typed_id(&f.id)) {
            let v = typed(c, &resolved);
            if row.cells.get(&c.id).cloned().unwrap_or(Json::Null) != v {
                ops.push(set(&row.id, &c.id, v));
            }
        }
    }
    let done: BTreeMap<String, Json> = ex.and_then(|e| e.completed.get(form)).into_iter().flatten().map(|who| (who.clone(), json!(true))).collect();
    persons(ops, "done", done);
    Ok(())
}

/// A table's final rows as sub-rows of the study, in order.
fn table_rows(ops: &mut Vec<DatabaseOp>, schema: &Schema, rows: &[SnapshotRow], parent: &str, f: &Field, value: &Json, last: &mut Option<String>) -> Result<(), String> {
    let mut have: Vec<&SnapshotRow> = rows.iter().filter(|r| r.parent_id.as_deref() == Some(parent) && dbs::text(&r.cells, "table") == f.id).collect();
    have.sort_by(|a, b| a.rank.cmp(&b.rank));
    let want: Vec<&Map<String, Json>> = value.as_array().into_iter().flatten().filter_map(Json::as_object).collect();
    for (n, obj) in want.iter().enumerate() {
        let mut cells = Map::new();
        let first = f.columns.first().and_then(|c| obj.get(&c.id)).map(super::export::value_text).filter(|t| !t.trim().is_empty());
        cells.insert("study".into(), json!(first.unwrap_or_else(|| format!("{} {}", f.label, n + 1))));
        cells.insert("table".into(), json!(f.id));
        for c in &f.columns {
            if let Some(col) = schema.columns.iter().find(|x| x.id == sub_id(&f.id, &c.id)) {
                cells.insert(col.id.clone(), typed(col, obj.get(&c.id).unwrap_or(&Json::Null)));
            }
        }
        match have.get(n) {
            Some(r) => {
                for (k, v) in cells {
                    if r.cells.get(&k).cloned().unwrap_or(Json::Null) != v {
                        ops.push(set(&r.id, &k, v));
                    }
                }
            }
            None => {
                cells.retain(|_, v| !v.is_null());
                ops.push(DatabaseOp::AddRow { row_id: None, rank: dbs::next_rank(last)?, subject: None, cells, body: String::new(), parent_id: Some(parent.into()) });
            }
        }
    }
    for r in have.iter().skip(want.len()) {
        ops.push(DatabaseOp::DeleteRow { row_id: r.id.clone() });
    }
    Ok(())
}

// ── Reading ────────────────────────────────────────────────────────────────────────────

/// The extraction events a form database holds.
pub fn project(review: &str, history: &[CellHistoryEntry]) -> Vec<Event> {
    events_in(review, history, |c| c.ends_with(".detail") || c.ends_with(".final") || c == "complete")
}

/// Typed cells someone changed in the database itself (their last change is not Key's) and
/// that differ from the answer the state reads: that person's agreed answer.
pub fn edits(state: &State, form: &str, schema: &Schema, rows: &[SnapshotRow], history: &[CellHistoryEntry]) -> Vec<Event> {
    let mut latest: HashMap<(&str, &str), &CellHistoryEntry> = HashMap::new();
    for h in history.iter().filter(|h| h.person.is_none()) {
        latest.insert((h.row_id.as_str(), h.column_id.as_str()), h);
    }
    let fields = fields(state.protocol.forms.iter().find(|f| f.id == form), &seen_fields(state, form));
    let mut out = Vec::new();
    for row in rows.iter().filter(|r| r.parent_id.is_none()) {
        let record = dbs::text(&row.cells, "record");
        if record.is_empty() || state.record(&record).is_none() {
            continue;
        }
        for f in fields.iter().filter(|f| f.kind != "table") {
            let Some(col) = schema.columns.iter().find(|c| c.id == typed_id(&f.id)) else { continue };
            let Some(h) = latest.get(&(row.id.as_str(), col.id.as_str())) else { continue };
            let actor = h.actor.clone().unwrap_or_default();
            if actor == SYSTEM {
                continue;
            }
            let cell = row.cells.get(&col.id).cloned().unwrap_or(Json::Null);
            let resolved = super::export::resolved_value(state, &record, form, &f.id).map(|(v, _)| v).unwrap_or(Json::Null);
            if typed(col, &resolved) == cell {
                continue;
            }
            let payload = json!({ "formId": form, "fieldId": f.id, "value": cell, "quote": "", "page": null, "sourceId": null, "sourcePos": null, "suggested": false, "edited": true });
            out.push(Event { id: super::bridge::stable_id(&format!("xe-{}-{}-{}", row.id, col.id, h.seq)), review_id: state.info.id.clone(), at: h.at, actor: if actor.is_empty() { SYSTEM.into() } else { actor }, device: "key".into(), kind: "extract.final".into(), version: state.version.clone(), record_id: Some(record.clone()), payload });
        }
        for f in fields.iter().filter(|f| f.kind == "table") {
            if let Some(e) = table_edit(state, form, schema, rows, &latest, history, row, &record, f) {
                out.push(e);
            }
        }
    }
    out
}

/// A table field's sub-rows edited in the database itself: when the latest change to them (a
/// typed cell of one, or a sub-row added or deleted, `ROW_HISTORY`) is someone's (not Key's)
/// and the sub-rows no longer read as the agreed table, the whole table as the sub-rows now hold
/// it is that person's agreed answer (the newest such change names the person).
#[allow(clippy::too_many_arguments)]
fn table_edit(state: &State, form: &str, schema: &Schema, rows: &[SnapshotRow], latest: &HashMap<(&str, &str), &CellHistoryEntry>, history: &[CellHistoryEntry], row: &SnapshotRow, record: &str, f: &Field) -> Option<Event> {
    let cols: Vec<(&Field, &Column)> = f.columns.iter().filter_map(|c| schema.columns.iter().find(|x| x.id == sub_id(&f.id, &c.id)).map(|col| (c, col))).collect();
    let mut subs: Vec<&SnapshotRow> = rows.iter().filter(|r| r.parent_id.as_deref() == Some(row.id.as_str()) && dbs::text(&r.cells, "table") == f.id).collect();
    subs.sort_by(|a, b| a.rank.cmp(&b.rank));
    // Its sub-rows added or deleted (a deleted one is no longer among the rows).
    let comings_and_goings = history.iter().filter(|h| h.column_id == ROW_HISTORY && h.person.is_none()).filter(|h| {
        let v = if h.after.is_null() { &h.before } else { &h.after };
        v["parent"].as_str() == Some(row.id.as_str()) && v["cells"]["table"].as_str() == Some(f.id.as_str())
    });
    let newest = subs
        .iter()
        .flat_map(|s| cols.iter().filter_map(|(_, col)| latest.get(&(s.id.as_str(), col.id.as_str())).copied()))
        .chain(comings_and_goings)
        .max_by_key(|h| (h.at, h.seq))?;
    let actor = newest.actor.clone().unwrap_or_default();
    if actor == SYSTEM {
        return None;
    }
    let held: Vec<Json> = subs
        .iter()
        .map(|s| Json::Object(cols.iter().filter_map(|(c, col)| s.cells.get(&col.id).filter(|v| !v.is_null()).map(|v| (c.id.clone(), v.clone()))).collect()))
        .collect();
    let resolved = super::export::resolved_value(state, record, form, &f.id).map(|(v, _)| v).unwrap_or(Json::Null);
    let agreed: Vec<Json> = resolved
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Json::as_object)
        .map(|obj| Json::Object(cols.iter().filter_map(|(c, col)| Some(typed(col, obj.get(&c.id)?)).filter(|v| !v.is_null()).map(|v| (c.id.clone(), v))).collect()))
        .collect();
    if held == agreed {
        return None;
    }
    let payload = json!({ "formId": form, "fieldId": f.id, "value": held, "quote": "", "page": null, "sourceId": null, "sourcePos": null, "suggested": false, "edited": true });
    let id = super::bridge::stable_id(&format!("xe-{}-{}-{}", row.id, f.id, newest.seq));
    Some(Event { id, review_id: state.info.id.clone(), at: newest.at, actor: if actor.is_empty() { SYSTEM.into() } else { actor }, device: "key".into(), kind: "extract.final".into(), version: state.version.clone(), record_id: Some(record.into()), payload })
}
