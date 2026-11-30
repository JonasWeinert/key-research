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
// `library.indexer`: the library's indexer, told that values changed (wake → null).
//
// `scheduler.usage`: the kernel's ledger, booking what a plugin's work used
// (record {plugin, tokens} → null).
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

pub fn indexer(indexer: key_index::Indexer) -> Service {
    Arc::new(move |method: &str, _args: &Json| match method {
        "wake" => {
            indexer.wake();
            Ok(Json::Null)
        }
        other => Err(ServiceError::from(format!("library.indexer has no method {other}"))),
    })
}

pub fn usage() -> Service {
    Arc::new(move |method: &str, args: &Json| match method {
        "record" => {
            let plugin = args["plugin"].as_str().ok_or_else(|| ServiceError::from("Name the plugin".to_string()))?;
            super::scheduler_host::tokens(plugin, args["tokens"].as_u64().unwrap_or(0));
            Ok(Json::Null)
        }
        other => Err(ServiceError::from(format!("scheduler.usage has no method {other}"))),
    })
}
