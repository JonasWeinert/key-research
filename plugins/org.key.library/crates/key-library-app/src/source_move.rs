// The source move (key-store ingest.rs): every "add to library" and "add to Inbox" hands one
// candidate here. A candidate is Key's camelCase fields, and may carry the record as another
// format describes it: `csl` (a CSL-JSON item, as a document's citations and Zotero, Mendeley or
// EndNote give it; read by org.key.citations' key-biblio through the host's `citations.text`
// seam, and only its plain fields while Citations is off) or `work` (a web or database search
// result, read by web search's reader through the host's `library.add` seam). The explicit
// fields win; the record fills what they leave out, and the whole candidate is kept with the
// source as its origin record.
//
// Commands:
//  - `source_ingest {candidate, origin, target: {to: library|inbox, collectionId?}, match?}`:
//    the matched-or-new source and what changed (`IngestResult`);
//  - `source_origins {id}`: who wrote each field, the records it was made from, open conflicts;
//  - `source_conflicts {id}`: the open conflicts as a metadata update proposal;
//  - `source_conflicts_resolve {id, apply, dismiss}`: takes chosen values, sets the rest aside;
//  - `source_conflict_counts {ids}`: sources with open conflicts.
use crate::{Library, arg, out};
use key_store::ingest::{Attachment, Candidate, CandidateCreator, ConflictDecision, IngestRequest, Target};
use serde_json::{Map, Value as Json, json};
use std::path::PathBuf;

/// A CSL-JSON item as a candidate: org.key.citations' reading of it, with what that reading
/// leaves out (ORCIDs, keywords as keywords, the URL as a link).
fn from_csl(library: &Library, item: &Map<String, Json>) -> Candidate {
    let read = library.citations.as_ref().and_then(|c| c("readCsl", &json!({ "item": item })).ok()).filter(|r| !r.is_null());
    let record = read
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

/// A web or database search result as a candidate: web search's reading of it (the host's
/// `library.add` `candidate`).
fn from_work(library: &Library, work: &Json) -> Result<Candidate, String> {
    let add = library.add.as_ref().ok_or("The search result is not readable: web search is not available")?;
    let candidate = add("candidate", &json!({ "work": work })).map_err(|e| e.message)?;
    serde_json::from_value(candidate).map_err(|e| format!("The search result is not readable: {e}"))
}

/// The candidate a caller sent: its own fields, filled from `csl` and `work` when it has them.
fn candidate(library: &Library, value: &Json) -> Result<Candidate, String> {
    let mut own = value.as_object().cloned().ok_or("The work to add is missing")?;
    let csl = own.remove("csl");
    let work = own.remove("work");
    let mut candidate: Candidate = serde_json::from_value(Json::Object(own)).map_err(|e| format!("The work to add is not readable: {e}"))?;
    if let Some(Json::Object(item)) = &csl {
        candidate.fill_from(&from_csl(library, item));
    }
    if let Some(work) = work.filter(|w| w.is_object()) {
        candidate.fill_from(&from_work(library, &work)?);
    }
    Ok(candidate)
}

/// `source_ingest` and the commands around a source's origins.
pub fn dispatch(library: &Library, command: &str, args: &Json) -> Option<Result<Json, String>> {
    let store = &library.store;
    Some(match command {
        "source_ingest" => (|| {
            let candidate = candidate(library, args.get("candidate").unwrap_or(&Json::Null))?;
            let target: Target = arg::<Option<Target>>(args, "target")?.unwrap_or_default();
            let origin = args.get("origin").cloned().filter(Json::is_object).unwrap_or_else(|| json!({ "kind": "unknown" }));
            let matching: Option<String> = arg(args, "match")?;
            let inbox_work = args.get("inboxWork").cloned().filter(Json::is_object);
            let request = IngestRequest { candidate, origin, target, matching, inbox_work };
            let mut result = store.ingest(&request)?;
            if let Some(id) = result.source_id.clone().filter(|_| result.state == "library") {
                if result.created || !result.changed.is_empty() {
                    // Indexing, then this source's lookup first.
                    library.imported_source(&id);
                }
                // A local file that came with it becomes the source's file when it has none.
                let has_file = result.source.as_ref().is_some_and(|s| s.file_path().is_some());
                let file = request.candidate.attachments.iter().find_map(|a| (a.kind == "file").then(|| a.path.clone()).flatten()).map(PathBuf::from).filter(|p| p.is_absolute() && p.is_file());
                if let (false, Some(path)) = (has_file, file) {
                    match library.attach_file(&id, &path) {
                        Ok(source) => result.source = Some(source),
                        Err(error) => eprintln!("Key: the file that came with a work could not be attached: {error}"),
                    }
                }
            }
            out(result)
        })(),
        "source_origins" => arg::<String>(args, "id").and_then(|id| out(store.source_origins(&store.resolve_source_id(&id)?)?)),
        "source_conflicts" => arg::<String>(args, "id").and_then(|id| out(store.conflict_proposal(&store.resolve_source_id(&id)?)?)),
        "source_conflict_counts" => arg::<Vec<String>>(args, "ids").and_then(|ids| out(store.conflict_counts(&ids)?)),
        "source_conflicts_resolve" => (|| {
            let mut decision: ConflictDecision = serde_json::from_value(args.clone()).map_err(|e| e.to_string())?;
            decision.id = store.resolve_source_id(&decision.id)?;
            let op = store.resolve_conflicts(&decision)?;
            library.wake_indexer();
            out(op)
        })(),
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use key_plugin::{Instance, Service};
    use std::sync::Arc;

    /// A library over a fresh store whose `library.add` reads a work as web search does (its
    /// landing page as the link, its PDF as the open-access copy).
    fn library() -> (tempfile::TempDir, Library) {
        let dir = tempfile::tempdir().unwrap();
        let store = key_store::Store::open(dir.path()).unwrap();
        let add: Service = Arc::new(|_method: &str, args: &Json| Ok(json!({ "title": args["work"]["title"], "url": args["work"]["landingUrl"], "oaUrl": args["work"]["pdfUrl"] })));
        (dir, Library::new(store, None, None, None, Some(add)))
    }

    /// Without Citations (no `citations.text`): the plain reading of a CSL item. The full
    /// reading (ORCIDs, keywords, dates) is org.key.citations' (its tests/host.rs).
    #[test]
    fn a_csl_item_is_read_plainly_while_citations_is_off() {
        let (_dir, library) = library();
        let item = json!({ "title": "Cash transfers", "DOI": "10.1/ct", "issued": { "date-parts": [[2021, 3, 4]] }, "author": [{ "family": "Doe", "given": "Jane" }] });
        let c = candidate(&library, &json!({ "csl": item })).unwrap();
        let f = c.clean_fields();
        assert_eq!((f["title"].clone(), f["doi"].clone(), f["year"].clone()), (json!("Cash transfers"), json!("10.1/ct"), json!(2021)));
        assert_eq!(c.creators[0].creator.family.as_deref(), Some("Doe"));
        library.stop();
    }

    #[test]
    fn explicit_fields_win_over_the_record_they_came_with() {
        let (_dir, library) = library();
        let c = candidate(&library, &json!({ "abstract": "The looked-up abstract", "csl": { "title": "T", "abstract": "Short" }, "work": { "title": "T", "landingUrl": "https://example.org/t", "pdfUrl": "https://example.org/t.pdf" } })).unwrap();
        let f = c.clean_fields();
        assert_eq!(f["abstract"], "The looked-up abstract");
        assert_eq!(f["url"], "https://example.org/t");
        assert_eq!(f["oaUrl"], "https://example.org/t.pdf");
        library.stop();
    }
}
