//! Citation fields of the managers the host reads besides Zotero, Mendeley, EndNote, Citavi 6 and
//! Word: their field forms, each taken from real documents (Word files whose field codes survived
//! in published TEI conversions of conference abstracts), and the works in their payloads.
//!
//! - Papers 2/3 (Mac): `ADDIN PAPERS2_CITATIONS <citation><uuid>…</uuid><publications>
//!   <publication><uuid>…</uuid><title>…</title><doi>…</doi><authors><author><firstName>…
//!   </firstName><lastName>…</lastName></author></authors><bundle><publication><title>
//!   (the journal)…</publication></bundle>…</publication></publications><cites></cites></citation>`.
//! - Paperpile: `ADDIN paperpile_citation <clusterId>…</clusterId><version>…</version><metadata>
//!   <citation><id>…</id><no_author/><prefix/><suffix/><locator>2</locator><locator_label>page
//!   </locator_label></citation></metadata>` (works by id only).
//! - Citavi 5: `ADDIN CITAVI.PLACEHOLDER <uuid> <base64 of a <Placeholder> XML document>` whose
//!   `Entries/Entry` hold `ReferenceId`, `StartPage` and the `Reference`.
//! - RefWorks (Write-N-Cite): `ADDIN RW.CITE{{…}}`, named only: its payload's form could not be
//!   confirmed from a real document, so its works aren't read.
//! - Any other `ADDIN <NAME>_CITATION[S] …`, and any `ADDIN` field holding CSL citation JSON
//!   (`citationItems`): CSL-JSON is read from it.

use serde_json::{Value, json};

use crate::protocol::CiteItemRef;

/// An add-in field's name: the word after `ADDIN` (up to a space, `{` or `<`).
fn addin_name(instr: &str) -> Option<&str> {
    let t = instr.trim_start();
    let rest = t.get(..5).filter(|w| w.eq_ignore_ascii_case("ADDIN")).map(|_| t[5..].trim_start())?;
    let end = rest.find(|c: char| c.is_whitespace() || c == '{' || c == '<').unwrap_or(rest.len());
    Some(&rest[..end]).filter(|n| !n.is_empty())
}

/// The manager of an `ADDIN` citation field that isn't one of the kinds the host names, if it is a
/// citation at all.
pub fn other_manager(instr: &str) -> Option<String> {
    let name = addin_name(instr)?;
    let up = name.to_ascii_uppercase();
    match up.as_str() {
        "PAPERS2_CITATIONS" => return Some("Papers".into()),
        "PAPERPILE_CITATION" => return Some("Paperpile".into()),
        "RW.CITE" => return Some("RefWorks".into()),
        _ => {}
    }
    if up.contains("BIBLIOGRAPHY") || up.ends_with("_BIBL") || up == "EN.CITE.DATA" || up == "EN.REFLIST" {
        return None;
    }
    let generic = up.strip_suffix("_CITATIONS").or_else(|| up.strip_suffix("_CITATION"));
    if let Some(stem) = generic {
        let stem = stem.strip_suffix("_CSL").unwrap_or(stem);
        return Some(name[..stem.len()].to_string()).filter(|s| !s.is_empty()).or_else(|| Some(name.to_string()));
    }
    // CSL citation JSON under some other name.
    let j = instr.find('{').map(|i| &instr[i..])?;
    j.contains("\"citationItems\"").then(|| name.to_string())
}

// ── A small XML reader for payloads ──────────────────────────────────────────

#[derive(Debug, Default, Clone)]
pub struct Node {
    pub name: String,
    pub text: String,
    pub children: Vec<Node>,
}

impl Node {
    fn local(&self) -> &str {
        self.name.rsplit(':').next().unwrap_or(&self.name)
    }
    pub fn child(&self, name: &str) -> Option<&Node> {
        self.children.iter().find(|c| c.local() == name)
    }
    pub fn children_named<'a>(&'a self, name: &'a str) -> impl Iterator<Item = &'a Node> + 'a {
        self.children.iter().filter(move |c| c.local() == name)
    }
    /// A child's text, trimmed, when not empty.
    pub fn text_of(&self, name: &str) -> Option<String> {
        self.child(name).map(|c| c.text.trim().to_string()).filter(|t| !t.is_empty())
    }
    pub fn path(&self, path: &[&str]) -> Option<&Node> {
        path.iter().try_fold(self, |n, p| n.child(p))
    }
}

fn unescape(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(a) = rest.find('&') {
        out.push_str(&rest[..a]);
        let tail = &rest[a..];
        let Some(e) = tail.find(';').filter(|e| *e <= 10) else {
            out.push('&');
            rest = &tail[1..];
            continue;
        };
        let ent = &tail[1..e];
        let c = match ent {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            _ => ent
                .strip_prefix("#x")
                .and_then(|h| u32::from_str_radix(h, 16).ok())
                .or_else(|| ent.strip_prefix('#').and_then(|d| d.parse().ok()))
                .and_then(char::from_u32),
        };
        match c {
            Some(c) => out.push(c),
            None => out.push_str(&tail[..=e]),
        }
        rest = &tail[e + 1..];
    }
    out.push_str(rest);
    out
}

/// Parses XML (lenient: unclosed elements close at their parent's end) into a root holding the
/// top-level elements. CDATA is text.
pub fn parse_xml(xml: &str) -> Node {
    let mut stack: Vec<Node> = vec![Node::default()];
    let mut i = 0;
    let b = xml.as_bytes();
    while i < b.len() {
        if b[i] != b'<' {
            let e = xml[i..].find('<').map_or(b.len(), |e| i + e);
            if let Some(top) = stack.last_mut() {
                top.text.push_str(&unescape(&xml[i..e]));
            }
            i = e;
            continue;
        }
        let rest = &xml[i..];
        if let Some(r) = rest.strip_prefix("<![CDATA[") {
            let e = r.find("]]>").unwrap_or(r.len());
            if let Some(top) = stack.last_mut() {
                top.text.push_str(&r[..e]);
            }
            i += 9 + e + 3;
            continue;
        }
        if rest.starts_with("<!--") {
            i += rest.find("-->").map_or(rest.len(), |e| e + 3);
            continue;
        }
        let Some(e) = rest.find('>') else { break };
        let inner = &rest[1..e];
        i += e + 1;
        if inner.starts_with('?') || inner.starts_with('!') {
            continue;
        }
        if let Some(name) = inner.strip_prefix('/') {
            let name = name.trim();
            // Close up to the matching open element (lenient about stray ends).
            if let Some(at) = stack.iter().rposition(|n| n.name == name).filter(|at| *at > 0) {
                while stack.len() > at {
                    let n = stack.pop().unwrap_or_default();
                    if let Some(p) = stack.last_mut() {
                        p.children.push(n);
                    }
                }
            }
            continue;
        }
        let empty = inner.ends_with('/');
        let name = inner.trim_end_matches('/').split_whitespace().next().unwrap_or("").to_string();
        let node = Node { name, ..Default::default() };
        if empty {
            if let Some(p) = stack.last_mut() {
                p.children.push(node);
            }
        } else {
            stack.push(node);
        }
    }
    while stack.len() > 1 {
        let n = stack.pop().unwrap_or_default();
        if let Some(p) = stack.last_mut() {
            p.children.push(n);
        }
    }
    stack.pop().unwrap_or_default()
}

fn set(d: &mut Value, k: &str, v: Option<String>) {
    if let Some(v) = v.filter(|v| !v.is_empty()) {
        d[k] = json!(v);
    }
}

fn year_of(s: &str) -> Option<i64> {
    let digits: String = s.chars().skip_while(|c| !c.is_ascii_digit()).take(4).collect();
    digits.parse().ok().filter(|y| (1000..3000).contains(y))
}

// ── Papers ───────────────────────────────────────────────────────────────────

/// Papers 2/3: each `publication` of the citation (not the journal in its `bundle`).
pub fn papers_items(instr: &str) -> (Vec<CiteItemRef>, Vec<Value>) {
    let (mut items, mut embedded) = (Vec::new(), Vec::new());
    let Some(start) = instr.find("<citation") else { return (items, embedded) };
    let root = parse_xml(&instr[start..]);
    let Some(cit) = root.child("citation") else { return (items, embedded) };
    for p in cit.child("publications").into_iter().flat_map(|ps| ps.children_named("publication")) {
        let Some(uuid) = p.text_of("uuid") else { continue };
        let id = format!("papers:{uuid}");
        items.push(CiteItemRef { id: id.clone(), ..Default::default() });
        let mut d = json!({"id": id});
        set(&mut d, "title", p.text_of("title"));
        set(&mut d, "DOI", p.text_of("doi"));
        set(&mut d, "PMID", p.text_of("pmid"));
        set(&mut d, "ISBN", p.text_of("isbn"));
        set(&mut d, "volume", p.text_of("volume"));
        set(&mut d, "issue", p.text_of("number"));
        set(&mut d, "publisher", p.text_of("publisher"));
        set(&mut d, "URL", p.text_of("url"));
        set(&mut d, "citation-key", p.text_of("citekey"));
        let pages = match (p.text_of("startpage"), p.text_of("endpage")) {
            (Some(a), Some(b)) => Some(format!("{a}-{b}")),
            (a, _) => a,
        };
        set(&mut d, "page", pages);
        // `publication_date` is `99YYYYMMDD…`.
        if let Some(y) = p.text_of("publication_date").and_then(|s| s.get(2..6).and_then(|y| y.parse::<i64>().ok())) {
            d["issued"] = json!({"date-parts": [[y]]});
        }
        if let Some(t) = p.path(&["bundle", "publication"]).and_then(|b| b.text_of("title")) {
            d["container-title"] = json!(t);
        }
        let authors: Vec<Value> = p
            .child("authors")
            .into_iter()
            .flat_map(|a| a.children_named("author"))
            .filter_map(|a| match (a.text_of("lastName"), a.text_of("firstName")) {
                (Some(l), Some(f)) => Some(json!({"family": l, "given": f})),
                (Some(l), None) => Some(json!({"family": l})),
                _ => a.text_of("fullName").or_else(|| a.text_of("name")).map(|n| json!({"literal": n})),
            })
            .collect();
        if !authors.is_empty() {
            d["author"] = json!(authors);
        }
        embedded.push(d);
    }
    (items, embedded)
}

// ── Paperpile ────────────────────────────────────────────────────────────────

/// Paperpile: the works of the cluster's `metadata`, by id, with locator, prefix and suffix.
pub fn paperpile_items(instr: &str) -> Vec<CiteItemRef> {
    let Some(start) = instr.find("<metadata") else { return Vec::new() };
    let root = parse_xml(&instr[start..]);
    let Some(meta) = root.child("metadata") else { return Vec::new() };
    meta.children_named("citation")
        .filter_map(|c| {
            let id = c.text_of("id")?;
            Some(CiteItemRef {
                id: format!("paperpile:{id}"),
                locator: c.text_of("locator"),
                label: c.text_of("locator").and(c.text_of("locator_label")),
                prefix: c.text_of("prefix"),
                suffix: c.text_of("suffix"),
                suppress_author: c.text_of("no_author").filter(|v| v.eq_ignore_ascii_case("true")).map(|_| true),
                ..Default::default()
            })
        })
        .collect()
}

// ── Citavi 5 ─────────────────────────────────────────────────────────────────

fn citavi_type(t: &str) -> &'static str {
    match t {
        "JournalArticle" | "NewspaperArticle" => "article-journal",
        "Book" | "BookEdited" => "book",
        "Contribution" => "chapter",
        "ConferenceProceedings" => "paper-conference",
        "Thesis" => "thesis",
        "InternetDocument" => "webpage",
        _ => "document",
    }
}

/// Citavi 5 (`ADDIN CITAVI.PLACEHOLDER <uuid> <base64 XML>`): its entries' references.
pub fn citavi5_items(instr: &str) -> (Vec<CiteItemRef>, Vec<Value>) {
    let (mut items, mut embedded) = (Vec::new(), Vec::new());
    let words: Vec<&str> = instr.split_whitespace().collect();
    // ADDIN CITAVI.PLACEHOLDER <uuid> <base64…> (the base64 may be split by spaces).
    let b64: String = words.iter().skip(3).copied().collect();
    let Some(xml) = crate::package::lenient_base64(&b64).and_then(|b| String::from_utf8(b).ok()) else { return (items, embedded) };
    let root = parse_xml(xml.trim_start_matches('\u{feff}'));
    let Some(ph) = root.child("Placeholder") else { return (items, embedded) };
    for e in ph.child("Entries").into_iter().flat_map(|es| es.children_named("Entry")) {
        let r = e.child("Reference");
        let Some(rid) = e.text_of("ReferenceId").or_else(|| r.and_then(|r| r.text_of("Id"))) else { continue };
        let id = format!("citavi:{rid}");
        let locator = match (e.text_of("StartPage"), e.text_of("EndPage")) {
            (Some(a), Some(b)) if a != b => Some(format!("{a}-{b}")),
            (a, _) => a,
        };
        items.push(CiteItemRef { id: id.clone(), locator, prefix: e.text_of("Prefix"), suffix: e.text_of("Suffix"), ..Default::default() });
        let Some(r) = r else { continue };
        let mut d = json!({"id": id, "type": citavi_type(&r.text_of("ReferenceTypeId").unwrap_or_default())});
        set(&mut d, "title", r.text_of("Title"));
        set(&mut d, "DOI", r.text_of("Doi"));
        set(&mut d, "ISBN", r.text_of("Isbn"));
        set(&mut d, "PMID", r.text_of("PubMedId"));
        set(&mut d, "volume", r.text_of("Volume"));
        set(&mut d, "issue", r.text_of("Number"));
        set(&mut d, "publisher-place", r.text_of("PlaceOfPublication"));
        set(&mut d, "URL", r.text_of("OnlineAddress"));
        set(&mut d, "publisher", r.path(&["Publishers", "Publisher"]).and_then(|p| p.text_of("Name")));
        let pages = match (r.text_of("StartPage"), r.text_of("EndPage")) {
            (Some(a), Some(b)) => Some(format!("{a}-{b}")),
            (a, _) => a,
        };
        set(&mut d, "page", pages);
        if let Some(y) = r.text_of("Year").and_then(|y| year_of(&y)) {
            d["issued"] = json!({"date-parts": [[y]]});
        }
        let container = r
            .path(&["Periodical"])
            .and_then(|p| p.text_of("Name"))
            .or_else(|| r.path(&["ParentReference", "Reference"]).and_then(|p| p.text_of("Title")));
        set(&mut d, "container-title", container);
        let authors: Vec<Value> = r
            .child("Authors")
            .into_iter()
            .flat_map(|a| a.children_named("Person"))
            .filter_map(|a| match (a.text_of("LastName"), a.text_of("FirstName")) {
                (Some(l), Some(f)) => Some(json!({"family": l, "given": f})),
                (Some(l), None) => Some(json!({"family": l})),
                _ => None,
            })
            .collect();
        if !authors.is_empty() {
            d["author"] = json!(authors);
        }
        embedded.push(d);
    }
    (items, embedded)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn managers_are_named_from_their_fields() {
        assert_eq!(other_manager(" ADDIN PAPERS2_CITATIONS <citation></citation>").as_deref(), Some("Papers"));
        assert_eq!(other_manager("ADDIN paperpile_citation <clusterId>X</clusterId>").as_deref(), Some("Paperpile"));
        assert_eq!(other_manager("ADDIN RW.CITE{{12 Doe 2020}}").as_deref(), Some("RefWorks"));
        assert_eq!(other_manager(r#"ADDIN ACME_CSL_CITATION {"citationItems":[]}"#).as_deref(), Some("ACME"));
        assert_eq!(other_manager(r#"ADDIN Foo {"citationItems":[{"id":1}]}"#).as_deref(), Some("Foo"));
        for not in ["ADDIN paperpile_bibliography", "ADDIN EN.REFLIST", "ADDIN ZOTERO_BIBL {}", "ADDIN CNKISM.UserStyle", "ADDIN ZOTERO_TEMP", "PAGE"]
        {
            assert_eq!(other_manager(not), None, "{not}");
        }
    }

    #[test]
    fn payloads_give_their_works() {
        let papers = "ADDIN PAPERS2_CITATIONS <citation><uuid>C1</uuid><priority>0</priority><publications><publication><uuid>P1</uuid><volume>49</volume><doi>10.1/x</doi><startpage>41</startpage><publication_date>99200604001200000000220000</publication_date><title>Exploratory Search</title><endpage>46</endpage><bundle><publication><title>Communications</title><type>-100</type><uuid>B1</uuid></publication></bundle><authors><author><firstName>Gary</firstName><lastName>Marchionini</lastName></author></authors></publication></publications><cites></cites></citation>";
        let (items, emb) = papers_items(papers);
        assert_eq!(items[0].id, "papers:P1");
        assert_eq!(emb[0]["DOI"], json!("10.1/x"));
        assert_eq!(emb[0]["container-title"], json!("Communications"));
        assert_eq!(emb[0]["issued"]["date-parts"][0][0], json!(2006));
        assert_eq!(emb[0]["page"], json!("41-46"));
        assert_eq!(emb[0]["author"][0]["family"], json!("Marchionini"));
        let pp = "ADDIN paperpile_citation <clusterId>Q4</clusterId><version>0.6.12</version><metadata><citation><id>33854c85</id><no_author/><prefix/><suffix/><locator>2</locator><locator_label>page</locator_label></citation></metadata> \\* MERGEFORMAT";
        let items = paperpile_items(pp);
        assert_eq!(
            (items[0].id.as_str(), items[0].locator.as_deref(), items[0].label.as_deref(), items[0].suppress_author),
            ("paperpile:33854c85", Some("2"), Some("page"), None)
        );
    }
}
