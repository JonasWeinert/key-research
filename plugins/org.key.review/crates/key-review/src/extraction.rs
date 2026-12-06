//! Extraction databases: the form is the schema (one column per field; formula and rollup
//! columns work as in any database), rows are bound to included studies' library sources, and
//! an effect mapping says which columns feed an analysis.
use crate::metareg::{ModValue, Moderator};
use crate::analysis::AnalysisInput;
use crate::dbs::{self, Databases, column, options};
use crate::meta::StudyData;
use crate::spec::ReviewSpec;
use key_store::ItemRef;
use key_store::databases::{DatabaseOp, Schema};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json, json};
use std::collections::BTreeMap;

/// A form field.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Field {
    pub id: String,
    pub label: String,
    /// text, number, select, multiSelect, checkbox, date, url, formula.
    pub kind: String,
    pub options: Vec<String>,
    /// For formula fields: the formula text.
    pub formula: Option<String>,
}

pub const KINDS: &[&str] = &["text", "number", "select", "multiSelect", "checkbox", "date", "url", "formula"];

/// A form's starting fields: study characteristics and a two-arm outcome.
pub fn default_form() -> Vec<Field> {
    let f = |id: &str, label: &str, kind: &str| Field { id: id.into(), label: label.into(), kind: kind.into(), ..Default::default() };
    vec![
        Field { options: vec!["RCT".into(), "Cluster RCT".into(), "Cohort".into(), "Case-control".into(), "Cross-sectional".into(), "Other".into()], ..f("design", "Design", "select") },
        f("country", "Country", "text"),
        f("setting", "Setting", "text"),
        f("population", "Population", "text"),
        f("intervention", "Intervention", "text"),
        f("comparator", "Comparator", "text"),
        f("outcome", "Outcome", "text"),
        f("followUp", "Follow-up", "text"),
        f("e1", "Events (intervention)", "number"),
        f("n1", "Participants (intervention)", "number"),
        f("e2", "Events (control)", "number"),
        f("n2", "Participants (control)", "number"),
        f("m1", "Mean (intervention)", "number"),
        f("sd1", "SD (intervention)", "number"),
        f("m2", "Mean (control)", "number"),
        f("sd2", "SD (control)", "number"),
        f("notes", "Notes", "text"),
    ]
}

pub fn schema(fields: &[Field]) -> Result<Schema, String> {
    let mut columns = vec![column("study", "Study", "title", json!({}))];
    for f in fields {
        if !KINDS.contains(&f.kind.as_str()) {
            return Err(format!("{}: unknown field kind {}", f.label, f.kind));
        }
        let config = match f.kind.as_str() {
            "select" | "multiSelect" => json!({ "options": options(&f.options.iter().map(|o| (o.as_str(), o.as_str())).collect::<Vec<_>>()) }),
            "formula" => json!({ "formula": f.formula.clone().unwrap_or_default() }),
            _ => json!({}),
        };
        columns.push(column(&f.id, &f.label, &f.kind, config));
    }
    let shown = Json::Array(columns.iter().map(|c| json!({ "id": c.id, "width": if c.id == "study" { 240 } else { 140 }, "hidden": false, "pinned": c.id == "study" })).collect());
    let schema = Schema { columns, title_column: "study".into(), done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None, views: vec![json!({ "id": "form", "name": "Studies", "layout": "table", "filter": null, "sorts": [], "group": null, "columns": shown })] };
    schema.validate()?;
    Ok(schema)
}

/// Creates an extraction database for the review.
pub fn create(dbs: &dyn Databases, spec: &mut ReviewSpec, title: &str, fields: &[Field]) -> Result<String, String> {
    let id = dbs.create(&format!("{} · {}", spec.title, if title.is_empty() { "Extraction" } else { title }), &schema(fields)?)?;
    spec.databases.extraction.push(id.clone());
    Ok(id)
}

/// The label of a study: "First author year".
pub fn study_label(cells: &Map<String, Json>) -> String {
    let authors = dbs::text(cells, "authors");
    let first = authors.split("; ").next().unwrap_or("").split(',').next().unwrap_or("").trim().to_string();
    let first = if first.is_empty() { dbs::text(cells, "title").chars().take(40).collect() } else { first };
    match cells.get("year").and_then(Json::as_f64) {
        Some(y) => format!("{first} {}", y as i64),
        None => first,
    }
}

/// Binds included records to library sources and gives every included study a row in each
/// extraction database (and each risk-of-bias database). Answers how many rows were added.
pub fn include(dbs: &dyn Databases, spec: &ReviewSpec) -> Result<usize, String> {
    let bound = crate::records::bind_included(dbs, spec)?;
    let records: BTreeMap<String, Map<String, Json>> = dbs.rows(&spec.databases.records)?.into_iter().map(|r| (r.id, r.cells)).collect();
    let mut added = 0;
    for db in spec.databases.extraction.iter().chain(spec.databases.rob.values()) {
        let rows = dbs.rows(db)?;
        let title = dbs.schema(db)?.title_column;
        let have: std::collections::HashSet<String> = rows.iter().filter_map(|r| r.subject.as_ref().map(|s| s.id.clone())).collect();
        let mut last = dbs::last_rank(&rows);
        let mut ops = Vec::new();
        for (row, source) in &bound {
            if have.contains(source) {
                continue;
            }
            let mut cells = Map::new();
            cells.insert(title.clone(), json!(records.get(row).map(study_label).unwrap_or_default()));
            ops.push(DatabaseOp::AddRow { row_id: None, rank: dbs::next_rank(&mut last)?, subject: Some(ItemRef::new("source", source, None)), cells, body: String::new(), parent_id: None });
        }
        added += ops.len();
        if !ops.is_empty() {
            dbs.apply(db, &ops, None)?;
        }
    }
    Ok(added)
}

/// Which extraction columns feed an analysis's study data.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct EffectMapping {
    /// Role (e1, n1, e2, n2, m1, sd1, m2, sd2, estimate, se, lower, upper, r, t, df, time1,
    /// time2) → column id.
    pub columns: BTreeMap<String, String>,
    /// The reported estimate is a ratio (analysed on the log scale).
    pub ratio: bool,
    pub subgroup: Option<String>,
    /// Only rows where this column is checked (or holds this option).
    pub filter: Option<(String, Json)>,
    /// Moderator columns for meta-regression (numbers, or categories otherwise).
    pub moderators: Vec<String>,
    /// The column naming each estimate's study, for the multilevel model.
    pub cluster: Option<String>,
    /// The treatment and comparator columns of each contrast, for a network.
    pub treatment: Option<String>,
    pub comparator: Option<String>,
}

pub const ROLES: &[&str] = &["e1", "n1", "e2", "n2", "m1", "sd1", "m2", "sd2", "estimate", "se", "lower", "upper", "r", "t", "df", "time1", "time2"];

fn number(cells: &Map<String, Json>, column: Option<&String>) -> Option<f64> {
    let v = cells.get(column?)?;
    v.as_f64().or_else(|| v.as_str().and_then(|s| s.trim().parse().ok()))
}

/// The analysis input from an extraction database (rows with sub-rows contribute each sub-row).
pub fn export(dbs: &dyn Databases, database: &str, mapping: &EffectMapping, options: crate::analysis::ModelOptions, label: &str) -> Result<AnalysisInput, String> {
    for role in mapping.columns.keys() {
        if !ROLES.contains(&role.as_str()) {
            return Err(format!("Unknown role {role}: {}", ROLES.join(", ")));
        }
    }
    let schema = dbs.schema(database)?;
    let title = schema.title_column.clone();
    let mut studies = Vec::new();
    // Formula and rollup columns (a log odds ratio from four cells, a pooled SD, a sum over
    // related rows, a value from the study's library item) feed analyses with their computed
    // values, as the database page shows them (the host's resolver computes them).
    let rows = dbs.computed_rows(database)?;
    let cell_text = |cells: &Map<String, Json>, column: &str| cells.get(column).and_then(|v| v.as_str().map(str::to_string).or_else(|| (!v.is_null()).then(|| v.to_string())));
    let mut cells: Vec<Map<String, Json>> = Vec::new();
    for row in rows {
        if let Some((column, value)) = &mapping.filter {
            let cell = row.cells.get(column).cloned().unwrap_or(Json::Null);
            if cell != *value && !(value == &json!(true) && cell == json!(true)) {
                continue;
            }
        }
        let get = |role: &str| number(&row.cells, mapping.columns.get(role));
        let label = dbs::text(&row.cells, &title);
        studies.push(StudyData {
            id: row.id.clone(),
            label: if label.is_empty() { row.id.clone() } else { label },
            e1: get("e1"), n1: get("n1"), e2: get("e2"), n2: get("n2"),
            m1: get("m1"), sd1: get("sd1"), m2: get("m2"), sd2: get("sd2"),
            estimate: get("estimate"), se: get("se"), lower: get("lower"), upper: get("upper"),
            ratio: mapping.ratio,
            subgroup: mapping.subgroup.as_ref().and_then(|c| row.cells.get(c)).and_then(|v| v.as_str().map(str::to_string).or_else(|| (!v.is_null()).then(|| v.to_string()))),
            r: get("r"), t: get("t"), df: get("df"), time1: get("time1"), time2: get("time2"),
            row: None,
        });
        cells.push(row.cells.clone());
    }
    let moderators = mapping
        .moderators
        .iter()
        .map(|column| {
            let name = schema.columns.iter().find(|c| &c.id == column).map(|c| c.name.clone()).unwrap_or_else(|| column.clone());
            let text: Vec<Option<String>> = cells.iter().map(|c| cell_text(c, column).filter(|s| !s.trim().is_empty())).collect();
            let numeric = text.iter().flatten().all(|s| s.trim().parse::<f64>().is_ok());
            let values = text
                .into_iter()
                .map(|v| match v {
                    None => ModValue::Missing,
                    Some(s) if numeric => ModValue::Num(s.trim().parse().unwrap_or(f64::NAN)),
                    Some(s) => ModValue::Cat(s),
                })
                .collect();
            Moderator { name, kind: if numeric { "continuous".into() } else { "categorical".into() }, values }
        })
        .collect();
    let cluster = mapping.cluster.as_ref().map(|column| cells.iter().zip(&studies).map(|(c, s)| cell_text(c, column).unwrap_or_else(|| s.id.clone())).collect()).unwrap_or_default();
    let treatments = match (&mapping.treatment, &mapping.comparator) {
        (Some(t), Some(c)) => cells.iter().map(|cells| (cell_text(cells, t).unwrap_or_default(), cell_text(cells, c).unwrap_or_default())).collect(),
        _ => Vec::new(),
    };
    Ok(AnalysisInput { id: database.into(), label: label.into(), options, studies, moderators, cluster, treatments })
}

#[cfg(test)]
mod formula_tests {
    use super::*;
    use crate::dbs::{Databases, StoreDatabases};

    #[test]
    fn formula_columns_feed_analyses() {
        let dir = tempfile::tempdir().unwrap();
        let dbs = StoreDatabases(key_store::Store::open(dir.path()).unwrap());
        let f = |id: &str, label: &str, kind: &str, formula: Option<&str>| Field { id: id.into(), label: label.into(), kind: kind.into(), formula: formula.map(str::to_string), ..Default::default() };
        let fields = vec![f("lnor", "Log odds ratio", "number", None), f("se", "SE", "number", None), f("half", "Half", "formula", Some("{Log odds ratio} / 2"))];
        let db = dbs.create("x", &schema(&fields).unwrap()).unwrap();
        let mut last = None;
        let ops: Vec<DatabaseOp> = [(0.8, 0.2), (-0.4, 0.3)]
            .iter()
            .enumerate()
            .map(|(i, (l, se))| {
                let mut cells = Map::new();
                cells.insert("study".into(), json!(format!("Study {i}")));
                cells.insert("lnor".into(), json!(l));
                cells.insert("se".into(), json!(se));
                DatabaseOp::AddRow { row_id: None, rank: dbs::next_rank(&mut last).unwrap(), subject: None, cells, body: String::new(), parent_id: None }
            })
            .collect();
        dbs.apply(&db, &ops, None).unwrap();
        let mapping = EffectMapping { columns: [("estimate".to_string(), "half".to_string()), ("se".to_string(), "se".to_string())].into_iter().collect(), ..Default::default() };
        let input = export(&dbs, &db, &mapping, Default::default(), "Half effects").unwrap();
        let mut estimates: Vec<f64> = input.studies.iter().map(|s| s.estimate.unwrap()).collect();
        estimates.sort_by(f64::total_cmp);
        assert_eq!(estimates, vec![-0.2, 0.4]);
    }

    #[test]
    fn rollup_columns_feed_analyses() {
        let dir = tempfile::tempdir().unwrap();
        let dbs = StoreDatabases(key_store::Store::open(dir.path()).unwrap());
        let f = |id: &str, label: &str, kind: &str| Field { id: id.into(), label: label.into(), kind: kind.into(), ..Default::default() };
        let mut schema = schema(&[f("events", "Events", "number"), f("n", "Participants", "number"), f("pooled", "Pooled", "checkbox")]).unwrap();
        // Arms are sub-rows; the study row sums them.
        for (id, field) in [("e", "events"), ("total", "n")] {
            schema.columns.push(key_store::databases::Column { id: id.into(), name: id.into(), kind: "rollup".into(), config: json!({"relation": "$subitems", "field": field, "fn": "sum"}) });
        }
        let db = dbs.create("x", &schema).unwrap();
        let ops: Vec<DatabaseOp> = serde_json::from_value(json!([
            {"type": "addRow", "rowId": "s1", "rank": "A", "cells": {"study": "Study 1", "pooled": true}},
            {"type": "addRow", "rowId": "s1a", "rank": "B", "parentId": "s1", "cells": {"events": 3, "n": 20}},
            {"type": "addRow", "rowId": "s1b", "rank": "C", "parentId": "s1", "cells": {"events": 5, "n": 30}},
            {"type": "addRow", "rowId": "s2", "rank": "D", "cells": {"study": "Study 2", "pooled": true}},
            {"type": "addRow", "rowId": "s2a", "rank": "E", "parentId": "s2", "cells": {"events": 4, "n": 40}}
        ])).unwrap();
        dbs.apply(&db, &ops, None).unwrap();
        let mapping = EffectMapping { columns: [("e1".to_string(), "e".to_string()), ("n1".to_string(), "total".to_string())].into_iter().collect(), filter: Some(("pooled".into(), json!(true))), ..Default::default() };
        let input = export(&dbs, &db, &mapping, Default::default(), "Pooled arms").unwrap();
        let got: Vec<(String, Option<f64>, Option<f64>)> = input.studies.iter().map(|s| (s.label.clone(), s.e1, s.n1)).collect();
        assert_eq!(got, vec![("Study 1".into(), Some(8.0), Some(50.0)), ("Study 2".into(), Some(4.0), Some(40.0))]);
    }
}
