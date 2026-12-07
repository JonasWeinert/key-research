//! What the first page says about the work: its title, authors, affiliations, corresponding
//! author, abstract and keywords, read from the layout model's regions on page 1 (`regions.rs`
//! hands them over in the model's reading order). The model says where each part is; the text
//! is the page's own, cut and cleaned here.

use crate::model::{FrontMatter, TextLine};

/// What a page-1 region is, as far as the front matter cares.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Role {
    Title,
    Abstract,
    SectionTitle,
    Text,
    /// A footnote: read for the corresponding author only.
    Note,
    /// Anything else (figures, tables, headers): ends the run of front text.
    Other,
}

pub(crate) struct FrontRegion {
    pub role: Role,
    pub lines: Vec<TextLine>,
}

/// The front matter in page 1's regions (in reading order); None when there is no title.
pub(crate) fn read(regions: &[FrontRegion]) -> Option<FrontMatter> {
    let title_at = regions.iter().position(|r| r.role == Role::Title && !text(&r.lines).is_empty())?;
    let title = clean_title(&text(&regions[title_at].lines));
    let mut front = FrontMatter { title: Some(title).filter(|t| t.chars().filter(|c| c.is_alphabetic()).count() >= 4), ..Default::default() };

    // The abstract: the text after an "Abstract" heading up to the next heading (a structured
    // abstract is several boxes), else V4's abstract boxes.
    let mut abstract_regions = Vec::new();
    if let Some(at) = regions.iter().position(|r| r.role == Role::SectionTitle && is_abstract_heading(&text(&r.lines))) {
        abstract_regions.extend(regions[at + 1..].iter().take_while(|r| matches!(r.role, Role::Text | Role::Abstract)).map(|r| &r.lines));
    }
    if abstract_regions.is_empty() {
        abstract_regions.extend(regions.iter().filter(|r| r.role == Role::Abstract).map(|r| &r.lines));
    }
    let abstract_text = abstract_regions.iter().map(|lines| text(lines)).collect::<Vec<_>>().join(" ");
    let abstract_text = strip_abstract_word(&abstract_text);
    if abstract_text.split_whitespace().count() >= 20 {
        front.abstract_text = Some(abstract_text);
    }

    // Keywords and the corresponding author may sit anywhere on the page; they are lines.
    for (index, region) in regions.iter().enumerate().filter(|(_, r)| matches!(r.role, Role::Text | Role::Abstract | Role::Note)) {
        let lines = &region.lines;
        if let Some(at) = lines.iter().position(|l| keyword_label(&l.text).is_some()).filter(|_| front.keywords.is_empty() && region.role != Role::Note) {
            let start = keyword_label(&lines[at].text).unwrap_or(0);
            // The keywords: the rest of the label's line and the lines after it, or the next
            // box when the label stands alone.
            let mut parts: Vec<String> = Some(lines[at].text[start..].trim().to_string()).filter(|t| !t.is_empty()).into_iter().collect();
            let mut rest: Vec<&TextLine> = lines[at + 1..].iter().collect();
            if parts.is_empty() && rest.is_empty() {
                if let Some(next) = regions.get(index + 1).filter(|r| r.role == Role::Text) {
                    rest = next.lines.iter().collect();
                }
            }
            for line in rest {
                if line.text.trim().ends_with('.') && line.text.split_whitespace().count() > 12 {
                    break;
                }
                parts.push(line.text.trim().to_string());
            }
            front.keywords = keywords(&parts);
        }
        if front.corresponding.is_none() {
            if let Some(line) = lines.iter().find(|l| is_correspondence(&l.text)) {
                front.corresponding = Some(line.text.trim().to_string());
            }
        }
    }

    // Between the title and the abstract (or the first section): authors and affiliations.
    let end = regions[title_at + 1..]
        .iter()
        .position(|r| matches!(r.role, Role::Abstract | Role::SectionTitle | Role::Other | Role::Title))
        .map_or(regions.len(), |i| title_at + 1 + i);
    for region in &regions[title_at + 1..end] {
        if region.role != Role::Text {
            continue;
        }
        if region.lines.first().is_some_and(|l| keyword_label(&l.text).is_some() || l.text.to_lowercase().starts_with("article history")) {
            continue;
        }
        for line in &region.lines {
            let t = line.text.trim();
            if keyword_label(t).is_some() || is_correspondence(t) {
                continue;
            }
            if is_affiliation(t) {
                front.affiliations.push(strip_leading_marker(t).to_string());
            } else if front.affiliations.is_empty() {
                if let Some(names) = author_names(line) {
                    front.authors.extend(names);
                }
            }
        }
    }
    front.authors.dedup();
    (front.title.is_some()).then_some(front)
}

/// Keywords from their lines: split at separators when the lines use them, else one per line.
fn keywords(parts: &[String]) -> Vec<String> {
    let joined = parts.join(" ");
    let separated = joined.contains([';', ',', '·', '•', '|']);
    let pieces: Vec<String> = if separated { joined.split([';', ',', '·', '•', '|']).map(String::from).collect() } else { parts.to_vec() };
    pieces
        .into_iter()
        .map(|k| k.trim().trim_end_matches('.').trim().to_string())
        .filter(|k| !k.is_empty() && k.split_whitespace().count() <= 6)
        .collect()
}

fn text(lines: &[TextLine]) -> String {
    let mut out = String::new();
    for line in lines {
        let next = line.text.trim();
        if next.is_empty() {
            continue;
        }
        if out.ends_with('-') && next.chars().next().is_some_and(char::is_lowercase) {
            out.pop();
        } else if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(next);
    }
    out
}

/// A title without the note marks set after it ("A study of X*", "A study of X1").
fn clean_title(title: &str) -> String {
    let title = title.trim();
    // A publisher's "OPEN" (access) badge set into the title's box.
    let title = title.strip_prefix("OPEN ").filter(|rest| rest.chars().next().is_some_and(char::is_uppercase)).unwrap_or(title);
    title.trim_end_matches(['*', '†', '‡', '§', '¶']).trim().to_string()
}

fn is_abstract_heading(text: &str) -> bool {
    let t = text.trim().trim_end_matches([':', '.']).trim().to_lowercase();
    matches!(t.as_str(), "abstract" | "summary" | "a b s t r a c t" | "zusammenfassung" | "résumé" | "resumen" | "resumo")
}

/// The abstract without the word "Abstract" it may start with.
fn strip_abstract_word(text: &str) -> String {
    let t = text.trim();
    for word in ["ABSTRACT", "Abstract", "A B S T R A C T", "SUMMARY", "Summary"] {
        if let Some(rest) = t.strip_prefix(word) {
            let rest = rest.trim_start_matches([':', '.', '—', '–', '-', ' ']);
            if rest.chars().next().is_some_and(|c| c.is_uppercase() || c.is_ascii_digit() || c == '(') {
                return rest.trim().to_string();
            }
        }
    }
    t.to_string()
}

/// Where the keywords start after a "Keywords:" label, if the line has one.
fn keyword_label(text: &str) -> Option<usize> {
    let t = text.trim_start();
    let offset = text.len() - t.len();
    let lower = t.to_lowercase();
    for label in ["keywords", "key words", "key-words", "index terms", "schlüsselwörter", "palabras clave", "mots-clés", "mots clés"] {
        if let Some(rest) = lower.strip_prefix(label) {
            let skip = rest.len() - rest.trim_start_matches([':', '.', '—', '–', '-', ' ']).len();
            return Some(offset + label.len() + skip);
        }
    }
    None
}

fn is_correspondence(text: &str) -> bool {
    let lower = text.to_lowercase();
    lower.contains("corresponding author") || lower.starts_with("correspondence") || lower.starts_with("*correspondence") || lower.starts_with("* correspondence")
}

const INSTITUTION: &[&str] = &[
    "universit", "institut", "department", "dept.", "school", "college", "faculty", "hospital", "centre", "center", "laborator", "clinic", "foundation",
    "ministry", "agency", "council", "academy", "inc.", "ltd", "gmbh", "corporation", "research unit", "division of", "unit of", "program", "programme",
];

fn is_affiliation(text: &str) -> bool {
    let lower = text.to_lowercase();
    INSTITUTION.iter().any(|w| lower.contains(w)) || (lower.contains('@') && !lower.contains(" and "))
}

/// "1 Department of …", "a School of …", "* Institute …": without the mark.
fn strip_leading_marker(text: &str) -> &str {
    let t = text.trim_start_matches(|c: char| c.is_ascii_digit() || matches!(c, '*' | '†' | '‡' | '§' | ',' | ' '));
    let mut chars = t.chars();
    match (chars.next(), chars.next()) {
        (Some(c), Some(' ')) if c.is_ascii_lowercase() => chars.as_str(),
        // A mark set close: "bDipartimento di Fisica".
        (Some(c), Some(d)) if c.is_ascii_lowercase() && d.is_uppercase() => &t[1..],
        _ => t,
    }
}

const PARTICLES: &[&str] = &["van", "von", "de", "der", "den", "da", "di", "la", "le", "du", "dos", "das", "del", "bin", "al", "ter", "zu", "y"];

/// The people a line names, when it reads as a list of names: superscript marks dropped
/// (small type, digits, symbols), split at commas, "and" and "&".
fn author_names(line: &TextLine) -> Option<Vec<String>> {
    let body = line.spans.iter().map(|s| s.font_size).fold(0.0_f32, f32::max);
    let mut cleaned = String::new();
    for span in &line.spans {
        if body > 0.0 && span.font_size < body * 0.8 {
            cleaned.push(',');
            continue;
        }
        if !cleaned.is_empty() && !cleaned.ends_with(' ') && !span.text.starts_with(' ') {
            cleaned.push(' ');
        }
        cleaned.push_str(&span.text);
    }
    if line.spans.is_empty() {
        cleaned = line.text.clone();
    }
    let cleaned: String = cleaned.chars().map(|c| if c.is_ascii_digit() || matches!(c, '*' | '†' | '‡' | '§' | '¶' | '#') { ',' } else { c }).collect();
    let cleaned = cleaned.replace(" and ", ",").replace(" AND ", ",").replace('&', ",").replace(';', ",");
    // Each part without the marks and degrees set after a name ("Rubel, PhDa,T", "Cho a").
    let parts: Vec<String> = cleaned
        .split(',')
        .map(|p| {
            let mut words: Vec<&str> = p.split_whitespace().collect();
            while words.len() > 2 && words.last().is_some_and(|w| w.chars().count() == 1 && w.chars().all(|c| c.is_ascii_lowercase())) {
                words.pop();
            }
            words.join(" ")
        })
        .filter(|p| !p.is_empty() && !is_degree_or_mark(p))
        .collect();
    if parts.is_empty() {
        return None;
    }
    let names: Vec<String> = parts.iter().filter(|p| is_name(p)).cloned().collect();
    (names.len() * 10 >= parts.len() * 8 && !names.is_empty()).then_some(names)
}

const DEGREES: &[&str] = &["phd", "md", "msc", "bsc", "ma", "ba", "mph", "rn", "dphil", "mbbs", "frcp", "frcs", "mba", "pharmd", "dds", "dvm", "do", "jr", "sr", "ii", "iii", "facc", "faha", "mrcp", "bn", "mn", "ms", "bs"];

/// A part that is a degree ("PhD", "MDa") or a lone mark ("T", "a").
fn is_degree_or_mark(part: &str) -> bool {
    let p = part.trim().trim_end_matches('.');
    let lower = p.to_lowercase().replace('.', "");
    p.chars().count() <= 1 || DEGREES.iter().any(|d| lower == *d || (lower.len() == d.len() + 1 && lower.starts_with(d)))
}

/// Words in journal names, section labels and article types, which people's names do not carry.
const NOT_NAMES: &[&str] = &[
    "journal", "review", "reviews", "research", "innovation", "medicine", "medical", "science", "sciences", "health", "clinical", "surgical", "surgery",
    "advances", "adv", "ther", "dis", "annals", "letters", "reports", "open", "access", "original", "article", "study", "case", "report", "chronic",
    "disease", "diseases", "care", "systems", "society", "international", "nature", "communications", "bmc", "bmj", "jama", "plos", "lancet", "volume",
    "issue", "page", "pages", "university", "press", "online", "published", "received", "accepted", "editor", "copyright", "letter", "brief", "paper",
    "protocol", "methods", "background", "results", "conclusions", "introduction", "abstract", "keywords", "informatics", "cardiology", "ophthalmology",
];

fn is_name(part: &str) -> bool {
    let words: Vec<&str> = part.split_whitespace().collect();
    if !(2..=5).contains(&words.len()) || words.iter().any(|w| NOT_NAMES.contains(&w.to_lowercase().trim_end_matches('.'))) {
        return false;
    }
    let capitalised = words.iter().filter(|w| w.chars().next().is_some_and(char::is_uppercase)).count();
    let particles = words.iter().filter(|w| PARTICLES.contains(w)).count();
    capitalised + particles == words.len()
        && capitalised >= 2
        && words.iter().all(|w| w.chars().all(|c| c.is_alphabetic() || matches!(c, '.' | '-' | '\'' | '’')))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{BBox, Span};

    fn line(text: &str) -> TextLine {
        let bbox = BBox { x: 50.0, y: 100.0, width: 300.0, height: 10.0 };
        TextLine { text: text.into(), bbox, font_size: 10.0, font_weight: 400, spans: vec![Span { text: text.into(), bbox, font_size: 10.0, font_weight: 400, font_name: "Times".into(), rotation: 0.0 }] }
    }

    fn region(role: Role, lines: &[&str]) -> FrontRegion {
        FrontRegion { role, lines: lines.iter().map(|t| line(t)).collect() }
    }

    #[test]
    fn reads_title_authors_affiliations_abstract_and_keywords() {
        let mut authors = line("Jane Smith");
        authors.text = "Jane Smith1, Wei Zhang2 and Ana de la Cruz1*".into();
        let big = |t: &str| Span { text: t.into(), bbox: authors.bbox, font_size: 10.0, font_weight: 400, font_name: "Times".into(), rotation: 0.0 };
        let small = |t: &str| Span { font_size: 6.0, ..big(t) };
        authors.spans = vec![big("Jane Smith"), small("1"), big(", Wei Zhang"), small("2"), big(" and Ana de la Cruz"), small("1*")];
        let regions = vec![
            region(Role::Other, &["Journal of Things 12 (2020) 1–10"]),
            region(Role::Title, &["Cash transfers and child health:", "evidence from a trial*"]),
            FrontRegion { role: Role::Text, lines: vec![authors] },
            region(Role::Text, &["1 Department of Economics, University of Oslo, Norway", "2 School of Public Health, Peking University"]),
            region(Role::Text, &["* Corresponding author: ana@uio.no"]),
            region(Role::Abstract, &["Abstract: We study whether unconditional cash transfers improve child health in", "rural households, using a randomised trial with 4000 families followed for three years and find large effects."]),
            region(Role::Text, &["Keywords: cash transfers; child health; RCT"]),
            region(Role::SectionTitle, &["1. Introduction"]),
        ];
        let front = read(&regions).unwrap();
        assert_eq!(front.title.as_deref(), Some("Cash transfers and child health: evidence from a trial"));
        assert_eq!(front.authors, ["Jane Smith", "Wei Zhang", "Ana de la Cruz"]);
        assert_eq!(front.affiliations, ["Department of Economics, University of Oslo, Norway", "School of Public Health, Peking University"]);
        assert_eq!(front.corresponding.as_deref(), Some("* Corresponding author: ana@uio.no"));
        assert!(front.abstract_text.as_deref().unwrap().starts_with("We study whether"));
        assert_eq!(front.keywords, ["cash transfers", "child health", "RCT"]);
    }

    #[test]
    fn an_abstract_heading_takes_the_text_after_it_and_prose_is_not_authors() {
        let regions = vec![
            region(Role::Title, &["Why sleep matters"]),
            region(Role::Text, &["This paper was presented at the annual meeting in Berlin."]),
            region(Role::SectionTitle, &["Abstract"]),
            region(Role::Text, &["Sleep is a basic need, and this review gathers what forty years of studies say about its role in memory, mood and health across the life course."]),
            region(Role::SectionTitle, &["Introduction"]),
        ];
        let front = read(&regions).unwrap();
        assert!(front.authors.is_empty());
        assert!(front.abstract_text.unwrap().starts_with("Sleep is a basic need"));
    }

    #[test]
    fn no_title_no_front_matter() {
        assert!(read(&[region(Role::Text, &["Some text"])]).is_none());
    }
}
