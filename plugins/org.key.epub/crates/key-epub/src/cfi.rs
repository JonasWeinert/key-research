// EPUB Canonical Fragment Identifiers (EPUB CFI 1.1): a place in a book as a path. `/6` is the
// package's spine, `/4[ch1]` its second item (idref asserted), `!` steps into that chapter's
// document, `/4` is its body, even steps are elements (`/2` the first), odd steps the text
// before, between and after them, and `:12` a character offset (UTF-16 units, as readers count).
// A range is `epubcfi(parent,start,end)`.
//
// Key writes them over the chapter as it shows it (sanitised: elements it leaves out are not
// counted), and reads them the same way; a CFI written by another reader over the original
// document may not resolve, which is why every EPUB anchor keeps its quote too.
use crate::xml::Node;

/// A point in a chapter: the element steps from its body, the odd text step, and the offset.
#[derive(Clone, Debug, PartialEq)]
pub struct Point {
    pub steps: Vec<u32>,
    pub text_step: u32,
    pub offset: usize,
}

fn utf16_len(text: &str) -> usize {
    text.encode_utf16().count()
}

/// The point at text offset `offset` of the chapter `nodes` (the body's children). At a
/// boundary between text nodes, `forward` takes the start of the next (a range's start) and
/// otherwise the end of the previous (a range's end).
pub fn point_at(nodes: &[Node], offset: usize, forward: bool) -> Point {
    let mut pos = 0;
    let mut steps = Vec::new();
    if let Some(found) = walk(nodes, offset, forward, &mut pos, &mut steps) {
        return found;
    }
    // Past the end: the text after the body's last element.
    let elements = nodes.iter().filter(|n| matches!(n, Node::Element(_))).count() as u32;
    let last = nodes.last().map(|n| matches!(n, Node::Text(t) if !t.is_empty())).unwrap_or(false);
    let offset = if last { if let Some(Node::Text(t)) = nodes.last() { utf16_len(t) } else { 0 } } else { 0 };
    Point { steps: Vec::new(), text_step: 2 * elements + 1, offset }
}

fn walk(nodes: &[Node], target: usize, forward: bool, pos: &mut usize, steps: &mut Vec<u32>) -> Option<Point> {
    let mut elements = 0u32;
    for node in nodes {
        match node {
            Node::Text(t) => {
                let len = utf16_len(t);
                let end = *pos + len;
                if target >= *pos && (target < end || (target == end && !forward)) {
                    return Some(Point { steps: steps.clone(), text_step: 2 * elements + 1, offset: target - *pos });
                }
                *pos = end;
            }
            Node::Element(e) => {
                elements += 1;
                steps.push(2 * elements);
                if let Some(found) = walk(&e.children, target, forward, pos, steps) {
                    return Some(found);
                }
                steps.pop();
            }
        }
    }
    None
}

/// The text offset of a point in the chapter `nodes`; `None` when its path is not there.
pub fn offset_of(nodes: &[Node], point: &Point) -> Option<usize> {
    let mut pos = 0;
    let mut level = nodes;
    for &step in &point.steps {
        if step == 0 || step % 2 == 1 {
            return None;
        }
        let wanted = step / 2;
        let mut elements = 0;
        let mut next = None;
        for node in level {
            match node {
                Node::Text(t) => pos += utf16_len(t),
                Node::Element(e) => {
                    elements += 1;
                    if elements == wanted {
                        next = Some(&e.children);
                        break;
                    }
                    let mut inner = String::new();
                    crate::sanitize::text_of(&e.children, &mut inner);
                    pos += utf16_len(&inner);
                }
            }
        }
        level = next?;
    }
    // The odd step: the text after element `(step - 1) / 2` of this level.
    let after = (point.text_step.max(1) - 1) / 2;
    let mut elements = 0;
    let mut chunk = 0;
    let mut in_chunk = after == 0;
    for node in level {
        match node {
            Node::Element(e) => {
                if in_chunk {
                    break;
                }
                let mut inner = String::new();
                crate::sanitize::text_of(&e.children, &mut inner);
                pos += utf16_len(&inner);
                elements += 1;
                in_chunk = elements == after;
            }
            Node::Text(t) if in_chunk => chunk += utf16_len(t),
            Node::Text(t) => pos += utf16_len(t),
        }
    }
    if !in_chunk {
        return None;
    }
    Some(pos + point.offset.min(chunk))
}

// ── Writing and reading the string ──────────────────────────────────────────

fn escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        if matches!(c, '^' | '[' | ']' | '(' | ')' | ',' | ';' | '=') {
            out.push('^');
        }
        out.push(c);
    }
    out
}

fn local(point: &Point, from: usize) -> String {
    let mut out = String::new();
    for step in &point.steps[from..] {
        out.push_str(&format!("/{step}"));
    }
    out.push_str(&format!("/{}:{}", point.text_step, point.offset));
    out
}

/// The CFI of a range in spine item `spine` (zero-based, `idref`), from `start` to `end`.
pub fn write(spine: usize, idref: &str, start: &Point, end: &Point) -> String {
    let base = format!("/6/{}[{}]!/4", 2 * (spine + 1), escape(idref));
    if start == end {
        return format!("epubcfi({base}{})", local(start, 0));
    }
    let common = start.steps.iter().zip(&end.steps).take_while(|(a, b)| a == b).count();
    // When both points are in the same text node, the parent is its element.
    let mut parent = base;
    for step in &start.steps[..common] {
        parent.push_str(&format!("/{step}"));
    }
    format!("epubcfi({parent},{},{})", local(start, common), local(end, common))
}

#[derive(Clone, Debug, PartialEq)]
enum Token {
    Step(u32, Option<String>),
    Indirect,
    Offset(usize),
}

/// A parsed CFI: the spine item (zero-based) and its asserted idref, and the start and end
/// points in its chapter (the same point twice for a point CFI).
#[derive(Clone, Debug, PartialEq)]
pub struct Parsed {
    pub spine: usize,
    pub idref: Option<String>,
    pub start: Point,
    pub end: Point,
}

fn tokens(text: &str) -> Option<Vec<Token>> {
    let chars: Vec<char> = text.chars().collect();
    let mut out = Vec::new();
    let mut i = 0;
    let number = |i: &mut usize| -> Option<usize> {
        let start = *i;
        while *i < chars.len() && chars[*i].is_ascii_digit() {
            *i += 1;
        }
        chars[start..*i].iter().collect::<String>().parse().ok()
    };
    let assertion = |i: &mut usize| -> Option<String> {
        if chars.get(*i) != Some(&'[') {
            return None;
        }
        *i += 1;
        let mut out = String::new();
        while *i < chars.len() && chars[*i] != ']' {
            if chars[*i] == '^' && *i + 1 < chars.len() {
                *i += 1;
            }
            out.push(chars[*i]);
            *i += 1;
        }
        *i += 1;
        Some(out)
    };
    while i < chars.len() {
        match chars[i] {
            '/' => {
                i += 1;
                let n = number(&mut i)? as u32;
                let a = assertion(&mut i);
                out.push(Token::Step(n, a.map(|a| a.split(';').next().unwrap_or("").to_string()).filter(|a| !a.is_empty())));
            }
            '!' => {
                i += 1;
                out.push(Token::Indirect);
            }
            ':' => {
                i += 1;
                out.push(Token::Offset(number(&mut i)?));
                let _ = assertion(&mut i);
            }
            // Temporal and spatial offsets do not place text.
            '~' | '@' => {
                i += 1;
                while i < chars.len() && (chars[i].is_ascii_digit() || matches!(chars[i], '.' | ':')) {
                    i += 1;
                }
            }
            _ => return None,
        }
    }
    Some(out)
}

/// The top-level parts of `epubcfi(…)` (split at commas outside assertions).
fn parts(cfi: &str) -> Option<Vec<String>> {
    let inner = cfi.trim().strip_prefix("epubcfi(")?.strip_suffix(')')?;
    let mut out = vec![String::new()];
    let mut depth = 0;
    let mut escaped = false;
    for c in inner.chars() {
        if escaped {
            escaped = false;
            out.last_mut()?.push(c);
            continue;
        }
        match c {
            '^' => {
                escaped = true;
                out.last_mut()?.push(c);
            }
            '[' => {
                depth += 1;
                out.last_mut()?.push(c);
            }
            ']' => {
                depth -= 1;
                out.last_mut()?.push(c);
            }
            ',' if depth == 0 => out.push(String::new()),
            c => out.last_mut()?.push(c),
        }
    }
    matches!(out.len(), 1 | 3).then_some(out)
}

fn point(tokens: &[Token]) -> Option<Point> {
    let mut steps = Vec::new();
    let mut offset = 0;
    for (i, token) in tokens.iter().enumerate() {
        match token {
            Token::Step(n, _) => steps.push(*n),
            Token::Offset(o) if i == tokens.len() - 1 => offset = *o,
            _ => return None,
        }
    }
    // A path that ends at an element points at its start: the text before its first child.
    let text_step = match steps.last() {
        Some(last) if last % 2 == 1 => steps.pop()?,
        _ => 1,
    };
    Some(Point { steps, text_step, offset })
}

pub fn parse(cfi: &str) -> Option<Parsed> {
    let parts = parts(cfi)?;
    let parent = tokens(&parts[0])?;
    // `/6/N[idref]!/4…`: the spine, its item, into the chapter, its body.
    let (spine, idref, rest) = match parent.as_slice() {
        [Token::Step(6, _), Token::Step(n, idref), Token::Indirect, Token::Step(4, _), rest @ ..] if *n >= 2 && n % 2 == 0 => ((*n / 2 - 1) as usize, idref.clone(), rest.to_vec()),
        _ => return None,
    };
    let (start, end) = if parts.len() == 3 {
        let mut a = rest.clone();
        a.extend(tokens(&parts[1])?);
        let mut b = rest;
        b.extend(tokens(&parts[2])?);
        (point(&a)?, point(&b)?)
    } else {
        let p = point(&rest)?;
        (p.clone(), p)
    };
    Some(Parsed { spine, idref, start, end })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::xml::Element;

    fn el(name: &str, children: Vec<Node>) -> Node {
        Node::Element(Element { name: name.into(), attrs: Vec::new(), children })
    }
    fn t(text: &str) -> Node {
        Node::Text(text.into())
    }

    #[test]
    fn points_round_trip_through_their_path() {
        // <h1>Title</h1>\n<p>One <em>two</em> three</p>
        let nodes = vec![el("h1", vec![t("Title")]), t("\n"), el("p", vec![t("One "), el("em", vec![t("two")]), t(" three")])];
        for offset in 0..=19 {
            for forward in [true, false] {
                let p = point_at(&nodes, offset, forward);
                assert_eq!(offset_of(&nodes, &p), Some(offset), "{offset} {forward} {p:?}");
            }
        }
        assert_eq!(point_at(&nodes, 10, true), Point { steps: vec![4, 2], text_step: 1, offset: 0 });
        assert_eq!(point_at(&nodes, 10, false), Point { steps: vec![4], text_step: 1, offset: 4 });
    }

    #[test]
    fn writes_and_parses_ranges_and_points() {
        let a = Point { steps: vec![4], text_step: 1, offset: 2 };
        let b = Point { steps: vec![4], text_step: 3, offset: 1 };
        let cfi = write(1, "ch[2]", &a, &b);
        assert_eq!(cfi, "epubcfi(/6/4[ch^[2^]]!/4/4,/1:2,/3:1)");
        let parsed = parse(&cfi).unwrap();
        assert_eq!((parsed.spine, parsed.idref.as_deref(), &parsed.start, &parsed.end), (1, Some("ch[2]"), &a, &b));
        let point = write(0, "c", &a, &a);
        assert_eq!(point, "epubcfi(/6/2[c]!/4/4/1:2)");
        assert_eq!(parse(&point).unwrap().start, a);
        assert!(parse("epubcfi(/6/4!/2)").is_none());
        assert!(parse("not a cfi").is_none());
    }
}
