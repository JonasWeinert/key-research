//! A small HTTP/1.1 client for Key's loopback API. The API binds only 127.0.0.1 and speaks
//! plain HTTP, so std's TcpStream is all it needs: no TLS stack, no proxies, no redirects.
//! Responses may be sized (Content-Length), chunked, or end with the connection.

use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::time::Duration;

#[derive(Debug)]
pub struct Response {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

impl Response {
    pub fn header(&self, name: &str) -> Option<&str> {
        header(&self.headers, name)
    }
}

pub fn header<'a>(headers: &'a [(String, String)], name: &str) -> Option<&'a str> {
    headers
        .iter()
        .find(|(key, _)| key.eq_ignore_ascii_case(name))
        .map(|(_, value)| value.as_str())
}

pub struct Request<'a> {
    pub method: &'a str,
    /// Path and query, starting with `/`.
    pub target: &'a str,
    pub token: Option<&'a str>,
    pub body: Option<&'a [u8]>,
    pub accept: &'a str,
    pub extra: Vec<(&'a str, String)>,
    /// None waits as long as Key takes (approvals, long actions).
    pub read_timeout: Option<Duration>,
}

impl<'a> Request<'a> {
    pub fn new(method: &'a str, target: &'a str) -> Self {
        Request {
            method,
            target,
            token: None,
            body: None,
            accept: "application/json",
            extra: Vec::new(),
            read_timeout: Some(Duration::from_secs(120)),
        }
    }
}

/// A response whose body is still on the wire (event streams).
pub struct Streaming {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Box<dyn BufRead + Send>,
}

fn connect(addr: SocketAddr) -> io::Result<TcpStream> {
    let stream = TcpStream::connect_timeout(&addr, Duration::from_secs(3))?;
    stream.set_nodelay(true)?;
    stream.set_write_timeout(Some(Duration::from_secs(30)))?;
    Ok(stream)
}

fn write_request(stream: &mut TcpStream, addr: SocketAddr, request: &Request) -> io::Result<()> {
    let mut head = format!(
        "{} {} HTTP/1.1\r\nHost: {}\r\nAccept: {}\r\nUser-Agent: key-cli/{}\r\nConnection: close\r\n",
        request.method,
        request.target,
        addr,
        request.accept,
        env!("CARGO_PKG_VERSION")
    );
    if let Some(token) = request.token {
        head.push_str(&format!("Authorization: Bearer {token}\r\n"));
    }
    for (name, value) in &request.extra {
        head.push_str(&format!("{name}: {value}\r\n"));
    }
    match request.body {
        Some(body) => head.push_str(&format!(
            "Content-Type: application/json\r\nContent-Length: {}\r\n\r\n",
            body.len()
        )),
        None if request.method == "POST" || request.method == "DELETE" => {
            head.push_str("Content-Length: 0\r\n\r\n")
        }
        None => head.push_str("\r\n"),
    }
    stream.write_all(head.as_bytes())?;
    if let Some(body) = request.body {
        stream.write_all(body)?;
    }
    stream.flush()
}

fn read_head(reader: &mut impl BufRead) -> io::Result<(u16, Vec<(String, String)>)> {
    let mut line = String::new();
    reader.read_line(&mut line)?;
    let mut parts = line.trim_end().splitn(3, ' ');
    let version = parts.next().unwrap_or_default();
    if !version.starts_with("HTTP/1.") {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "not an HTTP response",
        ));
    }
    let status = parts
        .next()
        .and_then(|s| s.parse().ok())
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "bad status line"))?;
    let mut headers = Vec::new();
    loop {
        line.clear();
        if reader.read_line(&mut line)? == 0 {
            return Err(io::Error::new(
                io::ErrorKind::UnexpectedEof,
                "connection closed in headers",
            ));
        }
        let trimmed = line.trim_end();
        if trimmed.is_empty() {
            break;
        }
        if let Some((name, value)) = trimmed.split_once(':') {
            headers.push((name.trim().to_string(), value.trim().to_string()));
        }
        if headers.len() > 100 {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "too many headers",
            ));
        }
    }
    Ok((status, headers))
}

fn body_reader(
    reader: BufReader<TcpStream>,
    headers: &[(String, String)],
) -> Box<dyn BufRead + Send> {
    if header(headers, "transfer-encoding")
        .is_some_and(|v| v.to_ascii_lowercase().contains("chunked"))
    {
        Box::new(BufReader::new(Chunked {
            inner: reader,
            remaining: 0,
            done: false,
        }))
    } else if let Some(length) =
        header(headers, "content-length").and_then(|v| v.parse::<u64>().ok())
    {
        Box::new(BufReader::new(reader.take(length)))
    } else {
        Box::new(reader)
    }
}

/// Sends a request and reads the whole response.
pub fn send(addr: SocketAddr, request: &Request) -> io::Result<Response> {
    let streaming = open(addr, request)?;
    let mut body = Vec::new();
    let mut reader = streaming.body;
    reader.read_to_end(&mut body)?;
    Ok(Response {
        status: streaming.status,
        headers: streaming.headers,
        body,
    })
}

/// Sends a request and returns once the response head arrives; the body streams.
pub fn open(addr: SocketAddr, request: &Request) -> io::Result<Streaming> {
    let mut stream = connect(addr)?;
    stream.set_read_timeout(request.read_timeout)?;
    write_request(&mut stream, addr, request)?;
    let mut reader = BufReader::new(stream);
    let (status, headers) = read_head(&mut reader)?;
    let body = body_reader(reader, &headers);
    Ok(Streaming {
        status,
        headers,
        body,
    })
}

/// Decodes `Transfer-Encoding: chunked`.
struct Chunked<R> {
    inner: R,
    remaining: usize,
    done: bool,
}

impl<R: BufRead> Read for Chunked<R> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if self.done || buf.is_empty() {
            return Ok(0);
        }
        if self.remaining == 0 {
            let mut line = String::new();
            if self.inner.read_line(&mut line)? == 0 {
                self.done = true;
                return Ok(0);
            }
            let size = line.trim().split(';').next().unwrap_or("");
            let size = usize::from_str_radix(size, 16)
                .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "bad chunk size"))?;
            if size == 0 {
                self.done = true;
                return Ok(0);
            }
            self.remaining = size;
        }
        let wanted = buf.len().min(self.remaining);
        let read = self.inner.read(&mut buf[..wanted])?;
        if read == 0 {
            return Err(io::Error::new(
                io::ErrorKind::UnexpectedEof,
                "connection closed in a chunk",
            ));
        }
        self.remaining -= read;
        if self.remaining == 0 {
            let mut crlf = String::new();
            self.inner.read_line(&mut crlf)?;
        }
        Ok(read)
    }
}

/// Percent-encodes a query or path component.
pub fn encode(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for byte in value.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(byte as char)
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_chunked_bodies() {
        let wire = b"4\r\nWiki\r\n5;x=y\r\npedia\r\n0\r\n\r\n";
        let mut reader = Chunked {
            inner: &wire[..],
            remaining: 0,
            done: false,
        };
        let mut out = String::new();
        reader.read_to_string(&mut out).unwrap();
        assert_eq!(out, "Wikipedia");
    }

    #[test]
    fn encodes_components() {
        assert_eq!(encode("library.source.get"), "library.source.get");
        assert_eq!(encode("a b/ü"), "a%20b%2F%C3%BC");
    }

    #[test]
    fn parses_heads() {
        let mut wire: &[u8] = b"HTTP/1.1 401 Unauthorized\r\nContent-Type: application/json\r\nWWW-Authenticate: Bearer\r\n\r\n{}";
        let (status, headers) = read_head(&mut wire).unwrap();
        assert_eq!(status, 401);
        assert_eq!(header(&headers, "content-type"), Some("application/json"));
    }
}
