//! Where a DOI link points first. Only doi.org is asked; the publisher never is.
use crate::{Endpoint, Request, Transport, json, urls::safe_url};

const RESOLVERS: &[&str] = &["doi.org", "dx.doi.org", "www.doi.org"];

/// The DOI path of a doi.org link (still percent-encoded), e.g. `10.1016/j.cell.2020.01.001`.
pub fn doi_path(url: &str) -> Option<String> {
    let u = safe_url(url)?;
    if !RESOLVERS.contains(&u.host_str()?) {
        return None;
    }
    let path = u.path().trim_start_matches('/');
    (path.starts_with("10.") && path.contains('/')).then(|| path.to_string())
}

/// The address the DOI's record names: the first hop of the link, taken no further.
pub fn first_hop(transport: &dyn Transport, doi_path: &str) -> Result<String, String> {
    let record = json(transport, &Request { endpoint: Endpoint::DoiHandle, path: doi_path.into(), query: vec![("type".into(), "URL".into())], body: None })?;
    record["values"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|v| v["type"] == "URL")
        .filter_map(|v| v["data"]["value"].as_str())
        .find_map(|value| safe_url(value.trim()).map(String::from))
        .ok_or_else(|| "The DOI's record names no web address".to_string())
}
