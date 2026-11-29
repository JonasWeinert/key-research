//! Key's citations, whatever the document's format: a citation is a link to Key's address
//! (`key://source/<id>?cite=<items>`, as in Key's notes), its text the formatted citation. What
//! every engine reads from that address and how citations keep their ids live here; where a
//! format keeps citations and their data is each back-end's (DOCX: hyperlinks and a custom XML
//! part; PPTX: run links and tags).

use serde::{Deserialize, Serialize};

/// One cited work, the same shape as Key's note `CiteItem` (`renderer/cite.ts`).
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CiteItemRef {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub locator: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prefix: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub suffix: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub suppress_author: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub author_only: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub narrative: Option<bool>,
}

/// Whether a link is a Key citation (or another link to Key's library).
pub fn is_key_link(href: &str) -> bool {
    href.starts_with("key://source/")
}

/// `%XX` escapes (and `+` as a space) decoded; invalid UTF-8 is replaced.
pub fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%'
            && i + 2 < b.len()
            && let Some(h) = s.get(i + 1..i + 3).and_then(|h| u8::from_str_radix(h, 16).ok())
        {
            out.push(h);
            i += 3;
            continue;
        }
        out.push(if b[i] == b'+' { b' ' } else { b[i] });
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// The works a Key citation address names: its `cite` parameter, else its source.
pub fn items_of_href(href: &str) -> Vec<CiteItemRef> {
    let rest = href.strip_prefix("key://source/").unwrap_or("");
    let rest = rest.split('#').next().unwrap_or("");
    let (path, query) = rest.split_once('?').unwrap_or((rest, ""));
    if let Some(raw) = query.split('&').find_map(|p| p.strip_prefix("cite="))
        && let Ok(items) = serde_json::from_str::<Vec<CiteItemRef>>(&percent_decode(raw))
    {
        let items: Vec<CiteItemRef> = items.into_iter().filter(|i| !i.id.is_empty()).collect();
        if !items.is_empty() {
            return items;
        }
    }
    let id = percent_decode(path);
    if id.is_empty() { Vec::new() } else { vec![CiteItemRef { id, ..Default::default() }] }
}

/// Host-assigned citation ids, kept stable while the document is open: a citation keeps the id
/// the previous listing gave the citation with the same key (its address or field code, with the
/// kind before a `\u{1}`) in the same order.
#[derive(Default, Clone, Debug)]
pub struct CiteIds {
    next: u64,
    prev: Vec<(String, String)>,
}

impl CiteIds {
    /// Ids for the citations found now, in document order, by their keys.
    pub fn assign(&mut self, keys: &[String]) -> Vec<String> {
        let mut used = vec![false; self.prev.len()];
        let mut out: Vec<Option<String>> = Vec::with_capacity(keys.len());
        for k in keys {
            let found = self.prev.iter().enumerate().find(|(i, (pk, _))| !used[*i] && pk == k).map(|(i, (_, id))| (i, id.clone()));
            out.push(found.map(|(i, id)| {
                used[i] = true;
                id
            }));
        }
        // Not found by key (an undo or redo changed it): the one of the same kind in the same
        // place keeps its id, so a citation being edited stays the same one.
        let kind = |k: &str| k.split('\u{1}').next().unwrap_or("").to_string();
        if keys.len() == self.prev.len() {
            for (i, slot) in out.iter_mut().enumerate() {
                if slot.is_none() && !used[i] && kind(&self.prev[i].0) == kind(&keys[i]) {
                    used[i] = true;
                    *slot = Some(self.prev[i].1.clone());
                }
            }
        }
        let out: Vec<String> = out
            .into_iter()
            .map(|slot| {
                slot.unwrap_or_else(|| {
                    self.next += 1;
                    format!("c{}", self.next)
                })
            })
            .collect();
        self.prev = keys.iter().cloned().zip(out.iter().cloned()).collect();
        out
    }

    /// A citation whose key changed keeps its id: the next listing finds it by the new one.
    pub fn rekey(&mut self, id: &str, key: String) {
        if let Some(e) = self.prev.iter_mut().find(|(_, i)| i == id) {
            e.0 = key;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_address_names_its_cited_works_or_its_source() {
        let href = "key://source/8f2c1a?cite=%5B%7B%22id%22%3A%228f2c1a%22%2C%22locator%22%3A%2212%22%7D%5D";
        let items = items_of_href(href);
        assert_eq!(items.len(), 1);
        assert_eq!((items[0].id.as_str(), items[0].locator.as_deref()), ("8f2c1a", Some("12")));
        assert_eq!(items_of_href("key://source/abc#slide:3")[0].id, "abc");
        assert!(items_of_href("https://example.org").is_empty());
    }

    #[test]
    fn citations_keep_their_ids_across_listings() {
        let mut ids = CiteIds::default();
        let a = ids.assign(&["key\u{1}x".into(), "key\u{1}y".into()]);
        // One inserted before them: the two keep theirs.
        let b = ids.assign(&["key\u{1}z".into(), "key\u{1}x".into(), "key\u{1}y".into()]);
        assert_eq!(&b[1..], &a[..]);
        assert!(!a.contains(&b[0]));
    }
}
