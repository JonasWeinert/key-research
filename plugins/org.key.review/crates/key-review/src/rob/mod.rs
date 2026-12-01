//! Risk-of-bias and appraisal tools as data packages (docs/program/review-v2.md §2): each
//! carries its citation, licence, items with their answer options, the judgement algorithm and
//! what reports cite. `label` is always Key's own short label; `wording` is the official text,
//! present only where the licence allows Key to ship it and once vendored (rob-tools/wording).
pub mod algorithms;
pub mod classic;
pub mod db;
pub mod report;

use serde::{Deserialize, Serialize};
use serde_json::Value as Json;
use std::collections::BTreeMap;

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Citation {
    /// A Key citation token (`[@key]`); the tool's library source carries the key.
    pub token: String,
    /// The formatted reference (Vancouver), for reports read outside Key.
    pub reference: String,
    pub csl: Json,
}

impl Citation {
    pub fn key(&self) -> &str {
        self.token.trim_start_matches("[@").trim_end_matches(']')
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Licence {
    pub name: String,
    pub url: String,
    /// Where the licence statement was read.
    pub source: String,
    pub checked: String,
    /// `verbatim`: the official wording may be shipped unmodified; `labels`: only Key's labels.
    pub wording: String,
    pub attribution: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Choice {
    pub id: String,
    pub label: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Level {
    pub id: String,
    pub label: String,
    pub tone: String,
    pub symbol: String,
}

/// When a conditional item is asked.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(untagged)]
pub enum Condition {
    Item { item: String, r#in: Vec<String> },
    Any { any: Vec<Condition> },
    All { all: Vec<Condition> },
}

impl Condition {
    pub fn holds(&self, answers: &BTreeMap<String, String>) -> bool {
        match self {
            Condition::Item { item, r#in } => answers.get(item).is_some_and(|a| r#in.contains(a)),
            Condition::Any { any } => any.iter().any(|c| c.holds(answers)),
            Condition::All { all } => all.iter().all(|c| c.holds(answers)),
        }
    }
    fn items(&self, out: &mut Vec<String>) {
        match self {
            Condition::Item { item, .. } => out.push(item.clone()),
            Condition::Any { any: list } | Condition::All { all: list } => list.iter().for_each(|c| c.items(out)),
        }
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Item {
    pub id: String,
    pub label: String,
    /// The official wording, unmodified (null until vendored, or where the licence forbids it).
    pub wording: Option<String>,
    pub answers: String,
    pub ask: Option<Condition>,
    /// AMSTAR 2's critical domains.
    pub critical: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Domain {
    pub id: String,
    pub short: String,
    pub label: String,
    pub algorithm: String,
    /// QUADAS-2: the domain also gets an applicability judgement.
    pub applicability: bool,
    pub items: Vec<Item>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Tool {
    pub id: String,
    pub name: String,
    pub title: String,
    pub version: String,
    pub design: String,
    /// `result` (one assessment per outcome result) or `study`.
    pub level: String,
    pub url: String,
    pub citation: Citation,
    pub licence: Licence,
    pub answers: BTreeMap<String, Vec<Choice>>,
    pub levels: Vec<Level>,
    pub domains: Vec<Domain>,
    pub overall: String,
    /// Scored tools (Newcastle–Ottawa) count stars instead of judging levels.
    pub scored: bool,
    pub items_pending: Option<String>,
    /// A draft version the developers expect to refine (offered as an option, labelled so).
    pub draft: bool,
}

const PACKAGES: &[&str] = &[
    include_str!("../../rob-tools/rob2.json"),
    include_str!("../../rob-tools/robins-i.json"),
    include_str!("../../rob-tools/robins-i-v2.json"),
    include_str!("../../rob-tools/robins-e.json"),
    include_str!("../../rob-tools/quadas2.json"),
    include_str!("../../rob-tools/quadas3.json"),
    include_str!("../../rob-tools/nos-cohort.json"),
    include_str!("../../rob-tools/nos-case-control.json"),
    include_str!("../../rob-tools/amstar2.json"),
];

/// Official wording files, by tool id (item id → text), vendored by
/// plugins/org.key.review/scripts/rob-wording.mjs where the licence allows.
const WORDING: &[(&str, &str)] = &[("rob2", include_str!("../../rob-tools/wording/rob2.json")), ("amstar2", include_str!("../../rob-tools/wording/amstar2.json")), ("robins-i", include_str!("../../rob-tools/wording/robins-i.json")), ("robins-e", include_str!("../../rob-tools/wording/robins-e.json")), ("robins-i-v2", include_str!("../../rob-tools/wording/robins-i-v2.json"))];

fn wording(tool: &str) -> Option<BTreeMap<String, String>> {
    let text = WORDING.iter().find(|(id, _)| *id == tool)?.1;
    serde_json::from_str(text).ok()
}

impl Tool {
    pub fn parse(text: &str) -> Result<Tool, String> {
        let mut tool: Tool = serde_json::from_str(text).map_err(|e| e.to_string())?;
        if let Some(words) = wording(&tool.id).filter(|_| tool.licence.wording == "verbatim") {
            for item in tool.domains.iter_mut().flat_map(|d| d.items.iter_mut()) {
                item.wording = words.get(&item.id).cloned();
            }
        }
        tool.validate()?;
        Ok(tool)
    }

    /// Checks a package: ids unique, answer sets and algorithms known, conditions refer to
    /// earlier items, wording only where the licence allows it.
    pub fn validate(&self) -> Result<(), String> {
        let fail = |why: String| Err(format!("{}: {why}", self.id));
        if self.id.is_empty() || self.citation.token.is_empty() || self.licence.name.is_empty() || self.url.is_empty() {
            return fail("a tool names its id, citation token, licence and official URL".into());
        }
        if !matches!(self.licence.wording.as_str(), "verbatim" | "labels") {
            return fail("licence.wording is verbatim or labels".into());
        }
        if !algorithms::known_overall(&self.overall) {
            return fail(format!("unknown overall algorithm {}", self.overall));
        }
        let mut seen: Vec<String> = Vec::new();
        for d in &self.domains {
            if !algorithms::known_domain(&d.algorithm) {
                return fail(format!("unknown domain algorithm {}", d.algorithm));
            }
            for item in &d.items {
                if seen.contains(&item.id) {
                    return fail(format!("item {} twice", item.id));
                }
                if !self.answers.contains_key(&item.answers) {
                    return fail(format!("item {}: unknown answer set {}", item.id, item.answers));
                }
                if item.wording.is_some() && self.licence.wording != "verbatim" {
                    return fail(format!("item {}: the licence does not allow shipping the wording", item.id));
                }
                if let Some(ask) = &item.ask {
                    let mut refs = Vec::new();
                    ask.items(&mut refs);
                    if let Some(r) = refs.iter().find(|r| !seen.contains(r)) {
                        return fail(format!("item {} is asked after {r}, which comes later or does not exist", item.id));
                    }
                }
                seen.push(item.id.clone());
            }
        }
        if !self.scored && self.levels.is_empty() {
            return fail("a judged tool lists its levels".into());
        }
        Ok(())
    }

    pub fn item(&self, id: &str) -> Option<(&Domain, &Item)> {
        self.domains.iter().find_map(|d| d.items.iter().find(|i| i.id == id).map(|i| (d, i)))
    }
    pub fn domain(&self, id: &str) -> Option<&Domain> {
        self.domains.iter().find(|d| d.id == id)
    }
    pub fn level(&self, id: &str) -> Option<&Level> {
        self.levels.iter().find(|l| l.id == id)
    }
    pub fn choices(&self, item: &Item) -> &[Choice] {
        self.answers.get(&item.answers).map(Vec::as_slice).unwrap_or(&[])
    }
    /// Whether an item is asked given the answers so far.
    pub fn asked(item: &Item, answers: &BTreeMap<String, String>) -> bool {
        item.ask.as_ref().is_none_or(|c| c.holds(answers))
    }
}

/// Every shipped tool.
pub fn tools() -> Vec<Tool> {
    PACKAGES.iter().map(|text| Tool::parse(text).expect("a shipped risk-of-bias package is valid")).collect()
}

pub fn tool(id: &str) -> Result<Tool, String> {
    tools().into_iter().find(|t| t.id == id).ok_or_else(|| format!("No risk-of-bias tool {id}: {}", tools().iter().map(|t| t.id.clone()).collect::<Vec<_>>().join(", ")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_package_is_valid_and_cites_its_tool() {
        let tools = tools();
        assert_eq!(tools.len(), 9);
        // Licensed verbatim wording is loaded from the official documents, unmodified.
        for id in ["rob2", "amstar2", "robins-i", "robins-e", "robins-i-v2"] {
            let t = tool(id).unwrap();
            assert!(t.domains.iter().flat_map(|d| &d.items).all(|i| i.wording.is_some()), "{id}");
        }
        assert_eq!(tool("rob2").unwrap().item("1.1").unwrap().1.wording.as_deref(), Some("Was the allocation sequence random?"));
        assert_eq!(tool("robins-i").unwrap().domains.iter().map(|d| d.items.len()).collect::<Vec<_>>(), vec![8, 5, 3, 6, 5, 4, 3]);
        assert!(tool("robins-i-v2").unwrap().title.contains("DRAFT"));
        for t in &tools {
            assert!(t.citation.token.starts_with("[@") && t.citation.reference.contains(&t.citation.csl["title"].as_str().unwrap_or("").chars().take(20).collect::<String>()), "{}", t.id);
            assert!(t.licence.source.starts_with("https://"), "{}", t.id);
            // Labels-only tools ship no official wording.
            if t.licence.wording == "labels" {
                assert!(t.domains.iter().flat_map(|d| &d.items).all(|i| i.wording.is_none()), "{}", t.id);
            }
        }
        let rob2 = tool("rob2").unwrap();
        assert_eq!(rob2.domains.iter().map(|d| d.items.len()).collect::<Vec<_>>(), vec![3, 7, 4, 5, 3]);
        assert_eq!(tool("amstar2").unwrap().domains[0].items.iter().filter(|i| i.critical).map(|i| i.id.as_str()).collect::<Vec<_>>(), vec!["2", "4", "7", "9", "11", "13", "15"]);
    }

    #[test]
    fn packages_with_bad_structure_are_refused() {
        let mut t = tool("rob2").unwrap();
        t.domains[1].items.swap(2, 3);
        assert!(t.validate().unwrap_err().contains("asked after"));
        let mut t = tool("quadas2").unwrap();
        t.domains[0].items[0].wording = Some("official text".into());
        assert!(t.validate().unwrap_err().contains("licence"));
        let mut t = tool("rob2").unwrap();
        t.overall = "vibes".into();
        assert!(t.validate().is_err());
    }

    #[test]
    fn conditions_follow_answers() {
        let t = tool("rob2").unwrap();
        let (_, i23) = t.item("2.3").unwrap();
        let mut answers = BTreeMap::new();
        assert!(!Tool::asked(i23, &answers));
        answers.insert("2.1".to_string(), "N".to_string());
        answers.insert("2.2".to_string(), "NI".to_string());
        assert!(Tool::asked(i23, &answers));
        let (_, i43) = t.item("4.3").unwrap();
        answers.insert("4.1".to_string(), "N".to_string());
        answers.insert("4.2".to_string(), "Y".to_string());
        assert!(!Tool::asked(i43, &answers));
    }
}
