//! The `metadata.extractors` seam (plugins.md §5): site logic that is not Key's generic
//! reading runs in plugins (WASM, in `key-plugin-host`). The reading hands each matching
//! plugin a page snapshot (meta tags, JSON-LD, identifiers) and merges the fields it proposes
//! over its own. A workspace host reaches the plugin host through the socket main names in
//! `KEY_PLUGIN_HOST_SOCKET`; with no plugin host, pages read as before.
use super::{Builder, clean};
use crate::html_dom::{Dom, ROOT};
use serde_json::{Value, json};
use std::sync::{Arc, OnceLock, RwLock};

/// A provider of the seam: proposals (`{plugin, source, confidence, fields}`) for a snapshot.
pub trait PageExtractors: Send + Sync {
    fn extract(&self, snapshot: &Value) -> Vec<Value>;
}

fn seam() -> &'static RwLock<Option<Arc<dyn PageExtractors>>> {
    static SEAM: OnceLock<RwLock<Option<Arc<dyn PageExtractors>>>> = OnceLock::new();
    SEAM.get_or_init(|| RwLock::new(None))
}

/// Installs (or removes) the process's extractor provider.
pub fn set_extractors(provider: Option<Arc<dyn PageExtractors>>) {
    *seam().write().unwrap_or_else(std::sync::PoisonError::into_inner) = provider;
}

pub(super) fn current() -> Option<Arc<dyn PageExtractors>> {
    seam().read().unwrap_or_else(std::sync::PoisonError::into_inner).clone()
}

/// The page snapshot the plugin worlds take (`key:plugin/types.page-snapshot`), read from HTML.
pub fn snapshot(dom: &Dom, url: &str) -> Value {
    let (mut meta, mut json_ld, mut title) = (Vec::new(), Vec::new(), String::new());
    for id in dom.descendants(ROOT) {
        match dom.tag(id) {
            "title" if title.is_empty() => title = clean(&dom.text(id)),
            "meta" => {
                let name = dom.attr(id, "name").or_else(|| dom.attr(id, "property")).unwrap_or("");
                if !name.is_empty() && meta.len() < 2_000 {
                    meta.push(json!({"name": name.to_ascii_lowercase(), "content": clean(dom.attr(id, "content").unwrap_or(""))}));
                }
            }
            "script" if dom.attr(id, "type").is_some_and(|t| t.eq_ignore_ascii_case("application/ld+json")) && json_ld.len() < 64 => {
                json_ld.push(dom.text(id));
            }
            _ => {}
        }
    }
    json!({"url": url, "title": title, "meta": meta, "jsonLd": json_ld, "identifiers": []})
}

/// Merges proposals over the generic reading: a plugin's field outranks every built-in rule;
/// `null` withdraws a field; `authors` replaces the byline. Returns the withdrawn fields, which
/// stay withdrawn whatever later rules find.
pub(super) fn apply(b: &mut Builder, proposals: &[Value]) -> Vec<String> {
    let mut withdrawn = Vec::new();
    const RANK: u8 = 2;
    let mut proposals: Vec<&Value> = proposals.iter().collect();
    proposals.sort_by(|a, b| a["confidence"].as_f64().unwrap_or(0.0).partial_cmp(&b["confidence"].as_f64().unwrap_or(0.0)).unwrap_or(std::cmp::Ordering::Equal));
    for proposal in proposals {
        let Some(fields) = proposal["fields"].as_object() else { continue };
        for (key, value) in fields {
            match (key.as_str(), value) {
                ("authors", Value::Array(names)) => {
                    let names: Vec<&str> = names.iter().filter_map(Value::as_str).collect();
                    if !names.is_empty() {
                        b.authors.retain(|rank, _| *rank > RANK);
                        b.creators.clear();
                        for name in names {
                            b.author(name, RANK);
                        }
                    }
                }
                ("kind", Value::String(kind)) => b.kind = Some(kind.clone()),
                (_, Value::Null) => {
                    b.fields.remove(key);
                    withdrawn.push(key.clone());
                }
                _ => {
                    let value = match (key.as_str(), value) {
                        ("doi", Value::String(doi)) => json!(doi.to_ascii_lowercase()),
                        _ => value.clone(),
                    };
                    b.fields.remove(key);
                    withdrawn.retain(|k| k != key);
                    b.put(key, value, RANK);
                }
            }
        }
    }
    withdrawn
}

/// The plugin host's extractor socket (`key-plugin-host --socket`). Each reading connects,
/// asks once and closes; a missing or slow plugin host leaves the reading as it was.
#[cfg(unix)]
pub struct SocketExtractors {
    pub path: std::path::PathBuf,
    pub timeout: std::time::Duration,
}

#[cfg(unix)]
impl SocketExtractors {
    fn ask(&self, snapshot: &Value) -> std::io::Result<Vec<Value>> {
        use std::io::{Read, Write};
        let mut stream = std::os::unix::net::UnixStream::connect(&self.path)?;
        stream.set_read_timeout(Some(self.timeout))?;
        stream.set_write_timeout(Some(self.timeout))?;
        let frame = serde_json::to_vec(&json!({"id": 1, "command": "extract.page", "args": {"snapshot": snapshot}}))?;
        stream.write_all(&(frame.len() as u32).to_le_bytes())?;
        stream.write_all(&frame)?;
        let mut prefix = [0u8; 4];
        stream.read_exact(&mut prefix)?;
        let length = u32::from_le_bytes(prefix) as usize;
        if length > 16 * 1024 * 1024 {
            return Err(std::io::Error::other("extractor reply too large"));
        }
        let mut bytes = vec![0; length];
        stream.read_exact(&mut bytes)?;
        let reply: Value = serde_json::from_slice(&bytes)?;
        Ok(reply["result"]["proposals"].as_array().cloned().unwrap_or_default())
    }

    /// Installs the socket main named in `KEY_PLUGIN_HOST_SOCKET`, if any.
    pub fn install_from_env() {
        if let Some(path) = std::env::var_os("KEY_PLUGIN_HOST_SOCKET").filter(|p| !p.is_empty()) {
            set_extractors(Some(Arc::new(SocketExtractors { path: path.into(), timeout: std::time::Duration::from_secs(10) })));
        }
    }
}

#[cfg(unix)]
impl PageExtractors for SocketExtractors {
    fn extract(&self, snapshot: &Value) -> Vec<Value> {
        self.ask(snapshot).unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fixed(Value);
    impl PageExtractors for Fixed {
        fn extract(&self, _snapshot: &Value) -> Vec<Value> {
            vec![self.0.clone()]
        }
    }

    #[test]
    fn proposals_outrank_the_generic_reading_and_null_withdraws() {
        let html = "<meta property=og:site_name content=SpringerLink><meta property=og:title content='A Book'><meta property=og:type content=book>";
        let base = super::super::extract_with(html, "https://link.springer.com/book/x", None).unwrap().candidate;
        assert_eq!(base.fields["containerTitle"], "SpringerLink");
        let plugin = Fixed(json!({"plugin": "p", "source": "p", "confidence": 0.9, "fields": {"containerTitle": null, "publisher": "Springer", "authors": ["Jane Doe"]}}));
        let c = super::super::extract_with(html, "https://link.springer.com/book/x", Some(&plugin)).unwrap().candidate;
        assert!(!c.fields.contains_key("containerTitle"));
        assert_eq!(c.fields["publisher"], "Springer");
        assert_eq!(c.creators.len(), 1);
    }

    #[test]
    fn the_snapshot_carries_meta_tags_and_json_ld() {
        let dom = Dom::parse("<title>T</title><meta name=citation_title content=' A  Work '><script type=application/ld+json>{\"@type\":\"Book\"}</script>");
        let s = snapshot(&dom, "https://e.org");
        assert_eq!(s["title"], "T");
        assert_eq!(s["meta"][0], json!({"name": "citation_title", "content": "A Work"}));
        assert_eq!(s["jsonLd"][0], "{\"@type\":\"Book\"}");
    }
}
