//! Shared import of fetched bytes and clipped HTML. Networking belongs to the host.
use crate::{
    Result, Source, Store, e,
    html_dom::{Dom, ROOT},
    ingest::{Candidate, IngestRequest},
};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::fs;
pub struct Resource {
    pub url: String,
    pub mime: String,
    pub bytes: Vec<u8>,
}
fn escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}
/// An inert, offline readable copy. Keep structure and safe links; no page CSS, scripts or requests.
pub fn readable_snapshot(html: &str, url: &str, title: &str) -> Result<String> {
    snapshot(html, url, title, false)
}

/// How a page was kept as a source's full text: its article alone, or the whole page.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PageMode {
    Article,
    Page,
}

/// Whether the page carries the whole article (not just its abstract or a landing page): the
/// readable part (article, else main) is long and divided into sections, or says it is the
/// full text (`citation_fulltext_html_url` naming this page, or a References section).
pub fn has_full_article(html: &str, url: &str) -> bool {
    let dom = Dom::parse(html);
    let nodes = dom.descendants(ROOT);
    let Some(root) = nodes.iter().copied().find(|&n| dom.tag(n) == "article").or_else(|| nodes.iter().copied().find(|&n| dom.tag(n) == "main")) else {
        return false;
    };
    let words = dom
        .text_without(root, &|n| matches!(dom.tag(n), "script" | "style" | "nav" | "footer" | "aside" | "noscript" | "template"))
        .split_whitespace()
        .count();
    let inside = dom.descendants(root);
    let headings: Vec<String> = inside.iter().copied().filter(|&n| matches!(dom.tag(n), "h2" | "h3")).map(|n| dom.text(n).trim().to_lowercase()).collect();
    let sectioned = headings.len() >= 3;
    let references = headings.iter().any(|h| matches!(h.as_str(), "references" | "bibliography" | "literature cited" | "works cited" | "references and notes"));
    let bare = |u: &str| u.split(['#', '?']).next().unwrap_or("").trim_end_matches('/').to_string();
    let says_full = nodes.iter().any(|&n| {
        dom.tag(n) == "meta" && dom.attr(n, "name").is_some_and(|v| v.eq_ignore_ascii_case("citation_fulltext_html_url")) && dom.attr(n, "content").is_some_and(|c| bare(c) == bare(url))
    });
    words >= 1500 && (sectioned || references) || (words >= 800 && (says_full || references))
}

/// The page as a source's full text: its readable article when the page has the whole
/// article, else the whole page (body), both inert and offline.
pub fn page_full_text(html: &str, url: &str, title: &str) -> Result<(String, PageMode)> {
    if has_full_article(html, url) {
        Ok((snapshot(html, url, title, false)?, PageMode::Article))
    } else {
        Ok((snapshot(html, url, title, true)?, PageMode::Page))
    }
}

fn snapshot(html: &str, url: &str, title: &str, whole: bool) -> Result<String> {
    if html.len() > crate::web_meta::MAX_HTML_BYTES {
        return Err("Page exceeds 8 MiB".into());
    }
    let base = super::import::public_url(url)?;
    let dom = Dom::parse(html);
    let nodes = dom.descendants(ROOT);
    let body = nodes.iter().copied().find(|&n| dom.tag(n) == "body");
    let root = if whole {
        body.unwrap_or(ROOT)
    } else {
        nodes
            .iter()
            .copied()
            .find(|&n| dom.tag(n) == "article")
            .or_else(|| nodes.iter().copied().find(|&n| dom.tag(n) == "main"))
            .or(body)
            .unwrap_or(ROOT)
    };
    let mut body = String::new();
    let mut stack = vec![(root, false)];
    while let Some((id, close)) = stack.pop() {
        let node = &dom.nodes[id];
        if node.tag.is_empty() {
            body.push_str(&escape(&node.text));
            continue;
        }
        if matches!(
            node.tag.as_str(),
            "head"
                | "script"
                | "style"
                | "iframe"
                | "object"
                | "embed"
                | "form"
                | "nav"
                | "footer"
                | "template"
                | "noscript"
                | "svg"
        ) {
            continue;
        }
        let allowed = matches!(
            node.tag.as_str(),
            "article"
                | "main"
                | "section"
                | "div"
                | "p"
                | "h1"
                | "h2"
                | "h3"
                | "h4"
                | "h5"
                | "h6"
                | "blockquote"
                | "ul"
                | "ol"
                | "li"
                | "pre"
                | "code"
                | "em"
                | "strong"
                | "b"
                | "i"
                | "table"
                | "thead"
                | "tbody"
                | "tr"
                | "td"
                | "th"
                | "caption"
                | "a"
                | "br"
                | "hr"
        );
        if close {
            if allowed && !matches!(node.tag.as_str(), "br" | "hr") {
                body.push_str(&format!("</{}>", node.tag));
            }
            continue;
        }
        if allowed {
            body.push('<');
            body.push_str(&node.tag);
            if node.tag == "a" {
                if let Some(href) =
                    dom.attr(id, "href")
                        .and_then(|s| base.join(s).ok())
                        .filter(|u| {
                            matches!(u.scheme(), "http" | "https")
                                && u.username().is_empty()
                                && u.password().is_none()
                        })
                {
                    body.push_str(&format!(" href=\"{}\"", escape(href.as_str())));
                }
            }
            body.push('>');
        }
        if node.tag == "img" {
            if let Some(alt) = dom.attr(id, "alt") {
                body.push_str(&escape(alt));
            }
        }
        stack.push((id, true));
        stack.extend(node.children.iter().rev().map(|&n| (n, false)));
    }
    Ok(format!(
        "<!doctype html><html><head><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; form-action 'none'\"><meta name=\"key-snapshot\" content=\"{}\"><title>{}</title><style>body{{max-width:72ch;margin:3rem auto;padding:0 1.5rem;font:18px/1.6 Georgia,serif}}pre{{white-space:pre-wrap}}table{{border-collapse:collapse}}td,th{{padding:.5em}}a{{overflow-wrap:anywhere}}</style></head><body>{body}</body></html>",
        escape(&json!({"url":url,"capturedAt":crate::now_ms(),"readBy":"Key"}).to_string()),
        escape(title)
    ))
}
impl Store {
    pub fn import_web_html(&self, url: &str, html: &str) -> Result<Source> {
        let mut extracted = crate::web_meta::extract(html, url)?;
        extracted.candidate.kind = Some("web".into());
        let title = extracted
            .candidate
            .fields
            .get("title")
            .and_then(|v| v.as_str())
            .unwrap_or(url);
        let snapshot = readable_snapshot(html, url, title)?;
        let hash = format!("{:x}", Sha256::digest(snapshot.as_bytes()));
        let directory = self.root().join("files/web");
        fs::create_dir_all(&directory).map_err(e)?;
        let path = directory.join(format!("{hash}.html"));
        fs::write(&path, &snapshot).map_err(e)?;
        let source = self
            .ingest(&IngestRequest {
                candidate: extracted.candidate,
                origin: json!({"kind":"web-clip","url":url}),
                ..Default::default()
            })?
            .source
            .ok_or("No imported source")?;
        if source.file_path().is_some() && source.kind != "web" {
            self.add_other_full_text(
                &source.id,
                &hash,
                &path.to_string_lossy(),
                Some("text/html"),
                Some(snapshot.len() as i64),
            )?;
        } else {
            self.update_source(&source.id,json!({"kind":"web","filePath":path.to_string_lossy(),"fileHash":hash,"mime":"text/html","fileSize":snapshot.len(),"properties":{"webSnapshot":{"url":url,"capturedAt":crate::now_ms()}}}).as_object().unwrap())?;
            self.set_index_status(&source.id, "pending", None, 0, 0)?;
        }
        self.source(&source.id)?
            .ok_or_else(|| "Imported source disappeared".into())
    }
    pub fn import_url_resource(
        &self,
        url: &str,
        title: Option<&str>,
        resource: Resource,
    ) -> Result<Source> {
        super::import::public_url(url)?;
        super::import::public_url(&resource.url)?;
        let mime = resource.mime.split(';').next().unwrap_or("").trim();
        if matches!(mime, "text/html" | "application/xhtml+xml") {
            let html =
                std::str::from_utf8(&resource.bytes).map_err(|_| "Page is not UTF-8 HTML")?;
            return self.import_web_html(&resource.url, html);
        }
        if !mime.starts_with("image/")
            || resource.bytes.len() as u64 > super::import::MAX_IMAGE_BYTES
        {
            return Err("Expected HTML or a supported image under 100 MiB".into());
        }
        if !super::import::format(&resource.bytes).is_some_and(|(kind, _, _)| kind == "image") {
            return Err("Downloaded content is not a supported image".into());
        }
        let temp = self.root().join(format!("media-{}.tmp", crate::new_id()));
        fs::write(&temp, &resource.bytes).map_err(e)?;
        let copied = self.import_media_file(&temp, title, json!({"kind":"image-url","url":url}));
        let _ = fs::remove_file(&temp);
        let copied = copied?;
        if copied.kind != "image" {
            return Err("Downloaded content is not an image".into());
        }
        let candidate: Candidate = serde_json::from_value(
            json!({"kind":"image","itemType":"artwork","title":title.unwrap_or(url),"url":url}),
        )
        .map_err(e)?;
        let source = self
            .ingest(&IngestRequest {
                candidate,
                origin: json!({"kind":"image-url","url":url}),
                ..Default::default()
            })?
            .source
            .ok_or("No imported image")?;
        if source.id != copied.id {
            if source.file_path().is_none() {
                self.adopt_file(&source.id, &copied.id)?;
            } else {
                self.add_other_full_text(
                    &source.id,
                    copied.file_hash().unwrap(),
                    &copied.file_path().unwrap().to_string_lossy(),
                    copied.field("mime"),
                    copied.fields.get("fileSize").and_then(|v| v.as_i64()),
                )?;
                self.delete(&[copied.id])?;
            }
        }
        self.set_index_status(&source.id, "ready", None, 0, 0)?;
        self.source(&source.id)?
            .ok_or_else(|| "Imported image disappeared".into())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn snapshot_and_ingest() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let html = "<html><head><meta name=citation_title content=Article><meta name=citation_doi content=10.1234/article></head><body><nav>Menu</nav><article><h1>Article</h1><p onclick='bad()'>Readable <b>text</b><script>bad()</script><a href='javascript:bad()'>Unsafe</a><a href='/safe'>Safe</a></p></article></body></html>";
        let s = store
            .import_web_html("https://example.org/article", html)
            .unwrap();
        assert_eq!(s.field("doi"), Some("10.1234/article"));
        let saved = fs::read_to_string(s.file_path().unwrap()).unwrap();
        assert!(saved.contains("Readable <b>text</b>"));
        assert!(saved.contains("https://example.org/safe"));
        for bad in ["onclick", "bad()", "<script", "Menu"] {
            assert!(!saved.contains(bad), "{bad}");
        }
        assert_eq!(
            store
                .import_web_html("https://example.org/article", html)
                .unwrap()
                .id,
            s.id
        );
    }
    #[test]
    fn a_full_article_keeps_its_article_and_a_landing_page_keeps_the_whole_page() {
        let section = |h: &str| format!("<h2>{h}</h2><p>{}</p>", "evidence ".repeat(400));
        let full = format!("<html><body><header>Journal header</header><nav>Menu</nav><article><h1>Work</h1>{}{}{}<h2>References</h2><ol><li>Ref</li></ol></article><aside>Related articles</aside></body></html>", section("Introduction"), section("Methods"), section("Results"));
        assert!(has_full_article(&full, "https://e.org/a"));
        let (text, mode) = page_full_text(&full, "https://e.org/a", "Work").unwrap();
        assert_eq!(mode, PageMode::Article);
        assert!(text.contains("Methods") && !text.contains("Related articles") && !text.contains("Journal header"));
        let landing = "<html><body><header>Journal header</header><main><h1>Work</h1><section class=abstract><h2>Abstract</h2><p>What it found.</p></section><a href='/pdf'>Download PDF</a></main><aside>Related articles</aside></body></html>";
        assert!(!has_full_article(landing, "https://e.org/a"));
        let (text, mode) = page_full_text(landing, "https://e.org/a", "Work").unwrap();
        assert_eq!(mode, PageMode::Page);
        assert!(text.contains("Journal header") && text.contains("Related articles") && text.contains("What it found."));
        // A page that names itself as the full text needs less to count.
        let declared = format!("<meta name=citation_fulltext_html_url content='https://e.org/a/'><article><p>{}</p></article>", "word ".repeat(900));
        assert!(has_full_article(&declared, "https://e.org/a"));
        assert!(!has_full_article(&declared, "https://e.org/other"));
    }
    #[test]
    fn copies_remote_image() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let resource = || Resource {
            url: "https://e.org/image.png".into(),
            mime: "image/png".into(),
            bytes: b"\x89PNG\r\n\x1a\nfixture".to_vec(),
        };
        let image = store
            .import_url_resource("https://e.org/image.png", Some("Image"), resource())
            .unwrap();
        assert_eq!(image.kind, "image");
        assert!(image.file_path().unwrap().is_file());
        assert_eq!(
            store
                .import_url_resource("https://e.org/image.png", Some("Image"), resource())
                .unwrap()
                .id,
            image.id
        );
        assert_eq!(
            store
                .list_sources(&crate::ListQuery::default())
                .unwrap()
                .total,
            1
        );
    }
}
