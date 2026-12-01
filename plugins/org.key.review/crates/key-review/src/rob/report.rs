//! Risk-of-bias reports. Every report cites the tool (its citation token, for Key's citation
//! engine, and the formatted reference), names its version and licence and links the official
//! form. Official wording appears only where the package carries it (verbatim, unmodified);
//! otherwise Key's short labels, marked as such.
use super::Tool;
use super::db::Assessment;
use crate::outputs::html_escape as esc;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub markdown: String,
    pub html: String,
}

fn level_label(tool: &Tool, id: Option<&String>) -> String {
    match id {
        Some(id) => tool.level(id).map(|l| l.label.clone()).unwrap_or_else(|| id.clone()),
        None => "Not judged".into(),
    }
}

fn attribution(tool: &Tool) -> String {
    let wording = if tool.licence.wording == "verbatim" && tool.domains.iter().flat_map(|d| &d.items).any(|i| i.wording.is_some()) {
        "Signalling questions are quoted from the official tool, unmodified."
    } else {
        "Item labels are Key's short labels, not the tool's wording; see the official form."
    };
    format!(
        "{} ({}, version {}) {}. {} Licence: {} ({}). Official form: {}. {}",
        tool.name, tool.title, tool.version, tool.citation.token, tool.citation.reference, tool.licence.name, tool.licence.url, tool.url, wording
    )
}

/// A summary of every study's domain and overall judgements, and per study the answers.
pub fn report(tool: &Tool, assessments: &[Assessment], detail: bool) -> Report {
    let mut md = format!("## Risk of bias: {}\n\nRisk of bias was assessed with {} {}.\n\n", tool.name, tool.name, tool.citation.token);
    let mut html = format!("<section data-key-review=\"rob-report\"><h2>Risk of bias: {}</h2><p>Risk of bias was assessed with {} {}.</p>", esc(&tool.name), esc(&tool.name), esc(&tool.citation.token));
    // Summary table.
    let heads: Vec<String> = tool.domains.iter().map(|d| format!("{} {}", d.short, d.label)).chain(std::iter::once("Overall".to_string())).collect();
    md.push_str(&format!("| Study | {} |\n|---|{}\n", heads.join(" | "), "---|".repeat(heads.len())));
    html.push_str("<table><thead><tr><th>Study</th>");
    for h in &heads {
        html.push_str(&format!("<th>{}</th>", esc(h)));
    }
    html.push_str("</tr></thead><tbody>");
    for a in assessments {
        let cells: Vec<String> = if tool.scored {
            a.domains.iter().map(|d| format!("{}", d.stars.unwrap_or(0))).chain(std::iter::once(format!("{}/9", a.overall.stars.unwrap_or(0)))).collect()
        } else {
            a.domains.iter().map(|d| level_label(tool, d.judgement.as_ref())).chain(std::iter::once(level_label(tool, a.overall.judgement.as_ref()))).collect()
        };
        md.push_str(&format!("| {} | {} |\n", a.study, cells.join(" | ")));
        html.push_str(&format!("<tr><td>{}</td>", esc(&a.study)));
        for c in &cells {
            html.push_str(&format!("<td>{}</td>", esc(c)));
        }
        html.push_str("</tr>");
    }
    html.push_str("</tbody></table>");
    if detail {
        for a in assessments {
            md.push_str(&format!("\n### {}\n\n", a.study));
            html.push_str(&format!("<h3>{}</h3>", esc(&a.study)));
            for (d, state) in tool.domains.iter().zip(&a.domains) {
                let judgement = if tool.scored { format!("{} star(s)", state.stars.unwrap_or(0)) } else { level_label(tool, state.judgement.as_ref()) };
                md.push_str(&format!("**{} {}**: {judgement}", d.short, d.label));
                html.push_str(&format!("<h4>{} {}: {}</h4><ul>", esc(&d.short), esc(&d.label), esc(&judgement)));
                if let (Some(s), Some(j)) = (&state.suggested, &state.judgement) {
                    if s != j {
                        let note = format!(" (the algorithm suggested {}; reason: {})", level_label(tool, Some(s)), state.reason.clone().unwrap_or_default());
                        md.push_str(&note);
                        html.push_str(&format!("<li><em>{}</em></li>", esc(note.trim())));
                    }
                }
                md.push('\n');
                for item in &d.items {
                    let Some(answer) = a.answers.get(&item.id) else { continue };
                    let answer_label = tool.choices(item).iter().find(|c| c.id == *answer).map(|c| c.label.clone()).unwrap_or_else(|| answer.clone());
                    let text = item.wording.clone().unwrap_or_else(|| item.label.clone());
                    md.push_str(&format!("- {} {}: {}\n", item.id, text, answer_label));
                    html.push_str(&format!("<li>{} {}: <strong>{}</strong></li>", esc(&item.id), esc(&text), esc(&answer_label)));
                }
                if let Some(support) = state.support.as_ref().filter(|s| !s.is_empty()) {
                    md.push_str(&format!("- Support: {support}\n"));
                    html.push_str(&format!("<li>Support: {}</li>", esc(support)));
                }
                html.push_str("</ul>");
            }
        }
    }
    let note = attribution(tool);
    md.push_str(&format!("\n{note}\n"));
    html.push_str(&format!("<p class=\"key-review-attribution\"><small>{}</small></p></section>", esc(&note)));
    Report { markdown: md, html }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rob::{db, tool};
    use serde_json::{Map, json};

    #[test]
    fn reports_cite_the_tool_and_explain_overrides() {
        let rob2 = tool("rob2").unwrap();
        let mut cells = Map::new();
        cells.insert("study".into(), json!("Aronson 1948"));
        cells.insert("q.1.1".into(), json!("Y"));
        cells.insert("d1.suggested".into(), json!("low"));
        cells.insert("d1.judgement".into(), json!("some"));
        cells.insert("d1.reason".into(), json!("Sequence generation described only briefly"));
        cells.insert("overall.judgement".into(), json!("some"));
        let a = db::assessment(&rob2, "r1", &cells, None);
        let r = report(&rob2, &[a], true);
        assert!(r.markdown.contains("[@sterne2019rob2]"));
        assert!(r.markdown.contains("doi:10.1136/bmj.l4898"));
        assert!(r.markdown.contains("CC BY-NC-ND 4.0"));
        assert!(r.markdown.contains("| Aronson 1948 | Some concerns | Not judged"));
        assert!(r.markdown.contains("the algorithm suggested Low risk; reason: Sequence generation"));
        assert!(r.markdown.contains("quoted from the official tool, unmodified"));
        assert!(r.markdown.contains("- 1.1 Was the allocation sequence random?: Yes"));
        // A labels-only tool says so.
        let q = tool("quadas2").unwrap();
        assert!(report(&q, &[], false).markdown.contains("Key's short labels"));
        assert!(r.html.contains("<table>") && r.html.contains("data-key-review=\"rob-report\""));
    }
}
