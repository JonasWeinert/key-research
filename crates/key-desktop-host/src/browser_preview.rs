//! Read-only browser preview; main only supplies a temporary HTML path and bounded intent.
use super::{source_move, web_search};
use key_store::{
    Store,
    web_meta::{MAX_HTML_BYTES, preview::Preview},
};
use serde_json::Value;
use std::io::Read;

pub fn preview(
    store: &Store,
    web: &web_search::WebSearch,
    args: &Value,
) -> Result<Preview, String> {
    let url = args["url"].as_str().ok_or("Missing page URL")?;
    let page = matches!(
        args["kind"].as_str().unwrap_or("page"),
        "page" | "selection"
    );
    let html = if page {
        let path = args["htmlPath"].as_str().ok_or("Missing captured HTML")?;
        let mut bytes = Vec::new();
        std::fs::File::open(path)
            .map_err(|e| e.to_string())?
            .take((MAX_HTML_BYTES + 1) as u64)
            .read_to_end(&mut bytes)
            .map_err(|e| e.to_string())?;
        if bytes.len() > MAX_HTML_BYTES {
            return Err("Page exceeds 8 MiB".into());
        }
        String::from_utf8(bytes).map_err(|e| e.to_string())?
    } else {
        String::new()
    };
    key_store::web_meta::preview::preview(
        store,
        &html,
        url,
        args["enrich"].as_bool().unwrap_or(true),
        |ids| {
            for (field, kind) in [
                ("doi", "doi"),
                ("arxivId", "arxiv"),
                ("pmid", "pmid"),
                ("pmcid", "pmcid"),
                ("isbn", "isbn"),
            ] {
                let Some(value) = ids.get(field) else {
                    continue;
                };
                let id = key_store::smart_query::Identifier {
                    kind,
                    value: value.clone(),
                };
                if let Some((work, extra)) = web_search::identifiers::resolve(web, &id)? {
                    let mut candidate = source_move::from_work(&work);
                    if let Some(extra) = extra.as_object() {
                        for (k, v) in extra {
                            if !v.is_null() {
                                candidate.fields.insert(k.clone(), v.clone());
                            }
                        }
                    }
                    candidate
                        .fields
                        .entry(field)
                        .or_insert_with(|| serde_json::json!(value));
                    return Ok(Some((
                        candidate,
                        serde_json::json!({"kind":"registry","provider":work.provider,"identifier":id}),
                    )));
                }
            }
            Ok(None)
        },
    )
}

#[cfg(test)]
mod tests {
    use super::super::web_search::tests::Recorded;
    use super::*;
    use serde_json::json;
    #[test]
    fn preview_reads_bounded_html_without_saving_or_network_when_disabled() {
        let directory = tempfile::tempdir().unwrap();
        let store = Store::open(directory.path()).unwrap();
        let file = directory.path().join("captured.html");
        std::fs::write(
            &file,
            "<meta name=citation_title content=Work><meta name=citation_doi content=10.1234/work>",
        )
        .unwrap();
        let (calls, web) = Recorded::new(vec![]).search();
        let p=preview(&store,&web,&json!({"htmlPath":file,"url":"https://publisher.test/work","kind":"page","enrich":false})).unwrap();
        assert_eq!(p.extracted.candidate.fields["title"], "Work");
        assert_eq!(store.summary().unwrap().0, 0);
        assert!(calls.lock().unwrap().urls.is_empty());
        std::fs::write(&file, "x".repeat(MAX_HTML_BYTES + 1)).unwrap();
        assert!(preview(&store,&web,&json!({"htmlPath":file,"url":"https://publisher.test/work","kind":"page","enrich":false})).is_err());
    }
    #[test]
    fn a_link_does_not_borrow_the_referring_article_metadata() {
        let directory = tempfile::tempdir().unwrap();
        let store = Store::open(directory.path()).unwrap();
        let (_, web) = Recorded::new(vec![]).search();
        let p=preview(&store,&web,&json!({"htmlPath":"not read for a link","url":"https://target.test/item","kind":"link","enrich":false})).unwrap();
        assert_eq!(
            p.extracted.candidate.fields["url"],
            "https://target.test/item"
        );
        assert_eq!(p.extracted.candidate.fields["title"], "target.test");
    }
}
