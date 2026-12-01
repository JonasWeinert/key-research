// org.key.notes over a workspace host's real store, indexer and dispatch (docs/architecture/
// plugin-packages.md, "Tests"): a note saved through its typed action is indexed at once through
// the host's `library.indexer` seam, so the links it makes show as backlinks and its text is
// found; turned off, notes are refused and stay, and turned on they answer as before. The host
// compiles this file under cfg(test) from its generated registration list (plugins.rs).
mod tests {
    use crate::actions::tests::with_workspace_action_host;
    use serde_json::{Value, json};

    #[test]
    fn a_saved_note_is_indexed_with_its_links_through_the_host() {
        with_workspace_action_host(false, |_, legacy, reply| {
            let run = |action: &str, params: Value| {
                let result = reply(action, params);
                assert_eq!(result["ok"], true, "{action}: {result}");
                result["result"].clone()
            };
            let source = run("library.source.create", json!({"source":{"kind":"reference","title":"Sleep and memory","indexStatus":"metadata"}}))["id"]
                .as_str()
                .unwrap()
                .to_string();
            let body = format!("Spindles predict recall. See [the paper](key://source/{source}).");
            let note = run("note.save", json!({"title":"Spindles","body":body}));
            let id = note["id"].as_str().unwrap().to_string();
            assert_eq!(note["body"], body);
            // The link the note makes is written with the save (index_note), not later.
            let backlinks = legacy("store_links", json!({"kind":"source","id":source}));
            assert!(backlinks.to_string().contains(&id), "{backlinks}");
            assert_eq!(run("note.get", json!({"id":id})), legacy("store_note", json!({"id":id})));
            assert_eq!(run("note.list", json!({})), legacy("store_notes", json!({})));
        });
    }

    /// Turned off in the running host, notes' commands and actions are refused; its notes and
    /// the links they make stay, and turned on again they answer as before.
    #[test]
    fn turned_off_notes_are_refused_by_the_host_and_their_notes_stay() {
        with_workspace_action_host(false, |_, legacy, reply| {
            let source = reply("library.source.create", json!({"source":{"kind":"reference","title":"Kept source","indexStatus":"metadata"}}))["result"]["id"]
                .as_str()
                .unwrap()
                .to_string();
            let saved = reply("note.save", json!({"title":"Kept","body":format!("[[Kept source]] [x](key://source/{source})")}));
            assert_eq!(saved["ok"], true, "{saved}");
            let id = saved["result"]["id"].as_str().unwrap().to_string();
            let disable = |ids: Value| legacy("plugins_state", json!({"disabled": ids}));
            disable(json!(["org.key.notes"]));
            let refused = |run: &dyn Fn()| std::panic::catch_unwind(std::panic::AssertUnwindSafe(run)).is_err();
            assert!(refused(&|| drop(reply("note.list", json!({})))));
            assert!(refused(&|| drop(legacy("store_note", json!({"id":id})))));
            // The library and its links keep working, and still show the note as a backlink.
            assert!(legacy("store_links", json!({"kind":"source","id":source})).to_string().contains(&id));
            disable(json!([]));
            let got = reply("note.get", json!({"id":id}));
            assert_eq!(got["result"]["body"], format!("[[Kept source]] [x](key://source/{source})"), "{got}");
        });
    }
}
