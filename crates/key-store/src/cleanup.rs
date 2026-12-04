// Field cleanup: values an import or a page left in the wrong shape, found and fixed only when
// the person confirms (the library's "Clean up…" sheet, `library.cleanup.*`).
//
// What is found:
//  - an issue field that holds the volume and the year ("Volume 6, 2014", "Vol. 6, No. 2");
//  - a volume with its label or its issue ("Vol. 12", "12(3)");
//  - an issue with its label ("No. 3", "Issue 4");
//  - pages with their label ("pp. 12–34");
//  - a DOI written as a link or with its "doi:" label;
//  - a title with doubled or stray spaces.
// Each proposal names the fields it changes, old and new; the store works the new values out
// again when they are applied (the renderer only picks fields), in one journaled, undoable step.
use crate::journal::Operation;
use crate::{Result, Store, e, now_ms, patch_source_row, refresh_fts, sync_graph};
use regex::Regex;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json, json};
use std::sync::LazyLock;

/// One field's change.
#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FieldFix {
    pub field: String,
    pub label: String,
    pub old: Json,
    pub new: Json,
}

/// The changes proposed for one source.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupProposal {
    pub id: String,
    pub title: String,
    /// Why, in a few words ("The issue holds the volume and year").
    pub reason: String,
    pub changes: Vec<FieldFix>,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupReport {
    pub proposals: Vec<CleanupProposal>,
    /// Proposals found in all (the list stops at `LIMIT`).
    pub count: usize,
}

/// What the person chose for one source: the fields to change (all when empty).
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CleanupPick {
    pub id: String,
    pub fields: Vec<String>,
}

/// The fields a cleanup reads.
#[derive(Clone, Debug, Default)]
pub struct Fields {
    pub title: Option<String>,
    pub volume: Option<String>,
    pub issue: Option<String>,
    pub pages: Option<String>,
    pub doi: Option<String>,
    pub year: Option<i64>,
}

const LIMIT: usize = 2000;

static VOLUME_ISSUE: LazyLock<Regex> = LazyLock::new(|| {
    // "Volume 6, 2014", "Vol. 6, No. 2", "vol 6 issue 2 (2014)", "Volume 6 Number 2, March 2014".
    Regex::new(r"(?i)^\s*vol(?:ume|\.)?\s*(?P<vol>[0-9]+[a-z]?)\s*[,;:]?\s*(?:(?:no|nr|num(?:ber)?|iss(?:ue)?|heft)\.?\s*(?P<iss>[0-9]+(?:\s*[-–/]\s*[0-9]+)?))?\s*[,;:]?\s*(?:[a-z]+\.?\s+)?\(?(?P<year>(?:1[5-9]|20)[0-9]{2})?\)?\s*\.?\s*$").unwrap()
});
static LABELLED_ISSUE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^\s*(?:no|nr|num(?:ber)?|iss(?:ue)?|heft)\.?\s*(?P<iss>[0-9]+(?:\s*[-–/]\s*[0-9]+)?)\s*\.?\s*$").unwrap());
static VOLUME_PAREN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\s*(?P<vol>[0-9]+[a-zA-Z]?)\s*\(\s*(?P<iss>[0-9]+(?:\s*[-–/]\s*[0-9]+)?)\s*\)\s*$").unwrap());
static PAGES_LABEL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^\s*(?:pp?\.|pages?|s\.|seiten?)\s*(?P<rest>\S.*?)\s*\.?\s*$").unwrap());

fn text(value: &Option<String>) -> Option<&str> {
    value.as_deref().map(str::trim).filter(|v| !v.is_empty())
}

fn fix(field: &str, label: &str, old: Option<&str>, new: impl Into<Json>) -> FieldFix {
    FieldFix { field: field.into(), label: label.into(), old: old.map_or(Json::Null, |o| json!(o)), new: new.into() }
}

/// The fixes for one source's fields, with the reason, or nothing when they are fine.
pub fn propose(fields: &Fields) -> Option<(String, Vec<FieldFix>)> {
    let mut changes: Vec<FieldFix> = Vec::new();
    let mut reasons: Vec<&str> = Vec::new();
    let volume = text(&fields.volume);
    let issue = text(&fields.issue);
    // Volume, issue and year parsed out of the issue or the volume field.
    let mut set_volume: Option<String> = None;
    let mut set_issue: Option<Option<String>> = None;
    let mut set_year: Option<i64> = None;
    let take = |caps: &regex::Captures, from_issue: bool| {
        let vol = caps.name("vol").map(|m| m.as_str().to_string());
        let iss = caps.name("iss").map(|m| m.as_str().split_whitespace().collect::<String>());
        let year = caps.name("year").and_then(|m| m.as_str().parse::<i64>().ok());
        (vol, iss, year, from_issue)
    };
    let parsed = issue
        .and_then(|i| VOLUME_ISSUE.captures(i).map(|c| take(&c, true)))
        .or_else(|| volume.and_then(|v| VOLUME_ISSUE.captures(v).map(|c| take(&c, false))))
        .or_else(|| volume.and_then(|v| VOLUME_PAREN.captures(v).map(|c| take(&c, false))));
    if let Some((vol, iss, year, from_issue)) = parsed {
        // A different volume already there: the issue field is not this one's to rewrite.
        let conflict = from_issue && volume.is_some_and(|v| Some(v) != vol.as_deref());
        let issue_conflict = !from_issue && iss.is_some() && issue.is_some_and(|i| Some(i) != iss.as_deref());
        if !conflict && !issue_conflict {
            if vol.as_deref() != volume {
                set_volume = vol;
            }
            if from_issue {
                set_issue = Some(iss);
            } else if iss.is_some() && issue.is_none() {
                set_issue = Some(iss);
            }
            if fields.year.is_none() {
                set_year = year;
            }
            reasons.push(if from_issue { "The issue holds the volume" } else { "The volume holds a label or the issue" });
        }
    } else if let Some(caps) = issue.and_then(|i| LABELLED_ISSUE.captures(i)) {
        set_issue = Some(Some(caps["iss"].split_whitespace().collect()));
        reasons.push("The issue has a label");
    }
    if let Some(v) = set_volume {
        changes.push(fix("volume", "Volume", volume, v));
    }
    if let Some(i) = set_issue {
        if i.as_deref() != issue {
            changes.push(fix("issue", "Issue", issue, i.map_or(json!(""), Json::from)));
        }
    }
    if let Some(y) = set_year {
        changes.push(FieldFix { field: "year".into(), label: "Year".into(), old: Json::Null, new: json!(y) });
    }
    if let Some(pages) = text(&fields.pages) {
        if let Some(caps) = PAGES_LABEL.captures(pages) {
            let rest = caps["rest"].to_string();
            if rest.chars().next().is_some_and(|c| c.is_ascii_alphanumeric()) && rest != pages {
                changes.push(fix("pages", "Pages", Some(pages), rest));
                reasons.push("The pages have a label");
            }
        }
    }
    if let Some(doi) = text(&fields.doi) {
        if let Some(bare) = crate::normalize::doi(doi) {
            // Keep the DOI's own letter case: only the link or label in front goes.
            let at = doi.to_lowercase().find(&bare);
            let kept = at.map(|at| doi[at..at + bare.len()].to_string()).unwrap_or(bare);
            if kept != doi {
                changes.push(fix("doi", "DOI", Some(doi), kept));
                reasons.push("The DOI is written as a link");
            }
        }
    }
    if let Some(title) = fields.title.as_deref().filter(|t| !t.trim().is_empty()) {
        let tidy = title.split_whitespace().collect::<Vec<_>>().join(" ");
        if tidy != title {
            changes.push(fix("title", "Title", Some(title), tidy));
            reasons.push("The title has stray spaces");
        }
    }
    (!changes.is_empty()).then(|| (reasons.join("; "), changes))
}

/// Rows that may need a fix (the rest are skipped without parsing).
const CANDIDATES: &str = "SELECT id, title, volume, issue, pages, doi, year FROM sources
    WHERE trashed_at IS NULL AND merged_into IS NULL AND (
      (issue IS NOT NULL AND issue GLOB '*[A-Za-z]*') OR (volume IS NOT NULL AND (volume GLOB '*[A-Za-z][A-Za-z]*' OR volume GLOB '*[A-Za-z].*' OR volume LIKE '%(%'))
      OR (pages IS NOT NULL AND pages GLOB '*[A-Za-z]*') OR (doi IS NOT NULL AND (doi LIKE 'http%' OR lower(doi) LIKE 'doi%' OR doi LIKE '% %'))
      OR (title IS NOT NULL AND (title LIKE '%  %' OR title LIKE ' %' OR title LIKE '% ' OR title GLOB '*[\t\n]*')))";

fn read_fields(r: &rusqlite::Row) -> rusqlite::Result<(String, Fields)> {
    Ok((r.get(0)?, Fields { title: r.get(1)?, volume: r.get(2)?, issue: r.get(3)?, pages: r.get(4)?, doi: r.get(5)?, year: r.get(6)? }))
}

impl Store {
    /// The fixes the library's fields could use (`ids`: only these sources).
    pub fn cleanup_proposals(&self, ids: Option<&[String]>) -> Result<CleanupReport> {
        let db = self.read()?;
        let rows: Vec<(String, Fields)> = match ids {
            Some(ids) => {
                let mut out = Vec::new();
                for id in ids {
                    let sql = format!("{CANDIDATES} AND id = ?1");
                    if let Some(row) = db.query_row(&sql, [id], read_fields).optional().map_err(e)? {
                        out.push(row);
                    }
                }
                out
            }
            None => {
                let mut statement = db.prepare(&format!("{CANDIDATES} ORDER BY added_at")).map_err(e)?;
                statement.query_map([], read_fields).map_err(e)?.collect::<std::result::Result<_, _>>().map_err(e)?
            }
        };
        let mut report = CleanupReport::default();
        for (id, fields) in rows {
            if let Some((reason, changes)) = propose(&fields) {
                report.count += 1;
                if report.proposals.len() < LIMIT {
                    report.proposals.push(CleanupProposal { id, title: fields.title.unwrap_or_default(), reason, changes });
                }
            }
        }
        Ok(report)
    }

    /// Applies the chosen fixes, worked out again from the sources as they are now: one
    /// journaled step the person can undo.
    pub fn apply_cleanup(&self, picks: &[CleanupPick]) -> Result<Operation> {
        if picks.len() > 20_000 {
            return Err("Too many sources".into());
        }
        let ids: Vec<String> = picks.iter().map(|p| p.id.clone()).collect();
        let label = if ids.len() == 1 { "Clean up 1 source".to_string() } else { format!("Clean up {} sources", ids.len()) };
        let (affected, entry) = self.journaled("edit", &label, &ids, |db, _| {
            let now = now_ms();
            let mut affected = 0;
            for pick in picks {
                let sql = format!("{CANDIDATES} AND id = ?1");
                let Some((_, fields)) = db.query_row(&sql, params![pick.id], read_fields).optional().map_err(e)? else { continue };
                let Some((_, changes)) = propose(&fields) else { continue };
                let mut patch = Map::new();
                for change in changes {
                    if pick.fields.is_empty() || pick.fields.contains(&change.field) {
                        patch.insert(change.field, change.new);
                    }
                }
                if patch.is_empty() {
                    continue;
                }
                patch_source_row(db, &pick.id, &patch, now)?;
                sync_graph(db, &pick.id, Some(&patch))?;
                refresh_fts(db, &pick.id)?;
                affected += 1;
            }
            Ok(affected)
        })?;
        Ok(Operation { affected, entry })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fields(volume: Option<&str>, issue: Option<&str>, year: Option<i64>) -> Fields {
        Fields { volume: volume.map(String::from), issue: issue.map(String::from), year, ..Default::default() }
    }
    fn changed(fixes: &[FieldFix]) -> Vec<(String, Json)> {
        fixes.iter().map(|f| (f.field.clone(), f.new.clone())).collect()
    }

    #[test]
    fn an_issue_holding_the_volume_and_year_is_split() {
        let (reason, fixes) = propose(&fields(None, Some("Volume 6, 2014"), None)).unwrap();
        assert_eq!(reason, "The issue holds the volume");
        assert_eq!(changed(&fixes), vec![("volume".into(), json!("6")), ("issue".into(), json!("")), ("year".into(), json!(2014))]);
        let (_, fixes) = propose(&fields(Some("6"), Some("Vol. 6, No. 2"), Some(2014))).unwrap();
        assert_eq!(changed(&fixes), vec![("issue".into(), json!("2"))]);
        let (_, fixes) = propose(&fields(None, Some("vol 12 issue 3-4 (2019)"), None)).unwrap();
        assert_eq!(changed(&fixes), vec![("volume".into(), json!("12")), ("issue".into(), json!("3-4")), ("year".into(), json!(2019))]);
        // Another volume already there: left alone.
        assert!(propose(&fields(Some("7"), Some("Volume 6, 2014"), None)).is_none());
    }

    #[test]
    fn labels_on_volume_issue_pages_and_doi_go_and_good_values_stay() {
        let (_, fixes) = propose(&fields(Some("12(3)"), None, Some(2020))).unwrap();
        assert_eq!(changed(&fixes), vec![("volume".into(), json!("12")), ("issue".into(), json!("3"))]);
        let (_, fixes) = propose(&fields(Some("Vol. 12"), None, Some(2020))).unwrap();
        assert_eq!(changed(&fixes), vec![("volume".into(), json!("12"))]);
        let (_, fixes) = propose(&fields(None, Some("No. 3"), None)).unwrap();
        assert_eq!(changed(&fixes), vec![("issue".into(), json!("3"))]);
        let f = Fields { pages: Some("pp. 12–34".into()), doi: Some("https://doi.org/10.1000/ABC.1".into()), title: Some("A  title ".into()), ..Default::default() };
        let (_, fixes) = propose(&f).unwrap();
        assert_eq!(changed(&fixes), vec![("pages".into(), json!("12–34")), ("doi".into(), json!("10.1000/ABC.1")), ("title".into(), json!("A title"))]);
        for good in [fields(Some("12"), Some("3"), Some(2020)), fields(Some("12"), Some("Suppl 1"), None), fields(Some("A"), Some("3-4"), None)] {
            assert!(propose(&good).is_none(), "{good:?}");
        }
        assert!(propose(&Fields { pages: Some("e1234".into()), doi: Some("10.1/x".into()), ..Default::default() }).is_none());
    }

    #[test]
    fn proposals_are_applied_only_as_chosen_and_undone_in_one_step() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let add = |v: Json| store.insert_source(serde_json::from_value(v).unwrap()).unwrap().id;
        let a = add(json!({"kind": "reference", "title": "Rural water", "issue": "Volume 6, 2014"}));
        let b = add(json!({"kind": "reference", "title": "Poverty traps", "volume": "12", "issue": "3", "year": 2006}));
        let c = add(json!({"kind": "reference", "title": "Cities", "pages": "pp. 1-9", "doi": "doi:10.1/C"}));
        let report = store.cleanup_proposals(None).unwrap();
        assert_eq!(report.count, 2);
        assert!(report.proposals.iter().all(|p| p.id != b));
        // Nothing changes until applied.
        assert_eq!(store.source(&a).unwrap().unwrap().field("issue"), Some("Volume 6, 2014"));
        let op = store.apply_cleanup(&[CleanupPick { id: a.clone(), fields: vec![] }, CleanupPick { id: c.clone(), fields: vec!["doi".into()] }]).unwrap();
        assert_eq!(op.affected, 2);
        let s = store.source(&a).unwrap().unwrap();
        assert_eq!((s.field("volume"), s.field("issue"), s.fields.get("year").and_then(Json::as_i64)), (Some("6"), None, Some(2014)));
        let s = store.source(&c).unwrap().unwrap();
        assert_eq!((s.field("doi"), s.field("pages")), (Some("10.1/C"), Some("pp. 1-9")), "only the chosen field");
        assert_eq!(store.cleanup_proposals(None).unwrap().count, 1, "the pages are still offered");
        store.undo().unwrap();
        assert_eq!(store.source(&a).unwrap().unwrap().field("issue"), Some("Volume 6, 2014"));
        assert_eq!(store.source(&c).unwrap().unwrap().field("doi"), Some("doi:10.1/C"));
    }
}
