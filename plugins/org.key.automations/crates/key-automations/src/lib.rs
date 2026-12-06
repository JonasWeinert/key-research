// org.key.automations (docs/program/roadmap-2026-12.md A1): the person's own automations, "when
// this happens, or at these times, and these conditions hold, run these actions". They are this
// plugin's records; key-store's `automations.rs` decides which calls an event or the clock
// makes. The plugin's main half (main/plugin.ts) hands it the kernel's facts and its job's
// ticks, runs each call through the kernel as `plugin:org.key.automations` (permissions, audit,
// journal) and reports how it went. Turned off, nothing runs and the automations stay.
use key_plugin::{Host, Instance, Store, arg};
use key_store::automations::{Automation, Automations};
use serde_json::{Value as Json, json};
use std::sync::Arc;

key_plugin::register! {
    id: "org.key.automations",
    manifest: "../../../manifest.json",
    commands: ["automations_"],
    start: Plugin::start,
    actions: {
        "automations.list" => "automations_list",
        "automations.save" => "automations_save",
        "automations.delete" => "automations_delete",
    },
}

/// The automations of one workspace host.
pub struct Plugin {
    store: Store,
}

impl Plugin {
    pub fn start(host: &Host) -> Result<Arc<dyn Instance>, String> {
        // Databases' auto-add rules saved before they were automations become automations.
        if let Err(error) = Automations(&host.store).adopt_auto_add() {
            eprintln!("Key automations: auto-add rules: {error}");
        }
        Ok(Arc::new(Plugin { store: host.store.clone() }))
    }

    fn run(&self, command: &str, args: &Json) -> Result<Json, String> {
        let automations = Automations(&self.store);
        let offset = args["offsetMinutes"].as_i64().unwrap_or(0);
        let calls = |c: Vec<key_store::automations::Call>| json!({ "calls": c });
        match command {
            "automations_list" => Ok(json!(automations.list()?)),
            "automations_save" => {
                let automation: Automation = arg(args, "automation")?;
                Ok(json!(automations.save(&automation, offset)?))
            }
            "automations_delete" => Ok(json!({ "deleted": automations.delete(&arg::<String>(args, "id")?)? })),
            // Main's half: a fact from the kernel's bus, the job's tick, a run asked for now, and
            // how a run went.
            "automations_event" => Ok(calls(automations.on_event(&args["event"])?)),
            "automations_due" => Ok(calls(automations.due(args["now"].as_i64().unwrap_or_else(key_store::now_ms), offset)?)),
            "automations_run" => Ok(calls(automations.run_now(&arg::<String>(args, "id")?, args.get("context").cloned().filter(|c| !c.is_null()))?)),
            "automations_record" => {
                automations.record(&arg::<String>(args, "automation")?, args["error"].as_str().map(str::to_string))?;
                Ok(Json::Null)
            }
            other => Err(format!("No such command {other}")),
        }
    }
}

impl Instance for Plugin {
    fn dispatch(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        command.starts_with("automations_").then(|| self.run(command, args))
    }
}
