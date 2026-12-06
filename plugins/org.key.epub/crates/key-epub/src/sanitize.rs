// A chapter made safe to show: only text and the elements that shape it are kept. No scripts,
// styles, frames, forms, media or event handlers; no remote loads (an `img` shows only a
// picture of the book itself, inlined as a `data:` URL, the only kind the reader's frame
// loads); links inside the book point at the chapter's place on the book's page, links out keep
// their http(s) address (the reader opens them in a browser tab). Ids are prefixed with the
// chapter (`c3-note1`), so chapters on one page never share one.
//
// The text is kept exactly as the chapter has it (line breaks normalised as an HTML parser
// does), so the page the reader shows has the text the book's offsets, chunks and CFIs count.
use crate::xml::{Element, Node};
use std::collections::HashMap;

/// Elements kept as they are.
const KEPT: &[&str] = &[
    "p", "div", "span", "section", "article", "aside", "header", "footer", "nav", "main", "figure", "figcaption", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "code",
    "em", "strong", "b", "i", "u", "s", "sub", "sup", "small", "big", "mark", "br", "hr", "ul", "ol", "li", "dl", "dt", "dd", "table", "thead", "tbody", "tfoot", "tr", "th", "td",
    "caption", "colgroup", "col", "a", "img", "abbr", "cite", "q", "dfn", "kbd", "samp", "var", "time", "ruby", "rt", "rp", "bdi", "bdo", "del", "ins", "wbr", "details", "summary",
    "address", "center", "tt", "strike",
];
/// Elements dropped with everything in them.
const DROPPED: &[&str] = &[
    "script", "style", "iframe", "frame", "frameset", "object", "embed", "applet", "form", "input", "button", "select", "option", "textarea", "noscript", "template", "link", "meta",
    "base", "audio", "video", "source", "track", "canvas", "head", "title", "portal", "dialog", "annotation", "annotation-xml", "param", "map", "area", "slot",
];
/// Attributes kept on any kept element (ids are rewritten, links and pictures checked).
const ATTRIBUTES: &[&str] = &["title", "lang", "dir", "colspan", "rowspan", "alt", "start", "reversed", "datetime", "abbr", "scope", "span", "value"];
pub const VOID: &[&str] = &["br", "hr", "img", "col", "wbr"];
/// Where text that is not whitespace would be moved by an HTML parser (out of the table).
const TABLE_PARTS: &[&str] = &["table", "thead", "tbody", "tfoot", "tr", "colgroup"];

/// How a chapter's links and pictures are made: the chapter number of a book file, and a
/// picture of the book as a `data:` URL (`None` when it is not one, or is too large).
pub struct Context<'a> {
    pub chapter: usize,
    /// The chapter's entry name, to resolve its relative links against.
    pub path: &'a str,
    /// Entry name → chapter number.
    pub chapters: &'a HashMap<String, usize>,
    pub picture: &'a mut dyn FnMut(&str) -> Option<String>,
}

/// An id as it is on the book's page.
pub fn chapter_id(chapter: usize, id: Option<&str>) -> String {
    match id.filter(|id| !id.is_empty()) {
        Some(id) => format!("c{chapter}-{}", id.chars().filter(|c| !c.is_whitespace()).take(200).collect::<String>()),
        None => format!("c{chapter}"),
    }
}

fn normal_text(text: &str) -> String {
    text.replace("\r\n", "\n").replace('\r', "\n").replace('\0', "")
}

/// The body's content made safe, as the children of the chapter's section.
pub fn sanitize_body(body: &Element, cx: &mut Context) -> Vec<Node> {
    let mut out = Vec::new();
    children(body, cx, &mut out, false, "section");
    merge_text(&mut out);
    out
}

fn children(parent: &Element, cx: &mut Context, out: &mut Vec<Node>, in_link: bool, context: &str) {
    for child in &parent.children {
        match child {
            Node::Text(t) => {
                let text = normal_text(t);
                // Text an HTML parser would move out of a table is left out.
                if TABLE_PARTS.contains(&context) && !text.chars().all(char::is_whitespace) {
                    continue;
                }
                if !text.is_empty() {
                    out.push(Node::Text(text));
                }
            }
            Node::Element(e) => element(e, cx, out, in_link, context),
        }
    }
}

fn element(e: &Element, cx: &mut Context, out: &mut Vec<Node>, in_link: bool, context: &str) {
    let name = e.name.as_str();
    if DROPPED.contains(&name) {
        return;
    }
    if name == "svg" {
        // A picture drawn as SVG (a cover page's `<svg><image href>`): its pictures only.
        let mut images = Vec::new();
        e.find_all("image", &mut images);
        for image in images {
            if let Some(src) = image.attr_local("href").and_then(|h| picture(cx, h)) {
                out.push(Node::Element(Element { name: "img".into(), attrs: vec![("src".into(), src), ("alt".into(), String::new())], children: Vec::new() }));
            }
        }
        return;
    }
    // Unknown elements (MathML, `epub:switch`, custom ones) give way to their content; so does
    // a link inside a link.
    if !KEPT.contains(&name) || (name == "a" && in_link) {
        children(e, cx, out, in_link, context);
        return;
    }
    let mut attrs: Vec<(String, String)> = Vec::new();
    if let Some(id) = e.attr("id") {
        attrs.push(("id".into(), chapter_id(cx.chapter, Some(id))));
    }
    for (key, value) in &e.attrs {
        let key = key.as_str();
        if ATTRIBUTES.contains(&key) && value.len() < 4096 {
            attrs.push((key.to_string(), value.clone()));
        } else if key == "xml:lang" && !e.attrs.iter().any(|(k, _)| k == "lang") {
            attrs.push(("lang".into(), value.clone()));
        } else if key == "epub:type" && value.len() < 256 {
            // What the part is (a footnote, a note reference): kept as data for the reader.
            attrs.push(("data-epub-type".into(), value.clone()));
        } else if name == "ol" && key == "type" && value.len() < 4 {
            attrs.push(("type".into(), value.clone()));
        }
    }
    if name == "img" {
        let Some(src) = e.attr("src").and_then(|s| picture(cx, s)) else { return };
        attrs.push(("src".into(), src));
        if !attrs.iter().any(|(k, _)| k == "alt") {
            attrs.push(("alt".into(), String::new()));
        }
        out.push(Node::Element(Element { name: "img".into(), attrs, children: Vec::new() }));
        return;
    }
    if name == "a" {
        if let Some(href) = e.attr("href").and_then(|h| link(cx, h)) {
            attrs.push(("href".into(), href));
        }
    }
    let mut kept = Element { name: name.to_string(), attrs, children: Vec::new() };
    if !VOID.contains(&name) {
        children(e, cx, &mut kept.children, in_link || name == "a", name);
        merge_text(&mut kept.children);
    }
    out.push(Node::Element(kept));
}

/// A link's target on the book's page (`#c3`, `#c3-note1`), or the web address it names.
fn link(cx: &Context, href: &str) -> Option<String> {
    let href = href.trim();
    let lower = href.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("mailto:") {
        return (href.len() < 4096 && !href.chars().any(char::is_control)).then(|| href.to_string());
    }
    if let Some(fragment) = href.strip_prefix('#') {
        return Some(format!("#{}", chapter_id(cx.chapter, Some(&crate::archive::percent_decode(fragment)))));
    }
    let path = crate::archive::resolve(cx.path, href)?;
    let chapter = *cx.chapters.get(&path)?;
    let fragment = href.split_once('#').map(|(_, f)| crate::archive::percent_decode(f));
    Some(format!("#{}", chapter_id(chapter, fragment.as_deref())))
}

fn picture(cx: &mut Context, src: &str) -> Option<String> {
    let path = crate::archive::resolve(cx.path, src.trim())?;
    (cx.picture)(&path)
}

fn merge_text(nodes: &mut Vec<Node>) {
    let mut out: Vec<Node> = Vec::with_capacity(nodes.len());
    for node in nodes.drain(..) {
        match (out.last_mut(), node) {
            (Some(Node::Text(last)), Node::Text(t)) => last.push_str(&t),
            (_, node) => out.push(node),
        }
    }
    *nodes = out;
}

// ── HTML ─────────────────────────────────────────────────────────────────────

fn escape_text(text: &str, out: &mut String) {
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            c => out.push(c),
        }
    }
}

fn escape_attr(text: &str, out: &mut String) {
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '"' => out.push_str("&quot;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            c => out.push(c),
        }
    }
}

/// The nodes as HTML (the HTML serialisation: a `pre` starting with a line break gets one more,
/// which the parser takes away again).
pub fn to_html(nodes: &[Node], out: &mut String) {
    for node in nodes {
        match node {
            Node::Text(t) => escape_text(t, out),
            Node::Element(e) => element_html(e, out),
        }
    }
}

pub fn element_html(e: &Element, out: &mut String) {
    out.push('<');
    out.push_str(&e.name);
    for (key, value) in &e.attrs {
        out.push(' ');
        out.push_str(key);
        out.push_str("=\"");
        escape_attr(value, out);
        out.push('"');
    }
    out.push('>');
    if VOID.contains(&e.name.as_str()) {
        return;
    }
    if e.name == "pre" && matches!(e.children.first(), Some(Node::Text(t)) if t.starts_with('\n')) {
        out.push('\n');
    }
    to_html(&e.children, out);
    out.push_str("</");
    out.push_str(&e.name);
    out.push('>');
}

/// The text of the nodes, in order (what the page's text index counts).
pub fn text_of(nodes: &[Node], out: &mut String) {
    for node in nodes {
        match node {
            Node::Text(t) => out.push_str(t),
            Node::Element(e) => text_of(&e.children, out),
        }
    }
}
