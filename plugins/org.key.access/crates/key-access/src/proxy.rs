//! Library proxies by identity provider (data/institution-proxies.json).
use crate::{Route, RouteKind, urls::safe_url};
use serde::Deserialize;
use std::sync::OnceLock;

#[derive(Deserialize)]
struct Mapping {
    entity_id: String,
    libkey_id: String,
    name: String,
    template: String,
    encoding: String,
    observed_at: String,
}

fn mappings() -> &'static Vec<Mapping> {
    static DATA: OnceLock<Vec<Mapping>> = OnceLock::new();
    DATA.get_or_init(|| serde_json::from_str(include_str!("../data/institution-proxies.json")).expect("exported proxy registry"))
}

fn route(m: &Mapping, target: &str) -> Option<String> {
    safe_url(target)?;
    // Preserve the observed syntax. EZproxy `url=` can require a literal
    // scheme; fully encoding it sends some installations to the database menu.
    let value = match m.encoding.as_str() {
        "raw" => target.to_owned(),
        "percent_encoded" => url::form_urlencoded::byte_serialize(target.as_bytes()).collect(),
        _ => return None,
    };
    let out = m.template.replace("{target_url}", &value);
    safe_url(&out).filter(|u| u.scheme() == "https")?;
    Some(out)
}

/// The registry's proxy routes to `target` for an institution, none for one it does not know.
pub fn registry_routes(target: &str, entity_id: &str) -> Vec<Route> {
    mappings()
        .iter()
        .filter(|m| m.entity_id == entity_id)
        .filter_map(|m| {
            Some(Route {
                kind: RouteKind::Proxy,
                url: route(m, target)?,
                label: format!("Library proxy · {}", m.name),
                evidence: format!("LibKey {} route observed {}; reusable template inferred, access to this article unverified", m.libkey_id, m.observed_at),
                login_url: None,
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encoded_proxy_preserves_nested_query_and_fragment() {
        let m = Mapping { entity_id: "test".into(), libkey_id: "test".into(), name: "test".into(), template: "https://proxy.example/login?qurl={target_url}".into(), encoding: "percent_encoded".into(), observed_at: "".into() };
        let target = "https://publisher.example/p.pdf?x=one&y=two#page=2";
        let u = url::Url::parse(&route(&m, target).unwrap()).unwrap();
        assert_eq!(u.query_pairs().find(|(k, _)| k == "qurl").unwrap().1, target);
    }

    #[test]
    fn every_mapping_builds_an_https_route_and_none_for_other_schemes() {
        for m in mappings() {
            assert!(route(m, "https://www.tandfonline.com/doi/pdf/10.1080/x?a=1").is_some(), "{}", m.name);
            assert!(route(m, "file:///etc/passwd").is_none());
        }
    }
}
