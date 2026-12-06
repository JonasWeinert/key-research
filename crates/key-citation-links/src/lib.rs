//! Public citation links (D1). Pure URL functions, shared fixtures with the static site. A kernel
//! crate: org.key.citations (key-cite, which re-exports it as `links`) and org.key.office (the
//! office host's key-office-kit) both build and read these links, neither through the other.
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use url::Url;

pub mod pieces;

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
    if u.scheme() != "https"
        || u.host_str().is_none()
        || !u.username().is_empty()
        || u.password().is_some()
        || u.path() != "/"
        || u.query().is_some()
        || u.fragment().is_some()
    {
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
        } else {
            bytes.push(s.as_bytes()[i]);
            i += 1;
        }
    }
    String::from_utf8(bytes).map_err(|_| "Invalid UTF-8".into())
}

fn valid(link: &CitationLink) -> Result<(), String> {
    if link.key_id.is_empty() || link.workspace_id.is_empty() || link.key_id.len() > 512 || link.workspace_id.len() > 512 {
        return Err("Citation needs bounded source and workspace ids".into());
    }
    if link.public_id.len() > 2048
        || !(link.public_id == "-"
            || ["doi:", "isbn:", "arxiv:", "pmid:", "pmcid:", "url:"].iter().any(|p| link.public_id.starts_with(p) && link.public_id.len() > p.len()))
    {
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
    if href.len() > 16000 {
        return Err("Citation URL too long".into());
    }
    let u = Url::parse(href).map_err(|_| "Invalid citation URL")?;
    if u.origin().ascii_serialization() != origin(host)? || !u.username().is_empty() || u.password().is_some() {
        return Err("Wrong citation origin".into());
    }
    let public_id = decode(u.path().strip_prefix("/r/").ok_or("Invalid citation path")?)?;
    let params: Vec<_> = u.query_pairs().collect();
    let get = |name: &str| -> Result<String, String> {
        let values: Vec<_> = params.iter().filter(|(k, _)| k == name).collect();
        if values.len() != 1 {
            return Err(format!("Citation needs one {name} parameter"));
        }
        Ok(values[0].1.to_string())
    };
    let m = get("m")?;
    if m.len() > MAX_METADATA_BYTES * 4 / 3 || !m.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
        return Err("Invalid metadata encoding".into());
    }
    let metadata =
        serde_json::from_slice(&URL_SAFE_NO_PAD.decode(m).map_err(|_| "Invalid metadata encoding")?).map_err(|_| "Invalid metadata JSON")?;
    let link = CitationLink { public_id, key_id: get("k")?, workspace_id: get("w")?, metadata };
    valid(&link)?;
    citation_items(&link, href)?;
    Ok(link)
}

/// The optional citation group is part of the wire envelope, never a different source.
pub fn citation_items(link: &CitationLink, href: &str) -> Result<Value, String> {
    let url = Url::parse(href).map_err(|_| "Invalid citation URL")?;
    let groups: Vec<_> = url.query_pairs().filter(|(k, _)| k == "cite").collect();
    if groups.is_empty() {
        return Ok(serde_json::json!([{"id":link.key_id}]));
    }
    if groups.len() != 1 {
        return Err("Citation needs at most one cite parameter".into());
    }
    let items: Value = serde_json::from_str(&groups[0].1).map_err(|_| "Invalid citation group")?;
    let list = items.as_array().filter(|a| !a.is_empty() && a.len() <= 64).ok_or("Invalid citation group")?;
    // One link per cited work: `n` names the works this link stands for, its source the first.
    if list[link_works(href, list.len())?[0]]["id"].as_str() != Some(&link.key_id) {
        return Err("Citation group does not match its source".into());
    }
    for item in list {
        if !item["id"].as_str().is_some_and(|s| !s.is_empty() && s.len() <= 512) {
            return Err("Invalid citation source".into());
        }
        for key in ["locator", "label", "prefix", "suffix"] {
            if !item[key].is_null() && !item[key].is_string() {
                return Err("Invalid citation locator".into());
            }
        }
        for key in ["suppressAuthor", "authorOnly", "narrative"] {
            if !item[key].is_null() && !item[key].is_boolean() {
                return Err("Invalid citation flag".into());
            }
        }
    }
    link_group(href)?;
    Ok(items)
}

/// The indexes of the works a link stands for (`n=0,2`), the one it opens first; default `[0]`.
pub fn link_works(href: &str, count: usize) -> Result<Vec<usize>, String> {
    let url = Url::parse(href).map_err(|_| "Invalid citation URL")?;
    let all: Vec<_> = url.query_pairs().filter(|(k, _)| k == "n").map(|(_, v)| v.into_owned()).collect();
    if all.len() > 1 {
        return Err("Citation needs at most one n parameter".into());
    }
    let Some(raw) = all.first() else { return Ok(vec![0]) };
    let mut out = Vec::new();
    for part in raw.split(',') {
        let i = (part.len() <= 2 && part.bytes().all(|b| b.is_ascii_digit()) && !part.is_empty())
            .then(|| part.parse::<usize>().ok())
            .flatten()
            .filter(|i| *i < count && !out.contains(i))
            .ok_or("Invalid citation work index")?;
        out.push(i);
    }
    Ok(out)
}

/// The citation a link belongs to (`g`), when a citation has one link per work.
pub fn link_group(href: &str) -> Result<Option<String>, String> {
    let url = Url::parse(href).map_err(|_| "Invalid citation URL")?;
    let all: Vec<_> = url.query_pairs().filter(|(k, _)| k == "g").map(|(_, v)| v.into_owned()).collect();
    if all.len() > 1 {
        return Err("Citation needs at most one g parameter".into());
    }
    match all.into_iter().next() {
        Some(g) if !pieces::valid_group(&g) => Err("Invalid citation group id".into()),
        g => Ok(g),
    }
}

pub fn deep_link(link: &CitationLink) -> Result<String, String> {
    valid(link)?;
    // Metadata travels too, so a workspace without the source can offer the same work.
    let href = build(&default_origin(), link)?;
    Ok(href.replacen(&format!("{}/r/", default_origin()), "key://cite/", 1))
}

/// Only the public CSL subset. Byte limits preserve Unicode, never split a UTF-8 character.
pub fn compact_metadata(csl: &Value) -> Value {
    use serde_json::{Map, json};
    let shorten = |s: &str, limit: usize| -> String {
        let mut end = s.len().min(limit);
        while !s.is_char_boundary(end) {
            end -= 1;
        }
        s[..end].to_string()
    };
    let mut out = Map::new();
    for (key, limit) in
        [("type", 60), ("title", 480), ("container-title", 200), ("volume", 32), ("issue", 32), ("page", 64), ("publisher", 160), ("URL", 300)]
    {
        if let Some(s) = csl[key].as_str().map(str::trim).filter(|s| !s.is_empty()) {
            if key == "URL" && (!safe_web_url(s) || s.len() > limit) {
                continue;
            }
            out.insert(key.into(), json!(shorten(s, limit)));
        }
    }
    if let Some(names) = csl["author"].as_array() {
        let names: Vec<Value> = names
            .iter()
            .take(6)
            .filter_map(|name| {
                let mut out = Map::new();
                for (key, limit) in [("family", 80), ("given", 60)] {
                    let value = name[key].as_str().or_else(|| if key == "family" { name["literal"].as_str() } else { None });
                    if let Some(s) = value.map(str::trim).filter(|s| !s.is_empty()) {
                        out.insert(key.into(), json!(shorten(s, limit)));
                    }
                }
                (!out.is_empty()).then_some(Value::Object(out))
            })
            .collect();
        if !names.is_empty() {
            out.insert("author".into(), json!(names));
        }
    }
    if let Some(year) = csl["issued"]["date-parts"][0][0].as_i64().filter(|y| (-9999..=9999).contains(y) && *y != 0) {
        out.insert("issued".into(), json!({"date-parts": [[year]]}));
    }
    while serde_json::to_vec(&out).expect("JSON").len() > MAX_METADATA_BYTES {
        if let Some(names) = out.get_mut("author").and_then(Value::as_array_mut).filter(|a| a.len() > 1) {
            names.pop();
            continue;
        }
        let key = out.iter().filter_map(|(k, v)| v.as_str().map(|s| (k.clone(), s.len()))).max_by_key(|(_, n)| *n).map(|(k, _)| k);
        let Some(key) = key else { break };
        let s = out[&key].as_str().expect("string");
        let value = shorten(s, s.len() / 2);
        out.insert(key, json!(value));
    }
    Value::Object(out)
}

/// Identifier preference is stable; identifiers never come from opaque Key IDs.
pub fn public_id(csl: &Value) -> String {
    for (key, prefix) in [("DOI", "doi"), ("ISBN", "isbn"), ("arxivId", "arxiv"), ("PMID", "pmid"), ("PMCID", "pmcid")] {
        if let Some(s) = csl[key].as_str().map(str::trim).filter(|s| !s.is_empty() && s.len() <= 1800) {
            let s = if prefix == "doi" { s.strip_prefix("https://doi.org/").or_else(|| s.strip_prefix("doi:")).unwrap_or(s) } else { s };
            return format!("{prefix}:{s}");
        }
    }
    if let Some(s) = csl["number"].as_str().and_then(|s| s.strip_prefix("arXiv:")) {
        return format!("arxiv:{s}");
    }
    if let Some(s) = csl["URL"].as_str().filter(|s| s.len() <= 1800 && safe_web_url(s)) {
        return format!("url:{s}");
    }
    "-".into()
}

/// Library-independent service for editors, exports, CLI and browser bridge. The caller
/// resolves the first work from the library (or embedded CSL data) before calling.
pub fn citation_href(host: &str, workspace: &str, csl: &Value, items: &Value) -> Result<String, String> {
    let list = items.as_array().filter(|a| !a.is_empty() && a.len() <= 64).ok_or("A citation needs 1 to 64 works")?;
    let id = list[0]["id"].as_str().filter(|s| !s.is_empty()).ok_or("Citation needs a source")?;
    let link = CitationLink { public_id: public_id(csl), key_id: id.into(), workspace_id: workspace.into(), metadata: compact_metadata(csl) };
    let href = format!("{}&cite={}", build(host, &link)?, encode(&serde_json::to_string(items).map_err(|e| e.to_string())?));
    if href.len() > 16000 {
        return Err("Citation URL too long".into());
    }
    citation_items(&link, &href)?;
    Ok(href)
}

/// The public link standing for the works `own` of a citation with one link per work (`csl` is the
/// first of them): `citation_href` with the citation's group and the link's works.
pub fn work_href(host: &str, workspace: &str, csl: &Value, items: &[Value], group: &str, own: &[usize]) -> Result<String, String> {
    let id = own.first().and_then(|i| items.get(*i)).and_then(|v| v["id"].as_str()).filter(|s| !s.is_empty()).ok_or("Citation needs a source")?;
    if items.is_empty() || items.len() > 64 {
        return Err("A citation needs 1 to 64 works".into());
    }
    let link = CitationLink { public_id: public_id(csl), key_id: id.into(), workspace_id: workspace.into(), metadata: compact_metadata(csl) };
    let href = format!("{}&{}", build(host, &link)?, pieces::group_query(items, group, own)?);
    if href.len() > 16000 {
        return Err("Citation URL too long".into());
    }
    citation_items(&link, &href)?;
    Ok(href)
}

/// App settings are read by the caller; there is one default in shared/config.json.
pub fn configured_origin(settings: &Value) -> Result<String, String> {
    origin(settings["citationHost"].as_str().filter(|s| !s.is_empty()).unwrap_or(&default_origin()))
}

/// Deep links may omit metadata (older external callers); the public page includes it.
pub fn parse_deep_link(href: &str) -> Result<CitationLink, String> {
    let u = Url::parse(href).map_err(|_| "Invalid citation deep link")?;
    if u.scheme() != "key" || u.host_str() != Some("cite") || !u.username().is_empty() || u.password().is_some() || u.port().is_some() {
        return Err("Invalid citation deep link".into());
    }
    let mut public = format!("{}/r/{}?{}", default_origin(), u.path().strip_prefix('/').unwrap_or(u.path()), u.query().unwrap_or(""));
    if !u.query_pairs().any(|(k, _)| k == "m") {
        public.push_str("&m=e30");
    }
    parse(&default_origin(), &public)
}

/// Plan opening without leaking source IDs across workspaces or writing anything. The
/// supplied lookup is called only for the named workspace; adding remains an explicit intent.
pub fn resolve(link: &CitationLink, workspace: &str, has_source: impl FnOnce(&str) -> Result<bool, String>) -> Result<Value, String> {
    use serde_json::json;
    let source_id = if link.workspace_id == workspace && has_source(&link.key_id)? { Some(link.key_id.as_str()) } else { None };
    let mut csl = compact_metadata(&link.metadata);
    // Reuse the source move's CSL importer, adding only validated public fields.
    if let Some((kind, id)) = link.public_id.split_once(':') {
        let key = match kind {
            "doi" => Some("DOI"),
            "isbn" => Some("ISBN"),
            "pmid" => Some("PMID"),
            "pmcid" => Some("PMCID"),
            _ => None,
        };
        if let Some(key) = key {
            csl[key] = json!(id);
        }
        if kind == "arxiv" {
            csl["number"] = json!(format!("arXiv:{id}"));
        }
        if kind == "url" && safe_web_url(id) {
            csl["URL"] = json!(id);
        }
    }
    let can_add = csl["title"].as_str().is_some_and(|s| !s.is_empty()) || link.public_id != "-";
    let title = csl["title"]
        .as_str()
        .filter(|s| !s.is_empty())
        .unwrap_or(if link.public_id == "-" { "Untitled reference" } else { &link.public_id })
        .to_string();
    let mut candidate = json!({"csl":csl,"title":title});
    if let Some(id) = link.public_id.strip_prefix("arxiv:") {
        candidate["arxivId"] = json!(id);
    }
    Ok(
        json!({"sourceId":source_id,"sourceWorkspaceId":link.workspace_id,"publicId":link.public_id,"title":title,"candidate":candidate,"canAdd":can_add}),
    )
}

/// Preserve the source position when a citation comes back from its public page.
pub fn citation_anchor(href: &str) -> Option<String> {
    let u = Url::parse(href).ok()?;
    if let Some(fragment) = u.fragment().filter(|s| !s.is_empty() && s.len() <= 2048) {
        return decode(fragment).ok();
    }
    let group = u.query_pairs().find(|(k, _)| k == "cite")?.1;
    let items: Value = serde_json::from_str(&group).ok()?;
    let item = items.as_array()?.first()?;
    if item["label"].as_str().is_some_and(|s| s != "page") {
        return None;
    }
    let digits: String = item["locator"].as_str()?.trim().chars().take_while(char::is_ascii_digit).collect();
    let page = digits.parse::<u32>().ok()?.checked_sub(1)?;
    Some(format!("page:{page}"))
}

fn safe_web_url(s: &str) -> bool {
    Url::parse(s).is_ok_and(|u| matches!(u.scheme(), "http" | "https") && u.host_str().is_some() && u.username().is_empty() && u.password().is_none())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn metadata_budget_and_identifiers() {
        use serde_json::json;
        let csl = json!({"DOI":"10.1000/x", "ISBN":"123", "arxivId":"2401.12345", "PMID":"12", "URL":"https://example.org", "title":"🧪".repeat(1000), "container-title":"x".repeat(400), "publisher":"y".repeat(400), "abstract":"private", "author": vec![json!({"family":"李".repeat(100),"given":"明".repeat(100) }); 100], "issued":{"date-parts":[[2026,11,30]]}});
        let m = compact_metadata(&csl);
        assert!(serde_json::to_vec(&m).unwrap().len() <= MAX_METADATA_BYTES);
        assert!(m.get("abstract").is_none());
        assert_eq!(m["issued"], json!({"date-parts":[[2026]]}));
        assert_eq!(public_id(&csl), "doi:10.1000/x");
        for (field, expected) in
            [("ISBN", "isbn:123"), ("arxivId", "arxiv:2401.12345"), ("PMID", "pmid:12"), ("PMCID", "pmcid:PMC1"), ("URL", "url:https://example.org")]
        {
            let v = json!({field:expected.split_once(':').unwrap().1});
            assert_eq!(public_id(&v), expected);
        }
        assert_eq!(public_id(&json!({"URL":"javascript:alert(1)"})), "-");
    }
    #[test]
    fn citation_service() {
        use serde_json::json;
        let host = configured_origin(&json!({"citationHost":"https://citations.example"})).unwrap();
        let items = json!([{"id":"s1","locator":"12"},{"id":"s2","prefix":"see"}]);
        let href = citation_href(&host, "workspace", &json!({"DOI":"10.1000/x","title":"Hello","abstract":"private"}), &items).unwrap();
        let parsed = parse(&host, &href).unwrap();
        assert_eq!(parsed.public_id, "doi:10.1000/x");
        assert_eq!(parsed.metadata, json!({"title":"Hello"}));
        let u = Url::parse(&href).unwrap();
        assert_eq!(u.query_pairs().find(|(k, _)| k == "cite").unwrap().1, serde_json::to_string(&items).unwrap());
        assert!(citation_href(&host, "workspace", &json!({}), &json!([])).is_err());
        assert!(configured_origin(&json!({"citationHost":"javascript:x"})).is_err());
        assert!(parse(&host, &(href.clone() + "&cite=%5B%5D")).is_err());
        assert!(parse(&host, &href.replace("?k=s1", "?k=wrong")).is_err());
        assert!(compact_metadata(&json!({"URL":"https://example.org/".to_string()+&"x".repeat(400)})).get("URL").is_none());
    }
    #[test]
    fn citation_deep_links() {
        use serde_json::json;
        let link = parse_deep_link("key://cite/doi%3A10.1000%2Fx?k=s1&w=original").unwrap();
        assert_eq!(link.metadata, json!({}));
        let local = resolve(&link, "original", |id| Ok(id == "s1")).unwrap();
        assert_eq!(local["sourceId"], "s1");
        let missing = resolve(&link, "original", |_| Ok(false)).unwrap();
        assert_eq!(missing["candidate"]["csl"]["DOI"], "10.1000/x");
        let other = resolve(&link, "another", |_| panic!("must not look up another workspace's opaque id")).unwrap();
        assert!(other["sourceId"].is_null());
        assert_eq!(other["canAdd"], true);
        for bad in ["https://cite/s?k=a&w=b", "key://source/a", "key://cite/doi%ZZ?k=a&w=b", "key://cite/-?k=a&w=b&w=c"] {
            assert!(parse_deep_link(bad).is_err(), "{bad}");
        }
        let blank = parse_deep_link("key://cite/-?k=a&w=b").unwrap();
        assert_eq!(resolve(&blank, "b", |_| Ok(false)).unwrap()["canAdd"], false);
        assert_eq!(citation_anchor("key://cite/-?k=a&w=b#highlight%3Ah1").as_deref(), Some("highlight:h1"));
        assert_eq!(
            citation_anchor("key://cite/-?k=a&w=b&cite=%5B%7B%22id%22%3A%22a%22%2C%22locator%22%3A%2212-14%22%7D%5D").as_deref(),
            Some("page:11")
        );
        let hostile = CitationLink { metadata: json!({"title":"Work","URL":"file:///private","abstract":"secret"}), ..link };
        let out = resolve(&hostile, "another", |_| Ok(false)).unwrap();
        assert!(out["candidate"]["csl"].get("URL").is_none());
        assert!(out["candidate"]["csl"].get("abstract").is_none());
    }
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
        // One link per work: the site and Key read `g` and `n` the same way.
        let groups: Value = serde_json::from_str(include_str!("../../../sites/cite/shared/group-fixtures.json")).unwrap();
        for f in groups.as_array().unwrap() {
            let (host, href) = (f["origin"].as_str().unwrap(), f["href"].as_str().unwrap());
            let link: CitationLink = serde_json::from_value(f["link"].clone()).unwrap();
            assert_eq!(parse(host, href).unwrap(), link);
            assert_eq!(citation_items(&link, href).unwrap(), f["items"]);
            assert_eq!(serde_json::json!(link_works(href, 2).unwrap()), f["works"]);
            assert_eq!(link_group(href).unwrap().as_deref(), f["group"].as_str());
            let items: Vec<Value> = serde_json::from_value(f["items"].clone()).unwrap();
            assert_eq!(work_href(host, &link.workspace_id, &serde_json::json!({"DOI":"10.1000/x","title":"A reference","type":"article-journal"}), &items, "g1", &[1]).unwrap(), href);
            for bad in f["rejects"].as_array().unwrap() {
                assert!(parse(host, bad.as_str().unwrap()).is_err(), "{bad}");
            }
        }
        assert!(origin("https://user@example.org").is_err());
        assert!(origin("http://example.org").is_err());
        assert!(origin("https://example.org/path").is_err());
    }
}
