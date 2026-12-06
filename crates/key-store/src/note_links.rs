// Links in a note's Markdown: `[label](key://<kind>/<id>#<anchor>)` mentions, the editor's
// ```source cards and ```quote blocks. Each becomes a row in key-store's links table with
// the sentence around it, so backlinks can show where an item was mentioned. The library records
// them whenever a note is saved (search's indexing need not be on); search reads the same
// Markdown helpers to cut a note into passages.
use crate::{ItemRef, LinkInput};

pub const LINK_SCHEME: &str = "key://";
const KINDS: [&str; 5] = ["source", "note", "canvas", "record", "file"];
const CONTEXT_CHARS: usize = 240;

pub fn note_links(note_id: &str, markdown: &str) -> Vec<LinkInput> {
    let from = ItemRef::new("note", note_id, None);
    let mut links = Vec::new();
    // Open fences: their marker, whether the body is code, and a quote waiting for its body.
    let mut fences: Vec<(String, bool)> = Vec::new();
    let mut quote: Option<(ItemRef, Vec<String>)> = None;
    for line in markdown.lines() {
        let in_code = fences.last().is_some_and(|(_, code)| *code);
        if let Some((marker, info)) = fence(line) {
            let closes = fences.last().is_some_and(|(open, _)| marker.starts_with(open.as_str()) && info.is_empty());
            if closes {
                fences.pop();
                if let Some((to, body)) = quote.take() {
                    let text = inline(&body.join(" "));
                    links.push(LinkInput { from: from.clone(), to, label: None, context: Some(clip(&text)) });
                }
                continue;
            }
            if !in_code {
                let name = info.split_whitespace().next().unwrap_or("");
                fences.push((marker.to_string(), !NOTE_FENCES.contains(&name)));
                match name {
                    "source" => {
                        if let Some(id) = attribute(info, "id").filter(|id| !id.is_empty()) {
                            links.push(LinkInput { from: from.clone(), to: ItemRef::new("source", &id, None), label: None, context: None });
                        }
                    }
                    "quote" => {
                        if let Some(id) = attribute(info, "source").filter(|id| !id.is_empty()) {
                            let anchor = attribute(info, "highlight")
                                .map(|h| format!("highlight:{h}"))
                                .or_else(|| attribute(info, "page").filter(|p| p.parse::<i64>().is_ok()).map(|p| format!("page:{p}")));
                            quote = Some((ItemRef { kind: "source".into(), id, anchor }, Vec::new()));
                        }
                    }
                    _ => {}
                }
                continue;
            }
        }
        if in_code {
            continue;
        }
        if let Some((_, body)) = quote.as_mut() {
            body.push(line.trim().to_string());
        }
        let context = || clip(inline(line.trim().trim_start_matches(['#', '>', ' '])).trim());
        for (label, to) in inline_links(line) {
            links.push(LinkInput { from: from.clone(), to, label: Some(label), context: Some(context()) });
        }
    }
    // An unclosed quote still links.
    if let Some((to, body)) = quote {
        links.push(LinkInput { from, to, label: None, context: Some(clip(&inline(&body.join(" ")))) });
    }
    links
}

/// `key://source/abc#page:3` → the item and its anchor. Older notes wrote `?page=3`. A link
/// to Key's public reference page names its source too (`public_href`).
pub fn parse_href(href: &str) -> Option<ItemRef> {
    if let Some(item) = public_href(href) {
        return Some(item);
    }
    let rest = href.strip_prefix(LINK_SCHEME)?;
    let (kind, rest) = rest.split_once('/')?;
    if !KINDS.contains(&kind) {
        return None;
    }
    let end = rest.find(['?', '#']).unwrap_or(rest.len());
    let id = percent_decode(&rest[..end]);
    if id.is_empty() {
        return None;
    }
    let tail = &rest[end..];
    let anchor = if let Some(fragment) = tail.split_once('#').map(|(_, f)| f) {
        Some(percent_decode(fragment)).filter(|a| !a.is_empty())
    } else {
        tail.strip_prefix("?page=").filter(|p| p.parse::<i64>().is_ok()).map(|p| format!("page:{p}"))
    };
    Some(ItemRef { kind: kind.into(), id, anchor })
}

/// Key's public reference links, which notes' citations and copied source links carry
/// (docs/citation-links.md): `https://<host>/r/<public-id>?k=<source>&w=<workspace>&m=<metadata>`,
/// with `&cite=…` for a citation and `#<anchor>` for a place in it, name the source `k`. Read
/// as the renderer's `publicCitationSource` reads them (crates/key-citation-links builds them).
fn public_href(href: &str) -> Option<ItemRef> {
    if !href.starts_with("https://") || href.len() > 16_000 {
        return None;
    }
    let url = url::Url::parse(href).ok()?;
    if !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    let public = percent_decode(url.path().strip_prefix("/r/").filter(|p| !p.is_empty() && !p.contains('/'))?);
    if !(public == "-" || ["doi:", "isbn:", "arxiv:", "pmid:", "pmcid:", "url:"].iter().any(|p| public.len() > p.len() && public.starts_with(p))) {
        return None;
    }
    let one = |name: &str| {
        let values: Vec<String> = url.query_pairs().filter(|(k, _)| k == name).map(|(_, v)| v.into_owned()).collect();
        (values.len() == 1 && !values[0].is_empty()).then(|| values[0].clone())
    };
    let id = one("k")?;
    one("w")?;
    if !one("m")?.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
        return None;
    }
    let anchor = url.fragment().map(percent_decode).filter(|a| !a.is_empty());
    Some(ItemRef { kind: "source".into(), id, anchor })
}

/// Markdown links on one line whose target is a Key item, with their labels.
fn inline_links(line: &str) -> Vec<(String, ItemRef)> {
    let mut found = Vec::new();
    let mut from = 0;
    while let Some(at) = line[from..].find("](").map(|i| from + i) {
        let href_start = at + 2;
        let Some(href_end) = line[href_start..].find([')', ' ']).map(|i| href_start + i) else { break };
        let label_start = line[..at].rfind('[').map(|i| i + 1).unwrap_or(at);
        let href = &line[href_start..href_end];
        if let Some(item) = parse_href(href) {
            let label = inline(&line[label_start..at].replace("\\[", "[").replace("\\]", "]"));
            // A citation of several works names the others in its `cite` parameter; a link of a
            // citation written one link per work (`g=`) stands only for its own works (`n=`).
            let others: Vec<ItemRef> = own_ids(href).into_iter().filter(|id| *id != item.id).map(|id| ItemRef::new("source", &id, None)).collect();
            found.push((label.clone(), item));
            found.extend(others.into_iter().map(|other| (label.clone(), other)));
        }
        from = href_end;
    }
    found
}

/// The works a citation link names in its `cite` parameter
/// (`key://source/a?cite=[{"id":"a","locator":"4"},{"id":"b"}]`, percent-encoded).
pub fn cited_ids(href: &str) -> Vec<String> {
    let Some(query) = href.split('#').next().and_then(|h| h.split_once('?')).map(|(_, q)| q) else { return Vec::new() };
    let Some(value) = query.split('&').find_map(|pair| pair.strip_prefix("cite=")) else { return Vec::new() };
    let Ok(items) = serde_json::from_str::<Vec<serde_json::Value>>(&percent_decode(value)) else { return Vec::new() };
    let mut ids: Vec<String> = Vec::new();
    for id in items.iter().filter_map(|i| i.get("id").and_then(serde_json::Value::as_str)) {
        if !id.is_empty() && !ids.iter().any(|x| x == id) {
            ids.push(id.to_string());
        }
    }
    ids
}

/// The works one citation link stands for: all its `cite` works in the older one-link form,
/// only those its `n` names when the citation is written one link per work (`g=`).
fn own_ids(href: &str) -> Vec<String> {
    let query = href.split('#').next().and_then(|h| h.split_once('?')).map(|(_, q)| q).unwrap_or("");
    if !query.split('&').any(|p| p.starts_with("g=")) {
        return cited_ids(href);
    }
    let Some(value) = query.split('&').find_map(|pair| pair.strip_prefix("cite=")) else { return Vec::new() };
    let Ok(items) = serde_json::from_str::<Vec<serde_json::Value>>(&percent_decode(value)) else { return Vec::new() };
    let own = query.split('&').find_map(|p| p.strip_prefix("n=")).map(percent_decode).unwrap_or_else(|| "0".into());
    own.split(',').filter_map(|n| n.parse::<usize>().ok()).filter_map(|n| items.get(n)?.get("id")?.as_str().map(String::from)).collect()
}

fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Some(byte) = std::str::from_utf8(&bytes[i + 1..i + 3]).ok().and_then(|hex| u8::from_str_radix(hex, 16).ok()) {
                out.push(byte);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn clip(text: &str) -> String {
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if text.chars().count() <= CONTEXT_CHARS {
        return text;
    }
    format!("{}…", text.chars().take(CONTEXT_CHARS - 1).collect::<String>().trim_end())
}

/// The note editor's own fenced blocks; their bodies are Markdown (a video's title or link,
/// an image's caption), other fences are code.
pub const NOTE_FENCES: [&str; 6] = ["callout", "toggle", "source", "quote", "video", "image"];

/// A fence line: its marker (``` or ~~~, three or more) and the info after it.
pub fn fence(line: &str) -> Option<(&str, &str)> {
    let trimmed = line.trim_start();
    if line.len() - trimmed.len() > 3 {
        return None;
    }
    let mark = trimmed.chars().next().filter(|c| matches!(c, '`' | '~'))?;
    let length = trimmed.chars().take_while(|c| *c == mark).count();
    (length >= 3).then(|| (&trimmed[..length], trimmed[length..].trim()))
}

pub fn attribute(info: &str, name: &str) -> Option<String> {
    let rest = &info[info.find(&format!("{name}=\""))? + name.len() + 2..];
    let mut value = String::new();
    let mut chars = rest.chars();
    while let Some(c) = chars.next() {
        match c {
            '\\' => value.extend(chars.next()),
            '"' => return Some(value),
            _ => value.push(c),
        }
    }
    None
}

/// Inline Markdown to plain text: links keep their label, emphasis and code marks go.
pub fn inline(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(start) = rest.find('[') {
        let label_end = rest[start..].find("](").map(|i| start + i);
        let link_end = label_end.and_then(|l| rest[l..].find(')').map(|i| l + i));
        match (label_end, link_end) {
            (Some(label), Some(end)) => {
                // An image keeps its alt text the same way.
                out.push_str(rest[..start].strip_suffix('!').unwrap_or(&rest[..start]));
                out.push_str(&rest[start + 1..label]);
                rest = &rest[end + 1..];
            }
            _ => break,
        }
    }
    out.push_str(rest);
    let mut clean = out;
    for mark in ["**", "__", "~~", "`"] {
        clean = clean.replace(mark, "");
    }
    clean.replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn targets(links: &[LinkInput]) -> Vec<(String, String, Option<String>)> {
        links.iter().map(|l| (l.to.kind.clone(), l.to.id.clone(), l.to.anchor.clone())).collect()
    }

    #[test]
    fn finds_mentions_cards_and_quotes_with_their_context() {
        let md = "# Reading\n\nIncome matters, see [Palma 2022](key://source/s1) and [my plan](key://note/n2#heading:methods).\n\n```source id=\"s3\"\nSmith 2020 — A title\n```\n\n```quote source=\"s1\" page=\"4\" color=\"green\"\nA quoted line.\n```\n\n```python\nx = \"[no](key://source/zz)\"\n```\n\nOn the [board](key://canvas/c9) and [web](https://example.org).";
        let links = note_links("n1", md);
        assert_eq!(
            targets(&links),
            vec![
                ("source".into(), "s1".into(), None),
                ("note".into(), "n2".into(), Some("heading:methods".into())),
                ("source".into(), "s3".into(), None),
                ("source".into(), "s1".into(), Some("page:4".into())),
                ("canvas".into(), "c9".into(), None),
            ]
        );
        assert!(links.iter().all(|l| l.from == ItemRef::new("note", "n1", None)));
        assert_eq!(links[0].label.as_deref(), Some("Palma 2022"));
        assert_eq!(links[0].context.as_deref(), Some("Income matters, see Palma 2022 and my plan."));
        assert_eq!(links[3].context.as_deref(), Some("A quoted line."));
    }

    #[test]
    fn reads_hrefs_old_and_new() {
        assert_eq!(parse_href("key://source/abc"), Some(ItemRef::new("source", "abc", None)));
        assert_eq!(parse_href("key://source/abc?page=3"), Some(ItemRef::new("source", "abc", Some("page:3"))));
        assert_eq!(parse_href("key://source/abc#highlight%3Ah1"), Some(ItemRef::new("source", "abc", Some("highlight:h1"))));
        assert_eq!(parse_href("key://record/r%201"), Some(ItemRef::new("record", "r 1", None)));
        assert_eq!(parse_href("key://unknown/x"), None);
        assert_eq!(parse_href("https://x.org"), None);
        let cite = "key://source/a?cite=%5B%7B%22id%22%3A%22a%22%2C%22locator%22%3A%224%22%7D%2C%7B%22id%22%3A%22b%22%7D%5D";
        assert_eq!(parse_href(cite), Some(ItemRef::new("source", "a", None)));
        assert_eq!(cited_ids(cite), vec!["a".to_string(), "b".to_string()]);
    }

    #[test]
    fn public_reference_links_name_their_source() {
        let cite = "https://cite.example/r/doi%3A10.1%2Fx?k=a&w=ws&m=e30&cite=%5B%7B%22id%22%3A%22a%22%2C%22locator%22%3A%224%22%7D%2C%7B%22id%22%3A%22b%22%7D%5D";
        assert_eq!(parse_href(cite), Some(ItemRef::new("source", "a", None)));
        assert_eq!(cited_ids(cite), vec!["a".to_string(), "b".to_string()]);
        assert_eq!(parse_href("https://cite.example/r/-?k=a&w=ws&m=e30#page%3A3"), Some(ItemRef::new("source", "a", Some("page:3"))));
        // Not Key's: another path, a missing or repeated parameter, plain http, metadata not base64url.
        assert_eq!(parse_href("https://cite.example/x/-?k=a&w=ws&m=e30"), None);
        assert_eq!(parse_href("https://cite.example/r/-?k=a&m=e30"), None);
        assert_eq!(parse_href("https://cite.example/r/-?k=a&k=b&w=ws&m=e30"), None);
        assert_eq!(parse_href("http://cite.example/r/-?k=a&w=ws&m=e30"), None);
        assert_eq!(parse_href("https://cite.example/r/-?k=a&w=ws&m=e3%2B0"), None);
        assert_eq!(parse_href("https://cite.example/r/isbn%3A?k=a&w=ws&m=e30"), None);
        let md = format!("As shown [(Doe, 2020; Roe, 2021)]({cite}), and [a page](https://example.org/r/x).");
        let links = note_links("n1", &md);
        assert_eq!(targets(&links), vec![("source".into(), "a".into(), None), ("source".into(), "b".into(), None)]);
        assert_eq!(links[0].label.as_deref(), Some("(Doe, 2020; Roe, 2021)"));
    }

    #[test]
    fn citations_of_several_works_link_each() {
        let md = "As shown [(Doe, 2020; Roe, 2021)](key://source/a?cite=%5B%7B%22id%22%3A%22a%22%7D%2C%7B%22id%22%3A%22b%22%7D%5D).";
        let links = note_links("n1", md);
        assert_eq!(targets(&links), vec![("source".into(), "a".into(), None), ("source".into(), "b".into(), None)]);
        assert_eq!(links[1].label.as_deref(), Some("(Doe, 2020; Roe, 2021)"));
    }

    #[test]
    fn a_citation_written_one_link_per_work_links_each_work_once() {
        let cite = "cite=%5B%7B%22id%22%3A%22a%22%7D%2C%7B%22id%22%3A%22b%22%7D%5D";
        let md = format!("As shown [(Doe, 2020; ](key://source/a?{cite}&g=g1&n=0)[Roe, 2021)](key://source/b?{cite}&g=g1&n=1).");
        let links = note_links("n1", &md);
        assert_eq!(targets(&links), vec![("source".into(), "a".into(), None), ("source".into(), "b".into(), None)]);
    }
}
