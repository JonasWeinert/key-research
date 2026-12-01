//! A review's spec: which databases it is made of, the team, the protocol, the searches, the
//! analyses and the outputs placed in documents. One K2 plugin-data record per review
//! (collection `reviews`, scope plugin; the manifest's `data`).
use key_store::Store;
use key_store::plugin_data::{Declaration, NoUpgrader, PluginId, RecordWrite};
use serde::{Deserialize, Serialize};
use serde_json::{Value as Json, json};
use std::collections::BTreeMap;

pub const PLUGIN: &str = "org.key.review";
pub const COLLECTION: &str = "reviews";

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct ReviewSpec {
    pub id: String,
    pub title: String,
    pub created_at: i64,
    pub databases: ReviewDatabases,
    pub team: Vec<Person>,
    pub protocol: Protocol,
    pub searches: Vec<Search>,
    pub analyses: Vec<AnalysisSpec>,
    pub outputs: Vec<OutputRecord>,
    /// Review-level state beyond the databases: protocol versions, pilots, assignments, saved
    /// search strategies, duplicate pairs to check (port/bridge.rs reads and writes it).
    pub extra: Extra,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Extra {
    pub archived: bool,
    pub created_by: String,
    pub updated_at: i64,
    /// Protocol versions: `{id, number, at, actor, note, protocol}` (the classic protocol).
    pub versions: Vec<Json>,
    /// Likely duplicate pairs to check: `{a, b, score, reason}`.
    pub pairs: Vec<Json>,
    /// Screening pilots and assignments (`Pilot`, `Assignment`).
    pub pilots: Vec<Json>,
    pub assignments: Vec<Json>,
    /// Saved database search strategies: `{id, name, query, connectors, runs: […]}`.
    pub strategies: Vec<Json>,
    /// Saved analysis specifications of the classic analysis panel.
    pub analyses: Vec<Json>,
    /// Old exclusion reason ids and the criteria they became.
    pub aliases: BTreeMap<String, String>,
    /// Risk-of-bias tools saved or deleted in this review (the assessor model's custom tools):
    /// each save as it was made (`port::rob_db`), so every version stays readable.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub rob_tools: Vec<Json>,
    /// The assessor model's set-up (assessors, blinding, default tool), each change as made.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub rob_setup: Vec<Json>,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct ReviewDatabases {
    pub records: String,
    pub extraction: Vec<String>,
    /// Tool id → database id.
    pub rob: BTreeMap<String, String>,
    /// GRADE ratings of outcomes (port/grade_db.rs); empty until an outcome is rated.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub grade: String,
    /// The protocol's extraction forms (form id → database id; port/form_db.rs). Each is also
    /// in `extraction`. Made when a form gets its first answer.
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub forms: BTreeMap<String, String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Person {
    pub id: String,
    pub name: String,
    /// `lead`, `reviewer` or `arbiter`.
    pub role: String,
    /// The finer roles: `owner`, `reviewer`, `tiebreaker` (a person may hold several).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub roles: Vec<String>,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub initials: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Protocol {
    pub question: String,
    /// Population, intervention/exposure, comparator, outcomes, study designs.
    pub pico: BTreeMap<String, String>,
    pub eligibility: Vec<Criterion>,
    pub registration: String,
    /// How many reviewers screen each record independently.
    pub reviewers_per_record: usize,
    /// Reviewers do not see each other's decisions.
    pub blind: bool,
    /// Review type: `systematic`, `scoping`, `rapid`, `umbrella`.
    pub kind: String,
    /// Everything else the protocol says: the question's framework and parts, criteria with
    /// their stages and metadata rules, screening rules per stage, keywords, labels and their
    /// keys, shortcuts, the protocol plan, notes (port/bridge.rs maps it to the full protocol).
    #[serde(flatten)]
    pub more: serde_json::Map<String, Json>,
}

impl Default for Protocol {
    fn default() -> Self {
        Protocol { question: String::new(), pico: BTreeMap::new(), eligibility: Vec::new(), registration: String::new(), reviewers_per_record: 2, blind: true, kind: "systematic".into(), more: Default::default() }
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Criterion {
    pub id: String,
    pub label: String,
    /// `include` or `exclude`; exclusion criteria are the exclusion reasons.
    pub kind: String,
}

/// One search that delivered records: a database run, a library filter, other methods.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Search {
    pub id: String,
    pub label: String,
    /// `database` (a literature run), `register`, `library`, `citations` or `other`.
    pub kind: String,
    pub run_id: Option<String>,
    pub connector: Option<String>,
    pub query: String,
    pub at: i64,
    /// Records the search returned.
    pub found: usize,
    /// Rows it added (others were duplicates of rows already there).
    pub added: usize,
    /// Removed with its records (they stay in the database, out of every count).
    pub removed: bool,
    /// What the import recorded beyond this: PRISMA group, file name, strategy, per-database
    /// counts and kinds, the date searched, duplicates the run removed, a note.
    #[serde(flatten)]
    pub more: serde_json::Map<String, Json>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct AnalysisSpec {
    pub id: String,
    pub label: String,
    /// The extraction database and its effect mapping.
    pub database: String,
    pub mapping: crate::extraction::EffectMapping,
    pub options: crate::analysis::ModelOptions,
    pub last: BTreeMap<String, Json>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct OutputRecord {
    pub id: String,
    pub kind: String,
    pub options: Json,
    pub inserted: Vec<Json>,
}

fn plugin() -> PluginId {
    PluginId::new(PLUGIN).expect("the review's plugin id")
}

/// The manifest's `data` section, declared on first use in a workspace.
pub fn declaration() -> Declaration {
    serde_json::from_value(json!({ "version": 1, "collections": [{ "name": COLLECTION, "scope": "plugin", "schema": { "type": "object" } }, { "name": "journal", "scope": "plugin", "schema": { "type": "object" } }] }))
        .expect("the review's data declaration")
}

pub struct Specs<'a>(pub &'a Store);

impl Specs<'_> {
    pub fn ensure_declared(&self) -> Result<(), String> {
        self.ensure()
    }
    fn ensure(&self) -> Result<(), String> {
        let current = self.0.plugin_data_declaration(&plugin())?;
        if current.as_ref().is_none_or(|(state, d)| state != "active" || *d != declaration()) {
            self.0.declare_plugin_data(&plugin(), &declaration())?;
        }
        Ok(())
    }
    pub fn list(&self) -> Result<Vec<ReviewSpec>, String> {
        self.ensure()?;
        let mut out = Vec::new();
        let mut cursor: Option<String> = None;
        loop {
            let page = self.0.list_plugin_records(&plugin(), COLLECTION, None, Some(200), cursor.as_deref(), &NoUpgrader)?;
            out.extend(page.records.into_iter().filter_map(|r| serde_json::from_value::<ReviewSpec>(r.data).ok()));
            match page.cursor {
                Some(next) => cursor = Some(next),
                None => break,
            }
        }
        out.sort_by_key(|r| std::cmp::Reverse(r.created_at));
        Ok(out)
    }
    pub fn get(&self, id: &str) -> Result<ReviewSpec, String> {
        self.ensure()?;
        let record = self.0.plugin_record(&plugin(), COLLECTION, id, &NoUpgrader)?.ok_or_else(|| format!("No review {id}"))?;
        serde_json::from_value(record.data).map_err(|e| e.to_string())
    }
    pub fn save(&self, spec: &ReviewSpec) -> Result<(), String> {
        self.ensure()?;
        let data = serde_json::to_value(spec).map_err(|e| e.to_string())?;
        self.0.put_plugin_record(&plugin(), &RecordWrite { collection: COLLECTION.into(), id: Some(spec.id.clone()), item: None, data, expected_revision: None }, false)?;
        Ok(())
    }
    pub fn delete(&self, id: &str) -> Result<bool, String> {
        self.ensure()?;
        Ok(self.0.delete_plugin_record(&plugin(), COLLECTION, id, None, false)?)
    }
    /// Reads, changes and saves a spec.
    pub fn update<T>(&self, id: &str, change: impl FnOnce(&mut ReviewSpec) -> Result<T, String>) -> Result<(ReviewSpec, T), String> {
        let mut spec = self.get(id)?;
        let out = change(&mut spec)?;
        self.save(&spec)?;
        Ok((spec, out))
    }
}

impl ReviewSpec {
    pub fn person(&self, id: &str) -> Result<&Person, String> {
        self.team.iter().find(|p| p.id == id).ok_or_else(|| format!("{id} is not on this review's team"))
    }
    /// Who may see every entry and resolve conflicts.
    pub fn arbiters(&self) -> Vec<String> {
        self.team.iter().filter(|p| p.role == "lead" || p.role == "arbiter").map(|p| p.id.clone()).collect()
    }
    pub fn exclusion_reasons(&self) -> Vec<&Criterion> {
        self.protocol.eligibility.iter().filter(|c| c.kind == "exclude").collect()
    }
}
