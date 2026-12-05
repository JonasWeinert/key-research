//! The ordered ways to open one article.
use crate::{AccessOverride, Institution, PlatformRef, Route, RouteKind, Routes, Transport, auth, doi, proxy, registry::platform_for, urls::{https, safe_url}};

fn direct(target: &str) -> Route {
    Route { kind: RouteKind::Direct, url: target.into(), label: "Direct publisher / repository link".into(), evidence: "No sign-in; access depends on the network you are on.".into(), login_url: None }
}

/// The ways to reach `target_url`, best first: the reader's saved proxy, the registry's
/// proxy for their institution, the publisher's institutional sign-in, the plain address.
///
/// A doi.org link is first replaced by where its DOI points (one request to doi.org, never
/// to the publisher); when that fails the answer is the link itself, direct only. An
/// address that is not http(s) gets no route at all.
pub fn routes(transport: &dyn Transport, target_url: &str, institution: Option<&Institution>, saved_proxy: Option<&AccessOverride>) -> Routes {
    let given = target_url.trim();
    if safe_url(given).is_none() {
        return Routes { target: given.into(), notes: vec!["Only http and https addresses can be routed.".into()], ..Default::default() };
    }
    let target = match doi::doi_path(given) {
        Some(path) => match doi::first_hop(transport, &path) {
            Ok(hop) => hop,
            Err(e) => return Routes { target: given.into(), platform: None, pdf: None, routes: vec![direct(given)], notes: vec![format!("Couldn't find where this DOI points: {e}")] },
        },
        None => given.to_string(),
    };
    let target = https(&target);
    let target = target.as_str();
    let platform = platform_for(target);
    let mut out = Routes { target: target.into(), platform: platform.map(PlatformRef::from), pdf: transport.direct_pdf(target), ..Default::default() };

    if let Some(saved) = saved_proxy {
        match auth::configured_route(target, saved) {
            Ok(url) => out.routes.push(Route {
                kind: RouteKind::Proxy,
                url,
                label: match saved {
                    AccessOverride::Ezproxy { .. } => "Library proxy (saved)".into(),
                    AccessOverride::Openathens { .. } => "OpenAthens (saved)".into(),
                },
                evidence: "Saved in Settings; access to this article unverified.".into(),
                login_url: None,
            }),
            Err(e) => out.notes.push(format!("Saved proxy not used: {e}")),
        }
    }
    if let Some(institution) = institution {
        for route in proxy::registry_routes(target, &institution.entity_id) {
            if !out.routes.iter().any(|r| r.url == route.url) {
                out.routes.push(route);
            }
        }
        match platform {
            Some(p) => {
                let sign_in = auth::sign_in(transport, p, target, &institution.entity_id);
                if let Some(url) = sign_in.url {
                    out.routes.push(Route { kind: RouteKind::Saml, url, label: "Institutional sign-in (SAML)".into(), evidence: sign_in.evidence, login_url: None });
                } else if let Some(login) = sign_in.login_url {
                    out.routes.push(Route { kind: RouteKind::Saml, url: target.into(), label: "Institutional sign-in (SAML), then open article".into(), evidence: sign_in.evidence, login_url: Some(login) });
                }
                out.notes.extend(sign_in.note);
            }
            None => out.notes.push("No institutional route registered for this host.".into()),
        }
    }
    out.routes.push(direct(target));
    out
}
