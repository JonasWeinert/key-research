// org.key.zotero over a workspace host's real seams (docs/architecture/plugin-packages.md,
// "Tests"): its typed actions through the host's own action path and plugin packages, compared
// with the host commands they run (moved from the host's files_tests). The host compiles this
// file under cfg(test) from its generated registration list (plugins.rs).
mod tests {
    use crate::actions::files_tests::{legacy_ok, ok, outside};
    use crate::actions::tests::with_workspace_action_host;
    use serde_json::{Value, json};

    #[test]
    fn zotero_actions_match_their_commands_on_a_real_host() {
        with_workspace_action_host(false, |_, legacy, reply| {
            let run = |action: &str, params: Value| ok(reply, action, params);
            legacy("store_index_control", json!({"action":"pause"}));
            // Status reads answer exactly like their commands; nothing is set up yet.
            for (action, command) in [
                ("library.zotero.status", "store_zotero_status"),
                ("library.zotero.progress", "store_zotero_progress"),
                ("library.zotero.pluginStatus", "store_zotero_plugin_status"),
            ] {
                assert_eq!(run(action, json!({})), legacy(command, json!({})), "{action}");
            }
            // A Zotero folder without a database fails the same way both ways.
            let empty = outside();
            assert_eq!(reply("library.zotero.preview", json!({"dataDir":empty.path()}))["ok"], false);
            assert_eq!(legacy_ok(legacy, "store_zotero_preview", json!({"dataDir":empty.path()})), false);
            assert_eq!(run("library.zotero.sync", json!({})), legacy("store_zotero_sync", json!({})));
        });
    }
}
