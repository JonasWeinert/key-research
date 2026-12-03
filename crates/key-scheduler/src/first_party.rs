//! First-party plugins, registered from their manifests (`plugins/first-party`): id, name,
//! layer, the actions they own (calling one activates them) and their scheduler request.
use crate::{CommandScheduling, Layer, Registration, SchedulerRequest};

include!(concat!(env!("OUT_DIR"), "/manifests.rs"));

/// Every first-party plugin but the kernel and shell (always on, not scheduled).
pub fn registrations() -> Vec<Registration> {
    MANIFESTS.iter().filter_map(|text| parse(text)).collect()
}

fn parse(text: &str) -> Option<Registration> {
    let manifest: serde_json::Value = serde_json::from_str(text).ok()?;
    let layer: Layer = serde_json::from_value(manifest.get("layer")?.clone()).ok()?;
    if matches!(layer, Layer::Kernel | Layer::Shell) {
        return None;
    }
    let mut registration = Registration::new(manifest["id"].as_str()?, manifest["name"].as_str()?, layer);
    apply_stated(&mut registration.request, &manifest["scheduling"]);
    registration.actions = manifest["owns"]["actions"].as_array().map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect()).unwrap_or_default();
    registration.sandboxed = false;
    Some(registration)
}

/// The manifest's `scheduling` fields it states, over the layer's defaults (a core plugin that
/// names no share keeps 100). Jobs stay the kernel ledger's, which runs them, so a host's own
/// ledger never runs them a second time.
fn apply_stated(request: &mut SchedulerRequest, scheduling: &serde_json::Value) {
    if let Some(share) = scheduling["share"].as_u64() {
        request.share = share.clamp(1, 100) as u8;
    }
    if let Some(secs) = scheduling["idleUnloadSecs"].as_u64() {
        request.idle_unload_secs = secs.min(u32::MAX as u64) as u32;
    }
    if let Some(mb) = scheduling["memoryMb"].as_u64() {
        request.memory_mb = Some(mb.min(u32::MAX as u64) as u32);
    }
    if let Some(resident) = scheduling.get("resident").and_then(|r| serde_json::from_value(r.clone()).ok()) {
        request.resident = Some(resident);
    }
}

/// The host commands first-party packages schedule themselves (manifest `scheduling.commands`),
/// each with its plugin: the desktop host's priority table and booking read these instead of
/// naming a package's commands.
pub fn commands() -> Vec<(String, CommandScheduling)> {
    MANIFESTS
        .iter()
        .filter_map(|text| serde_json::from_str::<serde_json::Value>(text).ok())
        .flat_map(|manifest| {
            let plugin = manifest["id"].as_str().unwrap_or_default().to_string();
            let commands: Vec<CommandScheduling> = serde_json::from_value(manifest["scheduling"]["commands"].clone()).unwrap_or_default();
            commands.into_iter().map(move |c| (plugin.clone(), c))
        })
        .collect()
}

/// The entry that schedules a host command (its exact entry, else its family's longest
/// prefix entry), with the plugin that declares it.
pub fn command(name: &str) -> Option<&'static (String, CommandScheduling)> {
    static ALL: std::sync::OnceLock<Vec<(String, CommandScheduling)>> = std::sync::OnceLock::new();
    key_plugin_api::command_entry(ALL.get_or_init(commands), name, |(_, c)| c)
}

#[cfg(test)]
mod tests {
    #[test]
    fn registers_every_first_party_plugin_but_kernel_and_shell() {
        let all = super::registrations();
        assert_eq!(all.len(), super::MANIFESTS.len() - 2);
        let feeds = all.iter().find(|r| r.plugin == "org.key.feeds").unwrap();
        assert_eq!((feeds.name.as_str(), feeds.request.share), ("Feeds", 10));
        let pdf = all.iter().find(|r| r.plugin == "org.key.pdf").unwrap();
        assert_eq!(pdf.request.share, 100, "first-party core plugins have share 100");
        assert!(all.iter().all(|r| !r.sandboxed));
    }

    #[test]
    fn applies_only_the_scheduling_fields_a_manifest_states() {
        let mut core = crate::Registration::new("x.core", "Core", crate::Layer::Core).request;
        super::apply_stated(&mut core, &serde_json::json!({ "idleUnloadSecs": 120, "memoryMb": 300, "jobs": [] }));
        assert_eq!((core.share, core.idle_unload_secs, core.memory_mb), (100, 120, Some(300)), "a core plugin naming no share keeps 100");
        assert!(core.jobs.is_empty(), "jobs stay the kernel ledger's");
        let mut app = crate::Registration::new("x.app", "App", crate::Layer::App).request;
        super::apply_stated(&mut app, &serde_json::json!({ "share": 40 }));
        assert_eq!((app.share, app.idle_unload_secs), (40, 60));
        // Every package's stated share reaches the ledger.
        for text in super::MANIFESTS {
            let manifest: serde_json::Value = serde_json::from_str(text).unwrap();
            if let Some(share) = manifest["scheduling"]["share"].as_u64() {
                let r = super::registrations().into_iter().find(|r| manifest["id"] == r.plugin.as_str()).unwrap();
                assert_eq!(r.request.share as u64, share, "{}", manifest["id"]);
            }
        }
    }

    #[test]
    fn every_manifests_commands_parse() {
        // A manifest whose entries do not parse would lose all its commands' facts silently.
        for text in super::MANIFESTS {
            let manifest: serde_json::Value = serde_json::from_str(text).unwrap();
            let declared = manifest["scheduling"]["commands"].as_array().map_or(0, Vec::len);
            let read = super::commands().iter().filter(|(p, _)| manifest["id"] == p.as_str()).count();
            assert_eq!(read, declared, "{}", manifest["id"]);
        }
        // Each command is scheduled once, by one package.
        let all = super::commands();
        for (i, (plugin, c)) in all.iter().enumerate() {
            assert!(!all[..i].iter().any(|(_, o)| o.command == c.command), "{plugin}: {} twice", c.command);
        }
    }

    #[test]
    fn a_family_prefix_covers_the_commands_no_entry_names() {
        let (plugin, note) = super::command("review_some_new_command").unwrap();
        assert_eq!((plugin.as_str(), note.command.as_str()), ("org.key.review", "review_"));
        assert_eq!(super::command("review_decide").unwrap().1.command, "review_decide");
        let (_, cancel) = super::command("db_estimate_cancel").unwrap();
        assert!(cancel.immediate && !cancel.slow);
        assert!(super::command("store_zotero_items").unwrap().1.slow && !super::command("store_zotero_progress").unwrap().1.slow);
        assert!(super::command("store_status").is_none());
    }

    #[test]
    fn reads_the_host_commands_packages_schedule() {
        let commands = super::commands();
        let of = |name: &str| commands.iter().find(|(_, c)| c.command == name).cloned();
        let (plugin, routes) = of("web_access_routes").unwrap();
        assert_eq!((plugin.as_str(), routes.class, routes.slow), ("org.key.access", crate::Class::Foreground, true));
        let (plugin, status) = of("store_set_reading_status").unwrap();
        assert_eq!((plugin.as_str(), status.class, status.slow, status.changes_sources), ("org.key.reading", crate::Class::Interactive, false, true));
        for name in ["store_notes", "store_note", "store_note_save", "store_note_meta", "store_note_delete"] {
            let (plugin, note) = of(name).unwrap();
            assert_eq!((plugin.as_str(), note.class, note.slow, note.changes_sources), ("org.key.notes", crate::Class::Interactive, false, false), "{name}");
        }
    }
}
