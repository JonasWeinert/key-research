//! URL/OG facts for platforms, never a JavaScript copy of the metadata extractor.
use super::{Builder, clean};
use crate::html_dom::{Dom, ROOT};
use serde_json::json;
use url::Url;
fn host_is(host: &str, domain: &str) -> bool {
    host == domain || host.strip_suffix(domain).is_some_and(|s| s.ends_with('.'))
}
pub(super) fn extract(dom: &Dom, page: &Url, b: &mut Builder) {
    let host = page.host_str().unwrap_or("");
    if ["arxiv.org", "biorxiv.org", "medrxiv.org"]
        .iter()
        .any(|s| host_is(host, s))
    {
        b.put("itemType", "preprint", 8);
    }
    if host_is(host, "github.com") || host_is(host, "gitlab.com") {
        let parts: Vec<_> = page.path().trim_matches('/').split('/').collect();
        if parts.len() >= 2
            && ![
                "topics",
                "explore",
                "search",
                "features",
                "organizations",
                "users",
            ]
            .contains(&parts[0])
        {
            let end = if host_is(host, "gitlab.com") {
                parts.iter().position(|s| *s == "-").unwrap_or(parts.len())
            } else {
                2
            };
            if end >= 2 {
                b.put("itemType", "computerProgram", 8);
                b.put("title", parts[..end].join("/"), 8);
                b.author(parts[0], 80);
                b.put(
                    "containerTitle",
                    if host_is(host, "github.com") {
                        "GitHub"
                    } else {
                        "GitLab"
                    },
                    65,
                );
            }
        }
    }
    // Wikipedia articles are encyclopedia entries in Wikipedia, whatever their pages cite.
    if host_is(host, "wikipedia.org") && page.path().starts_with("/wiki/") {
        b.put("itemType", "encyclopediaArticle", 8);
        b.put("containerTitle", "Wikipedia", 8);
    }
    let platform = if host_is(host, "youtube.com") || host == "youtu.be" {
        Some("YouTube")
    } else if host_is(host, "vimeo.com") {
        Some("Vimeo")
    } else if host_is(host, "ted.com") {
        Some("TED")
    } else {
        None
    };
    if let Some(platform) = platform {
        b.put("containerTitle", platform, 65);
        b.properties
            .entry("mediaMetadata")
            .or_insert_with(|| json!({}))
            .as_object_mut()
            .unwrap()
            .insert("platform".into(), json!(platform));
    }
    let mut image = None;
    for id in dom.descendants(ROOT) {
        if dom.tag(id) != "meta" {
            continue;
        }
        let name = dom
            .attr(id, "property")
            .or_else(|| dom.attr(id, "name"))
            .unwrap_or("")
            .to_ascii_lowercase();
        let value = clean(dom.attr(id, "content").unwrap_or(""));
        if matches!(name.as_str(), "og:image" | "og:image:secure_url" | "twitter:image") && image.is_none() {
            image = super::discovery::resolve(page, &value).filter(|u| u.starts_with("https://"));
        }
        if name == "og:type" {
            if value.to_ascii_lowercase().starts_with("video") {
                if b.fields.get("itemType").is_none_or(|(rank, _)| *rank >= 65) {
                    b.kind = Some("video".into());
                }
                b.put("itemType", "videoRecording", 65);
            } else if value.eq_ignore_ascii_case("book") {
                b.put("itemType", "book", 65);
            }
        }
        if matches!(
            name.as_str(),
            "og:video:duration" | "video:duration" | "og:video:url" | "og:video:secure_url"
        ) && !value.is_empty()
        {
            let key = if name.ends_with("duration") {
                "duration"
            } else {
                "embedUrl"
            };
            if key == "embedUrl" && !super::discovery::resolve(page, &value).is_some() {
                continue;
            }
            b.properties
                .entry("mediaMetadata")
                .or_insert_with(|| json!({}))
                .as_object_mut()
                .unwrap()
                .entry(key)
                .or_insert(json!(value));
        }
        if matches!(
            name.as_str(),
            "book:author" | "video:director" | "video:actor"
        ) && !value.starts_with("http")
        {
            b.author(&value, 70);
        }
        if name == "video:release_date" || name == "og:video:release_date" {
            if value.starts_with("19") || value.starts_with("20") {
                b.put("date", value, 70);
            }
        }
    }
    // A video's or image's own picture, for the Save card; an article's social card is not.
    let media = matches!(b.kind.as_deref(), Some("video" | "image"))
        || b.fields.get("itemType").and_then(|(_, v)| v.as_str()).is_some_and(|t| ["videoRecording", "artwork", "podcast"].contains(&t));
    if let (true, Some(image)) = (media, image) {
        b.properties
            .entry("mediaMetadata")
            .or_insert_with(|| json!({}))
            .as_object_mut()
            .unwrap()
            .entry("thumbnailUrl")
            .or_insert(json!(image));
    }
}
