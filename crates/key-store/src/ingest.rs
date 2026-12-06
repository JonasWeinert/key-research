// The source move: one way for a work Key already holds a description of (a document's
// citation, a web or database result, a cited work in a reader, an Inbox item, a lookup) to
// become, or join, a library source. Every path that adds or re-adds a work hands this a
// candidate (Key's camelCase fields, creators, tags, attachments) and where it came from:
//  - matching: a library source with the same identifier (DOI, arXiv, PMID, PMCID, ISBN,
//    OpenAlex id) or link is the work (matching.rs); otherwise the duplicate engine decides by
//    title, year and first author (duplicates.rs), and only "same title, year and author"
//    joins an existing source; a weaker title match is added and reported as possible;
//  - merging, field by field, never dropping what the library has: an empty field is filled;
//    the same value (spelling, case, dashes, DOI prefixes aside) changes nothing; a fuller value
//    of the same thing (a date for a year, a page range for a first page, an abstract that the
//    library's is the start of, a title that was only a placeholder) replaces it unless the user
//    set the field by hand; ISBNs and ISSNs are joined; tags and collections are added; any other
//    disagreement is kept as a conflict for the source's review (`source_conflicts`), never
//    written over. Hand-edited fields are never written, only reported.
//  - provenance: which origin last wrote each field (and what it replaced), and the candidate
//    record as received, kept per source (`source_origins`), so what a path knew is never lost
//    even when no column holds it (keywords, ORCIDs, provider ids).
// A reconcile of an existing source is one journaled operation (undo puts the values back).
use crate::journal::{JournalEntry, Operation, field_label};
use crate::matching::MatchQuery;
use crate::{Creator, Result, Source, SourceInput, Store, e, now_ms, patch_source_row, refresh_fts, sync_graph};
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json, json};

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS source_field_origins (
  source_id TEXT NOT NULL,
  field TEXT NOT NULL,
  origin TEXT NOT NULL,
  at INTEGER NOT NULL,
  previous TEXT,
  PRIMARY KEY (source_id, field)
);
CREATE TABLE IF NOT EXISTS source_origins (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  source_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  origin TEXT NOT NULL,
  record TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS source_origins_source ON source_origins(source_id, seq);
CREATE TABLE IF NOT EXISTS source_conflicts (
  source_id TEXT NOT NULL,
  field TEXT NOT NULL,
  value TEXT NOT NULL,
  origin TEXT NOT NULL,
  at INTEGER NOT NULL,
  dismissed INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (source_id, field, value)
);
";

pub(crate) fn ensure_schema(db: &Connection) -> Result<()> {
    db.execute_batch(SCHEMA).map_err(e)
}

/// Candidate records kept per source (the oldest go first).
const KEEP_RECORDS: i64 = 20;
/// A candidate record larger than this is kept without its largest values.
const MAX_RECORD_BYTES: usize = 64 * 1024;

/// Fields a candidate may bring, as `SourceInput` names them. Files, reading state, lookup
/// bookkeeping and retraction notices are written by their own features.
pub const CANDIDATE_FIELDS: &[&str] = &[
    "itemType", "title", "shortTitle", "originalTitle", "date", "containerTitle", "containerShort", "volume", "issue", "pages", "edition", "series", "publisher", "place",
    "institution", "genre", "doi", "isbn", "issn", "pmid", "pmcid", "arxivId", "url", "accessed", "abstract", "language", "rights", "extra", "openalexId",
    "workType", "oaStatus", "oaUrl", "year", "durationSeconds", "citedByCount", "section", "version",
];
const NUMBERS: &[&str] = &["year", "durationSeconds", "citedByCount"];
/// One work has one of each: a different value is a different claim, never merged.
const IDENTIFIERS: &[&str] = &["doi", "pmid", "pmcid", "arxivId", "openalexId"];
/// Fields that may hold several values, joined with ", ".
const LISTS: &[&str] = &["isbn", "issn"];
/// Facts about the work's availability and reach: kept fresh without asking.
const METRICS: &[&str] = &["citedByCount", "oaStatus", "oaUrl", "workType"];

/// A file or link that came with a candidate.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Attachment {
    /// pdf (a PDF's address) | link (the work's page) | file (a local file)
    pub kind: String,
    pub url: Option<String>,
    pub path: Option<String>,
}

/// A creator as a candidate may describe it: Key's creator and an ORCID.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CandidateCreator {
    #[serde(flatten)]
    pub creator: Creator,
    #[serde(default, alias = "ORCID", skip_serializing_if = "Option::is_none")]
    pub orcid: Option<String>,
}

/// A work to move into the library: Key's fields (see `CANDIDATE_FIELDS`; others are kept in
/// the origin record only), and what comes with it.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    #[serde(default)]
    pub creators: Vec<CandidateCreator>,
    /// Display names ("Given Family" or "Family, Given"), when there are no `creators`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub authors: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
    /// Subject keywords: kept with the origin record (tags are the user's vocabulary).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub keywords: Vec<String>,
    #[serde(default, skip_serializing_if = "Map::is_empty")]
    pub properties: Map<String, Json>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub attachments: Vec<Attachment>,
    #[serde(flatten)]
    pub fields: Map<String, Json>,
}

/// Where a work goes: the library (optionally into collections) or the Inbox.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Target {
    /// library (default) | inbox | collection
    pub to: Option<String>,
    pub collection_id: Option<String>,
    pub collections: Vec<String>,
}
impl Target {
    pub fn inbox(&self) -> bool {
        self.to.as_deref() == Some("inbox")
    }
    pub fn collections(&self) -> Vec<String> {
        let mut out = self.collections.clone();
        if let Some(id) = self.collection_id.as_ref().filter(|c| !c.is_empty()) {
            if !out.contains(id) {
                out.push(id.clone());
            }
        }
        out
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct IngestRequest {
    pub candidate: Candidate,
    /// Where it was found: `{kind, label, query, url, sourceId, …}` (kept as given).
    pub origin: Json,
    pub target: Target,
    /// auto (default) | new (always a new source) | a source id to reconcile into
    #[serde(rename = "match")]
    pub matching: Option<String>,
    /// For the Inbox: the work as the caller describes it (kept as given, its blanks filled
    /// from the candidate).
    pub inbox_work: Option<Json>,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Matched {
    pub id: String,
    /// doi | arxiv | pmid | pmcid | isbn | openalex | url | title | id
    pub by: String,
    pub certain: bool,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Possible {
    pub id: String,
    pub title: String,
    pub reason: String,
}

/// A value the candidate gave that disagrees with the library's.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Conflict {
    pub field: String,
    pub label: String,
    pub existing: Json,
    pub incoming: Json,
    /// The user set the field by hand.
    pub edited: bool,
}

/// What reconciling one candidate with a source would write.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct MergePlan {
    pub patch: Map<String, Json>,
    /// Fields written, in field order.
    pub changed: Vec<String>,
    /// Values replaced by fuller ones: field → the old value.
    pub replaced: Map<String, Json>,
    pub conflicts: Vec<Conflict>,
    /// ORCIDs for creators the source has, by position.
    pub orcids: Vec<(usize, String)>,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IngestResult {
    /// library | inbox
    pub state: &'static str,
    pub source: Option<Source>,
    pub source_id: Option<String>,
    /// The Inbox item, when the work went to the Inbox.
    pub item_id: Option<String>,
    pub created: bool,
    /// The library (or the Inbox) had the work already.
    pub existed: bool,
    pub matched: Option<Matched>,
    pub changed: Vec<String>,
    pub conflicts: Vec<Conflict>,
    pub possible: Option<Possible>,
    /// The journal entry of a reconcile (undo).
    pub entry: Option<JournalEntry>,
}

// ── Normalising a candidate ────────────────────────────────

fn clean_text(value: &Json) -> Option<Json> {
    match value {
        Json::String(s) => {
            let s = s.trim();
            (!s.is_empty()).then(|| Json::from(s))
        }
        Json::Number(_) => Some(value.clone()),
        _ => None,
    }
}

fn number(value: &Json) -> Option<Json> {
    match value {
        Json::Number(n) => n.as_i64().or_else(|| n.as_f64().map(|f| f as i64)).map(Json::from),
        Json::String(s) => s.trim().get(..s.trim().len().min(12)).and_then(|t| t.parse::<i64>().ok()).map(Json::from),
        _ => None,
    }
}

fn year_of(date: &str) -> Option<i64> {
    let digits: String = date.trim().chars().take(4).collect();
    digits.parse::<i64>().ok().filter(|y| (1000..=2999).contains(y))
}

impl Candidate {
    /// The candidate's own fields, cleaned: only Key's fields, trimmed, identifiers bare,
    /// numbers as numbers, a year read from the date.
    pub fn clean_fields(&self) -> Map<String, Json> {
        let mut out = Map::new();
        for name in CANDIDATE_FIELDS {
            let Some(value) = self.fields.get(*name) else { continue };
            let value = if NUMBERS.contains(name) { number(value) } else { clean_text(value).map(|v| if v.is_number() { Json::from(v.to_string()) } else { v }) };
            let Some(mut value) = value else { continue };
            if let Some(text) = value.as_str() {
                value = match *name {
                    "doi" => match crate::normalize::doi(text) {
                        Some(doi) => Json::from(doi),
                        None => continue,
                    },
                    "arxivId" => Json::from(crate::normalize::arxiv(text).unwrap_or_else(|| text.to_string())),
                    "pmid" => match crate::normalize::pmid(text) {
                        Some(p) => Json::from(p),
                        None => continue,
                    },
                    "pmcid" => match crate::normalize::pmcid(text) {
                        Some(p) => Json::from(p),
                        None => continue,
                    },
                    "openalexId" => match crate::normalize::openalex(text) {
                        Some(p) => Json::from(p),
                        None => continue,
                    },
                    _ => value,
                };
            }
            out.insert((*name).into(), value);
        }
        if !out.contains_key("year") {
            if let Some(year) = out.get("date").and_then(Json::as_str).and_then(year_of) {
                out.insert("year".into(), json!(year));
            }
        }
        for attachment in &self.attachments {
            let url = attachment.url.as_deref().map(str::trim).filter(|u| u.starts_with("http"));
            match (attachment.kind.as_str(), url) {
                ("pdf", Some(url)) if !out.contains_key("oaUrl") => {
                    out.insert("oaUrl".into(), json!(url));
                }
                ("link", Some(url)) if !out.contains_key("url") => {
                    out.insert("url".into(), json!(url));
                }
                _ => {}
            }
        }
        out
    }

    pub fn clean_creators(&self) -> Vec<CandidateCreator> {
        let mut list: Vec<CandidateCreator> = self
            .creators
            .iter()
            .filter(|c| c.creator.family.as_deref().or(c.creator.given.as_deref()).or(c.creator.literal.as_deref()).is_some_and(|n| !n.trim().is_empty()))
            .cloned()
            .map(|mut c| {
                c.creator.person_id = None;
                c.orcid = c.orcid.as_deref().and_then(crate::graph::bare_orcid);
                c
            })
            .collect();
        if list.is_empty() {
            list = self.authors.iter().filter(|a| !a.trim().is_empty()).take(500).map(|a| CandidateCreator { creator: crate::inbox::creator_of(a), orcid: None }).collect();
        }
        list
    }

    /// The source a new candidate becomes.
    pub fn source_input(&self, collections: Vec<String>) -> SourceInput {
        let fields = self.clean_fields();
        let kind = self.kind.clone().filter(|k| !k.trim().is_empty()).unwrap_or_else(|| "reference".into());
        let mut fields = fields;
        if !fields.contains_key("itemType") {
            fields.insert("itemType".into(), json!(if kind == "web" { "webpage" } else { "article" }));
        }
        let index_status = (kind == "reference" || kind == "web").then(|| "skipped".to_string());
        SourceInput {
            kind,
            creators: self.clean_creators().into_iter().map(|c| c.creator).collect(),
            tags: self.tags.clone(),
            properties: self.properties.clone(),
            collections,
            index_status,
            fields,
            ..Default::default()
        }
    }

    /// What the matcher is asked for this candidate.
    pub fn match_query(&self, key: &str) -> MatchQuery {
        let f = self.clean_fields();
        let s = |k: &str| f.get(k).and_then(Json::as_str).map(String::from);
        let first = self.clean_creators().into_iter().next().and_then(|c| c.creator.family.or(c.creator.literal));
        MatchQuery {
            key: key.into(),
            doi: s("doi"),
            url: s("url"),
            pmid: s("pmid"),
            pmcid: s("pmcid"),
            arxiv: s("arxivId"),
            isbn: s("isbn").and_then(|i| crate::normalize::isbns(&i).into_iter().next()),
            openalex: s("openalexId"),
            title: s("title"),
            year: f.get("year").and_then(Json::as_i64),
            first_author: first,
            ..Default::default()
        }
    }

    fn work(&self) -> crate::duplicates::Work {
        let f = self.clean_fields();
        let s = |k: &str| f.get(k).and_then(Json::as_str).map(String::from);
        crate::duplicates::Work {
            title: s("title"),
            year: f.get("year").and_then(Json::as_i64),
            item_type: s("itemType"),
            doi: s("doi"),
            isbn: s("isbn"),
            pmid: s("pmid"),
            pmcid: s("pmcid"),
            arxiv_id: s("arxivId"),
            container_title: s("containerTitle"),
            work_type: s("workType"),
            edition: s("edition"),
            creators: self.clean_creators().into_iter().map(|c| c.creator).collect(),
            ..Default::default()
        }
    }

    /// Joins another description of the same work: this candidate's values win, the other
    /// fills what it lacks (a lookup after the user's record, a CSL item under explicit fields).
    pub fn fill_from(&mut self, other: &Candidate) {
        for (k, v) in &other.fields {
            let blank = self.fields.get(k).is_none_or(|old| old.is_null() || old.as_str().is_some_and(|s| s.trim().is_empty()));
            if blank && !v.is_null() {
                self.fields.insert(k.clone(), v.clone());
            }
        }
        if self.creators.is_empty() && self.authors.is_empty() {
            self.creators = other.creators.clone();
            self.authors = other.authors.clone();
        } else if self.creators.len() == other.creators.len() {
            for (mine, theirs) in self.creators.iter_mut().zip(&other.creators) {
                if mine.orcid.is_none() {
                    mine.orcid = theirs.orcid.clone();
                }
            }
        }
        for list in [(&mut self.tags, &other.tags), (&mut self.keywords, &other.keywords)] {
            for t in list.1 {
                if !list.0.iter().any(|x| x.eq_ignore_ascii_case(t)) {
                    list.0.push(t.clone());
                }
            }
        }
        for (k, v) in &other.properties {
            self.properties.entry(k.clone()).or_insert_with(|| v.clone());
        }
        for a in &other.attachments {
            if !self.attachments.contains(a) {
                self.attachments.push(a.clone());
            }
        }
        if self.kind.is_none() {
            self.kind = other.kind.clone();
        }
    }
}

// ── Merging ─────────────────────────────────────────────

fn empty(value: Option<&Json>) -> bool {
    value.is_none_or(|v| v.is_null() || v.as_str().is_some_and(|s| s.trim().is_empty()))
}

fn fold(text: &str) -> String {
    crate::graph::name_key(&text.replace(['–', '—', '‐'], "-"))
}

/// Whether two values say the same.
fn same(field: &str, a: &Json, b: &Json) -> bool {
    match (a, b) {
        (Json::String(x), Json::String(y)) => match field {
            "doi" => crate::normalize::doi_or_text(x) == crate::normalize::doi_or_text(y),
            "url" | "oaUrl" => x.trim() == y.trim() || crate::normalize::link_key(x).is_some_and(|k| crate::normalize::link_key(y) == Some(k)),
            "title" => crate::normalize::title_key(x) == crate::normalize::title_key(y),
            "isbn" => {
                let (p, q) = (crate::normalize::isbns(x), crate::normalize::isbns(y));
                !q.is_empty() && q.iter().all(|i| p.contains(i))
            }
            _ => fold(x) == fold(y),
        },
        (Json::Number(x), Json::Number(y)) => x.as_f64() == y.as_f64(),
        (Json::Number(x), Json::String(y)) | (Json::String(y), Json::Number(x)) => y.trim() == x.to_string(),
        _ => a == b,
    }
}

/// `incoming` says the same as `existing`, and more: a full date for its year, a page range
/// that starts at its page, a text that begins with its (truncated) text.
fn fuller(field: &str, existing: &str, incoming: &str) -> bool {
    let (old, new) = (existing.trim(), incoming.trim());
    if new.chars().count() <= old.chars().count() {
        return false;
    }
    match field {
        "date" => year_of(old).is_some_and(|y| year_of(new) == Some(y)) && new.starts_with(old),
        "pages" => {
            let first = |p: &str| p.split(['-', '–', '—']).next().map(|s| s.trim().to_string());
            !old.contains(['-', '–', '—']) && first(new) == first(old)
        }
        "abstract" => {
            let old_key = fold(old.trim_end_matches(['…', '.']).trim_end_matches("..."));
            let new_key = fold(new);
            let truncated = old.ends_with('…') || old.ends_with("...");
            let head: String = old_key.chars().take(80).collect();
            (truncated && new_key.starts_with(&old_key)) || (!head.is_empty() && new_key.starts_with(&head)) || new_key.contains(&old_key)
        }
        "title" | "containerTitle" | "publisher" => {
            // A subtitle the library left off.
            let (o, n) = (fold(old), fold(new));
            n.starts_with(&o) && n[o.len()..].trim_start().starts_with(|c: char| !c.is_alphanumeric() || c == ' ') && o.split_whitespace().count() >= 2
        }
        _ => false,
    }
}

fn join_list(existing: &str, incoming: &str) -> Option<String> {
    let mut parts: Vec<String> = existing.split([',', ';']).map(|p| p.trim().to_string()).filter(|p| !p.is_empty()).collect();
    let key = |p: &str| p.chars().filter(|c| c.is_ascii_alphanumeric()).collect::<String>().to_ascii_lowercase();
    let mut added = false;
    for part in incoming.split([',', ';']).map(str::trim).filter(|p| !p.is_empty()) {
        if !parts.iter().any(|p| key(p) == key(part)) {
            parts.push(part.to_string());
            added = true;
        }
    }
    added.then(|| parts.join(", "))
}

fn family_names(list: &[Creator]) -> Vec<String> {
    list.iter().map(|c| crate::graph::name_key(&c.family.clone().or_else(|| c.literal.as_ref().and_then(|l| crate::graph::split_name(l).0)).unwrap_or_default())).collect()
}

/// What reconciling `candidate` with `source` writes and what it leaves as conflicts.
/// `edited` are the fields the user set by hand; `placeholder` a title Key made up (a file name).
pub fn plan_merge(source: &Source, edited: &[String], placeholder: Option<&str>, candidate: &Candidate) -> MergePlan {
    let mut plan = MergePlan::default();
    let incoming = candidate.clean_fields();
    let is_edited = |f: &str| edited.iter().any(|e| e == f);
    let conflict = |plan: &mut MergePlan, field: &str, old: &Json, new: &Json| {
        plan.conflicts.push(Conflict { field: field.into(), label: field_label(field), existing: old.clone(), incoming: new.clone(), edited: is_edited(field) });
    };
    for field in CANDIDATE_FIELDS {
        let Some(new) = incoming.get(*field) else { continue };
        let old = source.fields.get(*field);
        if empty(old) {
            if is_edited(field) {
                // The user emptied it: theirs to fill.
                conflict(&mut plan, field, &Json::Null, new);
            } else {
                plan.patch.insert((*field).into(), new.clone());
                plan.changed.push((*field).into());
            }
            continue;
        }
        let old = old.cloned().unwrap_or(Json::Null);
        // A link whose title is only its address (a dropped or captured link) says nothing new.
        if *field == "title" && incoming.get("url").is_some_and(|u| u.as_str().map(str::trim) == new.as_str().map(str::trim)) {
            continue;
        }
        if same(field, &old, new) {
            continue;
        }
        if *field == "itemType" {
            // A chosen type is the user's call; only the generic ones give way.
            if !is_edited(field) && old.as_str().is_some_and(|t| t == "document") {
                plan.patch.insert((*field).into(), new.clone());
                plan.changed.push((*field).into());
                plan.replaced.insert((*field).into(), old);
            }
            continue;
        }
        if METRICS.contains(field) {
            let newer = match (*field, old.as_i64(), new.as_i64()) {
                ("citedByCount", Some(o), Some(n)) => n > o,
                ("oaStatus", ..) => true,
                _ => false,
            };
            if newer && !is_edited(field) {
                plan.patch.insert((*field).into(), new.clone());
                plan.changed.push((*field).into());
            }
            continue;
        }
        let (old_text, new_text) = (old.as_str().unwrap_or_default().to_string(), new.as_str().map(String::from).unwrap_or_else(|| new.to_string()));
        if LISTS.contains(field) && !is_edited(field) {
            if let Some(joined) = join_list(&old_text, &new_text) {
                plan.patch.insert((*field).into(), json!(joined));
                plan.changed.push((*field).into());
            }
            continue;
        }
        let placeholder_title = *field == "title"
            && (placeholder.is_some_and(|p| crate::graph::name_key(p) == crate::graph::name_key(&old_text)) || source.field("url").is_some_and(|u| u.trim() == old_text.trim()));
        if !is_edited(field) && !IDENTIFIERS.contains(field) && (placeholder_title || fuller(field, &old_text, &new_text)) {
            plan.patch.insert((*field).into(), new.clone());
            plan.changed.push((*field).into());
            plan.replaced.insert((*field).into(), old);
            continue;
        }
        // A shorter abstract, a page range the library has fuller, a date the library has to
        // the day: the library's is the more complete one.
        if !IDENTIFIERS.contains(field) && fuller(field, &new_text, &old_text) {
            continue;
        }
        // A link that is the DOI's own address says nothing new.
        if *field == "url" && (crate::normalize::link_key(&new_text) == source.field("doi").and_then(crate::normalize::doi).map(crate::normalize::LinkKey::Doi)) {
            continue;
        }
        conflict(&mut plan, field, &old, new);
    }
    // Creators: filled when the library has none; ORCIDs added to the same people; a
    // different list is a conflict.
    let incoming_creators = candidate.clean_creators();
    if !incoming_creators.is_empty() {
        let theirs: Vec<Creator> = incoming_creators.iter().map(|c| c.creator.clone()).collect();
        if source.creators.is_empty() {
            if is_edited("creators") {
                conflict(&mut plan, "creators", &Json::Null, &serde_json::to_value(&theirs).unwrap_or(Json::Null));
            } else {
                plan.patch.insert("creators".into(), serde_json::to_value(&theirs).unwrap_or(Json::Null));
                plan.changed.push("creators".into());
                plan.orcids = incoming_creators.iter().enumerate().filter_map(|(i, c)| c.orcid.clone().map(|o| (i, o))).collect();
            }
        } else if family_names(&source.creators) == family_names(&theirs) {
            plan.orcids = incoming_creators.iter().enumerate().filter_map(|(i, c)| c.orcid.clone().map(|o| (i, o))).collect();
        } else {
            let mine = family_names(&source.creators);
            let more = family_names(&theirs);
            // The library has the first authors only ("et al."): the full list is fuller.
            if !is_edited("creators") && more.len() > mine.len() && more.starts_with(&mine) {
                plan.patch.insert("creators".into(), serde_json::to_value(&theirs).unwrap_or(Json::Null));
                plan.changed.push("creators".into());
                plan.replaced.insert("creators".into(), serde_json::to_value(&source.creators).unwrap_or(Json::Null));
                plan.orcids = incoming_creators.iter().enumerate().filter_map(|(i, c)| c.orcid.clone().map(|o| (i, o))).collect();
            } else if !(mine.len() > more.len() && mine.starts_with(&more)) {
                conflict(&mut plan, "creators", &serde_json::to_value(&source.creators).unwrap_or(Json::Null), &serde_json::to_value(&theirs).unwrap_or(Json::Null));
            }
        }
    }
    let mut tags = source.tags.clone();
    let mut added = false;
    for tag in candidate.tags.iter().map(|t| t.trim()).filter(|t| !t.is_empty()) {
        if !tags.iter().any(|t| t.eq_ignore_ascii_case(tag)) {
            tags.push(tag.to_string());
            added = true;
        }
    }
    if added {
        plan.patch.insert("tags".into(), json!(tags));
        plan.changed.push("tags".into());
    }
    let mut properties = Map::new();
    for (name, value) in &candidate.properties {
        if source.properties.get(name).is_none_or(Json::is_null) && !value.is_null() {
            properties.insert(name.clone(), value.clone());
        }
    }
    if !properties.is_empty() {
        plan.patch.insert("properties".into(), Json::Object(properties));
        plan.changed.push("properties".into());
    }
    plan
}

// ── Records kept per source ───────────────────────────────

fn origin_kind(origin: &Json) -> String {
    origin.get("kind").and_then(Json::as_str).unwrap_or("unknown").to_string()
}

/// The candidate as kept: bounded, the longest values cut when it is too large.
fn kept_record(candidate: &Candidate) -> String {
    let mut value = serde_json::to_value(candidate).unwrap_or(Json::Null);
    let mut text = value.to_string();
    if text.len() > MAX_RECORD_BYTES {
        if let Some(map) = value.as_object_mut() {
            for v in map.values_mut() {
                if v.as_str().is_some_and(|s| s.len() > 4096) {
                    let s: String = v.as_str().unwrap_or_default().chars().take(4096).collect();
                    *v = json!(s);
                }
            }
            map.remove("properties");
        }
        text = value.to_string();
    }
    text
}

/// `created`: the source is new, so a field a metadata rule wrote as it was added keeps that origin.
fn record_origin(db: &Connection, id: &str, origin: &Json, candidate: &Candidate, fields: &[String], replaced: &Map<String, Json>, conflicts: &[Conflict], now: i64, created: bool) -> Result<()> {
    let origin_text = origin.to_string();
    db.execute("INSERT INTO source_origins(source_id, at, origin, record) VALUES (?1, ?2, ?3, ?4)", params![id, now, origin_text, kept_record(candidate)]).map_err(e)?;
    db.execute(
        "DELETE FROM source_origins WHERE source_id = ?1 AND seq NOT IN (SELECT seq FROM source_origins WHERE source_id = ?1 ORDER BY seq DESC LIMIT ?2)",
        params![id, KEEP_RECORDS],
    )
    .map_err(e)?;
    for field in fields {
        db.execute(
            "INSERT INTO source_field_origins(source_id, field, origin, at, previous) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(source_id, field) DO UPDATE SET origin = excluded.origin, at = excluded.at, previous = excluded.previous
             WHERE NOT (?6 AND json_extract(source_field_origins.origin, '$.kind') = 'rule')",
            params![id, field, origin_text, now, replaced.get(field).map(Json::to_string), created],
        )
        .map_err(e)?;
    }
    for c in conflicts {
        db.execute(
            "INSERT INTO source_conflicts(source_id, field, value, origin, at) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(source_id, field, value) DO UPDATE SET origin = excluded.origin, at = excluded.at",
            params![id, c.field, c.incoming.to_string(), origin_text, now],
        )
        .map_err(e)?;
    }
    Ok(())
}

/// ORCIDs for the people a source's creators are, where they have none.
fn add_orcids(db: &Connection, id: &str, orcids: &[(usize, String)]) -> Result<()> {
    for (position, orcid) in orcids {
        db.execute(
            "UPDATE OR IGNORE people SET orcid = ?3 WHERE coalesce(orcid, '') = '' AND id = (SELECT person_id FROM source_people WHERE source_id = ?1 AND position = ?2)",
            params![id, *position as i64, orcid],
        )
        .map_err(e)?;
    }
    Ok(())
}

/// Every field a new source got from its candidate.
fn written_fields(input: &SourceInput) -> Vec<String> {
    let mut out: Vec<String> = input.fields.keys().cloned().collect();
    if !input.creators.is_empty() {
        out.push("creators".into());
    }
    out
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FieldOrigin {
    pub origin: Json,
    pub at: i64,
    pub previous: Option<Json>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OriginRecord {
    pub at: i64,
    pub origin: Json,
    pub record: Json,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredConflict {
    pub field: String,
    pub label: String,
    pub existing: Json,
    pub incoming: Json,
    pub origin: Json,
    pub at: i64,
    pub edited: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceOrigins {
    pub fields: Map<String, Json>,
    pub records: Vec<OriginRecord>,
    pub conflicts: Vec<StoredConflict>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ConflictDecision {
    pub id: String,
    /// field → the value to take (one of the conflict's incoming values, or any).
    pub apply: Map<String, Json>,
    /// Fields whose open conflicts are set aside (the library's value stays).
    pub dismiss: Vec<String>,
}

impl Store {
    /// Moves a work into the library (or the Inbox), as described at the top of this file.
    pub fn ingest(&self, request: &IngestRequest) -> Result<IngestResult> {
        let candidate = &request.candidate;
        let fields = candidate.clean_fields();
        if empty(fields.get("title")) && fields.get("doi").is_none() && fields.get("url").is_none() && fields.get("isbn").is_none() {
            return Err("Nothing to add: the work has no title or identifier".into());
        }
        let collections = request.target.collections();
        let found = match request.matching.as_deref() {
            Some("new") => None,
            None | Some("auto") | Some("") => self.match_candidate(candidate)?,
            Some(id) => {
                let id = self.resolve_source_id(id)?;
                self.source(&id)?.ok_or("Source not found")?;
                Some((Matched { id, by: "id".into(), certain: true }, None))
            }
        };
        let (matched, possible) = match found {
            Some((m, p)) => (Some(m), p),
            None => (None, None),
        };
        if let Some(matched) = matched.filter(|m| m.by != "possible") {
            let reconciled = self.reconcile(&matched.id, candidate, &request.origin, &collections)?;
            let source = self.source(&matched.id)?;
            return Ok(IngestResult {
                state: "library",
                source_id: Some(matched.id.clone()),
                source,
                existed: true,
                matched: Some(matched),
                changed: reconciled.changed,
                conflicts: reconciled.conflicts,
                entry: reconciled.entry,
                ..Default::default()
            });
        }
        if request.target.inbox() {
            let mut work = inbox_work(candidate, &fields);
            if let Some(Json::Object(given)) = &request.inbox_work {
                let mut merged = given.clone();
                for (k, v) in work.as_object().into_iter().flatten() {
                    if merged.get(k).is_none_or(|old| old.is_null() || old.as_str().is_some_and(|s| s.trim().is_empty())) {
                        merged.insert(k.clone(), v.clone());
                    }
                }
                work = Json::Object(merged);
            }
            let saved = self.save_to_inbox(&work, &request.origin)?;
            return Ok(IngestResult { state: saved.state, source_id: saved.source_id.clone(), item_id: saved.item_id.clone(), existed: saved.existed, possible, ..Default::default() });
        }
        let source = self.create_from(candidate, &request.origin, collections)?;
        Ok(IngestResult { state: "library", source_id: Some(source.id.clone()), source: Some(source), created: true, possible, ..Default::default() })
    }

    /// A new source from a candidate, with its origin record and field provenance.
    pub fn create_from(&self, candidate: &Candidate, origin: &Json, collections: Vec<String>) -> Result<Source> {
        self.create_from_input(candidate.source_input(collections), candidate, origin)
    }

    /// `create_from` for an input the caller adjusted (its `origin` column, say).
    pub fn create_from_input(&self, input: SourceInput, candidate: &Candidate, origin: &Json) -> Result<Source> {
        let fields = written_fields(&input);
        let source = self.insert_source(input)?;
        {
            let db = self.db()?;
            record_origin(&db, &source.id, origin, candidate, &fields, &Map::new(), &[], now_ms(), true)?;
            let orcids: Vec<(usize, String)> = candidate.clean_creators().iter().enumerate().filter_map(|(i, c)| c.orcid.clone().map(|o| (i, o))).collect();
            add_orcids(&db, &source.id, &orcids)?;
        }
        Ok(source)
    }

    /// Records the candidates sources were made from elsewhere (a batch insert).
    pub fn record_created(&self, created: &[(String, Candidate)], origin: &Json) -> Result<()> {
        let db = self.db()?;
        let now = now_ms();
        for (id, candidate) in created {
            let input = candidate.source_input(Vec::new());
            record_origin(&db, id, origin, candidate, &written_fields(&input), &Map::new(), &[], now, true)?;
        }
        Ok(())
    }

    /// Reconciles a candidate with an existing source (see `plan_merge`), as one journaled
    /// operation, and adds it to `collections`.
    pub fn reconcile(&self, id: &str, candidate: &Candidate, origin: &Json, collections: &[String]) -> Result<Reconciled> {
        let source = self.source(id)?.ok_or("Source not found")?;
        let edited = self.edited_fields(id)?;
        let placeholder = self.identification(id)?.and_then(|r| r.placeholder);
        let plan = plan_merge(&source, &edited, placeholder.as_deref(), candidate);
        let missing: Vec<&String> = collections.iter().filter(|c| !source.collections.contains(c)).collect();
        let label = format!("Fill in details from {}", origin_label(origin));
        let ids = [id.to_string()];
        let ((), entry) = self.journaled("ingest", &label, &ids, |db, _| {
            let now = now_ms();
            if !plan.patch.is_empty() {
                patch_source_row(db, id, &plan.patch, now)?;
            }
            for collection in &missing {
                db.execute("INSERT OR IGNORE INTO source_collections(source_id, collection_id) VALUES (?1, ?2)", params![id, collection]).map_err(e)?;
            }
            add_orcids(db, id, &plan.orcids)?;
            record_origin(db, id, origin, candidate, &plan.changed, &plan.replaced, &plan.conflicts, now, false)?;
            if !plan.patch.is_empty() {
                // Metadata rules fix what the merge wrote; their origin replaces the merge's.
                let keys: Vec<String> = plan.patch.keys().cloned().collect();
                let mut patch = plan.patch.clone();
                patch.extend(crate::rules::run(db, id, Some(&keys), None)?);
                sync_graph(db, id, Some(&patch))?;
                refresh_fts(db, id)?;
            }
            Ok(())
        })?;
        Ok(Reconciled { changed: plan.changed, conflicts: plan.conflicts, entry })
    }

    /// The library source a candidate is: by identifier or link (certain), else by the same
    /// title, year and first author. A weaker title match comes back as possible.
    fn match_candidate(&self, candidate: &Candidate) -> Result<Option<(Matched, Option<Possible>)>> {
        let query = candidate.match_query("0");
        let fields = candidate.clean_fields();
        for hit in self.match_identifiers(std::slice::from_ref(&query))? {
            if !hit.certain {
                continue;
            }
            // A link or other identifier that lands on a source with another DOI is another work.
            if let (Some(mine), Some(theirs)) = (fields.get("doi").and_then(Json::as_str), self.source(&hit.source_id)?.and_then(|s| s.field("doi").and_then(crate::normalize::doi))) {
                if hit.kind != "doi" && mine != theirs {
                    continue;
                }
            }
            return Ok(Some((Matched { id: hit.source_id, by: hit.kind.into(), certain: true }, None)));
        }
        let work = candidate.work();
        if work.title.as_deref().is_none_or(|t| t.trim().is_empty()) {
            return Ok(None);
        }
        let found = self.find_duplicates_for(std::slice::from_ref(&work))?.into_iter().next().unwrap_or_default();
        // A preprint and a published version are two works, unless the library's copy has no
        // identifier to say which it is: then the same title, year and first author are one work.
        for version in found.iter().filter(|m| m.kind == crate::duplicates::MatchKind::Version) {
            let Some(source) = self.source(&version.source_id)? else { continue };
            let bare = ["doi", "arxivId", "pmid", "pmcid", "isbn", "openalexId"].iter().all(|f| source.field(f).is_none_or(|v| v.trim().is_empty()));
            let same_title = crate::normalize::title_key(source.title()) == crate::normalize::title_key(work.title.as_deref().unwrap_or(""));
            let same_year = source.fields.get("year").and_then(Json::as_i64).is_some_and(|y| Some(y) == work.year);
            let first = |list: &[Creator]| family_names(list).into_iter().next().filter(|f| !f.is_empty());
            let same_author = first(&source.creators).is_some_and(|f| Some(f) == first(&work.creators));
            if bare && same_title && same_year && same_author {
                return Ok(Some((Matched { id: source.id, by: "title".into(), certain: false }, None)));
            }
        }
        let Some(best) = found.into_iter().find(|m| m.kind != crate::duplicates::MatchKind::Version) else { return Ok(None) };
        if best.kind == crate::duplicates::MatchKind::Exact {
            return Ok(Some((Matched { id: best.source_id, by: "identifier".into(), certain: true }, None)));
        }
        // Only "same title, year and author" is sure enough to join; the rest is reported.
        if best.score >= 0.999 && best.reason.starts_with("Same title") {
            return Ok(Some((Matched { id: best.source_id, by: "title".into(), certain: false }, None)));
        }
        let title = self.source(&best.source_id)?.map(|s| s.title().to_string()).unwrap_or_default();
        Ok(Some((Matched { id: best.source_id.clone(), by: "possible".into(), certain: false }, Some(Possible { id: best.source_id, title, reason: best.reason }))))
    }

    /// What a source was made from and who wrote each field, and its open conflicts.
    pub fn source_origins(&self, id: &str) -> Result<SourceOrigins> {
        let source = self.source(id)?.ok_or("Source not found")?;
        let edited = self.edited_fields(id)?;
        let db = self.read()?;
        let parse = |t: String| serde_json::from_str::<Json>(&t).unwrap_or(Json::Null);
        let mut fields = Map::new();
        let mut statement = db.prepare("SELECT field, origin, at, previous FROM source_field_origins WHERE source_id = ?1").map_err(e)?;
        for row in statement.query_map([id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?, r.get::<_, Option<String>>(3)?))).map_err(e)? {
            let (field, origin, at, previous) = row.map_err(e)?;
            fields.insert(field, serde_json::to_value(FieldOrigin { origin: parse(origin), at, previous: previous.map(parse) }).unwrap_or(Json::Null));
        }
        let mut statement = db.prepare("SELECT at, origin, record FROM source_origins WHERE source_id = ?1 ORDER BY seq DESC").map_err(e)?;
        let records = statement
            .query_map([id], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?)))
            .map_err(e)?
            .collect::<std::result::Result<Vec<_>, _>>()
            .map_err(e)?
            .into_iter()
            .map(|(at, origin, record)| OriginRecord { at, origin: parse(origin), record: parse(record) })
            .collect();
        let conflicts = open_conflicts(&db, &source, &edited)?;
        Ok(SourceOrigins { fields, records, conflicts })
    }

    /// The open conflicts of a source, in the shape of a metadata update proposal (nothing
    /// selected), so the update sheet can show and apply them.
    pub fn conflict_proposal(&self, id: &str) -> Result<crate::refresh::RefreshProposal> {
        let source = self.source(id)?.ok_or("Source not found")?;
        let edited = self.edited_fields(id)?;
        let conflicts = open_conflicts(&*self.read()?, &source, &edited)?;
        Ok(crate::refresh::RefreshProposal {
            id: id.into(),
            title: source.title().to_string(),
            via: Some("ingest".into()),
            changes: conflicts
                .into_iter()
                .map(|c| crate::refresh::FieldChange { field: c.field, label: c.label, old: c.existing, new: c.incoming, edited: c.edited, selected: false })
                .collect(),
            published: None,
            error: None,
        })
    }

    /// How many open conflicts each source has (those with any).
    pub fn conflict_counts(&self, ids: &[String]) -> Result<Map<String, Json>> {
        let db = self.read()?;
        let mut out = Map::new();
        let mut statement = db.prepare_cached("SELECT count(*) FROM source_conflicts WHERE source_id = ?1 AND dismissed = 0").map_err(e)?;
        for id in ids.iter().take(500) {
            let n: i64 = statement.query_row([id], |r| r.get(0)).map_err(e)?;
            if n > 0 {
                out.insert(id.clone(), json!(n));
            }
        }
        Ok(out)
    }

    /// Takes the values the user chose (journaled, marked as theirs) and sets aside the rest.
    pub fn resolve_conflicts(&self, decision: &ConflictDecision) -> Result<Operation> {
        let id = decision.id.as_str();
        let mut patch = Map::new();
        for (field, value) in &decision.apply {
            if CANDIDATE_FIELDS.contains(&field.as_str()) || field == "creators" {
                patch.insert(field.clone(), value.clone());
            }
        }
        let mut op = Operation { affected: 0, entry: None };
        if !patch.is_empty() {
            let edit = crate::BatchEdit { patch: patch.clone(), by_hand: true, ..Default::default() };
            op = self.edit_sources(&[id.to_string()], &edit, Some("Take the other value"))?;
        }
        let db = self.db()?;
        for field in decision.dismiss.iter().chain(patch.keys()) {
            db.execute("UPDATE source_conflicts SET dismissed = 1 WHERE source_id = ?1 AND field = ?2", params![id, field]).map_err(e)?;
        }
        Ok(op)
    }
}

/// What a reconcile did.
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reconciled {
    pub changed: Vec<String>,
    pub conflicts: Vec<Conflict>,
    pub entry: Option<JournalEntry>,
}

fn origin_label(origin: &Json) -> String {
    if let Some(label) = origin.get("label").and_then(Json::as_str).filter(|l| !l.trim().is_empty()) {
        return label.trim().to_string();
    }
    match origin_kind(origin).as_str() {
        "web-search" => "a web search".into(),
        "database" => "a database search".into(),
        "document" | "citation-panel" => "a document's citations".into(),
        "reader" | "source" => "a cited work".into(),
        "inbox" | "feed" => "the Inbox".into(),
        "openalex" | "lookup" => "a lookup".into(),
        "cite-finder" => "the citation finder".into(),
        "review" => "a review".into(),
        "quicklook" => "Quick Look".into(),
        "browser" | "page" => "a web page".into(),
        other => other.to_string(),
    }
}

/// Conflicts still open whose value still differs from the library's.
fn open_conflicts(db: &Connection, source: &Source, edited: &[String]) -> Result<Vec<StoredConflict>> {
    let mut statement = db.prepare("SELECT field, value, origin, at FROM source_conflicts WHERE source_id = ?1 AND dismissed = 0 ORDER BY at DESC").map_err(e)?;
    let rows = statement
        .query_map([&source.id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, i64>(3)?)))
        .map_err(e)?
        .collect::<std::result::Result<Vec<_>, _>>()
        .map_err(e)?;
    let mut out = Vec::new();
    for (field, value, origin, at) in rows {
        let incoming: Json = serde_json::from_str(&value).unwrap_or(Json::Null);
        let existing = if field == "creators" {
            if source.creators.is_empty() { Json::Null } else { serde_json::to_value(source.creators.iter().cloned().map(|c| Creator { person_id: None, ..c }).collect::<Vec<_>>()).unwrap_or(Json::Null) }
        } else {
            source.fields.get(&field).cloned().unwrap_or(Json::Null)
        };
        let settled = if field == "creators" {
            serde_json::from_value::<Vec<Creator>>(incoming.clone()).is_ok_and(|list| family_names(&list) == family_names(&source.creators))
        } else {
            !existing.is_null() && same(&field, &existing, &incoming)
        };
        if settled {
            continue;
        }
        out.push(StoredConflict { label: field_label(&field), edited: edited.contains(&field), field, existing, incoming, origin: serde_json::from_str(&origin).unwrap_or(Json::Null), at });
    }
    Ok(out)
}

/// A candidate as the Inbox keeps a work: its summary fields, and the whole record under
/// `record` so adding it later loses nothing.
pub fn inbox_work(candidate: &Candidate, fields: &Map<String, Json>) -> Json {
    let s = |k: &str| fields.get(k).cloned().unwrap_or(Json::Null);
    let authors: Vec<String> = candidate
        .clean_creators()
        .iter()
        .map(|c| c.creator.literal.clone().unwrap_or_else(|| [c.creator.given.as_deref(), c.creator.family.as_deref()].into_iter().flatten().collect::<Vec<_>>().join(" ")))
        .filter(|n| !n.trim().is_empty())
        .collect();
    let pdf = fields.get("oaUrl").cloned().or_else(|| candidate.attachments.iter().find(|a| a.kind == "pdf").and_then(|a| a.url.clone()).map(Json::from)).unwrap_or(Json::Null);
    let mut work = json!({
        "title": s("title"),
        "authors": authors,
        "year": s("year"),
        "venue": s("containerTitle"),
        "abstract": s("abstract"),
        "doi": s("doi"),
        "ids": { "openalex": s("openalexId"), "arxiv": s("arxivId"), "pmid": s("pmid"), "pmcid": s("pmcid") },
        "landingUrl": s("url"),
        "pdfUrl": pdf,
        "published": s("date"),
        "citedBy": s("citedByCount"),
        "oaStatus": s("oaStatus"),
        "record": serde_json::from_str::<Json>(&kept_record(candidate)).unwrap_or(Json::Null),
    });
    if let Some(map) = work.as_object_mut() {
        map.retain(|_, v| !v.is_null());
    }
    work
}

/// The candidate an Inbox work stands for: the record it was saved with, filled from the
/// work's own summary (a feed's item has only the summary).
pub fn work_candidate(work: &Json) -> Candidate {
    let mut candidate: Candidate = work.get("record").and_then(|r| serde_json::from_value(r.clone()).ok()).unwrap_or_default();
    let summary = crate::inbox_selection::work_source_input(work, Vec::new());
    let mut from_summary = Candidate {
        kind: Some(summary.kind.clone()),
        creators: summary.creators.iter().cloned().map(|creator| CandidateCreator { creator, orcid: None }).collect(),
        fields: summary.fields.clone(),
        ..Default::default()
    };
    for (from, to) in [("pdfUrl", "oaUrl"), ("published", "date"), ("oaStatus", "oaStatus"), ("citedBy", "citedByCount"), ("url", "url")] {
        if let Some(v) = work.get(from).filter(|v| !v.is_null()) {
            from_summary.fields.entry(to.to_string()).or_insert_with(|| v.clone());
        }
    }
    if let Some(pmcid) = work.get("ids").and_then(|i| i.get("pmcid")).filter(|v| !v.is_null()) {
        from_summary.fields.entry("pmcid".to_string()).or_insert_with(|| pmcid.clone());
    }
    candidate.fill_from(&from_summary);
    candidate
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> (tempfile::TempDir, Store) {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        (dir, store)
    }
    fn candidate(value: Json) -> Candidate {
        serde_json::from_value(value).unwrap()
    }
    fn request(value: Json, origin: &str) -> IngestRequest {
        IngestRequest { candidate: candidate(value), origin: json!({ "kind": origin }), ..Default::default() }
    }
    fn source(store: &Store, value: Json) -> Source {
        store.insert_source(serde_json::from_value(value).unwrap()).unwrap()
    }

    #[test]
    fn a_new_work_keeps_everything_it_came_with() {
        let (_dir, store) = store();
        let out = store
            .ingest(&request(
                json!({
                    "title": "Cash transfers and child health", "doi": "https://doi.org/10.1/CT", "abstract": "We study cash transfers.", "url": "https://example.org/ct",
                    "containerTitle": "Journal of Growth", "date": "2021-03-04", "pages": "10–20", "language": "en", "keywords": ["cash", "health"],
                    "creators": [{ "family": "Doe", "given": "Jane", "ORCID": "https://orcid.org/0000-0002-1825-0097" }],
                    "attachments": [{ "kind": "pdf", "url": "https://example.org/ct.pdf" }]
                }),
                "citation-panel",
            ))
            .unwrap();
        assert!(out.created && !out.existed);
        let s = out.source.unwrap();
        assert_eq!(s.field("doi"), Some("10.1/ct"));
        assert_eq!(s.field("abstract"), Some("We study cash transfers."));
        assert_eq!(s.field("url"), Some("https://example.org/ct"));
        assert_eq!(s.field("oaUrl"), Some("https://example.org/ct.pdf"));
        assert_eq!(s.field("date"), Some("2021-03-04"));
        assert_eq!(s.fields.get("year"), Some(&json!(2021)));
        assert_eq!(s.field("pages"), Some("10–20"));
        let origins = store.source_origins(&s.id).unwrap();
        assert_eq!(origins.fields["abstract"]["origin"]["kind"], "citation-panel");
        assert_eq!(origins.records[0].record["keywords"], json!(["cash", "health"]));
        let orcid: Option<String> = store.read().unwrap().query_row("SELECT p.orcid FROM source_people sp JOIN people p ON p.id = sp.person_id WHERE sp.source_id = ?1", [&s.id], |r| r.get(0)).unwrap();
        assert_eq!(orcid.as_deref(), Some("0000-0002-1825-0097"));
    }

    #[test]
    fn re_adding_reconciles_instead_of_duplicating() {
        let (_dir, store) = store();
        let existing = source(&store, json!({"kind": "reference", "title": "Cash transfers and child health", "doi": "10.1/ct", "year": 2021, "tags": ["mine"]}));
        let out = store
            .ingest(&request(json!({"title": "Cash Transfers and Child Health", "doi": "10.1/CT", "abstract": "A longer abstract.", "url": "https://example.org/ct", "year": 2021, "tags": ["growth"]}), "web-search"))
            .unwrap();
        assert!(out.existed && !out.created);
        assert_eq!(out.source_id.as_deref(), Some(existing.id.as_str()));
        assert_eq!(out.matched.as_ref().unwrap().by, "doi");
        assert_eq!(out.changed, ["url", "abstract", "tags"]);
        assert!(out.conflicts.is_empty());
        let s = store.source(&existing.id).unwrap().unwrap();
        assert_eq!(s.field("abstract"), Some("A longer abstract."));
        assert_eq!(s.title(), "Cash transfers and child health");
        assert_eq!(s.tags, ["mine", "growth"]);
        assert_eq!(store.list_sources(&Default::default()).unwrap().total, 1);
        // Undo takes the filled fields back.
        assert!(out.entry.is_some());
        store.undo().unwrap();
        assert_eq!(store.source(&existing.id).unwrap().unwrap().field("abstract"), None);
    }

    #[test]
    fn same_title_year_and_author_is_the_same_work() {
        let (_dir, store) = store();
        let existing = source(&store, json!({"kind": "reference", "title": "Poverty traps and growth in rural areas", "year": 2006, "creators": [{"family": "Kraay", "given": "Aart"}]}));
        let out = store.ingest(&request(json!({"title": "Poverty Traps and Growth in Rural Areas", "year": 2006, "authors": ["Aart Kraay"], "abstract": "Traps."}), "database")).unwrap();
        assert_eq!(out.source_id.as_deref(), Some(existing.id.as_str()));
        assert_eq!(out.matched.unwrap().by, "title");
        // Another author's paper of that title is a new source, reported as possible.
        let other = store.ingest(&request(json!({"title": "Poverty traps and growth in rural areas", "year": 2006, "authors": ["Someone Else"]}), "database")).unwrap();
        assert!(other.created);
        assert_ne!(other.source_id.as_deref(), Some(existing.id.as_str()));
        // An arXiv record of a work the library has without any identifier is that work…
        let bare = source(&store, json!({"kind": "reference", "title": "Language models are few-shot learners.", "year": 2020, "creators": [{"family": "Brown", "given": "Tom"}]}));
        let preprint = store.ingest(&request(json!({"title": "Language Models are Few-Shot Learners", "year": 2020, "authors": ["Tom B. Brown"], "arxivId": "2005.14165"}), "web-search")).unwrap();
        assert_eq!(preprint.source_id.as_deref(), Some(bare.id.as_str()));
        assert_eq!(store.source(&bare.id).unwrap().unwrap().field("arxivId"), Some("2005.14165"));
        // … but a published version with its DOI stays apart from the preprint.
        let published = source(&store, json!({"kind": "reference", "title": "Deep residual learning for image recognition", "year": 2016, "doi": "10.1109/cvpr.2016.90", "creators": [{"family": "He"}]}));
        let arxiv = store.ingest(&request(json!({"title": "Deep residual learning for image recognition", "year": 2016, "authors": ["Kaiming He"], "arxivId": "1512.03385"}), "web-search")).unwrap();
        assert_ne!(arxiv.source_id.as_deref(), Some(published.id.as_str()));
    }

    #[test]
    fn precedence_fills_blanks_keeps_fuller_values_and_records_conflicts() {
        let (_dir, store) = store();
        let existing = source(
            &store,
            json!({"kind": "reference", "title": "Health versus income", "doi": "10.1/hi", "date": "2020", "pages": "12", "abstract": "Short", "containerTitle": "Lancet", "isbn": "9780262033848",
                   "creators": [{"family": "Smith", "given": "A."}]}),
        );
        let out = store
            .ingest(&request(
                json!({"doi": "10.1/hi", "title": "Health versus income", "date": "2020-05-01", "pages": "12–30", "abstract": "Short, and then much longer with the rest of the text.",
                       "containerTitle": "The BMJ", "isbn": "0-262-03384-4, 9781234567897", "pmid": "123",
                       "creators": [{"family": "Smith", "given": "Alan"}, {"family": "Jones", "given": "B."}]}),
                "openalex",
            ))
            .unwrap();
        let s = store.source(&existing.id).unwrap().unwrap();
        assert_eq!(s.field("date"), Some("2020-05-01"));
        assert_eq!(s.field("pages"), Some("12–30"));
        assert_eq!(s.field("abstract"), Some("Short, and then much longer with the rest of the text."));
        assert_eq!(s.field("pmid"), Some("123"));
        assert_eq!(s.field("containerTitle"), Some("Lancet"), "a different journal is not written over");
        assert_eq!(s.creators.len(), 2, "the full author list replaces the first author");
        assert!(s.field("isbn").unwrap().contains("9781234567897"));
        assert_eq!(out.conflicts.iter().map(|c| c.field.as_str()).collect::<Vec<_>>(), ["containerTitle"]);
        // The conflict waits in the source's review, and the previous abstract is kept.
        let proposal = store.conflict_proposal(&existing.id).unwrap();
        assert_eq!(proposal.changes.len(), 1);
        assert_eq!(proposal.changes[0].new, json!("The BMJ"));
        assert!(!proposal.changes[0].selected);
        assert_eq!(store.source_origins(&existing.id).unwrap().fields["abstract"]["previous"], json!("Short"));
        store.resolve_conflicts(&ConflictDecision { id: existing.id.clone(), apply: [("containerTitle".to_string(), json!("The BMJ"))].into_iter().collect(), dismiss: vec![] }).unwrap();
        assert_eq!(store.source(&existing.id).unwrap().unwrap().field("containerTitle"), Some("The BMJ"));
        assert!(store.conflict_proposal(&existing.id).unwrap().changes.is_empty());
    }

    #[test]
    fn hand_edited_fields_are_never_written() {
        let (_dir, store) = store();
        let existing = source(&store, json!({"kind": "reference", "title": "Rivers", "doi": "10.1/rv"}));
        let edit = crate::BatchEdit { patch: json!({"abstract": "", "title": "Rivers of the world"}).as_object().cloned().unwrap(), by_hand: true, ..Default::default() };
        store.edit_sources(std::slice::from_ref(&existing.id), &edit, None).unwrap();
        let out = store.ingest(&request(json!({"doi": "10.1/rv", "title": "Rivers", "abstract": "About rivers."}), "web-search")).unwrap();
        let s = store.source(&existing.id).unwrap().unwrap();
        assert_eq!(s.title(), "Rivers of the world");
        assert_eq!(s.field("abstract"), None);
        let fields: Vec<&str> = out.conflicts.iter().map(|c| c.field.as_str()).collect();
        assert!(fields.contains(&"abstract") && fields.contains(&"title"));
        assert!(out.conflicts.iter().all(|c| c.edited));
    }

    #[test]
    fn a_placeholder_title_gives_way_and_a_shorter_abstract_does_not() {
        let (_dir, store) = store();
        let page = source(&store, json!({"kind": "web", "itemType": "webpage", "title": "https://example.org/a", "url": "https://example.org/a", "abstract": "The full abstract of the page, long."}));
        let out = store.ingest(&request(json!({"url": "https://www.example.org/a?utm_source=x", "title": "A real title", "abstract": "The full abstract"}), "browser")).unwrap();
        assert_eq!(out.source_id.as_deref(), Some(page.id.as_str()));
        let s = store.source(&page.id).unwrap().unwrap();
        assert_eq!(s.title(), "A real title");
        assert_eq!(s.field("abstract"), Some("The full abstract of the page, long."));
        assert!(out.conflicts.is_empty());
    }

    #[test]
    fn an_inbox_work_keeps_its_record_and_joins_the_library_with_it() {
        let (_dir, store) = store();
        let mut req = request(json!({"title": "Saved for later reading", "doi": "10.1/later", "abstract": "Kept.", "pages": "1-9", "volume": "4", "language": "de"}), "web-search");
        req.target.to = Some("inbox".into());
        let out = store.ingest(&req).unwrap();
        assert_eq!(out.state, "inbox");
        let item = out.item_id.unwrap();
        let added = store.add_inbox_items(&[item], &[]).unwrap();
        let s = store.source(&added.added[0].source_id).unwrap().unwrap();
        assert_eq!(s.field("abstract"), Some("Kept."));
        assert_eq!(s.field("pages"), Some("1-9"));
        assert_eq!(s.field("volume"), Some("4"));
        assert_eq!(s.field("language"), Some("de"));
        assert_eq!(store.source_origins(&s.id).unwrap().records.len(), 1);
        // The library has it now: saving it to the Inbox again fills the library source.
        let mut again = request(json!({"title": "Saved for later reading", "doi": "10.1/later", "url": "https://example.org/later"}), "database");
        again.target.to = Some("inbox".into());
        let out = store.ingest(&again).unwrap();
        assert_eq!(out.state, "library");
        assert_eq!(store.source(&s.id).unwrap().unwrap().field("url"), Some("https://example.org/later"));
    }

    #[test]
    fn a_link_to_a_source_with_another_doi_is_another_work() {
        let (_dir, store) = store();
        source(&store, json!({"kind": "reference", "title": "One", "doi": "10.1/one", "url": "https://example.org/issue"}));
        let out = store.ingest(&request(json!({"title": "Two entirely different things", "doi": "10.1/two", "url": "https://example.org/issue"}), "web-search")).unwrap();
        assert!(out.created);
    }

    #[test]
    fn candidates_fill_each_other() {
        let mut mine = candidate(json!({"title": "T", "abstract": "", "creators": [{"family": "Doe"}]}));
        mine.fill_from(&candidate(json!({"title": "Other", "abstract": "From the lookup", "creators": [{"family": "Doe", "orcid": "0000-0002-1825-0097"}], "keywords": ["k"]})));
        assert_eq!(mine.fields["title"], "T");
        assert_eq!(mine.fields["abstract"], "From the lookup");
        assert_eq!(mine.creators[0].orcid.as_deref(), Some("0000-0002-1825-0097"));
        assert_eq!(mine.keywords, ["k"]);
    }
}
