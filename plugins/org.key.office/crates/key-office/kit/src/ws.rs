//! `--dev-ws <port>`: the same frames over a WebSocket on 127.0.0.1, one binary message per
//! frame, for the UI's dev harness. Each connection gets its own host (its own documents).

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};

use base64::Engine as _;
use sha1::Digest as _;

use crate::host::StartHost;
use crate::ipc::{MAX_BINARY, MAX_JSON, Sink, encode_response, parse_frame};

const GUID: &str = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

struct WsSink(Mutex<TcpStream>);

impl Sink for WsSink {
    fn send(&self, frame: Vec<u8>) {
        let mut out = self.0.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let _ = write_message(&mut *out, 0x2, &frame);
    }
}

fn write_message(out: &mut impl Write, opcode: u8, payload: &[u8]) -> std::io::Result<()> {
    let mut head = vec![0x80 | opcode];
    let n = payload.len();
    if n < 126 {
        head.push(n as u8);
    } else if n <= 0xFFFF {
        head.push(126);
        head.extend_from_slice(&(n as u16).to_be_bytes());
    } else {
        head.push(127);
        head.extend_from_slice(&(n as u64).to_be_bytes());
    }
    out.write_all(&head)?;
    out.write_all(payload)?;
    out.flush()
}

/// Serves WebSocket clients until the process ends.
pub fn serve(port: u16, start: StartHost) -> std::io::Result<()> {
    let listener = TcpListener::bind(("127.0.0.1", port))?;
    eprintln!("key-office-host: dev WebSocket on ws://127.0.0.1:{port}");
    for stream in listener.incoming() {
        let Ok(stream) = stream else { continue };
        let _ = std::thread::Builder::new().name("key-office-ws".into()).spawn(move || {
            if let Err(e) = connection(stream, start) {
                eprintln!("key-office-host: ws connection ended: {e}");
            }
        });
    }
    Ok(())
}

const MAX_HEADER_LINE: usize = 8192;
const MAX_HEADERS: usize = 64;

fn is_loopback_origin(origin: &str) -> bool {
    let Ok(parsed) = url::Url::parse(origin) else { return false };
    parsed.scheme() == "http" && matches!(parsed.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))
}

fn read_bounded_line(reader: &mut impl BufRead, out: &mut String) -> std::io::Result<usize> {
    out.clear();
    let n = reader.take((MAX_HEADER_LINE + 1) as u64).read_line(out)?;
    if out.len() > MAX_HEADER_LINE {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "header line too long"));
    }
    Ok(n)
}

fn connection(stream: TcpStream, start: StartHost) -> std::io::Result<()> {
    let _ = stream.set_nodelay(true);
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut out = stream.try_clone()?;
    let mut key = None;
    let mut origin = None;
    let mut line = String::new();
    for count in 0..=MAX_HEADERS {
        if count == MAX_HEADERS {
            out.write_all(b"HTTP/1.1 431 Request Header Fields Too Large\r\ncontent-length: 0\r\n\r\n")?;
            return Ok(());
        }
        match read_bounded_line(&mut reader, &mut line) {
            Ok(0) => return Ok(()),
            Ok(_) => {}
            Err(_) => {
                out.write_all(b"HTTP/1.1 431 Request Header Fields Too Large\r\ncontent-length: 0\r\n\r\n")?;
                return Ok(());
            }
        }
        let trimmed = line.trim_end();
        if trimmed.is_empty() {
            break;
        }
        if let Some((name, value)) = trimmed.split_once(':') {
            if name.trim().eq_ignore_ascii_case("sec-websocket-key") {
                key = Some(value.trim().to_string());
            } else if name.trim().eq_ignore_ascii_case("origin") {
                origin = Some(value.trim().to_string());
            }
        }
    }
    if origin.as_deref().is_some_and(|o| !is_loopback_origin(o)) {
        out.write_all(b"HTTP/1.1 403 Forbidden\r\ncontent-length: 0\r\n\r\n")?;
        return Ok(());
    }
    let Some(key) = key else {
        out.write_all(b"HTTP/1.1 400 Bad Request\r\ncontent-length: 0\r\n\r\n")?;
        return Ok(());
    };
    let accept = base64::engine::general_purpose::STANDARD.encode(sha1::Sha1::digest(format!("{key}{GUID}").as_bytes()));
    write!(out, "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {accept}\r\n\r\n")?;
    out.flush()?;
    let sink: Arc<WsSink> = Arc::new(WsSink(Mutex::new(out)));
    let host = start(sink.clone());
    let mut message: Vec<u8> = Vec::new();
    loop {
        let mut h = [0u8; 2];
        reader.read_exact(&mut h)?;
        let fin = h[0] & 0x80 != 0;
        let opcode = h[0] & 0x0F;
        let masked = h[1] & 0x80 != 0;
        let mut len = u64::from(h[1] & 0x7F);
        if len == 126 {
            let mut b = [0u8; 2];
            reader.read_exact(&mut b)?;
            len = u64::from(u16::from_be_bytes(b));
        } else if len == 127 {
            let mut b = [0u8; 8];
            reader.read_exact(&mut b)?;
            len = u64::from_be_bytes(b);
        }
        if len as usize > MAX_JSON + MAX_BINARY + 8 {
            break;
        }
        let mut mask = [0u8; 4];
        if masked {
            reader.read_exact(&mut mask)?;
        }
        let mut payload = vec![0u8; len as usize];
        reader.read_exact(&mut payload)?;
        if masked {
            for (i, b) in payload.iter_mut().enumerate() {
                *b ^= mask[i % 4];
            }
        }
        match opcode {
            0x8 => {
                let mut o = sink.0.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
                let _ = write_message(&mut *o, 0x8, &[]);
                break;
            }
            0x9 => {
                let mut o = sink.0.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
                let _ = write_message(&mut *o, 0xA, &payload);
            }
            0xA => {}
            0x0..=0x2 => {
                message.extend_from_slice(&payload);
                if message.len() > MAX_JSON + MAX_BINARY + 8 {
                    break;
                }
                if fin {
                    let frame = std::mem::take(&mut message);
                    match parse_frame(&frame) {
                        Ok((env, bin)) => host.handle(env, bin),
                        Err(e) => sink.send(encode_response(0, Err(format!("bad frame: {e}")))),
                    }
                }
            }
            _ => break,
        }
    }
    host.close();
    Ok(())
}
