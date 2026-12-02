// Citation links are what a click on a citation waits for: the package schedules their host
// commands as interactive and never slow (its manifest's `scheduling.commands`, which the host's
// priority table, the bridge's slow lane and the ledger read), so background work never delays them.
#[test]
fn citation_links_bypass_background_work() {
    let manifest: serde_json::Value = serde_json::from_str(include_str!("../../../manifest.json")).unwrap();
    let commands = manifest["scheduling"]["commands"].as_array().unwrap();
    for command in ["store_cite_links", "store_cite_resolve"] {
        let facts = commands.iter().find(|c| c["command"] == command).unwrap_or_else(|| panic!("{command} is scheduled"));
        assert_eq!(facts["class"], "interactive", "{command}");
        assert_ne!(facts["slow"], true, "{command}");
    }
}
