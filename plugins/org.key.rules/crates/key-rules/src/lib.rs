// org.key.rules (docs/program/roadmap-2026-12.md L5): metadata rules, "where these filters
// match, set / replace / rewrite this field". The rules are this plugin's records; the store
// runs them (key-store `rules.rs`) on every source it adds or merges while this plugin's data
// is active, and `rules.apply` runs them over the library as one undoable operation after a
// pinned history checkpoint. Turned off, the records stay, dormant, and no rule runs.
use key_plugin::{Host, Instance, Store, arg};
use key_store::rules::{Rule, Rules};
use serde_json::Value as Json;
use std::sync::Arc;

key_plugin::register! {
    id: "org.key.rules",
    manifest: "../../../manifest.json",
    commands: ["store_rules", "store_rule_save", "store_rule_delete", "store_rule_preview", "store_rules_apply"],
    start: MetadataRules::start,
    actions: {
        "rules.list" => "store_rules",
        "rules.save" => "store_rule_save",
        "rules.delete" => "store_rule_delete",
        "rules.preview" => "store_rule_preview",
        "rules.apply" => "store_rules_apply",
    },
}

/// The rules of one workspace host.
pub struct MetadataRules {
    store: Store,
}

impl MetadataRules {
    pub fn start(host: &Host) -> Result<Arc<dyn Instance>, String> {
        Ok(Arc::new(Self { store: host.store.clone() }))
    }
}

fn json_output<T: serde::Serialize>(value: T) -> Result<Json, String> {
    serde_json::to_value(value).map_err(|e| e.to_string())
}

impl Instance for MetadataRules {
    fn dispatch(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        let rules = Rules(&self.store);
        Some(match command {
            "store_rules" => rules.list().and_then(json_output),
            "store_rule_save" => arg::<Rule>(args, "rule").and_then(|rule| json_output(rules.save(&rule)?)),
            "store_rule_delete" => arg::<String>(args, "id").and_then(|id| json_output(rules.delete(&id)?)),
            "store_rule_preview" => (|| {
                let limit = arg::<Option<usize>>(args, "limit")?.unwrap_or(20);
                json_output(rules.preview(&arg::<Rule>(args, "rule")?, limit)?)
            })(),
            "store_rules_apply" => arg::<Option<Vec<String>>>(args, "ids").and_then(|ids| json_output(rules.apply(ids.as_deref())?)),
            _ => return None,
        })
    }
}
