//! Key's framed stdio transport. No socket, UI, model or shell is started here.
use crate::tools::{Context, Discovery, Grant};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::Value;
use std::{
    collections::BTreeMap,
    io::{self, Read, Write},
};

pub const VERSION: u32 = 1;
pub const MAX_FRAME: usize = 1024 * 1024;
pub const MAX_SAFE_ID: u64 = 9_007_199_254_740_991;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Envelope {
    pub id: u64,
    pub command: String,
    pub args: Value,
    pub binary_length: u32,
    #[serde(default)]
    pub headers: BTreeMap<String, String>,
}
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NoArgs {}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenSession {
    pub session_id: String,
    pub title: String,
    pub grant: Grant,
    pub context: Context,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AppendTranscript {
    pub session_id: String,
    pub entries: Vec<Value>,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SessionId {
    pub session_id: String,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RenameSession {
    pub session_id: String,
    pub title: String,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SetContext {
    pub session_id: String,
    pub expected_revision: u64,
    pub context: Context,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SetGrant {
    pub session_id: String,
    pub grant: Grant,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SetCatalogue {
    pub discovery: Discovery,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ApprovalCall {
    pub session_id: String,
    pub approval_id: String,
    pub context_revision: u64,
    pub action: String,
    pub arguments: Value,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Decision {
    AllowOnce,
    Deny,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ApprovalDecision {
    pub session_id: String,
    pub approval_id: String,
    pub context_revision: u64,
    pub decision: Decision,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RevertFile {
    pub session_id: String,
    pub snapshot: String,
}

#[derive(Debug)]
pub enum Command {
    Capabilities,
    PriorityTable,
    SessionOpen(OpenSession),
    SessionList,
    SessionRead(SessionId),
    SessionRename(RenameSession),
    SessionDelete(SessionId),
    ContextSet(SetContext),
    GrantSet(SetGrant),
    CatalogueSet(SetCatalogue),
    ToolsList(SessionId),
    ApprovalRequest(ApprovalCall),
    ApprovalResolve(ApprovalDecision),
    ApprovalConsume(ApprovalCall),
    TranscriptAppend(AppendTranscript),
    TranscriptRead(SessionId),
    SnapshotDirectory(SessionId),
    FileRevert(RevertFile),
}

impl Envelope {
    pub fn decode(self) -> Result<Command, String> {
        if self.id == 0 || self.id > MAX_SAFE_ID {
            return Err("Invalid request identifier".into());
        }
        if self.binary_length != 0 {
            return Err("Agent protocol does not accept binary payloads".into());
        }
        fn args<T: DeserializeOwned>(value: Value) -> Result<T, String> {
            serde_json::from_value(value).map_err(|e| format!("Invalid command arguments: {e}"))
        }
        match self.command.as_str() {
            "agent.capabilities" => {
                args::<NoArgs>(self.args)?;
                Ok(Command::Capabilities)
            }
            "host_priority_table" => {
                args::<NoArgs>(self.args)?;
                Ok(Command::PriorityTable)
            }
            "sessions.open" => Ok(Command::SessionOpen(args(self.args)?)),
            "sessions.list" => {
                args::<NoArgs>(self.args)?;
                Ok(Command::SessionList)
            }
            "sessions.read" => Ok(Command::SessionRead(args(self.args)?)),
            "sessions.rename" => Ok(Command::SessionRename(args(self.args)?)),
            "sessions.delete" => Ok(Command::SessionDelete(args(self.args)?)),
            "context.set" => Ok(Command::ContextSet(args(self.args)?)),
            "grant.set" => Ok(Command::GrantSet(args(self.args)?)),
            "catalogue.set" => Ok(Command::CatalogueSet(args(self.args)?)),
            "tools.list" => Ok(Command::ToolsList(args(self.args)?)),
            "approvals.request" => Ok(Command::ApprovalRequest(args(self.args)?)),
            "approvals.resolve" => Ok(Command::ApprovalResolve(args(self.args)?)),
            "approvals.consume" => Ok(Command::ApprovalConsume(args(self.args)?)),
            "transcript.append" => Ok(Command::TranscriptAppend(args(self.args)?)),
            "transcript.read" => Ok(Command::TranscriptRead(args(self.args)?)),
            "snapshots.directory" => Ok(Command::SnapshotDirectory(args(self.args)?)),
            "files.revert" => Ok(Command::FileRevert(args(self.args)?)),
            _ => Err(format!("Unknown agent command: {}", self.command)),
        }
    }
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Reply {
    pub id: u64,
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    pub binary_length: u32,
}
impl Reply {
    pub fn new(id: u64, answer: Result<Value, String>) -> Self {
        match answer {
            Ok(value) => Self {
                id,
                ok: true,
                result: Some(value),
                error: None,
                binary_length: 0,
            },
            Err(message) => Self {
                id,
                ok: false,
                result: None,
                error: Some(message),
                binary_length: 0,
            },
        }
    }
}
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Event {
    pub id: u64,
    pub event: String,
    pub result: Value,
    pub binary_length: u32,
}
impl Event {
    pub fn new(event: &str, result: Value) -> Self {
        Self {
            id: 0,
            event: event.into(),
            result,
            binary_length: 0,
        }
    }
}

pub fn read_frame<R: Read, T: DeserializeOwned>(reader: &mut R) -> io::Result<Option<T>> {
    let mut prefix = [0; 4];
    loop {
        match reader.read(&mut prefix[..1]) {
            Ok(0) => return Ok(None),
            Ok(_) => break,
            Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
            Err(error) => return Err(error),
        }
    }
    reader.read_exact(&mut prefix[1..])?;
    let length = u32::from_le_bytes(prefix) as usize;
    if length == 0 || length > MAX_FRAME {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Invalid agent frame length",
        ));
    }
    let mut bytes = vec![0; length];
    reader.read_exact(&mut bytes)?;
    serde_json::from_slice(&bytes)
        .map(Some)
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))
}
pub fn write_frame<W: Write, T: Serialize>(writer: &mut W, value: &T) -> io::Result<()> {
    let bytes = serde_json::to_vec(value).map_err(io::Error::other)?;
    if bytes.is_empty() || bytes.len() > MAX_FRAME {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Agent reply exceeds frame limit",
        ));
    }
    writer.write_all(&(bytes.len() as u32).to_le_bytes())?;
    writer.write_all(&bytes)?;
    writer.flush()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::io::Cursor;
    struct Fragmented(Cursor<Vec<u8>>);
    impl Read for Fragmented {
        fn read(&mut self, bytes: &mut [u8]) -> io::Result<usize> {
            let size = bytes.len().min(1);
            self.0.read(&mut bytes[..size])
        }
    }
    fn request() -> Value {
        json!({"id":7,"command":"agent.capabilities","args":{},"binaryLength":0,"headers":{"x-key-class":"interactive"}})
    }
    #[test]
    fn protocol_round_trip_fragmented_requests_replies_and_events() {
        let mut bytes = vec![];
        write_frame(&mut bytes, &request()).unwrap();
        write_frame(&mut bytes, &Reply::new(7, Ok(json!({"version":VERSION})))).unwrap();
        write_frame(
            &mut bytes,
            &Event::new("context.changed", json!({"revision":1})),
        )
        .unwrap();
        let mut reader = Fragmented(Cursor::new(bytes));
        let envelope: Envelope = read_frame(&mut reader).unwrap().unwrap();
        assert!(matches!(envelope.decode().unwrap(), Command::Capabilities));
        let reply: Reply = read_frame(&mut reader).unwrap().unwrap();
        assert!(reply.ok);
        assert_eq!(reply.id, 7);
        let event: Event = read_frame(&mut reader).unwrap().unwrap();
        assert_eq!(event.id, 0);
        assert_eq!(event.event, "context.changed");
        assert!(read_frame::<_, Value>(&mut reader).unwrap().is_none());
    }
    #[test]
    fn protocol_refuses_truncation_invalid_json_and_oversize_before_allocation() {
        for bytes in [
            vec![1],
            vec![4, 0, 0, 0, b'{'],
            vec![1, 0, 0, 0, b'x'],
            vec![0, 0, 0, 0],
            ((MAX_FRAME + 1) as u32).to_le_bytes().to_vec(),
        ] {
            assert!(read_frame::<_, Value>(&mut Cursor::new(bytes)).is_err());
        }
        let mut output = vec![];
        assert!(write_frame(&mut output, &"x".repeat(MAX_FRAME)).is_err());
        assert!(output.is_empty());
    }
    #[test]
    fn protocol_rejects_unknown_fields_commands_binary_and_bad_identifiers() {
        let mut value = request();
        value["extra"] = json!(true);
        assert!(serde_json::from_value::<Envelope>(value).is_err());
        for (field, new_value) in [
            ("command", json!("shell.run")),
            ("args", json!({"unexpected":1})),
            ("binaryLength", json!(1)),
            ("id", json!(0)),
            ("id", json!(MAX_SAFE_ID + 1)),
        ] {
            let mut value = request();
            value[field] = new_value;
            assert!(
                serde_json::from_value::<Envelope>(value)
                    .unwrap()
                    .decode()
                    .is_err()
            );
        }
        let mut value = request();
        value["args"] = json!(null);
        assert!(
            serde_json::from_value::<Envelope>(value)
                .unwrap()
                .decode()
                .is_err()
        );
    }
}
