//! Public citation links (D1). Pure URL functions, shared fixtures with the static site.
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use url::Url;

pub const MAX_METADATA_BYTES: usize = 1536;
const CONFIG: &str = include_str!("../../../sites/cite/shared/config.json");

pub fn default_origin() -> String {
    serde_json::from_str::<Value>(CONFIG).expect("citation configuration")["origin"].as_str().expect("citation origin").into()
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CitationLink {
    pub public_id: String,
    pub key_id: String,
    pub workspace_id: String,
    pub metadata: Value,
}

pub fn origin(value: &str) -> Result<String, String> {
    let u = Url::parse(value).map_err(|_| "Invalid citation host")?;
    if u.scheme() != "https" || u.host_str().is_none() || !u.username().is_empty() || u.password().is_some()
        || u.path() != "/" || u.query().is_some() || u.fragment().is_some() {
        return Err("Citation host must be an HTTPS origin".into());
    }
    Ok(u.origin().ascii_serialization())
}

fn encode(s: &str) -> String {
    s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-._~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

fn decode(s: &str) -> Result<String, String> {
    let mut bytes = Vec::new();
    let mut i = 0;
    while i < s.len() {
        if s.as_bytes()[i] == b'%' {
            let h = s.get(i + 1..i + 3).ok_or("Invalid escape")?;
            bytes.push(u8::from_str_radix(h, 16).map_err(|_| "Invalid escape")?);
            i += 3;
        } else { bytes.push(s.as_bytes()[i]); i += 1; }
    }
    String::from_utf8(bytes).map_err(|_| "Invalid UTF-8".into())
}

fn valid(link: &CitationLink) -> Result<(), String> {
    if link.key_id.is_empty() || link.workspace_id.is_empty() || link.key_id.len() > 512 || link.workspace_id.len() > 512 {
        return Err("Citation needs bounded source and workspace ids".into());
    }
    if link.public_id.len() > 2048 || !(link.public_id == "-" || ["doi:", "isbn:", "arxiv:", "pmid:", "pmcid:", "url:"].iter().any(|p| link.public_id.starts_with(p) && link.public_id.len() > p.len())) {
        return Err("Invalid public identifier".into());
    }
    if !link.metadata.is_object() || serde_json::to_vec(&link.metadata).map_err(|e| e.to_string())?.len() > MAX_METADATA_BYTES {
        return Err("Invalid or oversized citation metadata".into());
    }
    Ok(())
}

pub fn build(host: &str, link: &CitationLink) -> Result<String, String> {
    valid(link)?;
    let m = URL_SAFE_NO_PAD.encode(serde_json::to_vec(&link.metadata).map_err(|e| e.to_string())?);
    Ok(format!("{}/r/{}?k={}&w={}&m={}", origin(host)?, encode(&link.public_id), encode(&link.key_id), encode(&link.workspace_id), m))
}

/// Accept only the configured origin. Does not interpret links on arbitrary websites as Key.
pub fn parse(host: &str, href: &str) -> Result<CitationLink, String> {
    if href.len() > 16000 { return Err("Citation URL too long".into()); }
    let u = Url::parse(href).map_err(|_| "Invalid citation URL")?;
    if u.origin().ascii_serialization() != origin(host)? || !u.username().is_empty() || u.password().is_some() {
        return Err("Wrong citation origin".into());
    }
    let public_id = decode(u.path().strip_prefix("/r/").ok_or("Invalid citation path")?)?;
    let params: Vec<_> = u.query_pairs().collect();
    let get = |name: &str| -> Result<String, String> {
        let values: Vec<_> = params.iter().filter(|(k, _)| k == name).collect();
        if values.len() != 1 { return Err(format!("Citation needs one {name} parameter")); }
        Ok(values[0].1.to_string())
    };
    let m = get("m")?;
    if m.len() > MAX_METADATA_BYTES * 4 / 3 || !m.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') { return Err("Invalid metadata encoding".into()); }
    let metadata = serde_json::from_slice(&URL_SAFE_NO_PAD.decode(m).map_err(|_| "Invalid metadata encoding")?).map_err(|_| "Invalid metadata JSON")?;
    let link = CitationLink { public_id, key_id: get("k")?, workspace_id: get("w")?, metadata };
    valid(&link)?;
    Ok(link)
}

pub fn deep_link(link: &CitationLink) -> Result<String, String> {
    valid(link)?;
    // Metadata travels too, so a workspace without the source can offer the same work.
    let href = build(&default_origin(), link)?;
    Ok(href.replacen(&format!("{}/r/", default_origin()), "key://cite/", 1))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn wire_fixtures() {
        let fixtures: Value = serde_json::from_str(include_str!("../../../sites/cite/shared/fixtures.json")).unwrap();
        for f in fixtures.as_array().unwrap() {
            let link: CitationLink = serde_json::from_value(f["link"].clone()).unwrap();
            let href = build(f["origin"].as_str().unwrap(), &link).unwrap();
            assert_eq!(href, f["href"].as_str().unwrap());
            assert_eq!(parse(f["origin"].as_str().unwrap(), &href).unwrap(), link);
            assert!(parse("https://wrong.example", &href).is_err());
            assert!(parse(f["origin"].as_str().unwrap(), &(href + "&k=duplicate")).is_err());
        }
        assert!(origin("https://user@example.org").is_err());
        assert!(origin("http://example.org").is_err());
        assert!(origin("https://example.org/path").is_err());
    }
}
