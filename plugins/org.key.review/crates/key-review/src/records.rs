//! The records database: candidate records from searches, deduplicated with the library's
//! detector, screened by each reviewer in blind person cells, resolved on agreement or by an
//! arbiter, and bound to a library source once included (docs/program/review-v2.md §1.2).
use crate::dbs::{self, Databases, column, options, set};
use crate::spec::{ReviewSpec, Search};
use key_store::databases::{DatabaseOp, Schema, SnapshotRow, person_cell_state, set_person_entry, PersonCellState};
use key_store::duplicates::{MatchKind, Work, WorkIndex};
use key_store::{Creator, ItemRef, SourceInput};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json, json};

pub const STAGES: &[(&str, &str)] = &[
    ("identified", "Identified"),
    ("duplicate", "Duplicate"),
    ("screening", "Title and abstract"),
    ("fulltext", "Full text"),
    ("included", "Included"),
    ("excluded", "Excluded"),
];
pub const DECISIONS: &[(&str, &str)] = &[("in", "Include"), ("out", "Exclude"), ("maybe", "Maybe")];
pub const RETRIEVAL: &[(&str, &str)] = &[("found", "Found"), ("requested", "Requested"), ("notRetrieved", "Not retrieved")];
/// Exclusion reasons when the protocol names none (PRISMA's usual ones).
pub const DEFAULT_REASONS: &[(&str, &str)] = &[
    ("population", "Wrong population"),
    ("intervention", "Wrong intervention or exposure"),
    ("comparator", "Wrong comparator"),
    ("outcome", "Wrong outcome"),
    ("design", "Wrong study design"),
    ("publication", "Wrong publication type"),
    ("language", "Language"),
];

/// Screening phases: title/abstract and full text, each a person cell and a final.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    Tiab,
    Ft,
}

impl Phase {
    pub fn column(self) -> &'static str {
        match self {
            Phase::Tiab => "tiab",
            Phase::Ft => "ft",
        }
    }
    pub fn final_column(self) -> &'static str {
        match self {
            Phase::Tiab => "tiabFinal",
            Phase::Ft => "ftFinal",
        }
    }
    /// The stage a record must be in to be screened in this phase.
    fn stage(self) -> &'static str {
        match self {
            Phase::Tiab => "screening",
            Phase::Ft => "fulltext",
        }
    }
    /// Where an agreed decision moves the record.
    fn next(self, decision: &str) -> &'static str {
        match (self, decision) {
            (_, "out") => "excluded",
            (Phase::Tiab, _) => "fulltext",
            (Phase::Ft, "in") => "included",
            (Phase::Ft, _) => "fulltext",
        }
    }
}

pub fn reasons(spec: &ReviewSpec) -> Json {
    let named: Vec<(&str, &str)> = spec.exclusion_reasons().iter().map(|c| (c.id.as_str(), c.label.as_str())).collect();
    options(if named.is_empty() { DEFAULT_REASONS } else { &named })
}

fn person_config(spec: &ReviewSpec, choices: Json) -> Json {
    json!({ "options": choices, "blind": spec.protocol.blind, "required": spec.protocol.reviewers_per_record.max(1), "revealTo": spec.arbiters(), "audit": true })
}

/// Per-reviewer screening detail: `{reasons, other, note, evidence, version, auto}`.
fn note_config(spec: &ReviewSpec) -> Json {
    json!({ "blind": spec.protocol.blind, "required": 1, "revealTo": spec.arbiters(), "audit": true })
}

/// The protocol's labels as options.
pub fn labels(spec: &ReviewSpec) -> Json {
    let labels: Vec<String> = spec.protocol.more.get("labelOptions").or_else(|| spec.protocol.more.get("labels")).and_then(|l| serde_json::from_value(l.clone()).ok()).unwrap_or_default();
    Json::Array(labels.iter().map(|l| json!({ "id": l, "label": l })).collect())
}

/// The records database's columns and views for a review.
pub fn schema(spec: &ReviewSpec) -> Schema {
    let found = options(&spec.searches.iter().map(|s| (s.id.as_str(), s.label.as_str())).collect::<Vec<_>>());
    let columns = vec![
        column("title", "Title", "title", json!({})),
        column("authors", "Authors", "text", json!({})),
        column("year", "Year", "number", json!({})),
        column("venue", "Venue", "text", json!({})),
        column("doi", "DOI", "url", json!({})),
        column("abstract", "Abstract", "text", json!({})),
        column("keywords", "Keywords", "text", json!({})),
        column("ids", "Identifiers", "text", json!({})),
        column("found", "Found by", "multiSelect", json!({ "options": found })),
        column("stage", "Stage", "select", json!({ "options": options(STAGES) })),
        column("tiab", "Title/abstract decisions", "personCell", person_config(spec, options(DECISIONS))),
        column("tiabFinal", "Title/abstract", "select", json!({ "options": options(DECISIONS), "audit": true })),
        column("ft", "Full-text decisions", "personCell", person_config(spec, options(DECISIONS))),
        column("ftReason", "Reasons given", "personCell", person_config(spec, reasons(spec))),
        column("ftFinal", "Full text", "select", json!({ "options": options(DECISIONS), "audit": true })),
        column("reason", "Exclusion reason", "select", json!({ "options": reasons(spec), "audit": true })),
        column("fulltext", "Retrieval", "select", json!({ "options": options(RETRIEVAL) })),
        column("duplicateOf", "Duplicate of", "text", json!({})),
        // More of the record's description (records files and exports carry them).
        column("volume", "Volume", "text", json!({})),
        column("issue", "Issue", "text", json!({})),
        column("pages", "Pages", "text", json!({})),
        column("url", "URL", "url", json!({})),
        column("itemType", "Type", "text", json!({})),
        column("language", "Language", "text", json!({})),
        column("extra", "More details", "text", json!({ "json": true })),
        // Screening beyond the decision: each reviewer's reasons, note and evidence; the
        // arbiter's resolution; labels, notes, flags to screen again, removal, provenance.
        column("tiabNote", "Title/abstract notes", "personCell", note_config(spec)),
        column("ftNote", "Full-text notes", "personCell", note_config(spec)),
        column("tiabResolved", "Title/abstract resolution", "text", json!({ "json": true, "audit": true })),
        column("ftResolved", "Full-text resolution", "text", json!({ "json": true, "audit": true })),
        column("reasons", "Exclusion reasons", "multiSelect", json!({ "options": reasons(spec), "audit": true })),
        column("labels", "Labels", "multiSelect", json!({ "options": labels(spec) })),
        column("notes", "Notes", "text", json!({ "json": true, "audit": true })),
        column("flags", "Screen again", "text", json!({ "json": true })),
        column("removed", "Removed", "text", json!({ "audit": true })),
        column("studyOf", "Report of", "text", json!({})),
        column("origin", "Origin", "text", json!({ "json": true })),
        column("dup", "Duplicate check", "text", json!({ "json": true })),
        column("filled", "Filled from", "text", json!({ "json": true })),
        column("fulltextFile", "Full-text file", "text", json!({ "json": true })),
        column("fulltextStatus", "Full-text status", "text", json!({ "audit": true })),
        column("fulltextReason", "Not retrieved because", "text", json!({})),
        column("ai", "AI suggestions", "text", json!({ "json": true })),
        // The study's risk-of-bias plan (tool, results), each change as made (port/rob_db.rs).
        column("robPlan", "Risk-of-bias plan", "text", json!({ "json": true, "audit": true })),
        // Facts about the record kept as logs (port/bridge.rs RECORD_LOGS): taken-back
        // decisions, contacts with its authors, its library link's choices and operations, the
        // highlights on its review-only full text. Each change is in the column's history.
        column("retractions", "Decisions taken back", "text", json!({ "json": true, "audit": true })),
        column("contacts", "Author contacts", "text", json!({ "json": true, "audit": true })),
        column("libraryLink", "Library link", "text", json!({ "json": true, "audit": true })),
        column("highlights", "Highlights", "text", json!({ "json": true, "audit": true })),
        column("aiLog", "AI suggestions as made", "text", json!({ "json": true, "audit": true })),
    ];
    let shown = |ids: &[&str]| Json::Array(ids.iter().map(|id| json!({ "id": id, "width": if *id == "title" { 320 } else { 140 }, "hidden": false, "pinned": *id == "title" })).collect());
    let views = vec![
        json!({ "id": "screening", "name": "Screening", "layout": "board", "group": "stage", "sorts": [],
                "filter": { "kind": "condition", "column": "stage", "op": "isNot", "value": "duplicate" },
                "columns": shown(&["title", "authors", "year", "venue", "tiab", "ft"]) }),
        json!({ "id": "conflicts", "name": "Conflicts", "layout": "table", "group": null, "sorts": [],
                "filter": { "kind": "any", "filters": [
                    { "kind": "condition", "column": "tiab", "op": "conflict", "value": null },
                    { "kind": "condition", "column": "ft", "op": "conflict", "value": null } ] },
                "columns": shown(&["title", "stage", "tiab", "ft", "ftReason"]) }),
        json!({ "id": "overview", "name": "Overview", "layout": "table", "group": null, "sorts": [], "filter": null,
                "columns": shown(&["title", "authors", "year", "venue", "doi", "found", "stage", "tiabFinal", "ftFinal", "reason", "fulltext"]) }),
        json!({ "id": "included", "name": "Included", "layout": "table", "group": null, "sorts": [],
                "filter": { "kind": "condition", "column": "stage", "op": "is", "value": "included" },
                "columns": shown(&["title", "authors", "year", "venue", "doi", "fulltext"]) }),
    ];
    Schema { columns, title_column: "title".into(), done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None, views }
}

/// Columns whose config follows the spec (team, reasons, searches, labels).
const FOLLOWS_SPEC: &[&str] = &["found", "tiab", "ft", "ftReason", "reason", "reasons", "labels", "tiabNote", "ftNote"];

/// Columns whose config follows the spec (team, reasons, searches): rewritten when it changes;
/// columns the database lacks are added and the review's views' filters brought up to date.
pub fn sync_schema(dbs: &dyn Databases, spec: &ReviewSpec) -> Result<(), String> {
    let wanted = schema(spec);
    let current = dbs.schema(&spec.databases.records)?;
    let mut ops: Vec<DatabaseOp> = Vec::new();
    for w in wanted.columns {
        match current.columns.iter().find(|c| c.id == w.id) {
            // Columns added since the database was made.
            None => ops.push(DatabaseOp::AddColumn { column: w, index: None }),
            Some(c) if c.config != w.config && FOLLOWS_SPEC.contains(&w.id.as_str()) => ops.push(DatabaseOp::UpdateColumn { column: w }),
            Some(_) => {}
        }
    }
    // The review's own views, as they now read (the user's own views stay).
    for view in wanted.views {
        if let Some(have) = current.views.iter().find(|v| v["id"] == view["id"]) {
            if have["filter"] != view["filter"] {
                let mut next = have.clone();
                next["filter"] = view["filter"].clone();
                ops.push(DatabaseOp::UpdateView { view: next });
            }
        }
    }
    if !ops.is_empty() {
        dbs.apply(&spec.databases.records, &ops, None)?;
    }
    Ok(())
}

/// A record to add: from a literature run's results, a records file or the library.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Candidate {
    pub title: String,
    pub authors: Vec<String>,
    pub year: Option<i64>,
    pub venue: String,
    pub doi: String,
    #[serde(rename = "abstract")]
    pub abstract_text: String,
    pub keywords: Vec<String>,
    /// Identifiers by kind (pmid, pmcid, arxiv, openalex …).
    pub ids: Map<String, Json>,
    pub item_type: String,
    /// Its web page (the publisher's), where a full text is looked for.
    pub url: String,
    /// The library source it is or matches.
    pub library_id: Option<String>,
}

impl Candidate {
    /// A literature run's result record (web search's result shape).
    pub fn from_run(record: &Json) -> Candidate {
        let s = |k: &str| record.get(k).and_then(Json::as_str).unwrap_or("").to_string();
        let mut ids = record.get("ids").and_then(Json::as_object).cloned().unwrap_or_default();
        if let (Some(provider), Some(id)) = (record.get("provider").and_then(Json::as_str), record.get("providerId").and_then(Json::as_str)) {
            ids.entry(provider.to_string()).or_insert_with(|| json!(id));
        }
        Candidate {
            title: s("title"),
            authors: record.get("authors").and_then(Json::as_array).map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_string).or_else(|| v.get("name").and_then(Json::as_str).map(str::to_string))).collect()).unwrap_or_default(),
            year: record.get("year").and_then(Json::as_i64),
            venue: s("venue"),
            doi: s("doi"),
            abstract_text: s("abstract"),
            keywords: record.get("keywords").and_then(Json::as_array).map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_string)).collect()).unwrap_or_default(),
            ids,
            item_type: record.get("recordType").or_else(|| record.get("kind")).and_then(Json::as_str).unwrap_or("").to_string(),
            url: s("url"),
            library_id: record.get("inLibrary").and_then(Json::as_str).map(str::to_string),
        }
    }

    fn doi_bare(&self) -> Option<String> {
        let d = self.doi.trim().trim_start_matches("https://doi.org/").trim_start_matches("http://dx.doi.org/").trim_start_matches("doi:").to_lowercase();
        (!d.is_empty()).then_some(d)
    }

    pub fn work(&self) -> Work {
        let id = |k: &str| self.ids.get(k).and_then(Json::as_str).map(str::to_string);
        let creators: Vec<Creator> = self.authors.iter().map(|a| author(a)).collect();
        Work {
            title: Some(self.title.clone()).filter(|t| !t.is_empty()),
            year: self.year,
            doi: self.doi_bare(),
            pmid: id("pmid"),
            pmcid: id("pmcid"),
            arxiv_id: id("arxiv"),
            container_title: Some(self.venue.clone()).filter(|v| !v.is_empty()),
            first_author: creators.first().and_then(|c| c.family.clone()),
            creators,
            ..Default::default()
        }
    }

    fn cells(&self, search: &str) -> Map<String, Json> {
        let mut cells = Map::new();
        cells.insert("title".into(), json!(if self.title.is_empty() { "Untitled record" } else { &self.title }));
        let mut put = |k: &str, v: &str| {
            if !v.is_empty() {
                cells.insert(k.into(), json!(v));
            }
        };
        put("authors", &self.authors.join("; "));
        put("venue", &self.venue);
        put("abstract", &self.abstract_text);
        put("keywords", &self.keywords.join("; "));
        put("itemType", &self.item_type);
        put("url", &self.url);
        if let Some(doi) = self.doi_bare() {
            cells.insert("doi".into(), json!(format!("https://doi.org/{doi}")));
        }
        if !self.ids.is_empty() {
            cells.insert("ids".into(), json!(Json::Object(self.ids.clone()).to_string()));
        }
        if let Some(year) = self.year {
            cells.insert("year".into(), json!(year));
        }
        cells.insert("found".into(), json!([search]));
        cells
    }

    /// Reads a row back (to match duplicates and to make a library source).
    pub fn from_row(cells: &Map<String, Json>) -> Candidate {
        let t = |k: &str| dbs::text(cells, k);
        Candidate {
            title: t("title"),
            authors: t("authors").split("; ").filter(|a| !a.is_empty()).map(str::to_string).collect(),
            year: cells.get("year").and_then(Json::as_f64).map(|y| y as i64),
            venue: t("venue"),
            doi: t("doi"),
            abstract_text: t("abstract"),
            keywords: t("keywords").split("; ").filter(|a| !a.is_empty()).map(str::to_string).collect(),
            ids: serde_json::from_str(&t("ids")).unwrap_or_default(),
            item_type: t("itemType"),
            url: t("url"),
            ..Default::default()
        }
    }
}

/// "Family, Given" or "Given Family" as a creator.
fn author(name: &str) -> Creator {
    let name = name.trim();
    let (family, given) = match name.split_once(',') {
        Some((f, g)) => (f.trim().to_string(), Some(g.trim().to_string()).filter(|g| !g.is_empty())),
        None => match name.rsplit_once(' ') {
            Some((g, f)) => (f.to_string(), Some(g.to_string())),
            None => (name.to_string(), None),
        },
    };
    Creator { family: Some(family), given, literal: None, role: "author".into(), person_id: None }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub search: String,
    pub found: usize,
    pub added: usize,
    /// Folded into a record the review already had (or one earlier in this batch).
    pub duplicates: usize,
    /// Matched to a library source (the row is bound to it).
    pub in_library: usize,
}

/// Creates the review's records database.
pub fn create(dbs: &dyn Databases, spec: &mut ReviewSpec) -> Result<(), String> {
    spec.databases.records = dbs.create(&format!("{} · Records", spec.title), &schema(spec))?;
    Ok(())
}

/// Adds a search's records: every record is a row (PRISMA counts identification per search);
/// duplicates of earlier rows are marked so and point at the row they duplicate, which gains
/// this search in its "found by"; matches in the library bind the row to the source.
pub fn add(dbs: &dyn Databases, spec: &mut ReviewSpec, mut search: Search, candidates: &[Candidate]) -> Result<ImportReport, String> {
    if search.id.is_empty() {
        search.id = format!("s{}", spec.searches.len() + 1);
    }
    if search.label.is_empty() {
        search.label = format!("Search {}", spec.searches.len() + 1);
    }
    search.found = candidates.len();
    spec.searches.push(search.clone());
    sync_schema(dbs, spec)?;
    let records = spec.databases.records.clone();
    let rows = dbs.rows(&records)?;
    let mut index = WorkIndex::default();
    let mut found_by: std::collections::HashMap<String, Vec<Json>> = std::collections::HashMap::new();
    for row in rows.iter().filter(|r| dbs::text(&r.cells, "stage") != "duplicate") {
        index.add(&row.id, &Candidate::from_row(&row.cells).work());
        found_by.insert(row.id.clone(), row.cells.get("found").and_then(Json::as_array).cloned().unwrap_or_default());
    }
    let mut bound: std::collections::HashSet<String> = rows.iter().filter_map(|r| r.subject.as_ref().map(|s| s.id.clone())).collect();
    let works: Vec<Work> = candidates.iter().map(Candidate::work).collect();
    let in_library = dbs.store().find_duplicates_for(&works)?;
    let mut last = dbs::last_rank(&rows);
    let mut ops = Vec::new();
    let mut report = ImportReport { search: search.id.clone(), found: candidates.len(), ..Default::default() };
    for (i, candidate) in candidates.iter().enumerate() {
        let work = &works[i];
        let id = key_store::new_id();
        let mut cells = candidate.cells(&search.id);
        let duplicate = index.find(work).into_iter().find(|m| matches!(m.kind, MatchKind::Exact | MatchKind::Likely));
        let mut subject = None;
        if let Some(of) = duplicate {
            cells.insert("stage".into(), json!("duplicate"));
            cells.insert("duplicateOf".into(), json!(of.source_id));
            let seen = found_by.entry(of.source_id.clone()).or_default();
            if !seen.contains(&json!(search.id)) {
                seen.push(json!(search.id));
                ops.push(set(&of.source_id, "found", Json::Array(seen.clone())));
            }
            report.duplicates += 1;
        } else {
            cells.insert("stage".into(), json!("screening"));
            let library = candidate.library_id.clone().or_else(|| in_library[i].iter().find(|m| m.kind == MatchKind::Exact).map(|m| m.source_id.clone()));
            if let Some(source) = library.filter(|s| bound.insert(s.clone())) {
                subject = Some(ItemRef::new("source", &source, None));
                report.in_library += 1;
            }
            index.add(&id, work);
            found_by.insert(id.clone(), vec![json!(search.id)]);
            report.added += 1;
        }
        ops.push(DatabaseOp::AddRow { row_id: Some(id), rank: dbs::next_rank(&mut last)?, subject, cells, body: String::new(), parent_id: None });
    }
    // Survivors' "found by" edits must follow the rows they name when both are in this batch.
    ops.sort_by_key(|op| matches!(op, DatabaseOp::SetCell { .. }));
    dbs.apply(&records, &ops, None)?;
    if let Some(s) = spec.searches.last_mut() {
        s.added = report.added;
    }
    Ok(report)
}

/// The outcome of one decision.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Decided {
    pub row_id: String,
    pub phase: Phase,
    /// `empty`, `pending`, `agree` or `conflict`.
    pub state: String,
    pub final_decision: Option<String>,
    pub stage: String,
}

fn stage_of(row: &key_store::databases::DatabaseRow) -> String {
    dbs::text(&row.cells, "stage")
}

/// One reviewer's decision (null withdraws it). On agreement of the required number of
/// reviewers the final decision is written and the record moves on; a disagreement is a
/// conflict for an arbiter. The reviewer's write is audited under their name.
pub fn decide(dbs: &dyn Databases, spec: &ReviewSpec, row_id: &str, person: &str, phase: Phase, decision: Option<&str>, reason: Option<&str>) -> Result<Decided, String> {
    spec.person(person)?;
    if let Some(d) = decision {
        if !DECISIONS.iter().any(|(id, _)| *id == d) {
            return Err(format!("Unknown decision {d}"));
        }
    }
    let records = &spec.databases.records;
    let row = dbs.row(records, row_id)?;
    let stage = stage_of(&row);
    // Decisions are open while the record is in the phase; once settled, an arbiter changes it.
    if stage != phase.stage() {
        return Err(format!("This record is at {stage}, not {}", phase.stage()));
    }
    let value = decision.map(Json::from).unwrap_or(Json::Null);
    let mut ops = vec![DatabaseOp::SetPersonCell { row_id: row_id.into(), column_id: phase.column().into(), person: person.into(), value: value.clone() }];
    let after = set_person_entry(row.cells.get(phase.column()), person, &value);
    let mut reasons_after = row.cells.get("ftReason").cloned().unwrap_or(Json::Null);
    if phase == Phase::Ft {
        let reason_value = match (decision, reason) {
            (Some("out"), Some(r)) => json!(r),
            _ => Json::Null,
        };
        reasons_after = set_person_entry(row.cells.get("ftReason"), person, &reason_value);
        ops.push(DatabaseOp::SetPersonCell { row_id: row_id.into(), column_id: "ftReason".into(), person: person.into(), value: reason_value });
    }
    let required = spec.protocol.reviewers_per_record.max(1);
    let state = person_cell_state(&after, required);
    let mut final_decision = None;
    let mut next_stage = phase.stage().to_string();
    if state == PersonCellState::Agree {
        let agreed = key_store::databases::person_entries(&after)[0].1.as_str().unwrap_or("").to_string();
        next_stage = phase.next(&agreed).into();
        ops.push(set(row_id, phase.final_column(), json!(agreed)));
        if phase == Phase::Ft && agreed == "out" {
            let given: Vec<&Json> = key_store::databases::person_entries(&reasons_after).into_iter().map(|(_, v)| v).collect();
            let agreed_reason = given.first().filter(|first| given.iter().all(|g| g == *first)).map(|v| (*v).clone());
            ops.push(set(row_id, "reason", agreed_reason.unwrap_or(Json::Null)));
        }
        final_decision = Some(agreed);
    }
    if next_stage != stage {
        ops.push(set(row_id, "stage", json!(next_stage)));
    }
    dbs.apply(records, &ops, Some(person))?;
    Ok(Decided { row_id: row_id.into(), phase, state: state.as_str().into(), final_decision, stage: next_stage })
}

/// An arbiter's (or the lead's) final decision on a record, with the reason for an exclusion.
pub fn resolve(dbs: &dyn Databases, spec: &ReviewSpec, row_id: &str, person: &str, phase: Phase, decision: &str, reason: Option<&str>) -> Result<Decided, String> {
    if !spec.arbiters().iter().any(|p| p == person) {
        return Err("Only the lead or an arbiter resolves decisions".into());
    }
    if !DECISIONS.iter().any(|(id, _)| *id == decision) {
        return Err(format!("Unknown decision {decision}"));
    }
    if phase == Phase::Ft && decision == "out" && reason.is_none_or(str::is_empty) {
        return Err("A full-text exclusion needs a reason".into());
    }
    let records = &spec.databases.records;
    let row = dbs.row(records, row_id)?;
    let next = phase.next(decision);
    let mut ops = vec![set(row_id, phase.final_column(), json!(decision)), set(row_id, "stage", json!(next))];
    if phase == Phase::Ft {
        ops.push(set(row_id, "reason", reason.filter(|_| decision == "out").map(Json::from).unwrap_or(Json::Null)));
    }
    dbs.apply(records, &ops, Some(person))?;
    let state = person_cell_state(row.cells.get(phase.column()).unwrap_or(&Json::Null), spec.protocol.reviewers_per_record);
    Ok(Decided { row_id: row_id.into(), phase, state: state.as_str().into(), final_decision: Some(decision.into()), stage: next.into() })
}

/// Records whose reviewers disagree and have no final yet, for an arbiter.
pub fn conflicts(dbs: &dyn Databases, spec: &ReviewSpec, person: &str) -> Result<Vec<SnapshotRow>, String> {
    if !spec.arbiters().iter().any(|p| p == person) {
        return Err("Only the lead or an arbiter sees conflicts".into());
    }
    let required = spec.protocol.reviewers_per_record;
    Ok(dbs.rows(&spec.databases.records)?
        .into_iter()
        .filter(|r| {
            [Phase::Tiab, Phase::Ft].iter().any(|p| {
                r.cells.get(p.final_column()).is_none_or(Json::is_null) && person_cell_state(r.cells.get(p.column()).unwrap_or(&Json::Null), required) == PersonCellState::Conflict
            })
        })
        .collect())
}

/// Marks a record's full text as found, requested or not retrievable.
pub fn retrieval(dbs: &dyn Databases, spec: &ReviewSpec, row_id: &str, status: &str) -> Result<(), String> {
    if !RETRIEVAL.iter().any(|(id, _)| *id == status) {
        return Err(format!("Unknown retrieval status {status}"));
    }
    dbs.apply(&spec.databases.records, &[set(row_id, "fulltext", json!(status))], None)?;
    Ok(())
}

/// Included records not yet bound to a library source become sources (kind `reference`),
/// and their rows are bound to them. Answers row id → source id for every included record.
pub fn bind_included(dbs: &dyn Databases, spec: &ReviewSpec) -> Result<Vec<(String, String)>, String> {
    let records = &spec.databases.records;
    let mut out = Vec::new();
    let mut ops = Vec::new();
    for row in dbs.rows(records)?.into_iter().filter(|r| dbs::text(&r.cells, "stage") == "included") {
        if let Some(subject) = &row.subject {
            out.push((row.id.clone(), subject.id.clone()));
            continue;
        }
        let c = Candidate::from_row(&row.cells);
        let mut fields = Map::new();
        fields.insert("itemType".into(), json!("article"));
        fields.insert("title".into(), json!(c.title));
        if let Some(y) = c.year {
            fields.insert("year".into(), json!(y));
        }
        if let Some(doi) = c.doi_bare() {
            fields.insert("doi".into(), json!(doi));
        }
        for (k, v) in [("containerTitle", &c.venue), ("abstract", &c.abstract_text)] {
            if !v.is_empty() {
                fields.insert(k.into(), json!(v));
            }
        }
        if let Some(pmid) = c.ids.get("pmid").and_then(Json::as_str) {
            fields.insert("pmid".into(), json!(pmid));
        }
        let input = SourceInput { kind: "reference".into(), creators: c.authors.iter().map(|a| author(a)).collect(), origin: Some("org.key.review".into()), fields, ..Default::default() };
        let source = dbs.store().insert_source(input)?;
        ops.push(DatabaseOp::SetSubject { row_id: row.id.clone(), subject: Some(ItemRef::new("source", &source.id, None)) });
        out.push((row.id.clone(), source.id));
    }
    if !ops.is_empty() {
        dbs.apply(records, &ops, None)?;
    }
    Ok(out)
}
