use crate::{CancellationToken, HttpError, HttpMethod, RequestHeader, TimeoutStage};
use reqwest::blocking::Client;
use reqwest::header::{ACCEPT_ENCODING, HeaderName, HeaderValue};
use reqwest::redirect::Policy;
use std::io::Read;
use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr, ToSocketAddrs};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Mutex, OnceLock, PoisonError, mpsc};
use std::thread;
use std::time::{Duration, Instant};
use url::{Host, Url};

/// Input to a trusted hostname resolver.
#[derive(Clone, Debug)]
pub struct ResolveRequest {
    host: String,
    port: u16,
    timeout: Duration,
    cancellation: CancellationToken,
}

impl ResolveRequest {
    pub(crate) fn new(
        host: String,
        port: u16,
        timeout: Duration,
        cancellation: CancellationToken,
    ) -> Self {
        Self {
            host,
            port,
            timeout,
            cancellation,
        }
    }

    /// Canonical DNS hostname (never a URL literal).
    #[must_use]
    pub fn host(&self) -> &str {
        &self.host
    }

    /// Effective URL port.
    #[must_use]
    pub fn port(&self) -> u16 {
        self.port
    }

    /// Maximum resolution time.
    #[must_use]
    pub fn timeout(&self) -> Duration {
        self.timeout
    }

    /// Cancellation signal for this operation.
    #[must_use]
    pub fn cancellation(&self) -> &CancellationToken {
        &self.cancellation
    }
}

/// Resolver boundary used to make DNS validation deterministic and testable.
pub trait Resolver: Send + Sync {
    /// Resolves a hostname. The client subsequently rejects any non-public
    /// result and supplies only the approved addresses to its transport.
    fn resolve(&self, request: ResolveRequest) -> Result<Vec<IpAddr>, HttpError>;
}

/// OS resolver with a caller-visible timeout and cooperative cancellation.
///
/// The platform resolver itself is blocking and cannot always be interrupted;
/// a timed-out lookup thread may finish in the background. It cannot issue an
/// HTTP request and its result is discarded.
///
/// Answers are remembered for a short while ([`DNS_CACHE_TTL`]), so a burst of
/// requests to one API does not start a resolver thread each. A cached answer
/// is validated exactly like a fresh one: the client still rejects every
/// non-public address and pins the transport to the approved set.
#[derive(Clone, Copy, Debug, Default)]
pub struct SystemResolver;

/// How long [`SystemResolver`] reuses an answer.
pub const DNS_CACHE_TTL: Duration = Duration::from_secs(30);
const DNS_CACHE_ENTRIES: usize = 256;

type DnsCache = Mutex<HashMap<(String, u16), (Instant, Vec<IpAddr>)>>;

fn dns_cache() -> &'static DnsCache {
    static CACHE: OnceLock<DnsCache> = OnceLock::new();
    CACHE.get_or_init(Mutex::default)
}

static RESOLVER_THREADS: AtomicUsize = AtomicUsize::new(0);

impl Resolver for SystemResolver {
    fn resolve(&self, request: ResolveRequest) -> Result<Vec<IpAddr>, HttpError> {
        if request.cancellation.is_cancelled() {
            return Err(HttpError::Cancelled);
        }
        let key = (request.host.clone(), request.port);
        if let Some((at, addresses)) = dns_cache().lock().unwrap_or_else(PoisonError::into_inner).get(&key)
            && at.elapsed() < DNS_CACHE_TTL
        {
            return Ok(addresses.clone());
        }
        let addresses = resolve_on_thread(request)?;
        let mut cache = dns_cache().lock().unwrap_or_else(PoisonError::into_inner);
        if cache.len() >= DNS_CACHE_ENTRIES {
            cache.retain(|_, (at, _)| at.elapsed() < DNS_CACHE_TTL);
            if cache.len() >= DNS_CACHE_ENTRIES {
                cache.clear();
            }
        }
        cache.insert(key, (Instant::now(), addresses.clone()));
        Ok(addresses)
    }
}

fn resolve_on_thread(request: ResolveRequest) -> Result<Vec<IpAddr>, HttpError> {
    let host = request.host;
    let port = request.port;
    let timeout = request.timeout;
    let cancellation = request.cancellation;
    let (sender, receiver) = mpsc::sync_channel(1);
    RESOLVER_THREADS.fetch_add(1, Ordering::Relaxed);
    thread::Builder::new()
        .name("key-safe-http-resolve".to_owned())
        .spawn(move || {
            let result = (host.as_str(), port)
                .to_socket_addrs()
                .map(|addresses| addresses.map(|address| address.ip()).collect::<Vec<_>>())
                .map_err(|error| HttpError::Resolve(error.to_string()));
            let _ = sender.send(result);
        })
        .map_err(|error| HttpError::Resolve(error.to_string()))?;

    let started = Instant::now();
    loop {
        if cancellation.is_cancelled() {
            return Err(HttpError::Cancelled);
        }
        let Some(remaining) = timeout.checked_sub(started.elapsed()) else {
            return Err(HttpError::Timeout(TimeoutStage::Resolve));
        };
        match receiver.recv_timeout(remaining.min(Duration::from_millis(10))) {
            Ok(result) => return result,
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                return Err(HttpError::Resolve(
                    "platform resolver ended without a result".to_owned(),
                ));
            }
        }
    }
}

/// A host and its already validated, fixed socket addresses.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ResolvedEndpoint {
    host: String,
    port: u16,
    addresses: Vec<SocketAddr>,
}

impl ResolvedEndpoint {
    pub(crate) fn new(host: String, port: u16, addresses: Vec<SocketAddr>) -> Self {
        Self {
            host,
            port,
            addresses,
        }
    }

    /// URL host spelling used by the transport's fixed-address override.
    #[must_use]
    pub fn host(&self) -> &str {
        &self.host
    }

    /// Effective URL port.
    #[must_use]
    pub fn port(&self) -> u16 {
        self.port
    }

    /// Public addresses approved for this one hop.
    #[must_use]
    pub fn addresses(&self) -> &[SocketAddr] {
        &self.addresses
    }
}

/// One validated request hop passed to a trusted transport.
#[derive(Clone, Debug)]
pub struct TransportRequest {
    method: HttpMethod,
    url: Url,
    headers: Vec<RequestHeader>,
    body: Vec<u8>,
    endpoint: ResolvedEndpoint,
    connect_timeout: Duration,
    request_timeout: Duration,
    cancellation: CancellationToken,
}

impl TransportRequest {
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn new(
        method: HttpMethod,
        url: Url,
        headers: Vec<RequestHeader>,
        body: Vec<u8>,
        endpoint: ResolvedEndpoint,
        connect_timeout: Duration,
        request_timeout: Duration,
        cancellation: CancellationToken,
    ) -> Self {
        Self {
            method,
            url,
            headers,
            body,
            endpoint,
            connect_timeout,
            request_timeout,
            cancellation,
        }
    }

    /// Request method.
    #[must_use]
    pub fn method(&self) -> HttpMethod {
        self.method
    }

    /// Fully validated URL for this hop.
    #[must_use]
    pub fn url(&self) -> &Url {
        &self.url
    }

    /// Caller headers after redirect sanitization.
    #[must_use]
    pub fn headers(&self) -> &[RequestHeader] {
        &self.headers
    }

    /// Bounded request body.
    #[must_use]
    pub fn body(&self) -> &[u8] {
        &self.body
    }

    /// Endpoint whose addresses have passed public-address validation.
    #[must_use]
    pub fn endpoint(&self) -> &ResolvedEndpoint {
        &self.endpoint
    }

    /// Connection timeout.
    #[must_use]
    pub fn connect_timeout(&self) -> Duration {
        self.connect_timeout
    }

    /// Complete per-hop timeout.
    #[must_use]
    pub fn request_timeout(&self) -> Duration {
        self.request_timeout
    }

    /// Cancellation signal.
    #[must_use]
    pub fn cancellation(&self) -> &CancellationToken {
        &self.cancellation
    }
}

/// Raw response header returned by a trusted transport.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TransportHeader {
    /// Lowercase or original header name. The client compares names
    /// case-insensitively and counts all bytes.
    pub name: String,
    /// Untrusted raw value bytes.
    pub value: Vec<u8>,
}

/// A transport response whose body is streamed and bounded by the client.
pub struct TransportResponse {
    /// Numeric HTTP status.
    pub status: u16,
    /// Untrusted response headers.
    pub headers: Vec<TransportHeader>,
    /// Streaming response body.
    pub body: Box<dyn Read + Send>,
}

/// HTTP transport boundary.
///
/// Security requirement: implementations must connect only to
/// `request.endpoint().addresses()` while preserving the original URL host for
/// HTTP Host and TLS SNI. Resolving the hostname again would reopen a DNS
/// rebinding window. This invariant is enforced by the bundled reqwest
/// transport and observable by deterministic fake transports, but Rust traits
/// cannot prove it for arbitrary third-party implementations.
pub trait HttpTransport: Send + Sync {
    /// Executes exactly one hop. Redirect following belongs to the safe client.
    fn execute(&self, request: TransportRequest) -> Result<TransportResponse, HttpError>;
}

/// Direct reqwest transport with redirects and environment proxies disabled.
///
/// Connections are reused: one long-lived reqwest client (with a keep-alive pool) serves
/// each exact combination of URL host, port, validated address set and connect timeout.
/// That client resolves the host only to those addresses, so a pooled connection always
/// goes to an address the safe client approved for this very hop; when DNS answers
/// differently, the new address set gets its own client. At most [`MAX_POOLED_CLIENTS`]
/// clients are kept (least recently used go first).
///
/// Responses may arrive gzip-compressed: the transport asks for gzip and decodes it while
/// the safe client streams the body, so the response cap applies to the decoded bytes. A
/// request carrying a `Range` header asks for the identity encoding, because byte offsets
/// refer to the stored file.
///
/// The blocking reqwest send cannot be interrupted on every platform, so
/// cancellation latency while connecting is bounded by the configured
/// timeouts. Response streaming remains cooperatively cancellable.
#[derive(Clone, Copy, Debug, Default)]
pub struct ReqwestTransport;

/// How many pooled reqwest clients [`ReqwestTransport`] keeps.
pub const MAX_POOLED_CLIENTS: usize = 24;
/// How long an idle pooled connection stays open.
const POOL_IDLE_TIMEOUT: Duration = Duration::from_secs(60);

#[derive(Clone, Debug, PartialEq, Eq)]
struct PoolKey {
    host: String,
    port: u16,
    addresses: Vec<SocketAddr>,
    pinned: bool,
    connect_timeout: Duration,
}

type ClientPool = Mutex<Vec<(PoolKey, Client)>>;

fn client_pool() -> &'static ClientPool {
    static POOL: OnceLock<ClientPool> = OnceLock::new();
    POOL.get_or_init(Mutex::default)
}

static CLIENTS_BUILT: AtomicUsize = AtomicUsize::new(0);

/// How many reqwest clients the pooled transport has built in this process (diagnostics:
/// a request that reuses a pooled client adds nothing).
#[must_use]
pub fn pooled_clients_built() -> usize {
    CLIENTS_BUILT.load(Ordering::Relaxed)
}

fn pooled_client(request: &TransportRequest) -> Result<Client, HttpError> {
    let pinned = matches!(request.url.host(), Some(Host::Domain(_)));
    let mut addresses = request.endpoint.addresses().to_vec();
    addresses.sort_unstable();
    let key = PoolKey {
        host: request.endpoint.host().to_owned(),
        port: request.endpoint.port(),
        addresses,
        pinned,
        connect_timeout: request.connect_timeout,
    };
    let mut pool = client_pool().lock().unwrap_or_else(PoisonError::into_inner);
    if let Some(index) = pool.iter().position(|(k, _)| *k == key) {
        // Most recently used last.
        let entry = pool.remove(index);
        let client = entry.1.clone();
        pool.push(entry);
        return Ok(client);
    }
    let mut builder = Client::builder()
        .redirect(Policy::none())
        .no_proxy()
        .connect_timeout(request.connect_timeout)
        .pool_idle_timeout(POOL_IDLE_TIMEOUT)
        .pool_max_idle_per_host(4);
    if pinned {
        builder = builder.resolve_to_addrs(request.endpoint.host(), request.endpoint.addresses());
    }
    let client = builder
        .build()
        .map_err(|error| HttpError::Transport(error.to_string()))?;
    CLIENTS_BUILT.fetch_add(1, Ordering::Relaxed);
    if pool.len() >= MAX_POOLED_CLIENTS {
        pool.remove(0);
    }
    pool.push((key, client.clone()));
    Ok(client)
}

impl HttpTransport for ReqwestTransport {
    fn execute(&self, request: TransportRequest) -> Result<TransportResponse, HttpError> {
        if request.cancellation.is_cancelled() {
            return Err(HttpError::Cancelled);
        }
        let client = pooled_client(&request)?;
        let method = match request.method {
            HttpMethod::Get => reqwest::Method::GET,
            HttpMethod::Head => reqwest::Method::HEAD,
            HttpMethod::Post => reqwest::Method::POST,
            HttpMethod::Put => reqwest::Method::PUT,
            HttpMethod::Patch => reqwest::Method::PATCH,
            HttpMethod::Delete => reqwest::Method::DELETE,
        };
        let mut builder = client
            .request(method, request.url.clone())
            .timeout(request.request_timeout);
        if request
            .headers
            .iter()
            .any(|header| header.name().eq_ignore_ascii_case("range"))
        {
            builder = builder.header(ACCEPT_ENCODING, HeaderValue::from_static("identity"));
        }
        for header in &request.headers {
            if header.name().eq_ignore_ascii_case("accept-encoding") {
                // The transport owns the encoding: it must be able to decode what it asks for.
                continue;
            }
            let name = HeaderName::from_bytes(header.name().as_bytes())
                .map_err(|error| HttpError::InvalidRequest(error.to_string()))?;
            let value = HeaderValue::from_str(header.value())
                .map_err(|error| HttpError::InvalidRequest(error.to_string()))?;
            builder = builder.header(name, value);
        }
        if !request.body.is_empty() {
            builder = builder.body(request.body);
        }
        let response = builder.send().map_err(|error| {
            if error.is_timeout() {
                HttpError::Timeout(TimeoutStage::Request)
            } else {
                HttpError::Transport(error.to_string())
            }
        })?;
        if request.cancellation.is_cancelled() {
            return Err(HttpError::Cancelled);
        }
        let status = response.status().as_u16();
        let headers = response
            .headers()
            .iter()
            .map(|(name, value)| TransportHeader {
                name: name.as_str().to_owned(),
                value: value.as_bytes().to_vec(),
            })
            .collect();
        Ok(TransportResponse {
            status,
            headers,
            body: Box::new(response),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        ContentTypePolicy, ExactHostAllowlist, HttpLimits, HttpPolicy, HttpRequest, SafeHttpClient,
        SchemePolicy, SystemClock,
    };
    use std::io::{BufRead, BufReader, Write};
    use std::net::{TcpListener, TcpStream};
    use std::sync::Arc;

    /// A keep-alive HTTP/1.1 mock on loopback that counts the connections it accepts and
    /// records each request's head.
    struct Mock {
        port: u16,
        connections: Arc<AtomicUsize>,
        heads: Arc<Mutex<Vec<String>>>,
    }

    type Answer = fn(&str) -> (Vec<(String, String)>, Vec<u8>);

    fn mock(answer: Answer) -> Mock {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let connections = Arc::new(AtomicUsize::new(0));
        let heads = Arc::new(Mutex::new(Vec::new()));
        let (count, log) = (Arc::clone(&connections), Arc::clone(&heads));
        thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                count.fetch_add(1, Ordering::SeqCst);
                let log = Arc::clone(&log);
                thread::spawn(move || serve(stream, &log, answer));
            }
        });
        Mock { port, connections, heads }
    }

    fn serve(stream: TcpStream, log: &Mutex<Vec<String>>, answer: Answer) {
        let mut writer = stream.try_clone().unwrap();
        let mut reader = BufReader::new(stream);
        loop {
            let mut head = String::new();
            loop {
                let mut line = String::new();
                if reader.read_line(&mut line).unwrap_or(0) == 0 {
                    return;
                }
                if line == "\r\n" {
                    break;
                }
                head.push_str(&line);
            }
            log.lock().unwrap().push(head.clone());
            let (headers, body) = answer(&head);
            let mut response = format!("HTTP/1.1 200 OK\r\ncontent-length: {}\r\n", body.len());
            for (name, value) in headers {
                response.push_str(&format!("{name}: {value}\r\n"));
            }
            response.push_str("\r\n");
            if writer.write_all(response.as_bytes()).and_then(|()| writer.write_all(&body)).is_err() {
                return;
            }
        }
    }

    fn json(_: &str) -> (Vec<(String, String)>, Vec<u8>) {
        (vec![("content-type".into(), "application/json".into())], b"{\"ok\":true}".to_vec())
    }

    fn gzip(bytes: &[u8]) -> Vec<u8> {
        let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::best());
        encoder.write_all(bytes).unwrap();
        encoder.finish().unwrap()
    }

    fn hop(url: &str, host: &str, addresses: Vec<SocketAddr>, headers: Vec<RequestHeader>) -> TransportRequest {
        let url = Url::parse(url).unwrap();
        let port = url.port_or_known_default().unwrap();
        TransportRequest::new(
            HttpMethod::Get,
            url,
            headers,
            Vec::new(),
            ResolvedEndpoint::new(host.to_owned(), port, addresses),
            Duration::from_secs(2),
            Duration::from_secs(5),
            CancellationToken::active(),
        )
    }

    fn read_all(response: TransportResponse) -> Vec<u8> {
        let mut body = Vec::new();
        let mut reader = response.body;
        reader.read_to_end(&mut body).unwrap();
        body
    }

    #[test]
    fn pooled_connections_are_reused_and_stay_pinned_to_the_approved_addresses() {
        let first = mock(json);
        let loopback = |port| vec![SocketAddr::from(([127, 0, 0, 1], port))];
        // `pinned.invalid` has no DNS record: reaching the mock proves the transport connects
        // only to the address the safe client approved.
        let url = format!("http://pinned.invalid:{}/works", first.port);
        for _ in 0..3 {
            let response = ReqwestTransport.execute(hop(&url, "pinned.invalid", loopback(first.port), Vec::new())).unwrap();
            assert_eq!(read_all(response), b"{\"ok\":true}");
        }
        assert_eq!(first.connections.load(Ordering::SeqCst), 1, "three requests, one connection");
        assert!(first.heads.lock().unwrap().iter().all(|head| head.to_ascii_lowercase().contains("host: pinned.invalid")));

        // DNS now answers another address for the same name: that hop gets its own pinned
        // client and goes there, never down the old pooled connection.
        let second = mock(json);
        let url = format!("http://pinned.invalid:{}/works", second.port);
        ReqwestTransport.execute(hop(&url, "pinned.invalid", loopback(second.port), Vec::new())).map(read_all).unwrap();
        assert_eq!(second.connections.load(Ordering::SeqCst), 1);
        assert_eq!(first.connections.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn gzip_is_asked_for_and_decoded_but_ranges_stay_identity() {
        fn compressed(head: &str) -> (Vec<(String, String)>, Vec<u8>) {
            if head.to_ascii_lowercase().contains("accept-encoding: gzip") {
                (vec![("content-type".into(), "application/json".into()), ("content-encoding".into(), "gzip".into())], gzip(b"{\"zipped\":true}"))
            } else {
                json(head)
            }
        }
        let server = mock(compressed);
        let addresses = vec![SocketAddr::from(([127, 0, 0, 1], server.port))];
        let url = format!("http://packed.invalid:{}/", server.port);
        let response = ReqwestTransport.execute(hop(&url, "packed.invalid", addresses.clone(), Vec::new())).unwrap();
        assert!(response.headers.iter().all(|h| !h.name.eq_ignore_ascii_case("content-encoding")), "decoded answers carry no encoding");
        assert_eq!(read_all(response), b"{\"zipped\":true}");

        let range = vec![RequestHeader::new("range", "bytes=0-9").unwrap()];
        let response = ReqwestTransport.execute(hop(&url, "packed.invalid", addresses, range)).unwrap();
        assert_eq!(read_all(response), b"{\"ok\":true}");
        let heads = server.heads.lock().unwrap();
        let last = heads.last().unwrap().to_ascii_lowercase();
        assert!(last.contains("accept-encoding: identity") && !last.contains("gzip"), "{last}");
    }

    /// The safe client with a public DNS answer, whose transport is redirected to the mock:
    /// everything the client checks runs as for a real host.
    struct ToMock(u16);
    impl HttpTransport for ToMock {
        fn execute(&self, request: TransportRequest) -> Result<TransportResponse, HttpError> {
            let endpoint = ResolvedEndpoint::new(request.endpoint.host.clone(), self.0, vec![SocketAddr::from(([127, 0, 0, 1], self.0))]);
            ReqwestTransport.execute(TransportRequest { endpoint, ..request })
        }
    }
    struct PublicDns;
    impl Resolver for PublicDns {
        fn resolve(&self, _: ResolveRequest) -> Result<Vec<IpAddr>, HttpError> {
            Ok(vec![IpAddr::from([93, 184, 216, 34])])
        }
    }

    #[test]
    fn the_response_cap_applies_to_the_decoded_size_of_a_gzip_answer() {
        fn bomb(_: &str) -> (Vec<(String, String)>, Vec<u8>) {
            (vec![("content-type".into(), "application/json".into()), ("content-encoding".into(), "gzip".into())], gzip(&vec![b' '; 4 * 1024 * 1024]))
        }
        let server = mock(bomb);
        let limits = HttpLimits { max_response_bytes: 256 * 1024, ..HttpLimits::default() };
        let policy = HttpPolicy::new(ExactHostAllowlist::new(["api.bomb.example"]).unwrap(), ContentTypePolicy::json())
            .with_schemes(SchemePolicy::HttpAndHttps)
            .with_limits(limits)
            .unwrap();
        let client = SafeHttpClient::with_components(policy, Arc::new(PublicDns), Arc::new(ToMock(server.port)), Arc::new(SystemClock::default()));
        let compressed = gzip(&vec![b' '; 4 * 1024 * 1024]).len();
        assert!(compressed < 256 * 1024, "the bomb is small on the wire ({compressed} bytes)");
        let error = client.execute(HttpRequest::get(&format!("http://api.bomb.example:{}/", server.port)).unwrap(), &CancellationToken::active()).unwrap_err();
        assert_eq!(error, HttpError::ResponseTooLarge { limit: 256 * 1024 });
    }

    #[test]
    fn the_system_resolver_reuses_a_recent_answer() {
        let ask = || SystemResolver.resolve(ResolveRequest::new("localhost".into(), 80, Duration::from_secs(5), CancellationToken::active()));
        let first = ask().unwrap();
        let threads = RESOLVER_THREADS.load(Ordering::Relaxed);
        assert_eq!(ask().unwrap(), first);
        assert_eq!(RESOLVER_THREADS.load(Ordering::Relaxed), threads, "answered from the cache");
    }
}
