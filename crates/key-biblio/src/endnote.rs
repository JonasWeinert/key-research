// EndNote XML (File › Export › XML): `<xml><records><record>` with contributors, titles,
// dates, periodical, keywords and urls; text inside `<style>` wrappers is joined.
//
// The writer follows what EndNote itself reads back and what Zotero and Mendeley import:
// - the element names and their order are those of EndNote's RSXML.dtd (shipped with
//   EndNote in its "XML Support" folder) as listed in Zotero's "Endnote XML" translator
//   (github.com/zotero/translators, `Endnote XML.js`, `fields`, `doExport`), whose export
//   EndNote imports without `<style>` wrappers;
// - reference type names and numbers (`<ref-type name="Journal Article">17</ref-type>`)
//   are EndNote's, from the same translator's tables and its EndNote 16 and 20 samples;
//   Mendeley and Zotero read the name, EndNote the number;
// - an organisation as author ends with a comma, EndNote's own convention for names that
//   must not be split; the DOI goes in `electronic-resource-num`, a PMID in
//   `accession-num` with `remote-database-provider` NLM (as PubMed's own EndNote export
//   does), a PMCID in `custom2` (EndNote's PMCID field for journal articles).
use crate::export::{ExportItem, ExportOptions};
use crate::fields::{self, keep, put};
use crate::xml::{self, escape};
use crate::{Record, Warning};
use key_store::Creator;
use serde_json::Value as Json;

const NS: &str = "endnote";

/// EndNote's reference types: name, number, and the item type each reads as. For an item
/// type, the first row that has it is the one written.
const TYPES: &[(&str, u32, &str)] = &[
    ("Journal Article", 17, "article"),
    ("Electronic Article", 43, "article"),
    ("Book", 6, "book"),
    ("Edited Book", 28, "book"),
    ("Electronic Book", 44, "book"),
    ("Book Section", 5, "chapter"),
    ("Electronic Book Section", 60, "chapter"),
    ("Conference Proceedings", 10, "conference-paper"),
    ("Conference Paper", 47, "conference-paper"),
    ("Report", 27, "report"),
    ("Government Document", 46, "report"),
    ("Thesis", 32, "thesis"),
    ("Web Page", 12, "webpage"),
    ("Online Database", 45, "webpage"),
    ("Blog", 56, "blog-post"),
    ("Dataset", 59, "dataset"),
    ("Computer Program", 9, "software"),
    ("Magazine Article", 19, "magazine-article"),
    ("Newspaper Article", 23, "newspaper-article"),
    ("Manuscript", 36, "manuscript"),
    ("Unpublished Work", 34, "manuscript"),
    ("Patent", 25, "patent"),
    ("Film or Broadcast", 21, "video"),
    ("Audiovisual Material", 3, "video"),
    ("Artwork", 2, "image"),
    ("Figure", 37, "image"),
    ("Music", 61, "audio"),
    ("Standard", 58, "standard"),
    ("Generic", 13, "document"),
];

/// The item type a reference type name reads as (None: a type Key has no match for).
pub(crate) fn item_type(name: &str) -> Option<&'static str> {
    TYPES.iter().find(|(n, _, _)| n.eq_ignore_ascii_case(name.trim())).map(|(_, _, item)| *item)
}

/// The reference type an item type is written as.
pub(crate) fn ref_type(item_type: &str) -> &'static str {
    let item_type = match item_type {
        "preprint" => "manuscript",
        "forum-post" => "webpage",
        "presentation" => "conference-paper",
        other => other,
    };
    TYPES.iter().find(|(_, _, item)| *item == item_type).map(|(name, _, _)| *name).unwrap_or("Generic")
}

fn type_number(name: &str) -> u32 {
    TYPES.iter().find(|(n, _, _)| n.eq_ignore_ascii_case(name)).map(|(_, number, _)| *number).unwrap_or(13)
}

/// The item type of a record and, when writing would not give the same type name back,
/// the name to keep.
pub(crate) fn read_type(name: &str) -> (&'static str, Option<String>) {
    let name = name.trim();
    let item = item_type(name).unwrap_or("document");
    let kept = (!name.is_empty() && !ref_type(item).eq_ignore_ascii_case(name)).then(|| name.to_string());
    (item, kept)
}

/// "Smith, John" is a person; a name with no comma, or ending in one (EndNote's way of
/// keeping an organisation whole), is taken as it stands.
pub(crate) fn person(text: &str, role: &str) -> Creator {
    let text = text.trim();
    match text.split_once(',') {
        Some((family, given)) if !given.trim().is_empty() => Creator { family: Some(family.trim().into()), given: Some(given.trim().into()), role: role.into(), ..Default::default() },
        _ => Creator { literal: Some(text.trim_end_matches(',').trim().into()), role: role.into(), ..Default::default() },
    }
}

/// A creator as EndNote writes names.
pub(crate) fn person_name(creator: &Creator) -> Option<String> {
    let clean = |s: &Option<String>| s.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
    match (clean(&creator.literal), clean(&creator.family), clean(&creator.given)) {
        (Some(literal), _, _) => Some(format!("{literal},")),
        (None, Some(family), Some(given)) => Some(format!("{family}, {given}")),
        (None, Some(family), None) => Some(format!("{family},")),
        (None, None, Some(given)) => Some(format!("{given},")),
        _ => None,
    }
}

/// A date from EndNote's year and date fields ("2018" and "Mar 15", "15 March" or a full date).
pub(crate) fn read_date(year: Option<&str>, date: Option<&str>) -> Option<String> {
    let date = date.map(str::trim).filter(|d| !d.is_empty());
    if let Some(full) = date.filter(|d| d.len() >= 6 && d.as_bytes()[..4].iter().all(u8::is_ascii_digit) && fields::date_parts(d).is_some_and(|p| p.1.is_some())) {
        return Some(full.replace('/', "-"));
    }
    let Some(year) = year.map(str::trim).filter(|y| !y.is_empty()) else { return date.map(str::to_string) };
    let Some(number) = fields::year_of(year) else { return Some(year.to_string()) };
    let words: Vec<&str> = date.unwrap_or("").split(|c: char| c.is_whitespace() || c == ',').filter(|w| !w.is_empty() && fields::year_of(w).is_none_or(|y| y != number)).collect();
    // "Mar 15" or "15 March".
    let month = words.iter().find(|w| !w.chars().all(|c| c.is_ascii_digit()) && fields::month_number(w).is_some());
    let day = words.iter().find(|w| w.chars().all(|c| c.is_ascii_digit()));
    Some(fields::iso_date(&number.to_string(), month.copied(), day.copied()))
}

const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/// A source's date as EndNote's year and date fields.
pub(crate) fn write_date(fields_: &serde_json::Map<String, Json>) -> (Option<String>, Option<String>) {
    let date = fields::text(fields_, "date");
    let year = fields_.get("year").and_then(Json::as_i64);
    match date.and_then(fields::date_parts) {
        Some((y, month, day)) => {
            let rest = month.map(|m| match day {
                Some(d) => format!("{} {d}", MONTHS[m as usize - 1]),
                None => MONTHS[m as usize - 1].to_string(),
            });
            (Some(y.to_string()), rest)
        }
        None => (year.map(|y| y.to_string()).or(date.map(str::to_string)), None),
    }
}

/// An ISSN ("1234-5678") rather than an ISBN.
pub(crate) fn is_issn(value: &str) -> bool {
    let v = value.trim();
    v.len() == 9 && v.as_bytes()[4] == b'-'
}

/// Fields read directly, by path from `<record>`.
const FIELD_MAP: &[(&[&str], &str)] = &[
    (&["titles", "title"], "title"),
    (&["titles", "short-title"], "shortTitle"),
    (&["titles", "secondary-title"], "containerTitle"),
    (&["periodical", "full-title"], "containerTitle"),
    (&["periodical", "abbr-1"], "containerShort"),
    (&["titles", "alt-title"], "containerShort"),
    (&["titles", "tertiary-title"], "series"),
    (&["pages"], "pages"),
    (&["volume"], "volume"),
    (&["number"], "issue"),
    (&["issue"], "issue"),
    (&["edition"], "edition"),
    (&["publisher"], "publisher"),
    (&["pub-location"], "place"),
    (&["isbn"], "isbn"),
    (&["electronic-resource-num"], "doi"),
    (&["abstract"], "abstract"),
    (&["language"], "language"),
    (&["work-type"], "genre"),
    (&["access-date"], "accessed"),
    (&["label"], "citationKey"),
];

/// Elements `parse` reads itself (the rest are kept as properties).
const KNOWN: &[&str] = &[
    "ref-type", "contributors", "titles", "periodical", "pages", "volume", "number", "issue", "edition", "publisher", "pub-location", "isbn",
    "electronic-resource-num", "abstract", "language", "work-type", "access-date", "label", "dates", "urls", "keywords", "notes", "research-notes",
    "database", "source-app", "rec-number", "foreign-keys",
];

const ROLES: &[(&str, &str)] = &[
    ("authors", "author"),
    ("secondary-authors", "editor"),
    ("tertiary-authors", "series-editor"),
    ("subsidiary-authors", "contributor"),
    ("translated-authors", "translator"),
];

pub fn parse(text: &str) -> Result<(Vec<Record>, Vec<Warning>), String> {
    let root = xml::parse(text)?;
    let mut found = Vec::new();
    root.find_all("record", &mut found);
    let mut records = Vec::new();
    let warnings = Vec::new();
    for (index, record_node) in found.into_iter().enumerate() {
        let type_name = record_node.child("ref-type").and_then(|n| n.attr("name")).unwrap_or_default();
        let (item, kept_type) = read_type(type_name);
        let mut input = fields::reference_input(item);
        if let Some(name) = kept_type {
            keep(&mut input, NS, "ref-type", &name);
        }
        let mut record = Record { line: 0, ..Default::default() };
        if let Some(contributors) = record_node.child("contributors") {
            for (group, role) in ROLES {
                for node in contributors.child(group).into_iter().flat_map(|g| g.all("author")) {
                    let name = node.content();
                    if !name.trim().is_empty() {
                        input.creators.push(person(&name, role));
                    }
                }
            }
        }
        for (path, column) in FIELD_MAP {
            if let Some(value) = record_node.text_at(path) {
                if column == &"containerShort" && fields::text(&input.fields, "containerTitle").is_none() {
                    put(&mut input, "containerTitle", &value);
                } else {
                    put(&mut input, column, &value);
                }
            }
        }
        // A thesis names its university where other types name a publisher.
        if item == "thesis" {
            if let Some(Json::String(university)) = input.fields.remove("publisher") {
                put(&mut input, "institution", &university);
            }
        }
        let year = record_node.text_at(&["dates", "year"]);
        let date = record_node.text_at(&["dates", "pub-dates", "date"]);
        if let Some(date) = read_date(year.as_deref(), date.as_deref()) {
            put(&mut input, "date", &date);
        }
        if let Some(sn) = record_node.text_at(&["isbn"]) {
            if is_issn(&sn) {
                input.fields.remove("isbn");
                put(&mut input, "issn", &sn);
            }
        }
        for group in ["related-urls", "web-urls"] {
            for node in record_node.path(&["urls", group]).into_iter().flat_map(|n| n.all("url")) {
                let url = node.content().trim().to_string();
                if fields::text(&input.fields, "url").is_none() {
                    put(&mut input, "url", &url);
                } else if fields::text(&input.fields, "url") != Some(url.as_str()) {
                    keep(&mut input, NS, "url", &url);
                }
            }
        }
        for node in record_node.path(&["urls", "pdf-urls"]).into_iter().flat_map(|n| n.all("url")) {
            let url = node.content().trim().to_string();
            record.files.push(url.strip_prefix("file://").unwrap_or(&url).to_string());
        }
        for node in record_node.child("keywords").into_iter().flat_map(|k| k.all("keyword")) {
            fields::add_tags(&mut input, fields::keywords(&node.content()));
        }
        for field in ["notes", "research-notes"] {
            if let Some(note) = record_node.text_at(&[field]) {
                record.notes.push(note);
            }
        }
        let pubmed = ["remote-database-provider", "remote-database-name"].iter().any(|f| record_node.text_at(&[f]).is_some_and(|v| ["nlm", "pubmed", "medline"].iter().any(|n| v.to_lowercase().contains(n))));
        for child in &record_node.children {
            let value = child.content();
            let value = value.trim();
            match child.name.as_str() {
                name if KNOWN.contains(&name) => {}
                "accession-num" if pubmed && !value.is_empty() && value.chars().all(|c| c.is_ascii_digit()) => put(&mut input, "pmid", value),
                "remote-database-provider" if pubmed && value.eq_ignore_ascii_case("nlm") => {}
                "custom2" if value.to_ascii_uppercase().starts_with("PMC") && value[3..].chars().all(|c| c.is_ascii_digit()) => put(&mut input, "pmcid", value),
                name => keep(&mut input, NS, name, value),
            }
        }
        record.line = index + 1;
        record.source = input;
        records.push(record);
    }
    Ok((records, warnings))
}

// ── Writing ──────────────────────────────────────────────────────────────────

/// `<record>`'s children in the order RSXML.dtd gives them.
const ORDER: &[&str] = &[
    "database", "source-app", "rec-number", "foreign-keys", "ref-type", "contributors", "auth-address", "auth-affiliaton", "titles", "periodical",
    "pages", "volume", "number", "issue", "secondary-volume", "secondary-issue", "num-vols", "edition", "section", "reprint-edition",
    "reprint-status", "keywords", "dates", "pub-location", "publisher", "orig-pub", "isbn", "accession-num", "call-num", "report-id", "coden",
    "electronic-resource-num", "abstract", "label", "image", "caption", "notes", "research-notes", "work-type", "reviewed-item", "availability",
    "remote-source", "meeting-place", "work-location", "work-extent", "pack-method", "size", "repro-ratio", "remote-database-name",
    "remote-database-provider", "language", "urls", "access-date", "modified-date", "custom1", "custom2", "custom3", "custom4", "custom5",
    "custom6", "custom7", "misc1", "misc2", "misc3",
];

fn element(name: &str, value: &str) -> String {
    format!("<{name}>{}</{name}>", escape(value.trim()))
}

pub fn header() -> &'static str {
    "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<xml><records>\n"
}

pub fn footer() -> &'static str {
    "</records></xml>\n"
}

/// One `<record>`; `number` is its place in the file (EndNote's record number).
pub fn write_record(item: &ExportItem, number: usize, options: &ExportOptions) -> String {
    let source = item.source;
    let f = &source.fields;
    let text = |name: &str| fields::text(f, name).map(str::to_string);
    let item_type = text("itemType").unwrap_or_else(|| "document".into());
    let type_name = source.properties.get("endnote.ref-type").and_then(Json::as_str).map(str::to_string).unwrap_or_else(|| ref_type(&item_type).to_string());
    let mut parts: Vec<(String, String)> = Vec::new();
    fn plain(parts: &mut Vec<(String, String)>, name: &str, value: Option<String>) {
        if let Some(value) = value.filter(|v| !v.trim().is_empty()) {
            parts.push((name.to_string(), element(name, &value)));
        }
    }
    fn push(parts: &mut Vec<(String, String)>, name: &str, xml: String) {
        parts.push((name.to_string(), xml));
    }
    plain(&mut parts, "rec-number", Some(number.to_string()));
    plain(&mut parts, "pages", text("pages"));
    plain(&mut parts, "volume", text("volume"));
    plain(&mut parts, "number", text("issue"));
    plain(&mut parts, "edition", text("edition"));
    plain(&mut parts, "pub-location", text("place"));
    plain(&mut parts, "publisher", text("publisher").or(text("institution")));
    plain(&mut parts, "isbn", text("isbn").or(text("issn")));
    plain(&mut parts, "electronic-resource-num", text("doi"));
    if options.abstracts {
        plain(&mut parts, "abstract", text("abstract"));
    }
    plain(&mut parts, "label", Some(item.key.clone()));
    plain(&mut parts, "notes", text("extra"));
    if options.notes && !item.notes.is_empty() {
        plain(&mut parts, "research-notes", Some(item.notes.iter().map(|n| n.trim()).collect::<Vec<_>>().join("\n\n")));
    }
    plain(&mut parts, "work-type", text("genre"));
    plain(&mut parts, "language", text("language"));
    plain(&mut parts, "access-date", text("accessed"));
    if let Some(pmid) = text("pmid") {
        plain(&mut parts, "accession-num", Some(pmid));
        plain(&mut parts, "remote-database-provider", Some("NLM".into()));
    }
    plain(&mut parts, "custom2", text("pmcid"));
    push(&mut parts, "database", "<database name=\"Key\">Key</database>".into());
    push(&mut parts, "source-app", "<source-app name=\"Key\">Key</source-app>".into());
    push(&mut parts, "ref-type", format!("<ref-type name=\"{}\">{}</ref-type>", escape(&type_name), type_number(&type_name)));
    let mut contributors = String::new();
    for (group, role) in ROLES {
        let names: String = source.creators.iter().filter(|c| c.role == *role || (*role == "contributor" && !ROLES.iter().any(|(_, r)| *r == c.role))).filter_map(person_name).map(|n| element("author", &n)).collect();
        if !names.is_empty() {
            contributors.push_str(&format!("<{group}>{names}</{group}>"));
        }
    }
    if !contributors.is_empty() {
        push(&mut parts, "contributors", format!("<contributors>{contributors}</contributors>"));
    }
    let mut titles = String::new();
    for (name, value) in [("title", text("title")), ("secondary-title", text("containerTitle")), ("tertiary-title", text("series")), ("short-title", text("shortTitle"))] {
        if let Some(value) = value {
            titles.push_str(&element(name, &value));
        }
    }
    if !titles.is_empty() {
        push(&mut parts, "titles", format!("<titles>{titles}</titles>"));
    }
    if matches!(item_type.as_str(), "article" | "magazine-article" | "newspaper-article") {
        let mut periodical = String::new();
        for (name, value) in [("full-title", text("containerTitle")), ("abbr-1", text("containerShort"))] {
            if let Some(value) = value {
                periodical.push_str(&element(name, &value));
            }
        }
        if !periodical.is_empty() {
            push(&mut parts, "periodical", format!("<periodical>{periodical}</periodical>"));
        }
    }
    if options.keywords && !source.tags.is_empty() {
        push(&mut parts, "keywords", format!("<keywords>{}</keywords>", source.tags.iter().map(|t| element("keyword", t)).collect::<String>()));
    }
    let (year, date) = write_date(f);
    if let Some(year) = year {
        let date = date.map(|d| format!("<pub-dates>{}</pub-dates>", element("date", &d))).unwrap_or_default();
        push(&mut parts, "dates", format!("<dates>{}{date}</dates>", element("year", &year)));
    }
    let mut urls = String::new();
    let mut related: Vec<String> = text("url").into_iter().collect();
    if let Some(more) = source.properties.get("endnote.url").and_then(Json::as_str) {
        related.extend(more.split("; ").map(str::to_string));
    }
    if !related.is_empty() {
        urls.push_str(&format!("<related-urls>{}</related-urls>", related.iter().map(|u| element("url", u)).collect::<String>()));
    }
    if options.files {
        if let Some(path) = text("filePath") {
            urls.push_str(&format!("<pdf-urls>{}</pdf-urls>", element("url", &format!("file://{path}"))));
        }
    }
    if !urls.is_empty() {
        push(&mut parts, "urls", format!("<urls>{urls}</urls>"));
    }
    // Fields kept from an earlier EndNote import go back where the DTD has them.
    for (name, value) in &source.properties {
        let Some(field) = name.strip_prefix("endnote.") else { continue };
        let Some(value) = value.as_str() else { continue };
        if ORDER.contains(&field) && !parts.iter().any(|(n, _)| n == field) {
            parts.push((field.to_string(), element(field, value)));
        }
    }
    parts.sort_by_key(|(name, _)| ORDER.iter().position(|o| o == name).unwrap_or(ORDER.len()));
    format!("<record>{}</record>\n", parts.into_iter().map(|(_, xml)| xml).collect::<String>())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_records() {
        let xml = r#"<?xml version="1.0" encoding="UTF-8"?><xml><records><record><database name="My.enl">My.enl</database><ref-type name="Journal Article">17</ref-type>
<contributors><authors><author><style face="normal">Smith, John</style></author><author>World Health Organization</author></authors></contributors>
<titles><title><style>Malaria &amp; mosquitoes</style></title><secondary-title>Lancet</secondary-title></titles>
<pages>1-9</pages><volume>3</volume><keywords><keyword>malaria</keyword></keywords><dates><year>2018</year><pub-dates><date>Mar</date></pub-dates></dates>
<electronic-resource-num>10.1/abc</electronic-resource-num><urls><pdf-urls><url>internal-pdf://x.pdf</url></pdf-urls></urls><custom1>c1</custom1></record></records></xml>"#;
        let (records, _) = parse(xml).unwrap();
        let r = &records[0];
        assert_eq!(r.title(), "Malaria & mosquitoes");
        assert_eq!(r.source.creators[1].literal.as_deref(), Some("World Health Organization"));
        assert_eq!(fields::text(&r.source.fields, "date"), Some("2018-03"));
        assert_eq!(fields::text(&r.source.fields, "doi"), Some("10.1/abc"));
        assert_eq!(r.source.tags, ["malaria"]);
        assert_eq!(r.files, ["internal-pdf://x.pdf"]);
        assert!(r.source.properties.contains_key("endnote.custom1"));
    }

    #[test]
    fn reads_dates_names_and_types() {
        assert_eq!(read_date(Some("2018"), Some("Mar 15")).as_deref(), Some("2018-03-15"));
        assert_eq!(read_date(Some("2018"), Some("15 March 2018")).as_deref(), Some("2018-03-15"));
        assert_eq!(read_date(Some("2018"), Some("2018-03-15")).as_deref(), Some("2018-03-15"));
        assert_eq!(read_date(Some("in press"), None).as_deref(), Some("in press"));
        assert_eq!(person("World Health Organization,", "author").literal.as_deref(), Some("World Health Organization"));
        assert_eq!(read_type("Electronic Article"), ("article", Some("Electronic Article".into())));
        assert_eq!(read_type("Journal Article"), ("article", None));
        assert_eq!(ref_type("thesis"), "Thesis");
        assert_eq!(type_number("Web Page"), 12);
    }
}
