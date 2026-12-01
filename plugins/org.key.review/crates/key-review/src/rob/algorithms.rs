//! Judgement algorithms. A domain algorithm suggests a domain's judgement from its signalling
//! answers; the overall algorithm suggests the overall judgement from the domains' (final)
//! judgements. Suggestions only: the reviewer judges, and differing needs a reason.
//!
//! RoB 2 follows the algorithms in the RoB 2 guidance (Higgins et al. 2019, riskofbias.info)
//! for individually randomized parallel-group trials, effect of assignment.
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
    matches!(name, "none" | "rob2.d1" | "rob2.d2" | "rob2.d3" | "rob2.d4" | "rob2.d5" | "quadas2.domain" | "nos.stars")
}

pub fn known_overall(name: &str) -> bool {
    matches!(name, "none" | "worst" | "rob2.overall" | "amstar2.overall" | "nos.stars")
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

pub fn domain(algorithm: &str, answers: &Answers) -> Suggestion {
    match algorithm {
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
