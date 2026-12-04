use crate::{
    protocol::{self, Command, Envelope, Event, MAX_SAFE_ID, Reply},
    sessions::Store,
    tools::{Discovery, select_tools},
};
use serde::Serialize;
use serde_json::{Value, json};
use std::io::{self, Read, Write};

pub struct Host {
    pub store: Store,
    discovery: Option<Discovery>,
}
type Answer = Result<(Value, Option<Event>), String>;
fn answer(value: impl Serialize, event: Option<Event>) -> Answer {
    serde_json::to_value(value)
        .map(|value| (value, event))
        .map_err(|e| e.to_string())
}
impl Host {
    pub fn new(store: Store) -> Self {
        Self {
            store,
            discovery: None,
        }
    }
    fn catalogue(&self) -> Result<&Discovery, String> {
        self.discovery
            .as_ref()
            .ok_or_else(|| "Action catalogue has not been connected".into())
    }
    pub fn dispatch(&mut self, command: Command) -> Answer {
        match command {
            Command::Capabilities => answer(
                json!({"protocolVersion":protocol::VERSION,"engineAvailable":false,"providers":[],"features":["sessionMetadata","contextToolSelection","oneShotApprovals","transcripts","grants"]}),
                None,
            ),
            Command::PriorityTable => answer(
                json!({"default":"foreground","classes":{},"slowPrefixes":[],"quick":[]}),
                None,
            ),
            Command::SessionOpen(args) => {
                let session = self.store.open_session(
                    args.session_id,
                    args.title,
                    args.grant,
                    args.context,
                )?;
                let event = Event::new("agent.sessionOpened", json!({"sessionId":session.id}));
                answer(session, Some(event))
            }
            Command::SessionList => answer(self.store.list(), None),
            Command::SessionRead(args) => answer(self.store.session(&args.session_id)?, None),
            Command::SessionRename(args) => answer(
                self.store.rename_session(&args.session_id, args.title)?,
                None,
            ),
            Command::SessionDelete(args) => {
                self.store.delete_session(&args.session_id)?;
                let event =
                    Event::new("agent.sessionDeleted", json!({"sessionId":args.session_id}));
                answer(json!({"deleted":true}), Some(event))
            }
            Command::ContextSet(args) => {
                let previous = self.store.session(&args.session_id)?.context_revision;
                let session = self.store.set_context(
                    &args.session_id,
                    args.expected_revision,
                    args.context,
                )?;
                let event = (previous != session.context_revision).then(|| {
                    Event::new(
                        "agent.contextChanged",
                        json!({"sessionId":session.id,"revision":session.context_revision}),
                    )
                });
                answer(session, event)
            }
            Command::GrantSet(args) => {
                answer(self.store.set_grant(&args.session_id, args.grant)?, None)
            }
            Command::CatalogueSet(args) => {
                args.discovery.validate()?;
                let count = args.discovery.actions.len();
                let changed = self.discovery.as_ref() != Some(&args.discovery);
                self.discovery = Some(args.discovery);
                answer(
                    json!({"actions":count}),
                    changed.then(|| Event::new("agent.toolsChanged", json!({"actions":count}))),
                )
            }
            Command::ToolsList(args) => {
                let session = self.store.session(&args.session_id)?;
                answer(
                    select_tools(self.catalogue()?, &session.context, &session.grant)?,
                    None,
                )
            }
            Command::ApprovalRequest(args) => {
                let discovery = self.catalogue()?.clone();
                let approval = self.store.request_approval(args, &discovery)?;
                let event = Event::new(
                    "agent.approvalRequested",
                    serde_json::to_value(&approval).map_err(|e| e.to_string())?,
                );
                answer(approval, Some(event))
            }
            Command::ApprovalResolve(args) => {
                let discovery = self.catalogue()?.clone();
                let approval = self.store.resolve_approval(args, &discovery)?;
                let event = Event::new(
                    "agent.approvalChanged",
                    json!({"sessionId":approval.session_id,"approvalId":approval.id,"status":approval.status}),
                );
                answer(approval, Some(event))
            }
            Command::ApprovalConsume(args) => {
                let discovery = self.catalogue()?.clone();
                // This is an authorization receipt only. No catalogue dispatch is
                // wired until B2 provides its authoritative scope/schema validation.
                answer(self.store.consume_approval(args, &discovery)?, None)
            }
            Command::TranscriptAppend(args) => {
                let bytes = self
                    .store
                    .transcript_append(&args.session_id, &args.entries)?;
                answer(json!({"bytes":bytes}), None)
            }
            Command::TranscriptRead(args) => {
                answer(self.store.transcript_read(&args.session_id)?, None)
            }
            Command::SnapshotDirectory(args) => answer(
                json!({"directory": self.store.snapshot_directory(&args.session_id)?}),
                None,
            ),
            Command::FileRevert(args) => answer(
                self.store.revert_file(&args.session_id, &args.snapshot)?,
                None,
            ),
        }
    }
    pub fn serve(&mut self, reader: &mut impl Read, writer: &mut impl Write) -> io::Result<()> {
        while let Some(value) = protocol::read_frame::<_, Value>(reader)? {
            let id = value
                .get("id")
                .and_then(Value::as_u64)
                .filter(|id| *id > 0 && *id <= MAX_SAFE_ID)
                .ok_or_else(|| {
                    io::Error::new(io::ErrorKind::InvalidData, "Invalid request identifier")
                })?;
            // Refuse unsupported payloads before another frame can be parsed out of them.
            if value
                .get("binaryLength")
                .and_then(Value::as_u64)
                .is_some_and(|n| n != 0)
            {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "Agent protocol does not accept binary payloads",
                ));
            }
            let result = serde_json::from_value::<Envelope>(value)
                .map_err(|e| e.to_string())
                .and_then(Envelope::decode)
                .and_then(|cmd| self.dispatch(cmd));
            let reply = match result {
                Ok((result, event)) => {
                    if let Some(event) = event {
                        protocol::write_frame(writer, &event)?;
                    }
                    Reply::new(id, Ok(result))
                }
                Err(error) => Reply::new(id, Err(error)),
            };
            match protocol::write_frame(writer, &reply) {
                Err(error) if error.kind() == io::ErrorKind::InvalidData => protocol::write_frame(
                    writer,
                    &Reply::new(id, Err("Agent result exceeds frame limit".into())),
                )?,
                result => result?,
            }
        }
        Ok(())
    }
}
