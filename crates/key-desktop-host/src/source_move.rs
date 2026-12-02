// The host side of the source move (key-store ingest.rs): every "add to library" and "add to
// Inbox" hands one candidate here. A candidate is Key's camelCase fields, and may carry the
// record as another format describes it: `csl` (a CSL-JSON item, as a document's citations
// and Zotero, Mendeley or EndNote give it; read by org.key.citations' key-biblio through the
// host's bridge, `citations.rs`, and only its plain fields while Citations is off) or `work` (a web or database
// search result). The explicit fields win; the record fills what they leave out, and the whole
// candidate is kept with the source as its origin record.
//
// Commands:
//  - `source_ingest {candidate, origin, target: {to: library|inbox, collectionId?}, match?}`:
//    the matched-or-new source and what changed (`IngestResult`);
//  - `source_origins {id}`: who wrote each field, the records it was made from, open conflicts;
//  - `source_conflicts {id}`: the open conflicts as a metadata update proposal;
//  - `source_conflicts_resolve {id, apply, dismiss}`: takes chosen values, sets the rest aside;
//  - `source_conflict_counts {ids}`: sources with open conflicts.
use super::library_store::Library;
use super::web_search::types::WebResult;
use crate::ipc::{Output, arg, json_output};
use key_store::ingest::{Attachment, Candidate, CandidateCreator, ConflictDecision, IngestRequest, Target};
use serde_json::{Map, Value as Json, json};
use std::path::{Path, PathBuf};

/// A CSL-JSON item as a candidate: org.key.citations' reading of it, with what that reading
/// leaves out (ORCIDs, keywords as keywords, the URL as a link).
pub fn from_csl(packages: &super::citations::Packages, item: &Map<String, Json>) -> Candidate {
    let record = super::citations::read_csl(packages, &Json::Object(item.clone()))
        .and_then(|r| Some((serde_json::from_value::<key_store::SourceInput>(r.get("source")?.clone()).ok()?, serde_json::from_value::<Vec<String>>(r.get("files").cloned().unwrap_or(json!([]))).unwrap_or_default())))
        .unwrap_or_else(|| (plain_csl(item), Vec::new()));
    let (input, files) = record;
    let orcids: Vec<Option<String>> = ["author", "editor"]
        .iter()
        .flat_map(|k| item.get(*k).and_then(Json::as_array).cloned().unwrap_or_default())
        .map(|n| n.get("ORCID").or_else(|| n.get("orcid")).and_then(Json::as_str).map(String::from))
        .collect();
    let creators = input
        .creators
        .into_iter()
        .enumerate()
        .map(|(i, creator)| CandidateCreator { creator, orcid: orcids.get(i).cloned().flatten() })
        .collect();
    let keywords = item
        .get("keyword")
        .and_then(Json::as_str)
        .map(|k| k.split([',', ';']).map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect())
        .unwrap_or_default();
    let attachments = files.into_iter().filter(|f| f.starts_with("http")).map(|url| Attachment { kind: if url.to_lowercase().ends_with(".pdf") { "pdf".into() } else { "link".into() }, url: Some(url), path: None }).collect();
    Candidate { kind: Some(input.kind), creators, tags: input.tags, keywords, properties: input.properties, attachments, fields: input.fields, ..Default::default() }
}

/// While Citations is off: a CSL item's plain fields (title, container, identifiers, year,
/// abstract and people's names), enough to add the work and look the rest up.
fn plain_csl(item: &Map<String, Json>) -> key_store::SourceInput {
    let text = |k: &str| item.get(k).and_then(Json::as_str).map(str::trim).filter(|s| !s.is_empty()).map(|s| json!(s));
    let mut fields = Map::new();
    for (csl, key) in [("title", "title"), ("container-title", "containerTitle"), ("DOI", "doi"), ("URL", "url"), ("abstract", "abstract"), ("volume", "volume"), ("issue", "issue"), ("page", "pages"), ("publisher", "publisher"), ("ISSN", "issn"), ("ISBN", "isbn"), ("language", "language")] {
        if let Some(value) = text(csl) {
            fields.insert(key.into(), value);
        }
    }
    if let Some(year) = item.get("issued").and_then(|d| d.pointer("/date-parts/0/0")).and_then(|y| y.as_i64().or_else(|| y.as_str()?.parse().ok())) {
        fields.insert("year".into(), json!(year));
    }
    let creators = ["author", "editor"]
        .iter()
        .flat_map(|role| item.get(*role).and_then(Json::as_array).into_iter().flatten().map(move |n| (*role, n)))
        .map(|(role, n)| {
            let part = |k: &str| n.get(k).and_then(Json::as_str).map(String::from);
            key_store::Creator { family: part("family"), given: part("given"), literal: part("literal"), role: role.into(), person_id: None }
        })
        .collect();
    key_store::SourceInput { kind: "reference".into(), creators, fields, ..Default::default() }
}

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

/// The candidate a caller sent: its own fields, filled from `csl` and `work` when it has them.
pub fn candidate(packages: &super::citations::Packages, value: &Json) -> Result<Candidate, String> {
    let mut own = value.as_object().cloned().ok_or("The work to add is missing")?;
    let csl = own.remove("csl");
    let work = own.remove("work");
    let mut candidate: Candidate = serde_json::from_value(Json::Object(own)).map_err(|e| format!("The work to add is not readable: {e}"))?;
    if let Some(Json::Object(item)) = &csl {
        candidate.fill_from(&from_csl(packages, item));
    }
    if let Some(mut work) = work.filter(|w| w.is_object()) {
        // Callers send what they show: empty values are as good as none.
        strip_nulls(&mut work);
        let work: WebResult = serde_json::from_value(work).map_err(|e| format!("The search result is not readable: {e}"))?;
        candidate.fill_from(&from_work(&work));
    }
    Ok(candidate)
}

fn strip_nulls(value: &mut Json) {
    if let Some(map) = value.as_object_mut() {
        map.retain(|_, v| !v.is_null());
        for v in map.values_mut() {
            strip_nulls(v);
        }
    }
}

/// `source_ingest` and the commands around a source's origins.
pub fn dispatch(library: &Library, command: &str, args: &Json, root: &Path) -> Option<Result<Output, String>> {
    let store = &library.store;
    Some(match command {
        "source_ingest" => (|| {
            let candidate = candidate(&library.packages, args.get("candidate").unwrap_or(&Json::Null))?;
            let target: Target = arg::<Option<Target>>(args, "target")?.unwrap_or_default();
            let origin = args.get("origin").cloned().filter(Json::is_object).unwrap_or_else(|| json!({ "kind": "unknown" }));
            let matching: Option<String> = arg(args, "match")?;
            let inbox_work = args.get("inboxWork").cloned().filter(Json::is_object);
            let request = IngestRequest { candidate, origin, target, matching, inbox_work };
            let mut out = store.ingest(&request)?;
            if let Some(id) = out.source_id.clone().filter(|_| out.state == "library") {
                if out.created || !out.changed.is_empty() {
                    library.indexer.wake();
                    library.openalex.focus(&id);
                    library.openalex.wake();
                }
                // A local file that came with it becomes the source's file when it has none.
                let has_file = out.source.as_ref().is_some_and(|s| s.file_path().is_some());
                let file = request.candidate.attachments.iter().find_map(|a| (a.kind == "file").then(|| a.path.clone()).flatten()).map(PathBuf::from).filter(|p| p.is_absolute() && p.is_file());
                if let (false, Some(path)) = (has_file, file) {
                    match library.attach_file(&id, &path, root) {
                        Ok(source) => {
                            library.indexer.wake();
                            out.source = Some(source);
                        }
                        Err(error) => eprintln!("Key: the file that came with a work could not be attached: {error}"),
                    }
                }
            }
            json_output(out)
        })(),
        "source_origins" => arg::<String>(args, "id").and_then(|id| json_output(store.source_origins(&store.resolve_source_id(&id)?)?)),
        "source_conflicts" => arg::<String>(args, "id").and_then(|id| json_output(store.conflict_proposal(&store.resolve_source_id(&id)?)?)),
        "source_conflict_counts" => arg::<Vec<String>>(args, "ids").and_then(|ids| json_output(store.conflict_counts(&ids)?)),
        "source_conflicts_resolve" => (|| {
            let mut decision: ConflictDecision = serde_json::from_value(args.clone()).map_err(|e| e.to_string())?;
            decision.id = store.resolve_source_id(&decision.id)?;
            let op = store.resolve_conflicts(&decision)?;
            library.indexer.wake();
            json_output(op)
        })(),
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Without Citations (no packages bound): the plain reading of a CSL item. The full
    /// reading (ORCIDs, keywords, dates) is org.key.citations' (its tests/host.rs).
    #[test]
    fn a_csl_item_is_read_plainly_while_citations_is_off() {
        let item = json!({ "title": "Cash transfers", "DOI": "10.1/ct", "issued": { "date-parts": [[2021, 3, 4]] }, "author": [{ "family": "Doe", "given": "Jane" }] });
        let c = candidate(&Default::default(), &json!({ "csl": item })).unwrap();
        let f = c.clean_fields();
        assert_eq!((f["title"].clone(), f["doi"].clone(), f["year"].clone()), (json!("Cash transfers"), json!("10.1/ct"), json!(2021)));
        assert_eq!(c.creators[0].creator.family.as_deref(), Some("Doe"));
    }

    #[test]
    fn explicit_fields_win_over_the_record_they_came_with() {
        let c = candidate(&Default::default(), &json!({ "abstract": "The looked-up abstract", "csl": { "title": "T", "abstract": "Short" }, "work": { "title": "T", "landingUrl": "https://example.org/t", "pdfUrl": "https://example.org/t.pdf" } })).unwrap();
        let f = c.clean_fields();
        assert_eq!(f["abstract"], "The looked-up abstract");
        assert_eq!(f["url"], "https://example.org/t");
        assert_eq!(f["oaUrl"], "https://example.org/t.pdf");
    }

    #[test]
    fn a_work_with_empty_values_is_read() {
        let c = candidate(&Default::default(), &json!({ "work": { "title": "T", "authors": null, "year": null, "ids": { "pmid": null }, "landingUrl": "https://example.org/t" } })).unwrap();
        assert_eq!(c.clean_fields()["url"], "https://example.org/t");
    }

    #[test]
    fn a_search_result_keeps_its_abstract_link_and_pdf() {
        let work = WebResult { title: "A work".into(), authors: vec!["Ada Lovelace".into()], year: Some(1843), abstract_: Some("Notes.".into()), doi: Some("10.1/a".into()), landing_url: Some("https://example.org/a".into()), pdf_url: Some("https://example.org/a.pdf".into()), ..Default::default() };
        let c = from_work(&work);
        let f = c.clean_fields();
        assert_eq!((f["abstract"].as_str(), f["url"].as_str(), f["oaUrl"].as_str()), (Some("Notes."), Some("https://example.org/a"), Some("https://example.org/a.pdf")));
        assert_eq!(c.creators[0].creator.family.as_deref(), Some("Lovelace"));
    }
}
