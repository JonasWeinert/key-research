// org.key.discovery (docs/program/roadmap-2026-12.md L10): the citation network around library
// sources. `library.source.network {seeds, depth, direction, limit}` steps out from the seeds
// through OpenAlex (the host's `web.openalex` seam: paced, keyed, cached requests) and the
// references Key matched (`source_cites`), with the graph client the review's citation
// searching uses (key-store `network.rs`). Each work says which library source it is, so the
// map can colour, size and filter by the library's own fields. Turned off, the action is
// refused; nothing of it is stored.
use key_plugin::{Host, Instance, Service, Store};
use key_store::network::{NetworkQuery, OpenAlexWorks, Works, network};
use serde_json::{Value as Json, json};
use std::sync::Arc;

key_plugin::register! {
    id: "org.key.discovery",
    manifest: "../../../manifest.json",
    commands: ["discovery_network"],
    start: Discovery::start,
    actions: {
        "library.source.network" => "discovery_network",
    },
}

/// The plugin in one workspace host.
pub struct Discovery {
    store: Store,
    openalex: Option<Service>,
}

impl Discovery {
    pub fn start(host: &Host) -> Result<Arc<dyn Instance>, String> {
        Ok(Arc::new(Self::new(host.store.clone(), host.service("web.openalex"))))
    }

    pub fn new(store: Store, openalex: Option<Service>) -> Self {
        Self { store, openalex }
    }

    /// `library.source.network`, over any graph (OpenAlex here, fixed works in tests).
    pub fn network(&self, works: &dyn Works, args: &Json) -> Result<Json, String> {
        let query: NetworkQuery = serde_json::from_value(args.clone()).map_err(|e| e.to_string())?;
        serde_json::to_value(network(&self.store, works, &query)?).map_err(|e| e.to_string())
    }

    fn openalex(&self) -> Result<OpenAlexWorks<'static>, String> {
        let service = self.openalex.clone().ok_or("OpenAlex is not available here")?;
        Ok(OpenAlexWorks::new(move |path: &str, query: &[(&str, &str)]| {
            let params: Vec<Json> = query.iter().map(|(k, v)| json!([k, v])).collect();
            service("get", &json!({ "path": path, "params": params })).map(|body| (!body.is_null()).then_some(body)).map_err(|e| e.message)
        }))
    }
}

impl Instance for Discovery {
    fn dispatch(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        Some(match command {
            "discovery_network" => self.openalex().and_then(|works| self.network(&works, args)),
            _ => return None,
        })
    }
}
