//! Rich comments (R21): a comment is note Markdown, the note editor's format (`serializeNote`;
//! the readers' older comment dialect, `**`, `_`, `` ` ``, is a subset of it). Both engines read
//! it into [`Para`]s of formatted [`Span`]s: bold, italic, strikethrough, code and links, a link
//! to a Key citation address ([`crate::cite::is_key_link`]) being a citation whose text is the
//! formatted citation. Word keeps the spans as runs, hyperlinks and citations; PowerPoint's file
//! holds [`plain_text`] and Key keeps the Markdown beside it.
//!
//! Comments are short: block structure is kept as text (a list item starts with `• ` or `1. `, a
//! heading is bold, a code block is code, a table row is its cells joined by ` | `).

use craft_flow::{FBlock, Inline, Kind};

/// Longest comment Markdown read (bytes); the rest is dropped.
pub const MAX_MARKDOWN: usize = 1 << 20;
/// Most paragraphs a comment keeps.
const MAX_PARAS: usize = 10_000;

/// Text in one formatting.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Span {
    /// `\n` is a line break inside the paragraph.
    pub text: String,
    pub bold: bool,
    pub italic: bool,
    pub strike: bool,
    pub code: bool,
    /// A hyperlink's address, or a citation's (`key://source/…`, the public citation page).
    pub link: Option<String>,
}

impl Span {
    pub fn plain(text: impl Into<String>) -> Span {
        Span { text: text.into(), ..Default::default() }
    }
    /// A Key citation: its link is a Key citation address.
    pub fn is_citation(&self) -> bool {
        self.link.as_deref().is_some_and(crate::cite::is_key_link)
    }
    fn same_format(&self, o: &Span) -> bool {
        (self.bold, self.italic, self.strike, self.code, &self.link) == (o.bold, o.italic, o.strike, o.code, &o.link)
    }
}

/// One paragraph of a comment.
pub type Para = Vec<Span>;

/// Note Markdown → paragraphs. Never fails: what isn't Markdown is text.
pub fn from_markdown(md: &str) -> Vec<Para> {
    let md = if md.len() > MAX_MARKDOWN {
        let mut end = MAX_MARKDOWN;
        while !md.is_char_boundary(end) {
            end -= 1;
        }
        &md[..end]
    } else {
        md
    };
    let flow = craft_markdown::parse(md);
    let mut out = Vec::new();
    let mut numbers: Vec<u32> = Vec::new();
    blocks(&flow.blocks, &mut out, &mut numbers);
    out.truncate(MAX_PARAS);
    // `&nbsp;` is how the note editor writes an empty paragraph.
    for p in &mut out {
        if p.iter().all(|s| s.text.chars().all(|c| c == '\u{a0}')) {
            p.clear();
        }
    }
    while out.last().is_some_and(Vec::is_empty) && out.len() > 1 {
        out.pop();
    }
    if out.is_empty() {
        out.push(Vec::new());
    }
    out
}

fn blocks(list: &[FBlock], out: &mut Vec<Para>, numbers: &mut Vec<u32>) {
    for b in list {
        match b {
            FBlock::Para(p) => {
                if p.kind == Kind::Rule {
                    continue;
                }
                let mut para: Para = Vec::new();
                match p.list {
                    Some(l) => {
                        let level = usize::from(l.level.min(8));
                        numbers.truncate(level + 1);
                        numbers.resize(level + 1, 0);
                        let indent = "    ".repeat(level);
                        if l.ordered {
                            let n = if numbers[level] == 0 { l.start.max(1) } else { numbers[level] + 1 };
                            numbers[level] = n;
                            para.push(Span::plain(format!("{indent}{n}. ")));
                        } else {
                            para.push(Span::plain(format!("{indent}• ")));
                        }
                    }
                    None => numbers.clear(),
                }
                let heading = matches!(p.kind, Kind::Heading(_) | Kind::Title);
                let code = p.kind == Kind::Code;
                for i in &p.inlines {
                    inline(i, heading, code, &mut para);
                }
                out.push(merge(para));
            }
            FBlock::Table(t) => {
                numbers.clear();
                for row in &t.rows {
                    let mut para: Para = Vec::new();
                    for (k, cell) in row.iter().filter(|c| !c.covered).enumerate() {
                        if k > 0 {
                            para.push(Span::plain(" | "));
                        }
                        let mut inner = Vec::new();
                        blocks(&cell.blocks, &mut inner, &mut Vec::new());
                        for (j, p) in inner.into_iter().enumerate() {
                            if j > 0 {
                                para.push(Span::plain(" "));
                            }
                            para.extend(p);
                        }
                    }
                    out.push(merge(para));
                }
            }
        }
    }
}

fn inline(i: &Inline, heading: bool, code: bool, para: &mut Para) {
    match i {
        Inline::Text(text, f) => para.push(Span {
            text: text.clone(),
            bold: f.bold || heading,
            italic: f.italic,
            strike: f.strike,
            code: f.code || code,
            link: f.link.as_deref().map(str::to_string),
        }),
        Inline::Image(img) if !img.alt.is_empty() => para.push(Span::plain(img.alt.clone())),
        Inline::Figure(alt) => para.push(Span::plain(alt.clone())),
        _ => {}
    }
}

/// Neighbours in the same formatting joined; empty spans dropped.
pub fn merge(spans: Para) -> Para {
    let mut out: Para = Vec::with_capacity(spans.len());
    for s in spans {
        if s.text.is_empty() {
            continue;
        }
        match out.last_mut() {
            Some(last) if last.same_format(&s) => last.text.push_str(&s.text),
            _ => out.push(s),
        }
    }
    out
}

/// Paragraphs → note Markdown: `**bold**`, `*italic*`, `~~strike~~`, `` `code` ``,
/// `[text](address)`; paragraphs apart by a blank line, a line break as `\` at the line's end, an
/// empty paragraph as `&nbsp;`. [`from_markdown`] reads it back to the same paragraphs.
pub fn to_markdown(paras: &[Para]) -> String {
    let mut out: Vec<String> = paras.iter().map(|p| para_markdown(p)).collect();
    while out.last().is_some_and(|p| p == "&nbsp;") && out.len() > 1 {
        out.pop();
    }
    if out.len() == 1 && out[0] == "&nbsp;" {
        return String::new();
    }
    out.join("\n\n")
}

fn para_markdown(p: &[Span]) -> String {
    let p = merge(p.to_vec());
    if p.is_empty() {
        return "&nbsp;".into();
    }
    let mut s = String::new();
    // Links outermost: one link around the formatted pieces of its text.
    let mut i = 0;
    while i < p.len() {
        let mut j = i + 1;
        while j < p.len() && p[j].link == p[i].link {
            j += 1;
        }
        let inner = formatted(&p[i..j], 0);
        match &p[i].link {
            Some(href) => {
                s.push('[');
                s.push_str(&inner);
                s.push_str("](");
                s.push_str(&destination(href));
                s.push(')');
            }
            None => s.push_str(&inner),
        }
        i = j;
    }
    block_start_escape(&s)
}

/// Formatting nested strike › bold › italic › code, each delimiter around the longest stretch
/// that has it, with spaces kept outside the delimiters (CommonMark's flanking rules).
fn formatted(spans: &[Span], depth: usize) -> String {
    type Flag = fn(&Span) -> bool;
    const FLAGS: [(Flag, &str); 3] = [(|s| s.strike, "~~"), (|s| s.bold, "**"), (|s| s.italic, "*")];
    let Some(&(flag, delim)) = FLAGS.get(depth) else {
        return spans.iter().map(leaf).collect();
    };
    let mut out = String::new();
    let mut i = 0;
    while i < spans.len() {
        let on = flag(&spans[i]);
        let mut j = i + 1;
        while j < spans.len() && flag(&spans[j]) == on {
            j += 1;
        }
        let inner = formatted(&spans[i..j], depth + 1);
        if on {
            out.push_str(&wrap(&inner, delim));
        } else {
            out.push_str(&inner);
        }
        i = j;
    }
    out
}

/// `delim` around `inner`, its leading and trailing spaces moved outside.
fn wrap(inner: &str, delim: &str) -> String {
    let core = inner.trim_matches(' ');
    if core.is_empty() {
        return inner.to_string();
    }
    let lead = inner.len() - inner.trim_start_matches(' ').len();
    let trail = inner.len() - inner.trim_end_matches(' ').len();
    format!("{}{delim}{core}{delim}{}", " ".repeat(lead), " ".repeat(trail))
}

fn leaf(s: &Span) -> String {
    if s.code {
        return s.text.split('\n').map(code_span).collect::<Vec<_>>().join("\\\n");
    }
    let mut out = String::new();
    for (k, line) in s.text.split('\n').enumerate() {
        if k > 0 {
            out.push_str("\\\n");
        }
        out.push_str(&craft_markdown::escape(line).replace('\u{a0}', "&nbsp;"));
    }
    out
}

/// A code span: fenced by one more backtick than the longest run inside.
fn code_span(text: &str) -> String {
    if text.is_empty() {
        return String::new();
    }
    let longest = text.split(|c| c != '`').map(str::len).max().unwrap_or(0);
    let fence = "`".repeat(longest + 1);
    let pad = text.starts_with('`') || text.ends_with('`') || (text.starts_with(' ') && text.ends_with(' ') && !text.trim().is_empty());
    if pad { format!("{fence} {text} {fence}") } else { format!("{fence}{text}{fence}") }
}

/// A link destination: in `<…>` when it has spaces or parentheses.
fn destination(href: &str) -> String {
    if href.contains([' ', '(', ')', '<', '>']) || href.is_empty() {
        format!("<{}>", href.replace('<', "%3C").replace('>', "%3E"))
    } else {
        href.to_string()
    }
}

/// Text at a line's start that Markdown would read as a block (`# `, `- `, `1. `, `+ `, `=`):
/// its first character escaped.
fn block_start_escape(s: &str) -> String {
    s.split('\n')
        .map(|line| {
            let t = line.trim_start_matches(' ');
            let lead = &line[..line.len() - t.len()];
            let digits = t.chars().take_while(char::is_ascii_digit).count();
            let first = t.chars().next();
            let marker = match first {
                Some('#' | '-' | '+' | '=') => true,
                Some(c) if c.is_ascii_digit() => matches!(t[digits..].chars().next(), Some('.' | ')')),
                _ => false,
            };
            if !marker {
                return line.to_string();
            }
            if digits > 0 { format!("{lead}{}\\{}", &t[..digits], &t[digits..]) } else { format!("{lead}\\{t}") }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// The text a file without rich comments keeps: paragraphs on lines of their own, a citation as
/// its formatted text, a hyperlink as its text followed by its address in parentheses (unless
/// the text is the address).
pub fn plain_text(paras: &[Para]) -> String {
    paras
        .iter()
        .map(|p| {
            let mut s = String::new();
            let p = merge(p.clone());
            let mut i = 0;
            while i < p.len() {
                let mut j = i + 1;
                while j < p.len() && p[j].link == p[i].link {
                    j += 1;
                }
                let text: String = p[i..j].iter().map(|x| x.text.as_str()).collect();
                s.push_str(&text);
                if let Some(href) = &p[i].link
                    && !p[i].is_citation()
                    && text.trim() != href
                    && !href.starts_with('#')
                {
                    s.push_str(&format!(" ({href})"));
                }
                i = j;
            }
            s
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// Plain text as note Markdown: each line a paragraph, its characters escaped, so it reads back
/// as the same text.
pub fn markdown_of_plain(text: &str) -> String {
    let paras: Vec<Para> = text.split('\n').map(|l| vec![Span::plain(l.trim_end_matches('\r'))]).collect();
    to_markdown(&paras)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn span(text: &str, f: impl FnOnce(&mut Span)) -> Span {
        let mut s = Span::plain(text);
        f(&mut s);
        s
    }

    #[test]
    fn reads_the_note_dialect() {
        let p = from_markdown("A **bold** _it_ `x*y` ~~gone~~ [site](https://example.org) [(Lee, 2020)](key://source/abc?cite=%5B%5D)");
        assert_eq!(p.len(), 1);
        let p = &p[0];
        assert!(p.iter().any(|s| s.text == "bold" && s.bold));
        assert!(p.iter().any(|s| s.text == "it" && s.italic));
        assert!(p.iter().any(|s| s.text == "x*y" && s.code));
        assert!(p.iter().any(|s| s.text == "gone" && s.strike));
        assert!(p.iter().any(|s| s.text == "site" && s.link.as_deref() == Some("https://example.org") && !s.is_citation()));
        assert!(p.iter().any(|s| s.text == "(Lee, 2020)" && s.is_citation()));
    }

    #[test]
    fn writes_what_it_reads() {
        let paras = vec![
            vec![
                Span::plain("Plain * star # and "),
                span("bold ", |s| s.bold = true),
                span("bold italic", |s| {
                    s.bold = true;
                    s.italic = true
                }),
                Span::plain(" then "),
                span("a`tick", |s| s.code = true),
                Span::plain(" and "),
                span("a link", |s| s.link = Some("https://example.org/a b".into())),
                Span::plain(" "),
                span("(Lee, 2020)", |s| s.link = Some("key://source/abc?cite=%5B%5D".into())),
            ],
            vec![],
            vec![Span::plain("# not a heading\nsecond line"), span("1. not a list", |s| s.italic = true)],
        ];
        let md = to_markdown(&paras);
        assert_eq!(from_markdown(&md), paras, "{md}");
    }

    #[test]
    fn plain_text_formats_citations_and_keeps_addresses() {
        let p = from_markdown("See [the site](https://example.org) and [(Lee, 2020)](key://source/abc).\n\nNext");
        assert_eq!(plain_text(&p), "See the site (https://example.org) and (Lee, 2020).\nNext");
        assert_eq!(from_markdown(&markdown_of_plain("a *b*\n- c")), vec![vec![Span::plain("a *b*")], vec![Span::plain("- c")]]);
    }

    #[test]
    fn lists_and_headings_stay_text() {
        let p = from_markdown("# Title\n\n- one\n- two\n\n3. three");
        assert_eq!(plain_text(&p), "Title\n• one\n• two\n3. three");
        assert!(p[0][0].bold);
    }
}
