//! A small SVG writer for document figures: black ink on white, one sans-serif font, sizes in
//! points-like pixels. Text widths are estimated (documents re-render the SVG with their fonts).
use super::html_escape as esc;

pub const FONT: &str = "Helvetica, Arial, sans-serif";
pub const INK: &str = "#1a1a1a";
pub const MUTED: &str = "#5f6368";
pub const RULE: &str = "#9aa0a6";

/// Approximate width of text at a font size (average glyph ≈ 0.53 em for Helvetica).
pub fn text_width(text: &str, size: f64) -> f64 {
    text.chars().map(|c| if c.is_ascii_uppercase() || c == 'm' || c == 'w' { 0.68 } else if matches!(c, 'i' | 'l' | 'j' | '.' | ',' | '\'' | ' ' | '|' | '(' | ')') { 0.3 } else { 0.53 }).sum::<f64>() * size
}

/// Wraps text into lines no wider than `width`.
pub fn wrap(text: &str, size: f64, width: f64) -> Vec<String> {
    let mut lines = Vec::new();
    let mut line = String::new();
    for word in text.split_whitespace() {
        let candidate = if line.is_empty() { word.to_string() } else { format!("{line} {word}") };
        if text_width(&candidate, size) > width && !line.is_empty() {
            lines.push(std::mem::take(&mut line));
            line = word.to_string();
        } else {
            line = candidate;
        }
    }
    if !line.is_empty() {
        lines.push(line);
    }
    lines
}

pub fn n(v: f64) -> String {
    let r = (v * 100.0).round() / 100.0;
    if r == r.trunc() { format!("{}", r as i64) } else { format!("{r}") }
}

pub struct Svg {
    pub width: f64,
    pub height: f64,
    body: String,
    title: String,
}

#[derive(Clone, Copy)]
pub enum Anchor {
    Start,
    Middle,
    End,
}

impl Svg {
    pub fn new(width: f64, height: f64, title: &str) -> Self {
        Svg { width, height, body: String::new(), title: title.into() }
    }
    pub fn line(&mut self, x1: f64, y1: f64, x2: f64, y2: f64, stroke: &str, w: f64, dash: bool) {
        self.body.push_str(&format!(
            "<line x1=\"{}\" y1=\"{}\" x2=\"{}\" y2=\"{}\" stroke=\"{stroke}\" stroke-width=\"{}\"{}/>",
            n(x1), n(y1), n(x2), n(y2), n(w), if dash { " stroke-dasharray=\"4 3\"" } else { "" }
        ));
    }
    pub fn rect(&mut self, x: f64, y: f64, w: f64, h: f64, fill: &str, stroke: Option<&str>, radius: f64) {
        self.body.push_str(&format!(
            "<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" rx=\"{}\" fill=\"{fill}\"{}/>",
            n(x), n(y), n(w.max(0.0)), n(h.max(0.0)), n(radius), stroke.map(|s| format!(" stroke=\"{s}\" stroke-width=\"1\"")).unwrap_or_default()
        ));
    }
    pub fn circle(&mut self, cx: f64, cy: f64, r: f64, fill: &str, stroke: Option<&str>) {
        self.body.push_str(&format!("<circle cx=\"{}\" cy=\"{}\" r=\"{}\" fill=\"{fill}\"{}/>", n(cx), n(cy), n(r), stroke.map(|s| format!(" stroke=\"{s}\"")).unwrap_or_default()));
    }
    pub fn polygon(&mut self, points: &[(f64, f64)], fill: &str) {
        let pts: Vec<String> = points.iter().map(|(x, y)| format!("{},{}", n(*x), n(*y))).collect();
        self.body.push_str(&format!("<polygon points=\"{}\" fill=\"{fill}\"/>", pts.join(" ")));
    }
    pub fn path(&mut self, d: &str, stroke: &str, w: f64, fill: &str, marker: bool) {
        self.body.push_str(&format!("<path d=\"{d}\" stroke=\"{stroke}\" stroke-width=\"{}\" fill=\"{fill}\"{}/>", n(w), if marker { " marker-end=\"url(#arrow)\"" } else { "" }));
    }
    pub fn text(&mut self, x: f64, y: f64, text: &str, size: f64, anchor: Anchor, fill: &str, bold: bool) {
        let a = match anchor {
            Anchor::Start => "start",
            Anchor::Middle => "middle",
            Anchor::End => "end",
        };
        self.body.push_str(&format!(
            "<text x=\"{}\" y=\"{}\" font-size=\"{}\" text-anchor=\"{a}\" fill=\"{fill}\"{}>{}</text>",
            n(x), n(y), n(size), if bold { " font-weight=\"bold\"" } else { "" }, esc(text)
        ));
    }
    /// Text rotated a quarter turn anticlockwise, centred on (x, y).
    pub fn vtext(&mut self, x: f64, y: f64, text: &str, size: f64, fill: &str, bold: bool) {
        self.body.push_str(&format!(
            "<text x=\"{}\" y=\"{}\" font-size=\"{}\" text-anchor=\"middle\" fill=\"{fill}\" transform=\"rotate(-90 {} {})\"{}>{}</text>",
            n(x), n(y), n(size), n(x), n(y), if bold { " font-weight=\"bold\"" } else { "" }, esc(text)
        ));
    }
    /// Lines of text centred in a box (x, y top-left, w, h).
    pub fn text_block(&mut self, x: f64, y: f64, w: f64, h: f64, lines: &[(String, bool)], size: f64) {
        let lh = size * 1.25;
        let top = y + (h - lh * lines.len() as f64) / 2.0 + size;
        for (i, (line, bold)) in lines.iter().enumerate() {
            self.text(x + w / 2.0, top + i as f64 * lh, line, size, Anchor::Middle, INK, *bold);
        }
    }
    pub fn finish(self) -> String {
        format!(
            "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{w}\" height=\"{h}\" viewBox=\"0 0 {w} {h}\" font-family=\"{FONT}\" role=\"img\"><title>{}</title>\
<defs><marker id=\"arrow\" viewBox=\"0 0 10 10\" refX=\"9\" refY=\"5\" markerWidth=\"7\" markerHeight=\"7\" orient=\"auto-start-reverse\"><path d=\"M0,0 L10,5 L0,10 z\" fill=\"{INK}\"/></marker></defs>\
<rect width=\"{w}\" height=\"{h}\" fill=\"#ffffff\"/>{}</svg>",
            esc(&self.title),
            self.body,
            w = n(self.width),
            h = n(self.height)
        )
    }
}
