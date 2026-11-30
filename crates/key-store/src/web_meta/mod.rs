//! Shared, offline web metadata extraction. Input HTML is data, never executable code.
mod dates;
mod discovery;
pub mod extractors;
mod heuristics;
mod identifiers;
mod json_ld;
mod microdata;
mod names;
mod platforms;
pub mod preview;
pub mod save;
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
    pub page_state: String,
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
        let mut value = value.into();
        if key == "abstract" {
            let Some(text) = value.as_str().and_then(heuristics::description) else {
                return;
            };
            value = json!(text);
        }
        if key == "date" {
            if let Some((old_rank, old)) = self.fields.get(key) {
                if rank <= 34
                    && *old_rank <= 34
                    && old
                        .as_str()
                        .zip(value.as_str())
                        .is_some_and(|(a, b)| dates::refines(a, b))
                {
                    self.fields.insert(key.into(), (*old_rank, value));
                    return;
                }
            }
        }
        if value.is_null() || value.as_str().is_some_and(|s| s.trim().is_empty()) {
            return;
        }
        if self.fields.get(key).is_none_or(|(old, _)| rank < *old) {
            self.fields.insert(key.into(), (rank, value));
        }
    }
    fn author(&mut self, value: &str, rank: u8) {
        let value = clean(value);
        if value.is_empty()
            || ["staff", "by staff", "admin"].contains(&value.to_ascii_lowercase().as_str())
        {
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
            // Byline strings become creators here, so "Family, Given" and "Given Family" read alike.
            creators: if use_authors {
                authors
                    .map(|(_, a)| a)
                    .unwrap_or_default()
                    .iter()
                    .map(|a| crate::ingest::CandidateCreator { creator: names::person(a), orcid: None })
                    .collect()
            } else {
                creators.map(|(_, c)| c).unwrap_or_default()
            },
            fields: self.fields.into_iter().map(|(k, (_, v))| (k, v)).collect(),
            ..Default::default()
        }
    }
}
fn clean(value: &str) -> String {
    value.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Lower rank wins; ties keep document order. Bibliographic metadata outranks social cards.
/// Reads a page, with the site extractors plugins provide (`metadata.extractors`).
pub fn extract(html: &str, url: &str) -> Result<Extracted> {
    let provider = extractors::current();
    extract_with(html, url, provider.as_deref())
}

/// Reads a page with these extractors only (`None`: Key's generic reading alone).
pub fn extract_with(html: &str, url: &str, provider: Option<&dyn extractors::PageExtractors>) -> Result<Extracted> {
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
    json_ld::extract(&dom, &page, &mut b);
    platforms::extract(&dom, &page, &mut b);
    let hints = discovery::extract(&dom, &page, &mut b);
    let page_state = heuristics::extract(&dom, &page, &mut b);
    let proposals = provider.map(|p| p.extract(&extractors::snapshot(&dom, url))).unwrap_or_default();
    let withdrawn = extractors::apply(&mut b, &proposals);
    b.fields.retain(|key, _| !key.starts_with('_'));
    if let Some((rank, Value::String(raw))) = b.fields.get("date").cloned() {
        if let Some(date) = dates::parse(&raw) {
            b.put("year", json!(date.year), 50);
            // Citations carry a date, never a time of day: "2017-10-05T08:11:25-07:00" is
            // 2017-10-05 as the publisher dated it. News, posts and media keep the full
            // timestamp in their properties, where a time of publication means something.
            let normal = dates::iso(date);
            let item = b.fields.get("itemType").and_then(|(_, v)| v.as_str()).unwrap_or("");
            if normal != raw.trim() && raw.contains(':') && ["newspaperArticle", "blogPost", "webpage", "videoRecording", "podcast"].contains(&item) {
                b.properties.insert("publishedAt".into(), json!(raw.trim()));
            }
            b.fields.insert("date".into(), (rank, json!(normal)));
        }
    }

    identifiers::extract(&dom, url, &mut b);
    for key in withdrawn {
        b.fields.remove(&key);
    }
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
        page_state,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    /// Creators as they read in a list ("Given Family", or the whole name).
    fn names(c: &Candidate) -> Vec<String> {
        c.creators.iter().map(|a| names::display(&a.creator)).collect()
    }
    /// The page's raw byline strings, as the extractor must hand them on: the same names in
    /// the same order, split by the shared byline parser (organisations whole).
    fn same_authors(c: &Candidate, expected: &Value) -> bool {
        let raw: Vec<&str> = expected.as_array().unwrap().iter().map(|v| v.as_str().unwrap()).collect();
        c.authors.is_empty()
            && c.creators.len() == raw.len()
            && c.creators.iter().zip(&raw).all(|(a, r)| a.creator.literal.as_deref() == Some(*r) || (a.creator.literal.is_none() && a.creator == names::person(r)))
    }
    #[test]
    fn primary_work_outranks_recommendations_on_real_book_pages() {
        let c=extract(r#"<meta property=og:title content='Primary book'><script type=application/ld+json>[{"@type":"ScholarlyArticle","name":"Recommended paper","url":"https://e.org/other"},{"@type":"WebPage","url":"https://e.org/book","name":"Wrapper"},{"@type":"Book","name":"Primary book","author":{"name":"Author"},"copyrightYear":"2009"}]</script>"#,"https://e.org/book").unwrap().candidate;
        assert_eq!(c.fields["itemType"], "book");
        assert_eq!(c.fields["title"], "Primary book");
        assert_eq!(c.creators[0].creator.literal.as_deref(), Some("Author"));
    }
    #[test]
    fn readable_fallbacks_and_page_states() {
        let c=extract("<title>Browser</title><main><h1>Visible title</h1><div class=byline>By Jane Doe and Alex Smith</div><time datetime=2024-02-29>29 February</time><div class=abstract>An actual abstract with evidence.</div></main><aside><div class=byline>Wrong Author</div></aside><meta name=description content='Read the full article on this site'>","https://e.org/work").unwrap().candidate;
        assert_eq!(c.fields["title"], "Visible title");
        assert_eq!(names(&c), ["Jane Doe", "Alex Smith"]);
        assert_eq!(c.fields["abstract"], "An actual abstract with evidence.");
        assert_eq!(c.fields["year"], 2024);
        assert_eq!(
            extract("<meta name=author content='By Staff'>", "https://e.org")
                .unwrap()
                .candidate
                .creators
                .len(),
            0
        );
        for (title, state) in [
            ("Just a moment...", "bot-check"),
            ("Checking your browser – reCAPTCHA", "bot-check"),
            ("Let's confirm you are human", "bot-check"),
            ("403 Forbidden", "access-denied"),
            ("Join your group subscription", "paywall"),
            ("Page Not Found", "not-found"),
        ] {
            assert_eq!(
                extract(&format!("<title>{title}</title>"), "https://e.org")
                    .unwrap()
                    .page_state,
                state
            );
        }
        for (raw, year) in [
            ("30 Aug 2005", 2005),
            ("2005 Aug 30", 2005),
            ("15 October 2021", 2021),
            ("1958-6-1", 1958),
            ("2024/02", 2024),
            ("20261127", 2026),
        ] {
            assert_eq!(dates::parse(raw).unwrap().year, year);
        }
        assert!(dates::parse("2023-02-29").is_none());
        assert!(dates::parse("2024-13-01").is_none());
        assert!(dates::parse("2024-02-30").is_none());
    }
    #[test]
    fn complete_offline_corpus() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../apps/key-office/extensions/key-browser/test/corpus/fixtures");
        let mut failures = Vec::new();
        let mut count = 0;
        for path in std::fs::read_dir(&root)
            .unwrap()
            .map(|e| e.unwrap().path())
            .filter(|p| p.to_string_lossy().ends_with(".expected.json"))
        {
            let e: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
            if e["expected"].is_null() {
                continue;
            }
            count += 1;
            let name = e["name"].as_str().unwrap();
            let html_root = std::env::var_os("KEY_WEB_META_CORPUS")
                .map(|p| {
                    std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                        .join("../..")
                        .join(p)
                })
                .unwrap_or_else(|| root.clone());
            let result = extract(
                &std::fs::read_to_string(html_root.join(format!("{name}.html"))).unwrap(),
                e["url"].as_str().unwrap(),
            )
            .unwrap();
            let c = result.candidate;
            for (key, value) in e["expected"]["fields"].as_object().unwrap() {
                if value.is_null() {
                    continue;
                }
                let actual = c.fields.get(key).cloned().unwrap_or(Value::Null);
                let matches = if key == "abstract" {
                    actual
                        .as_str()
                        .is_some_and(|s| s.starts_with(value.as_str().unwrap()))
                } else if key == "date" {
                    actual.as_str().and_then(dates::parse) == value.as_str().and_then(dates::parse)
                } else {
                    actual == *value
                };
                if !matches {
                    failures.push(format!("{name} {key}: {actual} != {value}"));
                }
            }
            if !same_authors(&c, &e["expected"]["authors"]) {
                failures.push(format!("{name} authors: {:?} != {}", names(&c), e["expected"]["authors"]));
            }
            if let Some(date) = c.fields.get("date").and_then(Value::as_str) {
                if !regex::Regex::new(r"^\d{4}(-\d{2}(-\d{2})?)?$").unwrap().is_match(date) {
                    failures.push(format!("{name} date is not an ISO date: {date}"));
                }
            }
            for (key, value) in e["expected"]["identifiers"].as_object().unwrap() {
                if result.identifiers.get(key).map(String::as_str) != value.as_str() {
                    failures.push(format!(
                        "{name} {key}: {:?} != {value}",
                        result.identifiers.get(key)
                    ));
                }
            }
            let outcome = e["outcome"].as_str().unwrap();
            if ["bot-check", "paywall", "not-found", "access-denied"].contains(&outcome)
                && result.page_state != outcome
            {
                failures.push(format!("{name} state: {} != {outcome}", result.page_state));
            }
        }
        assert_eq!(count, 59);
        assert!(
            failures.is_empty(),
            "{}\n{}",
            failures.len(),
            failures.join("\n")
        );
    }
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
            assert_eq!((c.creators[0].creator.given.as_deref(), c.creators[0].creator.family.as_deref()), (Some("Jane"), Some("Doe")));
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
        assert_eq!(
            extract("", "https://github.com.evil.test/pytorch/pytorch")
                .unwrap()
                .candidate
                .fields["title"],
            "github.com.evil.test"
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
            assert!(same_authors(&c, &expected["expected"]["authors"]), "{name}: {:?}", names(&c));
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
        assert_eq!(names(&c), ["Jane Doe"]);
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
        assert_eq!(names(&c), ["Creator"]);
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
    fn media_pages_keep_their_picture_and_articles_do_not() {
        let video = extract("<meta property=og:type content=video.other><meta property=og:title content=Talk><meta property=og:image content='https://i.example/t.jpg'>", "https://v.example/watch").unwrap().candidate;
        assert_eq!(video.properties["mediaMetadata"]["thumbnailUrl"], "https://i.example/t.jpg");
        let article = extract("<meta name=citation_title content=Paper><meta property=og:image content='https://i.example/card.png'>", "https://j.example/a").unwrap().candidate;
        assert!(article.properties.get("mediaMetadata").is_none());
        let news = extract("<meta property=og:type content=article><meta property=article:published_time content='2026-11-30T06:00:31.000Z'><meta name=citation_title content=Story>", "https://n.example/s").unwrap().candidate;
        assert_eq!(news.fields["date"], "2026-11-30");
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
        assert_eq!(names(&result.candidate), ["Jane Doe"]);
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
        assert_eq!((c.creators[2].creator.given.as_deref(), c.creators[2].creator.family.as_deref()), (Some("Alex"), Some("Smith")));
        let highwire = extract(
            &format!("{html}<meta name=citation_author content='Other Author'>"),
            "https://e.org",
        )
        .unwrap()
        .candidate;
        // Highwire's byline outranks JSON-LD's creators.
        assert_eq!(names(&highwire), ["Other Author"]);
        for (kind, ty) in [("image", "ImageObject"), ("video", "VideoObject")] {
            let c = extract(&format!(r#"<script type='application/ld+json'>[{{"@type":"{ty}","name":"Media","contentUrl":"https://e.org/file","duration":"PT2M","transcript":"Speech"}}]</script>"#), "https://e.org").unwrap().candidate;
            assert_eq!(c.kind.as_deref(), Some(kind));
            assert_eq!(c.properties["mediaMetadata"]["transcript"], "Speech");
        }
        assert_ne!(extract(r#"<script type=application/ld+json>{"@type":"BreadcrumbList","name":"Wrong"}</script>"#, "https://e.org").unwrap().candidate.fields["title"], "Wrong");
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
        assert_eq!(names(&c), ["Jane Doe", "John Smith"]);
        assert_eq!(c.creators[0].creator.family.as_deref(), Some("Doe"));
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
