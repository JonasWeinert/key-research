// Every host command's priority, in one table (classes in key-store's priority.rs). What the
// user clicks or types is `interactive` and runs on its own executor, never behind background
// work; reads for the open view are `foreground`; polls, syncs and bulk work are `background`.
// "Slow" commands wait on the network or run long: they never count as interactive (so
// background work does not pause for a five-second web search) and the Electron bridge keeps
// them from filling its in-flight slots. The bridge reads this table (`host_priority_table`)
// and may pass a class per request in the `x-key-class` header (a user gesture, a timer).
// Plugin packages schedule their own crate's commands in their manifests
// (`scheduling.commands`); the tables below name none of those.
pub use key_store::priority::Class;
use std::sync::OnceLock;

/// The host commands packages schedule themselves (manifest `scheduling.commands`).
fn package_commands() -> &'static [(String, key_scheduler::CommandScheduling)] {
    static COMMANDS: OnceLock<Vec<(String, key_scheduler::CommandScheduling)>> = OnceLock::new();
    COMMANDS.get_or_init(key_scheduler::first_party::commands)
}

/// A package's facts for one of its commands, with the plugin that declares them.
pub fn package_command(command: &str) -> Option<&'static (String, key_scheduler::CommandScheduling)> {
    package_commands().iter().find(|(_, c)| c.command == command)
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
    "store_biblio_upsert",
    "store_database_cell_refs", "store_database_create", "store_database_open", "store_database_row", "store_database_resolve", "store_database_rank_between", "store_database_operators", "store_database_formula_check", "store_database_formula_preview", "store_database_rollup_fields",
    "store_database_apply", "store_database_delete", "store_database_residency", "store_database_row_ids",
    "store_item_view", "store_database_add_choices", "store_database_add_matching", "store_database_auto_add_rules", "store_database_remove_auto_add",
    "store_create", "store_update", "store_edit", "store_trash", "store_delete", "store_bulk_tag", "store_tag_apply", "store_tag_apply_many",
    "store_tag_restore", "store_retag", "store_collection_create", "store_collection_update", "store_collection_reorder", "store_collection_delete",
    "store_membership", "store_canvas_save", "store_canvas_create", "store_canvas_delete", "store_ui_get",
    "store_ui_set", "store_undo", "store_redo", "store_add_work", "store_add_published", "store_match_identifiers", "store_source", "store_sources",
    "store_search", "store_suggest", "store_find", "store_parse_query", "store_filter_fields", "store_facets", "store_tag_index", "store_collections",
    "store_canvas", "store_canvases", "store_links", "store_link_targets", "store_highlight_uses",
    "store_enrich", "store_note_image_save", "store_merge_sources", "store_merge_exact", "store_mark_distinct", "store_journal",
    "store_citation_key_set", "store_citation_key_pin", "store_biblio_copy", "store_cite_render", "store_cite_items", "store_cite_links", "store_cite_resolve", "store_retraction_dismiss",
    "store_rename_property_option", "store_property_options", "store_page_chunk", "store_link_related", "store_index_control", "library_annotations",
    "library_apply_annotations", "library_save_annotations", "library_import_annotations", "library_source_info", "library_source_range",
    "library_set_labels", "library_update_metadata", "library_set_property", "library_set_removed", "library_retag", "begin_pdfjs_companion_managed",
    "resolve_search_target", "native_open_buffer", "native_render", "native_text", "native_search", "native_close", "native_hibernate",
    "workspace_save_entry", "workspace_save_record", "workspace_set_project_membership", "workspace_create_project", "workspace_save_attribute",
    "workspace_rename_attribute", "workspace_delete_attribute", "workspace_apply_property_proposal", "web_add_to_library", "web_library_match", "db_add_to_library", "db_translate", "db_search_start", "db_search_cancel", "db_estimate_cancel", "db_saved_save", "db_saved_delete", "db_parse", "db_query_parse", "db_query_format", "db_strategy", "db_run",
    "web_read_identifiers", "web_filters", "inbox_mark_read", "inbox_set", "inbox_save", "inbox_state",
    // The source move (source_move.rs): "add to library / Inbox" from anywhere, and taking a conflict.
    "source_ingest", "source_conflicts_resolve",
    // The Inbox's selection panel: its overview, Add to library (later batches are sent as
    // background and pause for the user's own work) and its undo, citations of the works.
    "inbox_selection_overview", "inbox_add", "inbox_add_undo", "inbox_works",
    "store_formula_evaluate", "store_formula_catalog", "store_formula_analyze", "store_formula_preview", "store_formula_print", "store_formula_prompt",
    "store_formula_from_answer", "store_fill_recipes", "store_fill_starters", "store_fill_recipe_save", "store_fill_recipe_delete", "store_fill_recipe_export",
    "store_fill_recipe_import", "store_fill_validate", "store_fill_estimate", "store_fill_run_create", "store_fill_run_status", "store_fill_runs", "store_fill_run",
    "store_fill_run_passages", "store_fill_review", "store_fill_run_undo", "store_fill_run_delete",
    "store_fill_cell", "store_fill_cell_use_answer", "store_fill_cell_keep", "store_fill_again_ids", "store_fill_source_cells",
    "store_selection_overview",
    // Reading mode: a highlight made in the text (store_reflow_document is a foreground read).
    "store_reflow_locate", "store_web_reflow_locate", "store_web_reflow_project",
    "store_power_continue",
    // Systematic reviews (review_commands.rs): screening keystrokes and the reads behind them.
    "review_get", "review_stamp", "review_record", "review_queue", "review_records", "review_decide", "review_undo", "review_retract", "review_resolve", "review_reopen",
    "review_note", "review_labels", "review_flags_clear", "review_fulltext", "review_extract", "review_extraction", "review_pair_resolve", "review_create",
    "review_rename", "review_team_save", "review_protocol_save", "review_protocol_impact", "review_complete_form", "review_parse_selection", "review_selection_targets",
    "review_records_remove", "review_record_edit", "review_study_link", "review_duplicates", "review_fulltexts", "review_fulltext_bytes", "review_fulltext_info",
    "review_fulltext_attach", "review_fulltext_detach", "review_fulltext_match",
    // std-B: citation searching (the search itself runs on a background thread), AI use and audit,
    // conduct checks, extraction pilots, contacts with authors.
    "review_chase_view", "review_chase_start", "review_chase_status", "review_chase_cancel", "review_ai_use", "review_ai_audit_draw", "review_ai_audit_close",
    "review_conduct", "review_conduct_dismiss", "review_xpilots", "review_xpilot_create", "review_xpilot_close", "review_contacts", "review_contact_save",
    // std-A: reporting edits typed into fields
    "review_checklist_note", "review_search_source", "review_search_peer_review", "review_search_prior", "review_protocol_register",
    "review_fulltext_attach", "review_fulltext_detach", "review_fulltext_match", "review_fulltext_check",
    // std-C: risk of bias and certainty, assessed key by key.
    "review_rob_overview", "review_rob_assessment", "review_rob_answer", "review_rob_evidence", "review_rob_complete", "review_rob_final",
    "review_grade_outcome", "review_grade_set",
    // end std-C
    // std-D: the conversion helper answers as a reviewer types.
    "review_convert", "review_conversion_kinds",
    // Linked records and the library: the record panel's comparison, its choices, undo, highlights.
    "review_link_diff", "review_link_take", "review_link_confirm", "review_link_reject", "review_link_unlink", "review_link_undo", "review_link_changes",
    "review_highlights", "review_highlights_apply", "review_highlights_carry", "review_fulltext_reconcile", "review_links_for_source", "review_link_suggestions_for_source",
];

/// Polls behind what is on screen (the status bar, progress): after the user's own work, but
/// not starved by bulk work, or progress would look frozen.
const VISIBLE: &[&str] = &["store_status", "store_reflow_regions", "store_zotero_progress", "store_endnote_progress", "pdfjs_companion_snapshot", "store_formula_status"];

/// Nobody waits on these: timers, syncs, bulk imports and maintenance.
const BACKGROUND: &[&str] = &[
    "store_zotero_sync", "store_zotero_status", "store_zotero_plugin_status", "store_zotero_plugin_sync", "store_endnote_sync", "store_bib_sync",
    "store_index_priority", "store_enrich_options", "store_duplicates_summary", "store_key_usage",
    "store_import_zotero", "store_biblio_progress", "store_md_export_status", "store_autoexport_run", "store_md_export_run",
    "store_retractions_seen", "web_key_usage", "web_options", "db_options", "feeds_refresh", "inbox_counts", "feeds_environment", "feeds_retention", "feeds_purge", "inbox_purge",
    "pdfjs_companion_list", "host_can_suspend", "store_fill_run_next", "store_fill_run_answer", "store_fill_auto_candidates",
    "store_fill_sync",
    "store_power_state", "store_power_status",
];

/// Focused database windows run at foreground; the bridge can request visible for an unfocused tab.
const FOREGROUND: &[&str] = &["store_database_window", "store_database_row_position", "store_database_suggestions"];

/// Network or long work: never interactive, and bounded in flight by the bridge.
const SLOW_PREFIXES: &[&str] = &["web_clip_", "store_source_import_url", "store_web_clip_import", "store_web_meta_", "db_estimate", "db_connectors_check", "store_model_download", "store_model_import", "web_search", "web_lookup", "web_find_pdf", "web_add_identifiers", "web_merge", "feeds_", "inbox_items", "inbox_added", "store_zotero_", "store_cite_check", "store_biblio_import", "store_biblio_export", "store_md_export_", "store_autoexport_", "store_openalex_", "store_refresh_metadata", "store_retraction_check", "store_reanalyze", "store_web_page_find", "store_web_references_detect", "scholarly_", "global_search", "semantic_library", "preprocess_", "begin_pdfjs_companion", "disposable_", "library_import_file", "store_import_files", "store_import_zotero", "store_tag_suggestions", "store_tag_plan", "store_duplicates", "store_find_duplicates_for", "store_merge_suggestions", "benchmark_", "web_read_page", "review_import", "review_link_library", "review_db_runs", "review_search_runs", "store_structure_hint", "web_landing_page", "store_full_text_add", "store_full_text_primary", "store_full_text_capture",
    // std-B: importing a citation-searching round; the retraction check of included studies.
    "review_chase_import", "review_conduct_retractions",
    // std-D: the replication bundle, the advanced synthesis and moving a review in.
    "review_bundle", "review_synthesis", "review_migrate"];

/// Exceptions to the prefixes: quick despite their family.
const QUICK: &[&str] = &["feeds_subscriptions", "feeds_from_library", "feeds_arxiv_categories", "store_zotero_progress", "store_zotero_status", "store_zotero_location", "store_zotero_plugin_status", "begin_pdfjs_companion_managed", "web_search_cancel", "db_estimate_cancel", "store_duplicates_summary", "store_md_export_status", "store_md_export_config", "store_md_export_preview", "store_md_export_restore", "store_autoexport_targets"];

pub fn is_slow(command: &str) -> bool {
    let command = crate::backend::inbox_commands::canonical(command);
    !QUICK.contains(&command) && (SLOW_PREFIXES.iter().any(|p| command.starts_with(p)) || package_command(command).is_some_and(|(_, c)| c.slow))
}

/// The command's own class.
pub fn class_of(command: &str) -> Class {
    // The Inbox's old `feeds_*` item commands run as the commands they became.
    let command = crate::backend::inbox_commands::canonical(command);
    if INTERACTIVE.contains(&command) {
        Class::Interactive
    } else if VISIBLE.contains(&command) {
        Class::Visible
    } else if BACKGROUND.contains(&command) {
        Class::Background
    } else if let Some((_, facts)) = package_command(command) {
        package_class(facts.class)
    } else {
        Class::Foreground
    }
}

/// The class a request runs at: the caller's hint (`x-key-class`) where given, else the
/// table's; slow work is at most foreground.
/// Edits to sources' details: after one, open views of those sources elsewhere (a reader's
/// docked details, its tab title, another window) refresh through the throttled
/// `library-changed` event (events.rs).
const SOURCE_EDITS: &[&str] = &[
    "store_update", "store_edit", "store_trash", "store_delete", "store_bulk_tag", "store_tag_apply", "store_tag_apply_many", "store_retag", "store_undo",
    "store_redo", "store_merge_sources", "store_merge_exact", "store_citation_key_set", "store_membership",
    "source_ingest", "source_conflicts_resolve",
    "library_update_metadata", "library_set_labels", "library_set_property",
    "store_fill_cell_use_answer", "store_fill_cell_keep", "store_fill_review", "store_fill_run_undo",
];

pub fn changes_sources(command: &str) -> bool {
    SOURCE_EDITS.contains(&command) || package_command(command).is_some_and(|(_, c)| c.changes_sources)
}

pub fn resolve(command: &str, hint: Option<&str>) -> Class {
    let class = hint.and_then(Class::parse).unwrap_or_else(|| class_of(command));
    if class == Class::Interactive && is_slow(command) { Class::Foreground } else { class }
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
    // A package's commands by their exact names (slow ones as one-name prefixes).
    let mut slow: Vec<&str> = SLOW_PREFIXES.to_vec();
    for (_, facts) in package_commands() {
        classes.insert(facts.command.clone(), package_class(facts.class).name().into());
        if facts.slow {
            slow.push(&facts.command);
        }
    }
    serde_json::json!({
        "default": Class::Foreground.name(),
        "classes": classes,
        "slowPrefixes": slow,
        "quick": QUICK,
        "actionRoutes": key_actions::desktop_routes(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn actions_publish_their_existing_commands_for_bridge_scheduling() {
        let table = table();
        for (action, command) in key_actions::desktop_routes() {
            assert_eq!(table["actionRoutes"][&action], command);
            assert_eq!(class_of(table["actionRoutes"][&action].as_str().unwrap()), class_of(command));
        }
        assert_eq!(table["classes"][table["actionRoutes"]["library.source.update"].as_str().unwrap()], "interactive");
    }

    #[test]
    fn database_commands_have_explicit_priorities() {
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
        for (old, new) in crate::backend::inbox_commands::OLD_NAMES {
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
    }

    #[test]
    fn no_command_is_listed_twice() {
        for command in INTERACTIVE {
            assert!(!BACKGROUND.contains(command), "{command}");
            assert!(!is_slow(command) || *command == "web_add_to_library", "{command} is interactive and slow");
        }
    }
}
