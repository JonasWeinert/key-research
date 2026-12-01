// org.key.access (docs/architecture/plugin-packages.md): full text through the person's
// institution. Its host commands answer the institution lookup, the ways to an article through
// the institution (its library proxy, the publisher's institutional sign-in, the page as it is)
// and the publishers Key knows with their pauses. What Key knows of publishers and institutions
// (key-scholar-access, with web search's bounded client and cache) is the metadata area's; the
// plugin asks it through the host's `metadata.scholarAccess` seam. Main's half
// (`main/plugin.ts`) fetches PDFs through the person's browser along these routes.
//
// Turned off, its commands and actions are refused; nothing is kept here (the settings are the
// app's `access` setting; no secret is ever held by the plugin).
use key_plugin::{Host, Instance, Service, arg};
use serde_json::{Value as Json, json};
use std::sync::Arc;

key_plugin::register! {
    id: "org.key.access",
    manifest: "../../../manifest.json",
    // The command names main used before the move, so the move changes no behaviour.
    commands: ["web_access_institutions", "web_access_routes", "web_access_platforms"],
    start: Access::start,
    actions: {
        "access.institution.list" => "web_access_institutions",
        "access.route.list" => "web_access_routes",
        "access.platform.list" => "web_access_platforms",
    },
}

/// The seam the plugin asks (crates/key-desktop-host/src/seams.rs).
pub const SCHOLAR_ACCESS: &str = "metadata.scholarAccess";

/// Institutional access in one workspace host.
pub struct Access {
    scholar: Service,
}

impl Access {
    pub fn start(host: &Host) -> Result<Arc<dyn Instance>, String> {
        let scholar = host.service(SCHOLAR_ACCESS).ok_or_else(|| format!("The host lends no {SCHOLAR_ACCESS}"))?;
        Ok(Arc::new(Self { scholar }))
    }

    fn ask(&self, method: &str, args: &Json) -> Result<Json, String> {
        (self.scholar)(method, args).map_err(|e| e.message)
    }
}

impl Instance for Access {
    fn dispatch(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        Some(match command {
            // { query, locale? } → { institutions }: three letters at least, as before.
            "web_access_institutions" => (|| {
                let query = arg::<Option<String>>(args, "query")?.unwrap_or_default();
                let locale = arg::<Option<String>>(args, "locale")?;
                self.ask("institutions", &json!({ "query": query, "locale": locale.unwrap_or_else(|| "en".into()) }))
            })(),
            // { url, institution?, proxy?, pace? } → the routes, the publisher and its pause.
            "web_access_routes" => (|| {
                let url: String = arg(args, "url")?;
                let mut asked = args.clone();
                asked["url"] = json!(url);
                self.ask("routes", &asked)
            })(),
            "web_access_platforms" => self.ask("platforms", &json!({})),
            _ => return None,
        })
    }
}
