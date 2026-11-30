//! Database search connectors: declarative JSON specs (see `plugins/org.key.literature/connectors/SPEC.md`) that say how to
//! query a scholarly database, executed by a small engine with a fixed set of safe operations and
//! named built-in adapters. Specs are distributed as an Ed25519-signed bundle (`bundle`); the app
//! ships a baseline bundle built from `plugins/org.key.literature/connectors/specs` (`baseline`).
//!
//! Nothing here reads keys from a keychain or talks to the user: the host passes credentials in
//! and sends every request through a [`Transport`] (the safe HTTP client, or recorded answers).
//!
//! This is also the `org.key.literature` plugin package's crate (docs/architecture/plugin-packages.md):
//! [`search`] is the workspace's database search, registered below with its typed `literature.*`
//! actions. It reaches the library only through the host's `library.add` seam.

pub mod baseline;
pub mod boolean;
pub mod bundle;
pub mod engine;
pub mod extract;
pub mod fixtures;
pub mod merge;
pub mod net;
pub mod parse;
pub mod paths;
pub mod plan;
pub mod query;
pub mod record;
pub mod report;
pub mod schema;
pub mod search;
pub mod spec;
pub mod template;
pub mod testing;
pub mod time;
pub mod xml;

/// The engine's own version: specs say the oldest engine they work with (`minEngine`).
pub const ENGINE_VERSION: &str = "1.1.0";
/// The spec format this engine reads.
pub const SPEC_FORMAT: u64 = 1;

pub use engine::{Connector, Credentials, Engine, Fetched, Request, Response, RunControl, SearchState, Transport, TransportError};
pub use boolean::{Node, Op};
pub use query::{Field, Query, Term, Translation};
pub use record::Record;
pub use spec::Spec;

key_plugin::register! {
    id: "org.key.literature",
    manifest: "../../../manifest.json",
    commands: ["db_"],
    start: Literature::start,
    actions: {
        "literature.options.set" => "db_options",
        "literature.connector.list" => "db_connectors",
        "literature.connector.status" => "db_connectors_status",
        "literature.connector.check" => "db_connectors_check",
        "literature.connector.rollback" => "db_connectors_rollback",
        "literature.translation.list" => "db_translate",
        "literature.estimate.get" => "db_estimate",
        "literature.estimate.cancel" => "db_estimate_cancel",
        "literature.search.start" => "db_search_start",
        "literature.search.cancel" => "db_search_cancel",
        "literature.search.resume" => "db_search_more",
        "literature.result.list" => "db_results",
        "literature.record.get" => "db_record",
        "literature.result.add" => "db_add_to_library",
        "literature.saved.list" => "db_saved_list",
        "literature.saved.save" => "db_saved_save",
        "literature.saved.delete" => "db_saved_delete",
        "literature.saved.run" => "db_saved_run",
        "literature.report.get" => "db_report",
        "literature.strategy.get" => "db_strategy",
        "literature.run.get" => "db_run",
        "literature.run.list" => "db_runs",
        "literature.query.parse" => "db_query_parse",
        "literature.query.format" => "db_query_format",
        "literature.query.import" => "db_parse",
        "literature.term.suggest" => "db_suggest_terms",
        "literature.problem.report" => "db_report_problem",
        "literature.recall.check" => "db_recall",
    },
}

/// The plugin's instance in one workspace host: its database search, over the workspace's
/// folder (runs, saved searches and connector health under `databases/`).
pub struct Literature {
    search: std::sync::Arc<search::Databases>,
    library: Option<key_plugin::Service>,
}

impl Literature {
    pub fn start(host: &key_plugin::Host) -> Result<std::sync::Arc<dyn key_plugin::Instance>, String> {
        Ok(std::sync::Arc::new(Self { search: std::sync::Arc::new(search::Databases::new(host.store.root().to_path_buf())), library: host.service("library.add") }))
    }
}

impl key_plugin::Instance for Literature {
    fn dispatch(&self, command: &str, args: &serde_json::Value) -> Option<Result<serde_json::Value, String>> {
        self.search.dispatch(self.library.as_ref(), command, args)
    }
    fn stop(&self) {
        self.search.stop();
    }
}

/// `a.b.c` versions compared numerically (missing parts are 0).
pub fn version_at_least(have: &str, need: &str) -> bool {
    let parse = |v: &str| v.split(|c: char| c == '.' || c == '-' || c == '+').take(3).map(|p| p.parse::<u64>().unwrap_or(0)).collect::<Vec<_>>();
    let (mut a, mut b) = (parse(have), parse(need));
    a.resize(3, 0);
    b.resize(3, 0);
    a >= b
}

#[cfg(test)]
mod tests {
    #[test]
    fn versions_compare_numerically() {
        assert!(super::version_at_least("1.10.0", "1.9.3"));
        assert!(super::version_at_least("1.0", "1.0.0"));
        assert!(!super::version_at_least("0.9.9", "1.0.0"));
    }
}
