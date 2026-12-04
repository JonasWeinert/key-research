//! Tables for documents: study characteristics with custom columns from the review's
//! databases, summary of findings, retrieval coverage. One `Table`, three renderings:
//! HTML (Key's DOCX editor, notes, Google Docs, generic editors), LaTeX (booktabs) and Markdown.
use super::{html_escape as esc, latex_escape as tex};
use crate::analysis::grade::SofRow;
use crate::dbs::{self, Databases};
use crate::spec::ReviewSpec;
use key_store::databases::Schema;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json};
use std::collections::HashMap;

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Table {
    pub caption: String,
    pub headers: Vec<String>,
    pub rows: Vec<Vec<String>>,
    pub notes: Vec<String>,
}

impl Table {
    pub fn html(&self, marker: &str) -> String {
        let mut out = format!("<table data-key-review=\"{}\"><caption>{}</caption><thead><tr>", esc(marker), esc(&self.caption));
        for h in &self.headers {
            out.push_str(&format!("<th>{}</th>", esc(h)));
        }
        out.push_str("</tr></thead><tbody>");
        for row in &self.rows {
            out.push_str("<tr>");
            for c in row {
                out.push_str(&format!("<td>{}</td>", esc(c)));
            }
            out.push_str("</tr>");
        }
        out.push_str("</tbody>");
        if !self.notes.is_empty() {
            out.push_str(&format!("<tfoot><tr><td colspan=\"{}\">{}</td></tr></tfoot>", self.headers.len(), self.notes.iter().map(|n| esc(n)).collect::<Vec<_>>().join("<br>")));
        }
        out.push_str("</table>");
        out
    }

    /// A booktabs table; `\usepackage{booktabs}` goes in the preamble.
    pub fn latex(&self, marker: &str, label: &str) -> String {
        let spec = "l".repeat(self.headers.len());
        let mut out = format!("% {marker}\n\\begin{{table}}[htbp]\n\\centering\n\\caption{{{}}}\n\\label{{{label}}}\n\\begin{{tabular}}{{{spec}}}\n\\toprule\n", tex(&self.caption));
        out.push_str(&self.headers.iter().map(|h| format!("\\textbf{{{}}}", tex(h))).collect::<Vec<_>>().join(" & "));
        out.push_str(" \\\\\n\\midrule\n");
        for row in &self.rows {
            out.push_str(&row.iter().map(|c| tex(c)).collect::<Vec<_>>().join(" & "));
            out.push_str(" \\\\\n");
        }
        out.push_str("\\bottomrule\n\\end{tabular}\n");
        for n in &self.notes {
            out.push_str(&format!("\\par\\footnotesize {}\n", tex(n)));
        }
        out.push_str("\\end{table}\n");
        out
    }

    pub fn markdown(&self) -> String {
        let cell = |c: &str| c.replace('|', "\\|").replace('\n', " ");
        let mut out = format!("{}\n\n| {} |\n|{}\n", self.caption, self.headers.iter().map(|h| cell(h)).collect::<Vec<_>>().join(" | "), "---|".repeat(self.headers.len()));
        for row in &self.rows {
            out.push_str(&format!("| {} |\n", row.iter().map(|c| cell(c)).collect::<Vec<_>>().join(" | ")));
        }
        for n in &self.notes {
            out.push_str(&format!("\n{n}\n"));
        }
        out
    }
}

/// A column of the study characteristics table: a database (`records`, `extraction:<id>` or
/// `rob:<tool>`), its column, and the header to show.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct TableColumn {
    pub source: String,
    pub column: String,
    pub label: Option<String>,
}

/// The text of a cell, with select options shown by label.
pub fn cell_text(schema: &Schema, column: &str, cells: &Map<String, Json>) -> String {
    let value = cells.get(column).cloned().unwrap_or(Json::Null);
    let col = schema.columns.iter().find(|c| c.id == column);
    let label_of = |id: &str| -> String {
        col.and_then(|c| c.config.get("options")).and_then(Json::as_array).and_then(|o| o.iter().find(|o| o.get("id").and_then(Json::as_str) == Some(id))).and_then(|o| o.get("label")).and_then(Json::as_str).unwrap_or(id).to_string()
    };
    match &value {
        Json::Null => String::new(),
        Json::String(s) if col.is_some_and(|c| c.kind == "select") => label_of(s),
        Json::String(s) => s.clone(),
        Json::Array(a) => a.iter().map(|v| v.as_str().map(label_of).unwrap_or_else(|| v.to_string())).collect::<Vec<_>>().join(", "),
        Json::Bool(b) => if *b { "Yes".into() } else { "No".into() },
        Json::Number(n) => n.as_f64().map(|f| if f.fract() == 0.0 { format!("{}", f as i64) } else { format!("{f}") }).unwrap_or_default(),
        other => other.to_string(),
    }
}

/// Characteristics of included studies: one row per included record, columns as chosen.
pub fn study_characteristics(dbs: &dyn Databases, spec: &ReviewSpec, columns: &[TableColumn], caption: &str) -> Result<Table, String> {
    let resolve = |source: &str| -> Result<String, String> {
        if source == "records" {
            return Ok(spec.databases.records.clone());
        }
        if let Some(id) = source.strip_prefix("extraction:") {
            return spec.databases.extraction.iter().find(|e| *e == id).cloned().ok_or_else(|| format!("{id} is not one of this review's extraction databases"));
        }
        if let Some(tool) = source.strip_prefix("rob:") {
            return spec.databases.rob.get(tool).cloned().ok_or_else(|| format!("{tool} is not set up for this review"));
        }
        Err(format!("Unknown table source {source}: records, extraction:<id> or rob:<tool>"))
    };
    // Rows by library source, per database.
    let mut by_db: HashMap<String, (Schema, HashMap<String, Map<String, Json>>)> = HashMap::new();
    for c in columns {
        let db = resolve(&c.source)?;
        if by_db.contains_key(&db) {
            continue;
        }
        let schema = dbs.schema(&db)?;
        let rows = dbs.rows(&db)?.into_iter().filter_map(|r| r.subject.map(|s| (s.id, r.cells))).collect();
        by_db.insert(db, (schema, rows));
    }
    let records = dbs.rows(&spec.databases.records)?;
    let mut included: Vec<(String, Map<String, Json>)> = records.into_iter().filter(|r| dbs::text(&r.cells, "stage") == "included").map(|r| (r.subject.map(|s| s.id).unwrap_or_default(), r.cells)).collect();
    included.sort_by_key(|(_, cells)| crate::extraction::study_label(cells).to_lowercase());
    let mut headers = vec!["Study".to_string()];
    for c in columns {
        let db = resolve(&c.source)?;
        let schema = &by_db[&db].0;
        headers.push(c.label.clone().unwrap_or_else(|| schema.columns.iter().find(|x| x.id == c.column).map(|x| x.name.clone()).unwrap_or_else(|| c.column.clone())));
    }
    let rows = included
        .iter()
        .map(|(source, cells)| {
            let mut row = vec![crate::extraction::study_label(cells)];
            for c in columns {
                let db = resolve(&c.source).unwrap_or_default();
                let (schema, rows) = &by_db[&db];
                let text = if c.source == "records" { cell_text(schema, &c.column, cells) } else { rows.get(source).map(|cells| cell_text(schema, &c.column, cells)).unwrap_or_default() };
                row.push(text);
            }
            row
        })
        .collect();
    Ok(Table { caption: if caption.is_empty() { "Characteristics of included studies".into() } else { caption.into() }, headers, rows, notes: Vec::new() })
}

pub fn summary_of_findings(rows: &[SofRow], caption: &str) -> Table {
    let mut notes = Vec::new();
    let body = rows
        .iter()
        .map(|r| {
            let marks: Vec<String> = r.footnotes.iter().map(|f| {
                notes.push(f.clone());
                format!("{}", notes.len())
            }).collect();
            let certainty = if marks.is_empty() { r.certainty.label.clone() } else { format!("{} ({})", r.certainty.label, marks.join(",")) };
            vec![r.outcome.clone(), r.effect.clone(), r.participants.map(|p| format!("{p:.0} ({} studies)", r.studies)).unwrap_or_else(|| format!("{} studies", r.studies)), certainty]
        })
        .collect();
    let notes = notes.into_iter().enumerate().map(|(i, n)| format!("{}. {n}", i + 1)).chain(std::iter::once("Certainty of evidence: GRADE Working Group [@guyatt2008grade].".to_string())).collect();
    Table {
        caption: if caption.is_empty() { "Summary of findings".into() } else { caption.into() },
        headers: vec!["Outcome".into(), "Relative effect (95% CI)".into(), "Participants (studies)".into(), "Certainty of the evidence (GRADE)".into()],
        rows: body,
        notes,
    }
}

pub fn coverage(p: &crate::prisma::Prisma) -> Table {
    // Both PRISMA columns: reports from databases and from other methods.
    let (sought, not_retrieved) = (p.sought + p.other_flow.sought, p.not_retrieved + p.other_flow.not_retrieved);
    let retrieved = sought.saturating_sub(not_retrieved);
    let pct = |n: usize| if sought > 0 { format!("{:.0}%", 100.0 * n as f64 / sought as f64) } else { "–".into() };
    Table {
        caption: "Full-text retrieval".into(),
        headers: vec!["".into(), "Reports".into(), "Share".into()],
        rows: vec![
            vec!["Sought for retrieval".into(), sought.to_string(), pct(sought)],
            vec!["Retrieved".into(), retrieved.to_string(), pct(retrieved)],
            vec!["Not retrieved".into(), not_retrieved.to_string(), pct(not_retrieved)],
        ],
        notes: Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renderings_escape_and_carry_the_marker() {
        let t = Table { caption: "Studies & designs".into(), headers: vec!["Study".into(), "n_total".into()], rows: vec![vec!["A <1>".into(), "50%".into()]], notes: vec!["Note".into()] };
        assert!(t.html("key-review:r/t").contains("<td>A &lt;1&gt;</td>"));
        let l = t.latex("key-review:r/t", "tab:studies");
        assert!(l.contains("\\textbf{n\\_total}") && l.contains("50\\%") && l.contains("\\toprule") && l.starts_with("% key-review:r/t"));
        assert!(t.markdown().contains("| A <1> | 50% |"));
    }
}
