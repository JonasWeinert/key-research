//! One citation, written anywhere, as pieces: one link per cited work. In "(Doe, 2020; Roe,
//! 2021, p. 4)" the text "(Doe, 2020; " links to Doe and "Roe, 2021, p. 4)" to Roe: the opening
//! bracket and each separator ride with the work before them, the closing bracket with the last,
//! so the whole citation is linked text with no loose punctuation for an editor to leave behind
//! (Word, LibreOffice, notes and web editors all keep adjacent links apart by their addresses).
//!
//! Every link carries the citation's group id (`g`), all its works with their locators (`cite`)
//! and which of them it stands for (`n`), so Key rebuilds the citation from any one link.
//! [`reconcile`] reads a document's links back into citations: adjacent links of one group are one
//! citation, a lone link whose neighbours were deleted becomes its own citation, and a group split
//! or edited by hand is repaired rather than refused. A link with neither `g` nor `n` is the older
//! single-link citation: it reads as before and is written in this shape when next written.
//!
//! The thin writers for each target take [`Piece`]s: [`to_text`], [`to_html`], [`to_markdown`]
//! here, DOCX and PPTX runs in the office kit. LaTeX keeps `\cite` and does not come here.
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashSet;

/// A stretch of a formatted citation: the work it belongs to (an index into the citation's items),
/// or none for the citation's own brackets and separators. The CSL engine gives these.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Part {
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub item: Option<usize>,
}

/// One piece of a written citation: plain text (`href` none) or a link standing for `works`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Piece {
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub href: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub works: Vec<usize>,
}

/// A group id: 1 to 64 of `A-Z a-z 0-9 _ -`.
pub fn valid_group(g: &str) -> bool {
    !g.is_empty() && g.len() <= 64 && g.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// A new group id, unique enough within a document (time and a counter, base 36).
pub fn new_group_id() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static COUNT: AtomicU64 = AtomicU64::new(0);
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos() as u64);
    let mut n = nanos ^ COUNT.fetch_add(1, Ordering::Relaxed).wrapping_mul(0x9E37_79B9_7F4A_7C15);
    let mut out = String::new();
    for _ in 0..10 {
        out.push(char::from_digit((n % 36) as u32, 36).unwrap_or('0'));
        n /= 36;
    }
    out
}

/// Only what is set, trimmed (a page label is the default), as Key writes a cited work.
pub fn compact_item(item: &Value) -> Value {
    let mut out = serde_json::Map::new();
    if let Some(id) = item["id"].as_str() {
        out.insert("id".into(), json!(id));
    }
    for key in ["locator", "label", "prefix", "suffix"] {
        if let Some(v) = item[key].as_str().map(str::trim).filter(|v| !v.is_empty() && !(key == "label" && *v == "page")) {
            out.insert(key.into(), json!(v));
        }
    }
    for key in ["suppressAuthor", "authorOnly", "narrative"] {
        if item[key].as_bool() == Some(true) {
            out.insert(key.into(), json!(true));
        }
    }
    Value::Object(out)
}

/// `encodeURIComponent`, and with `keep_marks` false also `!'()*` escaped, as Key's notes encode.
pub fn uri_encode(s: &str, keep_marks: bool) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') || (keep_marks && matches!(b, b'!' | b'*' | b'\'' | b'(' | b')')) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn works_param(own: &[usize]) -> String {
    own.iter().map(usize::to_string).collect::<Vec<_>>().join(",")
}

/// The `cite`, `g` and `n` parameters every per-work link ends in.
pub fn group_query(items: &[Value], group: &str, own: &[usize]) -> Result<String, String> {
    if !valid_group(group) {
        return Err("Invalid citation group id".into());
    }
    if own.is_empty() || own.iter().any(|i| *i >= items.len()) {
        return Err("A citation link must stand for one of its works".into());
    }
    let json = serde_json::to_string(&items.iter().map(compact_item).collect::<Vec<_>>()).map_err(|e| e.to_string())?;
    Ok(format!("cite={}&g={}&n={}", uri_encode(&json, false), group, uri_encode(&works_param(own), false)))
}

/// Key's address for the link standing for `own` (its first is the work it opens):
/// `key://source/<work>?cite=<all works>&g=<group>&n=<own>`.
pub fn key_href(items: &[Value], group: &str, own: &[usize]) -> Result<String, String> {
    let id = own.first().and_then(|i| items.get(*i)).and_then(|v| v["id"].as_str()).filter(|s| !s.is_empty()).ok_or("Citation needs a source")?;
    Ok(format!("key://source/{}?{}", uri_encode(id, true), group_query(items, group, own)?))
}

/// The formatted citation cut into one stretch per work: `(text, works)`, the works' indexes the
/// link stands for, its own first. Brackets and separators join the work before them (the opening
/// bracket the first); works the style folded into another's text (a numeric range "[1–3]") ride
/// with the nearest work before them. Parts that do not add up to `text` give one stretch for all.
pub fn split(count: usize, parts: &[Part], text: &str) -> Vec<(String, Vec<usize>)> {
    let all = || vec![(text.to_string(), (0..count).collect::<Vec<_>>())];
    if count == 0 {
        return vec![(text.to_string(), Vec::new())];
    }
    if parts.iter().map(|p| p.text.as_str()).collect::<String>() != text || !parts.iter().any(|p| p.item.is_some_and(|i| i < count)) {
        return all();
    }
    let mut out: Vec<(String, Vec<usize>)> = Vec::new();
    let mut leading = String::new();
    let mut last_item: Option<usize> = None;
    for p in parts {
        match p.item.filter(|i| *i < count) {
            Some(i) if last_item == Some(i) => out.last_mut().expect("a stretch").0.push_str(&p.text),
            Some(i) => {
                out.push((std::mem::take(&mut leading) + &p.text, vec![i]));
                last_item = Some(i);
            }
            None => {
                match out.last_mut() {
                    Some(last) => last.0.push_str(&p.text),
                    None => leading.push_str(&p.text),
                }
                // Text between two works keeps them two links even when it names the same work.
                if !p.text.is_empty() {
                    last_item = None;
                }
            }
        }
    }
    if let Some(first) = out.first_mut() {
        first.0.insert_str(0, &leading);
    }
    let covered: HashSet<usize> = out.iter().flat_map(|(_, w)| w.iter().copied()).collect();
    for i in (0..count).filter(|i| !covered.contains(i)) {
        let at = out.iter().rposition(|(_, w)| w[0] < i).unwrap_or(0);
        out[at].1.push(i);
    }
    out
}

/// A citation of `items` shown as `text` (cut by the engine's `parts`) as pieces whose links
/// `href` makes for each set of works (`key_href` or a public link).
pub fn build(items: &[Value], parts: &[Part], text: &str, href: impl Fn(&[usize]) -> Result<String, String>) -> Result<Vec<Piece>, String> {
    if items.is_empty() {
        return Err("A citation needs 1 to 64 works".into());
    }
    split(items.len(), parts, text).into_iter().filter(|(t, _)| !t.is_empty()).map(|(text, works)| Ok(Piece { href: Some(href(&works)?), text, works })).collect()
}

/// [`build`] with Key's addresses.
pub fn build_key(items: &[Value], group: &str, parts: &[Part], text: &str) -> Result<Vec<Piece>, String> {
    build(items, parts, text, |own| key_href(items, group, own))
}

// ── Reading ────────────────────────────────────────────────────────────────────

/// What one citation link says: all its citation's works, its group (none: the older one-link
/// form), the works it stands for, and the work it opens.
#[derive(Clone, Debug, PartialEq)]
pub struct LinkInfo {
    pub items: Vec<Value>,
    pub group: Option<String>,
    pub own: Vec<usize>,
    pub work: String,
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%'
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

fn param<'a>(query: &'a str, key: &str) -> Option<&'a str> {
    query.split('&').find_map(|p| p.strip_prefix(key).and_then(|r| r.strip_prefix('=')))
}

/// A Key citation link (`key://source/…`, or a public https citation link) read; `None` for any
/// other link. Lenient: an index that does not name the link's own work is found by its id.
pub fn read(href: &str) -> Option<LinkInfo> {
    let (work, query) = if let Some(rest) = href.strip_prefix("key://source/") {
        let rest = rest.split('#').next().unwrap_or("");
        let (path, query) = rest.split_once('?').unwrap_or((rest, ""));
        (percent_decode(path), query.to_string())
    } else if href.starts_with("https://") {
        let u = url::Url::parse(href).ok()?;
        let link = crate::parse(&u.origin().ascii_serialization(), href).ok()?;
        (link.key_id, u.query().unwrap_or("").to_string())
    } else {
        return None;
    };
    if work.is_empty() {
        return None;
    }
    let mut items: Vec<Value> = param(&query, "cite")
        .and_then(|raw| serde_json::from_str::<Vec<Value>>(&percent_decode(raw)).ok())
        .map(|list| list.into_iter().filter(|i| i["id"].as_str().is_some_and(|s| !s.is_empty())).take(64).collect())
        .unwrap_or_default();
    if items.is_empty() {
        items.push(json!({"id": work}));
    }
    let group = param(&query, "g").map(percent_decode).filter(|g| valid_group(g));
    let mut own: Vec<usize> = param(&query, "n")
        .map(|raw| percent_decode(raw).split(',').filter_map(|s| s.parse::<usize>().ok()).filter(|i| *i < items.len()).collect())
        .unwrap_or_default();
    own.dedup();
    if own.first().is_none_or(|i| items[*i]["id"].as_str() != Some(&work)) {
        let at = match items.iter().position(|i| i["id"].as_str() == Some(&work)) {
            Some(at) => at,
            None => {
                items.push(json!({"id": work}));
                items.len() - 1
            }
        };
        own.retain(|i| *i != at);
        own.insert(0, at);
    }
    Some(LinkInfo { items, group, own, work })
}

/// One citation link as a document has it: its address, its text, and the text between it and
/// the link before it (`None` when it is not in the same run of text: another paragraph, cell,
/// note or shape).
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Seen {
    pub href: String,
    pub text: String,
    #[serde(default)]
    pub between: Option<String>,
}

/// One citation read back from its links.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Group {
    /// The indexes (into what [`reconcile`] was given) of the citation's links, in order.
    pub links: Vec<usize>,
    /// Its group id; none for the older one-link form, or when it needs a new one (a group split
    /// in two keeps its id in the first part).
    pub group: Option<String>,
    /// The works it cites, in order, with their locators.
    pub items: Vec<Value>,
    /// Its text, the links' and what is between them.
    pub text: String,
    /// The older one-link form: written in the per-work shape when next written.
    pub legacy: bool,
    /// Its links no longer match it (works deleted, split or edited by hand): rewrite them.
    pub repair: bool,
}

/// Text between two links that still leaves them one citation: nothing, or a little space and
/// punctuation an editor left unlinked.
fn joins(between: Option<&str>) -> bool {
    between.is_some_and(|s| s.chars().count() <= 4 && !s.chars().any(char::is_alphanumeric))
}

fn same_items(a: &[Value], b: &[Value]) -> bool {
    a.len() == b.len() && a.iter().zip(b).all(|(x, y)| compact_item(x) == compact_item(y))
}

/// The document's citations from its links in document order (non-citation links are skipped).
pub fn reconcile(seen: &[Seen]) -> Vec<Group> {
    struct Open {
        group: Group,
        /// The group id its links carry (kept when `group.group` is cleared for a new one).
        id: Option<String>,
        full: Vec<Value>,
        own: Vec<usize>,
        last: usize,
    }
    let mut open: Vec<Open> = Vec::new();
    let mut used: HashSet<String> = HashSet::new();
    for (i, s) in seen.iter().enumerate() {
        let Some(info) = read(&s.href) else { continue };
        if let (Some(g), Some(o)) = (&info.group, open.last_mut())
            && o.id.as_deref() == Some(g.as_str())
            && !o.group.legacy
            && o.last + 1 == i
            && joins(s.between.as_deref())
            // A link for works this citation already has is a pasted copy beside it: its own citation.
            && !(!info.own.is_empty() && info.own.iter().all(|w| o.own.contains(w)))
        {
            o.group.links.push(i);
            o.group.text.push_str(s.between.as_deref().unwrap_or(""));
            o.group.text.push_str(&s.text);
            if !same_items(&o.full, &info.items) {
                o.group.repair = true;
            }
            o.own.extend(info.own.iter().copied().filter(|w| *w < o.full.len()));
            o.last = i;
            continue;
        }
        let legacy = info.group.is_none();
        // A group id already used further up: this is a part of a citation split by hand, or a
        // pasted copy (or the citation a copy was pasted in front of). It gets a new id, and its
        // own links still join.
        let reused = info.group.as_ref().is_some_and(|g| !used.insert(g.clone()));
        open.push(Open {
            group: Group {
                links: vec![i],
                group: if reused { None } else { info.group.clone() },
                items: Vec::new(),
                text: s.text.clone(),
                legacy,
                repair: reused,
            },
            id: info.group,
            full: info.items,
            own: info.own,
            last: i,
        });
    }
    open.into_iter()
        .map(|mut o| {
            if o.group.legacy {
                o.group.items = o.full;
            } else {
                let present: HashSet<usize> = o.own.iter().copied().collect();
                o.group.items = o.full.iter().enumerate().filter(|(i, _)| present.contains(i)).map(|(_, v)| v.clone()).collect();
                if o.group.items.len() != o.full.len() {
                    o.group.repair = true;
                }
            }
            o.group
        })
        .collect()
}

// ── Thin writers ──────────────────────────────────────────────────────────────

pub fn to_text(pieces: &[Piece]) -> String {
    pieces.iter().map(|p| p.text.as_str()).collect()
}

fn escape_html(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// `<a href>` per link; the HTML a clipboard, a web editor or the browser extension inserts.
pub fn to_html(pieces: &[Piece]) -> String {
    pieces
        .iter()
        .map(|p| match &p.href {
            Some(h) => format!("<a href=\"{}\">{}</a>", escape_html(h), escape_html(&p.text)),
            None => escape_html(&p.text),
        })
        .collect()
}

fn escape_markdown(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        if matches!(c, '\\' | '[' | ']' | '*' | '_' | '`' | '<' | '>') {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

/// `[text](href)` per link, as Key's notes keep a citation.
pub fn to_markdown(pieces: &[Piece]) -> String {
    pieces
        .iter()
        .map(|p| match &p.href {
            Some(h) => format!("[{}]({})", escape_markdown(&p.text), h.replace(' ', "%20").replace('(', "%28").replace(')', "%29")),
            None => escape_markdown(&p.text),
        })
        .collect()
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    fn two() -> Vec<Value> {
        vec![json!({"id": "doe"}), json!({"id": "roe", "locator": "4"})]
    }
    fn parts() -> Vec<Part> {
        vec![
            Part { text: "(".into(), item: None },
            Part { text: "Doe, 2020".into(), item: Some(0) },
            Part { text: "; ".into(), item: None },
            Part { text: "Roe, 2021, p. 4".into(), item: Some(1) },
            Part { text: ")".into(), item: None },
        ]
    }
    fn seen(pieces: &[Piece]) -> Vec<Seen> {
        pieces.iter().enumerate().map(|(i, p)| Seen { href: p.href.clone().unwrap(), text: p.text.clone(), between: (i > 0).then(String::new) }).collect()
    }

    #[test]
    fn one_link_per_work_with_brackets_and_separators_riding_along() {
        let pieces = build_key(&two(), "g1", &parts(), "(Doe, 2020; Roe, 2021, p. 4)").unwrap();
        assert_eq!(pieces.iter().map(|p| p.text.as_str()).collect::<Vec<_>>(), ["(Doe, 2020; ", "Roe, 2021, p. 4)"]);
        assert_eq!(to_text(&pieces), "(Doe, 2020; Roe, 2021, p. 4)");
        let a = read(pieces[0].href.as_deref().unwrap()).unwrap();
        let b = read(pieces[1].href.as_deref().unwrap()).unwrap();
        assert_eq!((a.work.as_str(), a.own.clone(), a.group.as_deref()), ("doe", vec![0], Some("g1")));
        assert_eq!((b.work.as_str(), b.own.clone()), ("roe", vec![1]));
        // Either link rebuilds the whole citation, locators included.
        assert_eq!(b.items, two());
        assert!(pieces[1].href.as_deref().unwrap().starts_with("key://source/roe?cite="));
        assert_eq!(to_html(&pieces).matches("<a href=").count(), 2);
        assert!(to_markdown(&pieces).starts_with("[(Doe, 2020; ](key://source/doe?cite="));
    }

    #[test]
    fn folded_works_and_unsplittable_text() {
        // A numeric range names three works in one stretch: its link stands for the folded ones too.
        let items = vec![json!({"id": "a"}), json!({"id": "b"}), json!({"id": "c"})];
        let p = vec![Part { text: "[".into(), item: None }, Part { text: "1–3".into(), item: Some(0) }, Part { text: "]".into(), item: None }];
        let pieces = build_key(&items, "g", &p, "[1–3]").unwrap();
        assert_eq!(pieces.len(), 1);
        assert_eq!(pieces[0].works, [0, 1, 2]);
        assert_eq!(reconcile(&seen(&pieces))[0].items.len(), 3);
        // No parts (an engine that gives none): one link for all.
        assert_eq!(build_key(&items, "g", &[], "(A; B; C)").unwrap()[0].works, [0, 1, 2]);
    }

    #[test]
    fn adjacent_links_of_one_group_are_one_citation() {
        let mut links = seen(&build_key(&two(), "g1", &parts(), "(Doe, 2020; Roe, 2021, p. 4)").unwrap());
        links.extend(seen(&build_key(&two()[..1], "g2", &[], "(Doe, 2020)").unwrap()).into_iter().map(|mut s| {
            s.between = Some(" and ".into());
            s
        }));
        let groups = reconcile(&links);
        assert_eq!(groups.len(), 2);
        assert_eq!((groups[0].links.clone(), groups[0].items.clone(), groups[0].repair), (vec![0, 1], two(), false));
        assert_eq!(groups[0].text, "(Doe, 2020; Roe, 2021, p. 4)");
        // A space or a separator an editor left unlinked still joins them.
        links[1].between = Some("; ".into());
        assert_eq!(reconcile(&links)[0].links, [0, 1]);
    }

    #[test]
    fn an_orphaned_link_and_a_split_group_are_repaired() {
        let pieces = build_key(&two(), "g1", &parts(), "(Doe, 2020; Roe, 2021, p. 4)").unwrap();
        // Doe's link deleted: Roe's alone is its own citation of Roe, its locator kept.
        let lone = reconcile(&seen(&pieces[1..]));
        assert_eq!(lone.len(), 1);
        assert_eq!(lone[0].items, vec![json!({"id": "roe", "locator": "4"})]);
        assert!(lone[0].repair);
        // Words typed between the two: two citations, the second needing a group of its own.
        let mut split = seen(&pieces);
        split[1].between = Some(" argues that ".into());
        let groups = reconcile(&split);
        assert_eq!(groups.len(), 2);
        assert_eq!((groups[0].group.as_deref(), groups[1].group.as_deref()), (Some("g1"), None));
        assert!(groups[0].repair && groups[1].repair);
        assert_eq!(groups[1].items, vec![json!({"id": "roe", "locator": "4"})]);
        // A link pasted into another paragraph is not adjacent.
        let mut apart = seen(&pieces);
        apart[1].between = None;
        assert_eq!(reconcile(&apart).len(), 2);
    }

    #[test]
    fn a_pasted_copy_is_its_own_citation_and_leaves_the_first_whole() {
        let pieces = build_key(&two(), "g1", &parts(), "(Doe, 2020; Roe, 2021, p. 4)").unwrap();
        let link = |p: &Piece, between: Option<&str>| Seen { href: p.href.clone().unwrap(), text: p.text.clone(), between: between.map(str::to_string) };
        // A copy pasted earlier in the text: both stay whole citations of two works; the later
        // one gets a new group.
        let apart = [link(&pieces[0], None), link(&pieces[1], Some("")), link(&pieces[0], Some(" as shown before ")), link(&pieces[1], Some(""))];
        let groups = reconcile(&apart);
        assert_eq!(groups.iter().map(|g| g.links.clone()).collect::<Vec<_>>(), [vec![0, 1], vec![2, 3]]);
        assert_eq!(groups.iter().map(|g| g.items.len()).collect::<Vec<_>>(), [2, 2]);
        assert_eq!((groups[0].group.as_deref(), groups[0].repair), (Some("g1"), false));
        assert_eq!((groups[1].group.as_deref(), groups[1].repair), (None, true));
        // A copy pasted right beside it is not folded into it.
        let beside = [link(&pieces[0], None), link(&pieces[1], Some("")), link(&pieces[0], Some(" ")), link(&pieces[1], Some(""))];
        assert_eq!(reconcile(&beside).iter().map(|g| g.links.clone()).collect::<Vec<_>>(), [vec![0, 1], vec![2, 3]]);
        // One link pasted several times is that many citations.
        let repeated = [link(&pieces[0], None), link(&pieces[0], Some(" ")), link(&pieces[0], Some(" "))];
        assert_eq!(reconcile(&repeated).len(), 3);
    }

    #[test]
    fn the_older_single_link_form_reads_as_before() {
        let old = "key://source/8f2c1a?cite=%5B%7B%22id%22%3A%228f2c1a%22%2C%22locator%22%3A%2212%22%7D%2C%7B%22id%22%3A%22b%22%7D%5D";
        let bare = "key://source/abc#slide:3";
        let groups = reconcile(&[
            Seen { href: old.into(), text: "(Doe, 2020, p. 12; Roe, 2021)".into(), between: None },
            Seen { href: bare.into(), text: "(Abc)".into(), between: Some(String::new()) },
            Seen { href: "https://example.org".into(), text: "x".into(), between: None },
        ]);
        assert_eq!(groups.len(), 2);
        assert!(groups[0].legacy && !groups[0].repair);
        assert_eq!(groups[0].items, vec![json!({"id": "8f2c1a", "locator": "12"}), json!({"id": "b"})]);
        assert_eq!(groups[1].items, vec![json!({"id": "abc"})]);
        // Written again, the old citation becomes one link per work.
        let pieces = build_key(&groups[0].items, &new_group_id(), &[], &groups[0].text).unwrap();
        assert!(read(pieces[0].href.as_deref().unwrap()).unwrap().group.is_some());
    }

    #[test]
    fn public_links_carry_the_group_and_their_work() {
        let host = "https://cite.example";
        let csl = [json!({"DOI": "10.1/doe"}), json!({"title": "Roe"})];
        let pieces = build(&two(), &parts(), "(Doe, 2020; Roe, 2021, p. 4)", |own| crate::work_href(host, "w", &csl[own[0]], &two(), "g9", own)).unwrap();
        let roe = pieces[1].href.as_deref().unwrap();
        let link = crate::parse(host, roe).unwrap();
        assert_eq!(link.key_id, "roe");
        assert_eq!(crate::link_works(roe, 2).unwrap(), [1]);
        let groups = reconcile(&seen(&pieces));
        assert_eq!((groups.len(), groups[0].items.clone()), (1, two()));
        // An index that does not name the link's source is refused on the public side.
        assert!(crate::parse(host, &roe.replace("&n=1", "&n=0")).is_err());
        assert!(crate::parse(host, &(roe.to_string() + "&g=x")).is_err());
    }
}
