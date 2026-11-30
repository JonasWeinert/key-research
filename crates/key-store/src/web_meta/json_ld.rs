use super::{Builder, clean, microdata};
use crate::{
    Creator,
    html_dom::{Dom, ROOT},
    ingest::CandidateCreator,
};
use serde_json::{Value, json};
use std::collections::BTreeMap;

fn text(v: &Value) -> Option<String> {
    v.as_str()
        .map(clean)
        .or_else(|| v.get("name").and_then(Value::as_str).map(clean))
        .or_else(|| v.is_number().then(|| v.to_string()))
        .filter(|s| !s.is_empty())
}
fn values(v: &Value) -> Vec<&Value> {
    v.as_array()
        .map(|a| a.iter().collect())
        .unwrap_or_else(|| vec![v])
}
fn kind(v: &Value) -> Option<(&'static str, &'static str)> {
    for t in values(&v["@type"]) {
        let Some(t) = t.as_str().and_then(|s| s.rsplit(['/', '#']).next()) else {
            continue;
        };
        let pair = match t {
            "ScholarlyArticle" | "MedicalScholarlyArticle" => ("web", "journalArticle"),
            "NewsArticle"
            | "ReportageNewsArticle"
            | "AnalysisNewsArticle"
            | "OpinionNewsArticle" => ("web", "newspaperArticle"),
            "BlogPosting" | "SocialMediaPosting" | "LiveBlogPosting" => ("web", "blogPost"),
            "Book" => ("web", "book"),
            "Chapter" => ("web", "bookSection"),
            "Thesis" => ("web", "thesis"),
            "Report" => ("web", "report"),
            "Dataset" | "DataSet" => ("web", "dataset"),
            "SoftwareSourceCode" | "SoftwareApplication" => ("web", "computerProgram"),
            "VideoObject" => ("video", "videoRecording"),
            "PodcastEpisode" | "AudioObject" => ("web", "podcast"),
            "ImageObject" | "Photograph" => ("image", "artwork"),
            "Article" | "WebPage" | "CollectionPage" => ("web", "webpage"),
            _ => continue,
        };
        return Some(pair);
    }
    None
}
fn collect<'a>(
    v: &'a Value,
    out: &mut Vec<&'a Value>,
    index: &mut BTreeMap<String, &'a Value>,
    depth: u8,
) {
    if depth > 16 {
        return;
    }
    match v {
        Value::Array(a) => {
            for v in a {
                collect(v, out, index, depth + 1);
            }
        }
        Value::Object(o) => {
            if let Some(id) = o.get("@id").and_then(Value::as_str) {
                if index
                    .get(id)
                    .is_none_or(|old| old.as_object().map_or(0, |o| o.len()) < o.len())
                {
                    index.insert(id.into(), v);
                }
            }
            if kind(v).is_some() {
                out.push(v);
            }
            // Do not traverse reference lists, recommended stories, comments or media embeds.
            for key in ["@graph", "mainEntity", "mainEntityOfPage"] {
                if let Some(v) = o.get(key) {
                    collect(v, out, index, depth + 1);
                }
            }
        }
        _ => {}
    }
}
fn deref<'a>(v: &'a Value, index: &BTreeMap<String, &'a Value>) -> &'a Value {
    v.as_str()
        .or_else(|| v["@id"].as_str())
        .and_then(|id| index.get(id).copied())
        .unwrap_or(v)
}
fn priority(v: &Value) -> u8 {
    match kind(v) {
        Some((_, "journalArticle")) => 0,
        Some((_, "webpage"))
            if values(&v["@type"]).iter().any(|t| {
                t.as_str()
                    .is_some_and(|s| s.ends_with("WebPage") || s.ends_with("CollectionPage"))
            }) =>
        {
            5
        }
        Some(("video", _)) => 3,
        Some(("image", _)) => 4,
        _ => 1,
    }
}
fn identity(v: &Value) -> Option<&str> {
    v["@id"].as_str().or_else(|| v["url"].as_str())
}
fn authors(v: &Value, index: &BTreeMap<String, &Value>, b: &mut Builder, rank: u8) {
    let raw = if v["author"].is_null() {
        &v["creator"]
    } else {
        &v["author"]
    };
    for a in values(raw) {
        let a = deref(a, index);
        let creator = if let Some(name) = a.as_str() {
            if name.starts_with("http") {
                continue;
            }
            super::names::person(&clean(name))
        } else if a["familyName"].is_string() {
            Creator {
                family: text(&a["familyName"]),
                given: text(&a["givenName"]),
                role: "author".into(),
                ..Default::default()
            }
        } else if let Some(name) = text(&a["name"]) {
            // A named organisation stays whole; a person's name is split like any byline.
            let types = a["@type"].as_array().cloned().unwrap_or_else(|| vec![a["@type"].clone()]);
            if types.iter().any(|t| t.as_str().is_some_and(|t| t != "Person")) {
                Creator { literal: Some(name), role: "author".into(), ..Default::default() }
            } else {
                super::names::person(&name)
            }
        } else {
            continue;
        };
        if creator.literal.as_ref().is_some_and(|s| s.is_empty()) {
            continue;
        }
        let list = b.creators.entry(rank).or_default();
        if !list.iter().any(|c| c.creator == creator) {
            list.push(CandidateCreator {
                creator,
                orcid: text(&a["identifier"]),
            });
        }
    }
}
fn apply(v: &Value, index: &BTreeMap<String, &Value>, b: &mut Builder, rank: u8) {
    for (field, keys) in [
        ("title", &["headline", "name"][..]),
        ("abstract", &["abstract", "description"][..]),
        (
            "date",
            &[
                "datePublished",
                "uploadDate",
                "dateCreated",
                "copyrightYear",
            ][..],
        ),
        ("dateModified", &["dateModified"][..]),
        ("publisher", &["publisher"][..]),
        ("language", &["inLanguage"][..]),
        ("volume", &["volumeNumber"][..]),
        ("issue", &["issueNumber"][..]),
        ("pages", &["pagination"][..]),
        ("rights", &["license", "copyrightNotice"][..]),
        ("section", &["articleSection"][..]),
    ] {
        for key in keys {
            if let Some(s) = values(&v[*key])
                .into_iter()
                .find_map(|v| text(deref(v, index)))
            {
                b.put(field, s, if *key == "abstract" { 18 } else { rank });
                break;
            }
        }
    }
    if let Some(first) = text(&v["pageStart"]) {
        let pages = text(&v["pageEnd"])
            .filter(|last| last != &first)
            .map(|last| format!("{first}–{last}"))
            .unwrap_or(first);
        b.put("pages", pages, rank);
    }
    let mut part = &v["isPartOf"];
    for _ in 0..8 {
        let Some(raw) = values(part).into_iter().find(|p| !p.is_null()) else {
            break;
        };
        let p = deref(raw, index);
        if p.is_null() {
            break;
        }
        for (key, field) in [
            ("volumeNumber", "volume"),
            ("issueNumber", "issue"),
            ("name", "containerTitle"),
            ("issn", "issn"),
        ] {
            if key == "name"
                && values(&p["@type"])
                    .iter()
                    .any(|t| t.as_str() == Some("Product"))
            {
                continue;
            }
            if let Some(s) = values(&p[key]).into_iter().find_map(text) {
                b.put(field, s, rank);
            }
        }
        part = &p["isPartOf"];
    }
    authors(v, index, b, rank);
    for ident in values(&v["identifier"]) {
        let raw = text(&ident["value"]).or_else(|| text(ident));
        if let Some(raw) = raw {
            if let Some(doi) = crate::normalize::doi(&raw) {
                b.put("doi", doi, rank);
            }
            let field = ident["propertyID"]
                .as_str()
                .unwrap_or("")
                .to_ascii_lowercase();
            if let Some(key) = match field.as_str() {
                "isbn" => Some("isbn"),
                "issn" => Some("issn"),
                "pmid" => Some("pmid"),
                "pmcid" => Some("pmcid"),
                "arxiv" => Some("arxivId"),
                _ => None,
            } {
                b.put(key, raw, rank);
            }
        }
    }
    for raw in values(&v["sameAs"]).into_iter().filter_map(Value::as_str) {
        if let Some(doi) = crate::normalize::doi(raw) {
            b.put("doi", doi, rank);
        }
        if raw.contains("pubmed.ncbi.nlm.nih.gov/") {
            if let Some(id) =
                crate::normalize::pmid(raw.split("pubmed.ncbi.nlm.nih.gov/").nth(1).unwrap_or(""))
            {
                b.put("pmid", id, rank);
            }
        }
    }
    for key in ["isbn", "issn"] {
        if let Some(s) = values(&v[key]).into_iter().find_map(text) {
            b.put(key, s, rank);
        }
    }
    let media = b
        .properties
        .entry("mediaMetadata")
        .or_insert_with(|| json!({}))
        .as_object_mut()
        .unwrap();
    for key in [
        "contentUrl",
        "embedUrl",
        "thumbnailUrl",
        "duration",
        "width",
        "height",
        "transcript",
    ] {
        if v.get(key).is_some_and(|v| v.is_string() || v.is_number()) {
            media.entry(key).or_insert_with(|| v[key].clone());
        }
    }
    if media.is_empty() {
        b.properties.remove("mediaMetadata");
    }
}
pub(super) fn extract(dom: &Dom, page: &url::Url, b: &mut Builder) {
    let mut docs = Vec::new();
    for id in dom.descendants(ROOT) {
        if dom.tag(id) == "script"
            && dom
                .attr(id, "type")
                .is_some_and(|t| t.trim().eq_ignore_ascii_case("application/ld+json"))
        {
            if let Ok(v) = serde_json::from_str::<Value>(&dom.text(id)) {
                docs.push(v);
            }
        }
    }
    let micro = microdata::documents(dom);
    let mut objects = Vec::new();
    let mut index = BTreeMap::new();
    for v in &docs {
        collect(v, &mut objects, &mut index, 0);
    }
    let json_count = objects.len();
    for v in &micro {
        collect(v, &mut objects, &mut index, 0);
    }
    let mut objects: Vec<_> = objects
        .into_iter()
        .enumerate()
        .map(|(i, v)| (v, if i < json_count { 30 } else { 34 }))
        .collect();
    let title = b
        .fields
        .get("title")
        .and_then(|(_, v)| v.as_str())
        .map(crate::normalize::title_key);
    let page_key = crate::normalize::page_key(page.as_str());
    objects.sort_by_key(|(v, rank)| {
        let at_page = [
            v["@id"].as_str(),
            v["url"].as_str(),
            v["mainEntityOfPage"].as_str(),
            v["mainEntityOfPage"]["@id"].as_str(),
        ]
        .into_iter()
        .flatten()
        .any(|raw| {
            page.join(raw)
                .ok()
                .is_some_and(|u| crate::normalize::page_key(u.as_str()) == page_key)
        });
        let title_matches = ["headline", "name"]
            .iter()
            .filter_map(|k| text(&v[*k]))
            .any(|s| {
                title
                    .as_ref()
                    .is_some_and(|t| crate::normalize::title_key(&s) == *t)
            });
        (
            if title_matches && at_page {
                0
            } else if title_matches {
                1
            } else if at_page {
                2
            } else {
                3
            },
            priority(v),
            *rank,
        )
    });
    let Some(&(v, rank)) = objects.first() else {
        return;
    };
    let (source_kind, item_type) = kind(v).unwrap();
    if b.fields.get("itemType").is_none_or(|(old, _)| *old >= rank) {
        b.kind = Some(source_kind.into());
    }
    b.put(
        "itemType",
        item_type,
        if item_type == "webpage" { 80 } else { rank },
    );
    apply(v, &index, b, rank);
    // YouTube publishes two partial VideoObjects for one identity. Merge only that work.
    if let Some(id) = identity(v) {
        for &(other, rank) in objects.iter().skip(1) {
            if identity(other) == Some(id) && kind(other) == kind(v) {
                apply(other, &index, b, rank);
            }
        }
    }
}
