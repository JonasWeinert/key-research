//! Byline names as creators: "Family, Given" and "Given Family" become the same parts, and
//! organisations and single words stay whole (`literal`), so a page's authors read the same
//! whichever form its metadata used.
use crate::Creator;

/// Lower-case words that start a family name ("van der Berg", "de la Cruz").
const PARTICLES: &[&str] = &["van", "von", "der", "den", "de", "del", "della", "di", "da", "dos", "das", "du", "la", "le", "ten", "ter", "bin", "al", "zu", "y"];
/// Words that mark a group rather than a person.
const GROUP_WORDS: &[&str] = &[
    "organization", "organisation", "university", "universität", "institute", "institut", "foundation", "contributors", "news", "staff", "team",
    "agency", "association", "society", "department", "ministry", "council", "committee", "project", "projects", "inc", "inc.", "ltd", "ltd.", "llc",
    "corp", "corp.", "corporation", "group", "press", "media", "laboratory", "lab", "centre", "center", "office", "collaboration", "consortium",
    "network", "service", "services", "government", "commission", "bank", "trust", "school", "college", "hospital", "board", "editors", "editorial",
    "reuters", "associated", "wikipedia", "wikimedia", "deepmind", "google", "microsoft", "openai",
];

fn literal(name: &str) -> Creator {
    Creator { literal: Some(name.into()), role: "author".into(), ..Default::default() }
}

/// One byline name as a creator. Never invents parts: a name it cannot split stays whole.
pub(super) fn person(raw: &str) -> Creator {
    let name = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    let words: Vec<&str> = name.split(' ').collect();
    if name.is_empty() || words.iter().any(|w| GROUP_WORDS.contains(&w.to_lowercase().trim_matches(|c: char| !c.is_alphanumeric() && c != '.'))) {
        return literal(&name);
    }
    if let Some((family, given)) = name.split_once(',') {
        let (family, given) = (family.trim(), given.trim());
        // "Smith, Jr." or a trailing comma is not a given name.
        if !family.is_empty() && !given.is_empty() && !given.contains(',') && !["jr", "jr.", "sr", "sr.", "ii", "iii", "iv"].contains(&given.to_lowercase().as_str()) {
            return Creator { family: Some(family.into()), given: Some(given.into()), role: "author".into(), ..Default::default() };
        }
        return literal(&name);
    }
    if words.len() < 2 || words.len() > 5 || words.iter().any(|w| w.chars().any(|c| c.is_ascii_digit() || "@/|&".contains(c))) {
        return literal(&name);
    }
    // The family name is the last word, with any particles before it.
    let mut start = words.len() - 1;
    while start > 1 && PARTICLES.contains(&words[start - 1]) {
        start -= 1;
    }
    Creator { family: Some(words[start..].join(" ")), given: Some(words[..start].join(" ")), role: "author".into(), ..Default::default() }
}

/// How a creator reads in a list: "Given Family", or the whole name.
#[cfg(test)]
pub(super) fn display(c: &Creator) -> String {
    c.literal.clone().unwrap_or_else(|| [c.given.as_deref(), c.family.as_deref()].into_iter().flatten().collect::<Vec<_>>().join(" "))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn parts(raw: &str) -> (Option<String>, Option<String>, Option<String>) {
        let c = person(raw);
        (c.family, c.given, c.literal)
    }
    #[test]
    fn both_byline_forms_give_the_same_parts() {
        assert_eq!(parts("Jumper, John"), parts("John Jumper"));
        assert_eq!(parts("Jumper, John"), (Some("Jumper".into()), Some("John".into()), None));
        assert_eq!(parts("Gomez, Aidan N."), (Some("Gomez".into()), Some("Aidan N.".into()), None));
        assert_eq!(parts("Aidan N. Gomez"), (Some("Gomez".into()), Some("Aidan N.".into()), None));
        assert_eq!(parts("Ludwig van Beethoven"), (Some("van Beethoven".into()), Some("Ludwig".into()), None));
        assert_eq!(parts("Juan de la Cruz"), (Some("de la Cruz".into()), Some("Juan".into()), None));
    }
    #[test]
    fn groups_and_unsplittable_names_stay_whole() {
        for name in ["Contributors to Wikimedia projects", "BBC News", "Google DeepMind", "World Health Organization", "3Blue1Brown", "pytorch", "Smith, Jr.", "Associated Press"] {
            assert_eq!(person(name).literal.as_deref(), Some(name), "{name}");
        }
        assert_eq!(display(&person("Doe, Jane")), "Jane Doe");
    }
}
