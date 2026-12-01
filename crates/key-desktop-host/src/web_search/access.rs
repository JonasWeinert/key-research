// The network for institutional access (org.key.access, plugins/org.key.access/crates/key-access):
// the plugin routes an article through the reader's institution itself and asks the host only for
// its three services, each through web search's bounded client and each redirectable to a local
// mock: SeamlessAccess (KEY_WEB_SEAMLESSACCESS_URL), the UK federation's sign-in address
// generator (KEY_WEB_WUGEN_URL) and doi.org's record of a DOI (KEY_WEB_DOI_URL). The publisher
// itself is never fetched here. Good answers are kept in memory for a while; nothing is written to
// disk. The plugin reaches this through the host's `metadata.scholarAccess` seam (seams.rs).
use super::WebSearch;
use super::http::{Base, SendError};
use key_safe_http::CancellationToken;
use url::Url;

/// What the plugin may ask: a service by name, with its public address (when no mock is named).
pub struct Asked<'a> {
    pub service: &'a str,
    pub base: &'a str,
    pub path: &'a str,
    pub query: &'a [(String, String)],
    pub body: Option<&'a [u8]>,
}

/// The environment variable that redirects a service to a local mock. Only these three
/// services are reached for access.
fn mock_var(service: &str) -> Result<&'static str, String> {
    match service {
        "seamlessAccess" => Ok("KEY_WEB_SEAMLESSACCESS_URL"),
        "wugen" => Ok("KEY_WEB_WUGEN_URL"),
        "doiHandle" => Ok("KEY_WEB_DOI_URL"),
        other => Err(format!("Institutional access does not ask {other}")),
    }
}

/// One request, through the web search's transport; a good answer is remembered.
pub fn send(web: &WebSearch, asked: &Asked) -> Result<(u16, Vec<u8>), String> {
    let var = mock_var(asked.service)?;
    let public = Url::parse(asked.base).map_err(|e| e.to_string())?;
    if public.scheme() != "https" {
        return Err("A service's address must be https".into());
    }
    let base = Base::from_env(var, asked.base);
    let query: Vec<(&str, &str)> = asked.query.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect();
    let url = base.url(asked.path, &query)?;
    let key = format!("{url}\n{}", asked.body.map(String::from_utf8_lossy).unwrap_or_default());
    if let Some(body) = web.access_cache.get(&key) {
        return Ok((200, body));
    }
    let cancel = CancellationToken::active();
    let answer = match asked.body {
        Some(body) => (web.post)(&base, &url, &[], body, &cancel),
        None => (web.transport)(&base, &url, &[], &cancel),
    };
    let answer = answer.map_err(|e| match e {
        SendError::Cancelled => "Cancelled".to_string(),
        SendError::Timeout => "The request timed out".to_string(),
        SendError::Failed(message) => message,
    })?;
    if (200..300).contains(&answer.status) {
        web.access_cache.set(key, answer.body.clone());
    }
    Ok((answer.status, answer.body))
}
