//! Plain-text citations (RTF/ODF Scan): citations typed as text, "(Doe & Roe, 2020; Poe et al.,
//! 2019a, p. 4)", "Doe (2020)" or "[3, 5–7]", found in a Word document's text and matched
//! against library works given as CSL-JSON. `citations.cite` with `replace` then turns one at a
//! time into a live Key citation; `main/office-actions.ts` looks the works up in Key's library.

use regex::Regex;
use serde_json::{Value, json};
use std::sync::LazyLock;

use crate::schema::{any, array, boolean, doc, integer, object, open_object, string};
use crate::{Ctx, DOCX, Spec, doc_of};

const YEAR: &str = r"(?:1[5-9]\d\d|20\d\d)[a-z]?";
const PARTICLES: &str = r"(?:(?:van|von|de|der|den|del|della|da|di|du|la|le|ter|ten|zu|dos|das|bin|al|el)\s+)*";

static PARENS: LazyLock<Option<Regex>> = LazyLock::new(|| Regex::new(r"\(([^()]{1,400})\)").ok());
static PART: LazyLock<Option<Regex>> = LazyLock::new(|| {
    Regex::new(&format!(
        r"^\s*(?:(?:e\.g\.|see also|see|cf\.|i\.e\.|also)\s*,?\s+)?(?P<authors>{PARTICLES}\p{{Lu}}[^0-9();]*?),?\s+(?P<years>{YEAR}(?:\s*,\s*{YEAR})*)(?:\s*,\s*(?P<loc>(?:p|pp|chap|ch|sec|para|fig)\.?\s*[0-9][0-9\-–]*))?\s*$"
    ))
    .ok()
});
static NARRATIVE: LazyLock<Option<Regex>> = LazyLock::new(|| {
    let name = format!(r"{PARTICLES}\p{{Lu}}[\p{{L}}'’\-]+");
    Regex::new(&format!(
        r"(?P<authors>{name}(?:\s+(?:&|and)\s+{name}|\s+et\s+al\.)?)\s+\((?P<years>{YEAR}(?:\s*,\s*{YEAR})*)(?:\s*,\s*(?P<loc>(?:p|pp)\.?\s*[0-9][0-9\-–]*))?\)"
    ))
    .ok()
});
static NUMERIC: LazyLock<Option<Regex>> = LazyLock::new(|| Regex::new(r"\[(\d{1,4}(?:\s*[-–,]\s*\d{1,4})*)\]").ok());
static ENTRY_NUMBER: LazyLock<Option<Regex>> = LazyLock::new(|| Regex::new(r"^\s*(?:\[(\d{1,4})\]|(\d{1,4})[.)])\s+").ok());
static REFERENCES: LazyLock<Option<Regex>> = LazyLock::new(|| {
    Regex::new(r"(?i)^\s*(references?|bibliography|works cited|literature(?: cited)?|literatur(?:verzeichnis)?|quellen(?:verzeichnis)?|références|bibliographie|referencias|bibliografía|bibliografia)\s*$").ok()
});

/// One cited work as the text names it.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Cite {
    pub authors: Vec<String>,
    pub et_al: bool,
    pub year: Option<String>,
    pub locator: Option<String>,
    /// Numeric styles: the entry number in the document's reference list.
    pub number: Option<usize>,
}

/// One plain-text citation in a paragraph.
#[derive(Debug, Clone, PartialEq)]
pub struct Found {
    pub text: String,
    /// `author-year` or `numeric`.
    pub style: &'static str,
    pub narrative: bool,
    /// Byte offset in its paragraph.
    pub at: usize,
    pub cites: Vec<Cite>,
}

fn authors_of(text: &str) -> (Vec<String>, bool) {
    let et_al = text.contains("et al");
    let cleaned = text.replace("et al.", "").replace("et al", "");
    let names = cleaned
        .split([',', '&'])
        .flat_map(|p| p.split(" and "))
        .map(|p| p.trim().trim_end_matches('.').trim().to_string())
        .filter(|p| p.chars().any(char::is_uppercase))
        .collect();
    (names, et_al)
}

fn years_of(text: &str) -> Vec<String> {
    text.split(',').map(|y| y.trim().to_string()).filter(|y| !y.is_empty()).collect()
}

fn numbers_of(text: &str) -> Vec<usize> {
    let mut out = Vec::new();
    for part in text.split(',') {
        let bounds: Vec<usize> = part.split(['-', '–']).filter_map(|n| n.trim().parse().ok()).collect();
        match bounds.as_slice() {
            [a] => out.push(*a),
            [a, b] if a <= b && b - a < 200 => out.extend(*a..=*b),
            _ => {}
        }
    }
    out
}

/// The plain-text citations in one paragraph, in order.
pub fn scan_paragraph(text: &str) -> Vec<Found> {
    let mut found = Vec::new();
    for m in PARENS.iter().flat_map(|r| r.captures_iter(text)) {
        let Some(whole) = m.get(0) else { continue };
        let parts: Vec<_> = m[1].split(';').map(|p| PART.as_ref().and_then(|r| r.captures(p))).collect();
        if parts.is_empty() || parts.iter().any(Option::is_none) {
            continue;
        }
        let mut cites = Vec::new();
        for c in parts.into_iter().flatten() {
            let (authors, et_al) = authors_of(&c["authors"]);
            if authors.is_empty() {
                cites.clear();
                break;
            }
            for year in years_of(&c["years"]) {
                cites.push(Cite {
                    authors: authors.clone(),
                    et_al,
                    year: Some(year),
                    locator: c.name("loc").map(|l| l.as_str().to_string()),
                    number: None,
                });
            }
        }
        if !cites.is_empty() {
            found.push(Found { text: whole.as_str().to_string(), style: "author-year", narrative: false, at: whole.start(), cites });
        }
    }
    for c in NARRATIVE.iter().flat_map(|r| r.captures_iter(text)) {
        let Some(whole) = c.get(0) else { continue };
        let (authors, et_al) = authors_of(&c["authors"]);
        let cites = years_of(&c["years"])
            .into_iter()
            .map(|year| Cite {
                authors: authors.clone(),
                et_al,
                year: Some(year),
                locator: c.name("loc").map(|l| l.as_str().to_string()),
                number: None,
            })
            .collect();
        found.push(Found { text: whole.as_str().to_string(), style: "author-year", narrative: true, at: whole.start(), cites });
    }
    for c in NUMERIC.iter().flat_map(|r| r.captures_iter(text)) {
        let Some(whole) = c.get(0) else { continue };
        let cites: Vec<Cite> = numbers_of(&c[1]).into_iter().map(|n| Cite { number: Some(n), ..Default::default() }).collect();
        if !cites.is_empty() {
            found.push(Found { text: whole.as_str().to_string(), style: "numeric", narrative: false, at: whole.start(), cites });
        }
    }
    found.sort_by_key(|f| f.at);
    found
}

/// A document's reference list: the paragraphs under a "References" heading (or the like), by
/// entry number (their own "[n]" or "n." numbering, else their order).
pub fn reference_list(sections: &[(String, Vec<String>)]) -> Vec<(usize, String)> {
    let Some((_, paragraphs)) = sections.iter().rev().find(|(h, _)| REFERENCES.as_ref().is_some_and(|r| r.is_match(h))) else { return Vec::new() };
    let mut out = Vec::new();
    for (i, p) in paragraphs.iter().filter(|p| !p.trim().is_empty()).enumerate() {
        match ENTRY_NUMBER.as_ref().and_then(|r| r.captures(p)) {
            Some(c) => {
                let n = c.get(1).or(c.get(2)).and_then(|n| n.as_str().parse().ok()).unwrap_or(i + 1);
                let start = c.get(0).map_or(0, |m| m.end());
                out.push((n, p[start..].trim().to_string()));
            }
            None => out.push((i + 1, p.trim().to_string())),
        }
    }
    out
}

/// Lower case without accents, for comparing names and titles.
pub fn fold(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for ch in text.chars().flat_map(char::to_lowercase) {
        let base = match ch {
            'à' | 'á' | 'â' | 'ã' | 'ä' | 'å' | 'ā' | 'ă' | 'ą' => "a",
            'æ' => "ae",
            'ç' | 'ć' | 'č' => "c",
            'ď' | 'đ' => "d",
            'è' | 'é' | 'ê' | 'ë' | 'ē' | 'ė' | 'ę' | 'ě' => "e",
            'ì' | 'í' | 'î' | 'ï' | 'ī' | 'į' | 'ı' => "i",
            'ł' | 'ľ' | 'ĺ' => "l",
            'ñ' | 'ń' | 'ň' => "n",
            'ò' | 'ó' | 'ô' | 'õ' | 'ö' | 'ø' | 'ō' | 'ő' => "o",
            'œ' => "oe",
            'ř' | 'ŕ' => "r",
            'ś' | 'š' | 'ş' | 'ș' => "s",
            'ß' => "ss",
            'ť' | 'ț' | 'ţ' => "t",
            'ù' | 'ú' | 'û' | 'ü' | 'ū' | 'ů' | 'ű' | 'ų' => "u",
            'ý' | 'ÿ' => "y",
            'ź' | 'ż' | 'ž' => "z",
            '’' => "'",
            c => {
                out.push(c);
                continue;
            }
        };
        out.push_str(base);
    }
    out
}

fn last_word(name: &str) -> String {
    fold(name).split_whitespace().last().unwrap_or("").to_string()
}

/// A library work's first authors' family names and its year, from CSL-JSON.
fn work(item: &Value) -> (Vec<String>, Option<String>, String) {
    let families = item["author"]
        .as_array()
        .or_else(|| item["editor"].as_array())
        .into_iter()
        .flatten()
        .map(|a| {
            let family = a["family"].as_str().or_else(|| a["literal"].as_str()).unwrap_or("");
            let particle = a["non-dropping-particle"].as_str().unwrap_or("");
            format!("{particle} {family}").trim().to_string()
        })
        .collect();
    let year = item["issued"]["date-parts"][0][0]
        .as_i64()
        .map(|y| y.to_string())
        .or_else(|| item["issued"]["date-parts"][0][0].as_str().map(str::to_string))
        .or_else(|| {
            item["issued"]["literal"].as_str().and_then(|l| l.split(|c: char| !c.is_ascii_digit()).find(|w| w.len() == 4)).map(str::to_string)
        });
    (families, year, fold(item["title"].as_str().unwrap_or("")))
}

fn same_name(cited: &str, family: &str) -> bool {
    let (a, b) = (fold(cited), fold(family));
    a == b || last_word(cited) == last_word(family)
}

/// The library works an author-year citation can mean: the first author's family name and the
/// year agree, and the second author's too when the text names exactly two.
fn match_author_year(cite: &Cite, library: &[Value]) -> Vec<String> {
    let Some(year) = cite.year.as_deref() else { return Vec::new() };
    let year = year.trim_end_matches(|c: char| c.is_ascii_lowercase());
    library
        .iter()
        .filter(|item| {
            let (families, y, _) = work(item);
            let first = families.first().is_some_and(|f| cite.authors.first().is_some_and(|a| same_name(a, f)));
            let second = cite.et_al || cite.authors.len() < 2 || families.get(1).is_some_and(|f| same_name(&cite.authors[1], f));
            first && second && y.as_deref() == Some(year)
        })
        .filter_map(|item| item["id"].as_str().map(str::to_string))
        .collect()
}

/// The library works a reference-list entry can mean: its first author's family name and year
/// appear in the entry, and most of the title's longer words do.
fn match_entry(entry: &str, library: &[Value]) -> Vec<String> {
    let text = fold(entry);
    library
        .iter()
        .filter(|item| {
            let (families, year, title) = work(item);
            let words: Vec<&str> = title.split(|c: char| !c.is_alphanumeric()).filter(|w| w.chars().count() >= 4).collect();
            let hits = words.iter().filter(|w| text.contains(**w)).count();
            families.first().is_some_and(|f| text.contains(&last_word(f)))
                && year.as_deref().is_none_or(|y| text.contains(y))
                && (words.is_empty() || hits * 10 >= words.len() * 6)
        })
        .filter_map(|item| item["id"].as_str().map(str::to_string))
        .collect()
}

/// What a scan answers: the citations, the names to look up in the library, and the entries of
/// the document's reference list.
pub fn scan(sections: &[(String, String, Vec<String>)], library: Option<&[Value]>, live: &[String]) -> Value {
    let headed: Vec<(String, Vec<String>)> = sections.iter().map(|(_, h, p)| (h.clone(), p.clone())).collect();
    let entries = reference_list(&headed);
    let in_references = |heading: &str| REFERENCES.as_ref().is_some_and(|r| r.is_match(heading));
    let mut seen: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    let mut live_left: std::collections::HashMap<&str, usize> = std::collections::HashMap::new();
    for t in live {
        *live_left.entry(t.as_str()).or_default() += 1;
    }
    let mut names: Vec<String> = Vec::new();
    let mut out = Vec::new();
    for (anchor, heading, paragraphs) in sections {
        if in_references(heading) {
            continue;
        }
        for (pi, paragraph) in paragraphs.iter().enumerate() {
            for f in scan_paragraph(paragraph) {
                // Which occurrence of this exact text in the body (text.search finds it again).
                let occurrence = *seen.entry(f.text.clone()).and_modify(|n| *n += 1).or_insert(0);
                // Text that is already a live citation's is not offered again.
                if let Some(n) = live_left.get_mut(f.text.as_str()).filter(|n| **n > 0) {
                    *n -= 1;
                    continue;
                }
                let mut status = "matched";
                let cites: Vec<Value> = f
                    .cites
                    .iter()
                    .map(|c| {
                        if let Some(first) = c.authors.first() {
                            let name = last_word(first);
                            if !names.contains(&name) {
                                names.push(name);
                            }
                        }
                        let entry = c.number.and_then(|n| entries.iter().find(|(e, _)| *e == n)).map(|(_, t)| t.clone());
                        let matches = match library {
                            Some(lib) if c.number.is_some() => entry.as_deref().map(|e| match_entry(e, lib)).unwrap_or_default(),
                            Some(lib) => match_author_year(c, lib),
                            None => Vec::new(),
                        };
                        if library.is_some() {
                            status = match (status, matches.len()) {
                                ("unmatched", _) | (_, 0) => "unmatched",
                                ("ambiguous", _) | (_, 2..) => "ambiguous",
                                _ => "matched",
                            };
                        }
                        json!({"authors": c.authors, "etAl": c.et_al, "year": c.year, "locator": c.locator, "number": c.number, "entry": entry, "matches": matches})
                    })
                    .collect();
                out.push(json!({
                    "text": f.text, "style": f.style, "narrative": f.narrative, "anchor": anchor, "paragraph": pi, "occurrence": occurrence,
                    "context": paragraph.chars().take(240).collect::<String>(),
                    "cites": cites, "status": if library.is_some() { Value::from(status) } else { Value::Null },
                }));
            }
        }
    }
    for (_, entry) in &entries {
        if let Some(first) = entry.split([',', '.', '(']).next().map(last_word).filter(|w| w.chars().count() > 1)
            && !names.contains(&first)
        {
            names.push(first);
        }
    }
    json!({"found": out, "names": names, "references": entries.iter().map(|(n, t)| json!({"number": n, "text": t})).collect::<Vec<_>>()})
}

fn run_scan(c: &Ctx, p: &Value) -> Result<Value, String> {
    let doc = doc_of(p)?;
    let text = crate::run(c.host, "document.text", json!({"doc": doc}))?;
    let sections: Vec<(String, String, Vec<String>)> = text["sections"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|s| {
            let paragraphs = s["paragraphs"].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_string).collect();
            (s["anchor"].as_str().unwrap_or("").to_string(), s["heading"].as_str().unwrap_or("").to_string(), paragraphs)
        })
        .collect();
    let listed = crate::run(c.host, "citations.list", json!({"doc": doc}))?;
    let live: Vec<String> = listed["citations"].as_array().into_iter().flatten().filter_map(|c| c["text"].as_str().map(str::to_string)).collect();
    let library = p.get("library").and_then(Value::as_array).map(Vec::as_slice);
    Ok(scan(&sections, library, &live))
}

pub fn specs() -> Vec<Spec> {
    vec![Spec {
        name: "citations.scanText",
        title: "Find plain-text citations",
        description: "Finds citations typed as plain text in a Word document — author-year \"(Doe & Roe, 2020; Poe et al., 2019a, p. 4)\" and \"Doe (2020)\", numeric \"[3, 5–7]\" against the document's reference list — and, given library works as CSL-JSON (`library`), the works each can mean. Text that already is a live citation is left out. Each found citation's `text` and `occurrence` are what citations.cite's `replace` takes to turn it into a Key citation. `names` are the authors to look up in the library.",
        kinds: DOCX,
        mutates: false,
        params: || {
            object(
                json!({"doc": doc(), "library": array(any("A work as CSL-JSON, with its library `id`"), "Library works to match against")}),
                &["doc"],
            )
        },
        result: || {
            object(
                json!({
                    "found": array(open_object(json!({
                        "text": string("The citation as typed"), "style": string("author-year or numeric"), "narrative": boolean("Doe (2020)"),
                        "anchor": string("Its section (heading:…)"), "paragraph": integer("In the section, 0-based"), "occurrence": integer("Which match of `text` in the body, 0-based"),
                        "context": string("Its paragraph (start)"), "status": string("With `library`: matched, ambiguous or unmatched"),
                        "cites": array(open_object(json!({"authors": array(string(""), ""), "etAl": boolean(""), "year": string(""), "locator": string(""), "number": integer("Numeric: the reference list's entry"), "entry": string("Numeric: that entry's text"), "matches": array(string(""), "Library work ids")}), ""), ""),
                    }), ""), ""),
                    "names": array(string(""), "Family names to look up"),
                    "references": array(open_object(json!({"number": integer(""), "text": string("")}), ""), "The document's reference list"),
                }),
                &["found", "names", "references"],
            )
        },
        run: run_scan,
    }]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_author_year_narrative_and_numeric() {
        let f =
            scan_paragraph("As shown (Doe & Roe, 2020; Poe et al., 2019a, p. 4), and van der Berg (2018) agrees [3, 5–7]. See Table 1 (n = 2020).");
        assert_eq!(f.len(), 3);
        assert_eq!(f[0].text, "(Doe & Roe, 2020; Poe et al., 2019a, p. 4)");
        assert_eq!(f[0].cites[0].authors, vec!["Doe", "Roe"]);
        assert!(f[0].cites[1].et_al && f[0].cites[1].year.as_deref() == Some("2019a") && f[0].cites[1].locator.as_deref() == Some("p. 4"));
        assert!(f[1].narrative && f[1].cites[0].authors == vec!["van der Berg"]);
        assert_eq!(f[2].cites.iter().map(|c| c.number.unwrap()).collect::<Vec<_>>(), vec![3, 5, 6, 7]);
    }

    #[test]
    fn matches_against_the_library_and_the_reference_list() {
        let library = vec![
            json!({"id": "a", "title": "Sleep and memory", "author": [{"family": "Doe"}, {"family": "Roe"}], "issued": {"date-parts": [[2020]]}}),
            json!({"id": "b", "title": "Dreams", "author": [{"family": "Berg", "non-dropping-particle": "van der"}], "issued": {"date-parts": [[2018]]}}),
            json!({"id": "c", "title": "Napping in the afternoon", "author": [{"family": "Müller"}], "issued": {"date-parts": [[2015]]}}),
        ];
        let sections = vec![
            ("".to_string(), "".to_string(), vec!["Known (Doe & Roe, 2020) and van der Berg (2018); naps [1]; live (Doe & Roe, 2020).".to_string()]),
            (
                "heading:references".to_string(),
                "References".to_string(),
                vec!["[1] Muller, K. (2015). Napping in the afternoon. J Sleep.".to_string()],
            ),
        ];
        let v = scan(&sections, Some(&library), &["(Doe & Roe, 2020)".to_string()]);
        let found = v["found"].as_array().unwrap();
        // The first "(Doe & Roe, 2020)" is taken as the live one; the second is offered.
        assert_eq!(found.len(), 3);
        assert_eq!(found[0]["cites"][0]["matches"], json!(["b"]));
        assert_eq!(found[1]["cites"][0]["matches"], json!(["c"]));
        assert_eq!(
            (found[2]["text"].as_str(), found[2]["occurrence"].as_u64(), found[2]["status"].as_str()),
            (Some("(Doe & Roe, 2020)"), Some(1), Some("matched"))
        );
        assert!(v["names"].as_array().unwrap().contains(&json!("muller")));
    }
}
