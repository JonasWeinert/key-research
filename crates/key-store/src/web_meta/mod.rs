//! Shared, offline web metadata extraction. Input HTML is data, never executable code.
mod json_ld;
mod discovery;

use crate::{html_dom::{Dom, ROOT}, ingest::Candidate, Result};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::BTreeMap;

pub const MAX_HTML_BYTES: usize = 8 * 1024 * 1024;

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Extracted {
    pub candidate: Candidate,
    pub hints: Vec<Hint>,
    pub identifiers: BTreeMap<String, String>,
}
#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Hint {
    pub kind: String,
    pub url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub media_type: Option<String>,
}

#[derive(Default)]
struct Builder {
    fields: BTreeMap<String, (u8, Value)>,
    authors: BTreeMap<u8, Vec<String>>,
    creators: BTreeMap<u8, Vec<crate::ingest::CandidateCreator>>,
    properties: serde_json::Map<String, Value>,
    kind: Option<String>,
}
impl Builder {
    fn put(&mut self, key: &str, value: impl Into<Value>, rank: u8) {
        let value = value.into();
        if value.is_null() || value.as_str().is_some_and(|s| s.trim().is_empty()) { return; }
        if self.fields.get(key).is_none_or(|(old, _)| rank < *old) {
            self.fields.insert(key.into(), (rank, value));
        }
    }
    fn author(&mut self, value: &str, rank: u8) {
        let value = clean(value);
        if value.is_empty() { return; }
        let list = self.authors.entry(rank).or_default();
        if !list.contains(&value) { list.push(value); }
    }
    fn finish(self) -> Candidate {
        let authors = self.authors.into_iter().next();
        let creators = self.creators.into_iter().next();
        let use_authors = authors.as_ref().is_some_and(|(rank, _)| creators.as_ref().is_none_or(|(cr, _)| rank < cr));
        Candidate {
            kind: self.kind.or(Some("web".into())),
            properties: self.properties,
            creators: if use_authors { Vec::new() } else { creators.map(|(_, c)| c).unwrap_or_default() },
            fields: self.fields.into_iter().map(|(k, (_, v))| (k, v)).collect(),
            authors: if use_authors { authors.map(|(_, a)| a).unwrap_or_default() } else { Vec::new() },
            ..Default::default()
        }
    }
}
fn clean(value: &str) -> String { value.split_whitespace().collect::<Vec<_>>().join(" ") }

/// Lower rank wins; ties keep document order. Bibliographic metadata outranks social cards.
pub fn extract(html: &str, url: &str) -> Result<Extracted> {
    if html.len() > MAX_HTML_BYTES { return Err("Web page HTML exceeds 8 MiB".into()); }
    let page = discovery::page_url(url)?;
    let dom = Dom::parse(html);
    let mut b = Builder::default();
    b.put("itemType", "webpage", 100);
    b.put("url", url, 100);
    for id in dom.descendants(ROOT) {
        match dom.tag(id) {
            "title" => b.put("title", clean(&dom.text(id)), 90),
            "html" => if let Some(lang) = dom.attr(id, "lang") { b.put("language", lang, 80); },
            "meta" => {
                let name = dom.attr(id, "name").or_else(|| dom.attr(id, "property")).unwrap_or("").to_ascii_lowercase();
                let value = clean(dom.attr(id, "content").unwrap_or(""));
                let (key, rank) = match name.as_str() {
                    "citation_title" => ("title", 10),
                    "citation_author" | "dc.creator" | "dcterms.creator" | "author" | "article:author" => {
                        b.author(&value, match name.as_str() { "citation_author" => 10, "dc.creator" | "dcterms.creator" => 20, "author" => 60, _ => 70 });
                        continue;
                    }
                    "citation_doi" => ("doi", 10),
                    "citation_pmid" => ("pmid", 10),
                    "citation_arxiv_id" => ("arxivId", 10),
                    "citation_isbn" => ("isbn", 10),
                    "citation_issn" => ("issn", 10),
                    "citation_journal_title" | "citation_conference_title" => ("containerTitle", 10),
                    "citation_publication_date" | "citation_date" => ("date", 10),
                    "citation_volume" => ("volume", 10),
                    "citation_issue" => ("issue", 10),
                    "citation_firstpage" => ("pages", 10),
                    "citation_publisher" => ("publisher", 10),
                    "citation_language" => ("language", 10),
                    "citation_abstract" => ("abstract", 10),
                    "dc.title" | "dcterms.title" => ("title", 20),
                    "dc.date" | "dcterms.date" | "dcterms.issued" => ("date", 20),
                    "dc.publisher" | "dcterms.publisher" => ("publisher", 20),
                    "dc.description" | "dcterms.abstract" | "dcterms.description" => ("abstract", 20),
                    "dc.language" | "dcterms.language" => ("language", 20),
                    "dc.rights" | "dcterms.rights" => ("rights", 20),
                    "dc.identifier" | "dcterms.identifier" => {
                        if let Some(doi) = crate::normalize::doi(&value) { b.put("doi", doi, 20); }
                        continue;
                    }
                    "og:title" | "twitter:title" => ("title", 70),
                    "og:description" | "twitter:description" => ("abstract", 70),
                    "og:site_name" => ("containerTitle", 70),
                    "article:published_time" => ("date", 70),
                    "description" => ("abstract", 80),
                    _ => continue,
                };
                if key == "doi" {
                    if let Some(doi) = crate::normalize::doi(&value) { b.put(key, doi, rank); }
                } else { b.put(key, value, rank); }
            }
            _ => {}
        }
    }
    json_ld::extract(&dom, &mut b);
    let hints = discovery::extract(&dom, &page, &mut b);
    if let Some((_, Value::String(date))) = b.fields.get("date") {
        if let Some(year) = date.get(..4).and_then(|y| y.parse::<u16>().ok()).filter(|y| (1000..=2999).contains(y)) {
            b.put("year", json!(year), 50);
        }
    }
    let mut candidate = b.finish();
    candidate.attachments = discovery::attachments(&hints);
    Ok(Extracted { candidate, hints, ..Default::default() })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn discovery() {
        let html = r#"<base href='/journal/'>
          <span class='Z3988' title='ctx_ver=Z39.88-2004&amp;rft.atitle=COinS+Article&amp;rft.jtitle=Journal&amp;rft.aulast=Doe&amp;rft.aufirst=Jane&amp;rft_id=info%3Adoi%2F10.1234%2Fxyz&amp;rft.date=2021-03-01'></span>
          <link rel='CANONICAL' href='../article/1'><link rel=alternate type=application/pdf href='1.pdf'>
          <meta name=citation_pdf_url content='1.pdf'>
          <link rel=unapi-server href='/unapi'><abbr class=unapi-id title='work:1'></abbr>
          <link rel=alternate href='javascript:alert(1)'><link rel=alternate href='file:///tmp/x'>
          <link rel=alternate href='https://user:pass@evil.org/x'>"#;
        let result = extract(html, "https://example.org/original").unwrap();
        assert_eq!(result.candidate.fields["title"], "COinS Article");
        assert_eq!(result.candidate.fields["doi"], "10.1234/xyz");
        assert_eq!(result.candidate.fields["url"], "https://example.org/article/1");
        assert_eq!(result.candidate.authors, ["Doe, Jane"]);
        assert_eq!(result.candidate.fields["year"], 2021);
        assert_eq!(result.hints.len(), 3);
        assert_eq!(result.hints[2].kind, "unapi-server");
        assert_eq!(result.candidate.attachments[0].url.as_deref(), Some("https://example.org/journal/1.pdf"));
        assert_eq!(result.candidate.properties["unapiIds"][0], "work:1");
        assert!(extract("", "file:///tmp/test").is_err());
        assert!(extract("", "https://user:secret@example.org").is_err());
    }
    #[test]
    fn json_ld() {
        let html = r#"<meta name=citation_title content='Explicit title'>
        <script type=application/ld+json>{malformed}</script>
        <script type=application/ld+json>{"@graph":[
          {"@type":"WebPage","name":"Wrapper"},
          {"@type":"ImageObject","name":"Logo"},
          {"@type":"ScholarlyArticle","headline":"Graph article","datePublished":"2023-02-01",
           "author":[{"@type":"Person","familyName":"Doe","givenName":"Jane"},
                     {"@type":"Organization","name":"Research Lab"},"Alex Smith"],
           "publisher":{"name":"Publisher"},"identifier":{"@type":"PropertyValue","propertyID":"doi","value":"10.5555/XYZ"},
           "citation":{"@type":"ScholarlyArticle","name":"Unrelated"}}
        ]}</script>"#;
        let c = extract(html, "https://e.org/article").unwrap().candidate;
        assert_eq!(c.fields["title"], "Explicit title");
        assert_eq!(c.fields["doi"], "10.5555/xyz");
        assert_eq!(c.fields["itemType"], "journalArticle");
        assert_eq!(c.fields["year"], 2023);
        assert_eq!(c.creators.len(), 3);
        assert_eq!(c.creators[0].creator.family.as_deref(), Some("Doe"));
        assert_eq!(c.creators[1].creator.literal.as_deref(), Some("Research Lab"));
        assert_eq!(c.creators[2].creator.literal.as_deref(), Some("Alex Smith"));
        let highwire = extract(&format!("{html}<meta name=citation_author content='Other Author'>"), "https://e.org").unwrap().candidate;
        assert!(highwire.creators.is_empty());
        assert_eq!(highwire.authors, ["Other Author"]);
        for (kind, ty) in [("image", "ImageObject"), ("video", "VideoObject")] {
            let c = extract(&format!(r#"<script type='application/ld+json'>[{{"@type":"{ty}","name":"Media","contentUrl":"https://e.org/file","duration":"PT2M","transcript":"Speech"}}]</script>"#), "https://e.org").unwrap().candidate;
            assert_eq!(c.kind.as_deref(), Some(kind));
            assert_eq!(c.properties["mediaMetadata"]["transcript"], "Speech");
        }
        assert!(!extract(r#"<script type=application/ld+json>{"@type":"BreadcrumbList","name":"Wrong"}</script>"#, "https://e.org").unwrap().candidate.fields.contains_key("title"));
    }
    #[test]
    fn meta_tags() {
        let result = extract(r#"<HTML lang="fr"><title>Browser title</title>
          <meta property='og:title' content='Social title'><meta name='DC.Title' content='DC title'>
          <meta NAME='citation_title' content='Research &amp; evidence'>
          <meta name=citation_author content='Doe, Jane'><meta name=citation_author content='Doe, Jane'>
          <meta name=citation_author content='John Smith'><meta name=author content='Wrong fallback'>
          <meta name=citation_doi content='https://doi.org/10.1234/ABC'>
          <meta name=citation_publication_date content='2024-02-03'>
          <meta name=citation_journal_title content='Journal'><meta name=citation_volume content='9'>
          <meta name=dc.description content=' An  abstract '><script>not executed</script>"#, "https://example.org/p").unwrap();
        let c = result.candidate;
        assert_eq!(c.kind.as_deref(), Some("web"));
        assert_eq!(c.fields["title"], "Research & evidence");
        assert_eq!(c.fields["doi"], "10.1234/abc");
        assert_eq!(c.fields["year"], 2024);
        assert_eq!(c.fields["volume"], "9");
        assert_eq!(c.fields["abstract"], "An abstract");
        assert_eq!(c.fields["language"], "fr");
        assert_eq!(c.authors, ["Doe, Jane", "John Smith"]);
        assert_eq!(extract("<title>Fallback &lt;title&gt;</title>", "https://e.org").unwrap().candidate.fields["title"], "Fallback <title>");
        assert!(extract(&"x".repeat(MAX_HTML_BYTES + 1), "https://e.org").is_err());
    }
}
