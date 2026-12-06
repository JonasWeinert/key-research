//! `library.source.split` (roadmap L7): a book broken into chapter references. The chapters come
//! from the book's PDF contents (PDFium's outline, through the host's `pdf.text` seam) or, without
//! them, from Crossref's `book-chapter` works with the book's ISBN; or the caller names them.
//! Adding is key-store's (`key_store::parts`): one journaled operation, chapters paired as parts.
use crate::lookups;
use key_plugin::{Service, Store, arg};
use key_store::parts::{Chapter, chapters_from_contents, chapters_from_crossref};
use serde_json::{Value as Json, json};

/// The chapters the book's PDF contents list.
fn from_pdf(store: &Store, text: Option<&Service>, id: &str) -> Result<Vec<Chapter>, String> {
    let source = store.source(id)?.ok_or("Source not found")?;
    let (Some(path), Some(text)) = (source.file_path().filter(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("pdf"))), text) else { return Ok(Vec::new()) };
    let opened = text("open", &json!({ "path": path.to_string_lossy() })).map_err(|e| e.message)?;
    let _ = text("close", &json!({ "id": opened["id"] }));
    let toc: Vec<(String, usize, u16)> = opened["toc"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|t| Some((t["title"].as_str()?.to_string(), t["page"].as_u64()? as usize, t["depth"].as_u64().unwrap_or(0) as u16)))
        .collect();
    Ok(chapters_from_contents(&toc, opened["pages"].as_u64().unwrap_or(0) as usize))
}

/// The chapters Crossref lists for the book's ISBNs.
fn from_crossref(store: &Store, id: &str, mailto: &str) -> Result<Vec<Chapter>, String> {
    let source = store.source(id)?.ok_or("Source not found")?;
    let isbns: Vec<String> = source.field("isbn").unwrap_or_default().split([',', ';', ' ']).map(|i| i.replace('-', "")).filter(|i| i.len() >= 10).collect();
    for isbn in isbns {
        let items: Vec<Json> = if let Some(dir) = lookups::fixtures() {
            std::fs::read_to_string(dir.join("crossref-chapters.json")).ok().and_then(|t| serde_json::from_str::<Json>(&t).ok()).and_then(|v| v["message"]["items"].as_array().cloned()).unwrap_or_default()
        } else {
            let filter = format!("isbn:{isbn},type:book-chapter");
            let query = [("filter", filter.as_str()), ("rows", "200"), ("select", "DOI,title,author,page")];
            let response = key_reference::crossref_get("works", &query, Some(mailto))?;
            match response.status {
                200..=299 => serde_json::from_slice::<Json>(&response.body).map_err(|e| format!("Crossref sent an unreadable answer: {e}"))?["message"]["items"].as_array().cloned().unwrap_or_default(),
                404 => Vec::new(),
                status => return Err(format!("Crossref returned HTTP {status}")),
            }
        };
        let chapters = chapters_from_crossref(&items);
        if !chapters.is_empty() {
            return Ok(chapters);
        }
    }
    Ok(Vec::new())
}

/// `{id, from?: "auto" | "pdf" | "crossref", chapters?, preview?}`: the chapters found (and
/// where), added unless `preview`; named `chapters` are added as given.
pub fn split(store: &Store, text: Option<&Service>, mailto: &str, args: &Json) -> Result<Json, String> {
    let id: String = arg(args, "id")?;
    let given: Option<Vec<Chapter>> = arg(args, "chapters")?;
    let preview = arg::<Option<bool>>(args, "preview")?.unwrap_or(false);
    let from = arg::<Option<String>>(args, "from")?.unwrap_or_else(|| "auto".into());
    let (chapters, found_in) = match given {
        Some(chapters) => (chapters, "given"),
        None => {
            let pdf = if from == "crossref" { Vec::new() } else { from_pdf(store, text, &id)? };
            if !pdf.is_empty() {
                (pdf, "pdf")
            } else if from == "pdf" {
                (Vec::new(), "pdf")
            } else {
                (from_crossref(store, &id, mailto)?, "crossref")
            }
        }
    };
    if preview || chapters.is_empty() {
        return Ok(json!({ "from": found_in, "chapters": chapters, "ids": [], "skipped": [] }));
    }
    let split = store.split_source(&id, &chapters)?;
    let mut out = serde_json::to_value(&split).map_err(|e| e.to_string())?;
    out["from"] = json!(found_in);
    out["chapters"] = json!(chapters);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    #[test]
    fn a_book_pdf_is_split_by_its_contents_and_previewed_first() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let pdf = dir.path().join("book.pdf");
        std::fs::write(&pdf, b"%PDF").unwrap();
        let input = serde_json::from_value(json!({"kind": "pdf", "itemType": "edited-volume", "title": "Methods", "filePath": pdf.to_string_lossy()})).unwrap();
        let id = store.insert_source(input).unwrap().id;
        let text: Service = Arc::new(|method: &str, _: &Json| -> Result<Json, key_plugin::ServiceError> {
            Ok(match method {
                "open" => json!({"id": "d", "pages": 30, "toc": [{"title": "Contents", "page": 2, "depth": 0}, {"title": "Sampling", "page": 4, "depth": 0}, {"title": "Measurement", "page": 15, "depth": 0}]}),
                _ => Json::Null,
            })
        });
        let preview = split(&store, Some(&text), "", &json!({"id": id, "preview": true})).unwrap();
        assert_eq!((preview["from"].as_str(), preview["chapters"][1]["pdfPages"].clone()), (Some("pdf"), json!([16, 30])));
        assert!(store.parts_of(&id).unwrap().is_empty());
        let added = split(&store, Some(&text), "", &json!({"id": id})).unwrap();
        assert_eq!(added["ids"].as_array().unwrap().len(), 2);
        assert_eq!(store.parts_of(&id).unwrap()[0].1.pdf_pages, Some([5, 15]));
    }
}
