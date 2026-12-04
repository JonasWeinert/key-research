//! Judgement algorithms. A domain algorithm suggests a domain's judgement from its signalling
//! answers; the overall algorithm suggests the overall judgement from the domains' (final)
//! judgements. Suggestions only: the reviewer judges, and differing needs a reason.
//!
//! RoB 2 follows the algorithms in the RoB 2 guidance (Higgins et al. 2019, riskofbias.info)
//! for individually randomized parallel-group trials, effect of assignment.
//!
//! ROBINS-I V2 follows the flowcharts "Algorithm for reaching default risk of bias judgement"
//! of its template (draft of 20 November 2025), one per domain (Domain 1 in two variants), and
//! its overall table. ROBINS-I (2016) has no algorithm: its template marks each answer green (a
//! potential marker for low risk of bias) or red (for a risk of bias), and says that N/PN to 1.1
//! means low risk of bias due to confounding; the suggestion says what those markers show.
//! ROBINS-E's template gives no algorithm: its domains are judged directly.
use std::collections::BTreeMap;

pub type Answers = BTreeMap<String, String>;

#[derive(Clone, Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Suggestion {
    /// A level id, or None when the answers do not yet decide it.
    pub level: Option<String>,
    pub why: String,
}

fn s(level: &str, why: &str) -> Suggestion {
    Suggestion { level: Some(level.into()), why: why.into() }
}

fn open(why: &str) -> Suggestion {
    Suggestion { level: None, why: why.into() }
}

pub fn known_domain(name: &str) -> bool {
    matches!(
        name,
        "none" | "rob2.d1" | "rob2.d2" | "rob2.d3" | "rob2.d4" | "rob2.d5" | "quadas2.domain" | "nos.stars" | "robins-i.markers" | "robins-i.d1"
            | "robins-i-v2.d1" | "robins-i-v2.d2" | "robins-i-v2.d3" | "robins-i-v2.d4" | "robins-i-v2.d5" | "robins-i-v2.d6"
    )
}

pub fn known_overall(name: &str) -> bool {
    matches!(name, "none" | "worst" | "rob2.overall" | "robins-i-v2.overall" | "amstar2.overall" | "nos.stars")
}

fn a<'x>(answers: &'x Answers, id: &str) -> Option<&'x str> {
    answers.get(id).map(String::as_str)
}
fn yes(v: Option<&str>) -> bool {
    matches!(v, Some("Y" | "PY"))
}
fn no(v: Option<&str>) -> bool {
    matches!(v, Some("N" | "PN"))
}
fn ni(v: Option<&str>) -> bool {
    v == Some("NI")
}

/// A domain's suggestion: algorithms that read the domain's items (ROBINS-I's markers) get it.
pub fn suggest(d: &super::Domain, answers: &Answers) -> Suggestion {
    match d.algorithm.as_str() {
        "robins-i.d1" if answers.get("1.1").is_some_and(|v| matches!(v.as_str(), "N" | "PN")) => {
            s("low", "No potential for confounding (N/PN to 1.1): the template says the study can be considered at low risk of bias due to confounding")
        }
        "robins-i.markers" | "robins-i.d1" => markers(d, answers),
        other => domain(other, answers),
    }
}

/// ROBINS-I (2016): what the template's green and red answers show. Green everywhere suggests
/// low; a red answer suggests a risk of bias, whose size the reviewer judges.
fn markers(d: &super::Domain, x: &Answers) -> Suggestion {
    let mut risk = Vec::new();
    let mut unmarked = Vec::new();
    let mut waiting = Vec::new();
    let mut green = 0;
    for item in d.items.iter().filter(|i| super::Tool::asked(i, x)) {
        let Some(m) = &item.markers else { continue };
        match x.get(&item.id) {
            None => waiting.push(item.id.clone()),
            Some(v) if m.risk.contains(v) => risk.push(format!("{} {v}", item.id)),
            Some(v) if m.low.contains(v) => green += 1,
            Some(v) => unmarked.push(format!("{} {v}", item.id)),
        }
    }
    if !risk.is_empty() {
        return open(&format!("Potential markers for a risk of bias (the template's red answers): {}. Judge Moderate, Serious or Critical", risk.join(", ")));
    }
    if let Some(first) = waiting.first() {
        return open(&format!("Answer {first}"));
    }
    if !unmarked.is_empty() {
        return open(&format!("No marker for {}: judge from the information there is", unmarked.join(", ")));
    }
    if green == 0 {
        return open("Answer the signalling questions");
    }
    s("low", "Every answer is a potential marker for low risk of bias (the template's green answers)")
}

pub fn domain(algorithm: &str, answers: &Answers) -> Suggestion {
    match algorithm {
        "robins-i-v2.d1" => v2(answers, v2_d1),
        "robins-i-v2.d2" => v2(answers, v2_d2),
        "robins-i-v2.d3" => v2(answers, v2_d3),
        "robins-i-v2.d4" => v2(answers, v2_d4),
        "robins-i-v2.d5" => v2(answers, v2_d5),
        "robins-i-v2.d6" => v2(answers, v2_d6),
        "rob2.d1" => rob2_d1(answers),
        "rob2.d2" => rob2_d2(answers),
        "rob2.d3" => rob2_d3(answers),
        "rob2.d4" => rob2_d4(answers),
        "rob2.d5" => rob2_d5(answers),
        "quadas2.domain" => quadas2(answers),
        "nos.stars" => Suggestion { level: None, why: format!("{} star(s)", stars(answers)) },
        _ => open("Judged directly"),
    }
}

fn rob2_d1(x: &Answers) -> Suggestion {
    let (q1, q2, q3) = (a(x, "1.1"), a(x, "1.2"), a(x, "1.3"));
    if q2.is_none() {
        return open("Answer 1.2");
    }
    if no(q2) {
        return s("high", "Allocation was not concealed (1.2)");
    }
    if ni(q2) {
        return match q3 {
            None => open("Answer 1.3"),
            Some(_) if yes(q3) => s("high", "No information on concealment and baseline imbalances suggest a problem (1.2, 1.3)"),
            Some(_) => s("some", "No information on allocation concealment (1.2)"),
        };
    }
    // 1.2 Y/PY
    if q1.is_none() || q3.is_none() {
        return open("Answer 1.1 and 1.3");
    }
    if no(q1) {
        return s("some", "The allocation sequence was not random (1.1)");
    }
    if yes(q3) {
        return s("some", "Baseline imbalances suggest a problem with randomization (1.3)");
    }
    s("low", "Random, concealed allocation without baseline imbalances that suggest a problem")
}

fn rob2_d2(x: &Answers) -> Suggestion {
    // Part 1: deviations from intended interventions.
    let (q1, q2, q3, q4, q5) = (a(x, "2.1"), a(x, "2.2"), a(x, "2.3"), a(x, "2.4"), a(x, "2.5"));
    if q1.is_none() || q2.is_none() {
        return open("Answer 2.1 and 2.2");
    }
    let part1 = if no(q1) && no(q2) {
        Some("low")
    } else if q3.is_none() {
        return open("Answer 2.3");
    } else if no(q3) {
        Some("low")
    } else if ni(q3) {
        Some("some")
    } else if q4.is_none() {
        return open("Answer 2.4");
    } else if no(q4) {
        Some("some")
    } else if q5.is_none() {
        return open("Answer 2.5");
    } else if yes(q5) {
        Some("some")
    } else {
        Some("high")
    };
    // Part 2: the analysis used to estimate the effect of assignment.
    let (q6, q7) = (a(x, "2.6"), a(x, "2.7"));
    let part2 = match q6 {
        None => return open("Answer 2.6"),
        Some(_) if yes(q6) => "low",
        Some(_) => match q7 {
            None => return open("Answer 2.7"),
            Some(_) if no(q7) => "some",
            Some(_) => "high",
        },
    };
    let worst = worst_of(&[part1.unwrap_or("low"), part2], &["low", "some", "high"]);
    let why = match (part1, part2) {
        (Some("low"), "low") => "No problematic deviations and an appropriate analysis",
        (Some("high"), _) => "Deviations arising from the trial context, likely to affect the outcome and not balanced (2.3–2.5)",
        (_, "high") => "An inappropriate analysis with potential for substantial impact (2.6, 2.7)",
        (_, "some") => "An inappropriate analysis without substantial impact (2.6, 2.7)",
        _ => "Some concerns about deviations from the intended interventions (2.1–2.5)",
    };
    s(worst, why)
}

fn rob2_d3(x: &Answers) -> Suggestion {
    let (q1, q2, q3, q4) = (a(x, "3.1"), a(x, "3.2"), a(x, "3.3"), a(x, "3.4"));
    match q1 {
        None => open("Answer 3.1"),
        Some(_) if yes(q1) => s("low", "Outcome data available for (nearly) all participants (3.1)"),
        _ => match q2 {
            None => open("Answer 3.2"),
            Some(_) if yes(q2) => s("low", "Evidence that the result is not biased by missing data (3.2)"),
            _ => match q3 {
                None => open("Answer 3.3"),
                Some(_) if no(q3) => s("low", "Missingness could not depend on the true value (3.3)"),
                _ => match q4 {
                    None => open("Answer 3.4"),
                    Some(_) if no(q4) => s("some", "Missingness could, but is not likely to, depend on the true value (3.4)"),
                    _ => s("high", "Missingness likely depends on the true value (3.4)"),
                },
            },
        },
    }
}

fn rob2_d4(x: &Answers) -> Suggestion {
    let (q1, q2, q3, q4, q5) = (a(x, "4.1"), a(x, "4.2"), a(x, "4.3"), a(x, "4.4"), a(x, "4.5"));
    if q1.is_none() || q2.is_none() {
        return open("Answer 4.1 and 4.2");
    }
    if yes(q1) {
        return s("high", "The method of measuring the outcome was inappropriate (4.1)");
    }
    if yes(q2) {
        return s("high", "Measurement could have differed between groups (4.2)");
    }
    // Both N/PN: low is reachable; an NI in 4.1 or 4.2 caps the domain at some concerns.
    let clean = no(q1) && no(q2);
    let settle = |why: &str| if clean { s("low", why) } else { s("some", "No information on the measurement method or its differences between groups (4.1, 4.2)") };
    match q3 {
        None => open("Answer 4.3"),
        Some(_) if no(q3) => settle("Outcome assessors were not aware of the intervention received (4.3)"),
        _ => match q4 {
            None => open("Answer 4.4"),
            Some(_) if no(q4) => settle("Knowledge of the intervention could not have influenced the assessment (4.4)"),
            _ => match q5 {
                None => open("Answer 4.5"),
                Some(_) if no(q5) => s("some", "The assessment could have been, but was not likely, influenced (4.5)"),
                _ => s("high", "The assessment was likely influenced by knowledge of the intervention (4.5)"),
            },
        },
    }
}

fn rob2_d5(x: &Answers) -> Suggestion {
    let (q1, q2, q3) = (a(x, "5.1"), a(x, "5.2"), a(x, "5.3"));
    if q2.is_none() || q3.is_none() {
        return open("Answer 5.2 and 5.3");
    }
    if yes(q2) || yes(q3) {
        return s("high", "The result was likely selected from multiple measurements or analyses (5.2, 5.3)");
    }
    if ni(q2) || ni(q3) {
        return s("some", "No information on selection from multiple measurements or analyses (5.2, 5.3)");
    }
    match q1 {
        None => open("Answer 5.1"),
        Some(_) if yes(q1) => s("low", "Analysed as pre-specified, with no selection of the reported result"),
        _ => s("some", "Not shown to follow a pre-specified analysis plan (5.1)"),
    }
}

// ── ROBINS-I V2: the template's flowcharts ─────────────────────────────────────────────
// A step reads one answer; a missing answer, or one the flowchart has no arrow for, stops the
// walk with an open suggestion naming the question.

type Walk = Result<Suggestion, Suggestion>;

fn v2(x: &Answers, f: fn(&Answers) -> Walk) -> Suggestion {
    f(x).unwrap_or_else(|stop| stop)
}

/// The answer to `id` (the template numbers it `num`), checked against the flowchart's arrows.
fn get<'x>(x: &'x Answers, id: &str, num: &str, arrows: &[&str]) -> Result<&'x str, Suggestion> {
    match x.get(id).map(String::as_str) {
        None | Some("NA") => Err(open(&format!("Answer {num}"))),
        Some(v) if arrows.contains(&v) => Ok(v),
        Some(v) => Err(open(&format!("{num}: the algorithm has no path for {v}; answer {}", arrows.join("/")))),
    }
}

fn is(v: &str, set: &[&str]) -> bool {
    set.contains(&v)
}

const YES: &[&str] = &["Y", "PY"];
const NO: &[&str] = &["N", "PN"];
const YN: &[&str] = &["Y", "PY", "N", "PN", "NI"];
const WSN: &[&str] = &["Y", "PY", "WN", "SN", "NI"];
const LOW_EXCEPT: &str = "Low risk of bias except for concerns about uncontrolled confounding";

fn v2_d1(x: &Answers) -> Walk {
    // Variant B (per-protocol effect, time-varying confounding) when its questions are answered.
    if x.keys().any(|k| k.starts_with("1b.")) { v2_d1b(x) } else { v2_d1a(x) }
}

/// Domain 1, variant A: 1.1 controlled for all important confounding factors, 1.2 measured
/// validly and reliably, 1.3 control for post-intervention variables, 1.4 negative controls.
fn v2_d1a(x: &Answers) -> Walk {
    let negative = || get(x, "1a.4", "1.4", &["Y", "PY", "N", "PN"]);
    let q1 = get(x, "1a.1", "1.1", WSN)?;
    if is(q1, &["SN", "NI"]) {
        return Ok(if is(negative()?, YES) {
            s("critical", "Important confounding not controlled for (1.1), and negative controls or other considerations suggest serious uncontrolled confounding (1.4)")
        } else {
            s("serious", "Important confounding not controlled for, or no information (1.1)")
        });
    }
    if is(get(x, "1a.3", "1.3", YN)?, YES) {
        if is(negative()?, YES) {
            return Ok(s("critical", "Control for post-intervention variables (1.3), and negative controls or other considerations suggest serious uncontrolled confounding (1.4)"));
        }
        return Ok(if is(get(x, "1a.2", "1.2", WSN)?, YES) {
            s("serious", "Control for post-intervention variables (1.3)")
        } else {
            s("critical", "Control for post-intervention variables (1.3), and confounding factors not measured validly and reliably (1.2)")
        });
    }
    let q2 = get(x, "1a.2", "1.2", WSN)?;
    if is(q2, &["SN", "NI"]) {
        return Ok(s("serious", "Confounding factors not measured validly and reliably, or no information (1.2)"));
    }
    let all = q1 != "WN" && is(q2, YES);
    Ok(match (all, is(negative()?, YES)) {
        (_, true) => s("serious", "Negative controls or other considerations suggest serious uncontrolled confounding (1.4)"),
        (true, false) => s("low", LOW_EXCEPT),
        (false, false) => s("moderate", "Uncontrolled confounding or measurement error in confounders, probably not substantial (WN to 1.1 or 1.2)"),
    })
}

/// Domain 1, variant B: 1.1 appropriate analysis method, 1.2 controlled for all important
/// confounding factors, 1.3 measured validly and reliably, 1.4 control for variables measured
/// after the start of intervention, 1.5 negative controls.
fn v2_d1b(x: &Answers) -> Walk {
    let negative = || get(x, "1b.5", "1.5", &["Y", "PY", "N", "PN"]);
    let bottom = |why: &str| -> Walk {
        Ok(if is(negative()?, YES) {
            s("critical", &format!("{why}, and negative controls or other considerations suggest serious uncontrolled confounding (1.5)"))
        } else {
            s("serious", why)
        })
    };
    if !is(get(x, "1b.1", "1.1", YN)?, YES) {
        if is(get(x, "1b.4", "1.4", YN)?, YES) {
            return Ok(s("critical", "An analysis method not appropriate for time-varying confounding (1.1) that controlled for variables measured after the start of intervention (1.4)"));
        }
        return bottom("An analysis method not appropriate for time-varying confounding (1.1)");
    }
    let q2 = get(x, "1b.2", "1.2", WSN)?;
    if is(q2, &["SN", "NI"]) {
        return bottom("Important confounding not controlled for, or no information (1.2)");
    }
    let q3 = get(x, "1b.3", "1.3", WSN)?;
    if is(q3, &["SN", "NI"]) {
        return Ok(s("serious", "Confounding factors not measured validly and reliably, or no information (1.3)"));
    }
    let all = q2 != "WN" && is(q3, YES);
    Ok(match (all, is(negative()?, YES)) {
        (_, true) => s("serious", "Negative controls or other considerations suggest serious uncontrolled confounding (1.5)"),
        (true, false) => s("low", LOW_EXCEPT),
        (false, false) => s("moderate", "Uncontrolled confounding or measurement error in confounders, probably not substantial (WN to 1.2 or 1.3)"),
    })
}

/// Domain 2: 2.1 strategies distinguishable at the start of follow-up, 2.2 almost all events
/// after they were, 2.3 an appropriate analysis, 2.4 classification influenced by the outcome,
/// 2.5 further classification errors.
fn v2_d2(x: &Answers) -> Walk {
    const INFLUENCED: &[&str] = &["SY", "WY", "N", "PN", "NI"];
    // Which 2.5 box the walk reaches: 0 top, 1 middle, 2 bottom.
    let row = if is(get(x, "2.1", "2.1", YN)?, YES) || is(get(x, "2.2", "2.2", YN)?, YES) {
        match get(x, "2.4", "2.4", INFLUENCED)? {
            "SY" => 2,
            "WY" | "NI" => 1,
            _ => 0,
        }
    } else {
        let q3 = get(x, "2.3", "2.3", INFLUENCED)?;
        let q4 = get(x, "2.4", "2.4", INFLUENCED)?;
        match (q3, q4) {
            ("SY", "SY") => 2,
            ("SY", "WY" | "NI") => 1,
            ("SY", _) => 0,
            ("WY" | "NI", "SY") => return Ok(s("critical", "Classification substantially influenced by the outcome (2.4), with an analysis that only partly avoided immortal time (2.3)")),
            ("WY" | "NI", "WY" | "NI") => 2,
            ("WY" | "NI", _) => 1,
            (_, "N" | "PN") => 2,
            _ => return Ok(s("critical", "Immortal time not avoided by the analysis (2.3), and classification influenced by the outcome or no information (2.4)")),
        }
    };
    let errors = !is(get(x, "2.5", "2.5", YN)?, NO);
    Ok(match (row, errors) {
        (0, false) => s("low", "No immortal-time problem, classification not influenced by the outcome and no further errors likely"),
        (0, true) => s("moderate", "Further classification errors likely, or no information (2.5)"),
        (1, false) => s("moderate", "Some concern about immortal time or classification influenced by the outcome (2.3, 2.4)"),
        (1, true) => s("serious", "Some concern about immortal time or classification (2.3, 2.4), and further classification errors likely (2.5)"),
        (_, false) => s("serious", "Serious concern about immortal time or classification influenced by the outcome (2.3, 2.4)"),
        (_, true) => s("critical", "Serious concern about immortal time or classification (2.3, 2.4), and further classification errors likely (2.5)"),
    })
}

/// Domain 3: part A (3.1, 3.2: prevalent users and immortal time) and part B (3.3–3.5:
/// selection on characteristics after the start); the worst part counts, and a serious one is
/// reconsidered through 3.6–3.8 (correction, sensitivity analyses, severity).
fn v2_d3(x: &Answers) -> Walk {
    // The flowchart labels 3.1's arrow to Serious "SY"; the question's own option is SN.
    let a = match get(x, "3.1", "3.1", &["Y", "PY", "WN", "SN", "SY", "NI"])? {
        "SN" | "SY" => 2,
        "WN" | "NI" => 1,
        _ => usize::from(is(get(x, "3.2", "3.2", YN)?, YES)),
    };
    let q3 = get(x, "3.3", "3.3", YN)?;
    let b = if is(q3, NO) {
        0
    } else if q3 == "NI" {
        1
    } else {
        let q4 = get(x, "3.4", "3.4", YN)?;
        if is(q4, NO) {
            0
        } else if q4 == "NI" {
            1
        } else if is(get(x, "3.5", "3.5", YN)?, YES) {
            2
        } else {
            1
        }
    };
    match a.max(b) {
        0 => return Ok(s("low", "Follow-up from the start of the strategies and no selection on characteristics after the start (A and B low)")),
        1 => return Ok(s("moderate", "At worst moderate concerns about selection (3.1–3.5)")),
        _ => {}
    }
    if is(get(x, "3.6", "3.6", YN)?, YES) {
        return Ok(s("moderate", "Serious selection concerns, but the analysis corrected for them (3.6)"));
    }
    if is(get(x, "3.7", "3.7", YN)?, YES) {
        return Ok(s("moderate", "Serious selection concerns, but sensitivity analyses showed a minimal impact (3.7)"));
    }
    Ok(if is(get(x, "3.8", "3.8", YN)?, YES) {
        s("critical", "Selection biases severe enough to leave the result out of a quantitative synthesis (3.8)")
    } else {
        s("serious", "Selection biases neither corrected for nor shown to be minimal (3.6, 3.7)")
    })
}

/// Domain 4: complete data (4.1–4.3), a complete-case analysis (4.4–4.6), imputation (4.7–4.9)
/// or another method (4.10), and evidence that the result is not biased (4.11).
fn v2_d4(x: &Answers) -> Walk {
    let complete: Vec<Option<&str>> = ["4.1", "4.2", "4.3"].iter().map(|q| x.get(*q).map(String::as_str)).collect();
    if complete.iter().all(|v| v.is_some_and(|v| is(v, YES))) {
        return Ok(s("low", "Complete data for (nearly) all participants (4.1–4.3)"));
    }
    if !complete.iter().any(|v| v.is_some_and(|v| is(v, &["N", "PN", "NI"]))) {
        return Err(open("Answer 4.1, 4.2 and 4.3"));
    }
    // The 4.11 boxes, top to bottom.
    let evidence = |row: usize, why: &str| -> Walk {
        let (unbiased, biased) = [("low", "moderate"), ("moderate", "serious"), ("serious", "critical")][row];
        Ok(if is(get(x, "4.11", "4.11", &["Y", "PY", "N", "PN"])?, YES) {
            s(unbiased, &format!("{why}; evidence that the result was not biased by missing data (4.11)"))
        } else {
            s(biased, &format!("{why}; no evidence that the result was not biased (4.11)"))
        })
    };
    let method = |v: &str, why: &str| -> Walk {
        match v {
            "Y" | "PY" => Ok(s("low", why)),
            "SN" => evidence(2, "Missing data handled such that bias would not be substantially reduced"),
            _ => evidence(1, "Missing data handled with possible bias, probably not substantial, or no information"),
        }
    };
    if !is(get(x, "4.4", "4.4", YN)?, NO) {
        if is(get(x, "4.5", "4.5", YN)?, NO) {
            return Ok(s("low", "A complete-case analysis whose exclusions are not likely related to the true outcome (4.5)"));
        }
        return match get(x, "4.6", "4.6", WSN)? {
            "Y" | "PY" => evidence(0, "The outcome–missingness relationship is explained by the analysis model (4.6)"),
            "SN" => evidence(2, "The outcome–missingness relationship is not explained by the model, and bias is likely substantial (4.6)"),
            _ => evidence(1, "The outcome–missingness relationship is not fully explained by the model, or no information (4.6)"),
        };
    }
    if is(get(x, "4.7", "4.7", YN)?, YES) {
        if !is(get(x, "4.8", "4.8", YN)?, YES) {
            return Ok(s("serious", "Imputation without a reasonable missing-at-random assumption (4.8)"));
        }
        return method(get(x, "4.9", "4.9", WSN)?, "Imputation performed appropriately (4.9)");
    }
    method(get(x, "4.10", "4.10", WSN)?, "An appropriate alternative method corrected for missing data (4.10)")
}

/// Domain 5: 5.1 measurement differs between groups, 5.2 assessors aware, 5.3 assessment
/// influenced by that knowledge.
fn v2_d5(x: &Answers) -> Walk {
    let q1 = get(x, "5.1", "5.1", YN)?;
    if is(q1, YES) {
        return Ok(s("serious", "Measurement or ascertainment of the outcome could have differed between groups (5.1)"));
    }
    let unknown = q1 == "NI";
    if is(get(x, "5.2", "5.2", YN)?, NO) {
        return Ok(if unknown {
            s("moderate", "No information on whether measurement differed between groups (5.1)")
        } else {
            s("low", "Comparable measurement, by assessors unaware of the intervention (5.1, 5.2)")
        });
    }
    Ok(match get(x, "5.3", "5.3", &["SY", "WY", "N", "PN", "NI"])? {
        "SY" => s("serious", "Assessment could have been influenced to a large extent by knowledge of the intervention (5.3)"),
        "N" | "PN" if !unknown => s("low", "Assessment could not have been influenced by knowledge of the intervention (5.3)"),
        "N" | "PN" => s("moderate", "No information on whether measurement differed between groups (5.1)"),
        _ => s("moderate", "Assessment could have been influenced to a small extent, or no information (5.3)"),
    })
}

/// Domain 6: 6.1 reported as planned; else selection from multiple outcome measurements,
/// analyses or subgroups (6.2–6.4).
fn v2_d6(x: &Answers) -> Walk {
    if is(get(x, "6.1", "6.1", YN)?, YES) {
        return Ok(s("low", "Reported in accordance with an available, pre-determined analysis plan (6.1)"));
    }
    let answers = ["6.2", "6.3", "6.4"].iter().map(|q| get(x, q, q, YN)).collect::<Result<Vec<_>, _>>()?;
    let yes = answers.iter().filter(|v| is(v, YES)).count();
    let ni = answers.iter().filter(|v| **v == "NI").count();
    Ok(match (yes, ni) {
        (0, 0) => s("low", "No selection from multiple measurements, analyses or subgroups (6.2–6.4)"),
        (0, 3) => s("serious", "No information on selection of the reported result (6.2–6.4)"),
        (0, _) => s("moderate", "No information on some ways the result could have been selected, and none likely (6.2–6.4)"),
        (1, _) => s("serious", "The result was likely selected in one way (6.2–6.4)"),
        _ => s("critical", "The result was likely selected in two or more ways (6.2–6.4)"),
    })
}

fn quadas2(x: &Answers) -> Suggestion {
    if x.values().any(|v| v == "N") {
        s("high", "At least one signalling question answered No")
    } else if x.values().any(|v| v == "U") {
        s("unclear", "Unclear answers and no answer No")
    } else if x.is_empty() {
        open("Answer the signalling questions")
    } else {
        s("low", "All signalling questions answered Yes")
    }
}

/// Newcastle–Ottawa stars among these answers.
pub fn stars(x: &Answers) -> u32 {
    x.values().map(|v| match v.as_str() {
        "star" => 1,
        "2" => 2,
        "1" => 1,
        _ => 0,
    }).sum()
}

fn worst_of<'a>(levels: &[&'a str], order: &[&str]) -> &'a str {
    levels.iter().copied().max_by_key(|l| order.iter().position(|o| o == l).unwrap_or(0)).unwrap_or("low")
}

/// The overall suggestion from the domains' judgements (`domains` in tool order; None when a
/// domain is not judged yet). `items` are all answers (AMSTAR 2 rates items, not domains).
pub fn overall(tool: &super::Tool, domains: &[Option<String>], items: &Answers) -> Suggestion {
    match tool.overall.as_str() {
        "amstar2.overall" => amstar2(tool, items),
        "nos.stars" => Suggestion { level: None, why: format!("{} of 9 stars", stars(items)) },
        // A checklist appraised item by item (CASP) suggests no overall level.
        "none" => open("Appraised question by question"),
        rule => {
            if domains.iter().any(Option::is_none) {
                return open("Judge every domain first");
            }
            let order: Vec<&str> = tool.levels.iter().map(|l| l.id.as_str()).filter(|l| *l != "ni").collect();
            let judged: Vec<&str> = domains.iter().flatten().map(String::as_str).collect();
            let worst = worst_of(&judged, &order);
            if rule == "robins-i-v2.overall" {
                // The template's overall table: the worst domain; several Moderate may add up to
                // Serious and several Serious to Critical (the reviewer decides).
                let count = |l: &str| judged.iter().filter(|j| **j == l).count();
                return match worst {
                    "critical" => s("critical", "At least one domain at critical risk of bias"),
                    "serious" if count("serious") >= 2 => s("serious", &format!("Serious risk of bias in {} domains: judge whether together they make the result critical", count("serious"))),
                    "serious" => s("serious", "At least one domain at serious risk of bias and none critical"),
                    "moderate" if count("moderate") >= 2 => s("moderate", &format!("Moderate risk of bias in {} domains: judge whether together they make the result serious", count("moderate"))),
                    "moderate" => s("moderate", "At least one domain at moderate risk of bias and none serious or critical"),
                    _ if judged.contains(&"ni") => s("ni", "No information in at least one domain"),
                    _ => s("low", "Low risk of bias except for concerns about uncontrolled confounding in Domain 1, and low in every other domain"),
                };
            }
            if rule == "rob2.overall" {
                let concerns = judged.iter().filter(|j| **j == "some").count();
                return match worst {
                    "high" => s("high", "At least one domain at high risk of bias"),
                    "some" if concerns >= 2 => s("some", &format!("Some concerns in {concerns} domains: judge whether together they substantially lower confidence in the result, which makes it high risk")),
                    "some" => s("some", "Some concerns in one domain and no domain at high risk"),
                    _ => s("low", "Low risk of bias in every domain"),
                };
            }
            if judged.contains(&"ni") && worst == order.first().copied().unwrap_or("low") {
                return s("ni", "No information in at least one domain");
            }
            s(worst, "The least favourable domain judgement")
        }
    }
}

fn amstar2(tool: &super::Tool, x: &Answers) -> Suggestion {
    let items: Vec<&super::Item> = tool.domains.iter().flat_map(|d| &d.items).collect();
    if items.iter().any(|i| !x.contains_key(&i.id)) {
        return open("Rate every item");
    }
    let flaw = |i: &&&super::Item| x.get(&i.id).map(String::as_str) == Some("N");
    let critical = items.iter().filter(|i| i.critical).filter(flaw).count();
    let weak = items.iter().filter(|i| !i.critical).filter(flaw).count();
    let why = format!("{critical} critical flaw(s), {weak} non-critical weakness(es)");
    match (critical, weak) {
        (0, 0 | 1) => s("high", &why),
        (0, _) => s("moderate", &why),
        (1, _) => s("low", &why),
        _ => s("criticallyLow", &why),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn answers(pairs: &[(&str, &str)]) -> Answers {
        pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
    }
    fn level(sg: Suggestion) -> Option<String> {
        sg.level
    }

    #[test]
    fn rob2_domain_algorithms_follow_the_guidance() {
        let l = |alg: &str, p: &[(&str, &str)]| level(domain(alg, &answers(p)));
        // D1
        assert_eq!(l("rob2.d1", &[("1.1", "Y"), ("1.2", "Y"), ("1.3", "N")]), Some("low".into()));
        assert_eq!(l("rob2.d1", &[("1.1", "NI"), ("1.2", "PY"), ("1.3", "NI")]), Some("low".into()));
        assert_eq!(l("rob2.d1", &[("1.1", "Y"), ("1.2", "N"), ("1.3", "N")]), Some("high".into()));
        assert_eq!(l("rob2.d1", &[("1.1", "Y"), ("1.2", "NI"), ("1.3", "Y")]), Some("high".into()));
        assert_eq!(l("rob2.d1", &[("1.1", "Y"), ("1.2", "NI"), ("1.3", "N")]), Some("some".into()));
        assert_eq!(l("rob2.d1", &[("1.1", "N"), ("1.2", "Y"), ("1.3", "N")]), Some("some".into()));
        assert_eq!(l("rob2.d1", &[("1.1", "Y"), ("1.2", "Y"), ("1.3", "PY")]), Some("some".into()));
        assert_eq!(l("rob2.d1", &[("1.1", "Y")]), None);
        // D2: blinded and analysed appropriately; unblinded with harmful, unbalanced deviations; a flawed analysis.
        assert_eq!(l("rob2.d2", &[("2.1", "N"), ("2.2", "PN"), ("2.6", "Y")]), Some("low".into()));
        assert_eq!(l("rob2.d2", &[("2.1", "Y"), ("2.2", "Y"), ("2.3", "Y"), ("2.4", "PY"), ("2.5", "N"), ("2.6", "Y")]), Some("high".into()));
        assert_eq!(l("rob2.d2", &[("2.1", "Y"), ("2.2", "Y"), ("2.3", "Y"), ("2.4", "Y"), ("2.5", "Y"), ("2.6", "Y")]), Some("some".into()));
        assert_eq!(l("rob2.d2", &[("2.1", "Y"), ("2.2", "N"), ("2.3", "N"), ("2.6", "N"), ("2.7", "N")]), Some("some".into()));
        assert_eq!(l("rob2.d2", &[("2.1", "N"), ("2.2", "N"), ("2.6", "PN"), ("2.7", "NI")]), Some("high".into()));
        assert_eq!(l("rob2.d2", &[("2.1", "Y"), ("2.2", "Y")]), None);
        // D3
        assert_eq!(l("rob2.d3", &[("3.1", "PY")]), Some("low".into()));
        assert_eq!(l("rob2.d3", &[("3.1", "N"), ("3.2", "N"), ("3.3", "N")]), Some("low".into()));
        assert_eq!(l("rob2.d3", &[("3.1", "N"), ("3.2", "N"), ("3.3", "Y"), ("3.4", "PN")]), Some("some".into()));
        assert_eq!(l("rob2.d3", &[("3.1", "N"), ("3.2", "NI"), ("3.3", "NI"), ("3.4", "NI")]), Some("high".into()));
        // D4
        assert_eq!(l("rob2.d4", &[("4.1", "PY"), ("4.2", "N")]), Some("high".into()));
        assert_eq!(l("rob2.d4", &[("4.1", "N"), ("4.2", "N"), ("4.3", "N")]), Some("low".into()));
        assert_eq!(l("rob2.d4", &[("4.1", "N"), ("4.2", "NI"), ("4.3", "N")]), Some("some".into()));
        assert_eq!(l("rob2.d4", &[("4.1", "N"), ("4.2", "N"), ("4.3", "Y"), ("4.4", "Y"), ("4.5", "PN")]), Some("some".into()));
        assert_eq!(l("rob2.d4", &[("4.1", "N"), ("4.2", "N"), ("4.3", "Y"), ("4.4", "Y"), ("4.5", "NI")]), Some("high".into()));
        // D5
        assert_eq!(l("rob2.d5", &[("5.1", "Y"), ("5.2", "N"), ("5.3", "PN")]), Some("low".into()));
        assert_eq!(l("rob2.d5", &[("5.1", "Y"), ("5.2", "N"), ("5.3", "PY")]), Some("high".into()));
        assert_eq!(l("rob2.d5", &[("5.1", "NI"), ("5.2", "N"), ("5.3", "N")]), Some("some".into()));
        assert_eq!(l("rob2.d5", &[("5.1", "Y"), ("5.2", "NI"), ("5.3", "N")]), Some("some".into()));
    }

    #[test]
    fn robins_algorithms_follow_the_templates() {
        let v2 = crate::rob::tool("robins-i-v2").unwrap();
        let at = |d: usize, p: &[(&str, &str)]| level(suggest(&v2.domains[d], &answers(p)));
        let some = |l: &str| Some(l.to_string());
        // D1 variant A: all controlled and measured, no post-intervention control, no signal.
        assert_eq!(at(0, &[("1a.1", "Y"), ("1a.3", "N"), ("1a.2", "PY"), ("1a.4", "N")]), some("low"));
        assert!(suggest(&v2.domains[0], &answers(&[("1a.1", "Y"), ("1a.3", "N"), ("1a.2", "PY"), ("1a.4", "N")])).why.contains("uncontrolled confounding"));
        assert_eq!(at(0, &[("1a.1", "WN"), ("1a.3", "N"), ("1a.2", "Y"), ("1a.4", "PN")]), some("moderate"));
        assert_eq!(at(0, &[("1a.1", "SN"), ("1a.4", "Y")]), some("critical"));
        assert_eq!(at(0, &[("1a.1", "Y"), ("1a.3", "Y"), ("1a.4", "N"), ("1a.2", "WN")]), some("critical"));
        assert_eq!(at(0, &[("1a.1", "Y"), ("1a.3", "N")]), None);
        // D1 variant B.
        assert_eq!(at(0, &[("1b.1", "Y"), ("1b.2", "Y"), ("1b.3", "WN"), ("1b.5", "N")]), some("moderate"));
        assert_eq!(at(0, &[("1b.1", "N"), ("1b.4", "N"), ("1b.5", "PN")]), some("serious"));
        assert_eq!(at(0, &[("1b.1", "NI"), ("1b.4", "Y")]), some("critical"));
        // D2.
        assert_eq!(at(1, &[("2.1", "Y"), ("2.4", "N"), ("2.5", "N")]), some("low"));
        assert_eq!(at(1, &[("2.1", "N"), ("2.2", "N"), ("2.3", "WY"), ("2.4", "SY")]), some("critical"));
        assert_eq!(at(1, &[("2.1", "N"), ("2.2", "N"), ("2.3", "N"), ("2.4", "N"), ("2.5", "N")]), some("serious"));
        assert_eq!(at(1, &[("2.1", "Y"), ("2.4", "WY"), ("2.5", "PY")]), some("serious"));
        // D3: parts A and B, then 3.6–3.8 for a serious part.
        assert_eq!(at(2, &[("3.1", "Y"), ("3.2", "N"), ("3.3", "N")]), some("low"));
        assert_eq!(at(2, &[("3.1", "WN"), ("3.3", "N")]), some("moderate"));
        assert_eq!(at(2, &[("3.1", "SN"), ("3.3", "N"), ("3.6", "Y")]), some("moderate"));
        assert_eq!(at(2, &[("3.1", "Y"), ("3.2", "N"), ("3.3", "Y"), ("3.4", "Y"), ("3.5", "Y"), ("3.6", "N"), ("3.7", "N"), ("3.8", "Y")]), some("critical"));
        // D4.
        assert_eq!(at(3, &[("4.1", "Y"), ("4.2", "Y"), ("4.3", "PY")]), some("low"));
        assert_eq!(at(3, &[("4.1", "Y"), ("4.2", "N"), ("4.3", "Y"), ("4.4", "Y"), ("4.5", "Y"), ("4.6", "SN"), ("4.11", "N")]), some("critical"));
        assert_eq!(at(3, &[("4.2", "N"), ("4.4", "N"), ("4.7", "Y"), ("4.8", "N")]), some("serious"));
        assert_eq!(at(3, &[("4.2", "N"), ("4.4", "N"), ("4.7", "N"), ("4.10", "WN"), ("4.11", "Y")]), some("moderate"));
        // D5 and D6.
        assert_eq!(at(4, &[("5.1", "N"), ("5.2", "Y"), ("5.3", "WY")]), some("moderate"));
        assert_eq!(at(4, &[("5.1", "NI"), ("5.2", "N")]), some("moderate"));
        assert_eq!(at(4, &[("5.1", "PY")]), some("serious"));
        assert_eq!(at(5, &[("6.1", "N"), ("6.2", "N"), ("6.3", "NI"), ("6.4", "N")]), some("moderate"));
        assert_eq!(at(5, &[("6.1", "N"), ("6.2", "NI"), ("6.3", "NI"), ("6.4", "NI")]), some("serious"));
        assert_eq!(at(5, &[("6.1", "N"), ("6.2", "Y"), ("6.3", "PY"), ("6.4", "N")]), some("critical"));
        // Overall: the worst domain, several serious flagged for the reviewer.
        let d = |v: &[&str]| v.iter().map(|x| Some(x.to_string())).collect::<Vec<_>>();
        let none = Answers::new();
        assert_eq!(overall(&v2, &d(&["low"; 6]), &none).level, some("low"));
        let two = overall(&v2, &d(&["serious", "serious", "low", "moderate", "low", "low"]), &none);
        assert_eq!(two.level, some("serious"));
        assert!(two.why.contains("critical"));
        // ROBINS-I (2016): the template's N/PN to 1.1 and its green and red markers.
        let i = crate::rob::tool("robins-i").unwrap();
        assert_eq!(level(suggest(&i.domains[0], &answers(&[("1.1", "PN")]))), some("low"));
        assert_eq!(level(suggest(&i.domains[2], &answers(&[("3.1", "Y"), ("3.2", "PY"), ("3.3", "N")]))), some("low"));
        let red = suggest(&i.domains[2], &answers(&[("3.1", "Y"), ("3.2", "N"), ("3.3", "N")]));
        assert_eq!(red.level, None);
        assert!(red.why.contains("3.2 N") && red.why.contains("Judge Moderate"));
        assert_eq!(level(suggest(&i.domains[2], &answers(&[("3.1", "Y")]))), None);
        assert!(i.domains.iter().all(|d| known_domain(&d.algorithm)) && v2.domains.iter().all(|d| d.algorithm.starts_with("robins-i-v2.")));
    }

    #[test]
    fn overall_rules() {
        let rob2 = crate::rob::tool("rob2").unwrap();
        let d = |v: &[&str]| v.iter().map(|x| Some(x.to_string())).collect::<Vec<_>>();
        let none = Answers::new();
        assert_eq!(overall(&rob2, &d(&["low"; 5]), &none).level.as_deref(), Some("low"));
        assert_eq!(overall(&rob2, &d(&["low", "some", "low", "low", "low"]), &none).level.as_deref(), Some("some"));
        let several = overall(&rob2, &d(&["some", "some", "low", "low", "low"]), &none);
        assert_eq!(several.level.as_deref(), Some("some"));
        assert!(several.why.contains("substantially lower"));
        assert_eq!(overall(&rob2, &d(&["low", "high", "low", "low", "low"]), &none).level.as_deref(), Some("high"));
        assert_eq!(overall(&rob2, &[Some("low".into()), None, None, None, None], &none).level, None);
        let robins = crate::rob::tool("robins-i").unwrap();
        assert_eq!(overall(&robins, &d(&["low", "moderate", "serious", "low", "low", "low", "low"]), &none).level.as_deref(), Some("serious"));
        let amstar = crate::rob::tool("amstar2").unwrap();
        let all = |overrides: &[(&str, &str)]| {
            let mut x: Answers = (1..=16).map(|i| (i.to_string(), "Y".to_string())).collect();
            x.extend(overrides.iter().map(|(k, v)| (k.to_string(), v.to_string())));
            overall(&amstar, &[], &x).level
        };
        assert_eq!(all(&[]).as_deref(), Some("high"));
        assert_eq!(all(&[("1", "N")]).as_deref(), Some("high"));
        assert_eq!(all(&[("1", "N"), ("3", "N")]).as_deref(), Some("moderate"));
        assert_eq!(all(&[("2", "N")]).as_deref(), Some("low"));
        assert_eq!(all(&[("2", "N"), ("15", "N")]).as_deref(), Some("criticallyLow"));
        assert_eq!(all(&[("11", "NMA"), ("12", "NMA"), ("15", "NMA")]).as_deref(), Some("high"));
        let quadas = crate::rob::tool("quadas2").unwrap();
        assert_eq!(level(domain("quadas2.domain", &answers(&[("1.1", "Y"), ("1.2", "U")]))).as_deref(), Some("unclear"));
        assert_eq!(overall(&quadas, &d(&["low", "unclear", "high", "low"]), &none).level.as_deref(), Some("high"));
        let nos = crate::rob::tool("nos-cohort").unwrap();
        assert!(overall(&nos, &[], &answers(&[("S1", "star"), ("C1", "2"), ("O1", "none")])).why.starts_with("3 of 9"));
    }
}
