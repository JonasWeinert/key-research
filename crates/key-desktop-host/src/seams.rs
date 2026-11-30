// Seams this host provides to the plugin packages it links (key-plugin `Host::provide`;
// plugins.md §2.3). Each is named for what it offers, never for a consumer.
//
// `web.openalex`: web search's OpenAlex client (polite pool, the user's key as fallback,
// retries, its cache) and its readers of OpenAlex's answers:
//   get {path, params: [[name, value]…]} → the JSON body
//   parseWork <an OpenAlex work> → the work in web search's result shape, or null
//   filters <WebFilters> → OpenAlex `filter` values
//   fields → the work fields web search asks for
//
// `library.import`: the library's way in for what reference managers bring (org.key.zotero,
// org.key.endnote, org.key.bibtex):
//   attachFile {id, path} → the source with the file linked (a download is copied into the
//     workspace) and queued for indexing
//   imported → null; sources were added or changed: indexing and OpenAlex lookups start
use super::web_search::{WebSearch, filters::WebFilters, openalex};
use key_plugin::{Service, ServiceError};
use key_safe_http::CancellationToken;
use serde_json::{Value as Json, json};
use std::sync::Arc;

pub fn openalex(web: Arc<WebSearch>) -> Service {
    Arc::new(move |method: &str, args: &Json| match method {
        "get" => {
            let path = args["path"].as_str().ok_or_else(|| ServiceError::from("Name an OpenAlex path".to_string()))?;
            let params: Vec<(String, String)> = args["params"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|p| Some((p.get(0)?.as_str()?.to_string(), p.get(1)?.as_str()?.to_string())))
                .collect();
            let pairs: Vec<(&str, &str)> = params.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect();
            web.openalex_json(path, &pairs, &CancellationToken::active())
                .map_err(|e| ServiceError { message: e.message, retry_after_ms: e.retry_after.map(|d| d.as_millis() as i64) })
        }
        "parseWork" => Ok(openalex::parse_work(args).and_then(|w| serde_json::to_value(w).ok()).unwrap_or(Json::Null)),
        "filters" => {
            let filters: WebFilters = if args.is_null() { WebFilters::default() } else { serde_json::from_value(args.clone()).map_err(|e| ServiceError::from(e.to_string()))? };
            Ok(json!(openalex::filter_param(&filters)))
        }
        "fields" => Ok(json!(openalex::FIELDS)),
        other => Err(ServiceError::from(format!("web.openalex has no method {other}"))),
    })
}

pub fn library_import(store: key_store::Store, root: std::path::PathBuf, indexer: key_index::Indexer, lookups: super::openalex::OpenAlex) -> Service {
    Arc::new(move |method: &str, args: &Json| match method {
        "attachFile" => {
            let id = args["id"].as_str().ok_or_else(|| ServiceError::from("Name a source".to_string()))?;
            let path = args["path"].as_str().ok_or_else(|| ServiceError::from("Name a file".to_string()))?;
            let source = super::library_store::attach_file(&store, id, std::path::Path::new(path), &root)?;
            serde_json::to_value(source).map_err(|e| ServiceError::from(e.to_string()))
        }
        "imported" => {
            indexer.wake();
            lookups.wake();
            Ok(Json::Null)
        }
        other => Err(ServiceError::from(format!("library.import has no method {other}"))),
    })
}
