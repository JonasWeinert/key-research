//! The platforms Key knows an institutional sign-in for.
use crate::{Platform, urls::safe_url};
use std::{collections::BTreeSet, sync::OnceLock};

pub fn platforms() -> &'static [Platform] {
    static REGISTRY: OnceLock<Vec<Platform>> = OnceLock::new();
    REGISTRY.get_or_init(|| serde_json::from_str(include_str!("../data/publishers.json")).expect("validated registry"))
}

/// The platform serving this address: its host is one of the platform's, or below one.
pub fn platform_for(url: &str) -> Option<&'static Platform> {
    let u = safe_url(url)?;
    let host = u.host_str()?;
    platforms().iter().find(|p| p.hosts.iter().any(|h| host == h || host.ends_with(&format!(".{h}"))))
}

/// A known platform's address over https.
pub fn canonical_url(value: &str) -> Option<String> {
    let mut u = safe_url(value)?;
    if platform_for(value).is_some() && u.scheme() == "http" {
        u.set_scheme("https").ok()?;
    }
    Some(u.into())
}

/// Sign-in addresses that are not a record's `endpoint` (see auth.rs).
pub(crate) const OUP_LOGIN: &str = "https://oup-sp.sams-sigma.com/Shibboleth.sso/Login";
pub(crate) const CAMBRIDGE_LOGIN: &str = "https://shibboleth.cambridge.org/Shibboleth.sso/discovery";
pub(crate) const EBSCO_LOGIN: &str = "https://shibboleth.ebscohost.com/Shibboleth.sso/Login";
pub(crate) const OVID_LOGIN: &str = "https://openathens.ovid.com/secure-ssl/home.oa";

/// Every platform's institutional sign-in address (no query), distinct; the host is
/// lower-case, the path as the platform spells it.
/// Federation-generated routes (auth `wugen`) start at addresses known only when asked.
pub fn sign_in_endpoints() -> Vec<String> {
    let mut all = BTreeSet::new();
    for p in platforms() {
        let fixed = match p.auth.as_str() {
            "oup" => OUP_LOGIN,
            "cambridge" => CAMBRIDGE_LOGIN,
            "ebsco" => EBSCO_LOGIN,
            "ovid" => OVID_LOGIN,
            "none" | "wugen" => "",
            _ => p.endpoint.as_str(),
        };
        if let Some(mut u) = safe_url(fixed) {
            u.set_query(None);
            u.set_fragment(None);
            all.insert(u.to_string());
        }
    }
    all.into_iter().collect()
}

/// The hosts of those addresses. A saved library proxy must never be applied to them.
pub fn sign_in_hosts() -> Vec<String> {
    let hosts: BTreeSet<String> = sign_in_endpoints().iter().filter_map(|e| safe_url(e)?.host_str().map(str::to_lowercase)).collect();
    hosts.into_iter().collect()
}
