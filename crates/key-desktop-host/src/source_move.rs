// Web search's reading of a search result as a source-move candidate (key-store ingest.rs).
// The source move itself (`source_ingest`, origins and conflicts) is org.key.library's
// (plugins/org.key.library/crates/key-library-app/src/source_move.rs), which asks for this
// through the `library.add` seam (`candidate`); the browser's page preview reads a work with it too.
use super::web_search::types::WebResult;
use key_store::ingest::{Attachment, Candidate, CandidateCreator};
use serde_json::Value as Json;

/// A web or database search result as a candidate.
pub fn from_work(work: &WebResult) -> Candidate {
    let input = super::web_search::library::source_input(work, None);
    let mut fields = input.as_object().cloned().unwrap_or_default();
    let creators: Vec<CandidateCreator> = fields
        .remove("creators")
        .and_then(|c| serde_json::from_value::<Vec<key_store::Creator>>(c).ok())
        .unwrap_or_default()
        .into_iter()
        .map(|creator| CandidateCreator { creator, orcid: None })
        .collect();
    let kind = fields.remove("kind").and_then(|k| k.as_str().map(String::from));
    for key in ["collections", "indexStatus"] {
        fields.remove(key);
    }
    let attachments = work.pdf_url.iter().filter(|u| u.starts_with("http")).map(|url| Attachment { kind: "pdf".into(), url: Some(url.clone()), path: None }).collect();
    Candidate { kind, creators, attachments, fields, ..Default::default() }
}

/// A work as a caller sent it (`library.add` `candidate`): empty values are as good as none.
pub fn work_candidate(work: &Json) -> Result<Candidate, String> {
    let mut work = work.clone();
    strip_nulls(&mut work);
    let work: WebResult = serde_json::from_value(work).map_err(|e| format!("The search result is not readable: {e}"))?;
    Ok(from_work(&work))
}

fn strip_nulls(value: &mut Json) {
    if let Some(map) = value.as_object_mut() {
        map.retain(|_, v| !v.is_null());
        for v in map.values_mut() {
            strip_nulls(v);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_work_with_empty_values_is_read() {
        let c = work_candidate(&json!({ "title": "T", "authors": null, "year": null, "ids": { "pmid": null }, "landingUrl": "https://example.org/t" })).unwrap();
        assert_eq!(c.clean_fields()["url"], "https://example.org/t");
    }

    #[test]
    fn a_search_result_keeps_its_abstract_link_and_pdf() {
        let work = WebResult { title: "A work".into(), authors: vec!["Ada Lovelace".into()], year: Some(1843), abstract_: Some("Notes.".into()), doi: Some("10.1/a".into()), landing_url: Some("https://example.org/a".into()), pdf_url: Some("https://example.org/a.pdf".into()), ..Default::default() };
        let c = from_work(&work);
        let f = c.clean_fields();
        assert_eq!((f["abstract"].as_str(), f["url"].as_str(), f["oaUrl"].as_str()), (Some("Notes."), Some("https://example.org/a"), Some("https://example.org/a.pdf")));
        assert_eq!(c.creators[0].creator.family.as_deref(), Some("Lovelace"));
        // What a caller sends: the link and the PDF.
        let c = work_candidate(&json!({ "title": "T", "landingUrl": "https://example.org/t", "pdfUrl": "https://example.org/t.pdf" })).unwrap();
        assert_eq!((c.clean_fields()["url"].clone(), c.clean_fields()["oaUrl"].clone()), (json!("https://example.org/t"), json!("https://example.org/t.pdf")));
    }
}
