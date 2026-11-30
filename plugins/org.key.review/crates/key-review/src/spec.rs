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
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct ReviewDatabases {
    pub records: String,
    pub extraction: Vec<String>,
    /// Tool id → database id.
    pub rob: BTreeMap<String, String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Person {
    pub id: String,
    pub name: String,
    /// `lead`, `reviewer` or `arbiter`.
    pub role: String,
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
}

impl Default for Protocol {
    fn default() -> Self {
        Protocol { question: String::new(), pico: BTreeMap::new(), eligibility: Vec::new(), registration: String::new(), reviewers_per_record: 2, blind: true, kind: "systematic".into() }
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
    serde_json::from_value(json!({ "version": 1, "collections": [{ "name": COLLECTION, "scope": "plugin", "schema": { "type": "object" } }] }))
        .expect("the review's data declaration")
}

pub struct Specs<'a>(pub &'a Store);

impl Specs<'_> {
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
