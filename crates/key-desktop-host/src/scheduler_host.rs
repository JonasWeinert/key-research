// The kernel scheduler's ledger in this host (crates/key-scheduler) until key-kernel-host (K1)
// takes it over: every command is booked to the plugin that owns it (its catalogue action's
// manifest owner, else the layer map's command families below), background loops take their
// slots from it, a shown database holds org.key.databases, and the `scheduler.*` actions read
// and steer it. The Mac's idle, power, thermal and memory signals come from key-scheduler.
use crate::ipc::{Output, arg, json_output};
use key_scheduler::{Class, Kind, Limits, Policy, ResidentBudget, Residency, Trigger, live::Live, signals};
use serde_json::Value as Json;
use std::sync::{Arc, OnceLock};

/// The process's ledger, with every first-party plugin registered.
pub fn live() -> &'static Arc<Live> {
    static LIVE: OnceLock<Arc<Live>> = OnceLock::new();
    LIVE.get_or_init(|| {
        // Tests and KEY_SCHEDULER_SIGNALS=off see a user at the keyboard on power.
        let source: Box<dyn key_scheduler::SignalSource> = if cfg!(test) || std::env::var("KEY_SCHEDULER_SIGNALS").is_ok_and(|v| v == "off") {
            Box::new(signals::FakeSignals::default())
        } else {
            Box::new(signals::SystemSignals)
        };
        let live = Arc::new(Live::new(Policy::for_machine(), source));
        live.with(|s, now| {
            for registration in key_scheduler::first_party::registrations() {
                s.register(registration, now);
            }
        });
        let ticker = live.clone();
        let _ = std::thread::Builder::new().name("key-scheduler".into()).spawn(move || {
            key_store::priority::set_thread_class(Class::Background.into_store());
            loop {
                std::thread::sleep(std::time::Duration::from_secs(1));
                // Compiled-in plugins have nothing to drop on unload; WASM and worker runtimes
                // (K8, K5) act on `unload` and `jobs`.
                let _ = ticker.tick();
            }
        });
        live
    })
}

trait IntoStore {
    fn into_store(self) -> key_store::priority::Class;
}
impl IntoStore for Class {
    fn into_store(self) -> key_store::priority::Class {
        key_store::priority::Class::parse(&serde_json::to_value(self).ok().and_then(|v| v.as_str().map(String::from)).unwrap_or_default()).unwrap_or(key_store::priority::Class::Foreground)
    }
}

/// The plugin a host command belongs to, by command family (plugins.md §1's layer map).
/// Kernel commands (status, undo, settings, power, workspace identity) are not booked.
pub fn plugin_for_command(command: &str) -> Option<&'static str> {
    const FAMILIES: &[(&str, &str)] = &[
        ("store_database_", "org.key.databases"),
        ("store_formula_", "org.key.databases"),
        ("store_fill_", "org.key.fill"),
        ("feeds_", "org.key.feeds"),
        ("inbox_", "org.key.library"),
        ("review_", "org.key.review"),
        ("store_zotero_", "org.key.zotero"),
        ("store_import_zotero", "org.key.zotero"),
        ("store_endnote_", "org.key.endnote"),
        ("store_bib_sync", "org.key.bibtex"),
        ("store_openalex_", "org.key.metadata"),
        ("store_refresh_metadata", "org.key.metadata"),
        ("store_retraction", "org.key.metadata"),
        ("store_enrich", "org.key.metadata"),
        ("store_web_meta_", "org.key.metadata"),
        ("scholarly_", "org.key.metadata"),
        ("library_update_metadata", "org.key.metadata"),
        ("store_index_", "org.key.search"),
        ("semantic_", "org.key.search"),
        ("global_search", "org.key.search"),
        ("preprocess_", "org.key.search"),
        ("library_prioritize", "org.key.search"),
        ("store_search", "org.key.search"),
        ("store_suggest", "org.key.search"),
        ("store_find", "org.key.search"),
        ("store_cite_", "org.key.citations"),
        ("store_biblio_", "org.key.citations"),
        ("store_citation_key", "org.key.citations"),
        ("store_canvas", "org.key.canvas"),
        ("store_note", "org.key.notes"),
        ("store_media_", "org.key.media"),
        ("file_", "org.key.files"),
        ("workspace_scan_linked_folder", "org.key.files"),
        ("store_linked_", "org.key.files"),
        ("store_file_", "org.key.files"),
        ("native_", "org.key.pdf"),
        ("pdfjs_", "org.key.pdf"),
        ("begin_pdfjs", "org.key.pdf"),
        ("library_annotations", "org.key.pdf"),
        ("library_apply_annotations", "org.key.pdf"),
        ("library_save_annotations", "org.key.pdf"),
        ("library_import_annotations", "org.key.pdf"),
        ("store_reflow", "org.key.pdf"),
        ("store_web_reflow", "org.key.web"),
        ("web_access_", "org.key.access"),
        ("web_", "org.key.web"),
        ("db_", "org.key.literature"),
        ("store_reading", "org.key.reading"),
        ("store_set_reading_status", "org.key.reading"),
        ("store_", "org.key.library"),
        ("library_", "org.key.library"),
        ("source_", "org.key.library"),
    ];
    const KERNEL: &[&str] = &[
        "store_status", "store_undo", "store_redo", "store_ui_get", "store_ui_set", "store_power_", "store_workspace_settings", "store_journal", "workspace_info", "workspace_rename", "workspace_set_appearance", "host_", "actions_",
        "scheduler_",
    ];
    if KERNEL.iter().any(|p| command.starts_with(p)) {
        return None;
    }
    FAMILIES.iter().find(|(prefix, _)| command.starts_with(prefix)).map(|(_, plugin)| *plugin)
}

/// The plugin a request is booked to: its catalogue action's owner, else its command family.
pub fn plugin_for(command: &str, action: Option<&str>) -> Option<String> {
    if let Some(owner) = action.and_then(|a| live().with(|s, _| s.owner_of(a).map(String::from))) {
        return Some(owner);
    }
    plugin_for_command(command).map(String::from)
}

/// Books a finished command (what the user or a view asked for) to its plugin.
pub fn book(command: &str, action: Option<&str>, usage: key_scheduler::Usage, ok: bool) {
    if let Some(plugin) = plugin_for(command, action) {
        let trigger = Trigger::Action(action.unwrap_or(command).to_string());
        live().with(|s, now| s.record_call(&plugin, trigger, usage, ok, now)).ok();
    }
}

/// Runs one step of a plugin's background loop in a ledger slot: it waits while the user
/// paused the plugin, while better work fills the background slots, or under critical memory
/// or thermal pressure; idle borrowing gives it more company.
pub fn background<T>(plugin: &str, f: impl FnOnce() -> T) -> T {
    let permit = live().permit(plugin, Class::Background, Kind::Work);
    let result = f();
    drop(permit);
    result
}

/// Whether a plugin's background work is held now: paused by the user, or no background
/// slot under critical pressure. For loops that hold rather than wait (the indexer).
pub fn holds(plugin: &str) -> bool {
    live().with(|s, _| s.held(plugin, Class::Background) || s.class_limit(Class::Background) == 0)
}

/// A view shows, keeps warm or puts away a database (`scheduler.residency.set`).
pub fn database_residency(database: &str, state: &str) {
    let residency = match state {
        "shown" => Residency::Shown,
        "warm" => Residency::Warm,
        _ => Residency::PutAway,
    };
    live().with(|s, now| s.set_residency("org.key.databases", database, residency, now)).ok();
}

/// Tokens an AI call used, booked to the plugin that made it.
pub fn tokens(plugin: &str, tokens: u64) {
    if tokens > 0 {
        live().with(|s, now| s.record(plugin, key_scheduler::Usage { tokens, ..Default::default() }, now)).ok();
    }
}

fn activity() -> Result<Output, String> {
    json_output(live().with(|s, now| s.activity(now)))
}

/// The `scheduler.*` actions.
pub fn dispatch(command: &str, args: &Json) -> Option<Result<Output, String>> {
    let run = |f: &dyn Fn(&mut key_scheduler::Scheduler, u64, &str) -> Result<(), key_scheduler::Error>| -> Result<Output, String> {
        let plugin: String = arg(args, "plugin")?;
        live().with(|s, now| f(s, now, &plugin)).map_err(|e| e.to_string())?;
        activity()
    };
    let result = match command {
        "scheduler_activity" => activity(),
        "scheduler_pause" => run(&|s, _, p| s.pause(p)),
        "scheduler_resume" => run(&|s, _, p| s.resume(p)),
        "scheduler_unload" => run(&|s, now, p| s.unload(p, now)),
        "scheduler_limits" => (|| {
            let limits = Limits { call_ms: arg(args, "callMs")?, memory_mb: arg(args, "memoryMb")? };
            run(&|s, _, p| s.set_limits(p, limits))
        })(),
        "scheduler_resident" => (|| {
            let granted: bool = arg(args, "granted")?;
            let budget: Option<ResidentBudget> = arg(args, "budget")?;
            run(&|s, now, p| if granted { s.grant_resident(p, budget.unwrap_or_default(), now) } else { s.revoke_resident(p, now) })
        })(),
        _ => return None,
    };
    Some(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn call(command: &str, args: Json) -> Json {
        match dispatch(command, &args).unwrap() {
            Ok(Output::Json(json)) => json,
            other => panic!("{command}: {:?}", other.err()),
        }
    }

    fn row<'a>(activity: &'a Json, plugin: &str) -> &'a Json {
        activity["rows"].as_array().unwrap().iter().find(|r| r["plugin"] == plugin).unwrap()
    }

    #[test]
    fn commands_are_booked_to_the_plugins_of_the_layer_map() {
        assert_eq!(plugin_for_command("store_database_window"), Some("org.key.databases"));
        assert_eq!(plugin_for_command("feeds_refresh"), Some("org.key.feeds"));
        assert_eq!(plugin_for_command("store_fill_run_answer"), Some("org.key.fill"));
        assert_eq!(plugin_for_command("store_openalex_refresh"), Some("org.key.metadata"));
        assert_eq!(plugin_for_command("store_index_control"), Some("org.key.search"));
        assert_eq!(plugin_for_command("web_access_routes"), Some("org.key.access"));
        assert_eq!(plugin_for_command("store_sources"), Some("org.key.library"));
        assert_eq!(plugin_for_command("store_status"), None, "kernel work is not a plugin's");
        assert_eq!(plugin_for_command("scheduler_activity"), None);
        // Every family names a registered first-party plugin.
        let known: Vec<String> = key_scheduler::first_party::registrations().into_iter().map(|r| r.plugin).collect();
        for command in ["store_database_x", "store_fill_x", "feeds_x", "review_x", "store_zotero_x", "store_endnote_x", "store_bib_sync", "store_openalex_x", "store_index_x", "store_cite_x", "store_canvas", "store_note", "store_media_x", "file_x", "native_x", "store_web_reflow", "web_access_x", "web_x", "db_x", "store_reading", "store_x"] {
            let plugin = plugin_for_command(command).unwrap();
            assert!(known.iter().any(|k| k == plugin), "{command} -> {plugin}");
        }
    }

    #[test]
    fn the_actions_read_and_steer_the_ledger() {
        book("feeds_refresh", None, key_scheduler::Usage { cpu_ms: 12, wall_ms: 20, ..Default::default() }, true);
        tokens("org.key.fill", 900);
        // The ledger is the process's: other tests show their databases too.
        database_residency("scheduler-test-db", "shown");
        let activity = call("scheduler_activity", serde_json::json!({}));
        assert!(row(&activity, "org.key.feeds")["cpuMsTotal"].as_u64().unwrap() >= 12);
        assert!(row(&activity, "org.key.fill")["tokens"].as_u64().unwrap() >= 900);
        assert!(row(&activity, "org.key.databases")["views"].as_u64().unwrap() >= 1);
        let paused = call("scheduler_pause", serde_json::json!({"plugin":"org.key.metadata"}));
        assert_eq!(row(&paused, "org.key.metadata")["state"], "paused");
        assert!(holds("org.key.metadata") && !holds("org.key.feeds"));
        call("scheduler_resume", serde_json::json!({"plugin":"org.key.metadata"}));
        let raised = call("scheduler_limits", serde_json::json!({"plugin":"org.key.feeds","callMs":20000,"memoryMb":128}));
        assert_eq!(row(&raised, "org.key.feeds")["limits"]["memoryMb"], 128);
        assert!(dispatch("scheduler_limits", &serde_json::json!({"plugin":"org.key.feeds","callMs":10,"memoryMb":1})).unwrap().is_err());
        assert!(dispatch("scheduler_resident", &serde_json::json!({"plugin":"org.key.feeds","granted":true})).unwrap().is_err(), "it did not ask for a slot");
        assert_eq!(background("org.key.feeds", || 7), 7);
        database_residency("scheduler-test-db", "putAway");
    }
}
