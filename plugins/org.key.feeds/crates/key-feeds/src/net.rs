// Feeds' own fetching (plugins.md: the kernel's safe HTTP client, `key-safe-http`): any public
// host over HTTP or HTTPS with the content types a feed or the page linking to it comes as, and,
// for tests and smokes only, a plain GET to a loopback mock (KEY_FEEDS_ALLOW_LOOPBACK=1).
use key_safe_http::{CancellationToken, ContentTypePolicy, ContentTypeRule, ExactHostAllowlist, HttpError, HttpLimits, HttpPolicy, HttpRequest, RateLimit, SafeHttpClient, SchemePolicy};
use std::{
    io::{Read, Write},
    net::{IpAddr, SocketAddr, TcpStream},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use url::Url;

const MAX_BYTES: usize = 8 * 1024 * 1024;
/// Each attempt gets this long; the caller's cancel stops it sooner.
const TIMEOUT: Duration = Duration::from_secs(15);
const USER_AGENT: &str = "Key/0.1 (scholarly web search)";

/// Whether a loopback address may be asked (a test's mock).
#[derive(Clone, Debug, PartialEq)]
pub struct Base {
    pub overridden: bool,
}

/// What came back.
#[derive(Clone, Debug, Default)]
pub struct Response {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

impl Response {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(n, _)| n.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
    }
    pub fn retry_after(&self) -> Option<Duration> {
        parse_retry_after(self.header("retry-after"), SystemTime::now())
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum SendError {
    Cancelled,
    Timeout,
    Failed(String),
}

/// Sends one GET (`feed_get`, or a test's recorded answers).
pub type Transport = dyn Fn(&Base, &Url, &[(&str, &str)], &CancellationToken) -> Result<Response, SendError> + Send + Sync;

pub fn is_loopback(url: &Url) -> bool {
    match url.host() {
        Some(url::Host::Ipv4(ip)) => ip.is_loopback(),
        Some(url::Host::Ipv6(ip)) => ip.is_loopback(),
        Some(url::Host::Domain(d)) => d.eq_ignore_ascii_case("localhost"),
        None => false,
    }
}

/// Content a feed can come as: RSS, Atom, RDF or plain XML, or the page that links to it
/// (feed discovery). Some servers send feeds as text/plain.
/// Also JSON (Wikidata's SPARQL answers) and the octet stream a GitHub release asset comes as
/// (the journal feeds list, journal_feeds.rs).
const FEED_TYPES: &[&str] = &["application/octet-stream", "application/rss+xml", "application/atom+xml", "application/rdf+xml", "application/xml", "text/xml", "text/html", "application/xhtml+xml", "text/plain", "application/x-rss+xml", "application/feed+json", "application/json"];

/// One GET of a feed or a page that may link to one, through the safe client: any public
/// host over HTTP or HTTPS (many journal feeds are still plain HTTP), following redirects to
/// other public hosts a few times. Conditional headers (If-None-Match, If-Modified-Since) are
/// passed on; a 304 comes back as it is.
pub fn feed_get(url: &Url, headers: &[(&str, &str)], cancel: &CancellationToken) -> Result<Response, SendError> {
    let failed = |e: HttpError| match e {
        HttpError::Cancelled => SendError::Cancelled,
        HttpError::Timeout(_) => SendError::Timeout,
        other => SendError::Failed(other.to_string()),
    };
    let host = url.host_str().ok_or_else(|| SendError::Failed("The address has no host".into()))?;
    let rules = FEED_TYPES.iter().filter_map(|t| ContentTypeRule::exact(*t).ok()).chain(ContentTypeRule::structured_suffix("xml").ok()).chain(ContentTypeRule::structured_suffix("json").ok());
    let types = ContentTypePolicy::new(rules, true).map_err(failed)?;
    // One client per feed's hosts, shared by every refresh (connections reused, limits held
    // across refreshes); a busy client queues a request briefly rather than failing it.
    let limits = HttpLimits {
        max_response_bytes: MAX_BYTES,
        max_redirects: 5,
        max_concurrent: 2,
        request_timeout: TIMEOUT,
        rate: RateLimit::new(120, Duration::from_secs(60)).map_err(failed)?,
        queue_timeout: TIMEOUT,
        ..HttpLimits::default()
    };
    let mut hosts = vec![host.to_string()];
    let response = loop {
        let policy = HttpPolicy::new(ExactHostAllowlist::new(&hosts).map_err(failed)?, types.clone())
            .with_schemes(SchemePolicy::HttpAndHttps)
            .with_limits(limits.clone())
            .map_err(failed)?;
        let mut request = HttpRequest::get(url.as_str()).and_then(|r| r.with_header("user-agent", FEED_AGENT)).map_err(failed)?;
        for (name, value) in headers {
            request = request.with_header(*name, *value).map_err(failed)?;
        }
        match SafeHttpClient::shared("feeds", policy).execute(request, cancel) {
            Ok(response) => break response,
            Err(HttpError::HostDenied(next)) if hosts.len() < 4 && !hosts.contains(&next) => hosts.push(next),
            Err(error) => return Err(failed(error)),
        }
    };
    Ok(Response {
        status: response.status(),
        headers: response.headers().iter().filter_map(|h| Some((h.name().to_string(), h.value_str()?.to_string()))).collect(),
        body: response.body().to_vec(),
    })
}
const FEED_AGENT: &str = "Key/0.1 (feed reader; +https://github.com/key-app)";

/// A plain HTTP/1.0 GET to a loopback mock (tests and smokes only).
pub fn loopback_get(url: &Url, headers: &[(&str, &str)], cancel: &CancellationToken) -> Result<Response, SendError> {
    loopback_request("GET", url, headers, None, cancel)
}

/// A plain HTTP/1.0 request to a loopback mock (tests and smokes only), with a JSON body for a POST.
fn loopback_request(method: &str, url: &Url, headers: &[(&str, &str)], body: Option<&[u8]>, cancel: &CancellationToken) -> Result<Response, SendError> {
    let failed = |e: std::io::Error| match e.kind() {
        std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock => SendError::Timeout,
        _ => SendError::Failed(format!("Couldn't reach {}: {e}", url.host_str().unwrap_or(""))),
    };
    let ip: IpAddr = match url.host() {
        Some(url::Host::Ipv4(ip)) => ip.into(),
        Some(url::Host::Ipv6(ip)) => ip.into(),
        _ => [127, 0, 0, 1].into(),
    };
    let address = SocketAddr::new(ip, url.port_or_known_default().unwrap_or(80));
    let mut stream = TcpStream::connect_timeout(&address, Duration::from_secs(4)).map_err(failed)?;
    stream.set_read_timeout(Some(Duration::from_millis(200))).map_err(failed)?;
    let mut path = url.path().to_string();
    if let Some(query) = url.query() {
        path = format!("{path}?{query}");
    }
    let mut head = format!("{method} {path} HTTP/1.0\r\nHost: {}\r\nAccept: application/json\r\nUser-Agent: {USER_AGENT}\r\n", url.host_str().unwrap_or(""));
    for (name, value) in headers {
        head.push_str(&format!("{name}: {value}\r\n"));
    }
    if let Some(body) = body {
        head.push_str(&format!("Content-Type: application/json\r\nContent-Length: {}\r\n", body.len()));
    }
    head.push_str("\r\n");
    stream.write_all(head.as_bytes()).map_err(failed)?;
    if let Some(body) = body {
        stream.write_all(body).map_err(failed)?;
    }
    let started = Instant::now();
    let mut raw = Vec::new();
    let mut chunk = [0u8; 16 * 1024];
    loop {
        if cancel.is_cancelled() {
            return Err(SendError::Cancelled);
        }
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
                raw.extend_from_slice(&chunk[..n]);
                if raw.len() > MAX_BYTES {
                    return Err(SendError::Failed("The answer is too large".into()));
                }
            }
            Err(e) if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) => {
                if started.elapsed() > TIMEOUT {
                    return Err(SendError::Timeout);
                }
            }
            Err(e) => return Err(failed(e)),
        }
    }
    parse_http(&raw).ok_or_else(|| SendError::Failed("The mock sent an unreadable answer".into()))
}

fn parse_http(raw: &[u8]) -> Option<Response> {
    let split = raw.windows(4).position(|w| w == b"\r\n\r\n")?;
    let head = std::str::from_utf8(&raw[..split]).ok()?;
    let mut lines = head.split("\r\n");
    let status = lines.next()?.split_whitespace().nth(1)?.parse().ok()?;
    let headers: Vec<(String, String)> = lines.filter_map(|l| l.split_once(':')).map(|(n, v)| (n.trim().to_string(), v.trim().to_string())).collect();
    let mut body = raw[split + 4..].to_vec();
    if headers.iter().any(|(n, v)| n.eq_ignore_ascii_case("transfer-encoding") && v.eq_ignore_ascii_case("chunked")) {
        let mut out = Vec::new();
        let mut rest = &body[..];
        while let Some(end) = rest.windows(2).position(|w| w == b"\r\n") {
            let size = usize::from_str_radix(std::str::from_utf8(&rest[..end]).ok()?.split(';').next()?.trim(), 16).ok()?;
            if size == 0 {
                break;
            }
            out.extend_from_slice(rest.get(end + 2..end + 2 + size)?);
            rest = rest.get(end + 4 + size..)?;
        }
        body = out;
    }
    Some(Response { status, headers, body })
}

const MAX_RETRY_AFTER_SECS: f64 = 86_400.0;

/// Retry-After as seconds or an HTTP date (IMF-fixdate).
pub fn parse_retry_after(value: Option<&str>, now: SystemTime) -> Option<Duration> {
    let value = value?.trim();
    if let Ok(seconds) = value.parse::<f64>() {
        return seconds.is_finite().then(|| Duration::from_secs_f64(seconds.clamp(0.0, MAX_RETRY_AFTER_SECS)));
    }
    // "Sun, 06 Nov 1994 08:49:37 GMT"
    let parts: Vec<&str> = value.split_whitespace().collect();
    let [_, day, month, year, time, _] = parts.as_slice() else { return None };
    let month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"].iter().position(|m| m.eq_ignore_ascii_case(month))? as i64 + 1;
    let (day, year): (i64, i64) = (day.parse().ok()?, year.parse().ok()?);
    let hms: Vec<i64> = time.split(':').map(|p| p.parse().ok()).collect::<Option<_>>()?;
    let [h, m, s] = hms.as_slice() else { return None };
    // Days from the civil date (Howard Hinnant's algorithm).
    let (y, mo) = if month <= 2 { (year.checked_sub(1)?, month + 9) } else { (year, month - 3) };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * mo + 2) / 5 + day - 1;
    let days = era.checked_mul(146097)?
        .checked_add(yoe * 365 + yoe / 4 - yoe / 100 + doy - 719468)?;
    let at = days.checked_mul(86400)?
        .checked_add(h.checked_mul(3600)?)?
        .checked_add(m.checked_mul(60)?)?
        .checked_add(*s)?;
    let now = i64::try_from(now.duration_since(UNIX_EPOCH).ok()?.as_secs()).ok()?;
    Some(Duration::from_secs(at.saturating_sub(now).clamp(0, MAX_RETRY_AFTER_SECS as i64) as u64))
}

#[cfg(test)]
mod retry_after_tests {
    use super::*;

    #[test]
    fn rejects_non_finite_and_overflowing_retry_after() {
        let now = UNIX_EPOCH + Duration::from_secs(4);
        assert_eq!(parse_retry_after(Some("inf"), now), None);
        assert_eq!(parse_retry_after(Some("-inf"), now), None);
        assert_eq!(parse_retry_after(Some("NaN"), now), None);
        assert_eq!(parse_retry_after(Some("-5"), now), Some(Duration::ZERO));
        assert_eq!(parse_retry_after(Some("1e300"), now), Some(Duration::from_secs(86_400)));
        assert_eq!(parse_retry_after(Some("Sun, 06 Nov 9999999999999999 08:49:37 GMT"), now), None);
    }
}

