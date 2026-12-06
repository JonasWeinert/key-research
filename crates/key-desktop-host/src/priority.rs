// Every host command's priority, in one table (classes in key-store's priority.rs). What the
// user clicks or types is `interactive` and runs on its own executor, never behind background
// work; reads for the open view are `foreground`; polls, syncs and bulk work are `background`.
// "Slow" commands wait on the network or run long: they never count as interactive (so
// background work does not pause for a five-second web search) and the Electron bridge keeps
// them from filling its in-flight slots. The bridge reads this table (`host_priority_table`)
// and may pass a class per request in the `x-key-class` header (a user gesture, a timer).
// Plugin packages schedule their own crate's commands in their manifests
// (`scheduling.commands`, exact names or family prefixes); the tables below name only the
// host's own commands (a guard test checks them against every package's `register!` list).
pub use key_store::priority::Class;
use std::sync::OnceLock;

/// The host commands packages schedule themselves (manifest `scheduling.commands`).
fn package_commands() -> &'static [(String, key_scheduler::CommandScheduling)] {
    static COMMANDS: OnceLock<Vec<(String, key_scheduler::CommandScheduling)>> = OnceLock::new();
    COMMANDS.get_or_init(key_scheduler::first_party::commands)
}

/// A package's facts for one of its commands (its exact entry, else its family's prefix
/// entry), with the plugin that declares them.
pub fn package_command(command: &str) -> Option<&'static (String, key_scheduler::CommandScheduling)> {
    key_scheduler::first_party::command(command)
}

fn package_class(class: key_scheduler::Class) -> Class {
    match class {
        key_scheduler::Class::Interactive => Class::Interactive,
        key_scheduler::Class::Foreground => Class::Foreground,
        key_scheduler::Class::Visible => Class::Visible,
        key_scheduler::Class::Background => Class::Background,
        key_scheduler::Class::Idle => Class::Idle,
    }
}

/// The user's own edits and the reads behind a click or keystroke.
const INTERACTIVE: &[&str] = &[
    "store_ui_get", "store_ui_set", "store_undo", "store_redo", "store_undo_entry", "store_undo_actor", "store_history_revert", "store_history_rollback", "store_history_pin", "store_history_settings_get", "store_history_settings_set", "store_history_stats", "store_suggest", "store_parse_query", "store_filter_fields", "store_links", "store_link_targets",
    // A note's pasted image is saved by the host.
    "store_note_image_save", "store_journal", "store_agent_provenance", "store_page_chunk",
    "library_annotations", "library_apply_annotations", "library_save_annotations", "library_import_annotations", "library_source_info", "library_source_range",
    "library_set_labels", "library_update_metadata", "library_set_removed", "library_retag", "begin_pdfjs_companion_managed", "resolve_search_target",
    "workspace_save_record", "workspace_set_project_membership", "workspace_create_project", "workspace_apply_property_proposal",
    "web_add_to_library", "web_library_match", "web_read_identifiers", "web_filters",
    // Reading mode: a highlight made in the text (store_reflow_document is a foreground read).
    "store_reflow_locate", "store_web_reflow_locate", "store_web_reflow_project",
    "store_power_continue",
];

/// Polls behind what is on screen (the status bar, progress): after the user's own work, but
/// not starved by bulk work, or progress would look frozen.
const VISIBLE: &[&str] = &["store_status", "store_reflow_regions", "pdfjs_companion_snapshot"];

/// Nobody waits on these: timers, syncs, bulk imports and maintenance.
const BACKGROUND: &[&str] = &[
    "web_key_usage", "web_options",
    // Scanning a project folder imports its PDFs (the kernel's legacy pipeline).
    "workspace_scan_linked_folder",
    "pdfjs_companion_list", "host_can_suspend", "store_power_state", "store_power_status",
];

/// Focused database windows run at foreground (org.key.databases' manifest says so); the bridge can request visible for an unfocused tab.
const FOREGROUND: &[&str] = &[];

/// Network or long work: never interactive, and bounded in flight by the bridge.
const SLOW_PREFIXES: &[&str] = &[
    "web_clip_", "store_source_import_url", "store_video_thumbnail", "store_web_clip_import", "store_web_meta_", "store_model_download", "store_model_import", "web_search", "web_lookup", "web_find_pdf",
    "web_add_identifiers", "web_merge", "workspace_scan_linked_folder", "store_web_page_find", "store_web_references_detect", "scholarly_", "semantic_library", "begin_pdfjs_companion",
    "disposable_", "library_import_file", "store_import_files", "benchmark_", "web_read_page", "store_structure_hint", "web_landing_page", "store_full_text_add", "store_full_text_primary",
    "store_full_text_capture",
];

/// Exceptions to the prefixes: quick despite their family.
const QUICK: &[&str] = &["begin_pdfjs_companion_managed", "web_search_cancel"];

/// A package's command is slow as its manifest says; the host's by the tables.
pub fn is_slow(command: &str) -> bool {
    match package_command(command) {
        Some((_, facts)) => facts.slow,
        None => !QUICK.contains(&command) && SLOW_PREFIXES.iter().any(|p| command.starts_with(p)),
    }
}

/// The command's own class.
pub fn class_of(command: &str) -> Class {
    if let Some((_, facts)) = package_command(command) {
        package_class(facts.class)
    } else if INTERACTIVE.contains(&command) {
        Class::Interactive
    } else if VISIBLE.contains(&command) {
        Class::Visible
    } else if BACKGROUND.contains(&command) {
        Class::Background
    } else {
        Class::Foreground
    }
}

/// Edits to sources' details: after one, open views of those sources elsewhere (a reader's
/// docked details, its tab title, another window) refresh through the throttled
/// `library-changed` event (events.rs).
const SOURCE_EDITS: &[&str] = &[
    // Packages' own (store_update, store_trash, store_fill_review, …) say so in their manifests.
    "store_undo", "store_redo", "store_undo_entry", "store_undo_actor", "store_history_revert", "store_history_rollback", "library_update_metadata", "library_set_labels",
];

pub fn changes_sources(command: &str) -> bool {
    match package_command(command) {
        Some((_, facts)) => facts.changes_sources,
        None => SOURCE_EDITS.contains(&command),
    }
}

/// The class a request runs at: the caller's hint (`x-key-class`) where given, else the
/// table's; slow work is at most foreground.
pub fn resolve(command: &str, hint: Option<&str>) -> Class {
    let class = hint.and_then(Class::parse).unwrap_or_else(|| class_of(command));
    if class == Class::Interactive && is_slow(command) { Class::Foreground } else { class }
}

/// Each typed action and the host command it runs, for main's bridge to schedule `actions_run` by
/// its command: key-actions' own and every first-party package's (their manifests' actions).
pub fn action_routes() -> std::collections::BTreeMap<String, &'static str> {
    let mut routes = key_actions::desktop_routes();
    for plugin in crate::backend::plugins::first_party() {
        for (action, command) in plugin.actions {
            routes.entry((*action).to_string()).or_insert(*command);
        }
    }
    routes
}

/// The table for the Electron bridge.
pub fn table() -> serde_json::Value {
    let mut classes = serde_json::Map::new();
    for command in INTERACTIVE {
        classes.insert((*command).into(), Class::Interactive.name().into());
    }
    for command in FOREGROUND {
        classes.insert((*command).into(), Class::Foreground.name().into());
    }
    for command in VISIBLE {
        classes.insert((*command).into(), Class::Visible.name().into());
    }
    for command in BACKGROUND {
        classes.insert((*command).into(), Class::Background.name().into());
    }
    // A package's commands by their exact names (slow ones, and slow family prefixes, as
    // prefixes); a family prefix's class is the default (guarded below).
    let mut slow: Vec<&str> = SLOW_PREFIXES.to_vec();
    for (_, facts) in package_commands() {
        if !facts.is_prefix() {
            classes.insert(facts.command.clone(), package_class(facts.class).name().into());
        }
        if facts.slow {
            slow.push(&facts.command);
        }
    }
    // The bridge reads every slow name as a prefix: a quick command under one says so
    // (`db_estimate_cancel` under `db_estimate`, `store_zotero_status` under `store_zotero_`).
    let mut quick: Vec<&str> = QUICK.to_vec();
    for (_, facts) in package_commands() {
        if !facts.slow && !facts.is_prefix() && slow.iter().any(|p| facts.command.starts_with(p)) {
            quick.push(&facts.command);
        }
    }
    serde_json::json!({
        "default": Class::Foreground.name(),
        "classes": classes,
        "slowPrefixes": slow,
        "quick": quick,
        "actionRoutes": action_routes(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn actions_publish_their_existing_commands_for_bridge_scheduling() {
        let table = table();
        for (action, command) in action_routes() {
            assert_eq!(table["actionRoutes"][&action], command);
            assert_eq!(class_of(table["actionRoutes"][&action].as_str().unwrap()), class_of(command));
        }
        assert_eq!(table["classes"][table["actionRoutes"]["library.source.update"].as_str().unwrap()], "interactive");
        // Packages' actions are scheduled by their commands too (the library's, among them).
        assert_eq!(table["actionRoutes"]["library.inbox.items"], "inbox_items");
        assert!(is_slow(table["actionRoutes"]["library.inbox.items"].as_str().unwrap()));
    }

    #[test]
    fn database_commands_have_explicit_priorities() {
        // Declared in org.key.databases' manifest (`scheduling.commands`).
        let table = table();
        for command in ["store_database_cell_refs", "store_database_create", "store_database_open", "store_database_row", "store_database_resolve", "store_database_rank_between", "store_database_operators", "store_database_formula_check", "store_database_formula_preview", "store_database_rollup_fields", "store_database_apply", "store_database_delete", "store_database_residency", "store_database_row_ids"] {
            assert_eq!(class_of(command), Class::Interactive);
            assert_eq!(table["classes"][command], "interactive");
        }
        assert_eq!(class_of("store_database_row_position"), Class::Foreground);
        assert_eq!(table["classes"]["store_database_row_position"], "foreground");
        assert_eq!(class_of("store_database_window"), Class::Foreground);
        assert_eq!(table["classes"]["store_database_window"], "foreground");
        assert_eq!(table["classes"]["store_database_suggestions"], "foreground");
        assert_eq!(resolve("store_database_window", Some("visible")), Class::Visible);
    }

    #[test]
    fn clicks_are_interactive_polls_background_and_network_never_interactive() {
        assert_eq!(resolve("store_create", None), Class::Interactive);
        assert_eq!(resolve("library_apply_annotations", None), Class::Interactive);
        assert_eq!(resolve("store_status", None), Class::Visible);
        assert_eq!(resolve("store_zotero_sync", None), Class::Background);
        assert_eq!(resolve("store_analysis", None), Class::Foreground);
        // A click on a web search is still not allowed to pause the library for seconds.
        assert_eq!(resolve("web_search", Some("interactive")), Class::Foreground);
        assert_eq!(resolve("store_sources", Some("background")), Class::Background);
        assert_eq!(resolve("store_sources", Some("nonsense")), Class::Interactive);
        assert_eq!(resolve("db_estimate", Some("interactive")), Class::Foreground);
        assert!(is_slow("db_connectors_check") && !is_slow("db_estimate_cancel") && !is_slow("db_results"));
        // Packages' commands keep their classes from their manifests (`scheduling.commands`).
        assert!(is_slow("web_access_institutions") && is_slow("web_access_routes") && is_slow("web_access_platforms"));
        assert_eq!((resolve("web_access_routes", None), resolve("web_access_routes", Some("interactive"))), (Class::Foreground, Class::Foreground));
        assert_eq!((resolve("store_set_reading_status", None), resolve("store_reading_event", None), resolve("store_reading", None)), (Class::Interactive, Class::Interactive, Class::Foreground));
        assert!(!is_slow("store_reading") && !is_slow("store_reading_event") && !is_slow("store_set_reading_status"));
        assert!(changes_sources("store_set_reading_status") && !changes_sources("store_reading_event") && !changes_sources("web_access_routes"));
        // Notes' reads and writes are a keystroke or a click away, as they were in the table.
        for command in ["store_notes", "store_note", "store_note_save", "store_note_meta", "store_note_delete"] {
            assert_eq!((resolve(command, None), is_slow(command), changes_sources(command)), (Class::Interactive, false, false), "{command}");
            assert_eq!(package_command(command).map(|(plugin, _)| plugin.as_str()), Some("org.key.notes"), "{command}");
        }
        // A note's pasted image is saved by the host, still in the table.
        assert_eq!(resolve("store_note_image_save", None), Class::Interactive);
        assert!(is_slow("web_find_pdf") && !is_slow("inbox_mark_read") && !is_slow("store_source"));
        // The Inbox's commands kept their classes when they left feeds' names, and the old
        // names still run as them.
        assert_eq!((resolve("inbox_set", None), resolve("inbox_counts", None)), (Class::Interactive, Class::Background));
        assert!(is_slow("inbox_items") && is_slow("inbox_added") && !is_slow("inbox_counts"));
        for (old, new) in [("feeds_items", "inbox_items"), ("feeds_set", "inbox_set"), ("feeds_added", "inbox_added"), ("feeds_mark_read", "inbox_mark_read"), ("feeds_counts", "inbox_counts")] {
            assert_eq!((resolve(old, None), is_slow(old)), (resolve(new, None), is_slow(new)), "{old}");
        }
        // Saving a work to the Inbox is a click; finding what to follow asks the network.
        assert_eq!(resolve("inbox_save", None), Class::Interactive);
        assert!(is_slow("feeds_suggest") && is_slow("feeds_preview") && !is_slow("inbox_state"));
        assert_eq!(resolve("inbox_add", None), Class::Interactive);
        assert_eq!(resolve("inbox_selection_overview", None), Class::Interactive);
        assert_eq!(resolve("inbox_add", Some("background")), Class::Background);
        assert_eq!(resolve("feeds_refresh", None), Class::Background);
        // A screening decision is a keystroke; an import of 20,000 records is long.
        assert_eq!(resolve("review_decide", None), Class::Interactive);
        assert!(is_slow("review_import_file") && !is_slow("review_record"));
        // An EndNote import runs long, behind the user's work; its progress poll does not wait.
        assert!(is_slow("store_endnote_import") && !is_slow("store_endnote_progress"));
        assert_eq!((resolve("store_endnote_import", None), resolve("store_endnote_progress", None)), (Class::Background, Class::Visible));
        // Settings read the mirror's state at once; turning it on syncs.
        assert!(!is_slow("store_file_mirror_config") && is_slow("store_file_mirror") && is_slow("store_file_mirror_run"));
        // The library's file commands and files' own keep the classes the tables gave them, from
        // their manifests now.
        assert!(is_slow("store_file_rename_apply") && is_slow("workspace_scan_linked_folder") && !is_slow("store_file_naming"));
        assert_eq!((resolve("store_file_mirror_run", None), resolve("workspace_scan_linked_folder", None), resolve("store_file_naming", None)), (Class::Background, Class::Background, Class::Foreground));
        assert_eq!((resolve("file_text_save", None), resolve("file_terminal_input", None), resolve("file_terminal_poll", None), resolve("store_linked_sync", None), resolve("file_text_read", None)), (Class::Interactive, Class::Interactive, Class::Visible, Class::Background, Class::Foreground));
    }

    #[test]
    fn packages_schedule_their_own_commands_and_the_tables_name_none() {
        let table = table();
        let classes = &table["classes"];
        assert_eq!((classes["store_set_reading_status"].as_str(), classes["store_reading_event"].as_str(), classes["store_reading"].as_str()), (Some("interactive"), Some("interactive"), Some("foreground")));
        let slow: Vec<&str> = table["slowPrefixes"].as_array().unwrap().iter().filter_map(|p| p.as_str()).collect();
        for command in ["web_access_institutions", "web_access_routes", "web_access_platforms"] {
            assert_eq!(classes[command], "foreground", "{command}");
            assert!(slow.contains(&command), "{command}");
        }
        for (_, facts) in package_commands() {
            let named = INTERACTIVE.iter().chain(VISIBLE).chain(BACKGROUND).chain(FOREGROUND).chain(SLOW_PREFIXES).chain(QUICK).chain(SOURCE_EDITS);
            assert!(!named.into_iter().any(|c| facts.command.starts_with(c)), "{} is the package's", facts.command);
        }
        // No table entry is a command a package's crate answers (its `register!` list), nor a
        // prefix of one of its commands or families.
        let plugins = crate::backend::plugins::first_party();
        let named = INTERACTIVE.iter().chain(VISIBLE).chain(BACKGROUND).chain(FOREGROUND).chain(QUICK).chain(SOURCE_EDITS);
        for entry in named.chain(SLOW_PREFIXES) {
            for plugin in &plugins {
                assert!(!plugin.answers(entry), "{entry} is {}'s: its manifest schedules it", plugin.id);
                if SLOW_PREFIXES.contains(entry) {
                    assert!(!plugin.commands.iter().any(|c| c.starts_with(entry)), "{entry} would cover {}'s commands", plugin.id);
                }
            }
        }
        // Each entry schedules a command its own package answers; a family prefix keeps the
        // default class (the bridge's classes are by exact name).
        for (plugin, facts) in package_commands() {
            let own = plugins.iter().find(|p| p.id == plugin).unwrap_or_else(|| panic!("{plugin} has no crate"));
            assert!(own.answers(&facts.command), "{plugin} schedules {} it does not answer", facts.command);
            assert!(!facts.is_prefix() || facts.class == key_scheduler::Class::Foreground, "{}", facts.command);
        }
        // Bridge and host agree on what is slow.
        let quick: Vec<&str> = table["quick"].as_array().unwrap().iter().filter_map(|p| p.as_str()).collect();
        for command in ["db_estimate", "db_estimate_cancel", "store_zotero_status", "store_zotero_items", "store_zotero_progress", "store_autoexport_targets", "store_autoexport_run", "review_import_file", "review_note", "feeds_opml_export"] {
            let bridge = !quick.contains(&command) && slow.iter().any(|p| command.starts_with(p));
            assert_eq!(bridge, is_slow(command), "{command}");
        }
    }

    #[test]
    fn no_command_is_listed_twice() {
        for command in INTERACTIVE {
            assert!(!BACKGROUND.contains(command), "{command}");
            assert!(!is_slow(command) || *command == "web_add_to_library", "{command} is interactive and slow");
        }
    }
}
