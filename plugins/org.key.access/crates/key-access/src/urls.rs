//! Address checks and building.
use url::Url;

/// An http(s) address with a host and no credentials.
pub fn safe_url(value: &str) -> Option<Url> {
    let u = Url::parse(value).ok()?;
    if !matches!(u.scheme(), "https" | "http") || !u.username().is_empty() || u.password().is_some() || u.host_str().is_none() {
        return None;
    }
    Some(u)
}

/// The address over https. Publishers serve https; an http address (an old DOI's landing page)
/// sent through a library proxy comes back on the proxy's http host, which browsers warn about
/// and EZproxy cannot certify for a dotted host name.
pub fn https(value: &str) -> String {
    match safe_url(value) {
        Some(mut u) if u.scheme() == "http" && u.port().is_none() => {
            let _ = u.set_scheme("https");
            u.into()
        }
        _ => value.to_owned(),
    }
}

/// `base` with the pairs appended to its query, each percent-encoded.
pub fn query_url(base: &str, params: &[(&str, &str)]) -> String {
    let mut u = Url::parse(base).expect("valid internal endpoint");
    for (k, v) in params {
        u.query_pairs_mut().append_pair(k, v);
    }
    u.to_string()
}
