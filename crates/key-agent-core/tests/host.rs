use key_agent_core::protocol::{read_frame, write_frame};
use serde_json::{Value, json};
use std::{
    io::{Cursor, Write},
    process::{Command, Stdio},
};
use tempfile::tempdir;

#[test]
fn host_real_process_uses_framed_stdio_and_reports_unavailable_providers() {
    let root = tempdir().unwrap();
    let mut child = Command::new(env!("CARGO_BIN_EXE_key-agent-host"))
        .arg("--data-dir")
        .arg(root.path())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let mut input = child.stdin.take().unwrap();
    for (id, command, args) in [
        (1, "agent.capabilities", json!({})),
        (2, "sessions.list", json!({})),
        (3, "provider.prompt", json!({})),
    ] {
        write_frame(
            &mut input,
            &json!({"id":id,"command":command,"args":args,"binaryLength":0}),
        )
        .unwrap();
    }
    drop(input);
    let output = child.wait_with_output().unwrap();
    assert!(output.status.success(), "{:?}", output.stderr);
    let mut reader = Cursor::new(output.stdout);
    let caps: Value = read_frame(&mut reader).unwrap().unwrap();
    assert_eq!(caps["result"]["engineAvailable"], false);
    assert_eq!(caps["result"]["providers"], json!([]));
    let list: Value = read_frame(&mut reader).unwrap().unwrap();
    assert_eq!(list["result"], json!([]));
    let error: Value = read_frame(&mut reader).unwrap().unwrap();
    assert_eq!(error["ok"], false);
    assert!(
        error["error"]
            .as_str()
            .unwrap()
            .contains("Unknown agent command")
    );
    assert!(read_frame::<_, Value>(&mut reader).unwrap().is_none());
}

#[test]
fn host_in_process_emits_committed_events_and_rejects_stale_context() {
    use key_agent_core::{host::Host, sessions::Store};
    let root = tempdir().unwrap();
    let mut host = Host::new(Store::open(root.path()).unwrap());
    let context = json!({"workspaceId":"w","view":"document","documentKind":"docx","activeResourceId":"doc-1","selection":null});
    let mut input = vec![];
    let discovery: Value = serde_json::from_str(include_str!("fixtures/discovery.json")).unwrap();
    let grant = json!({"workspaceId":"w","actions":["text.insert","document.outline"],"allowMutations":true});
    for (id, command, args) in [
        (
            1,
            "sessions.open",
            json!({"sessionId":"s","title":"Research","context":context,"grant":grant}),
        ),
        (2, "catalogue.set", json!({"discovery":discovery})),
        (3, "tools.list", json!({"sessionId":"s"})),
        (
            4,
            "context.set",
            json!({"sessionId":"s","expectedRevision":0,"context":context}),
        ),
    ] {
        write_frame(
            &mut input,
            &json!({"id":id,"command":command,"args":args,"binaryLength":0}),
        )
        .unwrap();
    }
    let mut output = vec![];
    host.serve(&mut Cursor::new(input), &mut output).unwrap();
    let mut reader = Cursor::new(output);
    let mut frames = vec![];
    while let Some(frame) = read_frame::<_, Value>(&mut reader).unwrap() {
        frames.push(frame);
    }
    assert_eq!(frames[0]["event"], "agent.sessionOpened");
    assert_eq!(frames[0]["id"], 0);
    assert_eq!(frames[1]["result"]["contextRevision"], 1);
    assert_eq!(frames[2]["event"], "agent.toolsChanged");
    assert_eq!(frames[4]["result"].as_array().unwrap().len(), 2);
    assert_eq!(frames[5]["ok"], false);
    drop(host);
    assert_eq!(
        Store::open(root.path())
            .unwrap()
            .session("s")
            .unwrap()
            .context_revision,
        1
    );
}

#[test]
fn host_bad_input_exits_headlessly_without_persisting_state() {
    let root = tempdir().unwrap();
    let mut child = Command::new(env!("CARGO_BIN_EXE_key-agent-host"))
        .arg("--data-dir")
        .arg(root.path())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(&[1, 0, 0, 0, b'x'])
        .unwrap();
    let output = child.wait_with_output().unwrap();
    assert!(!output.status.success());
    assert!(output.stdout.is_empty());
    assert!(!root.path().join("key-agent/sessions.json").exists());
}
