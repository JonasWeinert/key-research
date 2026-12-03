// OpenAlex, through the `web.openalex` seam the host provides (org.key.web's client: the
// polite pool, the user's key as fallback, retries and its cache). Feeds never imports web
// search; it asks the seam by name, so the host decides who answers.
use key_plugin::{Service, ServiceError};
use key_safe_http::CancellationToken;
use serde_json::{Value as Json, json};
use std::time::Duration;

/// The seam's name.
pub const OPENALEX: &str = "web.openalex";

/// Why OpenAlex gave no answer (as web search's provider errors say it).
pub struct WebError {
    pub message: String,
    pub retry_after: Option<Duration>,
}

#[derive(Clone)]
pub struct Web(Option<Service>);

impl Web {
    pub fn new(service: Option<Service>) -> Self {
        Self(service)
    }

    fn call(&self, method: &str, args: Json) -> Result<Json, ServiceError> {
        match &self.0 {
            Some(service) => service(method, &args),
            None => Err(ServiceError::from("OpenAlex is not available".to_string())),
        }
    }

    /// One OpenAlex request (`works`, `sources`, `authors`, `topics`), as JSON.
    pub fn openalex_json(&self, path: &str, params: &[(&str, &str)], cancel: &CancellationToken) -> Result<Json, WebError> {
        if cancel.is_cancelled() {
            return Err(WebError { message: "Cancelled".into(), retry_after: None });
        }
        let params: Vec<[&str; 2]> = params.iter().map(|(k, v)| [*k, *v]).collect();
        // Feeds' OpenAlex alerts are background work: they wait behind the person's searches
        // and lookups at OpenAlex's shared gate (key-safe-http), unless the caller said otherwise.
        let priority = key_safe_http::explicit_priority().unwrap_or(key_safe_http::Priority::Background);
        key_safe_http::with_priority(priority, || self.call("get", json!({ "path": path, "params": params })))
            .map_err(|e| WebError { message: e.message, retry_after: e.retry_after_ms.map(|ms| Duration::from_millis(ms.max(0) as u64)) })
    }

    /// An OpenAlex work in web search's result shape; `None` when it has no title.
    pub fn parse_work(&self, raw: &Json) -> Option<Json> {
        self.call("parseWork", raw.clone()).ok().filter(|w| !w.is_null())
    }

    /// A saved search's filters (web search's `WebFilters`) as OpenAlex `filter` values.
    pub fn filter_param(&self, filters: &Json) -> Result<Vec<String>, String> {
        let out = self.call("filters", filters.clone()).map_err(|e| e.message)?;
        Ok(out.as_array().into_iter().flatten().filter_map(Json::as_str).map(String::from).collect())
    }

    /// The work fields web search asks OpenAlex for.
    pub fn fields(&self) -> String {
        self.call("fields", Json::Null).ok().and_then(|f| f.as_str().map(String::from)).unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    #[test]
    fn openalex_alerts_run_at_background_priority_unless_the_caller_said() {
        let seen: Arc<Mutex<Vec<key_safe_http::Priority>>> = Arc::default();
        let record = seen.clone();
        let service: Service = Arc::new(move |_: &str, _: &Json| {
            record.lock().unwrap().push(key_safe_http::current_priority());
            Ok(json!({}))
        });
        let web = Web::new(Some(service));
        web.openalex_json("works", &[], &CancellationToken::active()).ok();
        key_safe_http::with_priority(key_safe_http::Priority::Interactive, || web.openalex_json("works", &[], &CancellationToken::active())).ok();
        assert_eq!(*seen.lock().unwrap(), [key_safe_http::Priority::Background, key_safe_http::Priority::Interactive]);
    }
}
