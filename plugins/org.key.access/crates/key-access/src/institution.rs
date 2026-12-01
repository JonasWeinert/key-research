//! Institution search (SeamlessAccess' identity provider list).
use crate::{Endpoint, Institution, Request, Transport, json, urls::safe_url};
use serde_json::Value;
use std::collections::BTreeMap;

/// The sign-in-capable, visible identity providers of a SeamlessAccess answer, named in
/// `locale` where the provider has that name. Hidden and test providers are left out.
pub fn parse(v: &Value, locale: &str) -> Vec<Institution> {
    v.as_array()
        .into_iter()
        .flatten()
        .filter_map(|x| {
            if x["type"] != "idp" || x["auth"] != "saml" || x["hidden"] == true || x["hidden"] == "true" {
                return None;
            }
            if x["entity_category"].as_array().is_some_and(|a| a.iter().any(|v| v.as_str().is_some_and(|s| s.ends_with("/hide-from-discovery")))) {
                return None;
            }
            let id = x["entityID"].as_str().or(x["entity_id"].as_str())?;
            if !valid_entity(id) {
                return None;
            }
            let names: BTreeMap<String, String> = serde_json::from_value(x["title_langs"].clone()).unwrap_or_default();
            let name = names
                .get(locale)
                .or_else(|| names.get(locale.split('-').next().unwrap_or("en")))
                .or_else(|| names.get("en"))
                .cloned()
                .or_else(|| x["title"].as_str().map(str::to_owned))
                .unwrap_or_else(|| id.into());
            if name.to_lowercase().contains("do not use") {
                return None;
            }
            Some(Institution {
                entity_id: id.into(),
                name,
                logo: x["entity_icon_url"]["url"].as_str().and_then(safe_url).map(Into::into),
                domain: x["domain"].as_str().map(str::trim).filter(|d| !d.is_empty()).map(str::to_owned),
            })
        })
        .collect()
}

/// An identity provider's id: an http(s) address or a URN, without spaces.
pub fn valid_entity(id: &str) -> bool {
    !id.is_empty() && id.len() < 2048 && !id.chars().any(|c| c.is_control() || c.is_whitespace()) && (safe_url(id).is_some() || id.starts_with("urn:") && id.len() > 4)
}

/// Institutions matching `query` (two characters at least), those whose name starts with
/// it first. `locale` (e.g. "de-DE") picks the name's language where there is one.
pub fn search_institutions(transport: &dyn Transport, query: &str, locale: &str) -> Result<Vec<Institution>, String> {
    let q = query.trim();
    if q.chars().count() < 2 {
        return Ok(Vec::new());
    }
    if q.len() > 200 {
        return Err("Search query is too long".into());
    }
    let answer = json(transport, &Request { endpoint: Endpoint::SeamlessAccess, path: String::new(), query: vec![("q".into(), q.into())], body: None })
        .map_err(|e| format!("Institution search failed: {e}"))?;
    let mut institutions = parse(&answer, locale);
    let needle = q.to_lowercase();
    institutions.sort_by_key(|i| !i.name.to_lowercase().starts_with(&needle));
    Ok(institutions)
}
