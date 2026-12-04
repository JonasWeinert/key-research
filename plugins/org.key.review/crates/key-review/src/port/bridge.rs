//! The bridge between review v2's storage (the spec and the records database) and the review
//! engine's state (`derive::State`), which the ported features (reporting, conduct checks,
//! exports, pilots, links …) compute from.
//!
//! - `project`: the spec, the records database (its cells and the audited cells' history) and
//!   the review's journal → the events whose replay is the review's state;
//! - `mirror`: a state after new events → the spec's and the records database's cells that
//!   carry it (only what changed is written). Records come in with `records.add`, whose
//!   metadata the state does not hold. Extraction answers are in the forms' databases
//!   (form_db.rs), GRADE in its database (grade_db.rs), the assessor model's risk of bias in the
//!   risk-of-bias databases (rob_db.rs), per-record logs in audited records columns
//!   (`RECORD_LOGS`); review-level facts with no row are kept in the journal (journal.rs).
//!
//! `project(mirror(state))` replays to the same state: tests::bridge_round_trips.
use super::derive::{AiSuggestion, Assignment, FileRef, Pilot, RecState, State, Status};
use super::events::Event;
use super::model::{Batch, Choice, Criterion as Classic, Member, Protocol as Classic_, RecordMeta, Stage};
use crate::dbs::{self, Databases, set};
use crate::spec::{Criterion, Person, Protocol, ReviewSpec, Search};
use key_store::ItemRef;
use key_store::databases::{CellHistoryEntry, DatabaseOp, SnapshotRow, person_entries};
use serde_json::{Map, Value as Json, json};
use std::collections::{BTreeMap, HashMap, HashSet};

pub type ClassicProtocol = Classic_;

// ── Protocol, team, imports ─────────────────────────────────────────────────────────────

/// Question parts by framework letter and the PICO key v2 keeps them under.
const PARTS: &[(&str, &str)] = &[
    ("p", "population"),
    ("i", "intervention"),
    ("c", "comparator"),
    ("o", "outcome"),
    ("s", "sample"),
    ("pi", "phenomenon"),
    ("r", "research"),
    ("d", "design"),
];

fn part_key(framework: &str, letter: &str) -> String {
    match (framework, letter) {
        ("peco", "e") => "exposure".into(),
        ("spider", "e") => "evaluation".into(),
        (_, "e") => "exposure".into(),
        _ => PARTS.iter().find(|(l, _)| *l == letter).map(|(_, k)| k.to_string()).unwrap_or_else(|| letter.to_string()),
    }
}

fn part_letter(key: &str) -> String {
    match key {
        "exposure" | "evaluation" => "e".into(),
        _ => PARTS.iter().find(|(_, k)| *k == key).map(|(l, _)| l.to_string()).unwrap_or_else(|| key.to_string()),
    }
}

/// The full protocol a v2 protocol says (its `more` holds what v2 has no field for).
pub fn classic_protocol(p: &Protocol) -> ClassicProtocol {
    let mut raw = p.more.clone();
    let framework = raw.get("framework").and_then(Json::as_str).unwrap_or("pico").to_string();
    let parts: BTreeMap<String, String> = p.pico.iter().map(|(k, v)| (part_letter(k), v.clone())).collect();
    raw.remove("framework");
    raw.insert("question".into(), json!({ "framework": framework, "parts": parts, "text": p.question }));
    raw.insert("registration".into(), json!(p.registration));
    let mut protocol: ClassicProtocol = serde_json::from_value(Json::Object(raw)).unwrap_or_default();
    // Criteria the v2 protocol names but the full one does not (made in v2's sheets).
    let known: HashSet<String> = protocol.criteria.iter().map(|c| c.id.clone()).collect();
    for c in &p.eligibility {
        if !known.contains(&c.id) {
            protocol.criteria.push(Classic { id: c.id.clone(), label: if c.kind == "exclude" { format!("Not: {}", c.label) } else { c.label.clone() }, reason: c.label.clone(), ..Default::default() });
        }
    }
    let wanted: HashSet<&str> = p.eligibility.iter().map(|c| c.id.as_str()).collect();
    if !p.eligibility.is_empty() {
        protocol.criteria.retain(|c| wanted.contains(c.id.as_str()));
    }
    protocol.rules.ta.reviewers = p.reviewers_per_record.max(1) as u32;
    if p.more.get("rules").and_then(|r| r.pointer("/ft/reviewers")).is_none() {
        protocol.rules.ft.reviewers = p.reviewers_per_record.max(1) as u32;
    }
    protocol.rules.blind = p.blind;
    protocol
}

/// A full protocol as v2 keeps it: its question, PICO parts, exclusion reasons, reviewers and
/// blinding in v2's fields, the rest in `more`.
pub fn v2_protocol(c: &ClassicProtocol, kind: &str) -> Protocol {
    let mut more = match serde_json::to_value(c) {
        Ok(Json::Object(m)) => m,
        _ => Map::new(),
    };
    for k in ["question", "registration"] {
        more.remove(k);
    }
    more.insert("framework".into(), json!(c.question.framework));
    Protocol {
        question: c.question.text.clone(),
        pico: c.question.parts.iter().filter(|(_, v)| !v.trim().is_empty()).map(|(k, v)| (part_key(&c.question.framework, k), v.clone())).collect(),
        eligibility: c.criteria.iter().map(|x| Criterion { id: x.id.clone(), label: x.reason_text(), kind: "exclude".into() }).collect(),
        registration: c.registration.clone(),
        reviewers_per_record: c.rules.ta.reviewers.max(1) as usize,
        blind: c.rules.blind,
        kind: if kind.is_empty() { "systematic".into() } else { kind.into() },
        more,
    }
}

pub fn member(p: &Person) -> Member {
    let roles = if !p.roles.is_empty() {
        p.roles.clone()
    } else {
        match p.role.as_str() {
            "lead" => vec!["owner".into(), "reviewer".into()],
            "arbiter" => vec!["tiebreaker".into()],
            _ => vec!["reviewer".into()],
        }
    };
    let initials = if p.initials.is_empty() { p.name.split_whitespace().filter_map(|w| w.chars().next()).take(2).collect::<String>().to_uppercase() } else { p.initials.clone() };
    Member { id: p.id.clone(), name: p.name.clone(), roles, initials }
}

pub fn person(m: &Member) -> Person {
    let role = if m.roles.iter().any(|r| r == "owner") {
        "lead"
    } else if m.roles.iter().any(|r| r == "tiebreaker") {
        "arbiter"
    } else {
        "reviewer"
    };
    Person { id: m.id.clone(), name: m.name.clone(), role: role.into(), roles: m.roles.clone(), initials: m.initials.clone() }
}

/// PRISMA's group for a v2 search kind, and back.
/// The full panels' group for a v2 search kind: databases, registers, or "other" for every
/// other method (citation searching, websites, organisations …), as PRISMA's two columns.
fn group_of(kind: &str) -> &'static str {
    match kind {
        "register" => "registers",
        "citations" | "website" | "organisation" | "other" => "other",
        _ => "databases",
    }
}

/// A v2 search kind from the full panels' group: another method keeps the kind it had, or is
/// told by its name ("Citation searching", "Websites", "Organisations").
fn kind_of(group: &str, batch_kind: &str, name: &str, before: &str) -> String {
    match group {
        "registers" => "register".into(),
        // Older names for the other methods' groups.
        "citations" => "citations".into(),
        "websites" => "website".into(),
        "organisations" => "organisation".into(),
        "other" if matches!(before, "citations" | "website" | "organisation") => before.into(),
        "other" => match name.trim().to_lowercase().as_str() {
            "citation searching" => "citations".into(),
            "websites" => "website".into(),
            "organisations" => "organisation".into(),
            _ => "other".into(),
        },
        _ if batch_kind == "library" => "library".into(),
        _ => "database".into(),
    }
}

pub fn batch(s: &Search) -> Batch {
    let mut raw = s.more.clone();
    raw.insert("id".into(), json!(s.id));
    raw.insert("name".into(), json!(s.label));
    raw.entry("group").or_insert_with(|| json!(group_of(&s.kind)));
    // Saved before the other methods shared one group.
    if matches!(raw.get("group").and_then(Json::as_str), Some("citations" | "websites" | "organisations")) {
        raw.insert("group".into(), json!("other"));
    }
    raw.entry("kind").or_insert_with(|| json!(match s.kind.as_str() { "database" => "database", "library" => "library", _ => "other" }));
    raw.entry("count").or_insert_with(|| json!(s.found));
    raw.entry("dbRunId").or_insert_with(|| json!(s.run_id.clone().unwrap_or_default()));
    if !s.query.is_empty() {
        raw.entry("strategy").or_insert_with(|| json!(s.query));
    }
    raw.insert("at".into(), json!(s.at));
    serde_json::from_value(Json::Object(raw)).unwrap_or_default()
}

pub fn search(b: &Batch, before: Option<&Search>) -> Search {
    let mut more = match serde_json::to_value(b) {
        Ok(Json::Object(m)) => m,
        _ => Map::new(),
    };
    for k in ["id", "name", "at", "count", "dbRunId"] {
        more.remove(k);
    }
    let base = before.cloned().unwrap_or_default();
    Search {
        id: b.id.clone(),
        label: b.name.clone(),
        kind: kind_of(&b.group, &b.kind, &b.name, &base.kind),
        run_id: Some(b.db_run_id.clone()).filter(|r| !r.is_empty()),
        query: if b.strategy.is_empty() { base.query.clone() } else { b.strategy.clone() },
        at: if b.at > 0 { b.at } else { base.at },
        found: b.count,
        more,
        ..base
    }
}

// ── Records: metadata ───────────────────────────────────────────────────────────────────

fn text(cells: &Map<String, Json>, k: &str) -> String {
    dbs::text(cells, k)
}

fn json_cell(cells: &Map<String, Json>, k: &str) -> Json {
    cells.get(k).and_then(Json::as_str).and_then(|s| serde_json::from_str(s).ok()).unwrap_or(Json::Null)
}

fn json_text(v: &Json) -> Json {
    if v.is_null() || v.as_object().is_some_and(Map::is_empty) || v.as_array().is_some_and(Vec::is_empty) { Json::Null } else { json!(v.to_string()) }
}

/// A row's metadata as the engine's record.
pub fn meta(row: &SnapshotRow) -> RecordMeta {
    let c = &row.cells;
    let ids: Map<String, Json> = serde_json::from_str(&text(c, "ids")).unwrap_or_default();
    let mut extra = json_cell(c, "extra").as_object().cloned().unwrap_or_default();
    for (k, v) in &ids {
        if k != "pmid" {
            extra.entry(k.clone()).or_insert(v.clone());
        }
    }
    let doi = text(c, "doi");
    RecordMeta {
        id: row.id.clone(),
        title: text(c, "title"),
        abstract_text: text(c, "abstract"),
        authors: text(c, "authors").split("; ").filter(|a| !a.is_empty()).map(str::to_string).collect(),
        year: c.get("year").and_then(Json::as_f64).map(|y| y as i64),
        journal: text(c, "venue"),
        volume: text(c, "volume"),
        issue: text(c, "issue"),
        pages: text(c, "pages"),
        doi: doi.trim_start_matches("https://doi.org/").to_string(),
        pmid: ids.get("pmid").and_then(Json::as_str).unwrap_or("").to_string(),
        url: text(c, "url"),
        item_type: text(c, "itemType"),
        language: text(c, "language"),
        keywords: text(c, "keywords").split("; ").filter(|a| !a.is_empty()).map(str::to_string).collect(),
        source_id: row.subject.as_ref().map(|s| s.id.clone()),
        extra,
    }
}

/// Cells for a record's metadata (only the fields given, for edits).
pub fn meta_cells(m: &RecordMeta) -> Map<String, Json> {
    let mut cells = Map::new();
    let mut put = |k: &str, v: &str| {
        cells.insert(k.into(), if v.trim().is_empty() { Json::Null } else { json!(v) });
    };
    put("title", if m.title.trim().is_empty() { "Untitled record" } else { &m.title });
    put("abstract", &m.abstract_text);
    put("authors", &m.authors.join("; "));
    put("venue", &m.journal);
    put("volume", &m.volume);
    put("issue", &m.issue);
    put("pages", &m.pages);
    put("url", &m.url);
    put("itemType", &m.item_type);
    put("language", &m.language);
    put("keywords", &m.keywords.join("; "));
    let doi = key_store::normalize::doi(&m.doi).unwrap_or_else(|| m.doi.trim().to_string());
    cells.insert("doi".into(), if doi.is_empty() { Json::Null } else { json!(format!("https://doi.org/{doi}")) });
    cells.insert("year".into(), m.year.map(Json::from).unwrap_or(Json::Null));
    let mut ids = Map::new();
    if !m.pmid.is_empty() {
        ids.insert("pmid".into(), json!(m.pmid));
    }
    for k in ["pmcid", "arxivId"] {
        if let Some(v) = m.extra.get(k) {
            ids.insert(if k == "arxivId" { "arxiv".into() } else { k.into() }, v.clone());
        }
    }
    cells.insert("ids".into(), json_text(&Json::Object(ids)));
    cells.insert("extra".into(), json_text(&Json::Object(m.extra.clone())));
    cells
}

// ── Records: screening state ────────────────────────────────────────────────────────────

pub fn phase_column(stage: Stage) -> (&'static str, &'static str, &'static str, &'static str) {
    match stage {
        Stage::Ta => ("tiab", "tiabNote", "tiabFinal", "tiabResolved"),
        Stage::Ft => ("ft", "ftNote", "ftFinal", "ftResolved"),
    }
}

fn value_id(c: Choice) -> &'static str {
    match c {
        Choice::Include => "in",
        Choice::Exclude => "out",
        Choice::Maybe => "maybe",
    }
}

fn choice(id: &str) -> Option<Choice> {
    match id {
        "in" | "include" => Some(Choice::Include),
        "out" | "exclude" => Some(Choice::Exclude),
        "maybe" => Some(Choice::Maybe),
        _ => None,
    }
}

fn decision_payload(d: &super::derive::Decision, stage: Stage) -> Json {
    json!({ "event": d.event, "at": d.at, "by": d.reviewer, "stage": stage, "value": d.value, "reasons": d.reasons, "other": d.other, "note": d.note, "evidence": d.evidence, "version": d.version, "auto": d.auto })
}

fn v2_retrieval(status: &str) -> Json {
    match status {
        "retrieved" => json!("found"),
        "sought" => json!("requested"),
        "notRetrieved" => json!("notRetrieved"),
        _ => Json::Null,
    }
}

/// The v2 stage that a record's state reads as.
fn stage_of(state: &State, r: &RecState) -> &'static str {
    if r.dup_of.is_some() && !state.active(r) {
        return "duplicate";
    }
    match state.status(r, Stage::Ta) {
        Status::Final { value: Choice::Exclude, .. } => "excluded",
        Status::Final { .. } => match state.status(r, Stage::Ft) {
            Status::Final { value: Choice::Include, .. } => "included",
            Status::Final { value: Choice::Exclude, .. } => "excluded",
            _ => "fulltext",
        },
        _ => "screening",
    }
}

/// The cells (and person entries) a record's state is kept in.
pub struct RecordCells {
    pub cells: Map<String, Json>,
    /// Person cell column → person → entry (null removes it).
    pub persons: BTreeMap<String, BTreeMap<String, Json>>,
    pub subject: Option<String>,
}

pub fn record_cells(state: &State, r: &RecState) -> RecordCells {
    let mut cells = Map::new();
    let mut persons: BTreeMap<String, BTreeMap<String, Json>> = BTreeMap::new();
    for stage in [Stage::Ta, Stage::Ft] {
        let (col, note, fin, resolved) = phase_column(stage);
        let current = r.current(stage);
        let entries = persons.entry(col.into()).or_default();
        for d in &current {
            entries.insert(d.reviewer.clone(), json!(value_id(d.value)));
        }
        let notes = persons.entry(note.into()).or_default();
        for d in &current {
            // Person cells hold scalars: the detail is JSON text.
            notes.insert(d.reviewer.clone(), json!(decision_payload(d, stage).to_string()));
        }
        let status = state.status(r, stage);
        cells.insert(fin.into(), match &status {
            Status::Final { value, .. } => json!(value_id(*value)),
            _ => Json::Null,
        });
        cells.insert(resolved.into(), match r.resolution(stage) {
            Some(d) => json!(decision_payload(d, stage).to_string()),
            None => Json::Null,
        });
        if stage == Stage::Ft {
            // Selects hold only the protocol's criteria; other reasons stay in the notes.
            let known = |x: &String| state.protocol.criteria.iter().any(|c| c.id == *x);
            let reasons: Vec<String> = if matches!(status, Status::Final { value: Choice::Exclude, .. }) { state.final_reasons(r, Stage::Ft).into_iter().filter(known).collect() } else { Vec::new() };
            cells.insert("reason".into(), reasons.first().map(|r| json!(r)).unwrap_or(Json::Null));
            cells.insert("reasons".into(), if reasons.is_empty() { Json::Null } else { json!(reasons) });
            // The person cell v2 reads each reviewer's exclusion reason from.
            let given = persons.entry("ftReason".into()).or_default();
            for d in &current {
                given.insert(d.reviewer.clone(), if d.value == Choice::Exclude { d.reasons.iter().find(|x| known(x)).map(|x| json!(x)).unwrap_or(Json::Null) } else { Json::Null });
            }
        }
    }
    cells.insert("stage".into(), json!(stage_of(state, r)));
    cells.insert("duplicateOf".into(), r.dup_of.clone().map(Json::from).unwrap_or(Json::Null));
    let dup = if r.dup_of.is_some() || !r.distinct.is_empty() {
        json!({ "auto": r.dup_auto, "reason": r.dup_reason, "by": r.dup_by, "at": r.dup_at, "distinct": r.distinct })
    } else {
        Json::Null
    };
    cells.insert("dup".into(), json_text(&dup));
    cells.insert("labels".into(), if r.labels.is_empty() { Json::Null } else { json!(r.labels) });
    let notes: Vec<Json> = r.notes.iter().map(|n| json!({ "id": n.id, "event": n.event, "by": n.reviewer, "at": n.at, "text": n.text })).collect();
    cells.insert("notes".into(), json_text(&json!(notes)));
    let flags: Map<String, Json> = [Stage::Ta, Stage::Ft].iter().filter_map(|s| r.flagged[s.index()].map(|at| (format!("{s:?}").to_lowercase(), json!(at)))).collect();
    cells.insert("flags".into(), json_text(&Json::Object(flags)));
    cells.insert("removed".into(), r.removed.clone().map(Json::from).unwrap_or(Json::Null));
    cells.insert("studyOf".into(), r.study_of.clone().map(Json::from).unwrap_or(Json::Null));
    cells.insert("origin".into(), r.origin.as_ref().map(|(g, n)| json!(json!([g, n]).to_string())).unwrap_or(Json::Null));
    cells.insert("filled".into(), json_text(&json!(r.filled)));
    let ft = &r.fulltext;
    let fulltext = if ft.status.is_empty() && ft.reason.is_empty() && ft.file.is_none() && ft.source_id.is_none() && ft.at == 0 {
        Json::Null
    } else {
        json!({ "status": ft.status, "reason": ft.reason, "sourceId": ft.source_id, "file": ft.file, "at": ft.at })
    };
    cells.insert("fulltextFile".into(), json_text(&fulltext));
    cells.insert("fulltextStatus".into(), if ft.status.is_empty() { Json::Null } else { json!(ft.status) });
    cells.insert("fulltextReason".into(), if ft.reason.is_empty() { Json::Null } else { json!(ft.reason) });
    if !ft.status.is_empty() {
        cells.insert("fulltext".into(), v2_retrieval(&ft.status));
    }
    let ai: Map<String, Json> = [Stage::Ta, Stage::Ft].iter().filter_map(|s| r.ai[s.index()].as_ref().map(|a| (format!("{s:?}").to_lowercase(), json!(a)))).collect();
    cells.insert("ai".into(), json_text(&Json::Object(ai)));
    RecordCells { cells, persons, subject: r.source_id.clone() }
}

/// The ops that bring a row to a record's state (none when it already holds it).
pub fn record_ops(row: &SnapshotRow, want: &RecordCells) -> Vec<DatabaseOp> {
    let mut ops = Vec::new();
    for (k, v) in &want.cells {
        let have = row.cells.get(k).cloned().unwrap_or(Json::Null);
        // The retrieval select is v2's own when the engine has no status.
        if have != *v {
            ops.push(set(&row.id, k, v.clone()));
        }
    }
    for (col, entries) in &want.persons {
        let have = row.cells.get(col).cloned().unwrap_or(Json::Null);
        let have: BTreeMap<String, Json> = person_entries(&have).into_iter().map(|(p, v)| (p.to_string(), v.clone())).collect();
        for (person, value) in entries {
            if have.get(person) != Some(value) && !(value.is_null() && !have.contains_key(person)) {
                ops.push(DatabaseOp::SetPersonCell { row_id: row.id.clone(), column_id: col.clone(), person: person.clone(), value: value.clone() });
            }
        }
        for person in have.keys().filter(|p| !entries.contains_key(*p)) {
            ops.push(DatabaseOp::SetPersonCell { row_id: row.id.clone(), column_id: col.clone(), person: person.clone(), value: Json::Null });
        }
    }
    let subject = row.subject.as_ref().map(|s| s.id.clone());
    if subject != want.subject {
        ops.push(DatabaseOp::SetSubject { row_id: row.id.clone(), subject: want.subject.as_ref().map(|s| ItemRef::new("source", s, None)) });
    }
    ops
}

// ── Projection ──────────────────────────────────────────────────────────────────────────

/// Synthetic events are ordered by (at, id): their ids sort records before what is said about
/// them at the same moment (`tier`), keep a batch's chunks in order (`part`), and are derived
/// from what they say, so two stores projecting the same review name them alike.
struct Ids;

impl Ids {
    fn of(&mut self, tier: u8, part: usize, what: &str) -> String {
        let h = super::events::hash64(tier as u64, what);
        format!("ffffffff-{:04x}-7{:03x}-8000-{:012x}", tier, part.min(0xfff), h & 0xffff_ffff_ffff)
    }
}

/// A stable event id for a fact read from history (36 characters, as events' ids are).
pub fn stable_id(text: &str) -> String {
    let (a, b) = (super::events::hash64(1, text), super::events::hash64(2, text));
    format!("{:08x}-{:04x}-7{:03x}-8{:03x}-{:012x}", a >> 32, (a >> 16) & 0xffff, a & 0xfff, b >> 52, b & 0xffff_ffff_ffff)
}

fn event_raw(review: &str, id: String, at: i64, actor: &str, kind: &str, record: Option<&str>, version: &str, payload: Json) -> Event {
    let actor = if actor.is_empty() { "system" } else { actor };
    Event { id, review_id: review.into(), at, actor: actor.into(), device: "key".into(), kind: kind.into(), version: version.into(), record_id: record.map(str::to_string), payload }
}

/// An event whose id is derived from what it says when `id` is a tier placeholder.
fn event(review: &str, id: String, at: i64, actor: &str, kind: &str, record: Option<&str>, version: &str, payload: Json) -> Event {
    let id = match id.strip_prefix("tier:") {
        Some(rest) => {
            let (tier, part) = rest.split_once(':').unwrap_or((rest, "0"));
            Ids.of(tier.parse().unwrap_or(9), part.parse().unwrap_or(0), &format!("{kind}|{}|{at}|{payload}", record.unwrap_or("")))
        }
        None => id,
    };
    event_raw(review, id, at, actor, kind, record, version, payload)
}

fn history_json(v: &Json) -> Option<Json> {
    match v {
        Json::String(s) => serde_json::from_str(s).ok().or_else(|| Some(json!(s))),
        Json::Null => None,
        v => Some(v.clone()),
    }
}

/// The events whose replay is the review's state.
pub fn project(spec: &ReviewSpec, rows: &[SnapshotRow], history: &[CellHistoryEntry], journal: &[Event]) -> Vec<Event> {
    let review = spec.id.as_str();
        let mut out = Vec::new();
    let x = &spec.extra;
    let created_by = if x.created_by.is_empty() { spec.team.iter().find(|p| p.role == "lead").map(|p| p.id.clone()).unwrap_or_default() } else { x.created_by.clone() };
    let t0 = spec.created_at;
    out.push(event(review, "tier:0".to_string(), t0, &created_by, "review.create", None, "", json!({ "name": spec.title })));
    out.push(event(review, "tier:0".to_string(), t0, &created_by, "team.set", None, "", json!({ "members": spec.team.iter().map(member).collect::<Vec<_>>() })));
    // Protocol versions as they were saved; the protocol in force is the spec's.
    let current = classic_protocol(&spec.protocol);
    let mut version = String::new();
    for v in &x.versions {
        let id = v["id"].as_str().unwrap_or("").to_string();
        let protocol = v.get("protocol").cloned().unwrap_or(Json::Null);
        out.push(Event { id: id.clone(), ..event(review, String::new(), v["at"].as_i64().unwrap_or(t0), v["actor"].as_str().unwrap_or(""), "protocol.set", None, "", json!({ "protocol": protocol, "note": v["note"] })) });
        version = id;
    }
    if x.versions.is_empty() {
        version = stable_id(&format!("{review}-protocol"));
        out.push(Event { id: version.clone(), ..event(review, String::new(), t0, &created_by, "protocol.set", None, "", json!({ "protocol": current, "note": "Created" })) });
    } else {
        // Amended in place since (v2's protocol sheet, a criterion edited): the version holds it.
        let at = x.versions.last().and_then(|v| v["at"].as_i64()).unwrap_or(t0);
        out.push(event(review, "tier:0".to_string(), at, &created_by, "protocol.set", None, &version, json!({ "protocol": current, "amend": true })));
    }
    if !x.aliases.is_empty() {
        out.push(event(review, "tier:0".to_string(), t0, "system", "criteria.alias", None, &version, json!({ "aliases": x.aliases })));
    }
    if x.archived {
        out.push(event(review, "tier:0".to_string(), t0, &created_by, "review.archive", None, &version, json!({ "archived": true })));
    }
    // Imports and their records, in the database's order.
    let mut by_batch: BTreeMap<String, Vec<&SnapshotRow>> = BTreeMap::new();
    let mut sorted: Vec<&SnapshotRow> = rows.iter().collect();
    sorted.sort_by(|a, b| a.rank.cmp(&b.rank));
    for row in &sorted {
        let first = row.cells.get("found").and_then(Json::as_array).and_then(|f| f.first()).and_then(Json::as_str).unwrap_or("").to_string();
        by_batch.entry(first).or_default().push(row);
    }
    let batch_at: HashMap<String, i64> = spec.searches.iter().map(|s| (s.id.clone(), s.at.max(t0))).collect();
    for s in &spec.searches {
        let b = batch(s);
        out.push(event(review, "tier:1".to_string(), batch_at[&s.id], b.actor.as_str(), "batch.add", None, &version, json!({ "batch": b })));
    }
    for (batch_id, rows) in &by_batch {
        let at = batch_at.get(batch_id).copied().unwrap_or(t0);
        if !batch_at.contains_key(batch_id) {
            let b = Batch { id: batch_id.clone(), kind: "other".into(), group: "other".into(), name: if batch_id.is_empty() { "Other records".into() } else { batch_id.clone() }, count: rows.len(), ..Default::default() };
            out.push(event(review, "tier:1".to_string(), at, "", "batch.add", None, &version, json!({ "batch": b })));
        }
        for (part, chunk) in rows.chunks(super::store::CHUNK).enumerate() {
            let records: Vec<RecordMeta> = chunk.iter().map(|r| meta(r)).collect();
            out.push(event(review, format!("tier:1:{}", part + 1), at, "", "records.add", None, &version, json!({ "batchId": batch_id, "records": records })));
        }
    }
    for s in spec.searches.iter().filter(|s| s.removed) {
        out.push(event(review, "tier:2".to_string(), batch_at[&s.id], "", "batch.remove", None, &version, json!({ "batchId": s.id })));
    }
    if !x.pairs.is_empty() {
        out.push(event(review, "tier:2".to_string(), t0, "system", "dedup.candidates", None, &version, json!({ "pairs": x.pairs })));
    }
    // What is said about each record (state columns).
    let rows_by_id: HashMap<&str, &SnapshotRow> = rows.iter().map(|r| (r.id.as_str(), r)).collect();
    for row in &sorted {
        let c = &row.cells;
        let first = c.get("found").and_then(Json::as_array).and_then(|f| f.first()).and_then(Json::as_str).unwrap_or("");
        let at = batch_at.get(first).copied().unwrap_or(t0);
        let id = row.id.as_str();
        let dup = json_cell(c, "dup");
        if let Some(of) = c.get("duplicateOf").and_then(Json::as_str).filter(|o| !o.is_empty()) {
            out.push(event(review, "tier:2".to_string(), dup["at"].as_i64().unwrap_or(at), dup["by"].as_str().unwrap_or("system"), "dedup.set", Some(id), &version, json!({ "duplicateOf": of, "auto": dup["auto"].as_bool().unwrap_or(true), "reason": dup["reason"] })));
        }
        for other in dup["distinct"].as_array().into_iter().flatten().filter_map(Json::as_str) {
            if id < other || !rows_by_id.contains_key(other) {
                out.push(event(review, "tier:2".to_string(), at, "", "dedup.set", Some(id), &version, json!({ "distinctFrom": other })));
            }
        }
        if let Some(why) = c.get("removed").and_then(Json::as_str).filter(|w| !w.is_empty()) {
            out.push(event(review, "tier:2".to_string(), at, "", "record.remove", None, &version, json!({ "recordIds": [id], "removed": true, "reason": why })));
        }
        if let Some([g, n]) = json_cell(c, "origin").as_array().map(|a| [a.first().cloned().unwrap_or_default(), a.get(1).cloned().unwrap_or_default()]) {
            out.push(event(review, "tier:2".to_string(), at, "", "record.origin", None, &version, json!({ "recordIds": [id], "group": g, "name": n })));
        }
        if let Some(of) = c.get("studyOf").and_then(Json::as_str).filter(|o| !o.is_empty()) {
            out.push(event(review, "tier:2".to_string(), at, "", "study.link", Some(id), &version, json!({ "studyOf": of })));
        }
        if let Some(filled) = json_cell(c, "filled").as_object().filter(|m| !m.is_empty()) {
            // Which fields came from where (the values are the row's).
            let m = meta(row);
            let fields: Map<String, Json> = filled.keys().filter_map(|k| super::records::field_value(&m, k).map(|v| (k.clone(), v))).collect();
            out.push(event(review, "tier:2".to_string(), at, "", "record.enrich", Some(id), &version, json!({ "fields": fields, "from": filled })));
        }
        if let Some(labels) = c.get("labels").and_then(Json::as_array).filter(|l| !l.is_empty()) {
            out.push(event(review, "tier:2".to_string(), at, "", "labels", Some(id), &version, json!({ "add": labels })));
        }
        for n in json_cell(c, "notes").as_array().into_iter().flatten() {
            out.push(event(review, n["event"].as_str().map(str::to_string).unwrap_or_else(|| "tier:3".to_string()), n["at"].as_i64().unwrap_or(at), n["by"].as_str().unwrap_or(""), "note", Some(id), &version, json!({ "noteId": n["id"], "text": n["text"] })));
        }
        let ft = json_cell(c, "fulltextFile");
        if ft.is_object() {
            out.push(event(review, "tier:3".to_string(), ft["at"].as_i64().unwrap_or(at), "", "fulltext.set", Some(id), &version, json!({ "status": ft["status"], "reason": ft["reason"], "sourceId": ft["sourceId"], "file": ft["file"] })));
        } else if let Some(status) = c.get("fulltext").and_then(Json::as_str) {
            // Marked in v2's own retrieval column.
            let status = match status { "found" => "retrieved", "requested" => "sought", s => s };
            out.push(event(review, "tier:3".to_string(), at, "", "fulltext.set", Some(id), &version, json!({ "status": status })));
        }
        // The AI log column keeps each suggestion whole (with its call); older rows only the cell.
        if let Some(ai) = json_cell(c, "ai").as_object().filter(|_| c.get("aiLog").is_none_or(Json::is_null)) {
            for (stage, s) in ai {
                if let Ok(mut s) = serde_json::from_value::<AiSuggestion>(s.clone()) {
                    let when = s.at;
                    s.at = 0;
                    let mut p = json!(s);
                    p["stage"] = json!(stage);
                    out.push(event(review, "tier:3".to_string(), when, "ai", "ai.suggest", Some(id), &version, p));
                }
            }
        }
        if let Some(flags) = json_cell(c, "flags").as_object() {
            for (stage, when) in flags {
                out.push(event(review, "tier:3".to_string(), when.as_i64().unwrap_or(at), "", "rescreen.flag", None, &version, json!({ "stage": stage, "recordIds": [id] })));
            }
        }
    }
    // Decisions and resolutions, from the audited cells' history.
    let mut seen: HashSet<String> = HashSet::new();
    let mut by_cell: HashMap<(&str, &str, &str, i64), &CellHistoryEntry> = HashMap::new();
    for h in history {
        if let Some(p) = h.person.as_deref() {
            by_cell.insert((h.row_id.as_str(), h.column_id.as_str(), p, h.at), h);
        }
    }
    for h in history {
        let Some(stage) = [Stage::Ta, Stage::Ft].into_iter().find(|s| phase_column(*s).0 == h.column_id) else { continue };
        let (col, note, fin, resolved) = phase_column(stage);
        let _ = (col, fin, resolved);
        let Some(person) = h.person.as_deref() else { continue };
        let Some(value) = history_json(&h.after).and_then(|v| v.as_str().and_then(choice)) else { continue };
        let detail = by_cell.get(&(h.row_id.as_str(), note, person, h.at)).and_then(|n| history_json(&n.after)).unwrap_or(Json::Null);
        let event_id = detail["event"].as_str().map(str::to_string).unwrap_or_else(|| stable_id(&format!("h{}-{}-{person}", h.row_id, h.at)));
        if !seen.insert(event_id.clone()) {
            continue;
        }
        let mut payload = json!({ "stage": stage, "value": value, "reasons": detail["reasons"], "other": detail["other"], "note": detail["note"], "evidence": detail["evidence"], "auto": detail["auto"] });
        if payload["reasons"].is_null() && value == Choice::Exclude && stage == Stage::Ft {
            if let Some(r) = by_cell.get(&(h.row_id.as_str(), "ftReason", person, h.at)).and_then(|n| history_json(&n.after)) {
                payload["reasons"] = json!([r]);
            }
        }
        let v = detail["version"].as_str().unwrap_or(&version).to_string();
        // The decision's own time (a review file's decisions are written in one go).
        let at = detail["at"].as_i64().filter(|a| *a > 0).unwrap_or(h.at);
        out.push(event(review, event_id, at, person, "decision", Some(&h.row_id), &v, strip_nulls(payload)));
    }
    // A decision with the same value as the reviewer's last (a new reason, Other text or note)
    // leaves the decision cell as it was, so only its detail is in history.
    for h in history {
        let Some(stage) = [Stage::Ta, Stage::Ft].into_iter().find(|s| phase_column(*s).1 == h.column_id) else { continue };
        let Some(person) = h.person.as_deref() else { continue };
        let Some(detail) = history_json(&h.after) else { continue };
        let Some(event_id) = detail["event"].as_str().map(str::to_string) else { continue };
        let Some(value) = detail.get("value").and_then(|v| serde_json::from_value::<Choice>(v.clone()).ok()) else { continue };
        if !seen.insert(event_id.clone()) {
            continue;
        }
        let payload = json!({ "stage": stage, "value": value, "reasons": detail["reasons"], "other": detail["other"], "note": detail["note"], "evidence": detail["evidence"], "auto": detail["auto"] });
        let v = detail["version"].as_str().unwrap_or(&version).to_string();
        let at = detail["at"].as_i64().filter(|a| *a > 0).unwrap_or(h.at);
        out.push(event(review, event_id, at, person, "decision", Some(&h.row_id), &v, strip_nulls(payload)));
    }
    let resolved_at: HashSet<(&str, &str, i64)> = history.iter().filter(|h| h.column_id.ends_with("Resolved")).map(|h| (h.row_id.as_str(), h.column_id.as_str(), h.at)).collect();
    // A final written with no person-cell write in the same change is an arbiter's (v2's own
    // resolve); with one, it is the agreement (or the engine's state) written beside it.
    let decided_at: HashSet<(&str, i64)> = history.iter().filter(|h| h.person.is_some()).map(|h| (h.row_id.as_str(), h.at)).collect();
    for h in history {
        let Some(stage) = [Stage::Ta, Stage::Ft].into_iter().find(|s| phase_column(*s).3 == h.column_id || phase_column(*s).2 == h.column_id) else { continue };
        let (_, _, fin, resolved) = phase_column(stage);
        let actor = h.actor.clone().unwrap_or_default();
        if h.column_id == resolved {
            let Some(d) = history_json(&h.after) else { continue };
            let event_id = d["event"].as_str().map(str::to_string).unwrap_or_else(|| stable_id(&format!("r{}-{}", h.row_id, h.at)));
            if seen.insert(event_id.clone()) {
                let v = d["version"].as_str().unwrap_or(&version).to_string();
                let at = d["at"].as_i64().filter(|a| *a > 0).unwrap_or(h.at);
                let actor = d["by"].as_str().map(str::to_string).unwrap_or(actor);
                out.push(event(review, event_id, at, &actor, "resolve", Some(&h.row_id), &v, strip_nulls(json!({ "stage": stage, "value": d["value"], "reasons": d["reasons"], "other": d["other"], "note": d["note"], "auto": d["auto"] }))));
            }
        } else if h.column_id == fin && !resolved_at.contains(&(h.row_id.as_str(), resolved, h.at)) && !decided_at.contains(&(h.row_id.as_str(), h.at)) {
            // v2's own resolve (review.resolve): the arbiter wrote the final directly.
            let Some(value) = history_json(&h.after).and_then(|v| v.as_str().and_then(choice)) else { continue };
            let reason = history.iter().find(|r| r.row_id == h.row_id && r.column_id == "reason" && r.at == h.at).and_then(|r| history_json(&r.after));
            out.push(event(review, stable_id(&format!("r{}-{}", h.row_id, h.at)), h.at, &actor, "resolve", Some(&h.row_id), &version, json!({ "stage": stage, "value": value, "reasons": reason.map(|r| vec![r]).unwrap_or_default() })));
        }
    }
    // Review-level state kept in the spec.
    for p in &x.pilots {
        out.push(event(review, "tier:4".to_string(), p["at"].as_i64().unwrap_or(t0), "", "pilot.set", None, &version, p.clone()));
    }
    for a in &x.assignments {
        out.push(event(review, "tier:4".to_string(), a["at"].as_i64().unwrap_or(t0), a["actor"].as_str().unwrap_or(""), "assign", None, &version, a.clone()));
    }
    for s in &x.strategies {
        let mut p = s.clone();
        let runs = p.as_object_mut().and_then(|m| m.remove("runs"));
        out.push(event(review, "tier:4".to_string(), s["at"].as_i64().unwrap_or(t0), "", "search.set", None, &version, p));
        for run in runs.and_then(|r| r.as_array().cloned()).unwrap_or_default() {
            let mut r = run.clone();
            r["id"] = s["id"].clone();
            out.push(event(review, "tier:4".to_string(), run["at"].as_i64().unwrap_or(t0), "", "search.ran", None, &version, r));
        }
    }
    for a in &x.analyses {
        out.push(event(review, "tier:4".to_string(), a["at"].as_i64().unwrap_or(t0), "", "analysis.set", None, &version, a.clone()));
    }
    out.extend(journal.iter().cloned());
    out
}

fn strip_nulls(mut v: Json) -> Json {
    if let Some(m) = v.as_object_mut() {
        m.retain(|_, x| !x.is_null());
    }
    v
}

// ── Mirror ──────────────────────────────────────────────────────────────────────────────

/// The spec's share of a state: name, archive, team, protocol and its versions, imports,
/// pilots, assignments, saved searches and analyses, duplicate pairs.
pub fn mirror_spec(state: &State, spec: &mut ReviewSpec) {
    spec.title = state.info.name.clone();
    let x = &mut spec.extra;
    x.archived = state.info.archived;
    if x.created_by.is_empty() {
        x.created_by = state.info.created_by.clone();
    }
    x.updated_at = state.info.updated_at;
    spec.team = state.team.iter().map(person).collect();
    let kind = spec.protocol.kind.clone();
    spec.protocol = v2_protocol(&state.protocol, &kind);
    x.versions = state.versions.iter().map(|v| json!({ "id": v.id, "number": v.number, "at": v.at, "actor": v.actor, "note": v.note, "protocol": v.protocol })).collect();
    x.aliases = state.aliases.clone();
    let before: HashMap<String, Search> = spec.searches.iter().map(|s| (s.id.clone(), s.clone())).collect();
    spec.searches = state
        .batches
        .iter()
        .map(|b| {
            let mut s = search(b, before.get(&b.id));
            s.removed = state.removed_batches.contains(&b.id);
            s
        })
        .collect();
    x.pairs = state.candidates.iter().map(|p| json!({ "a": p.a, "b": p.b, "score": p.score, "reason": p.reason })).collect();
    x.pilots = state.pilots.iter().map(|p| json!(p)).collect::<Vec<_>>();
    x.assignments = state.assignments.iter().flatten().map(|a| json!(a)).collect();
    x.strategies = state.searches.clone();
    x.analyses = state.analyses.clone();
}

/// Ops to bring the records database to the state, for the records named (all when None).
pub fn mirror_records(state: &State, rows: &[SnapshotRow], only: Option<&HashSet<String>>) -> Vec<DatabaseOp> {
    let by_id: HashMap<&str, &SnapshotRow> = rows.iter().map(|r| (r.id.as_str(), r)).collect();
    let mut ops = Vec::new();
    for r in &state.records {
        if only.is_some_and(|o| !o.contains(&r.id)) {
            continue;
        }
        if let Some(row) = by_id.get(r.id.as_str()) {
            ops.extend(record_ops(row, &record_cells(state, r)));
        }
    }
    ops
}

/// Rows for records an event added (`records.add`), in the given batch.
pub fn new_rows(records: &[RecordMeta], batch: &str, last: &mut Option<String>) -> Result<Vec<DatabaseOp>, String> {
    let mut ops = Vec::new();
    for m in records {
        let mut cells = meta_cells(m);
        cells.retain(|_, v| !v.is_null());
        cells.insert("found".into(), json!([batch]));
        cells.insert("stage".into(), json!("screening"));
        ops.push(DatabaseOp::AddRow { row_id: Some(m.id.clone()), rank: dbs::next_rank(last)?, subject: m.source_id.as_ref().map(|s| ItemRef::new("source", s, None)), cells, body: String::new(), parent_id: None });
    }
    Ok(ops)
}

/// Kinds whose facts live in the spec or the records database (everything else is journal).
pub const MIRRORED: &[&str] = &[
    "review.create", "review.rename", "review.archive", "protocol.set", "criteria.alias", "team.set", "batch.add", "batch.remove", "batch.set", "batch.classify",
    "records.add", "dedup.candidates", "dedup.set", "decision", "resolve", "note", "labels", "fulltext.set", "assign", "pilot.set", "rescreen.flag", "ai.suggest",
    "record.remove", "record.origin", "record.edit", "record.enrich", "study.link", "search.set", "search.ran", "analysis.set",
    // In the review's GRADE database (grade_db.rs).
    "grade.set", "grade.order",
    // In the forms' extraction databases (form_db.rs).
    "extract.value", "extract.final", "extract.complete",
    // In the risk-of-bias databases, the records database and the spec (rob_db.rs).
    "rob.tool", "rob.setup", "rob.study", "rob.answer", "rob.evidence", "rob.complete", "rob.final",
    // In the records database's audited log columns (`RECORD_LOGS`).
    "decision.retract", "contact.log", "link.field", "link.reject", "link.op", "highlight.set",
];

/// Facts about one record kept in its row: each kind's events in an audited column whose
/// history is every event, projected back whole (the cell shows the latest).
pub const RECORD_LOGS: &[(&str, &str)] = &[
    ("decision.retract", "retractions"),
    ("contact.log", "contacts"),
    ("link.field", "libraryLink"),
    ("link.reject", "libraryLink"),
    ("link.op", "libraryLink"),
    ("highlight.set", "highlights"),
    ("ai.suggest", "aiLog"),
];

/// Writes the record logs' events to their rows; answers those with no row to hold them.
fn record_logs(dbs: &dyn Databases, records: &str, events: &[Event]) -> Result<Vec<Event>, String> {
    let mut unplaced = Vec::new();
    let mut w = super::form_db::Writer::default();
    let mut rows: HashMap<String, SnapshotRow> = HashMap::new();
    for e in events {
        let Some((_, col)) = RECORD_LOGS.iter().find(|(k, _)| *k == e.kind) else { continue };
        let Some(id) = e.record_id.clone() else {
            unplaced.push(e.clone());
            continue;
        };
        if !rows.contains_key(&id) {
            match dbs.row(records, &id) {
                Ok(r) => {
                    rows.insert(id.clone(), super::form_db::snapshot(&r.id, None, None, r.cells, r.rank));
                }
                Err(_) => {
                    unplaced.push(e.clone());
                    continue;
                }
            }
        }
        w.put(&rows[&id], col, None, e);
    }
    if !w.ops.is_empty() {
        dbs.apply(records, &w.ops, None)?;
    }
    Ok(unplaced)
}

/// The record logs' events in the records database's history.
pub fn project_record_logs(review: &str, history: &[CellHistoryEntry]) -> Vec<Event> {
    super::form_db::events_in(review, history, |c| RECORD_LOGS.iter().any(|(_, col)| *col == c))
}

/// Whether an event stays in the journal: kinds that only the journal holds.
pub fn journaled(kind: &str) -> bool {
    !MIRRORED.contains(&kind)
}

/// Applies events to v2: the records they add, the cells and spec they change.
pub fn apply(dbs: &dyn Databases, spec: &mut ReviewSpec, state: &State, events: &[Event]) -> Result<Vec<Event>, String> {
    let records = spec.databases.records.clone();
    // Labels the events use become options first (a multi-select holds only its options).
    let mut labels: Vec<String> = state.protocol.labels.clone();
    for r in &state.records {
        for l in &r.labels {
            if !labels.contains(l) {
                labels.push(l.clone());
            }
        }
    }
    let mut protocol = state.protocol.clone();
    protocol.labels = labels;
    let mut mirrored = state.clone();
    mirrored.protocol = protocol;
    mirror_spec(&mirrored, spec);
    // The protocol's own labels stay as the protocol says; the options are the union.
    if let Some(p) = spec.protocol.more.get_mut("labels") {
        *p = json!(state.protocol.labels);
    }
    let mut union: Vec<String> = state.protocol.labels.clone();
    for r in &state.records {
        for l in &r.labels {
            if !union.contains(l) {
                union.push(l.clone());
            }
        }
    }
    spec.protocol.more.insert("labelOptions".into(), json!(union));
    crate::records::sync_schema(dbs, spec)?;
    // Most writes touch a few records: read only those rows.
    let whole = events.iter().any(|e| matches!(e.kind.as_str(), "records.add" | "batch.remove" | "pilot.set" | "assign" | "protocol.set" | "team.set" | "dedup.set" | "merge"));
    let mut rows = if whole {
        dbs.rows(&records)?
    } else {
        let mut ids: Vec<String> = events.iter().filter_map(|e| e.record_id.clone()).collect();
        for e in events {
            ids.extend(e.payload.get("recordIds").and_then(Json::as_array).into_iter().flatten().filter_map(Json::as_str).map(str::to_string));
        }
        ids.sort();
        ids.dedup();
        let mut out = Vec::new();
        for id in ids {
            if let Ok(row) = dbs.row(&records, &id) {
                out.push(SnapshotRow { id: row.id, parent_id: row.parent_id, child_count: 0, child_done: 0, depth: 0, context: false, rank: row.rank, subject: row.subject, cells: row.cells, revision: row.revision, created_at: row.created_at, updated_at: row.updated_at });
            }
        }
        out
    };
    let mut last = dbs::last_rank(&rows);
    let mut add = Vec::new();
    let mut edits = Vec::new();
    let mut touched: HashSet<String> = HashSet::new();
    for e in events {
        if let Some(r) = &e.record_id {
            touched.insert(r.clone());
        }
        for key in ["recordIds"] {
            for id in e.payload.get(key).and_then(Json::as_array).into_iter().flatten().filter_map(Json::as_str) {
                touched.insert(id.to_string());
            }
        }
        match e.kind.as_str() {
            "records.add" => {
                let batch = e.payload["batchId"].as_str().unwrap_or("");
                let metas: Vec<RecordMeta> = e.payload["records"].as_array().into_iter().flatten().filter_map(|m| serde_json::from_value(m.clone()).ok()).collect();
                let have: HashSet<&str> = rows.iter().map(|r| r.id.as_str()).collect();
                let fresh: Vec<RecordMeta> = metas.into_iter().filter(|m| !have.contains(m.id.as_str())).collect();
                touched.extend(fresh.iter().map(|m| m.id.clone()));
                add.extend(new_rows(&fresh, batch, &mut last)?);
            }
            "record.edit" | "record.enrich" => {
                let (Some(id), Some(fields)) = (e.record_id.as_deref(), e.payload.get("fields").and_then(Json::as_object)) else { continue };
                if let Some(row) = rows.iter().find(|r| r.id == id) {
                    let mut m = meta(row);
                    super::records::apply_fields(&mut m, fields);
                    let cells = meta_cells(&m);
                    for (k, v) in cells {
                        if row.cells.get(&k).cloned().unwrap_or(Json::Null) != v {
                            edits.push(set(id, &k, v));
                        }
                    }
                }
            }
            "dedup.set" => {
                for k in ["duplicateOf", "distinctFrom"] {
                    if let Some(o) = e.payload[k].as_str() {
                        touched.insert(o.to_string());
                    }
                }
            }
            "batch.remove" | "pilot.set" | "assign" | "protocol.set" | "team.set" => touched.extend(state.records.iter().map(|r| r.id.clone())),
            "decision.retract" => {}
            _ => {}
        }
    }
    if !add.is_empty() {
        dbs.apply(&records, &add, None)?;
        rows = dbs.rows(&records)?;
    }
    if !edits.is_empty() {
        dbs.apply(&records, &edits, None)?;
        let fresh: HashMap<String, Map<String, Json>> = rows.iter().filter_map(|r| dbs.row(&records, &r.id).ok().map(|x| (x.id, x.cells))).collect();
        for r in rows.iter_mut() {
            if let Some(c) = fresh.get(&r.id) {
                r.cells = c.clone();
            }
        }
    }
    // Duplicates of records that changed may change with them.
    for r in &state.records {
        if r.dup_of.as_ref().is_some_and(|d| touched.contains(d)) {
            touched.insert(r.id.clone());
        }
    }
    let actor = events.iter().map(|e| e.actor.as_str()).find(|a| !a.is_empty() && *a != "system" && *a != "rules");
    let ops = mirror_records(state, &rows, Some(&touched));
    if !ops.is_empty() {
        dbs.apply(&records, &ops, actor)?;
    }
    if events.iter().any(|e| e.kind.starts_with("grade.")) {
        super::grade_db::mirror(dbs, spec, state)?;
    }
    // Events with no database to hold them (a form or tool the review never had) stay in the
    // journal.
    let mut unplaced = record_logs(dbs, &records, events)?;
    unplaced.extend(super::form_db::mirror(dbs, spec, state, events)?);
    unplaced.extend(super::rob_db::mirror(dbs, spec, state, events)?);
    let unplaced: HashSet<String> = unplaced.into_iter().map(|e| e.id).collect();
    Ok(events.iter().filter(|e| journaled(&e.kind) || unplaced.contains(&e.id)).cloned().collect())
}

/// Folders and files used by the ported features (unchanged): the review's own full texts.
pub fn files_dir(workspace: &std::path::Path, review: &str) -> std::path::PathBuf {
    workspace.join(".key").join("reviews").join(review).join("files")
}

#[allow(dead_code)]
fn unused(_: Assignment, _: Pilot, _: FileRef) {}
