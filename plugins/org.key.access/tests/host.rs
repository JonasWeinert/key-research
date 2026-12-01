// org.key.access over a workspace host's real dispatch and seams (docs/architecture/
// plugin-packages.md, "Tests"): its typed actions reach the package through the host's plugin
// list and its host commands answer through the host's `metadata.scholarAccess` seam, as main's
// half asks them. The host compiles this file under cfg(test) from its generated registration
// list (plugins.rs).
mod tests {
    use crate::actions::tests::with_workspace_action_host;
    use serde_json::json;

    #[test]
    fn access_actions_answer_through_the_hosts_scholar_access_seam() {
        with_workspace_action_host(false, |_, legacy, reply| {
            // The publishers Key knows, with their pauses, offline.
            let platforms = reply("access.platform.list", json!({}));
            assert_eq!(platforms["ok"], true, "{platforms}");
            assert!(platforms["result"]["platforms"].as_array().is_some_and(|p| p.iter().any(|p| p["id"] == "elsevier")));
            assert_eq!(platforms["result"]["pace"]["publishers"]["elsevier"], json!([5.0, 7.0]));
            assert_eq!(platforms["result"], legacy("web_access_platforms", json!({})), "the command main used answers the same");
            // An address that is not the web is refused before anything is asked.
            let refused = reply("access.route.list", json!({"url": "javascript:alert(1)"}));
            assert_eq!(refused["ok"], false, "{refused}");
            // Too short a name finds no institution and asks nobody.
            let none = reply("access.institution.list", json!({"query": "l"}));
            assert_eq!(none["result"], json!({"institutions": []}), "{none}");
        });
    }
}
