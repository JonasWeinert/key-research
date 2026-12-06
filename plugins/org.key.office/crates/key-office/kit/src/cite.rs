//! Key's citations, whatever the document's format: a citation is a link to Key's address
//! (`key://source/<id>?cite=<items>`, as in Key's notes), its text the formatted citation. What
//! every engine reads from that address and how citations keep their ids live here; where a
//! format keeps citations and their data is each back-end's (DOCX: hyperlinks and a custom XML
//! part; PPTX: run links and tags).

use serde::{Deserialize, Serialize};
// Public citation links are the kernel's (crates/key-citation-links), the crate key-cite links
// too: no library store or CSL engine in the office host, and no second parser.
use key_citation_links as public_links;

/// A citation as pieces, one link per work, and how a document's links are read back into
/// citations: the kernel's (key-citation-links), shared with notes, the extension and the add-ins.
pub use public_links::pieces::{self, Piece};

/// One citation in a run of text (a paragraph, a text body): where its links start and end
/// (offsets into the text), their addresses, and the citation they make.
#[derive(Clone, Debug)]
pub struct LinkGroup {
    pub start: usize,
    pub end: usize,
    pub hrefs: Vec<String>,
    pub group: pieces::Group,
}

/// A run of text's Key citation links, `(start, end, href)` in order, as citations: adjacent
/// links of one group are one citation, the older one-link form one each (see `pieces::reconcile`).
pub fn link_groups(text: &str, links: &[(usize, usize, String)]) -> Vec<LinkGroup> {
    let seen: Vec<pieces::Seen> = links
        .iter()
        .enumerate()
        .map(|(i, (a, b, h))| pieces::Seen {
            href: h.clone(),
            text: text.get(*a..*b).unwrap_or("").to_string(),
            between: if i == 0 { None } else { text.get(links[i - 1].1..*a).map(str::to_string) },
        })
        .collect();
    pieces::reconcile(&seen)
        .into_iter()
        .map(|g| LinkGroup {
            start: links[g.links[0]].0,
            end: links[*g.links.last().unwrap_or(&g.links[0])].1,
            hrefs: g.links.iter().map(|i| links[*i].2.clone()).collect(),
            group: g,
        })
        .collect()
}

/// A group's works in the kit's shape.
pub fn group_items(g: &pieces::Group) -> Vec<CiteItemRef> {
    g.items.iter().filter_map(|v| serde_json::from_value(v.clone()).ok()).collect()
}

fn public_link(href: &str) -> Option<public_links::CitationLink> {
    if !href.starts_with("https://") { return None; }
    let u = url::Url::parse(href).ok()?;
    public_links::parse(&u.origin().ascii_serialization(), href).ok()
}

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
    href.starts_with("key://source/") || public_link(href).is_some()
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
    let public = public_link(href);
    let rest = if public.is_some() { href.split_once("/r/").map_or("", |(_, r)| r) } else { href.strip_prefix("key://source/").unwrap_or("") };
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
    let id = public.map_or_else(|| percent_decode(path), |l| l.key_id);
    if id.is_empty() { Vec::new() } else { vec![CiteItemRef { id, ..Default::default() }] }
}

/// `encodeURIComponent`, and with `keep_marks` false also `!'()*` escaped (Key's notes'
/// `encode`), so an address made here is the one the editors and notes make.
fn uri_encode(s: &str, keep_marks: bool) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        let plain =
            b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') || (keep_marks && matches!(b, b'!' | b'*' | b'\'' | b'(' | b')'));
        if plain {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// Only what is set, trimmed (a page label is the default), as Key's notes write a citation.
pub fn compact_item(item: &CiteItemRef) -> CiteItemRef {
    let keep = |v: &Option<String>| v.as_deref().map(str::trim).filter(|v| !v.is_empty()).map(str::to_string);
    CiteItemRef {
        id: item.id.clone(),
        locator: keep(&item.locator),
        label: keep(&item.label).filter(|l| l != "page"),
        prefix: keep(&item.prefix),
        suffix: keep(&item.suffix),
        suppress_author: item.suppress_author.filter(|b| *b),
        author_only: item.author_only.filter(|b| *b),
        narrative: item.narrative.filter(|b| *b),
    }
}

/// The address of a Key citation of these works (`key://source/<first>?cite=<items>`), the
/// same as `citeHref` in office-kit's citations model and Key's notes.
pub fn cite_href(items: &[CiteItemRef]) -> Result<String, String> {
    let list: Vec<CiteItemRef> = items.iter().filter(|i| !i.id.is_empty()).map(compact_item).collect();
    let first = list.first().ok_or("a citation needs a source")?;
    let json = serde_json::to_string(&list).map_err(|e| e.to_string())?;
    Ok(format!("key://source/{}?cite={}", uri_encode(&first.id, true), uri_encode(&json, false)))
}

/// An explicit public href must identify exactly the supplied works, including locators.
/// Low-level callers without library context retain the readable legacy address.
pub fn validated_cite_href(items: &[CiteItemRef], href: Option<&str>) -> Result<String, String> {
    let Some(href) = href else { return cite_href(items) };
    if !is_key_link(href) || items_of_href(href).iter().map(compact_item).collect::<Vec<_>>() != items.iter().map(compact_item).collect::<Vec<_>>() {
        return Err("Citation hyperlink does not match its works".into());
    }
    Ok(href.into())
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
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn public_addresses_keep_citations_editable() {
        let href = public_links::citation_href("https://custom.example", "ws", &serde_json::json!({"DOI":"10.1000/x"}), &serde_json::json!([{"id":"s1","locator":"12"},{"id":"s2"}])).unwrap();
        assert!(is_key_link(&href));
        assert_eq!(validated_cite_href(&items_of_href(&href), Some(&href)).unwrap(), href);
        assert!(validated_cite_href(&[CiteItemRef { id:"wrong".into(), ..Default::default() }], Some(&href)).is_err());
        let items = items_of_href(&href);
        assert_eq!(items.len(),2); assert_eq!(items[0].locator.as_deref(),Some("12"));
        assert!(!is_key_link("https://example.org/r/-?k=a&w=b&m=invalid"));
        assert!(items_of_href("https://example.org/?cite=%5B%7B%22id%22%3A%22x%22%7D%5D").is_empty());
    }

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
    fn an_address_is_made_as_the_editors_make_it() {
        let items = [CiteItemRef {
            id: "8f2c1a".into(),
            locator: Some(" 12 ".into()),
            label: Some("page".into()),
            suppress_author: Some(false),
            ..Default::default()
        }];
        let href = cite_href(&items).unwrap();
        // citeHref([{id: "8f2c1a", locator: " 12 ", label: "page", suppressAuthor: false}])
        assert_eq!(href, "key://source/8f2c1a?cite=%5B%7B%22id%22%3A%228f2c1a%22%2C%22locator%22%3A%2212%22%7D%5D");
        assert_eq!(items_of_href(&href)[0].locator.as_deref(), Some("12"));
        let odd = cite_href(&[CiteItemRef { id: "a(b)".into(), prefix: Some("see ".into()), ..Default::default() }]).unwrap();
        assert!(odd.starts_with("key://source/a(b)?cite=%5B%7B%22id%22%3A%22a%28b%29%22"), "{odd}");
        assert!(cite_href(&[]).is_err());
    }

    #[test]
    fn a_paragraphs_links_are_read_as_citations() {
        let items = [serde_json::json!({"id": "doe"}), serde_json::json!({"id": "roe", "locator": "4"})];
        let ps = pieces::build_key(&items, "g1", &[], "(Doe; Roe)").unwrap();
        assert_eq!(ps.len(), 1, "no parts: one link for both");
        let a = pieces::key_href(&items, "g1", &[0]).unwrap();
        let b = pieces::key_href(&items, "g1", &[1]).unwrap();
        let text = "See (Doe; Roe) and (Abc).";
        let old = cite_href(&[CiteItemRef { id: "abc".into(), ..Default::default() }]).unwrap();
        let groups = link_groups(text, &[(4, 10, a), (10, 14, b), (19, 24, old)]);
        assert_eq!(groups.len(), 2);
        assert_eq!((groups[0].start, groups[0].end, groups[0].hrefs.len()), (4, 14, 2));
        assert_eq!(group_items(&groups[0].group)[1].locator.as_deref(), Some("4"));
        assert!(groups[1].group.legacy);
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
