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
    /// The number the official form shows ("3.", "a)", "6.1"), where it differs from the id.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub number: Option<String>,
    /// The question a sub-question belongs to, as worded (CASP's "Were all the relevant …").
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stem: Option<String>,
    /// The form's hints for the item ("CONSIDER: …"), each line as worded; only where the
    /// licence allows the wording.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub hints: Vec<String>,
    /// The official template's coloured answers (ROBINS-I 2016): green ones are potential
    /// markers for low risk of bias, red ones for a risk of bias.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub markers: Option<Markers>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Markers {
    pub low: Vec<String>,
    pub risk: Vec<String>,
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
    /// Text the form puts under the domain's heading, as worded.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub intro: Vec<String>,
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
    /// The form's instructions to appraisers and its closing summary prompt, as worded (CASP).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub instructions: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub summary: Vec<String>,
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
    include_str!("../../rob-tools/casp-case-control-study.json"),
    include_str!("../../rob-tools/casp-clinical-prediction-rule.json"),
    include_str!("../../rob-tools/casp-cohort-study.json"),
    include_str!("../../rob-tools/casp-cross-sectional-study.json"),
    include_str!("../../rob-tools/casp-diagnostic-test.json"),
    include_str!("../../rob-tools/casp-economic-evaluation.json"),
    include_str!("../../rob-tools/casp-qualitative.json"),
    include_str!("../../rob-tools/casp-randomised-controlled-trials-rct.json"),
    include_str!("../../rob-tools/casp-systematic-reviews.json"),
    include_str!("../../rob-tools/casp-systematic-reviews-meta-analysis-rct.json"),
    include_str!("../../rob-tools/casp-systematic-reviews-observational-studies.json"),
    include_str!("../../rob-tools/jbi-rct.json"),
    include_str!("../../rob-tools/jbi-quasi-experimental.json"),
    include_str!("../../rob-tools/jbi-analytical-cross-sectional.json"),
    include_str!("../../rob-tools/jbi-case-control.json"),
    include_str!("../../rob-tools/jbi-cohort.json"),
    include_str!("../../rob-tools/jbi-case-series.json"),
    include_str!("../../rob-tools/jbi-case-reports.json"),
    include_str!("../../rob-tools/jbi-prevalence.json"),
    include_str!("../../rob-tools/jbi-qualitative.json"),
    include_str!("../../rob-tools/jbi-diagnostic-test-accuracy.json"),
    include_str!("../../rob-tools/jbi-economic-evaluations.json"),
    include_str!("../../rob-tools/jbi-systematic-reviews.json"),
    include_str!("../../rob-tools/jbi-text-and-opinion.json"),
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
                if (item.wording.is_some() || !item.hints.is_empty() || item.stem.is_some()) && self.licence.wording != "verbatim" {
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
        // A checklist appraised item by item (CASP: overall "none") judges no levels.
        if !self.scored && self.levels.is_empty() && self.overall != "none" {
            return fail("a judged tool lists its levels".into());
        }
        if self.licence.wording != "verbatim" && (!self.instructions.is_empty() || !self.summary.is_empty() || self.domains.iter().any(|d| !d.intro.is_empty())) {
            return fail("the licence does not allow shipping the form's text".into());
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
        assert_eq!(tools.len(), 33);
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

    /// CASP's checklists (CC BY-NC-SA 4.0): the form's wording verbatim (questions, hints,
    /// answer options), its licence statement and its citation, numbered as the forms number them.
    #[test]
    fn casp_checklists_ship_their_wording_with_licence_and_citation() {
        let casp: Vec<Tool> = tools().into_iter().filter(|t| t.id.starts_with("casp-")).collect();
        assert_eq!(casp.len(), 11);
        for t in &casp {
            assert_eq!(t.licence.name, "CC BY-NC-SA 4.0", "{}", t.id);
            assert_eq!(t.licence.wording, "verbatim");
            assert!(t.licence.attribution.starts_with("©CASP this work is licensed under the Creative Commons Attribution"), "{}", t.id);
            assert!(t.licence.source.starts_with("https://casp-uk.net/casp-checklists/CASP-checklist-") && t.licence.source.ends_with(".docx"), "{}", t.id);
            assert!(t.url.starts_with("https://casp-uk.net/casp-tools-checklists/"), "{}", t.id);
            assert!(t.title.starts_with("CASP Checklist: For "), "{}", t.id);
            assert!(t.citation.reference.starts_with("Critical Appraisal Skills Programme (") && t.citation.reference.contains(&t.title), "{}", t.id);
            assert_eq!(t.overall, "none");
            assert!(t.levels.is_empty() && !t.instructions.is_empty() && t.summary[0].starts_with("APPRAISAL SUMMARY"));
            assert_eq!(t.answers["YNCT"].iter().map(|c| c.label.as_str()).collect::<Vec<_>>(), ["Yes", "No", "Can’t Tell"]);
            for item in t.domains.iter().flat_map(|d| &d.items) {
                assert_eq!(item.wording.as_deref(), Some(item.label.as_str()), "{} {}", t.id, item.id);
            }
            // A checklist has a database like any tool, with one answer column per question.
            let schema = db::schema(t);
            assert!(t.domains.iter().flat_map(|d| &d.items).all(|i| schema.columns.iter().any(|c| c.id == db::q(&i.id))));
        }
        let cohort = tool("casp-cohort-study").unwrap();
        let ids: Vec<&str> = cohort.domains.iter().flat_map(|d| d.items.iter().map(|i| i.id.as_str())).collect();
        assert_eq!(ids, ["1", "2", "3", "4", "5a", "5b", "6a", "6b", "7", "8", "9", "10", "11", "12"]);
        let (_, q5a) = cohort.item("5a").unwrap();
        assert_eq!(q5a.wording.as_deref(), Some("(a) Have the authors identified all important confounding factors?"));
        assert_eq!(q5a.hints, ["CONSIDER:", "list the ones you think might be important, and ones the author missed"]);
        assert_eq!(cohort.domains[0].label, "Section A: Are the results valid?");
        // Sub-questions keep the question they belong to; the forms' own numbers stay ids.
        let sr = tool("casp-systematic-reviews-meta-analysis-rct").unwrap();
        let (_, q3a) = sr.item("3a").unwrap();
        assert_eq!(q3a.wording.as_deref(), Some("Searching for primary research studies"));
        assert!(q3a.stem.as_deref().unwrap().starts_with("Were all the relevant primary research studies likely"));
        assert!(sr.item("6.1").is_some() && sr.item("11").is_some());
        // The case-control form's version is its own ("October 2026").
        let cc = tool("casp-case-control-study").unwrap();
        assert_eq!((cc.version.as_str(), cc.citation.token.as_str()), ("October 2026", "[@casp-case-control-study-2026]"));
        // A licence that forbids the wording forbids the form's hints too.
        let mut bad = cohort.clone();
        bad.licence.wording = "labels".into();
        bad.domains[0].items.iter_mut().for_each(|i| i.wording = None);
        assert!(bad.validate().unwrap_err().contains("licence"));
    }

    /// JBI's checklists (free for research, not for redistribution): Key's own short labels
    /// only, JBI's form linked for the wording, the item counts of JBI's current forms, an
    /// overall appraisal (include, exclude, seek further info) and the tool paper's citation.
    #[test]
    fn jbi_checklists_ship_labels_only_with_their_counts_and_citations() {
        let counts = [
            ("rct", 13), ("quasi-experimental", 9), ("analytical-cross-sectional", 8), ("case-control", 10), ("cohort", 11), ("case-series", 10), ("case-reports", 8),
            ("prevalence", 9), ("qualitative", 10), ("diagnostic-test-accuracy", 10), ("economic-evaluations", 11), ("systematic-reviews", 11), ("text-and-opinion", 6),
        ];
        assert_eq!(tools().iter().filter(|t| t.id.starts_with("jbi-")).count(), counts.len());
        for (id, n) in counts {
            let t = tool(&format!("jbi-{id}")).unwrap();
            let questions: Vec<&Item> = t.domains.iter().filter(|d| d.id != "appraisal").flat_map(|d| &d.items).collect();
            assert_eq!(questions.len(), n, "{id}");
            assert_eq!(questions.iter().map(|i| i.id.clone()).collect::<Vec<_>>(), (1..=n).map(|i| i.to_string()).collect::<Vec<_>>(), "{id}");
            assert_eq!(t.licence.wording, "labels", "{id}");
            assert_eq!(t.url, "https://jbi.global/critical-appraisal-tools");
            assert!(t.licence.attribution.contains("JBI") && t.licence.attribution.contains("Key shows only its own short labels"), "{id}");
            assert!(t.citation.token.starts_with("[@") && t.citation.reference.contains("doi:10."), "{id}");
            assert_eq!(t.overall, "none");
            assert_eq!(t.choices(questions[0]).iter().map(|c| c.label.as_str()).collect::<Vec<_>>(), ["Yes", "No", "Unclear", "Not applicable"]);
            let (_, appraisal) = t.item("appraisal").unwrap();
            assert_eq!(t.choices(appraisal).iter().map(|c| c.label.as_str()).collect::<Vec<_>>(), ["Include", "Exclude", "Seek further info"]);
            // Labels, not questions: short, no question marks, no wording, hints or form text.
            for i in t.domains.iter().flat_map(|d| &d.items) {
                assert!(i.label.chars().count() <= 60 && !i.label.contains('?'), "{id} {}: {}", i.id, i.label);
                assert!(i.wording.is_none() && i.hints.is_empty() && i.stem.is_none());
            }
            assert!(t.instructions.is_empty() && t.summary.is_empty());
        }
        // The revised RCT tool (Barker et al. 2023) groups its 13 questions in five domains.
        let rct = tool("jbi-rct").unwrap();
        assert_eq!(rct.domains.iter().filter(|d| d.id != "appraisal").map(|d| d.items.len()).collect::<Vec<_>>(), vec![3, 3, 3, 1, 3]);
        assert!(rct.citation.reference.contains("JBI Evid Synth. 2023;21(3)"));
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
