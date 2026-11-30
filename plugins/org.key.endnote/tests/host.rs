// org.key.endnote over a workspace host's real seams (docs/architecture/plugin-packages.md,
// "Tests"): its typed actions through the host's own action path and plugin packages, compared
// with the host commands they run (moved from the host's files_tests). The host compiles this
// file under cfg(test) from its generated registration list (plugins.rs).
mod tests {
    use crate::actions::files_tests::{ok, outside};
    use crate::actions::tests::with_workspace_action_host;
    use serde_json::{Value, json};

    #[test]
    fn endnote_actions_match_their_commands_on_a_real_host() {
        with_workspace_action_host(false, |_, legacy, reply| {
            let run = |action: &str, params: Value| ok(reply, action, params);
            legacy("store_index_control", json!({"action":"pause"}));
            for (action, command) in [("library.endnote.status", "store_endnote_status"), ("library.endnote.progress", "store_endnote_progress")] {
                assert_eq!(run(action, json!({})), legacy(command, json!({})), "{action}");
            }
            // A missing EndNote library fails.
            let empty = outside();
            assert_eq!(reply("library.endnote.preview", json!({"path":empty.path().join("missing.enl")}))["ok"], false);
        });
    }
}
