use super::{Builder, clean};
use crate::{
    Creator,
    html_dom::{Dom, ROOT},
    ingest::CandidateCreator,
};
use serde_json::{Value, json};

fn text(v: &Value) -> Option<String> {
    v.as_str()
        .map(clean)
        .or_else(|| v.get("name").and_then(Value::as_str).map(clean))
}
fn values(v: &Value) -> Vec<&Value> {
    v.as_array()
        .map(|a| a.iter().collect())
        .unwrap_or_else(|| vec![v])
}
fn kind(v: &Value) -> Option<(&'static str, &'static str)> {
    for t in values(&v["@type"]) {
        let t = t.as_str()?.rsplit(['/', '#']).next()?;
        match t {
            "ScholarlyArticle" | "MedicalScholarlyArticle" => {
                return Some(("web", "journalArticle"));
            }
            "Article" | "NewsArticle" | "BlogPosting" | "Report" => {
                return Some(("web", "webpage"));
            }
            "VideoObject" => return Some(("video", "videoRecording")),
            "ImageObject" | "Photograph" => return Some(("image", "artwork")),
            "WebPage" => return Some(("web", "webpage")),
            _ => {}
        }
    }
    None
}
fn collect<'a>(v: &'a Value, out: &mut Vec<&'a Value>, depth: u8) {
    if depth > 16 {
        return;
    }
    match v {
        Value::Array(a) => {
            for v in a {
                collect(v, out, depth + 1);
            }
        }
        Value::Object(o) => {
            if kind(v).is_some() {
                out.push(v);
            }
            // Do not wander through recommendations, reference lists or author profiles.
            for k in ["@graph", "mainEntity", "mainEntityOfPage"] {
                if let Some(v) = o.get(k) {
                    collect(v, out, depth + 1);
                }
            }
        }
        _ => {}
    }
}

pub(super) fn extract(dom: &Dom, b: &mut Builder) {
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
    let mut objects = Vec::new();
    for v in &docs {
        collect(v, &mut objects, 0);
    }
    // A page wrapper often precedes its actual work in a graph.
    objects.sort_by_key(|v| match kind(v) {
        Some((_, "journalArticle")) => 0,
        Some(("video", _)) => 2,
        Some(("image", _)) => 3,
        _ if values(&v["@type"])
            .iter()
            .any(|t| t.as_str().is_some_and(|s| s.ends_with("WebPage"))) =>
        {
            4
        }
        _ => 1,
    });
    let Some(v) = objects.first() else {
        return;
    };
    let (source_kind, item_type) = kind(v).unwrap();
    b.kind = Some(source_kind.into());
    b.put("itemType", item_type, 30);
    for (field, keys) in [
        ("title", &["headline", "name"][..]),
        ("abstract", &["abstract", "description"][..]),
        ("date", &["datePublished", "uploadDate", "dateCreated"][..]),
        ("publisher", &["publisher"][..]),
        ("language", &["inLanguage"][..]),
        ("volume", &["volumeNumber"][..]),
        ("issue", &["issueNumber"][..]),
        ("pages", &["pagination"][..]),
        ("rights", &["license", "copyrightNotice"][..]),
        ("containerTitle", &["isPartOf"][..]),
    ] {
        for key in keys {
            if let Some(s) = text(&v[*key]) {
                b.put(field, s, 30);
                break;
            }
            if v[*key].is_number() {
                b.put(field, v[*key].to_string(), 30);
                break;
            }
        }
    }
    for a in values(&v["author"]) {
        if a.is_null() {
            continue;
        }
        if let Some(name) = a.as_str() {
            b.creators.entry(30).or_default().push(CandidateCreator {
                creator: Creator {
                    literal: Some(clean(name)),
                    role: "author".into(),
                    ..Default::default()
                },
                orcid: None,
            });
            continue;
        }
        let creator = if a["familyName"].is_string() {
            Creator {
                family: text(&a["familyName"]),
                given: text(&a["givenName"]),
                role: "author".into(),
                ..Default::default()
            }
        } else if let Some(name) = text(&a["name"]) {
            // Preserve an organisation or ambiguous display name rather than guessing.
            Creator {
                literal: Some(name),
                role: "author".into(),
                ..Default::default()
            }
        } else {
            continue;
        };
        b.creators.entry(30).or_default().push(CandidateCreator {
            creator,
            orcid: text(&a["identifier"]),
        });
    }
    for ident in values(&v["identifier"]) {
        let raw = text(&ident["value"]).or_else(|| text(ident));
        if let Some(raw) = raw {
            if let Some(doi) = crate::normalize::doi(&raw) {
                b.put("doi", doi, 30);
            }
            if ident["propertyID"]
                .as_str()
                .is_some_and(|s| s.eq_ignore_ascii_case("isbn"))
            {
                if let Some(isbn) = crate::normalize::isbn(&raw) {
                    b.put("isbn", isbn, 30);
                }
            }
        }
    }
    if let Some(doi) = v["sameAs"].as_str().and_then(crate::normalize::doi) {
        b.put("doi", doi, 30);
    }
    if let Some(isbn) = v["isbn"].as_str().and_then(crate::normalize::isbn) {
        b.put("isbn", isbn, 30);
    }
    // Capture descriptive media facts, never execute embedded HTML or provider scripts.
    let mut media = serde_json::Map::new();
    for k in [
        "contentUrl",
        "embedUrl",
        "thumbnailUrl",
        "duration",
        "width",
        "height",
        "transcript",
    ] {
        if v.get(k).is_some_and(|v| v.is_string() || v.is_number()) {
            media.insert(k.into(), v[k].clone());
        }
    }
    if !media.is_empty() {
        b.properties.insert("mediaMetadata".into(), json!(media));
    }
}
