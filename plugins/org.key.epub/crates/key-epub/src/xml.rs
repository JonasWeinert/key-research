// The book's XML (container.xml, the OPF, the NCX, the chapters' XHTML) as a small tree with its
// text in document order. Forgiving: a chapter that is not well-formed XML (HTML written as
// XHTML) is read with key-store's HTML tree builder instead, so it still shows.
use key_store::html_dom;
use quick_xml::Reader;
use quick_xml::events::{BytesStart, Event};

#[derive(Clone, Debug, PartialEq)]
pub enum Node {
    Element(Element),
    Text(String),
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Element {
    /// The local name, lower case (`svg:image` is `image`).
    pub name: String,
    /// Attribute names as written, lower case (`epub:type`, `xlink:href`), values decoded.
    pub attrs: Vec<(String, String)>,
    pub children: Vec<Node>,
}

/// Deeper than this, a document is not read further down (a malicious nesting).
const MAX_DEPTH: usize = 256;

impl Element {
    pub fn attr(&self, name: &str) -> Option<&str> {
        self.attrs.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str())
    }

    /// An attribute by its local name (`href` finds `xlink:href`).
    pub fn attr_local(&self, local: &str) -> Option<&str> {
        self.attr(local).or_else(|| self.attrs.iter().find(|(k, _)| k.rsplit(':').next() == Some(local)).map(|(_, v)| v.as_str()))
    }

    pub fn elements(&self) -> impl Iterator<Item = &Element> {
        self.children.iter().filter_map(|c| match c {
            Node::Element(e) => Some(e),
            Node::Text(_) => None,
        })
    }

    /// The first descendant (or itself) named `name`, depth first.
    pub fn find(&self, name: &str) -> Option<&Element> {
        if self.name == name {
            return Some(self);
        }
        self.elements().find_map(|e| e.find(name))
    }

    /// Every descendant named `name`, in document order.
    pub fn find_all<'a>(&'a self, name: &str, out: &mut Vec<&'a Element>) {
        for e in self.elements() {
            if e.name == name {
                out.push(e);
            }
            e.find_all(name, out);
        }
    }

    /// Its text, all descendants' in order.
    pub fn text(&self) -> String {
        let mut out = String::new();
        self.collect_text(&mut out);
        out
    }

    fn collect_text(&self, out: &mut String) {
        for child in &self.children {
            match child {
                Node::Text(t) => out.push_str(t),
                Node::Element(e) => e.collect_text(out),
            }
        }
    }
}

fn local(name: &[u8]) -> String {
    let name = String::from_utf8_lossy(name).to_lowercase();
    name.rsplit(':').next().unwrap_or("").to_string()
}

fn open(e: &BytesStart) -> Element {
    Element {
        name: local(e.name().as_ref()),
        attrs: e
            .html_attributes()
            .filter_map(Result::ok)
            .map(|a| {
                let value = a.unescape_value().map(|v| v.into_owned()).unwrap_or_else(|_| html_dom::decode(&String::from_utf8_lossy(&a.value)));
                (String::from_utf8_lossy(a.key.as_ref()).to_lowercase(), value)
            })
            .collect(),
        children: Vec::new(),
    }
}

fn push_text(stack: &mut [Element], text: &str) {
    if text.is_empty() {
        return;
    }
    let Some(top) = stack.last_mut() else { return };
    if let Some(Node::Text(last)) = top.children.last_mut() {
        last.push_str(text);
    } else {
        top.children.push(Node::Text(text.to_string()));
    }
}

/// The document as XML; `None` when it is not well-formed enough to trust.
pub fn parse_xml(text: &str) -> Option<Element> {
    let mut reader = Reader::from_str(text);
    let config = reader.config_mut();
    config.trim_text(false);
    config.expand_empty_elements = false;
    let mut stack: Vec<Element> = vec![Element { name: "#document".into(), ..Default::default() }];
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                if stack.len() > MAX_DEPTH {
                    return None;
                }
                stack.push(open(&e));
            }
            Ok(Event::Empty(e)) => {
                let node = open(&e);
                stack.last_mut()?.children.push(Node::Element(node));
            }
            Ok(Event::End(_)) => {
                if stack.len() < 2 {
                    return None;
                }
                let node = stack.pop()?;
                stack.last_mut()?.children.push(Node::Element(node));
            }
            Ok(Event::Text(t)) => push_text(&mut stack, &t.decode().ok()?),
            Ok(Event::CData(t)) => push_text(&mut stack, &t.decode().ok()?),
            Ok(Event::GeneralRef(r)) => {
                let resolved = match r.resolve_char_ref() {
                    Ok(Some(c)) => c.to_string(),
                    _ => {
                        let name = String::from_utf8_lossy(&r).to_string();
                        let written = format!("&{name};");
                        let decoded = html_dom::decode(&written);
                        if decoded == written { String::new() } else { decoded }
                    }
                };
                push_text(&mut stack, &resolved);
            }
            Ok(Event::Eof) => break,
            Err(_) => return None,
            Ok(_) => {}
        }
    }
    if stack.len() != 1 {
        return None;
    }
    stack.pop()
}

/// The document as HTML (key-store's forgiving tree builder), as the same tree.
pub fn parse_html(text: &str) -> Element {
    let dom = html_dom::Dom::parse(text);
    fn convert(dom: &html_dom::Dom, id: html_dom::NodeId, depth: usize) -> Option<Node> {
        let node = &dom.nodes[id];
        if node.tag.is_empty() {
            return Some(Node::Text(node.text.clone()));
        }
        if node.tag.starts_with('#') && id != html_dom::ROOT || depth > MAX_DEPTH {
            return None;
        }
        let name = node.tag.rsplit(':').next().unwrap_or("").to_lowercase();
        let mut element = Element { name, attrs: node.attrs.iter().map(|(k, v)| (k.to_lowercase(), v.clone())).collect(), children: Vec::new() };
        for &child in &node.children {
            match convert(dom, child, depth + 1) {
                Some(Node::Text(t)) => {
                    if let Some(Node::Text(last)) = element.children.last_mut() {
                        last.push_str(&t);
                    } else if !t.is_empty() {
                        element.children.push(Node::Text(t));
                    }
                }
                Some(n) => element.children.push(n),
                None => {}
            }
        }
        Some(Node::Element(element))
    }
    match convert(&dom, html_dom::ROOT, 0) {
        Some(Node::Element(mut root)) => {
            root.name = "#document".into();
            root
        }
        _ => Element { name: "#document".into(), ..Default::default() },
    }
}

/// A chapter: XML when it is, else HTML.
pub fn parse_document(text: &str) -> Element {
    parse_xml(text).unwrap_or_else(|| parse_html(text))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_xml_with_entities_and_html_that_is_not_xml() {
        let doc = parse_document(r#"<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><body><p>A &amp; B&#160;<em>c</em></p><br/></body></html>"#);
        let body = doc.find("body").unwrap();
        assert_eq!(body.text(), "A & B\u{a0}c");
        assert_eq!(body.elements().map(|e| e.name.as_str()).collect::<Vec<_>>(), ["p", "br"]);
        let loose = parse_document("<html><body><p>One<p>Two<br></body></html>");
        assert_eq!(loose.find("body").unwrap().text(), "OneTwo");
    }
}
