//! Address checks.
use url::Url;

/// An http(s) address with a host and no credentials.
pub fn safe_url(value: &str) -> Option<Url> {
    let u = Url::parse(value).ok()?;
    if !matches!(u.scheme(), "https" | "http") || !u.username().is_empty() || u.password().is_some() || u.host_str().is_none() {
        return None;
    }
    Some(u)
}
