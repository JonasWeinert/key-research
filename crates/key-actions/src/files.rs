//! Connected files, their runs and terminals. Every action names its workspace and the
//! linked file, folder or terminal session explicitly; the existing key-files handlers keep
//! confinement, revision fences, run plans and per-workspace PTY ownership.
use crate::desktop::{Definition, input, spec};
use serde_json::{Value, json};

input!(TextRead, text_read, "file_text_read", { id: String, offset: Option<u64>, limit: Option<usize>, expected: Option<Value>, });
input!(TextSave, text_save, "file_text_save", { id: String, text: String, encoding: String, expected: Value, });
input!(TableRead, table_read, "file_table_read", { id: String, delimiter: String, });
input!(RunPlan, run_plan, "file_run_plan", { id: String, refresh: Option<bool>, environment_id: Option<String>, });
input!(Run, run, "file_run", { id: String, environment_id: Option<String>, });
input!(Environments, environments, "file_environments", { folder_id: String, dir: Option<String>, refresh: Option<bool>, });
input!(TerminalOpen, terminal_open, "file_terminal_open", { folder_id: String, dir: Option<String>, cols: Option<u16>, rows: Option<u16>, });
input!(TerminalInput, terminal_input, "file_terminal_input", { session: u64, text: String, });
input!(TerminalResize, terminal_resize, "file_terminal_resize", { session: u64, cols: u16, rows: u16, });
input!(TerminalPoll, terminal_poll, "file_terminal_poll", { session: u64, });
input!(TerminalClose, terminal_close, "file_terminal_close", { session: u64, });

/// A compact definition: the spec plus the existing command it adapts.
#[allow(clippy::too_many_arguments)]
pub(crate) fn def(
    name: &str,
    title: &str,
    description: &str,
    mutates: bool,
    properties: Value,
    required: &[&str],
    result: Value,
    command: &'static str,
    prepare: fn(Value) -> Result<crate::PreparedCall, String>,
) -> Definition {
    Definition {
        spec: spec(
            name,
            title,
            description,
            mutates,
            properties,
            required,
            result,
        ),
        command,
        prepare,
    }
}

pub(crate) fn definitions() -> Vec<Definition> {
    let s = json!({"type":"string"});
    let opt_s = json!({"type":["string","null"]});
    let opt_b = json!({"type":["boolean","null"]});
    let object = json!({"type":"object"});
    let session = json!({"type":"integer","minimum":0});
    let size = json!({"type":"integer","minimum":0,"maximum":65535});
    let none = json!({"type":"null"});
    vec![
        def(
            "library.file.text.read",
            "Read a connected text file",
            "Read a window of an explicit linked file's text from offset (default 0) with at most limit bytes (default 65536), its encoding, revision and whether it is complete and editable. A later window passes the expected revision and fails when the file changed.",
            false,
            json!({"id":s,"offset":{"type":["integer","null"],"minimum":0},"limit":{"type":["integer","null"],"minimum":0},"expected":{"type":["object","null"]}}),
            &["id"],
            object.clone(),
            "file_text_read",
            text_read,
        ),
        def(
            "library.file.text.save",
            "Save a connected text file",
            "Atomically replace an explicit linked file's text in its encoding when the disk still has the expected revision, then sync and index it. Returns the new revision; a file changed in another app fails.",
            true,
            json!({"id":s,"text":s,"encoding":{"type":"string","enum":["utf8","utf8-bom","utf16-le","utf16-be"]},"expected":object}),
            &["id", "text", "encoding", "expected"],
            object.clone(),
            "file_text_save",
            text_save,
        ),
        def(
            "library.file.table.read",
            "Read a delimited table",
            "Read an explicit linked CSV or TSV file as rows (delimiter csv or tsv), with its column count and whether rows were cut off.",
            false,
            json!({"id":s,"delimiter":{"type":"string","enum":["csv","tsv"]}}),
            &["id", "delimiter"],
            object.clone(),
            "file_table_read",
            table_read,
        ),
        def(
            "library.file.run.plan",
            "Plan a file run",
            "Read how an explicit linked file would run: whether it is supported, the plan (or the error) in the chosen or remembered environment, the environments for its language and whether they are being refreshed. refresh looks for environments again.",
            false,
            json!({"id":s,"refresh":opt_b,"environmentId":opt_s}),
            &["id"],
            object.clone(),
            "file_run_plan",
            run_plan,
        ),
        def(
            "library.file.run",
            "Run a file",
            "Run an explicit linked file in the chosen or remembered environment in a new terminal session, remembering the environment. Returns the session and the plan.",
            true,
            json!({"id":s,"environmentId":opt_s}),
            &["id"],
            object.clone(),
            "file_run",
            run,
        ),
        def(
            "library.file.environments",
            "List run environments",
            "List the run environments found for a directory (dir, relative, default the root) of an explicit connected folder. refresh looks again.",
            false,
            json!({"folderId":s,"dir":opt_s,"refresh":opt_b}),
            &["folderId"],
            object.clone(),
            "file_environments",
            environments,
        ),
        def(
            "library.terminal.open",
            "Open a terminal",
            "Open the user's shell in a new terminal session in a directory (dir, relative, default the root) of an explicit connected folder, cols × rows (default 80 × 24). Returns the session.",
            true,
            json!({"folderId":s,"dir":opt_s,"cols":{"type":["integer","null"],"minimum":0,"maximum":65535},"rows":{"type":["integer","null"],"minimum":0,"maximum":65535}}),
            &["folderId"],
            json!({"type":"object","properties":{"session":session},"required":["session"]}),
            "file_terminal_open",
            terminal_open,
        ),
        def(
            "library.terminal.input",
            "Type into a terminal",
            "Send text to an explicit terminal session of this workspace.",
            true,
            json!({"session":session,"text":s}),
            &["session", "text"],
            none.clone(),
            "file_terminal_input",
            terminal_input,
        ),
        def(
            "library.terminal.resize",
            "Resize a terminal",
            "Resize an explicit terminal session of this workspace to cols × rows.",
            true,
            json!({"session":session,"cols":size,"rows":size}),
            &["session", "cols", "rows"],
            none.clone(),
            "file_terminal_resize",
            terminal_resize,
        ),
        def(
            "library.terminal.poll",
            "Read terminal output",
            "Take the output an explicit terminal session of this workspace produced since the last poll (bytes), how much was dropped, its exit code and whether it ended. Polling takes the output, so it counts as a change.",
            true,
            json!({"session":session}),
            &["session"],
            object,
            "file_terminal_poll",
            terminal_poll,
        ),
        def(
            "library.terminal.close",
            "Close a terminal",
            "End an explicit terminal session of this workspace and its process.",
            true,
            json!({"session":session}),
            &["session"],
            none,
            "file_terminal_close",
            terminal_close,
        ),
    ]
}
