// PubMed's MEDLINE format (.nbib; "Send to › Citation manager", or "Save › PubMed" as
// text): `TAG - value` lines with the tag padded to four characters, values continued on
// lines indented by six spaces, records separated by blank lines and each starting with
// `PMID-`. Import only. Tags as in NLM's "MEDLINE/PubMed Data Element Descriptions".
// Publication types are kept as `medline.PT`; PubMed's bookkeeping (owner, status and
// history dates, affiliations) is not kept.
use crate::fields::{self, keep, put};
use crate::{Record, Warning};
use key_store::{Creator, SourceInput};

const NS: &str = "medline";

/// Whether text starts like a MEDLINE file.
pub fn looks_like(text: &str) -> bool {
    let head = text.trim_start();
    head.starts_with("PMID-") || head.starts_with("PMID -")
}

/// `("TI", "A title")` for a tag line.
fn tag_line(line: &str) -> Option<(&str, &str)> {
    let bytes = line.as_bytes();
    if bytes.len() < 5 || bytes[4] != b'-' || !bytes[0].is_ascii_uppercase() || !bytes[..4].iter().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || *b == b' ') {
        return None;
    }
    Some((line[..4].trim(), line[5..].trim()))
}

/// "Smith, Anna B" (FAU) or "Smith AB" (AU).
fn name(value: &str, full: bool, role: &str) -> Creator {
    let value = value.trim();
    if full {
        if let Some((family, given)) = value.split_once(',') {
            return Creator { family: Some(family.trim().into()), given: Some(given.trim().into()).filter(|g: &String| !g.is_empty()), role: role.into(), ..Default::default() };
        }
    }
    match value.rsplit_once(' ') {
        // The short form ends in initials.
        Some((family, initials)) if !full && initials.chars().all(|c| c.is_ascii_uppercase()) => {
            Creator { family: Some(family.trim().into()), given: Some(initials.chars().map(|c| format!("{c}.")).collect::<Vec<_>>().join(" ")), role: role.into(), ..Default::default() }
        }
        _ => Creator { family: Some(value.into()), role: role.into(), ..Default::default() },
    }
}

/// "2019 Mar 5" → "2019-03-05"; "2019 Spring" → "2019".
fn date(value: &str) -> String {
    let mut parts = value.split_whitespace();
    let Some(year) = parts.next().filter(|y| y.len() == 4 && y.chars().all(|c| c.is_ascii_digit())) else { return value.trim().to_string() };
    // "Mar-Apr" is read as its first month.
    let month = parts.next().map(|m| m.split('-').next().unwrap_or(m));
    fields::iso_date(year, month, parts.next())
}

fn item_type(types: &[&str], has_journal: bool, has_book: bool) -> &'static str {
    let any = |needle: &str| types.iter().any(|t| t.to_lowercase().contains(needle));
    if any("preprint") {
        "preprint"
    } else if any("dataset") {
        "dataset"
    } else if any("book chapter") || (has_book && has_journal) {
        "chapter"
    } else if has_journal || any("journal article") || any("review") || any("trial") || any("study") {
        "article"
    } else if has_book || any("book") {
        "book"
    } else {
        "document"
    }
}

fn finish(tags: Vec<(String, String)>, line: usize) -> Option<Record> {
    let all = |tag: &str| tags.iter().filter(|(t, _)| t == tag).map(|(_, v)| v.as_str()).filter(|v| !v.is_empty()).collect::<Vec<_>>();
    let first = |tag: &str| all(tag).into_iter().next();
    let types = all("PT");
    let item = item_type(&types, first("JT").or(first("TA")).is_some(), first("BTI").is_some());
    let mut input: SourceInput = fields::reference_input(item);
    // Full names when the record has them, else the short ones.
    for (full, short, role) in [("FAU", "AU", "author"), ("FED", "ED", "editor")] {
        let names = all(full);
        if names.is_empty() {
            input.creators.extend(all(short).into_iter().map(|n| name(n, false, role)));
        } else {
            input.creators.extend(names.into_iter().map(|n| name(n, true, role)));
        }
    }
    for group in all("CN") {
        input.creators.push(Creator { literal: Some(group.into()), role: "author".into(), ..Default::default() });
    }
    if item == "chapter" {
        put(&mut input, "title", first("TI").unwrap_or(""));
        put(&mut input, "containerTitle", first("BTI").unwrap_or(""));
    } else {
        put(&mut input, "title", first("TI").or(first("BTI")).unwrap_or(""));
        put(&mut input, "containerTitle", first("JT").or(first("TA")).unwrap_or(""));
        if first("JT").is_some() {
            put(&mut input, "containerShort", first("TA").unwrap_or(""));
        }
    }
    if let Some(original) = first("TT") {
        keep(&mut input, NS, "TT", original);
    }
    put(&mut input, "abstract", first("AB").unwrap_or(""));
    put(&mut input, "date", &first("DP").map(date).unwrap_or_default());
    put(&mut input, "volume", first("VI").unwrap_or(""));
    put(&mut input, "issue", first("IP").unwrap_or(""));
    put(&mut input, "pages", first("PG").unwrap_or(""));
    put(&mut input, "edition", first("EN").unwrap_or(""));
    put(&mut input, "publisher", first("PB").unwrap_or(""));
    put(&mut input, "language", first("LA").unwrap_or(""));
    put(&mut input, "rights", first("CI").unwrap_or(""));
    // "10.1000/x [doi]", "S0000-0000(00)00000-0 [pii]".
    for (_, value) in tags.iter().filter(|(t, _)| t == "LID" || t == "AID") {
        if let Some(doi) = value.strip_suffix("[doi]") {
            put(&mut input, "doi", doi.trim());
        }
    }
    // "1234-5678 (Electronic)".
    if let Some(issn) = first("IS") {
        put(&mut input, "issn", issn.split('(').next().unwrap_or(issn).trim());
    }
    put(&mut input, "isbn", first("ISBN").unwrap_or(""));
    if let Some(pmid) = first("PMID") {
        put(&mut input, "pmid", pmid);
        put(&mut input, "url", &format!("https://pubmed.ncbi.nlm.nih.gov/{pmid}/"));
    }
    put(&mut input, "pmcid", first("PMC").unwrap_or(""));
    // MeSH headings ("*Walking/physiology": the star marks a major topic), then the authors' keywords.
    fields::add_tags(&mut input, all("MH").into_iter().chain(all("OT")).map(|k| k.replace('*', "").trim().to_string()).filter(|k| !k.is_empty()));
    for kind in &types {
        keep(&mut input, NS, "PT", kind);
    }
    let record = Record { line, source: input, ..Default::default() };
    (!record.title().is_empty() || !record.source.creators.is_empty() || first("PMID").is_some()).then_some(record)
}

pub fn parse(text: &str, progress: &dyn Fn(usize, usize)) -> (Vec<Record>, Vec<Warning>) {
    let mut records = Vec::new();
    let mut tags: Vec<(String, String)> = Vec::new();
    let mut start_line = 0;
    let total = text.len();
    let mut done = 0;
    for (index, line) in text.lines().enumerate() {
        done += line.len() + 1;
        if index % 20000 == 0 {
            progress(done.min(total), total);
        }
        let line = line.trim_end();
        if line.trim().is_empty() {
            records.extend(finish(std::mem::take(&mut tags), start_line));
            continue;
        }
        if line.starts_with("      ") {
            if let Some((_, value)) = tags.last_mut() {
                value.push(' ');
                value.push_str(line.trim());
            }
            continue;
        }
        if let Some((tag, value)) = tag_line(line) {
            if tag == "PMID" && !tags.is_empty() {
                records.extend(finish(std::mem::take(&mut tags), start_line));
            }
            if tags.is_empty() {
                start_line = index + 1;
            }
            tags.push((tag.to_string(), value.to_string()));
        }
    }
    records.extend(finish(tags, start_line));
    progress(total, total);
    (records, Vec::new())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value as Json;

    #[test]
    fn reads_records() {
        let text = "PMID- 10000001\nOWN - NLM\nTI  - A randomised trial of\n      walking in adults.\nLID - 10.1000/example.1 [doi]\nAB  - We studied walking.\nFAU - Smith, Anna\nAU  - Smith A\nFAU - Jones, Bo\nAU  - Jones B\nCN  - Walking Group\nLA  - eng\nPT  - Journal Article\nPT  - Randomized Controlled Trial\nDP  - 2019 Mar 5\nTA  - J Ex\nJT  - Journal of Examples\nIS  - 1234-5678 (Electronic)\nVI  - 7\nIP  - 2\nPG  - 101-9\nPMC - PMC123\nMH  - *Walking/physiology\nOT  - gait\n\nPMID- 10000002\nTI  - Second record.\nAU  - Doe JA\nDP  - 2001\n";
        assert!(looks_like(text));
        let (records, _) = parse(text, &|_, _| {});
        assert_eq!(records.len(), 2);
        let r = &records[0];
        let get = |name: &str| fields::text(&r.source.fields, name);
        assert_eq!(r.title(), "A randomised trial of walking in adults.");
        assert_eq!(get("itemType"), Some("article"));
        assert_eq!(get("doi"), Some("10.1000/example.1"));
        assert_eq!(get("date"), Some("2019-03-05"));
        assert_eq!(get("containerTitle"), Some("Journal of Examples"));
        assert_eq!(get("containerShort"), Some("J Ex"));
        assert_eq!(get("issn"), Some("1234-5678"));
        assert_eq!(get("pmid"), Some("10000001"));
        assert_eq!(get("pmcid"), Some("PMC123"));
        assert_eq!(get("url"), Some("https://pubmed.ncbi.nlm.nih.gov/10000001/"));
        assert_eq!(r.source.creators.len(), 3);
        assert_eq!(r.source.creators[0].given.as_deref(), Some("Anna"));
        assert_eq!(r.source.creators[2].literal.as_deref(), Some("Walking Group"));
        assert_eq!(r.source.tags, ["Walking/physiology", "gait"]);
        assert_eq!(r.source.properties.get("medline.PT").and_then(Json::as_str), Some("Journal Article; Randomized Controlled Trial"));
        assert_eq!(records[1].source.creators[0].given.as_deref(), Some("J. A."));
        assert_eq!(records[1].line, 26);
        assert_eq!(fields::text(&records[1].source.fields, "itemType"), Some("document"));
    }
}
