// MODS XML (the Library of Congress schema library catalogues, Zotero and bibutils
// export): `<modsCollection><mods>` with titleInfo, name, originInfo, identifier, subject
// and a `relatedItem type="host"` for the journal or book a work is in, whose `<part>`
// holds volume, issue and pages. Import only. Elements as in the MODS 3 user guidelines
// (loc.gov/standards/mods/userguide) and Zotero's "MODS" translator, whose
// `<genre authority="local">` carries Zotero's item type.
use crate::fields::{self, keep, put};
use crate::xml::{self, Node};
use crate::{Record, Warning};
use key_store::{Creator, SourceInput};

const NS: &str = "mods";

/// Whether XML text is MODS.
pub fn looks_like(sample: &str) -> bool {
    let lower = sample.to_ascii_lowercase();
    lower.contains("<mods") || lower.contains(":mods") || lower.contains("<modscollection")
}

/// Genre terms (Zotero's item types, MARC genre terms, bibutils' words) → item type.
const GENRES: &[(&str, &str)] = &[
    ("magazinearticle", "magazine-article"),
    ("magazine article", "magazine-article"),
    ("newspaperarticle", "newspaper-article"),
    ("newspaper article", "newspaper-article"),
    ("journalarticle", "article"),
    ("journal article", "article"),
    ("academic journal", "article"),
    ("article", "article"),
    ("booksection", "chapter"),
    ("book section", "chapter"),
    ("book chapter", "chapter"),
    ("chapter", "chapter"),
    ("conferencepaper", "conference-paper"),
    ("conference paper", "conference-paper"),
    ("conference publication", "conference-paper"),
    ("proceeding", "conference-paper"),
    ("thesis", "thesis"),
    ("dissertation", "thesis"),
    ("technical report", "report"),
    ("report", "report"),
    ("blogpost", "blog-post"),
    ("blog", "blog-post"),
    ("forumpost", "forum-post"),
    ("webpage", "webpage"),
    ("web page", "webpage"),
    ("web site", "webpage"),
    ("website", "webpage"),
    ("patent", "patent"),
    ("dataset", "dataset"),
    ("computerprogram", "software"),
    ("software", "software"),
    ("preprint", "preprint"),
    ("manuscript", "manuscript"),
    ("unpublished", "manuscript"),
    ("presentation", "presentation"),
    ("videorecording", "video"),
    ("film", "video"),
    ("audiorecording", "audio"),
    ("artwork", "image"),
    ("standard", "standard"),
    ("book", "book"),
];

fn genres(node: &Node) -> Vec<String> {
    node.all("genre").map(|g| g.content().trim().to_lowercase()).filter(|g| !g.is_empty()).collect()
}

fn genre_type(genres: &[String]) -> Option<&'static str> {
    // The most specific term wins whatever order the file has them in.
    GENRES.iter().find(|(term, _)| genres.iter().any(|g| g.contains(term))).map(|(_, item)| *item)
}

fn item_type(mods: &Node, host: Option<&Node>) -> &'static str {
    let own = genre_type(&genres(mods));
    let Some(host) = host else {
        return own.unwrap_or(if mods.text_at(&["originInfo", "issuance"]).as_deref() == Some("monographic") { "book" } else { "document" });
    };
    let host_genres = genres(host);
    let in_serial = host_genres.iter().any(|g| ["journal", "periodical", "magazine", "newspaper"].iter().any(|k| g.contains(k)))
        || host.text_at(&["originInfo", "issuance"]).is_some_and(|i| i == "continuing" || i == "serial");
    match own {
        // A book inside a book is a chapter.
        Some("book") => "chapter",
        Some(own) => own,
        None if in_serial => "article",
        None if host_genres.iter().any(|g| g.contains("conference") || g.contains("proceeding")) => "conference-paper",
        None if host_genres.iter().any(|g| g.contains("book") || g.contains("collection")) || host.text_at(&["originInfo", "issuance"]).as_deref() == Some("monographic") => "chapter",
        None => "article",
    }
}

/// "The Title: A subtitle" from a `<titleInfo>`.
fn title(info: &Node) -> String {
    let part = |name: &str| info.text_at(&[name]).unwrap_or_default();
    let mut out = format!("{} {}", part("nonSort"), part("title")).trim().to_string();
    let subtitle = part("subTitle");
    if !subtitle.is_empty() {
        out = if out.is_empty() { subtitle } else { format!("{out}: {subtitle}") };
    }
    for extra in [part("partNumber"), part("partName")] {
        if !extra.is_empty() {
            out = format!("{out}. {extra}");
        }
    }
    out
}

/// The main title of an element and its abbreviated one.
fn titles(node: &Node) -> (Option<String>, Option<String>) {
    let of = |kind: Option<&str>| node.all("titleInfo").find(|t| t.attr("type") == kind).map(title).filter(|t| !t.is_empty());
    (of(None), of(Some("abbreviated")))
}

fn role(name: &Node) -> Option<&'static str> {
    let terms: Vec<String> = name.all("role").flat_map(|r| r.all("roleTerm")).map(|t| t.content().trim().to_lowercase()).collect();
    if terms.is_empty() {
        return Some("author");
    }
    terms.iter().find_map(|term| match term.as_str() {
        "aut" | "author" | "cre" | "creator" => Some("author"),
        "edt" | "editor" => Some("editor"),
        "trl" | "translator" => Some("translator"),
        "pbd" | "series editor" | "publishing director" => Some("series-editor"),
        "ctb" | "contributor" => Some("contributor"),
        _ => None,
    })
}

fn creator(name: &Node, role: &str) -> Option<Creator> {
    let parts = |kind: Option<&str>| name.all("namePart").filter(|p| p.attr("type") == kind).map(|p| p.content().trim().to_string()).filter(|p| !p.is_empty()).collect::<Vec<_>>();
    let family = parts(Some("family")).join(" ");
    let given = parts(Some("given")).join(" ");
    let plain = parts(None).join(" ");
    let personal = name.attr("type").is_none_or(|t| t == "personal");
    let creator = if !family.is_empty() {
        Creator { family: Some(family), given: Some(given).filter(|g| !g.is_empty()), role: role.into(), ..Default::default() }
    } else if !personal || (plain.is_empty() && given.is_empty()) {
        Creator { literal: Some(Some(plain).filter(|p| !p.is_empty())?), role: role.into(), ..Default::default() }
    } else {
        match plain.split_once(',') {
            Some((family, rest)) => Creator { family: Some(family.trim().into()), given: Some(rest.trim().into()).filter(|g: &String| !g.is_empty()), role: role.into(), ..Default::default() },
            None if plain.is_empty() => Creator { given: Some(given), role: role.into(), ..Default::default() },
            None => Creator { literal: Some(plain), role: role.into(), ..Default::default() },
        }
    };
    Some(creator)
}

/// The publication date of an `<originInfo>`: the machine-readable one when there are several.
fn issued(origin: &Node) -> Option<String> {
    ["dateIssued", "copyrightDate", "dateCreated"].iter().find_map(|name| {
        let dates: Vec<&Node> = origin.all(name).filter(|d| d.attr("point") != Some("end")).collect();
        let pick = dates.iter().find(|d| d.attr("encoding").is_some()).or(dates.first())?;
        Some(pick.content().trim().to_string()).filter(|d| !d.is_empty())
    })
}

/// "2020-05-03T10:00:00Z" and "2020-05-03" are stored as the day; other text as written.
fn clean_date(value: &str) -> String {
    let day = value.split('T').next().unwrap_or(value).trim();
    if fields::date_parts(day).is_some() && day.chars().all(|c| c.is_ascii_digit() || c == '-') { day.to_string() } else { value.trim().to_string() }
}

fn origin(node: &Node, input: &mut SourceInput, institution: bool) {
    for info in node.all("originInfo") {
        for place in info.all("place").flat_map(|p| p.all("placeTerm")).filter(|t| t.attr("type") != Some("code")) {
            put(input, "place", place.content().trim());
        }
        if let Some(publisher) = info.text_at(&["publisher"]) {
            put(input, if institution { "institution" } else { "publisher" }, &publisher);
        }
        if let Some(date) = issued(info) {
            put(input, "date", &clean_date(&date));
        }
        put(input, "edition", &info.text_at(&["edition"]).unwrap_or_default());
    }
}

/// Volume, issue and pages from a `<part>`.
fn part(node: &Node, input: &mut SourceInput) {
    for part in node.all("part") {
        for detail in part.all("detail") {
            let value = detail.text_at(&["number"]).or_else(|| detail.text_at(&["text"])).unwrap_or_else(|| detail.content().trim().to_string());
            match detail.attr("type") {
                Some("volume") => put(input, "volume", &value),
                Some("issue" | "number") => put(input, "issue", &value),
                Some("page") => put(input, "pages", &value),
                _ => {}
            }
        }
        for extent in part.all("extent").filter(|e| e.attr("unit").is_none_or(|u| u.starts_with("page"))) {
            match (extent.text_at(&["start"]), extent.text_at(&["end"]), extent.text_at(&["list"])) {
                (Some(start), Some(end), _) if start != end => put(input, "pages", &format!("{start}-{end}")),
                (Some(start), _, _) => put(input, "pages", &start),
                (None, _, Some(list)) => put(input, "pages", &list),
                _ => {}
            }
        }
        if let Some(date) = part.text_at(&["date"]) {
            put(input, "date", &clean_date(&date));
        }
    }
}

fn identifiers(node: &Node, input: &mut SourceInput, own: bool) {
    for identifier in node.all("identifier") {
        let value = identifier.content();
        let value = value.trim();
        let kind = identifier.attr("type").unwrap_or("").to_lowercase();
        match kind.as_str() {
            "issn" | "eissn" | "issn-l" => put(input, "issn", value),
            "isbn" => put(input, "isbn", value),
            _ if !own => {}
            "doi" => put(input, "doi", value),
            "pmid" | "pubmed" => put(input, "pmid", value),
            "pmc" | "pmcid" => put(input, "pmcid", value),
            "arxiv" => put(input, "arxivId", value.trim_start_matches("arXiv:")),
            "citekey" => put(input, "citationKey", value),
            "uri" | "url" => put(input, "url", value),
            "" => keep(input, NS, "identifier", value),
            other => keep(input, NS, &format!("identifier.{other}"), value),
        }
    }
}

fn record(mods: &Node, index: usize) -> Record {
    let related = |kind: &str| mods.all("relatedItem").find(|r| r.attr("type") == Some(kind));
    let host = related("host");
    let item = item_type(mods, host);
    let mut input: SourceInput = fields::reference_input(item);
    let mut record = Record { line: index + 1, ..Default::default() };
    let (main, short) = titles(mods);
    put(&mut input, "title", &main.unwrap_or_default());
    put(&mut input, "shortTitle", &short.unwrap_or_default());
    for info in mods.all("titleInfo").filter(|t| t.attr("type").is_some_and(|k| k != "abbreviated")) {
        keep(&mut input, NS, &format!("title.{}", info.attr("type").unwrap_or("other")), &title(info));
    }
    for name in mods.all("name") {
        match role(name) {
            Some(role) => input.creators.extend(creator(name, role)),
            None => input.creators.extend(creator(name, "contributor")),
        }
    }
    let institution = matches!(item, "thesis" | "report");
    origin(mods, &mut input, institution);
    part(mods, &mut input);
    identifiers(mods, &mut input, true);
    if let Some(host) = host {
        let (container, short) = titles(host);
        put(&mut input, "containerTitle", &container.unwrap_or_default());
        put(&mut input, "containerShort", &short.unwrap_or_default());
        // The host's people are the book's editors, or its authors when the part has its own.
        for name in host.all("name") {
            let role = match role(name) {
                Some("author") if !input.creators.is_empty() => "container-author",
                Some(role) => role,
                None => "contributor",
            };
            input.creators.extend(creator(name, role));
        }
        part(host, &mut input);
        origin(host, &mut input, institution);
        identifiers(host, &mut input, false);
    }
    let series = related("series").or_else(|| host.and_then(|h| h.all("relatedItem").find(|r| r.attr("type") == Some("series"))));
    if let Some(series) = series {
        put(&mut input, "series", &titles(series).0.unwrap_or_default());
    }
    put(&mut input, "abstract", &mods.text_at(&["abstract"]).unwrap_or_default());
    for term in mods.all("language").flat_map(|l| l.all("languageTerm")) {
        put(&mut input, "language", term.content().trim());
    }
    put(&mut input, "rights", &mods.text_at(&["accessCondition"]).unwrap_or_default());
    for url in mods.all("location").flat_map(|l| l.all("url")) {
        let value = url.content().trim().to_string();
        if fields::text(&input.fields, "url").is_none() {
            put(&mut input, "url", &value);
            put(&mut input, "accessed", url.attr("dateLastAccessed").unwrap_or(""));
        } else if fields::text(&input.fields, "url") != Some(value.as_str()) {
            keep(&mut input, NS, "url", &value);
        }
    }
    for subject in mods.all("subject") {
        fields::add_tags(&mut input, subject.children.iter().filter(|c| matches!(c.name.as_str(), "topic" | "geographic" | "temporal" | "genre")).map(|c| c.content().trim().to_string()).filter(|t| !t.is_empty()));
    }
    for note in mods.all("note").filter(|n| n.attr("type") != Some("statement of responsibility")) {
        let text = note.content().trim().to_string();
        if !text.is_empty() {
            record.notes.push(text);
        }
    }
    // A thesis says what kind it is in a genre the type did not come from ("Ph.D. thesis").
    if item == "thesis" {
        if let Some(kind) = mods.all("genre").map(|g| g.content().trim().to_string()).find(|g| !g.is_empty() && !g.eq_ignore_ascii_case("thesis") && g.to_lowercase().contains("thes")) {
            put(&mut input, "genre", &kind);
        }
    }
    if fields::text(&input.fields, "citationKey").is_none() {
        put(&mut input, "citationKey", mods.attr("ID").unwrap_or(""));
    }
    for field in ["classification", "tableOfContents", "targetAudience"] {
        for node in mods.all(field) {
            keep(&mut input, NS, field, node.content().trim());
        }
    }
    record.source = input;
    record
}

pub fn parse(text: &str) -> Result<(Vec<Record>, Vec<Warning>), String> {
    let root = xml::parse(text)?;
    let mut found = Vec::new();
    root.find_all("mods", &mut found);
    Ok((found.into_iter().enumerate().map(|(index, mods)| record(mods, index)).collect(), Vec::new()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_an_article_with_its_host() {
        let xml = r#"<?xml version="1.0"?><mods:modsCollection xmlns:mods="http://www.loc.gov/mods/v3"><mods:mods ID="smith2020">
<mods:titleInfo><mods:nonSort>The</mods:nonSort><mods:title>Helix</mods:title><mods:subTitle>A study</mods:subTitle></mods:titleInfo>
<mods:name type="personal"><mods:namePart type="given">John</mods:namePart><mods:namePart type="family">Smith</mods:namePart><mods:role><mods:roleTerm type="code" authority="marcrelator">aut</mods:roleTerm></mods:role></mods:name>
<mods:name type="corporate"><mods:namePart>Helix Group</mods:namePart></mods:name>
<mods:relatedItem type="host"><mods:titleInfo><mods:title>Nature</mods:title></mods:titleInfo><mods:genre authority="marcgt">periodical</mods:genre>
<mods:identifier type="issn">0028-0836</mods:identifier>
<mods:part><mods:detail type="volume"><mods:number>5</mods:number></mods:detail><mods:extent unit="pages"><mods:start>10</mods:start><mods:end>20</mods:end></mods:extent><mods:date>2020-05</mods:date></mods:part></mods:relatedItem>
<mods:identifier type="doi">10.1/x</mods:identifier><mods:subject><mods:topic>dna</mods:topic></mods:subject></mods:mods></mods:modsCollection>"#;
        assert!(looks_like(xml));
        let (records, _) = parse(xml).unwrap();
        let r = &records[0];
        let get = |name: &str| fields::text(&r.source.fields, name);
        assert_eq!(r.title(), "The Helix: A study");
        assert_eq!(get("itemType"), Some("article"));
        assert_eq!(get("containerTitle"), Some("Nature"));
        assert_eq!(get("volume"), Some("5"));
        assert_eq!(get("pages"), Some("10-20"));
        assert_eq!(get("date"), Some("2020-05"));
        assert_eq!(get("issn"), Some("0028-0836"));
        assert_eq!(get("doi"), Some("10.1/x"));
        assert_eq!(get("citationKey"), Some("smith2020"));
        assert_eq!(r.source.creators[0].family.as_deref(), Some("Smith"));
        assert_eq!(r.source.creators[1].literal.as_deref(), Some("Helix Group"));
        assert_eq!(r.source.tags, ["dna"]);
    }
}
