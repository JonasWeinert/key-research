//! The hosts' framed stdio protocol (`main/rust-bridge.ts`): a little-endian u32 length,
//! then a JSON frame. Requests are `{id, command, args}`; replies `{id, ok, result | error,
//! binaryLength: 0}`; events `{id: 0, event, result, binaryLength: 0}`.
use serde_json::{Value, json};
use std::io::{self, Read, Write};

/// Large enough for a page snapshot with its bounded document (8 MiB) and some JSON.
pub const MAX_FRAME: usize = 12 * 1024 * 1024;

pub fn read_frame<R: Read>(reader: &mut R) -> io::Result<Option<Value>> {
    let mut prefix = [0u8; 4];
    loop {
        match reader.read(&mut prefix[..1]) {
            Ok(0) => return Ok(None),
            Ok(_) => break,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(e),
        }
    }
    reader.read_exact(&mut prefix[1..])?;
    let length = u32::from_le_bytes(prefix) as usize;
    if length == 0 || length > MAX_FRAME {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "Invalid plugin host frame length"));
    }
    let mut bytes = vec![0; length];
    reader.read_exact(&mut bytes)?;
    serde_json::from_slice(&bytes).map(Some).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))
}

pub fn write_frame<W: Write>(writer: &mut W, value: &Value) -> io::Result<()> {
    let mut bytes = serde_json::to_vec(value).map_err(io::Error::other)?;
    if bytes.len() > MAX_FRAME {
        let id = value.get("id").cloned().unwrap_or(Value::from(0));
        bytes = serde_json::to_vec(&json!({"id": id, "ok": false, "error": "The plugin's result exceeds the frame limit", "binaryLength": 0}))?;
    }
    writer.write_all(&(bytes.len() as u32).to_le_bytes())?;
    writer.write_all(&bytes)?;
    writer.flush()
}
