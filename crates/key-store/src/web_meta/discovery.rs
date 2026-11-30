use super::{Builder, Hint};
use crate::{
    Result,
    html_dom::{Dom, ROOT},
    ingest::Attachment,
};
use std::collections::BTreeMap;
use url::Url;

pub(super) fn page_url(raw: &str) -> Result<Url> {
    let url = Url::parse(raw).map_err(|_| "A web page needs an absolute HTTP(S) URL")?;
    if !matches!(url.scheme(), "http" | "https")
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("A web page needs an HTTP(S) URL without credentials".into());
    }
    Ok(url)
}
pub(super) fn resolve(base: &Url, raw: &str) -> Option<String> {
    let url = base.join(raw.trim()).ok()?;
    page_url(url.as_str()).ok().map(|u| u.to_string())
}
fn identifier(b: &mut Builder, raw: &str, rank: u8) {
    if let Some(doi) = crate::normalize::doi(raw) {
        b.put("doi", doi, rank);
    }
    if let Some(pmid) = raw
        .strip_prefix("info:pmid/")
        .and_then(crate::normalize::pmid)
    {
        b.put("pmid", pmid, rank);
    }
    if let Some(isbn) = raw
        .strip_prefix("urn:isbn:")
        .and_then(crate::normalize::isbn)
    {
        b.put("isbn", isbn, rank);
    }
}
/// Whether one COinS record is this page's own: its title matches the page's, or its link
/// points at this site. A record with no title or link is taken as the page's.
fn coins_describe_page(pairs: &BTreeMap<String, Vec<String>>, page: &Url, b: &Builder) -> bool {
    let simple = |s: &str| s.to_lowercase().chars().filter(|c| c.is_alphanumeric()).collect::<String>();
    let title = pairs.get("rft.atitle").or_else(|| pairs.get("rft.btitle")).and_then(|v| v.first()).map(|s| simple(s)).filter(|s| !s.is_empty());
    let host = page.host_str().unwrap_or("").trim_start_matches("www.");
    let links = pairs.get("rft_id").into_iter().flatten().filter(|id| id.starts_with("http"));
    let mut linked = false;
    for id in links {
        if Url::parse(id).ok().and_then(|u| u.host_str().map(|h| h.trim_start_matches("www.") == host)).unwrap_or(false) {
            return true;
        }
        linked = true;
    }
    let Some(title) = title else { return !linked };
    match b.fields.get("title").and_then(|(_, v)| v.as_str()).map(simple).filter(|s| !s.is_empty()) {
        Some(page_title) => page_title.contains(&title) || title.contains(&page_title),
        None => !linked,
    }
}
pub(super) fn extract(dom: &Dom, page: &Url, b: &mut Builder) -> Vec<Hint> {
    let nodes = dom.descendants(ROOT);
    let base = nodes
        .iter()
        .filter(|&&id| dom.tag(id) == "base")
        .find_map(|&id| dom.attr(id, "href").and_then(|s| resolve(page, s)))
        .and_then(|s| Url::parse(&s).ok())
        .unwrap_or_else(|| page.clone());
    let mut hints = Vec::new();
    // COinS describe this page only when there is one and it agrees with the page. Several, or
    // one naming another work, are a reference list (Wikipedia's cited sources).
    let coins = nodes.iter().filter(|&&id| dom.has_class(id, "Z3988")).count();
    for id in nodes {
        if dom.has_class(id, "Z3988") && coins == 1 {
            if let Some(query) = dom.attr(id, "title") {
                let mut pairs: BTreeMap<String, Vec<String>> = BTreeMap::new();
                for (k, v) in url::form_urlencoded::parse(query.as_bytes()) {
                    pairs
                        .entry(k.into_owned())
                        .or_default()
                        .push(v.into_owned());
                }
                if !coins_describe_page(&pairs, page, b) {
                    continue;
                }
                if pairs
                    .get("rft.genre")
                    .and_then(|v| v.first())
                    .is_some_and(|s| s == "article")
                {
                    b.put("itemType", "journalArticle", 40);
                }
                if pairs.contains_key("rft.btitle") && !pairs.contains_key("rft.atitle") {
                    b.put("itemType", "book", 40);
                }
                for (k, field) in [
                    ("rft.atitle", "title"),
                    ("rft.btitle", "title"),
                    ("rft.jtitle", "containerTitle"),
                    ("rft.date", "date"),
                    ("rft.volume", "volume"),
                    ("rft.issue", "issue"),
                    ("rft.pages", "pages"),
                    ("rft.pub", "publisher"),
                    ("rft.isbn", "isbn"),
                    ("rft.issn", "issn"),
                ] {
                    if let Some(v) = pairs.get(k).and_then(|v| v.first()) {
                        b.put(field, v.clone(), 40);
                    }
                }
                for raw in pairs.get("rft_id").into_iter().flatten() {
                    identifier(b, raw, 40);
                }
                for raw in pairs
                    .get("rft.au")
                    .into_iter()
                    .flatten()
                    .chain(pairs.get("rft.aucorp").into_iter().flatten())
                {
                    b.author(raw, 40);
                }
                if let Some(last) = pairs.get("rft.aulast") {
                    for (i, last) in last.iter().enumerate() {
                        let first = pairs.get("rft.aufirst").and_then(|v| v.get(i));
                        b.author(
                            &first
                                .map(|f| format!("{last}, {f}"))
                                .unwrap_or_else(|| last.clone()),
                            40,
                        );
                    }
                }
            }
        }
        if dom.has_class(id, "unapi-id") {
            if let Some(value) = dom.attr(id, "title").filter(|v| !v.trim().is_empty()) {
                let ids = b
                    .properties
                    .entry("unapiIds")
                    .or_insert_with(|| serde_json::json!([]));
                if let Some(ids) = ids.as_array_mut() {
                    let value = serde_json::json!(value);
                    if !ids.contains(&value) {
                        ids.push(value);
                    }
                }
            }
        }
        let link = if dom.tag(id) == "track"
            && dom
                .attr(id, "kind")
                .is_some_and(|k| matches!(k, "captions" | "subtitles"))
        {
            dom.attr(id, "src")
                .map(|src| ("captions", src, Some("text/vtt")))
        } else if dom.tag(id) == "link" {
            let rel = dom.attr(id, "rel").unwrap_or("").to_ascii_lowercase();
            let kind = rel.split_whitespace().find_map(|r| match r {
                "canonical" => Some("canonical"),
                "alternate" => Some("alternate"),
                "unapi-server" => Some("unapi-server"),
                _ => None,
            });
            kind.zip(dom.attr(id, "href"))
                .map(|(kind, href)| (kind, href, dom.attr(id, "type")))
        } else if dom.tag(id) == "meta"
            && dom
                .attr(id, "name")
                .is_some_and(|n| n.eq_ignore_ascii_case("citation_pdf_url"))
        {
            dom.attr(id, "content")
                .map(|url| ("alternate", url, Some("application/pdf")))
        } else {
            None
        };
        if let Some((kind, raw, media_type)) = link {
            if let Some(url) = resolve(&base, raw) {
                if kind == "canonical" {
                    b.put("url", url.clone(), 50);
                }
                let hint = Hint {
                    kind: kind.into(),
                    url,
                    media_type: media_type.map(str::to_string),
                };
                if !hints.contains(&hint) {
                    hints.push(hint);
                }
            }
        }
    }
    hints
}
pub(super) fn attachments(hints: &[Hint]) -> Vec<Attachment> {
    hints
        .iter()
        .filter(|h| h.media_type.as_deref() == Some("application/pdf"))
        .map(|h| Attachment {
            kind: "pdf".into(),
            url: Some(h.url.clone()),
            path: None,
        })
        .collect()
}
