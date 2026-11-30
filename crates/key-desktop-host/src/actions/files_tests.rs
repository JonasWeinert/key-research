//! Item 13: typed file, terminal, media, import and citation actions on a real host,
//! compared with the legacy commands they adapt.
use super::tests::with_workspace_action_host;
use super::{binary_params, normalize};
use crate::ipc::Envelope;
use serde_json::{Value, json};

/// Linked folders must lie outside the workspace, whose root is the temporary directory's parent.
pub(super) fn outside() -> tempfile::TempDir {
    tempfile::tempdir_in(std::env::current_exe().unwrap().parent().unwrap()).unwrap()
}

pub(super) fn ok(reply: &dyn Fn(&str, Value) -> Value, action: &str, params: Value) -> Value {
    let result = reply(action, params);
    assert_eq!(result["ok"], true, "{action}: {result}");
    result["result"].clone()
}

#[test]
fn actions_files_keep_revisions_tables_runs_and_terminal_ownership() {
    with_workspace_action_host(false, |_, legacy, reply| {
        let run = |action: &str, params: Value| ok(reply, action, params);
        let files = outside();
        std::fs::write(files.path().join("notes.txt"), "original").unwrap();
        std::fs::write(files.path().join("table.csv"), "name,value\n\"Quoted, name\",12\n").unwrap();
        std::fs::write(files.path().join("data.bin"), "x").unwrap();
        let folder = legacy("store_linked_link", json!({"path":files.path()}));
        let folder_id = folder["id"].as_str().unwrap().to_string();
        let at = |path: &str| legacy("store_linked_file_at", json!({"folderId":folder_id,"path":path}))["id"].as_str().unwrap().to_string();
        let (text, table, other) = (at("notes.txt"), at("table.csv"), at("data.bin"));

        let read = run("library.file.text.read", json!({"id":text}));
        assert_eq!(read, legacy("file_text_read", json!({"id":text})));
        assert_eq!(read["text"], "original");
        assert_eq!(run("library.file.table.read", json!({"id":table,"delimiter":"csv"})), legacy("file_table_read", json!({"id":table,"delimiter":"csv"})));
        let bad = reply("library.file.table.read", json!({"id":table,"delimiter":"pipe"}));
        assert_eq!((bad["ok"].clone(), bad["error"]["message"].clone()), (json!(false), json!("Unknown table delimiter")));

        // Saves are fenced by the revision they were read at; a stale revision changes nothing.
        let saved = run("library.file.text.save", json!({"id":text,"text":"edited","encoding":read["encoding"],"expected":read["revision"]}));
        assert!(saved["hash"].is_string());
        assert_eq!(std::fs::read_to_string(files.path().join("notes.txt")).unwrap(), "edited");
        let stale = reply("library.file.text.save", json!({"id":text,"text":"lost","encoding":read["encoding"],"expected":read["revision"]}));
        assert_eq!(stale["ok"], false);
        assert_eq!(stale["error"]["code"], "execution_failed");
        assert_eq!(std::fs::read_to_string(files.path().join("notes.txt")).unwrap(), "edited");
        assert_eq!(reply("library.file.text.read", json!({"id":"missing"}))["ok"], false);

        // Run plans: an unsupported file, then a script with an unavailable environment.
        assert_eq!(run("library.file.run.plan", json!({"id":other})), legacy("file_run_plan", json!({"id":other})));
        assert_eq!(run("library.file.run.plan", json!({"id":other}))["supported"], false);
        std::fs::write(files.path().join("script.py"), "print(42)").unwrap();
        let script = at("script.py");
        let plan = run("library.file.run.plan", json!({"id":script,"environmentId":"removed-venv"}));
        assert_eq!(plan, legacy("file_run_plan", json!({"id":script,"environmentId":"removed-venv"})));
        assert!(plan["plan"].is_null() && plan["error"].as_str().unwrap().contains("unavailable"));
        assert_eq!(reply("library.file.run", json!({"id":other}))["error"]["message"], "This file has no supported runner");
        assert_eq!(run("library.file.environments", json!({"folderId":folder_id}))["environments"].is_array(), true);

        // A terminal session: typed input and polling reach the PTY the typed open made.
        let session = run("library.terminal.open", json!({"folderId":folder_id,"cols":100}))["session"].as_u64().unwrap();
        assert_eq!(run("library.terminal.resize", json!({"session":session,"cols":90,"rows":30})), Value::Null);
        assert_eq!(run("library.terminal.input", json!({"session":session,"text":"printf 'ACTION_PTY_OK\\n'; exit 0\n"})), Value::Null);
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
        let mut output = Vec::new();
        loop {
            let poll = run("library.terminal.poll", json!({"session":session}));
            output.extend(poll["data"].as_array().unwrap().iter().map(|v| v.as_u64().unwrap() as u8));
            if poll["eof"] == true && poll["exitCode"].is_number() {
                break;
            }
            assert!(std::time::Instant::now() < deadline, "{}", String::from_utf8_lossy(&output));
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        assert!(String::from_utf8_lossy(&output).contains("ACTION_PTY_OK"));
        assert_eq!(run("library.terminal.close", json!({"session":session})), Value::Null);
        // A closed (or never opened) session is refused like the legacy command refuses it.
        let closed = reply("library.terminal.poll", json!({"session":session}));
        assert_eq!(closed["ok"], false);
        let legacy_closed = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| legacy("file_terminal_poll", json!({"session":session}))));
        assert!(legacy_closed.is_err());
    });
}

#[test]
fn actions_large_parameters_arrive_in_the_binary_frame() {
    let params = json!({"workspaceId":"one","id":"f","text":"x".repeat(600_000),"encoding":"utf8","expected":{}});
    let mut envelope = Envelope { id: 1, command: "actions_run".into(), args: json!({"action":"library.file.text.save"}), binary_length: 0, headers: Default::default() };
    let mut binary = serde_json::to_vec(&params).unwrap();
    binary_params(&mut envelope, &mut binary);
    assert!(binary.is_empty());
    assert_eq!(normalize(&mut envelope, &binary).unwrap().as_deref(), Some("library.file.text.save"));
    assert_eq!(envelope.command, "file_text_save");
    assert_eq!(envelope.args["text"].as_str().unwrap().len(), 600_000);
    assert!(envelope.args.get("workspaceId").is_none());
    // Parameters already in the envelope keep any binary frame, which normalization refuses.
    let mut envelope = Envelope { id: 2, command: "actions_run".into(), args: json!({"action":"library.file.text.save","params":{}}), binary_length: 0, headers: Default::default() };
    let mut binary = b"{}".to_vec();
    binary_params(&mut envelope, &mut binary);
    assert!(normalize(&mut envelope, &binary).is_err());
    // Legacy commands never change.
    let mut envelope = Envelope { id: 3, command: "file_text_save".into(), args: json!({}), binary_length: 0, headers: Default::default() };
    let mut binary = b"{}".to_vec();
    binary_params(&mut envelope, &mut binary);
    assert_eq!(binary, b"{}");
}
