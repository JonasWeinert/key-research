// org.key.access's host commands (docs/architecture/plugin-packages.md): the institution lookup,
// the ways to an article through the institution (its library proxy, the publisher's
// institutional sign-in, the page as it is) and the publishers Key knows with their pauses. The
// routing is this crate's; its three requests (SeamlessAccess, the UK federation's sign-in address
// generator, doi.org's record of a DOI) and the address of an article's PDF are asked of the
// host's `metadata.scholarAccess` seam: web search's bounded client and its memory cache, each
// service redirectable to a local mock (KEY_WEB_SEAMLESSACCESS_URL, KEY_WEB_WUGEN_URL,
// KEY_WEB_DOI_URL), and key-scholar-access's `direct_pdf`. The publisher itself is never fetched
// here. Main's half (`main/plugin.ts`) fetches PDFs through the person's browser along these
// routes.
//
// Turned off, its commands and actions are refused; nothing is kept here (the settings are the
// app's `access` setting; no secret is ever held by the plugin).
use crate::{AccessOverride, Endpoint, Institution, PaceOverrides, Request, Response, Transport, pace, urls::safe_url};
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

/// The crate's requests through the host's seam, by the service's name.
struct Seam<'a>(&'a Service);

impl Endpoint {
    /// The service's name at the host's seam (`send`).
    fn service(self) -> &'static str {
        match self {
            Self::SeamlessAccess => "seamlessAccess",
            Self::Wugen => "wugen",
            Self::DoiHandle => "doiHandle",
        }
    }
}

impl Transport for Seam<'_> {
    fn send(&self, request: &Request) -> Result<Response, String> {
        let asked = json!({
            "service": request.endpoint.service(),
            "base": request.endpoint.base(),
            "path": request.path,
            "query": request.query,
            "body": request.body.as_deref().map(String::from_utf8_lossy),
        });
        let answer = (self.0)("send", &asked).map_err(|e| e.message)?;
        Ok(Response { status: answer["status"].as_u64().unwrap_or(0) as u16, body: answer["body"].as_str().unwrap_or_default().as_bytes().to_vec() })
    }

    fn direct_pdf(&self, page: &str) -> Option<String> {
        (self.0)("directPdf", &json!({ "url": page })).ok().and_then(|v| v.as_str().map(String::from))
    }
}

fn pair(pace: (f64, f64)) -> Json {
    json!([pace.0, pace.1])
}

impl Access {
    pub fn start(host: &Host) -> Result<Arc<dyn Instance>, String> {
        let scholar = host.service(SCHOLAR_ACCESS).ok_or_else(|| format!("The host lends no {SCHOLAR_ACCESS}"))?;
        Ok(Arc::new(Self { scholar }))
    }
}

impl Instance for Access {
    fn dispatch(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        let transport = Seam(&self.scholar);
        Some(match command {
            // { query, locale? } → { institutions: [{ entityId, name, domain, logo }] }
            "web_access_institutions" => (|| {
                let query = arg::<Option<String>>(args, "query")?.unwrap_or_default();
                let locale = arg::<Option<String>>(args, "locale")?.unwrap_or_else(|| "en".into());
                Ok(json!({ "institutions": crate::search_institutions(&transport, &query, &locale)? }))
            })(),
            // { url, institution?, proxy?, pace? } → { target, platform?, pdf?, routes, notes?, pace: { min, max } }
            "web_access_routes" => (|| {
                let url: String = arg(args, "url")?;
                if safe_url(url.trim()).is_none() {
                    return Err("Only http and https addresses can be routed".into());
                }
                let institution: Option<Institution> = arg(args, "institution")?;
                let proxy: Option<AccessOverride> = arg(args, "proxy")?;
                let overrides = arg::<Option<PaceOverrides>>(args, "pace")?.unwrap_or_default();
                let routes = crate::routes(&transport, &url, institution.as_ref(), proxy.as_ref());
                let (min, max) = pace(routes.platform.as_ref().map(|p| p.id.as_str()), &overrides);
                let mut answer = serde_json::to_value(&routes).map_err(|e| e.to_string())?;
                answer["pace"] = json!({ "min": min, "max": max });
                Ok(answer)
            })(),
            // {} → { platforms: [{ id, name }], pace: { default, publishers }, signInHosts, signInEndpoints }
            "web_access_platforms" => {
                let platforms: Vec<Json> = crate::platforms().iter().map(|p| json!({ "id": p.id, "name": p.name })).collect();
                let publishers: serde_json::Map<String, Json> = crate::pace::PUBLISHER_PACE.iter().map(|(id, p)| (id.to_string(), pair(*p))).collect();
                Ok(json!({
                    "platforms": platforms,
                    "pace": { "default": pair(crate::pace::DEFAULT_PACE), "publishers": publishers },
                    // A saved library proxy must never be applied to a sign-in address.
                    "signInHosts": crate::sign_in_hosts(),
                    "signInEndpoints": crate::sign_in_endpoints(),
                }))
            }
            _ => return None,
        })
    }
}
