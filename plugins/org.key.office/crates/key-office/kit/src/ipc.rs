//! Key's framing (as key-desktop-host's `ipc.rs` and `rust-bridge.ts`): a `u32` little-endian
//! length of a JSON header, the header, then `binaryLength` bytes.

use serde::Deserialize;
use serde_json::{Value, json};
use std::io::{Read, Write};

pub const MAX_JSON: usize = 1024 * 1024;
pub const MAX_BINARY: usize = 32 * 1024 * 1024;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Envelope {
    pub id: u64,
    pub command: String,
    #[serde(default)]
    pub args: Value,
    #[serde(default)]
    pub binary_length: usize,
    #[serde(default)]
    pub headers: std::collections::HashMap<String, String>,
}

/// A successful answer: the JSON result, and bytes when it has a binary payload.
#[derive(Debug, Default)]
pub struct Reply {
    pub result: Value,
    pub binary: Option<Vec<u8>>,
}

impl Reply {
    pub fn json(result: Value) -> Self {
        Reply { result, binary: None }
    }
    pub fn with_bytes(result: Value, bytes: Vec<u8>) -> Self {
        Reply { result, binary: Some(bytes) }
    }
}

/// Reads one request frame; `None` at end of input.
pub fn read_request(input: &mut impl Read) -> Result<Option<(Envelope, Vec<u8>)>, String> {
    let mut length = [0u8; 4];
    match input.read(&mut length[..1]) {
        Ok(0) => return Ok(None),
        Ok(_) => {}
        Err(e) => return Err(e.to_string()),
    }
    input.read_exact(&mut length[1..]).map_err(|e| e.to_string())?;
    let len = u32::from_le_bytes(length) as usize;
    if len == 0 || len > MAX_JSON {
        return Err("Control frame exceeds 1 MiB".into());
    }
    let mut header = vec![0; len];
    input.read_exact(&mut header).map_err(|e| e.to_string())?;
    let request: Envelope = serde_json::from_slice(&header).map_err(|e| e.to_string())?;
    if request.binary_length > MAX_BINARY {
        return Err("Binary frame exceeds 32 MiB".into());
    }
    let mut binary = vec![0; request.binary_length];
    input.read_exact(&mut binary).map_err(|e| e.to_string())?;
    Ok(Some((request, binary)))
}

/// Parses one whole frame held in memory (a WebSocket message).
pub fn parse_frame(frame: &[u8]) -> Result<(Envelope, Vec<u8>), String> {
    let mut cursor = std::io::Cursor::new(frame);
    read_request(&mut cursor)?.ok_or_else(|| "empty frame".to_string())
}

/// Encodes a response frame. A JSON result too large for the control frame travels as the body,
/// marked `json: true` (only when there are no other bytes).
pub fn encode_response(id: u64, result: Result<Reply, String>) -> Vec<u8> {
    let (mut header, mut body) = match result {
        Ok(Reply { result, binary: Some(bytes) }) if bytes.len() <= MAX_BINARY => {
            (json!({"id": id, "ok": true, "result": result, "binaryLength": bytes.len()}), bytes)
        }
        Ok(Reply { binary: Some(_), .. }) => {
            (json!({"id": id, "ok": false, "error": "Response exceeds the binary budget", "binaryLength": 0}), Vec::new())
        }
        Ok(Reply { result, binary: None }) => (json!({"id": id, "ok": true, "result": result, "binaryLength": 0}), Vec::new()),
        Err(error) => (json!({"id": id, "ok": false, "error": error, "binaryLength": 0}), Vec::new()),
    };
    let mut bytes = serde_json::to_vec(&header).unwrap_or_default();
    if bytes.len() > MAX_JSON {
        let value = header.get_mut("result").map(Value::take).unwrap_or(Value::Null);
        let large = serde_json::to_vec(&value).unwrap_or_default();
        if body.is_empty() && large.len() <= MAX_BINARY {
            header = json!({"id": id, "ok": true, "json": true, "binaryLength": large.len()});
            body = large;
        } else {
            header = json!({"id": id, "ok": false, "error": "Response exceeds the size budget; ask for less", "binaryLength": 0});
            body = Vec::new();
        }
        bytes = serde_json::to_vec(&header).unwrap_or_default();
    }
    frame(&bytes, &body)
}

/// An event frame: `id: 0`, the event name (for Key's bridge) and the event as `result`.
pub fn encode_event(event: &Value) -> Vec<u8> {
    let name = event.get("event").and_then(Value::as_str).unwrap_or("event");
    let header = json!({"id": 0, "ok": true, "event": name, "result": event, "binaryLength": 0});
    let bytes = serde_json::to_vec(&header).unwrap_or_default();
    if bytes.len() > MAX_JSON {
        return frame(&serde_json::to_vec(&json!({"id": 0, "ok": true, "event": "log", "result": {"event": "log", "level": "warn", "message": "event too large"}, "binaryLength": 0})).unwrap_or_default(), &[]);
    }
    frame(&bytes, &[])
}

/// A request frame (tests and tools).
pub fn encode_request(id: u64, command: &str, args: &Value, binary: &[u8]) -> Vec<u8> {
    let header = json!({"id": id, "command": command, "args": args, "headers": {}, "binaryLength": binary.len()});
    frame(&serde_json::to_vec(&header).unwrap_or_default(), binary)
}

fn frame(header: &[u8], body: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(4 + header.len() + body.len());
    out.extend_from_slice(&(header.len() as u32).to_le_bytes());
    out.extend_from_slice(header);
    out.extend_from_slice(body);
    out
}

/// Reads a response frame (tests and tools): header JSON and body.
pub fn read_frame(input: &mut impl Read) -> Result<Option<(Value, Vec<u8>)>, String> {
    let mut length = [0u8; 4];
    if let Err(e) = input.read_exact(&mut length) {
        return if e.kind() == std::io::ErrorKind::UnexpectedEof { Ok(None) } else { Err(e.to_string()) };
    }
    let mut header = vec![0; u32::from_le_bytes(length) as usize];
    input.read_exact(&mut header).map_err(|e| e.to_string())?;
    let header: Value = serde_json::from_slice(&header).map_err(|e| e.to_string())?;
    let n = header.get("binaryLength").and_then(Value::as_u64).unwrap_or(0) as usize;
    let mut body = vec![0; n];
    input.read_exact(&mut body).map_err(|e| e.to_string())?;
    Ok(Some((header, body)))
}

/// A whole response frame held in memory, decoded: its id and its answer (a JSON result too
/// large for the control frame comes back from its body).
pub fn decode_response(frame: &[u8]) -> Option<(u64, Result<Reply, String>)> {
    let (header, body) = read_frame(&mut std::io::Cursor::new(frame)).ok().flatten()?;
    let id = header.get("id").and_then(Value::as_u64)?;
    if header.get("ok").and_then(Value::as_bool) != Some(true) {
        let error = header.get("error").and_then(Value::as_str).unwrap_or("failed").to_string();
        return Some((id, Err(error)));
    }
    if header.get("json").and_then(Value::as_bool) == Some(true) {
        return Some((id, serde_json::from_slice(&body).map(Reply::json).map_err(|e| e.to_string())));
    }
    let result = header.get("result").cloned().unwrap_or(Value::Null);
    Some((id, Ok(if body.is_empty() { Reply::json(result) } else { Reply::with_bytes(result, body) })))
}

/// The id of a frame in memory (0 for events), reading only its header.
pub fn frame_id(frame: &[u8]) -> Option<u64> {
    #[derive(Deserialize)]
    struct Id {
        id: u64,
    }
    let len = u32::from_le_bytes(frame.get(..4)?.try_into().ok()?) as usize;
    serde_json::from_slice::<Id>(frame.get(4..4 + len)?).ok().map(|h| h.id)
}

/// Where frames go: stdout or a WebSocket client.
pub trait Sink: Send + Sync {
    fn send(&self, frame: Vec<u8>);
}

pub struct Stdout(std::sync::Mutex<std::io::Stdout>);

impl Default for Stdout {
    fn default() -> Self {
        Self::new()
    }
}

impl Stdout {
    pub fn new() -> Self {
        Stdout(std::sync::Mutex::new(std::io::stdout()))
    }
}

impl Sink for Stdout {
    fn send(&self, frame: Vec<u8>) {
        let mut out = self.0.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        if out.write_all(&frame).and_then(|()| out.flush()).is_err() {
            // Electron went away: nothing left to answer.
            std::process::exit(0);
        }
    }
}

/// Drops every frame (the headless CLI: nobody listens for events).
pub struct Discard;

impl Sink for Discard {
    fn send(&self, _frame: Vec<u8>) {}
}

/// Collects frames in memory (tests).
#[derive(Default)]
pub struct Memory(pub std::sync::Mutex<Vec<Vec<u8>>>);

impl Sink for Memory {
    fn send(&self, frame: Vec<u8>) {
        self.0.lock().unwrap_or_else(std::sync::PoisonError::into_inner).push(frame);
    }
}
