//! Shared, offline web metadata extraction. Input HTML is data, never executable code.
mod discovery;
mod identifiers;
mod json_ld;
mod microdata;
mod platforms;
mod tags;

use crate::{
    Result,
    html_dom::{Dom, ROOT},
    ingest::Candidate,
};
use serde::Serialize;
use serde_json::{Value, json};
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
        if value.is_null() || value.as_str().is_some_and(|s| s.trim().is_empty()) {
            return;
        }
        if self.fields.get(key).is_none_or(|(old, _)| rank < *old) {
            self.fields.insert(key.into(), (rank, value));
        }
    }
    fn author(&mut self, value: &str, rank: u8) {
        let value = clean(value);
        if value.is_empty() {
            return;
        }
        let list = self.authors.entry(rank).or_default();
        if !list.contains(&value) {
            list.push(value);
        }
    }
    fn finish(self) -> Candidate {
        let authors = self.authors.into_iter().next();
        let creators = self.creators.into_iter().next();
        let use_authors = authors
            .as_ref()
            .is_some_and(|(rank, _)| creators.as_ref().is_none_or(|(cr, _)| rank < cr));
        Candidate {
            kind: self.kind.or(Some("web".into())),
            properties: self.properties,
            creators: if use_authors {
                Vec::new()
            } else {
                creators.map(|(_, c)| c).unwrap_or_default()
            },
            fields: self.fields.into_iter().map(|(k, (_, v))| (k, v)).collect(),
            authors: if use_authors {
                authors.map(|(_, a)| a).unwrap_or_default()
            } else {
                Vec::new()
            },
            ..Default::default()
        }
    }
}
fn clean(value: &str) -> String {
    value.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Lower rank wins; ties keep document order. Bibliographic metadata outranks social cards.
pub fn extract(html: &str, url: &str) -> Result<Extracted> {
    if html.len() > MAX_HTML_BYTES {
        return Err("Web page HTML exceeds 8 MiB".into());
    }
    let page = discovery::page_url(url)?;
    let dom = Dom::parse(html);
    let mut b = Builder::default();
    b.put("itemType", "webpage", 100);
    b.put("url", url, 100);
    for id in dom.descendants(ROOT) {
        match dom.tag(id) {
            "title" => b.put("title", clean(&dom.text(id)), 90),
            "html" => {
                if let Some(lang) = dom.attr(id, "lang") {
                    b.put("language", lang, 80);
                }
            }
            "meta" => {
                let name = dom
                    .attr(id, "name")
                    .or_else(|| dom.attr(id, "property"))
                    .unwrap_or("")
                    .to_ascii_lowercase();
                let value = clean(dom.attr(id, "content").unwrap_or(""));
                tags::extract(&name, &value, &mut b);
            }
            _ => {}
        }
    }
    tags::finish(&mut b);
    json_ld::extract(&dom, &mut b);
    platforms::extract(&dom, &page, &mut b);
    let hints = discovery::extract(&dom, &page, &mut b);
    if let Some((_, Value::String(date))) = b.fields.get("date") {
        if let Some(year) = date
            .get(..4)
            .and_then(|y| y.parse::<u16>().ok())
            .filter(|y| (1000..=2999).contains(y))
        {
            b.put("year", json!(year), 50);
        }
    }
    identifiers::extract(&dom, url, &mut b);
    let mut candidate = b.finish();
    candidate.attachments = discovery::attachments(&hints);
    let identifiers = ["doi", "arxivId", "pmid", "pmcid", "isbn", "issn"]
        .into_iter()
        .filter_map(|k| {
            candidate
                .fields
                .get(k)
                .and_then(Value::as_str)
                .map(|v| (k.into(), v.into()))
        })
        .collect();
    Ok(Extracted {
        candidate,
        hints,
        identifiers,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn structured_types_and_graph_references() {
        for (ty, expected) in [
            ("NewsArticle", "newspaperArticle"),
            ("ReportageNewsArticle", "newspaperArticle"),
            ("BlogPosting", "blogPost"),
            ("Book", "book"),
            ("Chapter", "bookSection"),
            ("Thesis", "thesis"),
            ("Report", "report"),
            ("Dataset", "dataset"),
            ("SoftwareSourceCode", "computerProgram"),
            ("PodcastEpisode", "podcast"),
        ] {
            let html = format!(
                r#"<script type="application/ld+json">{{"@type":"{ty}","name":"Work","author":{{"name":"Jane Doe"}}}}</script>"#
            );
            let c = extract(&html, "https://e.org/work").unwrap().candidate;
            assert_eq!(c.fields["itemType"], expected);
            assert_eq!(c.creators[0].creator.literal.as_deref(), Some("Jane Doe"));
        }
        let html = r##"<script type="application/ld+json">{"@graph":[
            {"@type":"Organization","@id":"#publisher","name":"Publisher"},
            {"@type":"Person","@id":"#author","familyName":"Doe","givenName":"Jane"},
            {"@type":"Periodical","@id":"#journal","name":"Journal","issn":"1476-4687"},
            {"@type":"PublicationVolume","@id":"#volume","volumeNumber":8,"isPartOf":{"@id":"#journal"}},
            {"@type":"ScholarlyArticle","headline":"Work","author":{"@id":"#author"},"publisher":{"@id":"#publisher"},"isPartOf":{"@type":"PublicationIssue","issueNumber":2,"isPartOf":{"@id":"#volume"}},"pageStart":10,"pageEnd":19,"citation":{"@type":"ScholarlyArticle","name":"Wrong"}}
        ]}</script>"##;
        let c = extract(html, "https://e.org").unwrap().candidate;
        for (k, v) in [
            ("title", "Work"),
            ("publisher", "Publisher"),
            ("containerTitle", "Journal"),
            ("volume", "8"),
            ("issue", "2"),
            ("pages", "10–19"),
            ("issn", "1476-4687"),
        ] {
            assert_eq!(c.fields[k], v);
        }
        assert_eq!(c.creators[0].creator.family.as_deref(), Some("Doe"));
    }
    #[test]
    fn microdata_scopes_and_partial_media_records() {
        let html = r#"<article itemscope itemtype="https://schema.org/ScholarlyArticle"><h1 itemprop="headline">Work</h1><span itemprop="author" itemscope itemtype="https://schema.org/Person"><span itemprop="givenName">Jane</span><span itemprop="familyName">Doe</span></span><time itemprop="datePublished" datetime="2024-02-01">February</time><aside itemscope itemtype="https://schema.org/Person"><span itemprop="name">Not the author</span></aside></article>"#;
        let c = extract(html, "https://e.org").unwrap().candidate;
        assert_eq!(c.fields["title"], "Work");
        assert_eq!(c.fields["itemType"], "journalArticle");
        assert_eq!(c.fields["date"], "2024-02-01");
        assert_eq!(c.creators.len(), 1);
        assert_eq!(c.creators[0].creator.family.as_deref(), Some("Doe"));
        let html = r#"<script type="application/ld+json">[{"@type":"VideoObject","@id":"https://video.test/one","name":"Work","uploadDate":"2024-01-01"},{"@type":"VideoObject","@id":"https://video.test/one","author":"Creator","duration":"PT1120S"},{"@type":"VideoObject","@id":"https://video.test/two","author":"Wrong"}]</script>"#;
        let c = extract(html, "https://video.test/one").unwrap().candidate;
        assert_eq!(c.creators.len(), 1);
        assert_eq!(c.creators[0].creator.literal.as_deref(), Some("Creator"));
        assert_eq!(c.properties["mediaMetadata"]["duration"], "PT1120S");
        let c=extract("<meta property=og:type content=video.other><meta property=og:title content=Film><meta property=og:video:duration content=1202>","https://www.ted.com/talks/film").unwrap().candidate;
        assert_eq!(c.kind.as_deref(), Some("video"));
        assert_eq!(c.fields["itemType"], "videoRecording");
        assert_eq!(c.fields["containerTitle"], "TED");
        assert_eq!(
            extract("", "https://github.com/pytorch/pytorch")
                .unwrap()
                .candidate
                .fields["itemType"],
            "computerProgram"
        );
        assert!(
            !extract("", "https://github.com.evil.test/pytorch/pytorch")
                .unwrap()
                .candidate
                .fields
                .contains_key("title")
        );
    }
    #[test]
    fn structured_corpus_types_and_creators() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../apps/key-office/extensions/key-browser/test/corpus/fixtures");
        for name in [
            "jstor-article",
            "medium-post",
            "news-apnews",
            "news-bbc",
            "news-guardian",
            "news-lemonde",
            "news-scientificamerican",
            "news-spiegel",
            "news-washingtonpost",
            "news-wired",
            "springer-book",
            "ted-talk",
            "vimeo-video",
            "youtube-video",
            "github-repo",
            "arxiv-abs",
            "biorxiv-preprint",
        ] {
            let expected: Value = serde_json::from_str(
                &std::fs::read_to_string(root.join(format!("{name}.expected.json"))).unwrap(),
            )
            .unwrap();
            let c = extract(
                &std::fs::read_to_string(root.join(format!("{name}.html"))).unwrap(),
                expected["url"].as_str().unwrap(),
            )
            .unwrap()
            .candidate;
            assert_eq!(
                c.fields["itemType"], expected["expected"]["fields"]["itemType"],
                "{name}"
            );
            let authors: Vec<String> = if !c.authors.is_empty() {
                c.authors
            } else {
                c.creators
                    .iter()
                    .map(|a| a.creator.literal.clone().unwrap_or_default())
                    .collect()
            };
            assert_eq!(json!(authors), expected["expected"]["authors"], "{name}");
        }
    }
    #[test]
    fn publisher_vocabularies() {
        for html in [
            "<meta name='PRISM.publicationName' content='Journal'><meta name='prism:volume' content='8'><meta name='PRISM.number' content='2'><meta name='prism.startingPage' content='10'><meta name='prism.endingPage' content='19'><meta name='PRISM.doi' content='doi:10.1234/ABC'>",
            "<meta name='bepress_citation_journal_title' content='Journal'><meta name='bepress_citation_volume' content='8'><meta name='bepress_citation_issue' content='2'><meta name='bepress_citation_firstpage' content='10'><meta name='bepress_citation_lastpage' content='19'><meta name='bepress_citation_doi' content='10.1234/ABC'>",
            "<meta name='eprints.publication' content='Journal'><meta name='eprints.volume' content='8'><meta name='eprints.number' content='2'><meta name='eprints.pagerange' content='10–19'><meta name='eprints.id_number' content='10.1234/ABC'>",
        ] {
            let c = extract(html, "https://e.org/work").unwrap().candidate;
            for (key, expected) in [
                ("containerTitle", "Journal"),
                ("volume", "8"),
                ("issue", "2"),
                ("pages", "10–19"),
                ("doi", "10.1234/abc"),
            ] {
                assert_eq!(c.fields[key], expected, "{key}: {html}");
            }
        }
        let c = extract("<meta name='DC:Title' content='Title'><meta name='dc.title.subtitle' content='Subtitle'><meta name='DCTERMS:issued' content='2024-02-01'><meta name='DC:creator' content='Jane Doe'><meta name='citation_author_institution' content='University'><meta name='citation_conference_title' content='Conference'><meta name='citation_journal_title' content='Journal'>", "https://e.org").unwrap().candidate;
        assert_eq!(c.fields["title"], "Title: Subtitle");
        assert_eq!(c.fields["date"], "2024-02-01");
        assert_eq!(c.fields["itemType"], "conferencePaper");
        assert_eq!(c.authors, ["Jane Doe"]);
        assert_eq!(c.properties["authorInstitutions"][0], "University");
        for (tag, ty) in [
            ("citation_isbn", "book"),
            ("citation_book_title", "bookSection"),
            ("citation_dissertation_institution", "thesis"),
            ("citation_technical_report_institution", "report"),
        ] {
            let c = extract(
                &format!("<meta name='{tag}' content='9780262033848'>"),
                "https://e.org",
            )
            .unwrap()
            .candidate;
            assert_eq!(c.fields["itemType"], ty);
        }
        let c = extract("<meta name=citation_title content='Highwire'><meta name=DC.Title content='DC'><meta property=og:title content='Social'><meta name=dc.contributor content='Contributor'><meta name=dc.creator content='Creator'>", "https://e.org").unwrap().candidate;
        assert_eq!(c.fields["title"], "Highwire");
        assert_eq!(c.authors, ["Creator"]);
    }
    #[test]
    fn extended_identifiers() {
        let e = extract("<p>PMCID: PMC1182327; ISSN: 1476-4687</p><a href='https://doi.org/10.1234/ABC'>Article</a><section id=references><p>PMCID: PMC9999999</p><a href='https://doi.org/10.9999/wrong'>Reference</a></section>", "https://e.org").unwrap();
        assert_eq!(e.identifiers["pmcid"], "PMC1182327");
        assert_eq!(e.identifiers["issn"], "1476-4687");
        assert_eq!(e.identifiers["doi"], "10.1234/abc");
        let e = extract("<meta name=citation_pmcid content='PMC1182327'><meta name=prism.issn content='14764687'><meta name=citation_isbn content='978-0-262-03384-8'>", "https://arxiv.org/html/1706.03762v7").unwrap();
        assert_eq!(e.identifiers["arxivId"], "1706.03762");
        assert_eq!(e.identifiers["pmcid"], "PMC1182327");
        assert_eq!(e.identifiers["issn"], "1476-4687");
        assert_eq!(e.identifiers["isbn"], "9780262033848");
        for invalid in ["1234-5678", "éééé", "1476468Z"] {
            assert!(
                !extract(
                    &format!("<meta name=citation_issn content='{invalid}'>"),
                    "https://e.org"
                )
                .unwrap()
                .identifiers
                .contains_key("issn")
            );
        }
        assert_eq!(
            extract(
                "<title>Just a moment...</title>",
                "https://doi.org/10.1016/S0140-6736(20)30183-5"
            )
            .unwrap()
            .identifiers["doi"],
            "10.1016/s0140-6736(20)30183-5"
        );
    }
    #[test]
    fn identifiers() {
        let e = extract("<main><p>doi:10.1234/ABC</p><p>arXiv:2401.12345v2</p><p>PMID: 001234</p><p>ISBN: 978-0-262-03384-8</p><section id=references>doi:10.9999/wrong</section></main><script>doi:10.2222/script</script>", "https://e.org/article").unwrap();
        assert_eq!(e.identifiers["doi"], "10.1234/abc");
        assert_eq!(e.identifiers["arxivId"], "2401.12345");
        assert_eq!(e.identifiers["pmid"], "1234");
        assert_eq!(e.identifiers["isbn"], "9780262033848");
        let e = extract(
            "<meta name=citation_doi content='10.5555/explicit'><p>doi:10.1234/other</p>",
            "https://e.org/article",
        )
        .unwrap();
        assert_eq!(e.identifiers["doi"], "10.5555/explicit");
        assert!(
            extract("<p>doi:10.1234/one doi:10.1234/two</p>", "https://e.org")
                .unwrap()
                .identifiers
                .is_empty()
        );
        assert_eq!(
            extract("", "https://arxiv.org/abs/2401.12345v2")
                .unwrap()
                .identifiers["arxivId"],
            "2401.12345"
        );
        assert_eq!(
            extract("", "https://pubmed.ncbi.nlm.nih.gov/12345/")
                .unwrap()
                .identifiers["pmid"],
            "12345"
        );
    }
    #[test]
    fn ingest() {
        use crate::{BatchEdit, Store, ingest::IngestRequest};
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let request = || {
            IngestRequest { candidate: extract("<meta name=citation_title content='Article'><meta name=citation_doi content='10.1234/article'>", "https://e.org/article").unwrap().candidate, origin: json!({"kind":"web-clip"}), ..Default::default() }
        };
        let first = store.ingest(&request()).unwrap();
        let id = first.source_id.unwrap();
        store
            .edit_sources(
                std::slice::from_ref(&id),
                &BatchEdit {
                    patch: json!({"title":"Edited title"}).as_object().unwrap().clone(),
                    by_hand: true,
                    ..Default::default()
                },
                None,
            )
            .unwrap();
        let second = store.ingest(&request()).unwrap();
        assert!(second.existed);
        assert_eq!(second.source_id.as_deref(), Some(id.as_str()));
        assert_eq!(store.source(&id).unwrap().unwrap().title(), "Edited title");
        assert!(
            second
                .conflicts
                .iter()
                .any(|c| c.field == "title" && c.edited)
        );
        assert_eq!(store.source_origins(&id).unwrap().records.len(), 2);
    }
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
        assert_eq!(
            result.candidate.fields["url"],
            "https://example.org/article/1"
        );
        assert_eq!(result.candidate.authors, ["Doe, Jane"]);
        assert_eq!(result.candidate.fields["year"], 2021);
        assert_eq!(result.hints.len(), 3);
        assert_eq!(result.hints[2].kind, "unapi-server");
        assert_eq!(
            result.candidate.attachments[0].url.as_deref(),
            Some("https://example.org/journal/1.pdf")
        );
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
        assert_eq!(
            c.creators[1].creator.literal.as_deref(),
            Some("Research Lab")
        );
        assert_eq!(c.creators[2].creator.literal.as_deref(), Some("Alex Smith"));
        let highwire = extract(
            &format!("{html}<meta name=citation_author content='Other Author'>"),
            "https://e.org",
        )
        .unwrap()
        .candidate;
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
          <meta name=citation_journal_title content='Journal'><meta name=citation_volume content='9'><meta name=citation_firstpage content='10'><meta name=citation_lastpage content='18'>
          <meta name=dc.description content=' An  abstract '><script>not executed</script>"#, "https://example.org/p").unwrap();
        let c = result.candidate;
        assert_eq!(c.kind.as_deref(), Some("web"));
        assert_eq!(c.fields["title"], "Research & evidence");
        assert_eq!(c.fields["doi"], "10.1234/abc");
        assert_eq!(c.fields["year"], 2024);
        assert_eq!(c.fields["volume"], "9");
        assert_eq!(c.fields["itemType"], "journalArticle");
        assert_eq!(c.fields["pages"], "10–18");
        assert_eq!(c.fields["abstract"], "An abstract");
        assert_eq!(c.fields["language"], "fr");
        assert_eq!(c.authors, ["Doe, Jane", "John Smith"]);
        assert_eq!(
            extract("<title>Fallback &lt;title&gt;</title>", "https://e.org")
                .unwrap()
                .candidate
                .fields["title"],
            "Fallback <title>"
        );
        assert!(extract(&"x".repeat(MAX_HTML_BYTES + 1), "https://e.org").is_err());
    }
}
