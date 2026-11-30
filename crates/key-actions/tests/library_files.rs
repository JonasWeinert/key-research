mod common;
use common::{exact, rejected};
use key_actions::{ErrorCode, prepare};
use serde_json::json;

#[test]
fn file_and_terminal_actions_prepare_exact_existing_commands() {
    let revision = json!({"size":3,"modified":"1","identity":"i","changed":"1","hash":null});
    exact(&[
        (
            "library.file.text.read",
            "file_text_read",
            json!({"id":"f"}),
        ),
        (
            "library.file.text.read",
            "file_text_read",
            json!({"id":"f","offset":65536,"expected":revision,"limit":null}),
        ),
        (
            "library.file.text.save",
            "file_text_save",
            json!({"id":"f","text":"","encoding":"utf16-le","expected":revision}),
        ),
        (
            "library.file.table.read",
            "file_table_read",
            json!({"id":"f","delimiter":"tsv"}),
        ),
        (
            "library.file.run.plan",
            "file_run_plan",
            json!({"id":"f","refresh":false}),
        ),
        (
            "library.file.run.plan",
            "file_run_plan",
            json!({"id":"f","environmentId":null}),
        ),
        ("library.file.run", "file_run", json!({"id":"f"})),
        (
            "library.file.run",
            "file_run",
            json!({"id":"f","environmentId":"venv"}),
        ),
        (
            "library.file.environments",
            "file_environments",
            json!({"folderId":"d","dir":"src","refresh":true}),
        ),
        (
            "library.terminal.open",
            "file_terminal_open",
            json!({"folderId":"d","dir":""}),
        ),
        (
            "library.terminal.open",
            "file_terminal_open",
            json!({"folderId":"d","cols":120,"rows":null}),
        ),
        (
            "library.terminal.input",
            "file_terminal_input",
            json!({"session":3,"text":"ls\r"}),
        ),
        (
            "library.terminal.resize",
            "file_terminal_resize",
            json!({"session":3,"cols":1000,"rows":1}),
        ),
        (
            "library.terminal.poll",
            "file_terminal_poll",
            json!({"session":0}),
        ),
        (
            "library.terminal.close",
            "file_terminal_close",
            json!({"session":3}),
        ),
    ]);
}

#[test]
fn file_and_terminal_actions_reject_open_or_hidden_inputs() {
    rejected(&[
        ("library.file.text.read", json!({})),
        ("library.file.text.read", json!({"id":"f","offset":-1})),
        (
            "library.file.text.read",
            json!({"id":"f","path":"/etc/passwd"}),
        ),
        (
            "library.file.text.save",
            json!({"id":"f","text":"x","encoding":"utf8"}),
        ),
        ("library.file.table.read", json!({"id":"f"})),
        ("library.file.run", json!({"id":"f","argv":["sh"]})),
        ("library.terminal.open", json!({"dir":"x"})),
        (
            "library.terminal.open",
            json!({"folderId":"d","cols":70000}),
        ),
        ("library.terminal.input", json!({"session":"3","text":"x"})),
        (
            "library.terminal.resize",
            json!({"session":3,"cols":-1,"rows":2}),
        ),
        ("library.terminal.poll", json!({})),
        (
            "library.terminal.close",
            json!({"session":1,"owner":"other"}),
        ),
    ]);
    assert_eq!(
        prepare(
            "library.terminal.poll",
            json!({"workspaceId":"all","session":1})
        )
        .unwrap_err()
        .code,
        ErrorCode::InvalidParams
    );
}
