//! Commonly worded methods and results paragraphs, filled from the review: its protocol,
//! searches, PRISMA counts, risk-of-bias assessments and analyses. What the review does not
//! know stays a visible `[…]` placeholder; nothing is invented. Citations are Key citation
//! tokens (`[@key]`), formatted by the document's citation engine (LaTeX gets `\cite{}`).
use super::{html_escape, latex_escape};
use crate::analysis::AnalysisResult;
use crate::analysis::grade::SofRow;
use crate::prisma::Prisma;
use crate::rob::Tool;
use crate::spec::ReviewSpec;
use serde::{Deserialize, Serialize};

pub const SECTIONS: &[&str] = &[
    "methods.eligibility",
    "methods.sources",
    "methods.selection",
    "methods.riskOfBias",
    "methods.synthesis",
    "methods.certainty",
    "results.selection",
    "results.riskOfBias",
    "results.synthesis",
    "results.certainty",
];

/// What a snippet is filled from (each part optional).
#[derive(Default)]
pub struct Inputs<'a> {
    pub spec: Option<&'a ReviewSpec>,
    pub prisma: Option<&'a Prisma>,
    pub tools: Vec<(&'a Tool, Vec<crate::rob::db::Assessment>)>,
    pub analyses: Vec<(&'a str, &'a AnalysisResult)>,
    pub sof: Vec<SofRow>,
}

fn list(items: &[String]) -> String {
    match items.len() {
        0 => "[…]".into(),
        1 => items[0].clone(),
        2 => format!("{} and {}", items[0], items[1]),
        _ => format!("{}, and {}", items[..items.len() - 1].join(", "), items[items.len() - 1]),
    }
}

fn words(n: usize) -> String {
    const W: [&str; 11] = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
    W.get(n).map(|w| w.to_string()).unwrap_or_else(|| n.to_string())
}

fn date(ms: i64) -> String {
    if ms <= 0 {
        return "[date]".into();
    }
    // Civil date from days since the epoch (Howard Hinnant's algorithm).
    let days = ms.div_euclid(86_400_000);
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    const MONTHS: [&str; 12] = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    format!("{d} {} {y}", MONTHS[(m - 1) as usize])
}

fn effect(r: &AnalysisResult) -> String {
    let p = &r.pooled;
    format!("{} {:.2}, {}% CI {:.2} to {:.2}", r.measure, r.show(p.estimate), (r.level * 100.0).round(), r.show(p.ci_low), r.show(p.ci_high))
}

fn engine_citation(r: &AnalysisResult) -> String {
    match r.runner {
        crate::analysis::RunnerKind::R => format!("R with metafor [@viechtbauer2010metafor] ({})", r.engine),
        crate::analysis::RunnerKind::Python => format!("Python with PyMARE [@salo_pymare] ({})", r.engine),
        crate::analysis::RunnerKind::Key => format!("Key ({})", r.engine),
    }
}

/// A section's text (Markdown with citation tokens).
pub fn text(section: &str, x: &Inputs) -> Result<String, String> {
    let spec = x.spec;
    Ok(match section {
        "methods.eligibility" => {
            let pico = |k: &str| spec.and_then(|s| s.protocol.pico.get(k)).filter(|v| !v.is_empty()).cloned().unwrap_or_else(|| "[…]".into());
            let excl: Vec<String> = spec.map(|s| s.exclusion_reasons().iter().map(|c| c.label.to_lowercase()).collect()).unwrap_or_default();
            format!(
                "We included studies of {} that compared {} with {} and reported {}. Eligible designs were {}.{} This review is reported following PRISMA 2020 [@page2021prisma]{}.",
                pico("population"), pico("intervention"), pico("comparator"), pico("outcomes"), pico("designs"),
                if excl.is_empty() { String::new() } else { format!(" We excluded studies for: {}.", list(&excl)) },
                spec.map(|s| s.protocol.registration.trim()).filter(|r| !r.is_empty()).map(|r| format!("; the protocol was registered ({r})")).unwrap_or_default()
            )
        }
        "methods.sources" => {
            let searches: Vec<String> = spec.map(|s| s.searches.iter().filter(|s| s.kind != "duplicate").map(|s| format!("{} ({})", s.label, date(s.at))).collect()).unwrap_or_default();
            format!("We searched {}. Records were deduplicated before screening.", list(&searches))
        }
        "methods.selection" => {
            let n = spec.map(|s| s.protocol.reviewers_per_record).unwrap_or(0);
            let blind = spec.is_some_and(|s| s.protocol.blind);
            let who = if n >= 2 { format!("{} reviewers independently{}", words(n), if blind { " and blinded to each other's decisions" } else { "" }) } else { "one reviewer".into() };
            format!("Titles and abstracts, then full texts, were screened by {who}. Disagreements were resolved by discussion or by a third reviewer. Screening was done in Key.")
        }
        "methods.riskOfBias" => {
            if x.tools.is_empty() {
                "Risk of bias was assessed with [tool] [@…].".into()
            } else {
                let tools: Vec<String> = x.tools.iter().map(|(t, _)| format!("{} {} for {}", t.name, t.citation.token, t.design.to_lowercase())).collect();
                format!("Risk of bias was assessed with {}. Signalling questions were answered for each study and domain judgements followed the tools' algorithms; reviewers recorded a reason wherever their judgement differed from the algorithm's suggestion.", list(&tools))
            }
        }
        "methods.synthesis" => match x.analyses.first() {
            None => "[Synthesis methods]".into(),
            Some((_, r)) => {
                let model = match r.method.as_str() {
                    "fe" => "a common-effect (inverse-variance) model".to_string(),
                    "dl" => "a random-effects model with the DerSimonian–Laird estimator of τ²".to_string(),
                    _ => "a random-effects model with the restricted maximum-likelihood (REML) estimator of τ²".to_string(),
                };
                format!(
                    "Effects were pooled as {} ({}) with {}{}. Heterogeneity was quantified with τ², I² and Cochran's Q. {}Small-study effects were examined with funnel plots and Egger's regression test where at least ten studies contributed. Analyses were run in {}.",
                    r.measure_label.to_lowercase(), r.measure, model,
                    if r.hartung_knapp { " and the Hartung–Knapp adjustment" } else { "" },
                    if !r.subgroups.is_empty() { "Subgroup differences were tested with a between-subgroup Q test. " } else { "" },
                    engine_citation(r)
                )
            }
        },
        "methods.certainty" => "The certainty of the evidence for each outcome was assessed with the GRADE approach [@guyatt2008grade], considering risk of bias, inconsistency, indirectness, imprecision and publication bias.".into(),
        "results.selection" => match x.prisma {
            None => "[Study selection results]".into(),
            Some(p) => {
                let reasons_of = |reasons: &[(String, usize)]| -> String {
                    let r: Vec<String> = reasons.iter().map(|(r, n)| format!("{} ({n})", r.to_lowercase())).collect();
                    if r.is_empty() { String::new() } else { format!(" ({})", list(&r)) }
                };
                let o = &p.other_flow;
                // Records from other methods are reported as the template's own column.
                let other = if p.identified_other > 0 && (o.sought + o.screened_out) > 0 {
                    format!(
                        " Other methods identified {} records: {} reports were sought, {} could not be retrieved, {} were assessed and {} excluded{}.",
                        p.identified_other, o.sought, o.not_retrieved, o.assessed, o.excluded_fulltext, reasons_of(&o.excluded_reasons)
                    )
                } else {
                    String::new()
                };
                format!(
                    "The searches identified {} records{}. After removing {} duplicates, we screened {} titles and abstracts and excluded {}. Of {} reports sought for retrieval, {} could not be retrieved; we assessed {} full texts and excluded {}{}.{} {} {} included (Figure [PRISMA]).",
                    p.identified + p.identified_other,
                    if p.identified_other > 0 { format!(" ({} from other methods)", p.identified_other) } else { String::new() },
                    p.duplicates, p.screened, p.excluded_screening, p.sought, p.not_retrieved, p.assessed, p.excluded_fulltext,
                    reasons_of(&p.excluded_reasons),
                    other,
                    capitalise(&words(p.included)), if p.included == 1 { "study was" } else { "studies were" }
                )
            }
        },
        "results.riskOfBias" => {
            let parts: Vec<String> = x.tools.iter().map(|(t, assessments)| {
                let counts: Vec<String> = t.levels.iter().map(|l| (l, assessments.iter().filter(|a| a.overall.judgement.as_deref() == Some(l.id.as_str())).count())).filter(|(_, n)| *n > 0).map(|(l, n)| format!("{n} at {}", l.label.to_lowercase())).collect();
                format!("Of {} studies assessed with {}, {}.", assessments.len(), t.name, list(&counts))
            }).collect();
            if parts.is_empty() { "[Risk of bias results]".into() } else { parts.join(" ") }
        }
        "results.synthesis" => {
            let parts: Vec<String> = x.analyses.iter().map(|(label, r)| {
                let h = &r.heterogeneity;
                format!("For {label}, {} studies contributed ({}; τ² = {:.3}, I² = {:.0}%).", r.studies.len(), effect(r), h.tau2, h.i2)
            }).collect();
            if parts.is_empty() { "[Synthesis results]".into() } else { parts.join(" ") }
        }
        "results.certainty" => {
            let parts: Vec<String> = x.sof.iter().map(|r| format!("The certainty of the evidence for {} was {} ({}).", r.outcome.to_lowercase(), r.certainty.label.to_lowercase(), r.effect)).collect();
            if parts.is_empty() { "[Certainty of evidence results]".into() } else { parts.join(" ") }
        }
        other => return Err(format!("Unknown snippet {other}: {}", SECTIONS.join(", "))),
    })
}

fn capitalise(s: &str) -> String {
    let mut c = s.chars();
    c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
}

/// The citation keys a text uses.
pub fn citation_keys(text: &str) -> Vec<String> {
    let mut keys = Vec::new();
    let mut rest = text;
    while let Some(start) = rest.find("[@") {
        let after = &rest[start + 1..];
        let Some(end) = after.find(']') else { break };
        for key in after[..end].split(';').map(|k| k.trim().trim_start_matches('@')) {
            if !key.is_empty() && key != "…" && !keys.iter().any(|k| k == key) {
                keys.push(key.to_string());
            }
        }
        rest = &after[end..];
    }
    keys
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Snippet {
    pub section: String,
    pub text: String,
    pub html: String,
    pub latex: String,
    pub citations: Vec<String>,
}

/// LaTeX: tokens become `\cite{…}`, the rest is escaped.
pub fn to_latex(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(start) = rest.find("[@") {
        out.push_str(&latex_escape(&rest[..start]));
        let after = &rest[start + 1..];
        let Some(end) = after.find(']') else { break };
        let keys: Vec<String> = after[..end].split(';').map(|k| k.trim().trim_start_matches('@').to_string()).collect();
        out.push_str(&format!("\\cite{{{}}}", keys.join(",")));
        rest = &after[end + 1..];
    }
    out.push_str(&latex_escape(rest));
    out
}

pub fn snippet(section: &str, x: &Inputs) -> Result<Snippet, String> {
    let text = text(section, x)?;
    Ok(Snippet { section: section.into(), html: format!("<p>{}</p>", html_escape(&text)), latex: to_latex(&text), citations: citation_keys(&text), text })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::analysis::{Runner, key::{KeyRunner, tests::bcg_input}};

    #[test]
    fn snippets_fill_what_the_review_knows_and_mark_the_rest() {
        let mut spec = ReviewSpec::default();
        spec.protocol.pico.insert("population".into(), "adults at risk of tuberculosis".into());
        spec.searches.push(crate::spec::Search { label: "MEDLINE (Ovid)".into(), kind: "database".into(), at: 1_764_460_800_000, ..Default::default() });
        let p = crate::outputs::prisma::tests::sample();
        let r = KeyRunner.run(&bcg_input("RR", "reml")).unwrap();
        let x = Inputs { spec: Some(&spec), prisma: Some(&p), analyses: vec![("tuberculosis", &r)], ..Default::default() };
        let e = text("methods.eligibility", &x).unwrap();
        assert!(e.starts_with("We included studies of adults at risk of tuberculosis that compared […]"));
        assert!(text("methods.sources", &x).unwrap().contains("MEDLINE (Ovid) (30 November 2025)"));
        assert!(text("methods.selection", &x).unwrap().contains("two reviewers independently and blinded"));
        let s = text("results.selection", &x).unwrap();
        assert!(s.contains("identified 1100 records") && s.contains("wrong study design (40)") && s.contains("42 studies were included"));
        assert!(!s.contains("Other methods"));
        let other = crate::outputs::prisma::tests::sample_other();
        let s = text("results.selection", &Inputs { prisma: Some(&other), ..Default::default() }).unwrap();
        assert!(s.contains("Other methods identified 25 records: 20 reports were sought, 2 could not be retrieved, 18 were assessed and 15 excluded (wrong population (15))."), "{s}");
        assert!(s.contains("45 studies were included"));
        assert!(crate::outputs::tables::coverage(&other).rows[0][1] == "130");
        let syn = snippet("methods.synthesis", &x).unwrap();
        assert!(syn.text.contains("restricted maximum-likelihood"));
        assert!(snippet("results.synthesis", &x).unwrap().text.contains("RR 0.49, 95% CI 0.34 to 0.70"));
        let elig = snippet("methods.eligibility", &x).unwrap();
        assert_eq!(elig.citations, vec!["page2021prisma"]);
        assert!(elig.latex.contains("\\cite{page2021prisma}"));
        assert!(text("nope", &x).is_err());
    }
}
