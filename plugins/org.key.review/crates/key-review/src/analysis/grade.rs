//! Certainty of evidence with the GRADE approach (GRADE Working Group; Guyatt et al. 2008,
//! BMJ 336:924): start high for randomised evidence and low for observational evidence, rate
//! down one or two levels per serious or very serious concern in five domains, rate up for
//! three reasons, and present a summary-of-findings row per outcome. Key cites GRADE and does
//! not modify the approach; suggestions are only suggestions, the reviewer rates each domain.
use super::AnalysisResult;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub const LEVELS: [&str; 4] = ["veryLow", "low", "moderate", "high"];
pub const DOWN: [&str; 5] = ["riskOfBias", "inconsistency", "indirectness", "imprecision", "publicationBias"];
pub const UP: [&str; 3] = ["largeEffect", "doseResponse", "confounding"];

pub fn level_label(level: &str) -> &'static str {
    match level {
        "high" => "High",
        "moderate" => "Moderate",
        "low" => "Low",
        _ => "Very low",
    }
}

/// The reviewer's ratings for one outcome.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Rating {
    pub outcome: String,
    /// `randomised` or `observational`.
    pub design: String,
    /// Domain → levels rated down (0, 1 or 2).
    pub down: BTreeMap<String, u8>,
    /// Reason → levels rated up (0, 1 or 2; dose response and confounding at most 1).
    pub up: BTreeMap<String, u8>,
    /// Domain or reason → the footnote explaining the rating.
    pub reasons: BTreeMap<String, String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Certainty {
    pub level: String,
    pub label: String,
    pub start: String,
    pub down: u8,
    pub up: u8,
}

/// The certainty a rating gives (floor very low, cap high).
pub fn certainty(rating: &Rating) -> Result<Certainty, String> {
    for (domain, n) in &rating.down {
        if !DOWN.contains(&domain.as_str()) || *n > 2 {
            return Err(format!("{domain}: rate down 0, 1 or 2 levels in {}", DOWN.join(", ")));
        }
        if *n > 0 && rating.reasons.get(domain).is_none_or(|r| r.trim().is_empty()) {
            return Err(format!("Say why {domain} is rated down"));
        }
    }
    for (reason, n) in &rating.up {
        let max = if reason == "largeEffect" { 2 } else { 1 };
        if !UP.contains(&reason.as_str()) || *n > max {
            return Err(format!("{reason}: rate up at most {max} level(s); reasons are {}", UP.join(", ")));
        }
    }
    let start = if rating.design == "observational" { 1 } else { 3 };
    let down: u8 = rating.down.values().sum();
    let up: u8 = rating.up.values().sum();
    let level = (start as i32 - down as i32 + up as i32).clamp(0, 3) as usize;
    Ok(Certainty { level: LEVELS[level].into(), label: level_label(LEVELS[level]).into(), start: LEVELS[start].into(), down, up })
}

/// Suggested ratings from the analysis and risk of bias, each with why. The reviewer decides.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Suggestion {
    pub domain: String,
    pub down: u8,
    pub why: String,
}

/// `high_risk_weight`: percent of the analysis's weight from studies judged at high risk of bias.
pub fn suggest(result: &AnalysisResult, high_risk_weight: Option<f64>) -> Vec<Suggestion> {
    let mut out = Vec::new();
    if let Some(w) = high_risk_weight {
        let down = if w >= 50.0 { 1 } else { 0 };
        out.push(Suggestion { domain: "riskOfBias".into(), down, why: format!("{w:.0}% of the weight comes from studies at high risk of bias") });
    }
    let h = &result.heterogeneity;
    let inconsistent = h.i2 >= 50.0 && h.p_q < 0.10;
    out.push(Suggestion { domain: "inconsistency".into(), down: u8::from(inconsistent), why: format!("I² = {:.0}%, p for heterogeneity = {:.3}", h.i2, h.p_q) });
    let crosses = result.pooled.ci_low < 0.0 && result.pooled.ci_high > 0.0;
    out.push(Suggestion {
        domain: "imprecision".into(),
        down: u8::from(crosses),
        why: format!("{}% CI {:.2} to {:.2} {}", (result.level * 100.0).round(), result.show(result.pooled.ci_low), result.show(result.pooled.ci_high), if crosses { "includes no effect" } else { "excludes no effect" }),
    });
    match &result.egger {
        Some(e) if result.studies.len() >= 10 => out.push(Suggestion { domain: "publicationBias".into(), down: u8::from(e.p < 0.10), why: format!("Egger's test p = {:.3} ({} studies)", e.p, result.studies.len()) }),
        _ => out.push(Suggestion { domain: "publicationBias".into(), down: 0, why: format!("Fewer than 10 studies ({}): asymmetry tests are not informative", result.studies.len()) }),
    }
    out
}

/// One row of a summary-of-findings table.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SofRow {
    pub outcome: String,
    pub studies: usize,
    pub participants: Option<f64>,
    pub effect: String,
    pub certainty: Certainty,
    /// Footnotes in order (domain: reason).
    pub footnotes: Vec<String>,
}

pub fn sof_row(result: &AnalysisResult, rating: &Rating, participants: Option<f64>) -> Result<SofRow, String> {
    let c = certainty(rating)?;
    let p = &result.pooled;
    let effect = format!("{} {:.2} ({}% CI {:.2} to {:.2})", result.measure, result.show(p.estimate), (result.level * 100.0).round(), result.show(p.ci_low), result.show(p.ci_high));
    let footnotes = DOWN.iter().chain(UP.iter()).filter_map(|d| rating.reasons.get(*d).filter(|r| !r.trim().is_empty()).map(|r| format!("{}: {r}", domain_label(d)))).collect();
    Ok(SofRow { outcome: rating.outcome.clone(), studies: result.studies.len(), participants, effect, certainty: c, footnotes })
}

pub fn domain_label(domain: &str) -> &'static str {
    match domain {
        "riskOfBias" => "Risk of bias",
        "inconsistency" => "Inconsistency",
        "indirectness" => "Indirectness",
        "imprecision" => "Imprecision",
        "publicationBias" => "Publication bias",
        "largeEffect" => "Large effect",
        "doseResponse" => "Dose–response gradient",
        "confounding" => "Plausible confounding",
        _ => "Other",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::analysis::{Runner, key::{KeyRunner, tests::bcg_input}};

    fn rating(design: &str, down: &[(&str, u8)], up: &[(&str, u8)]) -> Rating {
        Rating {
            outcome: "Tuberculosis".into(),
            design: design.into(),
            down: down.iter().map(|(d, n)| (d.to_string(), *n)).collect(),
            up: up.iter().map(|(d, n)| (d.to_string(), *n)).collect(),
            reasons: down.iter().chain(up.iter()).map(|(d, _)| (d.to_string(), "because".to_string())).collect(),
        }
    }

    #[test]
    fn levels_start_by_design_and_move_within_bounds() {
        assert_eq!(certainty(&rating("randomised", &[], &[])).unwrap().level, "high");
        assert_eq!(certainty(&rating("randomised", &[("inconsistency", 1), ("imprecision", 1)], &[])).unwrap().level, "low");
        assert_eq!(certainty(&rating("randomised", &[("riskOfBias", 2), ("imprecision", 2)], &[])).unwrap().level, "veryLow");
        assert_eq!(certainty(&rating("observational", &[], &[("largeEffect", 2), ("doseResponse", 1)])).unwrap().level, "high");
        assert_eq!(certainty(&rating("observational", &[("indirectness", 1)], &[])).unwrap().level, "veryLow");
        assert!(certainty(&rating("randomised", &[("vibes", 1)], &[])).is_err());
        assert!(certainty(&rating("randomised", &[], &[("doseResponse", 2)])).is_err());
        let mut silent = rating("randomised", &[("imprecision", 1)], &[]);
        silent.reasons.clear();
        assert!(certainty(&silent).is_err(), "rating down needs a reason");
    }

    #[test]
    fn suggestions_and_the_sof_row_come_from_the_analysis() {
        let r = KeyRunner.run(&bcg_input("RR", "reml")).unwrap();
        let s = suggest(&r, Some(10.0));
        let get = |d: &str| s.iter().find(|x| x.domain == d).unwrap().down;
        assert_eq!((get("riskOfBias"), get("inconsistency"), get("imprecision"), get("publicationBias")), (0, 1, 0, 0));
        let row = sof_row(&r, &rating("randomised", &[("inconsistency", 1)], &[]), Some(357347.0)).unwrap();
        assert_eq!(row.certainty.label, "Moderate");
        assert_eq!(row.effect, "RR 0.49 (95% CI 0.34 to 0.70)");
        assert_eq!(row.footnotes, vec!["Inconsistency: because"]);
    }
}
