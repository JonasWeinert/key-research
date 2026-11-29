// A small XML reader for the bibliographic XML formats (EndNote XML, MODS): elements,
// attributes, entities and CDATA into a tree. Namespace prefixes are dropped (`mods:title`
// reads as `title`), since each format is read on its own. Plus escaping for the writers.

#[derive(Debug, Default)]
pub struct Node {
    pub name: String,
    pub attrs: Vec<(String, String)>,
    pub children: Vec<Node>,
    pub text: String,
}

impl Node {
    pub fn child(&self, name: &str) -> Option<&Node> {
        self.children.iter().find(|c| c.name == name)
    }
    pub fn all<'a>(&'a self, name: &'a str) -> impl Iterator<Item = &'a Node> + 'a {
        self.children.iter().filter(move |c| c.name == name)
    }
    pub fn attr(&self, name: &str) -> Option<&str> {
        self.attrs.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str())
    }
    /// The text of the element and everything inside it.
    pub fn content(&self) -> String {
        let mut out = self.text.clone();
        for child in &self.children {
            out.push_str(&child.content());
        }
        out
    }
    pub fn path(&self, path: &[&str]) -> Option<&Node> {
        let mut node = self;
        for name in path {
            node = node.child(name)?;
        }
        Some(node)
    }
    pub fn text_at(&self, path: &[&str]) -> Option<String> {
        self.path(path).map(|n| n.content().trim().to_string()).filter(|t| !t.is_empty())
    }
    /// Every element called `name` at any depth, outermost first (not looking inside a match).
    pub fn find_all<'a>(&'a self, name: &str, out: &mut Vec<&'a Node>) {
        for child in &self.children {
            if child.name == name {
                out.push(child);
            } else {
                child.find_all(name, out);
            }
        }
    }
}

fn entities(text: &str) -> String {
    if !text.contains('&') {
        return text.to_string();
    }
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        let tail = &rest[at..];
        let Some(end) = tail.find(';').filter(|e| *e < 12) else {
            out.push('&');
            rest = &tail[1..];
            continue;
        };
        let entity = &tail[1..end];
        let decoded = match entity {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            e if e.starts_with("#x") => u32::from_str_radix(&e[2..], 16).ok().and_then(char::from_u32),
            e if e.starts_with('#') => e[1..].parse().ok().and_then(char::from_u32),
            _ => None,
        };
        match decoded {
            Some(c) => out.push(c),
            None => out.push_str(&tail[..=end]),
        }
        rest = &tail[end + 1..];
    }
    out.push_str(rest);
    out
}

fn local(name: &str) -> &str {
    name.rsplit(':').next().unwrap_or(name)
}

/// The document as a tree under a `#root` node.
pub fn parse(text: &str) -> Result<Node, String> {
    let mut stack = vec![Node { name: "#root".into(), ..Default::default() }];
    let mut rest = text;
    while !rest.is_empty() {
        let Some(at) = rest.find('<') else {
            stack.last_mut().unwrap().text.push_str(&entities(rest));
            break;
        };
        if at > 0 {
            stack.last_mut().unwrap().text.push_str(&entities(&rest[..at]));
        }
        rest = &rest[at..];
        if let Some(body) = rest.strip_prefix("<![CDATA[") {
            let end = body.find("]]>").ok_or("Unclosed CDATA section")?;
            stack.last_mut().unwrap().text.push_str(&body[..end]);
            rest = &body[end + 3..];
            continue;
        }
        if let Some(body) = rest.strip_prefix("<!--") {
            let end = body.find("-->").ok_or("Unclosed comment")?;
            rest = &body[end + 3..];
            continue;
        }
        let end = rest.find('>').ok_or("Unclosed tag")?;
        let tag = &rest[1..end];
        rest = &rest[end + 1..];
        if tag.starts_with('?') || tag.starts_with('!') {
            continue;
        }
        if let Some(name) = tag.strip_prefix('/') {
            let node = stack.pop().ok_or("Unbalanced XML")?;
            if node.name != local(name.trim()) || stack.is_empty() {
                return Err(format!("Expected </{}> but found </{}>", node.name, name.trim()));
            }
            stack.last_mut().unwrap().children.push(node);
            continue;
        }
        let self_closing = tag.ends_with('/');
        let tag = tag.trim_end_matches('/');
        let (name, attrs_text) = tag.split_once(char::is_whitespace).unwrap_or((tag, ""));
        let mut attrs = Vec::new();
        let mut a = attrs_text;
        while let Some(eq) = a.find('=') {
            let key = local(a[..eq].trim()).to_string();
            let after = a[eq + 1..].trim_start();
            let quote = after.chars().next().unwrap_or('"');
            let close = after[1.min(after.len())..].find(quote).map(|p| p + 1).unwrap_or(after.len());
            attrs.push((key, entities(&after[1.min(after.len())..close])));
            a = &after[(close + 1).min(after.len())..];
        }
        let node = Node { name: local(name).to_string(), attrs, ..Default::default() };
        if self_closing {
            stack.last_mut().unwrap().children.push(node);
        } else {
            stack.push(node);
        }
    }
    while stack.len() > 1 {
        let node = stack.pop().unwrap();
        stack.last_mut().unwrap().children.push(node);
    }
    Ok(stack.pop().unwrap())
}

/// Text for element content or an attribute value. Characters XML 1.0 does not allow
/// (control characters other than tab and line breaks) are dropped.
pub fn escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\t' | '\n' | '\r' => out.push(c),
            c if (c as u32) < 0x20 || c == '\u{fffe}' || c == '\u{ffff}' => {}
            c => out.push(c),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_prefixes_entities_and_cdata() {
        let root = parse(r#"<?xml version="1.0"?><m:a xmlns:m="x" m:id="k&amp;1"><m:b>one &lt; two<![CDATA[ <raw> ]]></m:b><c/></m:a>"#).unwrap();
        let a = root.child("a").unwrap();
        assert_eq!(a.attr("id"), Some("k&1"));
        assert_eq!(a.text_at(&["b"]).as_deref(), Some("one < two <raw>"));
        assert!(a.child("c").is_some());
        assert_eq!(escape("a<b & \"c\"\u{1}"), "a&lt;b &amp; &quot;c&quot;");
    }
}
