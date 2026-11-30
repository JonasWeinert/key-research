//! Bounded public HTTP fetch for source import; no browser, cookies or private-network access.
use key_safe_http::{
    CancellationToken, ContentTypePolicy, ContentTypeRule, ExactHostAllowlist, HttpError,
    HttpLimits, HttpPolicy, HttpRequest, SafeHttpClient, SchemePolicy,
};
use key_store::{Result, media::web_import::Resource};
pub fn fetch(raw: &str) -> Result<Resource> {
    let url = key_store::media::import::public_url(raw)?;
    let mut hosts = vec![url.host_str().ok_or("URL has no host")?.to_string()];
    let types = ContentTypePolicy::new(
        [
            "text/html",
            "application/xhtml+xml",
            "text/vtt",
            "text/plain",
            "application/x-subrip",
            "image/png",
            "image/jpeg",
            "image/gif",
            "image/webp",
            "image/tiff",
            "image/avif",
            "image/svg+xml",
            "image/bmp",
            "image/heic",
        ]
        .into_iter()
        .map(ContentTypeRule::exact)
        .collect::<std::result::Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?,
        false,
    )
    .map_err(|e| e.to_string())?;
    loop {
        let limits = HttpLimits {
            max_response_bytes: if key_store::media::import::url_kind(raw)? == "image" {
                100 * 1024 * 1024
            } else {
                8 * 1024 * 1024
            },
            max_redirects: 5,
            max_concurrent: 1,
            request_timeout: std::time::Duration::from_secs(30),
            ..Default::default()
        };
        let policy = HttpPolicy::new(
            ExactHostAllowlist::new(&hosts).map_err(|e| e.to_string())?,
            types.clone(),
        )
        .with_schemes(SchemePolicy::HttpAndHttps)
        .with_limits(limits)
        .map_err(|e| e.to_string())?;
        let request = HttpRequest::get(raw)
            .and_then(|r| r.with_header("user-agent", "Key/0.1 source importer"))
            .map_err(|e| e.to_string())?;
        match SafeHttpClient::new(policy).execute(request, &CancellationToken::active()) {
            Ok(response) => {
                if !(200..300).contains(&response.status()) {
                    return Err(format!("Source server returned HTTP {}", response.status()));
                }
                return Ok(Resource {
                    url: response.final_url().to_string(),
                    mime: response.content_type().unwrap_or("").to_string(),
                    bytes: response.body().to_vec(),
                });
            }
            Err(HttpError::HostDenied(host)) if hosts.len() < 5 && !hosts.contains(&host) => {
                hosts.push(host)
            }
            Err(error) => return Err(error.to_string()),
        }
    }
}
#[cfg(test)]
mod tests {
    #[test]
    fn rejects_private_and_executable_urls() {
        for url in [
            "file:///tmp/image.png",
            "javascript:alert(1)",
            "https://user:secret@example.org/a",
            "http://127.0.0.1/image.png",
        ] {
            assert!(super::fetch(url).is_err(), "{url}");
        }
    }
}
