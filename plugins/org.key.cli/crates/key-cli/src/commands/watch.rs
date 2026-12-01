//! `key watch`: Key's event stream (SSE), reconnecting with Last-Event-ID.

use crate::Ctx;
use crate::cli::Watch;
use crate::error::{Class, CliError, Result};
use crate::output::{Mode, Style};
use serde_json::{Value, json};
use std::io::BufRead;
use std::time::Duration;

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Event {
    pub id: Option<String>,
    pub event: String,
    pub data: String,
}

/// Feeds SSE lines; returns an event at each blank line.
#[derive(Default)]
pub struct SseParser {
    current: Event,
    has_data: bool,
}

impl SseParser {
    pub fn line(&mut self, line: &str) -> Option<Event> {
        let line = line.trim_end_matches(['\r', '\n']);
        if line.is_empty() {
            let event = std::mem::take(&mut self.current);
            let had = std::mem::take(&mut self.has_data);
            return had.then(|| Event {
                event: if event.event.is_empty() {
                    "message".into()
                } else {
                    event.event
                },
                ..event
            });
        }
        if line.starts_with(':') {
            return None;
        }
        let (field, value) = line
            .split_once(':')
            .map(|(f, v)| (f, v.strip_prefix(' ').unwrap_or(v)))
            .unwrap_or((line, ""));
        match field {
            "id" => self.current.id = Some(value.to_string()),
            "event" => self.current.event = value.to_string(),
            "data" => {
                if self.has_data {
                    self.current.data.push('\n');
                }
                self.current.data.push_str(value);
                self.has_data = true;
            }
            _ => {}
        }
        None
    }
}

fn clock() -> String {
    let t = unsafe { libc::time(std::ptr::null_mut()) };
    let mut tm: libc::tm = unsafe { std::mem::zeroed() };
    unsafe { libc::localtime_r(&t, &mut tm) };
    format!("{:02}:{:02}:{:02}", tm.tm_hour, tm.tm_min, tm.tm_sec)
}

/// The stable JSON line for an event.
pub fn event_json(event: &Event) -> Value {
    json!({"id": event.id, "event": event.event, "data": serde_json::from_str::<Value>(&event.data).unwrap_or(Value::String(event.data.clone()))})
}

pub fn watch(ctx: &mut Ctx, args: Watch) -> Result<()> {
    let workspace = ctx.workspace()?;
    let mut last = args.since.clone();
    let mut announced = false;
    let mut failures = 0;
    loop {
        let stream = match ctx.client()?.events(&workspace, last.as_deref()) {
            Ok(stream) => stream,
            Err(error) if error.code == "replay_unavailable" => {
                ctx.out.note(ctx.out.paint(
                    Style::Yellow,
                    "Missed events while away; showing new ones from now.",
                ));
                last = None;
                continue;
            }
            Err(error) if error.class == Class::NotRunning && announced && failures < 30 => {
                failures += 1;
                std::thread::sleep(Duration::from_secs(1));
                continue;
            }
            Err(error) => return Err(error),
        };
        failures = 0;
        if !announced {
            ctx.out.note(
                ctx.out
                    .paint(Style::Dim, "Watching for changes; Ctrl-C stops."),
            );
            announced = true;
        }
        let mut parser = SseParser::default();
        let mut reader = stream.body;
        let mut line = String::new();
        loop {
            line.clear();
            match reader.read_line(&mut line) {
                Ok(0) | Err(_) => break,
                Ok(_) => {}
            }
            let Some(event) = parser.line(&line) else {
                continue;
            };
            if event.id.is_some() {
                last = event.id.clone();
            }
            let data: Value = serde_json::from_str(&event.data).unwrap_or(Value::Null);
            if let Some(filter) = &args.filter {
                let name = data["name"]
                    .as_str()
                    .or(data["action"].as_str())
                    .unwrap_or_default();
                if !name.contains(filter.as_str()) {
                    continue;
                }
            }
            match ctx.out.mode {
                Mode::Json => println!("{}", serde_json::to_string(&event_json(&event)).unwrap()),
                Mode::Quiet => {}
                Mode::Human => {
                    let (label, detail) = match event.event.as_str() {
                        "change" => (
                            ctx.out.paint(Style::Cyan, "change"),
                            data["name"].as_str().unwrap_or_default().to_string(),
                        ),
                        "action-result" => {
                            let ok = data["reply"]["ok"].as_bool().unwrap_or(false);
                            let status = if ok {
                                ctx.out.paint(Style::Green, "ok")
                            } else {
                                ctx.out.paint(
                                    Style::Red,
                                    data["reply"]["error"]["code"].as_str().unwrap_or("failed"),
                                )
                            };
                            (
                                ctx.out.paint(Style::Yellow, "result"),
                                format!(
                                    "{}  {status}",
                                    data["action"].as_str().unwrap_or_default()
                                ),
                            )
                        }
                        other => (other.to_string(), event.data.clone()),
                    };
                    let omitted = if data["omitted"] == json!(true) {
                        ctx.out
                            .paint(Style::Dim, "  (too large to send; query current state)")
                    } else {
                        String::new()
                    };
                    println!(
                        "{}  {label:<6}  {detail}{omitted}",
                        ctx.out.paint(Style::Dim, &clock())
                    );
                }
            }
            use std::io::Write;
            let _ = std::io::stdout().flush();
        }
        // The stream ended (Key quit, or the API restarted): reconnect from the last id.
        std::thread::sleep(Duration::from_millis(500));
        if crate::connection::info(&ctx.client()?.endpoint).is_err() {
            return Err(CliError::new(
                Class::NotRunning,
                "disconnected",
                "Key closed the event stream",
            )
            .hint("Key quit or turned off its local API."));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_server_sent_events() {
        let mut parser = SseParser::default();
        let wire = ": connected\n\nid: 7\nevent: change\ndata: {\"workspaceId\":\"w1\",\"name\":\"library.sources\"}\n\nid: 8\nevent: action-result\ndata: {\"a\":\ndata: 1}\n\n";
        let events: Vec<Event> = wire
            .split_inclusive('\n')
            .filter_map(|l| parser.line(l))
            .collect();
        assert_eq!(events.len(), 2);
        assert_eq!(
            events[0],
            Event {
                id: Some("7".into()),
                event: "change".into(),
                data: "{\"workspaceId\":\"w1\",\"name\":\"library.sources\"}".into()
            }
        );
        assert_eq!(events[1].data, "{\"a\":\n1}");
        assert_eq!(
            event_json(&events[0]),
            json!({"id": "7", "event": "change", "data": {"workspaceId": "w1", "name": "library.sources"}})
        );
    }
}
