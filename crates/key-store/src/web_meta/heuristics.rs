//! Conservative, original fallbacks from semantic markup; no whole-page date guessing.
use super::{Builder, clean, dates};
use crate::html_dom::{Dom, ROOT};
use serde_json::{Value, json};
use url::Url;

pub(super) fn plain(raw: &str) -> String {
    let dom = Dom::parse(raw);
    let mut text = String::new();
    let mut stack: Vec<_> = dom.nodes[ROOT]
        .children
        .iter()
        .rev()
        .map(|&id| (id, false))
        .collect();
    while let Some((id, closing)) = stack.pop() {
        let node = &dom.nodes[id];
        let block = matches!(
            node.tag.as_str(),
            "p" | "div" | "br" | "h1" | "h2" | "h3" | "h4" | "li" | "section"
        );
        if closing {
            if block {
                text.push(' ');
            }
            continue;
        }
        if matches!(node.tag.as_str(), "script" | "style") {
            continue;
        }
        if node.tag.is_empty() {
            text.push_str(&node.text);
            continue;
        }
        if block {
            text.push(' ');
        }
        stack.push((id, true));
        stack.extend(node.children.iter().rev().map(|&id| (id, false)));
    }
    let text = clean(&text);
    let text = ["ABSTRACT ", "Abstract:", "Abstract ", "Summary "]
        .iter()
        .find_map(|prefix| text.strip_prefix(prefix))
        .unwrap_or(&text);
    text.trim().to_string()
}
pub(super) fn description(raw: &str) -> Option<String> {
    let text = plain(raw);
    let lower = text.to_lowercase();
    if text.chars().count() < 8
        || [
            "click on the article title",
            "read the full article",
            "accept all cookies",
            "we use cookies",
            "enable javascript",
            "founded in 1920, the nber",
            "biorxiv - the preprint server",
            "sign in to continue",
            "subscribe to read",
            "abstract page for arxiv paper",
            "mdpi publishes 500+ journals",
        ]
        .iter()
        .any(|s| lower.starts_with(s))
    {
        None
    } else {
        Some(text)
    }
}
fn excluded(dom: &Dom, id: usize) -> bool {
    dom.closest(id, |n| {
        matches!(
            dom.tag(n),
            "nav" | "footer" | "aside" | "form" | "script" | "style"
        ) || ["references", "bibliography", "related", "recommendations"]
            .iter()
            .any(|s| dom.id(n).eq_ignore_ascii_case(s) || dom.has_class(n, s))
    })
    .is_some()
}
fn authors(b: &mut Builder, text: &str, rank: u8) {
    let text = clean(text);
    let text = text.trim_start_matches("By ").trim_start_matches("by ");
    if text.len() > 180
        || ["staff", "by staff", "admin", "anonymous"].contains(&text.to_ascii_lowercase().as_str())
        || text.starts_with("http")
    {
        return;
    }
    for name in text.split(" and ").flat_map(|s| s.split(';')) {
        let name = name.trim().trim_matches(',');
        if !name.is_empty() {
            b.author(name, rank);
        }
    }
}
pub(super) fn extract(dom: &Dom, page: &Url, b: &mut Builder) -> String {
    let host = page.host_str().unwrap_or("");
    let nodes = dom.descendants(ROOT);
    let title = nodes
        .iter()
        .find(|&&n| dom.tag(n) == "title")
        .map(|&n| clean(&dom.text(n)))
        .unwrap_or_default();
    let h1 = nodes
        .iter()
        .find(|&&n| dom.tag(n) == "h1" && !excluded(dom, n))
        .copied();
    let headline = h1.map(|n| clean(&dom.text(n))).unwrap_or_default();
    let check = format!("{title} {headline}").to_lowercase();
    let state = if [
        "just a moment",
        "checking your browser",
        "confirm you are human",
        "are you a robot",
        "recaptcha",
    ]
    .iter()
    .any(|s| check.contains(s))
    {
        "bot-check"
    } else if check.contains("403 forbidden") || check.contains("access denied") {
        "access-denied"
    } else if check.contains("page not found") || check.contains("error 404") {
        "not-found"
    } else if check.contains("join your group subscription") || page.path().starts_with("/barrier/")
    {
        "paywall"
    } else {
        "page"
    };
    if state != "page" {
        b.properties.insert("pageState".into(), json!(state));
        return state.into();
    }
    // Prefer the visible entry's name over Wikipedia's definition-valued headline.
    if host.ends_with(".wikipedia.org") || host == "plato.stanford.edu" {
        b.put("itemType", "encyclopediaArticle", 8);
        if let Some(h1) = h1 {
            b.put("title", clean(&dom.text(h1)), 8);
        }
    }
    if host == "research.google"
        || host.ends_with(".medium.com")
        || host == "medium.com"
        || host.ends_with(".substack.com")
        || nodes.iter().any(|&n| {
            dom.tag(n) == "link"
                && dom
                    .attr(n, "href")
                    .is_some_and(|s| s.contains("substackcdn.com"))
        })
        || host == "www.astralcodexten.com"
    {
        b.put("itemType", "blogPost", 8);
    }
    if (host == "www.gov.uk" || host == "gov.uk") && page.path().contains("/publications/")
        || (host == "www.who.int" || host == "who.int") && page.path().contains("/publications/")
    {
        b.put("itemType", "report", 8);
    }
    if host.ends_with("npr.org")
        && (page.path().contains("/nx-s1-") || page.path().contains("/podcasts/"))
        && nodes.iter().any(|&n| dom.has_class(n, "byline"))
    {
        b.put("itemType", "podcast", 8);
    }
    let mut byline = false;
    for &id in &nodes {
        if excluded(dom, id) {
            continue;
        }
        let text = clean(&dom.text(id));
        let class = dom.attr(id, "class").unwrap_or("");
        if dom.tag(id) == "h1" {
            b.put("title", text.clone(), 88);
        }
        if !byline
            && (dom.has_class(id, "byline")
                || dom
                    .attr(id, "rel")
                    .is_some_and(|s| s.split_whitespace().any(|s| s == "author")))
            && !text.is_empty()
            && text.len() < 180
        {
            let publisher = b
                .fields
                .get("publisher")
                .or_else(|| b.fields.get("containerTitle"))
                .and_then(|(_, v)| v.as_str());
            let generic = b
                .creators
                .values()
                .next()
                .is_some_and(|c| c.len() == 1 && c[0].creator.literal.as_deref() == publisher);
            authors(b, &text, if generic { 29 } else { 60 });
            byline = true;
        }
        if dom.has_class(id, "authors-info") {
            authors(b, text.trim_end_matches(';'), 50);
        }
        if dom.has_class(id, "ltx_personname") {
            let name = text
                .split("footnotemark")
                .next()
                .unwrap_or(&text)
                .trim_end_matches(|c: char| c.is_ascii_digit());
            authors(b, name, 50);
        }
        if class.contains("stats-document-abstract-publishedIn") {
            b.put(
                "containerTitle",
                text.trim_start_matches("Published in: "),
                50,
            );
            b.put("itemType", "conferencePaper", 50);
        }
        if (dom.has_class(id, "abstract")
            || dom.has_class(id, "abstract-text")
            || dom.has_class(id, "ltx_abstract")
            || dom.attr(id, "itemprop") == Some("abstract"))
            && text.len() > 30
        {
            b.put("abstract", text.chars().take(4000).collect::<String>(), 55);
        }
        if dom.tag(id) == "time" {
            let value = dom.attr(id, "datetime").unwrap_or(&text);
            if dates::parse(value).is_some() {
                b.put(
                    if dom.attr(id, "itemprop") == Some("dateModified")
                        || class.contains("modified")
                    {
                        "dateModified"
                    } else {
                        "date"
                    },
                    value,
                    55,
                );
            }
        }
        if dom.tag(id) == "meta" {
            let name = dom
                .attr(id, "name")
                .or_else(|| dom.attr(id, "property"))
                .unwrap_or("")
                .to_ascii_lowercase();
            let value = dom.attr(id, "content").unwrap_or("");
            if [
                "date",
                "pubdate",
                "publish_date",
                "publisheddate",
                "govuk:first-published-at",
            ]
            .contains(&name.as_str())
                && dates::parse(value).is_some()
            {
                b.put("date", value, 60);
            }
            if name == "og:type" && value.eq_ignore_ascii_case("article") {
                b.put("itemType", "newspaperArticle", 75);
            }
            if host == "research.google" && name == "description" {
                if let Some(author) = value
                    .strip_prefix("Posted by ")
                    .and_then(|s| s.split(',').next())
                {
                    authors(b, author, 60);
                }
            }
        }
    }
    if let Some((_, Value::String(date))) = b.fields.remove("_citationDate") {
        if host.ends_with("biorxiv.org") || host.ends_with("medrxiv.org") {
            b.put("date", date, 8);
        }
    }
    if b.fields
        .get("itemType")
        .and_then(|(_, v)| v.as_str())
        .is_some_and(|t| ["newspaperArticle", "blogPost", "report"].contains(&t))
    {
        if let Some((_, Value::String(publisher))) = b.fields.get("publisher").cloned() {
            b.put("containerTitle", publisher, 60);
        }
    }
    b.put("title", host, 100);
    b.put("containerTitle", host.trim_start_matches("www."), 100);
    b.properties.insert("pageState".into(), json!(state));
    state.into()
}
