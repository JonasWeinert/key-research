//! Institutional sign-in addresses: the publisher's own start of a SAML sign-in that
//! returns to the article, and the reader's saved proxy.
use crate::{
    AccessOverride, Endpoint, Platform, Request, Transport, json,
    institution::valid_entity,
    registry::{CAMBRIDGE_LOGIN, EBSCO_LOGIN, OUP_LOGIN, OVID_LOGIN, platform_for},
    urls::{query_url, safe_url},
};
use serde::Deserialize;
use std::sync::OnceLock;

#[derive(Deserialize)]
struct AuthCheck {
    platform: String,
    idp: String,
    date: String,
    outcome: String,
    detail: String,
}

/// Dated sample evidence, never a claim about the current user's entitlement.
pub fn sample_evidence(platform: &str, idp: &str) -> String {
    static CHECKS: OnceLock<Vec<AuthCheck>> = OnceLock::new();
    let checks = CHECKS.get_or_init(|| serde_json::from_str(include_str!("../data/auth-checks.json")).expect("validated authentication checks"));
    checks
        .iter()
        .find(|c| c.platform == platform && c.idp == idp)
        .map(|c| format!("Sample check {}: {}. {} Sample results do not establish access to every resource.", c.date, c.outcome, c.detail))
        .unwrap_or_else(|| "Not checked for this institution. Sample results do not establish access to every resource.".into())
}

/// Sample outcomes a reader should be told about before trying the route.
const TROUBLE: &[&str] = &["publisher-error", "institution-not-routed", "interactive-challenge", "resource-access-denied", "terms-required"];

/// The publisher's sign-in address for `idp` that returns to `target`, for platforms whose
/// address can be built without asking anyone.
pub fn direct_route(target: &str, idp: &str) -> Option<String> {
    if !valid_entity(idp) {
        return None;
    }
    let p = platform_for(target)?;
    let u = safe_url(target)?;
    let rel = format!("{}{}", u.path(), u.query().map(|s| format!("?{s}")).unwrap_or_default());
    let t = if p.relative { rel.as_str() } else { target };
    match p.auth.as_str() {
        "template" => {
            let mut pairs = vec![(p.entity_param.as_str(), idp), (p.target_param.as_str(), t)];
            if p.id == "iop" {
                pairs.push(("origin", "deeplink"));
            }
            Some(query_url(&p.endpoint, &pairs))
        }
        "jstor" => Some(query_url(&p.endpoint, &[("entityID", idp), ("site", "jstor"), ("dest", target)])),
        "cambridge" => {
            // Follow the article's SeamlessAccess return bridge: the SP must
            // deliver the session to Core before Core opens the resource.
            let core = query_url("https://www.cambridge.org/core/shibboleth/seamless-access", &[("ref", &rel)]);
            let receiver = query_url("https://shibboleth.cambridge.org/CJOShibb2/index", &[("app", &core)]);
            Some(query_url(CAMBRIDGE_LOGIN, &[("entityID", idp), ("target", &receiver)]))
        }
        "apa" => Some(query_url(&p.endpoint, &[("identifier", "https://connect.openathens.net"), ("ERIGHTS_TARGET", target), ("entityID", idp), ("oafollow", "false")])),
        "oup" => {
            // Sigma requires its own /shib return bridge, not a direct article target.
            let dest = query_url("https://academic.oup.com/SHIBBOLETH", &[("dest", &rel)]);
            let inner = query_url("https://oup-sp.sams-sigma.com/shib", &[("dest", &dest)]);
            Some(query_url(OUP_LOGIN, &[("entityID", idp), ("target", &inner)]))
        }
        "ebsco" => {
            let inner = query_url("https://shibboleth.ebscohost.com/ShibAgent.aspx", &[("shib_returl", target), ("IdpId", idp)]);
            Some(query_url(EBSCO_LOGIN, &[("SAMLDS", "1"), ("entityID", idp), ("target", &inner), ("providerID", "http://shibboleth.ebscohost.com")]))
        }
        _ => None,
    }
}

// Generated IdP routes must preserve the requested target. A catalogue response
// is evidence of construction, not proof that the SP accepts this IdP/session.
pub fn choose_wugen(v: &serde_json::Value, target: &str) -> Option<String> {
    let mut urls = v.as_array()?.iter().collect::<Vec<_>>();
    urls.sort_by_key(|v| std::cmp::Reverse(v["strength"].as_i64().unwrap_or(0)));
    urls.into_iter()
        .filter_map(|v| v["url"].as_str())
        .find(|s| {
            safe_url(s).is_some_and(|u| {
                u.scheme() == "https"
                    // This WUGEN recipe rejected resource targets even when correctly
                    // encoded. Retain the IdP fallback until a valid SP bridge is known.
                    && !(u.host_str() == Some("shibboleth-sp.prod.proquest.com") && u.path() == "/Shibboleth.sso/DS")
                    && u.query_pairs().any(|(k, v)| ["target", "dest", "returnUrl", "targetUrl", "url", "appReturnURL", "ERIGHTS_TARGET"].contains(&k.as_ref()) && v == target)
            })
        })
        .map(str::to_owned)
}

/// Asks the UK federation's generator for the sign-in addresses of one identity provider
/// at one service provider.
pub fn wugen(transport: &dyn Transport, idp: &str, sp: &str, target: &str) -> Result<serde_json::Value, String> {
    let body = serde_json::json!({ "IDPEntityId": idp, "SPEntityId": sp, "targetURL": target });
    json(transport, &Request { endpoint: Endpoint::Wugen, path: String::new(), query: Vec::new(), body: Some(body.to_string().into_bytes()) })
        .map_err(|e| format!("Federation generator: {e}"))
}

/// What a platform offers an institution's reader for one article.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct SignIn {
    /// A sign-in address that returns to the article.
    pub url: Option<String>,
    /// A sign-in that cannot return to the article: sign in there, then open the article.
    pub login_url: Option<String>,
    pub evidence: String,
    pub note: Option<String>,
}

/// The institutional sign-in for `target` at its platform. Only platforms whose address
/// the federation generates (`wugen`) are asked over the network.
pub fn sign_in(transport: &dyn Transport, p: &Platform, target: &str, idp: &str) -> SignIn {
    if safe_url(target).is_none() || !valid_entity(idp) {
        return SignIn::default();
    }
    let mut out = SignIn::default();
    if let Some(url) = direct_route(target, idp) {
        out.url = Some(url);
        out.evidence = p.evidence.clone();
    } else if p.auth == "reaxys" {
        out.login_url = Some(query_url(&p.endpoint, &[("entityID", idp), ("appReturnURL", "https://www.reaxys.com/services/oauth/shibboleth-sso")]));
        out.evidence = p.evidence.clone();
        out.note = Some("Sign in to Reaxys first, then open the resource. Its documented SSO callback does not establish arbitrary resource return.".into());
    } else if p.auth == "ovid" {
        out.login_url = Some(query_url(OVID_LOGIN, &[("idpselect", idp), ("entityID", idp), ("T", "JS"), ("CSC", "y"), ("PAGE", "dblist"), ("NEW", "")]));
        out.evidence = p.evidence.clone();
        out.note = Some("Sign in to Ovid first, then open the resource. This login syntax does not preserve a PDF deep link.".into());
    } else if p.auth == "wugen" && !p.sp.is_empty() {
        match wugen(transport, idp, &p.sp, target) {
            Ok(v) => match choose_wugen(&v, target) {
                Some(url) => {
                    if url.contains("/Unsolicited/SSO") {
                        out.note = Some("This route starts at your institution. Publisher acceptance and return to this resource remain unverified.".into());
                    }
                    out.url = Some(url);
                    out.evidence = "federation-generated (not login-tested)".into();
                }
                None => {
                    out.note = Some("Federation data did not yield a route preserving this target.".into());
                    return out;
                }
            },
            Err(e) => {
                out.note = Some(format!("Federation route unavailable: {e}"));
                return out;
            }
        }
    } else {
        out.note = Some(if p.notes.is_empty() { "Use the publisher's institutional login if access is required.".to_string() } else { p.notes.clone() });
        return out;
    }
    let sample = sample_evidence(&p.id, idp);
    if TROUBLE.iter().any(|status| sample.contains(status)) {
        out.note = Some(match out.note.take() {
            Some(note) => format!("{note} {sample}"),
            None => sample.clone(),
        });
    }
    out.evidence = format!("{}; {}", out.evidence, sample);
    out
}

/// Institution-provided values only; never derive proxy/customer IDs from SAML IDs.
pub fn configured_route(target: &str, config: &AccessOverride) -> Result<String, String> {
    safe_url(target).ok_or("Invalid resource target")?;
    match config {
        AccessOverride::Ezproxy { login_url } => {
            let mut u = safe_url(login_url).filter(|u| u.scheme() == "https").ok_or("EZproxy login URL must use HTTPS")?;
            let pairs = u.query_pairs().filter(|(k, _)| k != "url").map(|(k, v)| (k.into_owned(), v.into_owned())).collect::<Vec<_>>();
            u.set_query(None);
            u.set_fragment(None);
            for (k, v) in pairs {
                u.query_pairs_mut().append_pair(&k, &v);
            }
            u.query_pairs_mut().append_pair("url", target);
            Ok(u.into())
        }
        AccessOverride::Openathens { domain } => {
            if domain.is_empty() || domain.len() > 253 || !domain.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-') {
                return Err("Enter the configured OpenAthens customer domain".into());
            }
            Ok(query_url(&format!("https://go.openathens.net/redirector/{domain}"), &[("url", target)]))
        }
    }
}
