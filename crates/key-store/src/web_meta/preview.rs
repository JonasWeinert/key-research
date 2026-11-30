//! Read-only clipping preview: extraction, authoritative enrichment and existing matching.
use super::{Extracted, extract};
use crate::{Result, Store, ingest::Candidate, matching::MatchHit};
use serde::Serialize;
use serde_json::{Value, json};
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    #[serde(flatten)]
    pub extracted: Extracted,
    pub matches: Vec<MatchHit>,
    pub enrichment: Value,
    /// The site's icon (`{hash, tone, host, dataUrl}`), filled in by the host, which fetches.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub site_icon: Option<Value>,
}
/// The resolver is host-owned; this function never fetches or writes library data.
pub fn preview(
    store: &Store,
    html: &str,
    url: &str,
    enrich: bool,
    resolve: impl Fn(&std::collections::BTreeMap<String, String>) -> Result<Option<(Candidate, Value)>>,
) -> Result<Preview> {
    let mut extracted = extract(html, url)?;
    let mut enrichment = json!({"status":if enrich {"not-found"}else{"disabled"}});
    if enrich && !extracted.identifiers.is_empty() {
        match resolve(&extracted.identifiers) {
            Ok(Some((mut authoritative, origin))) => {
                // A provider must answer the requested work, not a vaguely similar title.
                let agreed = extracted
                    .identifiers
                    .iter()
                    .filter(|(k, _)| k.as_str() != "issn")
                    .any(|(key, value)| {
                        authoritative
                            .fields
                            .get(key)
                            .and_then(Value::as_str)
                            .is_some_and(|v| v.eq_ignore_ascii_case(value))
                    });
                if agreed {
                    let fields: Vec<_> = authoritative.fields.keys().cloned().collect();
                    authoritative.kind = extracted.candidate.kind.clone();
                    authoritative.fill_from(&extracted.candidate);
                    authoritative.properties.insert(
                        "metadataEnrichment".into(),
                        json!({"origin":origin,"fields":fields}),
                    );
                    extracted.candidate = authoritative;
                    enrichment = json!({"status":"enriched","origin":origin});
                } else {
                    enrichment = json!({"status":"unverified","message":"The registry returned a different identifier. Page metadata was kept."});
                }
            }
            Ok(None) => {}
            Err(_) => {
                enrichment = json!({"status":"unavailable","message":"Registry lookup is unavailable. You can save the page metadata or retry."})
            }
        }
    }
    let matches = store.match_identifiers(&[extracted.candidate.match_query("page")])?;
    Ok(Preview {
        extracted,
        matches,
        enrichment,
        site_icon: None,
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn authoritative_fields_fill_from_page_and_match_without_writes() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let stored = store
            .insert_source(
                serde_json::from_value(
                    json!({"kind":"reference","title":"My edited title","doi":"10.1234/work"}),
                )
                .unwrap(),
            )
            .unwrap();
        let html = "<meta name=citation_title content='Page title'><meta name=citation_author content='ConcatenatedName'><meta name=citation_doi content='10.1234/work'><meta name=citation_volume content=8>";
        let p=preview(&store,html,"https://e.org/work",true,|_|Ok(Some((serde_json::from_value(json!({"title":"Registry title","authors":["Jane Doe"],"doi":"10.1234/work","year":2024})).unwrap(),json!({"kind":"crossref"}))))).unwrap();
        assert_eq!(p.extracted.candidate.fields["title"], "Registry title");
        assert_eq!(p.extracted.candidate.fields["volume"], "8");
        assert_eq!(p.extracted.candidate.authors, ["Jane Doe"]);
        assert_eq!(p.matches[0].source_id, stored.id);
        assert!(p.matches[0].certain);
        assert_eq!(
            store.source(&stored.id).unwrap().unwrap().title(),
            "My edited title"
        );
    }
    #[test]
    fn failed_or_wrong_registry_answers_never_replace_the_page() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let html =
            "<meta name=citation_title content=Page><meta name=citation_doi content=10.1234/work>";
        let p = preview(&store, html, "https://e.org", true, |_| {
            Err("secret provider key must not reach the panel".into())
        })
        .unwrap();
        assert_eq!(p.enrichment["status"], "unavailable");
        assert!(!p.enrichment.to_string().contains("secret"));
        let p = preview(&store, html, "https://e.org", true, |_| {
            Ok(Some((
                serde_json::from_value(json!({"title":"Wrong","doi":"10.1234/other"})).unwrap(),
                json!({}),
            )))
        })
        .unwrap();
        assert_eq!(p.enrichment["status"], "unverified");
        assert_eq!(p.extracted.candidate.fields["title"], "Page");
        preview(&store, html, "https://e.org", false, |_| {
            panic!("disabled enrichment must not resolve")
        })
        .unwrap();
    }
}
