//! PRISMA 2020 flow counts, computed from the records database (one pass over its rows).
use crate::dbs::{self, Databases};
use crate::spec::ReviewSpec;
use serde::{Deserialize, Serialize};
use serde_json::Value as Json;
use std::collections::BTreeMap;

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SourceCount {
    pub id: String,
    pub label: String,
    pub kind: String,
    pub count: usize,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Prisma {
    /// Records identified per database or register search (left column).
    pub databases: Vec<SourceCount>,
    /// Records identified through other methods (citation searching, websites …).
    pub other: Vec<SourceCount>,
    pub identified: usize,
    pub identified_other: usize,
    pub duplicates: usize,
    pub screened: usize,
    pub excluded_screening: usize,
    pub sought: usize,
    pub not_retrieved: usize,
    pub assessed: usize,
    /// Reports excluded at full text, by reason label (unknown reasons under "Reason not recorded").
    pub excluded_reasons: Vec<(String, usize)>,
    pub excluded_fulltext: usize,
    pub included: usize,
    /// Records still being screened (the diagram is final when this is 0).
    pub pending: usize,
}

/// Counts the review's records into PRISMA 2020's boxes.
pub fn counts(dbs: &dyn Databases, spec: &ReviewSpec) -> Result<Prisma, String> {
    let schema = dbs.schema(&spec.databases.records)?;
    let reason_labels: BTreeMap<String, String> = schema
        .columns
        .iter()
        .find(|c| c.id == "reason")
        .and_then(|c| c.config.get("options").and_then(Json::as_array).cloned())
        .unwrap_or_default()
        .iter()
        .filter_map(|o| Some((o.get("id")?.as_str()?.to_string(), o.get("label")?.as_str()?.to_string())))
        .collect();
    let other_kind = |kind: &str| matches!(kind, "citations" | "other" | "website");
    let mut per_search: BTreeMap<String, usize> = BTreeMap::new();
    let mut p = Prisma::default();
    let mut reasons: BTreeMap<String, usize> = BTreeMap::new();
    for row in dbs.rows(&spec.databases.records)? {
        let stage = dbs::text(&row.cells, "stage");
        let first = row.cells.get("found").and_then(Json::as_array).and_then(|f| f.first()).and_then(Json::as_str).unwrap_or("").to_string();
        // A record counts once, for the search that first found it; duplicates are their own rows.
        *per_search.entry(first).or_default() += 1;
        if stage == "duplicate" {
            p.duplicates += 1;
            continue;
        }
        p.screened += 1;
        let tiab = dbs::text(&row.cells, "tiabFinal");
        let ft = dbs::text(&row.cells, "ftFinal");
        if tiab == "out" {
            p.excluded_screening += 1;
            continue;
        }
        if tiab.is_empty() {
            p.pending += 1;
            continue;
        }
        p.sought += 1;
        // A report with a full-text decision was retrieved, whatever its retrieval flag says.
        if ft.is_empty() && dbs::text(&row.cells, "fulltext") == "notRetrieved" {
            p.not_retrieved += 1;
            continue;
        }
        p.assessed += 1;
        match ft.as_str() {
            "out" => {
                p.excluded_fulltext += 1;
                let reason = dbs::text(&row.cells, "reason");
                let label = reason_labels.get(&reason).cloned().unwrap_or_else(|| if reason.is_empty() { "Reason not recorded".into() } else { reason });
                *reasons.entry(label).or_default() += 1;
            }
            "in" => p.included += 1,
            _ => p.pending += 1,
        }
    }
    for search in &spec.searches {
        let count = per_search.remove(&search.id).unwrap_or(0);
        let entry = SourceCount { id: search.id.clone(), label: search.label.clone(), kind: search.kind.clone(), count };
        if other_kind(&search.kind) {
            p.identified_other += count;
            p.other.push(entry);
        } else {
            p.identified += count;
            p.databases.push(entry);
        }
    }
    let unknown: usize = per_search.values().sum();
    if unknown > 0 {
        p.identified += unknown;
        p.databases.push(SourceCount { id: String::new(), label: "Other records".into(), kind: "other".into(), count: unknown });
    }
    let mut reasons: Vec<(String, usize)> = reasons.into_iter().collect();
    reasons.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    p.excluded_reasons = reasons;
    Ok(p)
}
