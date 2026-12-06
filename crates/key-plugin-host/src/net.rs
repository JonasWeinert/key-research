//! The `net` service's transport (plugins.md §2.7, §3.2–3.4): one HTTPS hop for a plugin
//! through Key's safe HTTP (`key-safe-http`), after the kernel's `net.decide` allowed its
//! URL. Main calls `net.fetch` once per hop and decides every redirect itself, so a WASM
//! plugin's `net` import and a JS worker's `key.net.fetch` share one path.
//!
//! Each hop's client allows exactly the request URL's host, pins the addresses it resolved
//! and refuses non-public ones (DNS rebinding cannot reach this Mac or the LAN). Per plugin:
//! at most [`NetLimits::concurrent`] hops at once and [`NetLimits::per_minute`] a minute;
//! bodies are bounded both ways. The person's cookies and credentials are never sent: those
//! headers, and the ones the transport controls, are dropped.
//!
//! When a plugin stops (unloaded or turned off), [`NetService::stop`] cancels its hops in
//! flight: a queued or streaming hop ends at once with `cancelled`, and later hops start afresh.
use crate::bridge::CallError;
use base64::Engine as _;
use key_safe_http::{
    CancellationSource, CancellationToken, ContentTypePolicy, ExactHostAllowlist, HttpError, HttpLimits, HttpMethod, HttpPolicy, HttpRequest, HttpTransport, MonotonicClock, RateLimit,
    ReqwestTransport, RequestHeader, Resolver, SafeHttpClient, SystemClock, SystemResolver,
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::{BTreeMap, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// One hop as main sends it.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FetchRequest {
    pub method: String,
    pub url: String,
    #[serde(default)]
    pub headers: Vec<FetchHeader>,
    /// Base64.
    #[serde(default)]
    pub body: Option<String>,
    /// Set by main, never by the plugin: the kernel allowed this hop to this computer's
    /// loopback on this port (the plugin's `localService` grant, `net.decide`).
    #[serde(default)]
    pub local_port: Option<u16>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct FetchHeader {
    pub name: String,
    pub value: String,
}

/// The service's budgets.
#[derive(Clone, Copy, Debug)]
pub struct NetLimits {
    /// Hops in flight per plugin.
    pub concurrent: usize,
    /// Hops per plugin in any minute.
    pub per_minute: usize,
    pub request_bytes: usize,
    pub response_bytes: usize,
    /// One hop, connection to last byte.
    pub timeout: Duration,
}

impl Default for NetLimits {
    fn default() -> Self {
        Self { concurrent: 4, per_minute: 60, request_bytes: 1024 * 1024, response_bytes: 8 * 1024 * 1024, timeout: Duration::from_secs(30) }
    }
}

#[derive(Default)]
struct Budget {
    active: usize,
    hops: VecDeque<Duration>,
}

pub struct NetService {
    resolver: Arc<dyn Resolver>,
    transport: Arc<dyn HttpTransport>,
    clock: Arc<dyn MonotonicClock>,
    limits: NetLimits,
    budgets: Mutex<BTreeMap<String, Budget>>,
    /// Each plugin's cancel for its hops in flight; replaced once used.
    stops: Mutex<BTreeMap<String, CancellationSource>>,
}

/// Request headers a plugin may not set: the person's credentials and what the transport owns.
fn dropped_header(name: &str) -> bool {
    matches!(
        name,
        "cookie" | "authorization" | "host" | "accept-encoding" | "connection" | "content-length" | "keep-alive" | "te" | "trailer" | "transfer-encoding" | "upgrade"
    ) || name.starts_with("proxy-")
}

fn fail(code: &str, message: impl Into<String>) -> CallError {
    CallError::new(code, message)
}

fn http_error(error: HttpError, limits: &NetLimits) -> CallError {
    match error {
        HttpError::SchemeDenied(_) | HttpError::HostDenied(_) | HttpError::LocalhostDenied(_) | HttpError::AddressDenied(_) => fail("scope_denied", format!("Plugins reach public HTTPS addresses only ({error})")),
        HttpError::Timeout(_) => fail("timed_out", format!("The request took longer than {} s", limits.timeout.as_secs())),
        HttpError::RateLimited { .. } | HttpError::ConcurrencyLimit { .. } => fail("rate_limited", error.to_string()),
        HttpError::InvalidRequest(_) | HttpError::InvalidUrl(_) | HttpError::RequestTooLarge { .. } => fail("invalid_params", error.to_string()),
        HttpError::Cancelled => fail("cancelled", "The plugin stopped"),
        HttpError::ResponseTooLarge { .. } => fail("execution_failed", format!("The response is larger than {} MB", limits.response_bytes / (1024 * 1024))),
        other => fail("execution_failed", other.to_string()),
    }
}

/// Releases a plugin's in-flight slot when the hop ends, however it ends.
struct Slot<'a> {
    service: &'a NetService,
    plugin: String,
}
impl Drop for Slot<'_> {
    fn drop(&mut self) {
        let mut budgets = self.service.budgets.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        if let Some(b) = budgets.get_mut(&self.plugin) {
            b.active = b.active.saturating_sub(1);
        }
    }
}

impl Default for NetService {
    fn default() -> Self {
        Self::new()
    }
}

impl NetService {
    /// The real resolver and the address-pinning reqwest transport.
    pub fn new() -> Self {
        Self::with_components(Arc::new(SystemResolver), Arc::new(ReqwestTransport), Arc::new(SystemClock::default()), NetLimits::default())
    }

    pub fn with_components(resolver: Arc<dyn Resolver>, transport: Arc<dyn HttpTransport>, clock: Arc<dyn MonotonicClock>, limits: NetLimits) -> Self {
        Self { resolver, transport, clock, limits, budgets: Mutex::new(BTreeMap::new()), stops: Mutex::new(BTreeMap::new()) }
    }

    /// Cancels the plugin's hops in flight (it was unloaded or turned off). True when one ran.
    pub fn stop(&self, plugin: &str) -> bool {
        let source = self.stops.lock().unwrap_or_else(std::sync::PoisonError::into_inner).remove(plugin);
        source.inspect(CancellationSource::cancel).is_some()
    }

    fn stop_token(&self, plugin: &str) -> CancellationToken {
        self.stops.lock().unwrap_or_else(std::sync::PoisonError::into_inner).entry(plugin.to_string()).or_default().token()
    }

    /// Takes one of the plugin's slots: refused when it has too many hops in flight or used
    /// its minute's allowance.
    fn acquire(&self, plugin: &str) -> Result<Slot<'_>, CallError> {
        let now = self.clock.now();
        let mut budgets = self.budgets.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let b = budgets.entry(plugin.to_string()).or_default();
        while b.hops.front().is_some_and(|t| now.saturating_sub(*t) >= Duration::from_secs(60)) {
            b.hops.pop_front();
        }
        if b.active >= self.limits.concurrent {
            return Err(fail("rate_limited", format!("{plugin} already has {} requests in flight", self.limits.concurrent)));
        }
        if b.hops.len() >= self.limits.per_minute {
            return Err(fail("rate_limited", format!("{plugin} made {} requests in the last minute; try again shortly", self.limits.per_minute)));
        }
        b.hops.push_back(now);
        b.active += 1;
        Ok(Slot { service: self, plugin: plugin.to_string() })
    }

    /// One hop. A redirect is answered with its absolute `location`, never followed.
    pub fn fetch(&self, plugin_id: &str, request: &FetchRequest) -> Result<Value, CallError> {
        let method = match request.method.to_ascii_uppercase().as_str() {
            "GET" => HttpMethod::Get,
            "HEAD" => HttpMethod::Head,
            "POST" => HttpMethod::Post,
            "PUT" => HttpMethod::Put,
            "PATCH" => HttpMethod::Patch,
            "DELETE" => HttpMethod::Delete,
            other => return Err(fail("invalid_params", format!("{other} is not a method plugins may use"))),
        };
        let url = url::Url::parse(&request.url).map_err(|e| fail("invalid_params", format!("Invalid URL: {e}")))?;
        // A local service the kernel allowed: exactly that loopback port, HTTP or HTTPS.
        let local = match request.local_port {
            Some(port) => {
                let loopback = matches!(url.host(), Some(url::Host::Ipv4(a)) if a == std::net::Ipv4Addr::LOCALHOST)
                    || matches!(url.host(), Some(url::Host::Ipv6(a)) if a == std::net::Ipv6Addr::LOCALHOST)
                    || matches!(url.host(), Some(url::Host::Domain(d)) if d.trim_end_matches('.').eq_ignore_ascii_case("localhost"));
                if !loopback || url.port() != Some(port) || !matches!(url.scheme(), "http" | "https") {
                    return Err(fail("scope_denied", "The local service grant covers this computer's loopback on its port only"));
                }
                Some(port)
            }
            None => None,
        };
        if local.is_none() && url.scheme() != "https" {
            return Err(fail("scope_denied", "Plugins fetch over HTTPS only"));
        }
        let host = url.host_str().filter(|h| !h.is_empty()).ok_or_else(|| fail("invalid_params", "The URL names no host"))?;
        let body = match request.body.as_deref().filter(|b| !b.is_empty()) {
            None => Vec::new(),
            Some(b) => base64::engine::general_purpose::STANDARD.decode(b).map_err(|e| fail("invalid_params", format!("The body is not base64: {e}")))?,
        };
        if body.len() > self.limits.request_bytes {
            return Err(fail("invalid_params", format!("The request body is larger than {} MB", self.limits.request_bytes / (1024 * 1024))));
        }
        let mut http = HttpRequest::new(method, url.as_str()).map_err(|e| fail("invalid_params", e.to_string()))?;
        for h in &request.headers {
            let name = h.name.trim().to_ascii_lowercase();
            if dropped_header(&name) {
                continue;
            }
            RequestHeader::new(&name, h.value.clone()).map_err(|e| fail("invalid_params", e.to_string()))?;
            http = http.with_header(name, h.value.clone()).map_err(|e| fail("invalid_params", e.to_string()))?;
        }
        if !body.is_empty() {
            http = http.with_body(body).map_err(|e| fail("invalid_params", e.to_string()))?;
        }
        // Exactly this hop's host; a private or local literal cannot even be allowed.
        let hosts = match local {
            Some(_) => ExactHostAllowlist::none(),
            None => ExactHostAllowlist::new([host]).map_err(|e| fail("scope_denied", format!("Plugins reach public HTTPS addresses only ({e})")))?,
        };
        let limits = HttpLimits {
            // The body, plus room for the URL and headers.
            max_request_bytes: self.limits.request_bytes + 64 * 1024,
            max_response_bytes: self.limits.response_bytes,
            max_response_header_bytes: 64 * 1024,
            max_redirects: 0,
            // The service keeps each plugin's own concurrency and rate (below).
            max_concurrent: self.limits.concurrent.max(1),
            resolve_timeout: Duration::from_secs(10).min(self.limits.timeout),
            connect_timeout: Duration::from_secs(10).min(self.limits.timeout),
            request_timeout: self.limits.timeout,
            rate: RateLimit { requests: self.limits.per_minute.max(1), window: Duration::from_secs(60) },
            queue_timeout: Duration::ZERO,
        };
        let policy = HttpPolicy::new(hosts, ContentTypePolicy::any()).with_manual_redirects(true).allowing_loopback_ports(local).with_limits(limits).map_err(|e| fail("execution_failed", e.to_string()))?;
        let _slot = self.acquire(plugin_id)?;
        let client = SafeHttpClient::with_components(policy, self.resolver.clone(), self.transport.clone(), self.clock.clone());
        let response = client.execute(http, &self.stop_token(plugin_id)).map_err(|e| http_error(e, &self.limits))?;
        let headers: Vec<Value> = response.headers().iter().map(|h| json!({"name": h.name(), "value": String::from_utf8_lossy(h.value())})).collect();
        let mut reply = json!({
            "status": response.status(),
            "headers": headers,
            "body": base64::engine::general_purpose::STANDARD.encode(response.body()),
        });
        if (300..400).contains(&response.status())
            && let Some(location) = response.header("location").and_then(|h| h.value_str())
        {
            let next = url.join(location).map_err(|e| fail("execution_failed", format!("The redirect's Location is invalid: {e}")))?;
            reply["location"] = json!(next.to_string());
        }
        Ok(reply)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use key_safe_http::{ResolveRequest, TransportHeader, TransportRequest, TransportResponse};
    use std::io::{Cursor, Read};
    use std::net::{IpAddr, Ipv4Addr};
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::{Condvar, Mutex};

    const PUBLIC: IpAddr = IpAddr::V4(Ipv4Addr::new(93, 184, 216, 34));

    #[derive(Default)]
    struct Clock(AtomicU64);
    impl MonotonicClock for Clock {
        fn now(&self) -> Duration {
            Duration::from_millis(self.0.load(Ordering::Acquire))
        }
    }

    struct Dns(Vec<(String, IpAddr)>);
    impl Resolver for Dns {
        fn resolve(&self, request: ResolveRequest) -> Result<Vec<IpAddr>, HttpError> {
            let found: Vec<IpAddr> = self.0.iter().filter(|(h, _)| h == request.host()).map(|(_, a)| *a).collect();
            if found.is_empty() { Err(HttpError::Resolve("no answer".into())) } else { Ok(found) }
        }
    }

    struct Reply {
        status: u16,
        headers: Vec<(&'static str, String)>,
        body: Vec<u8>,
    }
    #[derive(Default)]
    struct Transport {
        replies: Mutex<VecDeque<Reply>>,
        seen: Mutex<Vec<TransportRequest>>,
    }
    impl Transport {
        fn push(&self, status: u16, headers: Vec<(&'static str, String)>, body: &[u8]) {
            self.replies.lock().unwrap().push_back(Reply { status, headers, body: body.to_vec() });
        }
    }
    impl HttpTransport for Transport {
        fn execute(&self, request: TransportRequest) -> Result<TransportResponse, HttpError> {
            self.seen.lock().unwrap().push(request);
            let r = self.replies.lock().unwrap().pop_front().ok_or_else(|| HttpError::Transport("no reply".into()))?;
            Ok(TransportResponse {
                status: r.status,
                headers: r.headers.into_iter().map(|(n, v)| TransportHeader { name: n.into(), value: v.into_bytes() }).collect(),
                body: Box::new(Cursor::new(r.body)) as Box<dyn Read + Send>,
            })
        }
    }

    fn service(transport: Arc<dyn HttpTransport>, clock: Arc<Clock>, limits: NetLimits) -> NetService {
        let dns = Dns(vec![("api.example.org".into(), PUBLIC), ("evil.example.org".into(), IpAddr::V4(Ipv4Addr::LOCALHOST)), ("lan.example.org".into(), IpAddr::V4(Ipv4Addr::new(192, 168, 1, 2)))]);
        NetService::with_components(Arc::new(dns), transport, clock, limits)
    }

    fn get(url: &str) -> FetchRequest {
        FetchRequest { method: "GET".into(), url: url.into(), headers: vec![], body: None, local_port: None }
    }
    fn b64(bytes: &[u8]) -> String {
        base64::engine::general_purpose::STANDARD.encode(bytes)
    }

    #[test]
    fn one_hop_with_body_round_trip_and_pinned_address() {
        let t = Arc::new(Transport::default());
        t.push(201, vec![("content-type", "application/json".into())], b"{\"ok\":true}");
        let s = service(t.clone(), Arc::default(), NetLimits::default());
        let request = FetchRequest { method: "POST".into(), url: "https://api.example.org/v1?q=1".into(), headers: vec![FetchHeader { name: "Content-Type".into(), value: "application/json".into() }], body: Some(b64(b"{\"a\":1}")), local_port: None };
        let reply = s.fetch("org.example.a", &request).unwrap();
        assert_eq!(reply["status"], 201);
        assert_eq!(base64::engine::general_purpose::STANDARD.decode(reply["body"].as_str().unwrap()).unwrap(), b"{\"ok\":true}");
        assert!(reply.get("location").is_none());
        let seen = t.seen.lock().unwrap();
        assert_eq!(seen[0].body(), b"{\"a\":1}");
        assert_eq!(seen[0].method(), HttpMethod::Post);
        assert_eq!(seen[0].endpoint().addresses()[0].ip(), PUBLIC);
    }

    #[test]
    fn redirect_is_answered_with_its_location_not_followed() {
        let t = Arc::new(Transport::default());
        t.push(302, vec![("location", "/next?page=2".into())], b"");
        t.push(200, vec![], b"never");
        let s = service(t.clone(), Arc::default(), NetLimits::default());
        let reply = s.fetch("org.example.a", &get("https://api.example.org/start")).unwrap();
        assert_eq!(reply["status"], 302);
        assert_eq!(reply["location"], "https://api.example.org/next?page=2");
        assert_eq!(reply["body"], "");
        assert_eq!(t.seen.lock().unwrap().len(), 1);
    }

    #[test]
    fn non_public_and_non_https_are_scope_denied() {
        let t = Arc::new(Transport::default());
        let s = service(t.clone(), Arc::default(), NetLimits::default());
        for url in ["https://evil.example.org/", "https://lan.example.org/", "https://127.0.0.1/", "https://localhost/", "http://api.example.org/"] {
            let e = s.fetch("org.example.a", &get(url)).unwrap_err();
            assert_eq!(e.code, "scope_denied", "{url}: {}", e.message);
        }
        assert!(t.seen.lock().unwrap().is_empty());
    }

    /// M2: a hop main marks with the kernel's `localService` port reaches that loopback port
    /// over HTTP, dialling only the loopback address; any other host or port is refused, and
    /// without the mark loopback stays refused.
    #[test]
    fn a_local_service_hop_reaches_only_its_loopback_port() {
        let t = Arc::new(Transport::default());
        t.push(200, vec![], b"{}");
        let s = service(t.clone(), Arc::default(), NetLimits::default());
        let local = |url: &str, port: u16| FetchRequest { local_port: Some(port), ..get(url) };
        s.fetch("org.example.a", &local("http://127.0.0.1:8178/inference", 8178)).unwrap();
        assert_eq!(t.seen.lock().unwrap()[0].endpoint().addresses()[0], std::net::SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 8178));
        for (url, port) in [("http://127.0.0.1:8179/", 8178), ("http://192.168.1.2:8178/", 8178), ("http://api.example.org:8178/", 8178), ("http://127.0.0.1/", 8178)] {
            assert_eq!(s.fetch("org.example.a", &local(url, port)).unwrap_err().code, "scope_denied", "{url}");
        }
        assert_eq!(s.fetch("org.example.a", &get("http://127.0.0.1:8178/")).unwrap_err().code, "scope_denied");
        assert_eq!(t.seen.lock().unwrap().len(), 1);
    }

    #[test]
    fn credentials_and_transport_headers_are_dropped_and_injection_refused() {
        let t = Arc::new(Transport::default());
        t.push(200, vec![], b"");
        let s = service(t.clone(), Arc::default(), NetLimits::default());
        let h = |n: &str, v: &str| FetchHeader { name: n.into(), value: v.into() };
        let mut request = get("https://api.example.org/");
        request.headers = vec![h("Cookie", "session=1"), h("Authorization", "Bearer x"), h("Host", "other"), h("Proxy-Authorization", "x"), h("Connection", "close"), h("X-Api", "yes")];
        s.fetch("org.example.a", &request).unwrap();
        let seen = t.seen.lock().unwrap();
        let names: Vec<&str> = seen[0].headers().iter().map(|h| h.name()).collect();
        assert_eq!(names, vec!["x-api"]);
        drop(seen);
        request.headers = vec![h("X-Bad", "a\r\nInjected: 1")];
        assert_eq!(s.fetch("org.example.a", &request).unwrap_err().code, "invalid_params");
    }

    #[test]
    fn bodies_are_bounded_both_ways() {
        let t = Arc::new(Transport::default());
        let limits = NetLimits { request_bytes: 16, response_bytes: 32, ..NetLimits::default() };
        let s = service(t.clone(), Arc::default(), limits);
        let big = FetchRequest { method: "PUT".into(), url: "https://api.example.org/".into(), headers: vec![], body: Some(b64(&[0; 17])), local_port: None };
        assert_eq!(s.fetch("org.example.a", &big).unwrap_err().code, "invalid_params");
        let get_body = FetchRequest { method: "GET".into(), url: "https://api.example.org/".into(), headers: vec![], body: Some(b64(b"x")), local_port: None };
        assert_eq!(s.fetch("org.example.a", &get_body).unwrap_err().code, "invalid_params");
        let bad = FetchRequest { method: "POST".into(), url: "https://api.example.org/".into(), headers: vec![], body: Some("***".into()), local_port: None };
        assert_eq!(s.fetch("org.example.a", &bad).unwrap_err().code, "invalid_params");
        assert_eq!(s.fetch("org.example.a", &FetchRequest { method: "TRACE".into(), ..get("https://api.example.org/") }).unwrap_err().code, "invalid_params");
        t.push(200, vec![], &[1; 33]);
        let e = s.fetch("org.example.a", &get("https://api.example.org/")).unwrap_err();
        assert_eq!(e.code, "execution_failed");
    }

    #[test]
    fn per_plugin_rate_holds_and_recovers() {
        let t = Arc::new(Transport::default());
        let clock = Arc::new(Clock::default());
        let s = service(t.clone(), clock.clone(), NetLimits { per_minute: 3, ..NetLimits::default() });
        for _ in 0..4 {
            t.push(200, vec![], b"");
        }
        for _ in 0..3 {
            s.fetch("org.example.a", &get("https://api.example.org/")).unwrap();
        }
        assert_eq!(s.fetch("org.example.a", &get("https://api.example.org/")).unwrap_err().code, "rate_limited");
        // Another plugin has its own allowance.
        s.fetch("org.example.b", &get("https://api.example.org/")).unwrap();
        clock.0.store(61_000, Ordering::Release);
        t.push(200, vec![], b"");
        s.fetch("org.example.a", &get("https://api.example.org/")).unwrap();
    }

    /// Holds every hop until released, to fill a plugin's in-flight slots.
    #[derive(Default)]
    struct Gate {
        open: Mutex<bool>,
        changed: Condvar,
        entered: AtomicU64,
    }
    impl HttpTransport for Gate {
        fn execute(&self, _request: TransportRequest) -> Result<TransportResponse, HttpError> {
            self.entered.fetch_add(1, Ordering::AcqRel);
            let mut open = self.open.lock().unwrap();
            while !*open {
                open = self.changed.wait(open).unwrap();
            }
            Ok(TransportResponse { status: 200, headers: vec![], body: Box::new(Cursor::new(Vec::new())) })
        }
    }

    #[test]
    fn per_plugin_concurrency_holds() {
        let gate = Arc::new(Gate::default());
        let s = Arc::new(service(gate.clone(), Arc::default(), NetLimits { concurrent: 2, ..NetLimits::default() }));
        let running: Vec<_> = (0..2)
            .map(|_| {
                let s = s.clone();
                std::thread::spawn(move || s.fetch("org.example.a", &get("https://api.example.org/")))
            })
            .collect();
        while gate.entered.load(Ordering::Acquire) < 2 {
            std::thread::yield_now();
        }
        assert_eq!(s.fetch("org.example.a", &get("https://api.example.org/")).unwrap_err().code, "rate_limited");
        *gate.open.lock().unwrap() = true;
        gate.changed.notify_all();
        for r in running {
            r.join().unwrap().unwrap();
        }
        s.fetch("org.example.a", &get("https://api.example.org/")).unwrap();
    }

    /// Streams a body slowly, so a hop is still in flight when its plugin stops.
    struct Slow;
    impl HttpTransport for Slow {
        fn execute(&self, _request: TransportRequest) -> Result<TransportResponse, HttpError> {
            struct Drip(usize);
            impl Read for Drip {
                fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
                    if self.0 == 0 || buf.is_empty() {
                        return Ok(0);
                    }
                    std::thread::sleep(Duration::from_millis(20));
                    self.0 -= 1;
                    buf[0] = b'x';
                    Ok(1)
                }
            }
            Ok(TransportResponse { status: 200, headers: vec![], body: Box::new(Drip(500)) })
        }
    }

    #[test]
    fn stopping_a_plugin_cancels_its_hops_in_flight_only() {
        let s = Arc::new(service(Arc::new(Slow), Arc::default(), NetLimits::default()));
        let fetch = |plugin: &'static str| {
            let s = s.clone();
            std::thread::spawn(move || s.fetch(plugin, &get("https://api.example.org/")))
        };
        let (a, b) = (fetch("org.example.a"), fetch("org.example.b"));
        std::thread::sleep(Duration::from_millis(150));
        let begun = std::time::Instant::now();
        assert!(s.stop("org.example.a"));
        assert_eq!(a.join().unwrap().unwrap_err().code, "cancelled");
        assert!(begun.elapsed() < Duration::from_secs(2), "ended at once");
        assert!(!s.stop("org.example.a"), "nothing of it runs now");
        // The other plugin's hop is untouched and finishes.
        assert!(b.join().unwrap().is_ok());
    }
}
