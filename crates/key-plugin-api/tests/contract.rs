use key_plugin_api::{Manifest, schema::plugin_schema, wit::catalogue_wit};
use serde_json::{Value, json};
use std::path::PathBuf;

const EXAMPLES: &[(&str, &str)] = &[
    (
        "replications",
        include_str!(
            "../../../docs/architecture/plugin-interfaces/examples/replications/manifest.json"
        ),
    ),
    (
        "attach-email",
        include_str!(
            "../../../docs/architecture/plugin-interfaces/examples/attach-email/manifest.json"
        ),
    ),
    (
        "paper-theme",
        include_str!(
            "../../../docs/architecture/plugin-interfaces/examples/paper-theme/manifest.json"
        ),
    ),
    (
        "springer-extractor",
        include_str!(
            "../../../docs/architecture/plugin-interfaces/examples/springer-extractor/manifest.json"
        ),
    ),
];

fn docs() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../docs/architecture/plugin-interfaces")
}

fn example(name: &str) -> Value {
    serde_json::from_str(EXAMPLES.iter().find(|(n, _)| *n == name).unwrap().1).unwrap()
}

fn issues(value: Value) -> Vec<String> {
    let manifest: Manifest = serde_json::from_value(value).expect("parses");
    manifest
        .validate()
        .err()
        .unwrap_or_default()
        .into_iter()
        .map(|i| format!("{}: {}", i.path, i.message))
        .collect()
}

#[test]
fn example_manifests_parse_validate_and_round_trip() {
    for (name, text) in EXAMPLES {
        let value: Value = serde_json::from_str(text).unwrap();
        let manifest: Manifest =
            serde_json::from_value(value.clone()).unwrap_or_else(|e| panic!("{name}: {e}"));
        if let Err(problems) = manifest.validate() {
            panic!("{name}: {problems:#?}");
        }
        let again: Manifest =
            serde_json::from_value(serde_json::to_value(&manifest).unwrap()).unwrap();
        assert_eq!(again, manifest, "{name}");
    }
}

#[test]
fn unknown_fields_are_refused() {
    let mut value = example("attach-email");
    value["contributes"]["menus"][0]["css"] = json!("color: red");
    assert!(serde_json::from_value::<Manifest>(value).is_err());
}

#[test]
fn sealed_seams_cannot_be_provided_or_hooked() {
    let mut value = example("springer-extractor");
    value["provides"] = json!([{ "seam": "kernel.secrets", "version": "1.0.0" }]);
    value["permissions"][0]["permission"]["seams"] = json!(["kernel.secrets"]);
    assert!(
        issues(value)
            .iter()
            .any(|i| i.contains("kernel.secrets is sealed"))
    );

    let mut value = example("replications");
    value["hooks"] = json!([{ "hook": "kernel.audit", "mode": "serial" }]);
    assert!(
        issues(value)
            .iter()
            .any(|i| i.contains("unknown hook kernel.audit"))
    );
}

#[test]
fn help_topics_and_keybindings_are_checked() {
    let mut value = example("replications");
    value["contributes"]["help"] = json!([
        { "id": "replications", "title": "Replication checks", "summary": "How Key checks whether a study was replicated.", "links": [{ "label": "FORRT replications", "url": "https://forrt.org/replication-hub/" }] }
    ]);
    assert_eq!(issues(value.clone()), Vec::<String>::new());
    value["contributes"]["help"] = json!([
        { "id": "Bad id", "title": "", "summary": "x", "links": [{ "label": "Plain", "url": "http://example.org" }], "explain": "replications.what" },
        { "id": "dup", "title": "A", "summary": "x" },
        { "id": "dup", "title": "B", "summary": "x" }
    ]);
    let found = issues(value);
    for expected in ["help topic id", "title is 1 to 48", "https address", "only first-party help topics", "unique in the plugin"] {
        assert!(found.iter().any(|i| i.contains(expected)), "{expected} in {found:#?}");
    }
    let mut value = example("replications");
    value["contributes"]["keybindings"] = json!([{ "action": "org.example.replications.check", "mac": "cmd+cmd+r", "other": "ctrl+" }]);
    let found = issues(value);
    assert_eq!(found.iter().filter(|i| i.contains("not a key chord")).count(), 2, "{found:#?}");
    // First party: a shell command the plugin owns may be bound (canvas's New canvas).
    let canvas: Value = serde_json::from_str(include_str!("../../../plugins/org.key.canvas/manifest.json")).unwrap();
    assert_eq!(canvas["contributes"]["keybindings"][0]["action"], "new-canvas");
    assert_eq!(issues(canvas.clone()), Vec::<String>::new());
    let mut other = canvas;
    other["contributes"]["keybindings"][0]["action"] = json!("new-note");
    assert!(issues(other).iter().any(|i| i.contains("neither declared nor granted")));
}

#[test]
fn quick_actions_are_checked_like_menus() {
    let mut value = example("replications");
    value["contributes"]["quickActions"] = json!([{ "id": "check", "title": "Check replications", "icon": "review", "command": "org.example.replications.check" }]);
    assert_eq!(issues(value.clone()), Vec::<String>::new());
    value["contributes"]["quickActions"] = json!([
        { "id": "Bad id", "title": "", "icon": "", "command": "new-note", "params": [1] },
        { "id": "dup", "title": "A", "icon": "x", "command": "org.example.replications.check" },
        { "id": "dup", "title": "B", "icon": "x", "command": "org.example.replications.check" }
    ]);
    let found = issues(value);
    for expected in ["quick action id", "title is 1 to 40", "has an icon", "params are an object", "neither declared nor granted"] {
        assert!(found.iter().any(|i| i.contains(expected)), "{expected} in {found:#?}");
    }
    // First party: a shell command the plugin owns (the notes' New note).
    let notes: Value = serde_json::from_str(include_str!("../../../plugins/org.key.notes/manifest.json")).unwrap();
    assert_eq!(notes["contributes"]["quickActions"][0]["command"], "new-note");
    assert_eq!(issues(notes), Vec::<String>::new());
}

#[test]
fn jobs_run_actions_the_plugin_contributes_or_first_party_owns() {
    // A job that ignores the person and the Mac is Key's own; a period's grace anyone may ask for.
    let mut value = example("replications");
    value["scheduling"]["jobs"][0]["grace"] = json!("none");
    value["scheduling"]["jobs"][0]["everySecs"] = json!(0);
    let found = issues(value.clone());
    assert!(found.iter().any(|i| i.contains("only first-party jobs run without a grace")), "{found:#?}");
    assert!(found.iter().any(|i| i.contains("at most once a second")), "{found:#?}");
    value["scheduling"]["jobs"][0]["grace"] = json!("period");
    value["scheduling"]["jobs"][0]["everySecs"] = json!(20);
    value["scheduling"]["jobs"][0]["scope"] = json!("app");
    assert_eq!(issues(value), Vec::<String>::new());
    let mut value = example("replications");
    value["scheduling"]["jobs"][0]["action"] = json!("library.inbox.purge");
    assert!(issues(value.clone()).iter().any(|i| i.contains("jobs run the plugin's own actions")));
    // A first-party plugin owns actions in Key's catalogue: its jobs may run them.
    let first_party: serde_json::Value = serde_json::from_str(include_str!("../../../plugins/org.key.library/manifest.json")).unwrap();
    assert_eq!(first_party["scheduling"]["jobs"][0]["action"], "library.inbox.purge");
    assert_eq!(issues(first_party.clone()), Vec::<String>::new());
    let mut elsewhere = first_party;
    elsewhere["scheduling"]["jobs"][0]["action"] = json!("notes.purge");
    assert!(issues(elsewhere).iter().any(|i| i.contains("jobs run the plugin's own actions")));
}

#[test]
fn only_first_party_packages_schedule_host_commands() {
    // org.key.reading's and org.key.access's crates say how the desktop host runs their commands.
    for text in [include_str!("../../../plugins/org.key.reading/manifest.json"), include_str!("../../../plugins/org.key.access/manifest.json")] {
        let package: Value = serde_json::from_str(text).unwrap();
        assert!(!package["scheduling"]["commands"].as_array().unwrap().is_empty());
        assert_eq!(issues(package), Vec::<String>::new());
    }
    let mut value = example("replications");
    value["scheduling"]["commands"] = json!([{ "command": "web_access_routes", "slow": true }]);
    assert!(issues(value.clone()).iter().any(|i| i.contains("only first-party packages schedule host commands")));
    value["scheduling"]["commands"] = json!([{ "command": "web_access_routes", "lane": "fast" }]);
    assert!(serde_json::from_value::<Manifest>(value).is_err(), "closed: an unknown fact is refused");
}

#[test]
fn packages_declare_immediate_commands_and_their_notices() {
    // org.key.review's: a family prefix, and notices with ordered payloads and conditions.
    let review: Value = serde_json::from_str(include_str!("../../../plugins/org.key.review/manifest.json")).unwrap();
    assert_eq!(issues(review.clone()), Vec::<String>::new());
    let manifest: Manifest = serde_json::from_value(review.clone()).unwrap();
    let commands = manifest.scheduling.unwrap().commands;
    let decide = commands.iter().find(|c| c.command == "review_decide").unwrap();
    let fields: Vec<&str> = decide.notices[1].payload.as_ref().unwrap().0.iter().map(|(f, _)| f.as_str()).collect();
    assert_eq!(fields, ["reviewId", "rowId", "person", "phase", "decision", "state", "stage"], "fields keep their order");
    assert_eq!(decide.notices[2].when.as_ref().unwrap().equals, Some(json!("conflict")));
    assert!(commands.iter().any(|c| c.command == "review_" && c.is_prefix() && c.covers("review_note")));
    assert_eq!(serde_json::to_value(decide).unwrap(), review["scheduling"]["commands"].as_array().unwrap().iter().find(|c| c["command"] == "review_decide").unwrap().clone(), "round-trips");
    let literature: Manifest = serde_json::from_str(include_str!("../../../plugins/org.key.literature/manifest.json")).unwrap();
    assert!(literature.scheduling.unwrap().commands.iter().any(|c| c.command == "db_search_cancel" && c.immediate));
    // Paths come from the arguments, the result or the command's name.
    let mut bad = review;
    let first = bad["scheduling"]["commands"].as_array_mut().unwrap().iter_mut().find(|c| c["command"] == "review_decide").unwrap();
    first["notices"][0]["payload"]["reviewId"] = json!(["env.HOME"]);
    first["notices"][2]["when"]["path"] = json!("command");
    first["notices"][1]["channel"] = json!("Review Decided");
    let found = issues(bad);
    assert!(found.iter().any(|i| i.contains("payload.reviewId")), "{found:?}");
    assert!(found.iter().any(|i| i.contains("when.path")), "{found:?}");
    assert!(found.iter().any(|i| i.contains("channel")), "{found:?}");
}

#[test]
fn every_capability_needs_its_permission() {
    let mut value = example("replications");
    value["permissions"].as_array_mut().unwrap().retain(|p| {
        p["permission"]["kind"] != "intercept" && p["permission"]["kind"] != "background"
    });
    value["scheduling"]["resident"] = json!({ "reason": "Always on" });
    let found = issues(value);
    for expected in [
        "needs an intercept permission",
        "needs the resident permission",
        "needs the background permission",
    ] {
        assert!(
            found.iter().any(|i| i.contains(expected)),
            "{expected} in {found:#?}"
        );
    }

    let mut value = example("springer-extractor");
    value["contributes"]["browser"]["sites"][0]["capabilities"] = json!(["readMetadata", "clip"]);
    assert!(
        issues(value)
            .iter()
            .any(|i| i.contains("browserPage permission"))
    );

    let mut value = example("attach-email");
    value["contributes"]["menus"][0]["action"] = json!("library.source.delete");
    assert!(
        issues(value)
            .iter()
            .any(|i| i.contains("neither declared nor granted"))
    );
}

#[test]
fn third_parties_stay_in_their_lane() {
    let mut value = example("attach-email");
    value["runtime"] = json!({ "kind": "rust", "crate": "attach-email" });
    value["layer"] = json!("core");
    value["contributes"]["actions"][0]["name"] = json!("share.email");
    value["contributes"]["panels"] = json!([{ "id": "p", "title": "P", "icon": "envelope", "location": "sidebar", "ui": { "kind": "native", "component": "Panel" } }]);
    let found = issues(value);
    for expected in [
        "first-party (org.key)",
        "compiled-in Rust",
        "starts with the plugin id",
        "native UI is first-party",
    ] {
        assert!(
            found.iter().any(|i| i.contains(expected)),
            "{expected} in {found:#?}"
        );
    }
}

#[test]
fn malformed_conditions_paths_and_themes_are_refused() {
    let mut value = example("replications");
    value["contributes"]["menus"][0]["when"] = json!("item.kind == ");
    value["data"]["collections"][0]["indexes"][0]["paths"] = json!(["doi"]);
    value["data"]["upgrade"] = Value::Null;
    value["hooks"][0]["mode"] = json!("serial");
    let found = issues(value);
    for expected in [
        "contributes.menus[0].when",
        "index paths",
        "upgrade export is required",
        "is a Waterfall hook",
    ] {
        assert!(
            found.iter().any(|i| i.contains(expected)),
            "{expected} in {found:#?}"
        );
    }

    let mut value = example("paper-theme");
    value["contributes"]["themes"][0]["tokens"]["kx-bg"] = json!("url(https://example.com/x.png)");
    value["contributes"]["themes"][0]["slots"]["div.sidebar"] = json!({ "background": "kx-bg" });
    let found = issues(value);
    assert!(found.iter().any(|i| i.contains("never CSS")), "{found:#?}");
    assert!(
        found.iter().any(|i| i.contains("unknown component slot")),
        "{found:#?}"
    );
}

/// The committed schema is what the TS package is checked against. Rewrite it with
/// `KEY_PLUGIN_API_BLESS=1 cargo test`.
#[test]
fn committed_json_schema_is_current() {
    let path = docs().join("schema/key-plugin.schema.json");
    let generated = serde_json::to_string_pretty(&plugin_schema()).unwrap() + "\n";
    if std::env::var_os("KEY_PLUGIN_API_BLESS").is_some() {
        std::fs::write(&path, &generated).unwrap();
    }
    let committed = std::fs::read_to_string(&path).unwrap_or_default();
    assert!(
        committed == generated,
        "schema is stale; run KEY_PLUGIN_API_BLESS=1 cargo test"
    );
}

/// The kit's committed JSON is what the shell validates plugin trees against.
#[test]
fn committed_kit_schema_is_current() {
    let path = docs().join("schema/key-kit.json");
    let generated = serde_json::to_string_pretty(&key_plugin_api::ui::kit_schema()).unwrap() + "\n";
    if std::env::var_os("KEY_PLUGIN_API_BLESS").is_some() {
        std::fs::write(&path, &generated).unwrap();
    }
    let committed = std::fs::read_to_string(&path).unwrap_or_default();
    assert!(
        committed == generated,
        "kit schema is stale; run KEY_PLUGIN_API_BLESS=1 cargo test"
    );
}

#[test]
fn handwritten_wit_resolves() {
    let source = std::fs::read_to_string(docs().join("wit/key-plugin.wit")).unwrap();
    let group = wit_parser::UnresolvedPackageGroup::parse("key-plugin.wit", &source)
        .unwrap_or_else(|(_, error)| panic!("{error}"));
    let mut resolve = wit_parser::Resolve::default();
    let package = resolve.push_group(group).unwrap();
    let worlds: Vec<&str> = resolve.packages[package]
        .worlds
        .keys()
        .map(String::as_str)
        .collect();
    assert_eq!(worlds, ["plugin", "extractor"]);
}

#[test]
fn whole_b1_catalogue_generates_valid_wit() {
    let desktop: Value =
        serde_json::from_str(include_str!("../../key-actions/fixtures/desktop.json")).unwrap();
    let main: Value =
        serde_json::from_str(include_str!("../../key-actions/fixtures/main.json")).unwrap();
    let mut actions = desktop["actions"].as_array().unwrap().clone();
    actions.extend(main["actions"].as_array().unwrap().iter().cloned());
    let count = actions.len();
    let wit = catalogue_wit(
        &json!({ "version": 1, "actions": actions }),
        "key:catalogue@0.1.0",
    )
    .unwrap();
    let group = wit_parser::UnresolvedPackageGroup::parse("catalogue.wit", &wit)
        .unwrap_or_else(|(_, error)| panic!("{error}\n{wit}"));
    let mut resolve = wit_parser::Resolve::default();
    resolve.push_group(group).unwrap();
    let functions: usize = resolve
        .interfaces
        .iter()
        .map(|(_, i)| i.functions.len())
        .sum();
    assert_eq!(functions, count);
    assert!(wit.contains("interface %library-source {"));
    assert!(wit.contains(
        "%set-removed: func(params: %set-removed-params) -> result<json, action-error>;"
    ));
}

/// plugins.md embeds the full manifest; keep it equal to the validated example.
#[test]
fn architecture_doc_embeds_the_current_full_manifest() {
    let doc = std::fs::read_to_string(docs().join("../plugins.md")).unwrap();
    let block = doc
        .split("<!-- manifest:replications -->\n```json\n")
        .nth(1)
        .and_then(|rest| rest.split("\n```").next())
        .expect("plugins.md has the marked manifest block");
    let embedded: Value = serde_json::from_str(block).unwrap();
    assert_eq!(embedded, example("replications"));
}

#[test]
fn theme_fonts_come_from_the_package_or_the_system_only() {
    let mut value = example("paper-theme");
    let theme = &mut value["contributes"]["themes"][0];
    theme["tokens"]["kx-font"] = json!("Comic Sans");
    theme["fonts"] = json!([
        { "role": "ui", "family": "Remote", "files": [{ "path": "https://fonts.example.com/x.woff2" }] },
        { "role": "ui", "family": "Second" },
        { "role": "serif", "family": "Bad; font", "files": [{ "path": "../x.woff2" }] },
        { "role": "mono", "family": "Mono", "files": [{ "path": "fonts/mono.svg", "weight": 450 }] }
    ]);
    let found = issues(value);
    for expected in [
        "fonts are set with `fonts`",
        "never a URL",
        "one font per role",
        "letters, digits, spaces and hyphens",
        "not a package-relative path",
        ".woff2, .otf or .ttf",
        "steps of 100",
    ] {
        assert!(
            found.iter().any(|i| i.contains(expected)),
            "{expected} in {found:#?}"
        );
    }
}

#[test]
fn history_is_sealed_and_os_services_are_kernel_seams() {
    assert!(key_plugin_api::is_sealed("kernel.history"));
    for os in [
        "os.share",
        "os.mail",
        "os.notifications",
        "os.dialogs",
        "os.files",
        "os.dragOut",
        "os.services",
    ] {
        let seam = key_plugin_api::seam_definition(os).unwrap();
        assert_eq!(seam.owner, "kernel", "{os}");
    }
    let mut value = example("springer-extractor");
    value["provides"] = json!([{ "seam": "kernel.history", "version": "1.0.0" }]);
    value["permissions"][0]["permission"]["seams"] = json!(["kernel.history"]);
    assert!(
        issues(value)
            .iter()
            .any(|i| i.contains("kernel.history is sealed"))
    );
}

#[test]
fn file_dialogs_and_drag_out_are_sealed_others_replaceable() {
    for sealed in ["os.dialogs", "os.dragOut"] {
        assert!(key_plugin_api::is_sealed(sealed), "{sealed}");
        let mut value = example("springer-extractor");
        value["provides"] = json!([{ "seam": sealed, "version": "1.0.0" }]);
        value["permissions"][0]["permission"]["seams"] = json!([sealed]);
        assert!(
            issues(value)
                .iter()
                .any(|i| i.contains(&format!("{sealed} is sealed"))),
            "{sealed}"
        );
    }
    for open in [
        "os.share",
        "os.mail",
        "os.notifications",
        "os.files",
        "os.services",
    ] {
        assert!(!key_plugin_api::is_sealed(open), "{open}");
        let mut value = example("springer-extractor");
        value["provides"] = json!([{ "seam": open, "version": "1.0.0" }]);
        value["permissions"][0]["permission"]["seams"] = json!([open]);
        assert_eq!(issues(value), Vec::<String>::new(), "{open}");
    }
}

/// The TS package mirrors the sealed set.
#[test]
fn ts_sealed_seams_match_rust() {
    let ts = std::fs::read_to_string(docs().join("ts/src/index.ts")).unwrap();
    let list = ts
        .split("export const SEALED_SEAMS = [")
        .nth(1)
        .and_then(|r| r.split("] as const").next())
        .expect("SEALED_SEAMS in index.ts");
    let mut from_ts: Vec<&str> = list
        .split(',')
        .map(|x| x.trim().trim_matches('"'))
        .filter(|x| !x.is_empty())
        .collect();
    let mut from_rust: Vec<&str> = key_plugin_api::SEAMS
        .iter()
        .filter(|s| s.sealed)
        .map(|s| s.id)
        .collect();
    from_ts.sort();
    from_rust.sort();
    assert_eq!(from_ts, from_rust);
}

#[test]
fn hosts_mount_in_the_shells_slots_with_the_same_ui_rules() {
    let mut value = example("attach-email");
    value["contributes"]["hosts"] = json!([{ "id": "sheet", "slot": "app.end", "order": 10, "ui": { "kind": "tree", "render": "org.example.attach-email.sheet" } }]);
    let m: Manifest = serde_json::from_value(value.clone()).unwrap();
    assert_eq!(m.contributes.hosts[0].slot, key_plugin_api::HostSlot::AppEnd);
    value["contributes"]["hosts"][0]["ui"] = json!({ "kind": "native", "component": "Sheet" });
    assert!(issues(value.clone()).iter().any(|i| i.contains("native UI is first-party")));
    value["contributes"]["hosts"][0]["slot"] = json!("window.title");
    assert!(serde_json::from_value::<Manifest>(value).is_err(), "only the shell's slots");
}

/// `pdf/selection` became `text/selection` (every reader and editor); old manifests still load.
#[test]
fn the_text_selection_menu_reads_its_old_pdf_name() {
    use key_plugin_api::contribution::MenuId;
    let old: MenuId = serde_json::from_value(json!("pdf/selection")).unwrap();
    assert_eq!(old, MenuId::TextSelection);
    assert_eq!(serde_json::to_value(MenuId::TextSelection).unwrap(), json!("text/selection"));
}
