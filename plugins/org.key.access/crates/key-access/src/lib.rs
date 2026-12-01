//! org.key.access (docs/architecture/plugin-packages.md): full text through the person's
//! institution. Ways to reach a scholarly article signed in through the reader's institution.
//!
//! `routes` orders them: a saved library proxy, the registry's proxy for the institution,
//! the publisher's institutional sign-in address, then the plain address. The crate makes
//! its few requests through a caller's [`Transport`] and never touches the disk: in Key, the
//! host's `metadata.scholarAccess` seam (web search's bounded client and its memory cache), which
//! also lends the address of an article's PDF (`direct_pdf`, the metadata area's
//! key-scholar-access, which Find PDF's open-access chain uses too). The plugin's host commands
//! and typed actions are in `plugin.rs`.
pub mod auth;
pub mod doi;
pub mod institution;
pub mod pace;
mod plugin;
pub mod proxy;
pub mod registry;
mod routes;
pub mod urls;

pub use plugin::{Access, SCHOLAR_ACCESS, plugin};
use serde::{Deserialize, Serialize};

pub use institution::search_institutions;
pub use pace::{PaceOverrides, default_pace, pace};
pub use registry::{platform_for, platforms, sign_in_endpoints, sign_in_hosts};
pub use routes::routes;

/// The services the crate asks. A caller's transport may send each elsewhere (a test's mock).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Endpoint {
    /// SeamlessAccess' identity provider search (GET, JSON).
    SeamlessAccess,
    /// The UK federation's sign-in address generator (POST, JSON).
    Wugen,
    /// doi.org's handle record of a DOI (GET, JSON): where the DOI points first.
    DoiHandle,
}

impl Endpoint {
    /// The public address, without a trailing slash.
    pub fn base(self) -> &'static str {
        match self {
            Self::SeamlessAccess => "https://md.seamlessaccess.org/entities",
            Self::Wugen => "https://wugen.ukfederation.org.uk/api/GenerateUrls",
            Self::DoiHandle => "https://doi.org/api/handles",
        }
    }
}

/// One request: `<base>/<path>?<query>`, a POST of `body` (JSON) when there is one.
#[derive(Debug, Clone, PartialEq)]
pub struct Request {
    pub endpoint: Endpoint,
    /// What follows the endpoint's base, already percent-encoded ("" for none).
    pub path: String,
    pub query: Vec<(String, String)>,
    pub body: Option<Vec<u8>>,
}

impl Request {
    /// The address at the endpoint's public base.
    pub fn url(&self) -> String {
        let mut url = format!("{}/{}", self.endpoint.base(), self.path.trim_start_matches('/'));
        if !self.query.is_empty() {
            let pairs: Vec<(&str, &str)> = self.query.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect();
            url = urls::query_url(&url, &pairs);
        }
        url
    }
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Response {
    pub status: u16,
    pub body: Vec<u8>,
}

/// Sends the crate's requests. Redirects are the transport's business; none is expected.
pub trait Transport {
    fn send(&self, request: &Request) -> Result<Response, String>;
    /// The article's PDF itself where its page's address gives it (key-scholar-access
    /// `direct_pdf`, lent by the host); none from a transport that does not know.
    fn direct_pdf(&self, _page: &str) -> Option<String> {
        None
    }
}

impl<F: Fn(&Request) -> Result<Response, String>> Transport for F {
    fn send(&self, request: &Request) -> Result<Response, String> {
        self(request)
    }
}

/// A 2xx answer as JSON.
pub(crate) fn json(transport: &dyn Transport, request: &Request) -> Result<serde_json::Value, String> {
    let response = transport.send(request)?;
    if !(200..300).contains(&response.status) {
        return Err(format!("HTTP {}", response.status));
    }
    serde_json::from_slice(&response.body).map_err(|_| "Expected JSON".to_string())
}

/// An identity provider: the institution a reader signs in with.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Institution {
    pub entity_id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub domain: Option<String>,
    #[serde(default)]
    pub logo: Option<String>,
}

/// A publisher platform and how it starts an institutional sign-in (data/publishers.json).
#[derive(Debug, Clone, Deserialize)]
pub struct Platform {
    pub id: String,
    pub name: String,
    pub hosts: Vec<String>,
    /// template | wugen | none | oup | cambridge | ovid | jstor | apa | ebsco | reaxys
    pub auth: String,
    pub endpoint: String,
    pub entity_param: String,
    pub target_param: String,
    /// The sign-in takes the article's path and query, not its whole address.
    pub relative: bool,
    /// The service provider's entity id (what the federation generator is asked about).
    pub sp: String,
    pub evidence: String,
    pub source: String,
    pub notes: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PlatformRef {
    pub id: String,
    pub name: String,
}

impl From<&Platform> for PlatformRef {
    fn from(platform: &Platform) -> Self {
        Self { id: platform.id.clone(), name: platform.name.clone() }
    }
}

/// A proxy the reader's library gave them. Never derived from an identity provider's id.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase", rename_all_fields = "camelCase")]
pub enum AccessOverride {
    Ezproxy { login_url: String },
    Openathens { domain: String },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum RouteKind {
    Proxy,
    Saml,
    Direct,
}

/// One way to open the article.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Route {
    pub kind: RouteKind,
    /// The address to open. With `login_url`, the article itself, to open after signing in.
    pub url: String,
    pub label: String,
    /// How the route is known. Never a claim that this reader has access.
    pub evidence: String,
    /// A sign-in that cannot return to the article: open this first, then `url`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub login_url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Routes {
    /// The address the routes are for: the one given, or where its DOI points first.
    pub target: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub platform: Option<PlatformRef>,
    /// The article's PDF itself, where the site's addresses give it (`Transport::direct_pdf`): a
    /// candidate to try before the page, not a claim that it opens.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pdf: Option<String>,
    pub routes: Vec<Route>,
    /// Why a route is missing or limited, in words for the reader.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub notes: Vec<String>,
}
