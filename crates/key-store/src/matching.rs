// "Already in library": which library source a work seen elsewhere (a web search hit, a
// reader's cited work, a browser page, a related work) is. Identifiers match exactly once
// normalised (DOI, arXiv, PMID, PMCID, ISBN, OpenAlex); a link matches its normalised
// address (no tracking parameters, no `www.`, a library proxy's rewriting undone); a title
// matches only as "possibly" (same normalised title, years within one, first authors that
// agree), and never when both sides name different DOIs. A work that names a library source
// itself — its Key id, or the Zotero item Key synced it from — is that source.
use crate::{Result, Store, e};
use serde::{Deserialize, Serialize};
use serde_json::Value as Json;

/// A work to look for. Every field is optional; `key` comes back with its match.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchQuery {
    #[serde(default)]
    pub key: String,
    #[serde(default)]
    pub doi: Option<String>,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub pmid: Option<String>,
    #[serde(default)]
    pub pmcid: Option<String>,
    #[serde(default, alias = "arxivId")]
    pub arxiv: Option<String>,
    #[serde(default)]
    pub isbn: Option<String>,
    #[serde(default, alias = "openalexId")]
    pub openalex: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default, deserialize_with = "loose_year")]
    pub year: Option<i64>,
    #[serde(default)]
    pub first_author: Option<String>,
    /// A Key source id the work claims to be (a document's citation of a library work).
    #[serde(default)]
    pub id: Option<String>,
    /// The Zotero item it is: a URI (http://zotero.org/users/123/items/ABCD2345) or its key.
    #[serde(default)]
    pub zotero: Option<String>,
}

fn loose_year<'de, D: serde::Deserializer<'de>>(d: D) -> std::result::Result<Option<i64>, D::Error> {
    Ok(match Option::<Json>::deserialize(d)? {
        Some(Json::Number(n)) => n.as_i64().or_else(|| n.as_f64().map(|f| f as i64)),
        Some(Json::String(s)) => s.trim().get(..4).and_then(|y| y.parse().ok()),
        _ => None,
    })
}

/// The source a work is, and how it was recognised.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchHit {
    pub key: String,
    pub source_id: String,
    pub title: String,
    /// id | zotero | doi | arxiv | pmid | pmcid | isbn | openalex | url | title
    pub kind: &'static str,
    /// False for a title match: shown as "Possibly in library", never blocks adding.
    pub certain: bool,
    /// Whether the source has a file (a PDF or saved page) already.
    pub has_file: bool,
}

// ── Normalisers (normalize.rs; the names here stay for callers) ─────────────────

pub use crate::normalize::{LinkKey, link_key, title_key};

pub fn bare_doi(text: &str) -> Option<String> {
    crate::normalize::doi(text)
}
pub fn bare_arxiv(text: &str) -> Option<String> {
    crate::normalize::arxiv(text)
}
pub fn bare_pmid(text: &str) -> Option<String> {
    crate::normalize::pmid(text)
}
pub fn bare_pmcid(text: &str) -> Option<String> {
    crate::normalize::pmcid(text)
}
pub fn bare_openalex(text: &str) -> Option<String> {
    crate::normalize::openalex(text)
}
pub fn bare_isbn(text: &str) -> Option<String> {
    crate::normalize::isbn(text)
}

// ── Lookups ──────────────────────────────────────────────────────────────────

struct Row {
    id: String,
    title: String,
    has_file: bool,
}

fn hit(query: &MatchQuery, row: &Row, kind: &'static str) -> MatchHit {
    MatchHit { key: query.key.clone(), source_id: row.id.clone(), title: row.title.clone(), kind, certain: kind != "title", has_file: row.has_file }
}

/// The query's DOI (its own, or the one its link is).
fn query_doi(q: &MatchQuery) -> Option<String> {
    q.doi.as_deref().and_then(bare_doi).or_else(|| match q.url.as_deref().and_then(link_key) {
        Some(LinkKey::Doi(d)) => Some(d),
        _ => None,
    })
}

/// What a query is looked up by, surest first (the same keys `duplicates::row_keys` stores
/// for each library source).
fn lookups(q: &MatchQuery) -> Vec<(&'static str, String)> {
    let link = q.url.as_deref().and_then(link_key);
    let doi = query_doi(q);
    let arxiv = q.arxiv.as_deref().and_then(bare_arxiv).or(match &link {
        Some(LinkKey::Arxiv(a)) => Some(a.clone()),
        _ => None,
    }).or_else(|| doi.as_deref().and_then(|d| d.strip_prefix("10.48550/arxiv.")).map(String::from));
    let pmid = q.pmid.as_deref().and_then(bare_pmid).or(match &link {
        Some(LinkKey::Pmid(p)) => Some(p.clone()),
        _ => None,
    });
    let url = match link {
        Some(LinkKey::Url(u)) => Some(u),
        _ => None,
    };
    let checks: [(&'static str, Option<String>); 7] = [
        ("doi", doi),
        ("arxiv", arxiv),
        ("pmid", pmid),
        ("pmcid", q.pmcid.as_deref().and_then(bare_pmcid)),
        ("isbn", q.isbn.as_deref().and_then(bare_isbn)),
        ("openalex", q.openalex.as_deref().and_then(bare_openalex)),
        ("url", url),
    ];
    checks.into_iter().filter_map(|(kind, value)| Some((kind, value.filter(|v| !v.is_empty())?))).collect()
}

/// A Zotero item key from a Zotero URI (…/items/ABCD2345) or the key alone.
pub fn zotero_key(text: &str) -> Option<String> {
    let text = text.trim().trim_end_matches('/');
    let key = text.rsplit_once("/items/").map_or(text, |(_, key)| key);
    (key.len() == 8 && key.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())).then(|| key.to_string())
}

/// The source a query names itself: its Key id, or the Zotero item Key synced.
fn named(db: &rusqlite::Connection, q: &MatchQuery) -> Result<Option<MatchHit>> {
    use rusqlite::OptionalExtension;
    let probes: [(&'static str, &str, Option<String>); 2] = [
        // A merged source's id stands for the one it was merged into.
        ("id", "s.id = (SELECT coalesce(merged_into, id) FROM sources WHERE id = ?1)", q.id.as_deref().map(str::trim).filter(|id| !id.is_empty() && !id.starts_with("doc:")).map(String::from)),
        ("zotero", "s.origin = 'zotero' AND s.origin_key = ?1", q.zotero.as_deref().and_then(zotero_key)),
    ];
    for (kind, condition, value) in probes {
        let Some(value) = value else { continue };
        let row = db
            .prepare_cached(&format!("SELECT s.id, s.title, s.file_path FROM sources s WHERE {condition} AND s.trashed_at IS NULL AND s.merged_into IS NULL"))
            .map_err(e)?
            .query_row([value], |r| {
                let text = |i: usize| r.get::<_, Option<String>>(i).map(|v| v.filter(|v| !v.trim().is_empty()));
                Ok(Row { id: r.get(0)?, title: text(1)?.unwrap_or_default(), has_file: text(2)?.is_some() })
            })
            .optional()
            .map_err(e)?;
        if let Some(row) = row {
            return Ok(Some(hit(q, &row, kind)));
        }
    }
    Ok(None)
}

/// The identifier match for one query: an index probe per identifier it has.
fn find(db: &rusqlite::Connection, q: &MatchQuery) -> Result<Option<MatchHit>> {
    use rusqlite::OptionalExtension;
    if let Some(found) = named(db, q)? {
        return Ok(Some(found));
    }
    let mut statement = db
        .prepare_cached(
            "SELECT s.id, s.title, s.file_path FROM source_match_keys k JOIN sources s ON s.id = k.source_id
             WHERE k.kind = ?1 AND k.value = ?2 AND s.trashed_at IS NULL ORDER BY s.rowid LIMIT 1",
        )
        .map_err(e)?;
    for (kind, value) in lookups(q) {
        let row = statement
            .query_row(rusqlite::params![kind, value], |r| {
                let text = |i: usize| r.get::<_, Option<String>>(i).map(|v| v.filter(|v| !v.trim().is_empty()));
                Ok(Row { id: r.get(0)?, title: text(1)?.unwrap_or_default(), has_file: text(2)?.is_some() })
            })
            .optional()
            .map_err(e)?;
        if let Some(row) = row {
            return Ok(Some(hit(q, &row, kind)));
        }
    }
    Ok(None)
}

/// The query as the duplicate engine compares works, when its title says enough.
fn title_work(q: &MatchQuery) -> Option<crate::duplicates::Work> {
    let title = title_key(q.title.as_deref().unwrap_or(""));
    if title.split_whitespace().count() < 2 && title.len() < 12 {
        return None;
    }
    Some(crate::duplicates::Work {
        title: q.title.clone(),
        year: q.year,
        doi: query_doi(q),
        arxiv_id: q.arxiv.clone(),
        pmid: q.pmid.clone(),
        pmcid: q.pmcid.clone(),
        isbn: q.isbn.clone(),
        first_author: q.first_author.as_deref().map(crate::normalize::family_key).filter(|f| !f.is_empty()),
        ..Default::default()
    })
}

impl Store {
    /// Which of these works the library has (at most 500 asked at once); unmatched ones are
    /// left out. Identifiers and links match exactly; otherwise the duplicate engine
    /// (duplicates.rs) decides whether a library source is the same work by its title,
    /// year and first author, and that match is only "possible".
    pub fn match_identifiers(&self, queries: &[MatchQuery]) -> Result<Vec<MatchHit>> {
        if queries.is_empty() {
            return Ok(Vec::new());
        }
        let queries: Vec<&MatchQuery> = queries.iter().take(500).collect();
        let mut hits: Vec<Option<MatchHit>> = {
            let db = self.read()?;
            queries.iter().map(|q| find(&db, q)).collect::<Result<_>>()?
        };
        let open: Vec<(usize, crate::duplicates::Work)> = hits.iter().enumerate().filter(|(_, h)| h.is_none()).filter_map(|(i, _)| title_work(queries[i]).map(|w| (i, w))).collect();
        if !open.is_empty() {
            let works: Vec<crate::duplicates::Work> = open.iter().map(|(_, w)| w.clone()).collect();
            for ((i, _), found) in open.iter().zip(self.find_duplicates_for(&works)?) {
                if let Some(source) = found.first().and_then(|m| self.source(&m.source_id).ok().flatten()) {
                    let row = Row { id: source.id.clone(), title: source.field("title").unwrap_or_default().to_string(), has_file: source.file_path().is_some() };
                    hits[*i] = Some(hit(queries[*i], &row, "title"));
                }
            }
        }
        Ok(hits.into_iter().flatten().collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::SourceInput;
    use serde_json::json;

    fn add(store: &Store, value: Json) -> String {
        store.insert_source(serde_json::from_value::<SourceInput>(value).unwrap()).unwrap().id
    }
    fn query(value: Json) -> MatchQuery {
        serde_json::from_value(value).unwrap()
    }

    #[test]
    fn normalises_identifiers_and_links() {
        assert_eq!(bare_doi("https://doi.org/10.1038/S41591-021-01384-9.").as_deref(), Some("10.1038/s41591-021-01384-9"));
        assert_eq!(bare_doi("doi: 10.1000%2Fxyz").as_deref(), Some("10.1000/xyz"));
        assert_eq!(bare_doi("see 10.1/x"), None);
        assert_eq!(bare_arxiv("arXiv:1706.03762v7").as_deref(), Some("1706.03762"));
        assert_eq!(bare_arxiv("https://arxiv.org/pdf/hep-th/9901001v2.pdf").as_deref(), Some("hep-th/9901001"));
        assert_eq!(bare_isbn("0-262-03384-4").as_deref(), Some("9780262033848"));
        assert_eq!(bare_isbn("978-0-262-03384-8").as_deref(), Some("9780262033848"));
        assert_eq!(bare_isbn("9780262033849"), None);
        assert_eq!(bare_pmcid("pmc8190434").as_deref(), Some("PMC8190434"));
        assert_eq!(bare_openalex("https://openalex.org/W2963403868").as_deref(), Some("W2963403868"));
        let url = |t: &str| match link_key(t) {
            Some(LinkKey::Url(u)) => u,
            other => format!("{other:?}"),
        };
        assert_eq!(url("https://www.Nature.com/articles/s41586-021-03819-2/?utm_source=x&fbclid=y#sec1"), "nature.com/articles/s41586-021-03819-2");
        assert_eq!(url("https://www-nature-com.ezproxy.uni.example.edu/articles/s41586-021-03819-2"), "nature.com/articles/s41586-021-03819-2");
        assert_eq!(url("https://login.ezproxy.uni.example.edu/login?url=https://www.jstor.org/stable/123"), "jstor.org/stable/123");
        assert_eq!(url("https://example.org/a;jsessionid=abc?b=2&a=1"), "example.org/a?a=1&b=2");
        assert_eq!(link_key("https://doi.org/10.1/ABC"), Some(LinkKey::Doi("10.1/abc".into())));
        assert_eq!(link_key("https://arxiv.org/abs/2101.00001v3"), Some(LinkKey::Arxiv("2101.00001".into())));
        assert_eq!(link_key("https://pubmed.ncbi.nlm.nih.gov/33599681/"), Some(LinkKey::Pmid("33599681".into())));
        assert_eq!(link_key("not a link"), None);
    }

    #[test]
    fn matches_by_identifier_link_and_possibly_by_title() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let doi = add(&store, json!({"kind": "reference", "title": "Health versus income", "doi": "https://doi.org/10.1/ABC", "year": 2022}));
        let arxiv = add(&store, json!({"kind": "reference", "title": "Attention is all you need", "arxivId": "1706.03762", "year": 2017, "creators": [{"family": "Vaswani", "given": "Ashish"}]}));
        let book = add(&store, json!({"kind": "reference", "title": "Introduction to algorithms", "isbn": "0-262-03384-4"}));
        let page = add(&store, json!({"kind": "web", "title": "A blog post", "url": "https://www.example.org/post/?utm_campaign=z"}));
        let pubmed = add(&store, json!({"kind": "reference", "title": "Something medical", "pmid": "33599681", "pmcid": "PMC8190434"}));
        let trashed = add(&store, json!({"kind": "reference", "title": "Gone", "doi": "10.9/gone"}));
        store.trash(&[trashed], true).unwrap();
        let hits = store
            .match_identifiers(&[
                query(json!({"key": "a", "doi": "doi:10.1/abc"})),
                query(json!({"key": "b", "url": "https://arxiv.org/pdf/1706.03762v7"})),
                query(json!({"key": "c", "isbn": "9780262033848"})),
                query(json!({"key": "d", "url": "http://example.org/post#top"})),
                query(json!({"key": "e", "pmcid": "8190434"})),
                query(json!({"key": "f", "title": "Attention Is All You Need.", "year": "2018", "firstAuthor": "Ashish Vaswani"})),
                query(json!({"key": "g", "title": "Attention Is All You Need", "year": 2012})),
                query(json!({"key": "h", "title": "Attention Is All You Need", "firstAuthor": "Smith, J."})),
                query(json!({"key": "i", "doi": "10.9/gone"})),
                query(json!({"key": "j", "title": "Health versus income", "doi": "10.1/other"})),
                query(json!({"key": "k", "url": "https://doi.org/10.1/abc"})),
            ])
            .unwrap();
        let got: Vec<(&str, &str, &str, bool)> = hits.iter().map(|h| (h.key.as_str(), h.source_id.as_str(), h.kind, h.certain)).collect();
        assert_eq!(
            got,
            [
                ("a", doi.as_str(), "doi", true),
                ("b", arxiv.as_str(), "arxiv", true),
                ("c", book.as_str(), "isbn", true),
                ("d", page.as_str(), "url", true),
                ("e", pubmed.as_str(), "pmcid", true),
                ("f", arxiv.as_str(), "title", false),
                ("k", doi.as_str(), "doi", true),
            ]
        );
    }

    #[test]
    fn matches_a_source_by_its_key_id_or_the_zotero_item_it_was_synced_from() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let synced = add(&store, json!({"kind": "reference", "title": "Synced from Zotero", "origin": "zotero", "originKey": "ABCD2345"}));
        let own = add(&store, json!({"kind": "reference", "title": "Only in Key"}));
        assert_eq!(zotero_key("http://zotero.org/users/123/items/ABCD2345").as_deref(), Some("ABCD2345"));
        assert_eq!(zotero_key("ABCD2345").as_deref(), Some("ABCD2345"));
        assert_eq!(zotero_key("http://zotero.org/users/123/items/"), None);
        let hits = store
            .match_identifiers(&[
                query(json!({"key": "a", "zotero": "http://zotero.org/users/123/items/ABCD2345"})),
                query(json!({"key": "b", "id": own})),
                query(json!({"key": "c", "id": "doc:3f2a", "zotero": "http://zotero.org/groups/9/items/ZZZZ9999"})),
            ])
            .unwrap();
        let got: Vec<(&str, &str, &str, bool)> = hits.iter().map(|h| (h.key.as_str(), h.source_id.as_str(), h.kind, h.certain)).collect();
        assert_eq!(got, [("a", synced.as_str(), "zotero", true), ("b", own.as_str(), "id", true)]);
    }

    /// A library of 20k sources with DOIs, links, titles and first authors.
    fn twenty_thousand_sources() -> (tempfile::TempDir, Store) {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        {
            let db = store.db().unwrap();
            let tx = db.unchecked_transaction().unwrap();
            let words = ["rural", "urban", "maternal", "fiscal", "digital", "public", "global", "early", "social", "local", "mental", "labour", "trade", "health", "energy", "school", "credit", "water", "climate", "migrant"];
            for i in 0..20_000 {
                let title = format!("{} {} {} study {i} of household income and child health", words[i % 20], words[(i / 20) % 20], words[(i / 400) % 20]);
                let input: SourceInput = serde_json::from_value(json!({
                    "kind": "reference", "title": title, "year": 1990 + i % 30,
                    "doi": format!("10.5555/bench.{i}"), "url": format!("https://example.org/articles/{i}?utm_source=x"),
                    "creators": [{"family": format!("Author{}", i % 2000), "role": "author"}],
                }))
                .unwrap();
                crate::insert_source_row(&tx, &format!("s{i:05}"), &input, 0).unwrap();
            }
            tx.commit().unwrap();
        }
        (dir, store)
    }

    /// The lookups of the timed test below, each with how long it took.
    fn timed_lookup(store: &Store, value: Json) -> (Option<(String, &'static str)>, std::time::Duration) {
        let start = std::time::Instant::now();
        let hits = store.match_identifiers(&[query(value)]).unwrap();
        (hits.into_iter().map(|h| (h.source_id, h.kind)).next(), start.elapsed())
    }

    fn doi_lookup() -> Json {
        json!({"key": "a", "doi": "https://doi.org/10.5555/BENCH.12345"})
    }
    fn link_lookup() -> Json {
        json!({"key": "b", "url": "http://www.example.org/articles/777/"})
    }
    fn title_lookup() -> Json {
        json!({"key": "c", "title": "Maternal trade mental study 4242 of household income and child health", "year": 2002, "firstAuthor": "Author242"})
    }

    /// 20k sources: "Add to library"'s check and a duplicate lookup find the right source, and
    /// the duplicate index follows each change.
    #[test]
    fn lookups_find_the_source_at_20k_sources() {
        let (_dir, store) = twenty_thousand_sources();
        assert_eq!(timed_lookup(&store, doi_lookup()).0, Some(("s12345".to_string(), "doi")));
        assert_eq!(timed_lookup(&store, link_lookup()).0, Some(("s00777".to_string(), "url")));
        assert_eq!(timed_lookup(&store, title_lookup()).0, Some(("s04242".to_string(), "title")));
        store.duplicate_groups(false).unwrap();
        let added = add(&store, json!({"kind": "reference", "title": "A new study of household income and child health", "year": 2019, "creators": [{"family": "Author99", "role": "author"}]}));
        assert!(store.duplicate_index().unwrap().contains(&added));
        // A trashed source is no longer found.
        store.trash(&["s12345".to_string()], true).unwrap();
        assert_eq!(timed_lookup(&store, json!({"key": "e", "doi": "10.5555/bench.12345"})).0, None);
        assert!(!store.duplicate_index().unwrap().contains("s12345"));
    }

    /// 20k sources: the lookups are index probes, and a change updates the duplicate index
    /// instead of rebuilding it.
    #[test]
    #[ignore = "perf: timed, run alone by the merge gate's perf step"]
    fn lookups_stay_fast_at_20k_sources() {
        use std::time::Duration;
        let (_dir, store) = twenty_thousand_sources();
        // Warm the readers' statement caches, then take the best of three of each: parallel
        // tests slow single runs, not the fastest one, so the bounds still catch a real slowdown.
        for _ in 0..3 {
            timed_lookup(&store, json!({"key": "w", "doi": "10.5555/bench.1", "title": "urban rural rural study 1 of household income and child health"}));
        }
        let best = |value: fn() -> Json, expected: (&str, &'static str)| {
            (0..3)
                .map(|_| {
                    let (found, took) = timed_lookup(&store, value());
                    assert_eq!(found, Some((expected.0.to_string(), expected.1)));
                    took
                })
                .min()
                .unwrap()
        };
        let budget = if cfg!(debug_assertions) { Duration::from_millis(25) } else { Duration::from_millis(5) };
        let took = best(doi_lookup, ("s12345", "doi"));
        assert!(took < budget, "DOI lookup took {took:?}");
        let took = best(link_lookup, ("s00777", "url"));
        assert!(took < budget, "link lookup took {took:?}");
        let took = best(title_lookup, ("s04242", "title"));
        assert!(took < budget * 2, "title lookup took {took:?}");

        // The duplicate index is built once, then follows each change: a warm round, then the
        // best of three builds (from an emptied cache) and of three refreshes after an addition.
        let mut rounds = Vec::new();
        for round in 0..4 {
            *store.duplicates.lock().unwrap() = None;
            let start = std::time::Instant::now();
            store.duplicate_groups(false).unwrap();
            let built = start.elapsed();
            let added = add(&store, json!({"kind": "reference", "title": format!("A new study {round} of household income and child health"), "year": 2019, "creators": [{"family": "Author99", "role": "author"}]}));
            let start = std::time::Instant::now();
            let index = store.duplicate_index().unwrap();
            let refreshed = start.elapsed();
            assert!(index.contains(&added));
            if round > 0 {
                rounds.push((built, refreshed));
            }
        }
        let built = rounds.iter().map(|r| r.0).min().unwrap();
        let refreshed = rounds.iter().map(|r| r.1).min().unwrap();
        assert!(refreshed < budget && refreshed * 5 < built, "refresh took {refreshed:?} (build {built:?})");
    }
}
