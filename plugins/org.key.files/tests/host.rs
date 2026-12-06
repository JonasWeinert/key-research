// org.key.files over a workspace host's real store and dispatch (docs/architecture/
// plugin-packages.md, "Tests"): its typed actions and its host commands reach the package through
// the host's plugin list and answer like the host commands they were (moved from the host's
// file_commands.rs and actions/files_tests.rs). The host compiles this file under cfg(test) from
// its generated registration list (plugins.rs).
mod tests {
    use crate::actions::files_tests::{ok, outside};
    use crate::actions::tests::with_workspace_action_host;
    use crate::ipc::Output;
    use serde_json::{Value, json};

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
            // An unknown delimiter is refused by the manifest's schema (crates/key-linked-files/tests/actions.rs).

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

    /// The host's raw file commands (the binary-framed save included) reach the plugin, and an
    /// open terminal keeps the host from suspending. Runs in a child process with a fixed shell.
    #[test]
    fn file_host_dispatch_round_trip() {
        const CHILD: &str = "KEY_FILE_DISPATCH_CHILD";
        if std::env::var_os(CHILD).is_none() {
            // The child starts from a clean environment: in a full parallel run other tests set
            // variables in this process (KEY_PDF_ENGINE_IN_PROCESS, …), which a child would inherit.
            let mut child = std::process::Command::new(std::env::current_exe().unwrap());
            child.env_clear();
            for name in ["PATH", "HOME", "TMPDIR", "USER", "LANG"] {
                if let Some(value) = std::env::var_os(name) {
                    child.env(name, value);
                }
            }
            let output = child
                .args(["--exact", "backend::plugins::org_key_files_host_tests::tests::file_host_dispatch_round_trip", "--nocapture", "--test-threads=1"])
                .env(CHILD, "1")
                .env("KEY_OPENALEX_ENABLED", "0")
                .env("KEY_INDEX_EMBEDDINGS", "0")
                .env("KEY_CONNECTORS_NO_AUTO_CHECK", "1")
                .env("SHELL", "/bin/sh")
                .output()
                .unwrap();
            assert!(output.status.success(), "{}\n{}", String::from_utf8_lossy(&output.stdout), String::from_utf8_lossy(&output.stderr));
            return;
        }
        let root = tempfile::tempdir().unwrap();
        let files = tempfile::tempdir().unwrap();
        std::fs::write(files.path().join("unknown.data"), "original").unwrap();
        let host = crate::backend::Host::new(root.path().join("workspace/Library")).unwrap();
        let folder = host.library.store.link_folder(files.path()).unwrap();
        let file = host.library.store.linked_file_at(&folder.id, "unknown.data").unwrap();
        let runtime = tokio::runtime::Builder::new_multi_thread().worker_threads(2).build().unwrap();
        let headers = http::HeaderMap::new();
        let call = |command: &str, args: Value, binary: &[u8]| {
            let output = runtime.block_on(host.dispatch(command, &args, binary, &headers)).unwrap();
            let Output::Json(value) = output else { panic!("Expected JSON") };
            value
        };
        let unsupported = call("file_run_plan", json!({"id":file.id}), &[]);
        assert_eq!(unsupported["supported"], false);
        std::fs::write(files.path().join("script.py"), "print(42)").unwrap();
        let script = host.library.store.linked_file_at(&folder.id, "script.py").unwrap();
        let unavailable = call("file_run_plan", json!({"id":script.id,"environmentId":"removed-venv"}), &[]);
        assert_eq!(unavailable["supported"], true);
        assert!(unavailable["plan"].is_null());
        assert!(unavailable["error"].as_str().unwrap().contains("unavailable"));
        assert!(unavailable["environments"].is_array());
        let read = call("file_text_read", json!({"id":file.id}), &[]);
        assert_eq!(read["text"], "original");
        let text = "large file text\n".repeat(80000);
        let save = json!({"id":file.id,"text":text,"encoding":read["encoding"],"expected":read["revision"]});
        let written = call("file_text_save", json!({}), &serde_json::to_vec(&save).unwrap());
        assert!(written["hash"].is_string());
        assert_eq!(std::fs::read_to_string(files.path().join("unknown.data")).unwrap(), text);
        assert!(runtime.block_on(host.dispatch("file_text_read", &json!({"id":"other-workspace"}), &[], &headers)).is_err());
        let session = call("file_terminal_open", json!({"folderId":folder.id}), &[])["session"].as_u64().unwrap();
        assert!(!host.can_suspend());
        call("file_terminal_input", json!({"session":session,"text":"printf 'HOST_PTY_OK\\n'; exit 0\n"}), &[]);
        // A guard against a hung shell, not a speed bound: a loaded machine starts one slowly.
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(60);
        let mut output = Vec::new();
        loop {
            let poll = call("file_terminal_poll", json!({"session":session}), &[]);
            output.extend(poll["data"].as_array().unwrap().iter().map(|v| v.as_u64().unwrap() as u8));
            if poll["eof"] == true && poll["exitCode"].is_number() {
                break;
            }
            assert!(std::time::Instant::now() < deadline);
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        assert!(String::from_utf8_lossy(&output).contains("HOST_PTY_OK"));
        call("file_terminal_close", json!({"session":session}), &[]);
        // The session is gone. (Not `plugins().busy()`: search may still be indexing the file saved above.)
        assert!(runtime.block_on(host.dispatch("file_terminal_poll", &json!({"session":session}), &[], &headers)).is_err(), "no terminal is left open");
    }
}
