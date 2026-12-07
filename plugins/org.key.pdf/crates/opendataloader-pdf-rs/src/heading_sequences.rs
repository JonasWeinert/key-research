//! Document-wide heading sequences.
//!
//! Provenance: adapted from pdf-inspector (firecrawl), <https://github.com/firecrawl/pdf-inspector>,
//! version 1.27.2, rev 72a3cdf9f2cc4f419ee5e9f8ccce806e92c30e2d, MIT License (see
//! `THIRD_PARTY_NOTICES.md`). Sources: `src/markdown/heading.rs` (the sequence pass:
//! visual styles, numbering parser, hierarchy and separation checks, title shape) and the
//! helpers it uses from `src/markdown/analysis.rs` (`is_toc_entry_line`, `has_dot_leaders`,
//! `is_heading_fragment`, `starts_with_numbering_prefix`, `looks_title_case`) and
//! `src/markdown/classify.rs` (`is_caption_line`, `starts_with_bullet_marker`,
//! `is_list_item`).
//!
//! What was adapted: upstream classifies a flat list of text lines before paragraphs exist.
//! Here the pass runs on reconstructed `Page` blocks, so a candidate is a short `Paragraph`
//! block, existing `Heading` blocks act as supporting peers, and the result converts the
//! paragraph in place (block indices stay stable for citations and notes). Upstream promotes
//! numbering only as a parent/child hierarchy; this port also accepts a sibling run (1, 2, 3 /
//! 2.1, 2.2) when the members share a font and body text separates them. The sidebar rule is
//! replaced by a peer-style rule: a bold line is promoted when an existing heading, or another
//! candidate that is also followed by body text, has the same font, emphasis, indent and size.
//! Running headers and footers are already `Header`/`Footer` blocks and are never candidates;
//! lines in the top and bottom page margins are skipped as well. Upstream's
//! `has_displaced_baseline_peer` is narrowed to short cells starting within three ems after
//! the candidate (table and form rows), so headings in two-column pages still qualify.
//! Added here: reference-entry and URL/e-mail rejection in `title_like`, bold detection from
//! font names (`font_name_is_bold`), and `pub(crate)` text helpers shared with `layout.rs`.

use std::collections::{HashMap, HashSet};

use crate::model::{Block, Page, Span, TextLine};

const X_BUCKET_POINTS: f32 = 24.0;
const MIN_FONT_RATIO: f32 = 0.72;
const MAX_SEQUENCE_DENSITY_PERCENT: usize = 20;
/// Top and bottom share of the page where undetected running heads live.
const MARGIN_BAND: f32 = 0.06;

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct VisualStyle {
    font: String,
    x_bucket: i32,
    bold: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
enum NumberingKind {
    Decimal,
    Roman,
}

#[derive(Debug, Clone)]
struct Entry {
    page: usize,
    block: usize,
    /// Document-wide block ordinal, for separation checks.
    order: usize,
    font_size: f32,
    style: VisualStyle,
    numbering: Option<(NumberingKind, Vec<u32>)>,
    /// Existing heading: supports peers, is never changed here.
    heading: Option<u8>,
    text: String,
    followed_by_body: bool,
}

// ---------------------------------------------------------------------------
// Text helpers (upstream `classify.rs` and `analysis.rs`).
// ---------------------------------------------------------------------------

/// Figure/table captions and source notes.
pub(crate) fn is_caption_line(text: &str) -> bool {
    let trimmed = text.trim();
    const ALWAYS: &[&str] = &[
        "Figura ",
        "Fig. ",
        "Fig ",
        "Tabela ",
        "Source:",
        "Fonte:",
        "Source ",
        "Fonte ",
        "Note:",
        "Nota:",
        "Chart ",
        "Gráfico ",
        "Graph ",
        "Diagram ",
        "Image ",
        "Imagem ",
        "Photo ",
        "Foto ",
    ];
    if ALWAYS.iter().any(|prefix| trimmed.starts_with(prefix)) {
        return true;
    }
    let lower = trimmed.to_lowercase();
    for prefix in ["figure ", "table ", "fig. ", "exhibit ", "plate ", "box "] {
        if let Some(rest) = lower.strip_prefix(prefix) {
            if rest
                .trim_start()
                .starts_with(|c: char| c.is_ascii_digit() || c == '(' || c == '#')
            {
                return true;
            }
        }
    }
    lower.starts_with("source:")
}

/// Unambiguous bullet markers; numbered markers are left to the numbering parser.
pub(crate) fn starts_with_bullet_marker(text: &str) -> bool {
    let trimmed = text.trim_start();
    ["• ", "● ", "○ ", "◦ ", "- ", "* ", "▪ ", "■ ", "– "]
        .iter()
        .any(|marker| trimmed.starts_with(marker))
        || trimmed.starts_with(['•', '●', '▪', '■'])
}

pub(crate) fn is_list_item(text: &str) -> bool {
    let trimmed = text.trim_start();
    if starts_with_bullet_marker(trimmed) {
        return true;
    }
    let first_chars: String = trimmed.chars().take(5).collect();
    if first_chars.contains(|c: char| c.is_ascii_digit()) {
        if let Some(idx) = first_chars.find(['.', ')']) {
            let prefix = &first_chars[..idx];
            if prefix.chars().all(|c| c.is_ascii_digit()) {
                return true;
            }
        }
    }
    let mut chars = trimmed.chars();
    if let (Some(first), Some(second)) = (chars.next(), chars.next()) {
        if first.is_ascii_alphabetic() && (second == '.' || second == ')') {
            return true;
        }
        if first == '(' && chars.next() == Some(')') {
            return true;
        }
    }
    false
}

/// Dot leaders: `....`, spaced `. . . .`, or two `...` groups.
pub(crate) fn has_dot_leaders(text: &str) -> bool {
    if text.contains("....") || text.contains("…") {
        return true;
    }
    let mut spaced_run = 0;
    let mut prev = ' ';
    for ch in text.chars() {
        match ch {
            '.' if prev == ' ' => spaced_run += 1,
            ' ' if prev == '.' => {}
            _ => spaced_run = 0,
        }
        if spaced_run >= 4 {
            return true;
        }
        prev = ch;
    }
    let mut groups = 0;
    let mut dots = 0;
    for ch in text.chars().chain(std::iter::once(' ')) {
        if ch == '.' {
            dots += 1;
        } else {
            if dots >= 3 {
                groups += 1;
            }
            dots = 0;
        }
    }
    groups >= 2
}

/// A table-of-contents entry: a leader before a trailing page number.
pub(crate) fn is_toc_entry_line(text: &str) -> bool {
    let trimmed = text.trim_end();
    let digits = trimmed
        .chars()
        .rev()
        .take_while(|c| c.is_ascii_digit())
        .count();
    if digits == 0 || digits > 4 {
        return has_dot_leaders(trimmed);
    }
    let before = trimmed[..trimmed.len() - digits].trim_end();
    before.ends_with("...") || before.ends_with('…') || has_dot_leaders(trimmed)
}

fn roman_value(token: &str) -> Option<u32> {
    if token.is_empty() || token.len() > 8 {
        return None;
    }
    let value = |c| match c {
        'I' => Some(1),
        'V' => Some(5),
        'X' => Some(10),
        'L' => Some(50),
        'C' => Some(100),
        _ => None,
    };
    let values: Vec<u32> = token.chars().map(value).collect::<Option<_>>()?;
    let mut total = 0i32;
    for (idx, current) in values.iter().copied().enumerate() {
        if values.get(idx + 1).is_some_and(|&next| current < next) {
            total -= current as i32;
        } else {
            total += current as i32;
        }
    }
    (total > 0).then_some(total as u32)
}

/// True when the line opens with a section number ("3.", "2.1.4", "IV)").
fn starts_with_numbering_prefix(t: &str) -> bool {
    let Some(first) = t.split_whitespace().next() else {
        return false;
    };
    let has_delimiter = first.ends_with(['.', ')', ':']);
    let token = first.trim_end_matches(['.', ')', ':']);
    if token.is_empty() {
        return false;
    }
    let parts: Vec<&str> = token.split('.').collect();
    if parts
        .iter()
        .all(|p| !p.is_empty() && p.len() <= 3 && p.chars().all(|c| c.is_ascii_digit()))
    {
        return has_delimiter || parts.len() >= 2;
    }
    has_delimiter && roman_value(token).is_some()
}

fn looks_title_case(t: &str) -> bool {
    const MINOR: &[&str] = &[
        "a", "an", "the", "of", "and", "or", "for", "to", "in", "on", "at", "by", "with", "from",
        "as", "is", "are", "that", "than", "into",
    ];
    let mut content = 0usize;
    let mut capitalized = 0usize;
    for w in t.split_whitespace() {
        let cleaned: String = w.chars().filter(|c| c.is_alphabetic()).collect();
        if cleaned.is_empty() || MINOR.contains(&cleaned.to_lowercase().as_str()) {
            continue;
        }
        content += 1;
        if cleaned.chars().next().is_some_and(char::is_uppercase) {
            capitalized += 1;
        }
    }
    content == 0 || capitalized == content
}

/// Lines shaped like headings that are really prose or math fragments.
pub(crate) fn is_heading_fragment(text: &str) -> bool {
    let t = text.trim_end();
    let words: Vec<&str> = t.split_whitespace().collect();
    if words.len() <= 2
        && t.chars()
            .find(|c| c.is_alphabetic())
            .is_some_and(char::is_lowercase)
    {
        return true;
    }
    fn is_equation_number(s: &str) -> bool {
        s.strip_prefix('(')
            .and_then(|r| r.strip_suffix(')'))
            .is_some_and(|inner| {
                !inner.is_empty() && inner.len() <= 3 && inner.chars().all(|c| c.is_ascii_digit())
            })
    }
    let mut rev = t.rsplit(' ');
    let last = rev.next().unwrap_or("");
    if is_equation_number(last) {
        if let Some(prev_word) = t.rsplit(' ').nth(1) {
            if let (Ok(page), Some(total)) = (
                prev_word.parse::<u32>(),
                last.trim_matches(['(', ')']).parse::<u32>().ok(),
            ) {
                if page <= total {
                    return true;
                }
            }
        }
        let punct_before = rev.next().is_some_and(|w| w.ends_with([',', ':']));
        let has_math_op = t.chars().any(|c| {
            matches!(
                c,
                '=' | '<'
                    | '>'
                    | '≤'
                    | '≥'
                    | '≪'
                    | '≫'
                    | '≈'
                    | '≠'
                    | '±'
                    | '∑'
                    | '∫'
                    | '√'
                    | '∝'
            )
        });
        if punct_before || has_math_op {
            return true;
        }
    }
    if t.ends_with(':') && t.split_whitespace().any(is_equation_number) {
        return true;
    }
    if !t.ends_with(['.', '!', '?', ':', ';', ')', ']'])
        && !looks_title_case(t)
        && !starts_with_numbering_prefix(t)
    {
        if let Some(last) = t.split_whitespace().next_back() {
            let word: String = last
                .trim_matches(|c: char| !c.is_alphanumeric())
                .to_lowercase();
            if ["equals", "denotes", "implies", "satisfies", "signifies"].contains(&word.as_str()) {
                return true;
            }
        }
    }
    false
}

/// A bibliography entry: an author list with a year, or a bracketed label.
fn looks_like_reference_entry(text: &str) -> bool {
    let t = text.trim();
    if t.starts_with('[')
        && t[1..].split(']').next().is_some_and(|inner| {
            !inner.is_empty() && inner.len() <= 4 && inner.chars().all(|c| c.is_ascii_digit())
        })
    {
        return true;
    }
    let has_year = t.split(|c: char| !c.is_ascii_digit()).any(|run| {
        run.len() == 4
            && run
                .parse::<u32>()
                .is_ok_and(|year| (1800..=2100).contains(&year))
    });
    has_year && (t.contains("et al") || t.matches(',').count() >= 2)
}

fn parse_numbering(text: &str) -> Option<(NumberingKind, Vec<u32>)> {
    let first = text.split_whitespace().next()?;
    let has_delimiter = first.ends_with(['.', ')', ':']);
    let token = first.trim_end_matches(['.', ')', ':']);
    if token.is_empty() {
        return None;
    }
    let decimal: Option<Vec<u32>> = token
        .split('.')
        .map(|part| {
            (!part.is_empty() && part.len() <= 3 && part.chars().all(|c| c.is_ascii_digit()))
                .then(|| part.parse().ok())
                .flatten()
        })
        .collect();
    if let Some(parts) = decimal.filter(|parts| !parts.is_empty()) {
        // "2.3 Title" is written without a delimiter; a bare "3 apples" is prose.
        if has_delimiter || parts.len() >= 2 {
            return Some((NumberingKind::Decimal, parts));
        }
        return None;
    }
    if !has_delimiter {
        return None;
    }
    Some((NumberingKind::Roman, vec![roman_value(token)?]))
}

fn has_additional_decimal_numbering(text: &str) -> bool {
    text.split_whitespace().skip(1).any(|word| {
        let token = word.trim_matches(|c: char| !c.is_ascii_digit() && c != '.');
        let mut parts = token.split('.').filter(|part| !part.is_empty());
        let Some(first) = parts.next() else {
            return false;
        };
        first.chars().all(|c| c.is_ascii_digit())
            && parts.clone().next().is_some()
            && parts.all(|part| part.chars().all(|c| c.is_ascii_digit()))
    })
}

/// Upstream `title_like`: short, alphabetic, no terminal sentence punctuation,
/// not a caption, ToC entry, bullet, list item, reference or fragment.
fn title_like(text: &str, numbered: bool, bold: bool) -> bool {
    let trimmed = text.trim();
    let word_count = trimmed.split_whitespace().count();
    if !(1..=12).contains(&word_count)
        || !(4..=140).contains(&trimmed.chars().count())
        || trimmed.chars().filter(|c| c.is_alphabetic()).count() < 3
        || trimmed.ends_with(['.', ',', ';'])
    {
        return false;
    }
    if starts_with_bullet_marker(trimmed)
        || is_caption_line(trimmed)
        || is_toc_entry_line(trimmed)
        || is_heading_fragment(trimmed)
        || looks_like_reference_entry(trimmed)
        || trimmed.contains('@')
        || trimmed.contains("://")
    {
        return false;
    }
    if !numbered && is_list_item(trimmed) {
        return false;
    }
    // Upstream `complete_sidebar_label`: a title does not stop on a connector.
    const CONTINUATION_WORDS: &[&str] = &[
        "a", "an", "and", "as", "at", "by", "for", "from", "in", "of", "on", "or", "the", "to",
        "with",
    ];
    if trimmed.ends_with('-')
        || trimmed
            .split_whitespace()
            .last()
            .is_some_and(|word| CONTINUATION_WORDS.contains(&word.to_ascii_lowercase().as_str()))
    {
        return false;
    }
    // The title proper (after any number) must start with a capital letter.
    let title = if numbered {
        trimmed
            .split_once(char::is_whitespace)
            .map_or("", |(_, rest)| rest)
    } else {
        trimmed
    };
    if !title
        .chars()
        .find(|c| c.is_alphabetic())
        .is_some_and(char::is_uppercase)
    {
        return false;
    }
    let alpha_words: Vec<&str> = trimmed
        .split_whitespace()
        .filter(|word| word.chars().any(|c| c.is_alphabetic()))
        .collect();
    let capitalized = alpha_words
        .iter()
        .filter(|word| {
            word.chars()
                .find(|c| c.is_alphabetic())
                .is_some_and(|c| c.is_uppercase())
        })
        .count();
    numbered || bold || capitalized * 2 >= alpha_words.len().max(1)
}

// ---------------------------------------------------------------------------
// Typography helpers.
// ---------------------------------------------------------------------------

pub(crate) fn normalize_font_name(name: &str) -> String {
    name.rsplit_once('+')
        .map(|(_, suffix)| suffix)
        .unwrap_or(name)
        .to_ascii_lowercase()
}

/// Bold or heavy face named in the font: `Brill-Bold`, `MyriadPro-BoldIt`,
/// `Arial,Bold`, `AdvTT28000ce1.B`, `NimbusRomNo9L-Medi`, `Inter-SemiBold`.
pub(crate) fn font_name_is_bold(name: &str) -> bool {
    let name = normalize_font_name(name);
    if [
        "bold", "semibold", "demi", "black", "heavy", "extrab", "ultrab",
    ]
    .iter()
    .any(|marker| name.contains(marker))
    {
        return true;
    }
    if [
        ".b", "-b", ",b", "_b", "-bd", ",bd", "-medi", "-bdit", "-bi", ".bi", "-bx",
    ]
    .iter()
    .any(|suffix| name.ends_with(suffix))
    {
        return true;
    }
    // TeX bold faces: CMBX12, CMSSBX10, SFBX1000 (EC), LMRoman bold is named.
    ["cmbx", "cmssbx", "sfbx", "ecbx", "tcbx"]
        .iter()
        .any(|prefix| name.starts_with(prefix))
        || name
            .strip_prefix("cmb")
            .is_some_and(|rest| rest.starts_with(|c: char| c.is_ascii_digit()))
}

fn span_chars(span: &Span) -> usize {
    span.text.chars().filter(|c| !c.is_whitespace()).count()
}

fn span_is_bold(span: &Span) -> bool {
    span.font_weight >= 600 || font_name_is_bold(&span.font_name)
}

fn dominant_font(lines: &[TextLine]) -> Option<String> {
    let mut weights: HashMap<String, usize> = HashMap::new();
    for span in lines.iter().flat_map(|line| &line.spans) {
        *weights
            .entry(normalize_font_name(&span.font_name))
            .or_default() += span_chars(span).max(1);
    }
    weights
        .into_iter()
        .max_by(|(fa, wa), (fb, wb)| wa.cmp(wb).then_with(|| fb.cmp(fa)))
        .map(|(font, _)| font)
}

fn dominant_font_size(lines: &[TextLine]) -> Option<f32> {
    let mut weights: HashMap<i32, usize> = HashMap::new();
    for span in lines.iter().flat_map(|line| &line.spans) {
        *weights
            .entry((span.font_size * 10.0).round() as i32)
            .or_default() += span_chars(span).max(1);
    }
    weights
        .into_iter()
        .max_by(|(sa, wa), (sb, wb)| wa.cmp(wb).then_with(|| sa.cmp(sb)))
        .map(|(bucket, _)| bucket as f32 / 10.0)
        .or_else(|| lines.first().map(|line| line.font_size))
}

fn mostly_bold(lines: &[TextLine]) -> bool {
    let (bold, total) = lines
        .iter()
        .flat_map(|line| &line.spans)
        .fold((0, 0), |(b, t), span| {
            let n = span_chars(span);
            (b + if span_is_bold(span) { n } else { 0 }, t + n)
        });
    total > 0 && bold * 2 >= total
}

struct BodyProfile {
    font: Option<String>,
    size: f32,
}

fn body_profile(pages: &[Page]) -> BodyProfile {
    let mut fonts: HashMap<String, usize> = HashMap::new();
    let mut sizes: HashMap<i32, usize> = HashMap::new();
    for page in pages {
        for block in &page.blocks {
            let Block::Paragraph { lines, .. } = block else {
                continue;
            };
            for span in lines.iter().flat_map(|line| &line.spans) {
                let n = span_chars(span);
                *sizes
                    .entry((span.font_size * 10.0).round() as i32)
                    .or_default() += n;
                if !span_is_bold(span) {
                    *fonts
                        .entry(normalize_font_name(&span.font_name))
                        .or_default() += n;
                }
            }
        }
    }
    BodyProfile {
        font: fonts
            .into_iter()
            .max_by(|(fa, wa), (fb, wb)| wa.cmp(wb).then_with(|| fb.cmp(fa)))
            .map(|(font, _)| font),
        size: sizes
            .into_iter()
            .max_by(|(sa, wa), (sb, wb)| wa.cmp(wb).then_with(|| sa.cmp(sb)))
            .map_or(10.0, |(bucket, _)| bucket as f32 / 10.0),
    }
}

/// Upstream `has_displaced_baseline_peer`, narrowed: a short line of another
/// block starts on the same baseline within three ems after the candidate
/// ends, as table cells and form rows do. Long body lines of a neighbouring
/// column do not count.
fn has_row_neighbour(page: &Page, block_index: usize) -> bool {
    let Some(last) = (match &page.blocks[block_index] {
        Block::Paragraph { lines, .. } | Block::Heading { lines, .. } => lines.last(),
        _ => None,
    }) else {
        return false;
    };
    let reach = last.font_size.max(1.0) * 3.0;
    page.blocks.iter().enumerate().any(|(index, block)| {
        index != block_index
            && block_lines(block).iter().any(|line| {
                line.text.trim().chars().count() <= 40
                    && (line.bbox.bottom() - last.bbox.bottom()).abs() <= last.font_size * 0.5
                    && line.bbox.x >= last.bbox.right() - 1.0
                    && line.bbox.x < last.bbox.right() + reach
            })
    })
}

fn block_lines(block: &Block) -> &[TextLine] {
    match block {
        Block::Paragraph { lines, .. }
        | Block::Heading { lines, .. }
        | Block::List { lines, .. }
        | Block::Equation { lines, .. }
        | Block::Algorithm { lines, .. } => lines,
        _ => &[],
    }
}

fn is_body_paragraph(block: &Block, body: &BodyProfile) -> bool {
    let Block::Paragraph { lines, text, .. } = block else {
        return matches!(block, Block::List { .. });
    };
    text.chars().count() >= 40
        && !mostly_bold(lines)
        && dominant_font_size(lines).is_some_and(|size| (size - body.size).abs() <= 1.5)
}

// ---------------------------------------------------------------------------
// The pass.
// ---------------------------------------------------------------------------

/// Promote short paragraphs to headings when another heading-like line in the
/// document backs them up: the same visual style as an existing heading or a
/// peer candidate, or a coherent section numbering run. One-off bold labels,
/// ToC lines, captions, list items and reference entries are left alone.
pub(crate) fn promote_heading_sequences(pages: &mut [Page]) {
    let body = body_profile(pages);
    let mut entries = Vec::new();
    let mut eligible = 0usize;
    let mut order = 0usize;
    for (page_index, page) in pages.iter().enumerate() {
        let top = page.height * MARGIN_BAND;
        let bottom = page.height * (1.0 - MARGIN_BAND);
        for (block_index, block) in page.blocks.iter().enumerate() {
            order += 1;
            let (lines, text, heading) = match block {
                Block::Paragraph { lines, text, .. } => (lines, text, None),
                Block::Heading {
                    lines, text, level, ..
                } => (lines, text, Some(*level)),
                Block::List { .. } | Block::Table { .. } => {
                    eligible += 1;
                    continue;
                }
                _ => continue,
            };
            eligible += 1;
            if lines.is_empty() || heading.is_none() && lines.len() > 2 {
                continue;
            }
            let bbox = block.bbox();
            if heading.is_none()
                && (bbox.y < top
                    || bbox.bottom() > bottom
                    || bbox.x >= page.width
                    || has_row_neighbour(page, block_index))
            {
                continue;
            }
            let Some(font_size) = dominant_font_size(lines) else {
                continue;
            };
            if font_size < body.size * MIN_FONT_RATIO {
                continue;
            }
            let text = text.trim().to_owned();
            let numbering = parse_numbering(&text);
            if numbering.is_some() && has_additional_decimal_numbering(&text) {
                continue;
            }
            let bold = mostly_bold(lines);
            if heading.is_none() && !title_like(&text, numbering.is_some(), bold) {
                continue;
            }
            let Some(font) = dominant_font(lines) else {
                continue;
            };
            let followed_by_body = page
                .blocks
                .get(block_index + 1)
                .is_some_and(|next| is_body_paragraph(next, &body));
            entries.push(Entry {
                page: page_index,
                block: block_index,
                order,
                font_size,
                style: VisualStyle {
                    font,
                    x_bucket: (bbox.x / X_BUCKET_POINTS).round() as i32,
                    bold,
                },
                numbering,
                heading,
                text,
                followed_by_body,
            });
        }
    }

    let max_group = (eligible * MAX_SEQUENCE_DENSITY_PERCENT / 100).max(4);
    let distinct = |entry: &Entry| {
        entry.style.bold
            || body
                .font
                .as_ref()
                .is_none_or(|font| entry.style.font != *font)
    };
    let styled =
        |entry: &Entry| entry.font_size >= body.size * 1.05 || entry.style.bold && distinct(entry);
    // Blocks of body text must separate two sections; a compact run of
    // numbered bold lines is an ordered list.
    let separated = |a: &Entry, b: &Entry| a.page != b.page || a.order.abs_diff(b.order) >= 2;

    let mut decisions: HashMap<(usize, usize), u8> = HashMap::new();
    for (index, candidate) in entries.iter().enumerate() {
        if candidate.heading.is_some() || !styled(candidate) {
            continue;
        }
        let level = numbering_support(index, &entries, &styled, &separated, max_group)
            .or_else(|| style_support(index, &entries, max_group));
        if let Some(level) = level {
            decisions.insert((candidate.page, candidate.block), level);
        }
    }

    for ((page_index, block_index), level) in decisions {
        let page = &mut pages[page_index];
        let block = &mut page.blocks[block_index];
        if let Block::Paragraph { bbox, text, lines } = block {
            *block = Block::Heading {
                bbox: *bbox,
                text: std::mem::take(text),
                level,
                lines: std::mem::take(lines),
            };
            page.sentences
                .retain(|sentence| sentence.block_index != block_index);
        }
    }
}

/// A numbered candidate is backed by another styled entry of the same kind and
/// font that forms a hierarchy (2 / 2.1) or a sibling run (2.1 / 2.2), with
/// body text between them.
fn numbering_support(
    index: usize,
    entries: &[Entry],
    styled: &dyn Fn(&Entry) -> bool,
    separated: &dyn Fn(&Entry, &Entry) -> bool,
    max_group: usize,
) -> Option<u8> {
    let candidate = &entries[index];
    let (kind, parts) = candidate.numbering.as_ref()?;
    let peers: Vec<&Entry> = entries
        .iter()
        .filter(|other| {
            other.numbering.as_ref().is_some_and(|(k, _)| k == kind)
                && other.style.font == candidate.style.font
                && other.style.bold == candidate.style.bold
                && (other.heading.is_some() || styled(other))
        })
        .collect();
    if peers.len() > max_group {
        return None;
    }
    let supported = peers.iter().any(|other| {
        if std::ptr::eq(*other, candidate) || other.text == candidate.text {
            return false;
        }
        let (_, other_parts) = other.numbering.as_ref().expect("filtered above");
        let hierarchy = parts.len() != other_parts.len()
            && (parts.starts_with(other_parts) || other_parts.starts_with(parts));
        let siblings = parts.len() == other_parts.len()
            && parts[..parts.len() - 1] == other_parts[..other_parts.len() - 1]
            && parts.last().zip(other_parts.last()).is_some_and(|(a, b)| {
                let gap = a.abs_diff(*b);
                (1..=2).contains(&gap) && (*a > *b) == (candidate.order > other.order)
            });
        (hierarchy || siblings) && separated(candidate, other)
    });
    supported.then(|| parts.len().clamp(1, 6) as u8)
}

/// An unnumbered (or unsupported numbered) bold candidate is backed by an
/// existing heading of the same style and size, or by another candidate of the
/// same style when both introduce body text.
fn style_support(index: usize, entries: &[Entry], max_group: usize) -> Option<u8> {
    let candidate = &entries[index];
    if !candidate.style.bold || !candidate.followed_by_body {
        return None;
    }
    let same_style = |other: &Entry| {
        other.style == candidate.style && (other.font_size - candidate.font_size).abs() <= 0.5
    };
    let group: Vec<&Entry> = entries.iter().filter(|other| same_style(other)).collect();
    if group.len() > max_group {
        return None;
    }
    let distinct_texts: HashSet<String> = group
        .iter()
        .map(|entry| entry.text.to_lowercase())
        .collect();
    if distinct_texts.len() < 2 {
        return None;
    }
    if let Some(level) = group.iter().find_map(|other| other.heading) {
        return Some(level);
    }
    let peers = group
        .iter()
        .filter(|other| !std::ptr::eq(**other, candidate) && other.followed_by_body)
        .count();
    (peers >= 1).then_some(2)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::BBox;

    fn line(text: &str, x: f32, y: f32, size: f32, font: &str, weight: u16) -> TextLine {
        let bbox = BBox {
            x,
            y,
            width: text.chars().count() as f32 * size * 0.45,
            height: size,
        };
        TextLine {
            text: text.into(),
            bbox,
            font_size: size,
            font_weight: weight,
            spans: vec![Span {
                text: text.into(),
                bbox,
                font_size: size,
                font_weight: weight,
                font_name: font.into(),
                rotation: 0.0,
            }],
        }
    }

    fn paragraph(lines: Vec<TextLine>) -> Block {
        let bbox = lines.iter().map(|l| l.bbox).reduce(BBox::union).unwrap();
        let text = lines
            .iter()
            .map(|l| l.text.as_str())
            .collect::<Vec<_>>()
            .join(" ");
        Block::Paragraph { bbox, text, lines }
    }

    fn heading(line: TextLine) -> Block {
        Block::Heading {
            bbox: line.bbox,
            text: line.text.clone(),
            level: 2,
            lines: vec![line],
        }
    }

    const BODY: &str = "Ordinary body prose that runs across the column and continues on.";

    fn body(y: f32) -> Block {
        paragraph(vec![
            line(BODY, 72.0, y, 10.0, "Times-Roman", 400),
            line(BODY, 72.0, y + 12.0, 10.0, "Times-Roman", 400),
        ])
    }

    fn page(blocks: Vec<Block>) -> Page {
        Page {
            number: 1,
            width: 612.0,
            height: 792.0,
            blocks,
            citations: Vec::new(),
            note_references: Vec::new(),
            sentences: Vec::new(),
            semantic_regions: Vec::new(),
            internal_links: Vec::new(),
            marked_objects: Vec::new(),
            images: Vec::new(),
            lines: Vec::new(),
            rules: Vec::new(),
        }
    }

    fn kinds(page: &Page) -> Vec<&'static str> {
        page.blocks
            .iter()
            .map(|block| match block {
                Block::Heading { .. } => "H",
                Block::Paragraph { .. } => "P",
                _ => "?",
            })
            .collect()
    }

    #[test]
    fn numbered_sections_at_body_size_with_bold_face_name_are_promoted() {
        let font = "AdvTT28000ce1.B";
        let mut pages = vec![
            page(vec![
                paragraph(vec![line("1. Introduction", 72.0, 100.0, 10.0, font, 0)]),
                body(120.0),
                paragraph(vec![line("2. Methods", 72.0, 300.0, 10.0, font, 0)]),
                body(320.0),
            ]),
            page(vec![
                paragraph(vec![line("3. Results", 72.0, 100.0, 10.0, font, 0)]),
                body(120.0),
            ]),
        ];
        promote_heading_sequences(&mut pages);
        assert_eq!(kinds(&pages[0]), ["H", "P", "H", "P"]);
        assert_eq!(kinds(&pages[1]), ["H", "P"]);
    }

    #[test]
    fn compact_numbered_bold_list_is_not_promoted() {
        let font = "Arial-BoldMT";
        let mut pages = vec![page(vec![
            body(80.0),
            paragraph(vec![line(
                "1. Configure Server",
                72.0,
                120.0,
                10.0,
                font,
                700,
            )]),
            paragraph(vec![line(
                "2. Install Package",
                72.0,
                132.0,
                10.0,
                font,
                700,
            )]),
            body(160.0),
        ])];
        promote_heading_sequences(&mut pages);
        assert_eq!(kinds(&pages[0]), ["P", "P", "P", "P"]);
    }

    #[test]
    fn unstyled_numbered_lines_are_not_promoted() {
        let mut pages = vec![page(vec![
            paragraph(vec![line(
                "1. The entries are removed",
                72.0,
                100.0,
                10.0,
                "Times-Roman",
                400,
            )]),
            body(120.0),
            paragraph(vec![line(
                "2. The entries are added",
                72.0,
                300.0,
                10.0,
                "Times-Roman",
                400,
            )]),
            body(320.0),
        ])];
        promote_heading_sequences(&mut pages);
        assert_eq!(kinds(&pages[0]), ["P", "P", "P", "P"]);
    }

    #[test]
    fn sentence_case_bold_subheading_backed_by_existing_heading_is_promoted() {
        let font = "Calibri-Bold";
        let mut pages = vec![page(vec![
            heading(line(
                "Study design and setting",
                72.0,
                100.0,
                11.0,
                font,
                700,
            )),
            body(120.0),
            paragraph(vec![line("Data analysis", 72.0, 300.0, 11.0, font, 700)]),
            body(320.0),
        ])];
        promote_heading_sequences(&mut pages);
        assert_eq!(kinds(&pages[0]), ["H", "P", "H", "P"]);
    }

    #[test]
    fn singleton_bold_label_is_not_promoted() {
        let mut pages = vec![page(vec![
            body(80.0),
            paragraph(vec![line(
                "Important Label",
                72.0,
                200.0,
                10.0,
                "Times-Bold",
                700,
            )]),
            body(220.0),
        ])];
        promote_heading_sequences(&mut pages);
        assert_eq!(kinds(&pages[0]), ["P", "P", "P"]);
    }

    #[test]
    fn running_header_in_page_margin_is_not_promoted() {
        let font = "Times-Bold";
        let mut pages = vec![page(vec![
            paragraph(vec![line("Journal of Things", 72.0, 20.0, 10.0, font, 700)]),
            body(80.0),
            paragraph(vec![line("Background Work", 72.0, 300.0, 10.0, font, 700)]),
            body(320.0),
        ])];
        promote_heading_sequences(&mut pages);
        assert_eq!(kinds(&pages[0]), ["P", "P", "P", "P"]);
    }

    #[test]
    fn captions_toc_and_references_are_rejected() {
        assert!(!title_like("Figure 4.5. Breakdown of Fuel", false, true));
        assert!(!title_like(
            "Biological Macromolecules ........ 10",
            false,
            true
        ));
        assert!(!title_like("Smith J, Doe A, 2019, Nature", false, true));
        assert!(!title_like("• Superior Performance Across", false, true));
        assert!(title_like("Sample size determination", false, true));
        assert!(title_like("5. Natural dispersal", true, true));
    }

    #[test]
    fn bold_font_name_markers() {
        for name in [
            "Brill-Bold",
            "ABCDEF+MyriadPro-BoldIt",
            "AdvTT28000ce1.B",
            "Arial,Bold",
            "NimbusRomNo9L-Medi",
            "Inter-SemiBold",
            "CMBX12",
            "SFBX1000",
        ] {
            assert!(font_name_is_bold(name), "{name}");
        }
        for name in [
            "Brill-Roman",
            "AdvTT28000ce1",
            "Calibri",
            "TimesNewRomanPSMT",
            "Bembo",
            "CMR10",
            "CMTI10",
        ] {
            assert!(!font_name_is_bold(name), "{name}");
        }
    }

    #[test]
    fn numbering_parser_accepts_sections_and_rejects_prose() {
        assert_eq!(
            parse_numbering("2.1. Diesel use"),
            Some((NumberingKind::Decimal, vec![2, 1]))
        );
        assert_eq!(
            parse_numbering("2.1 Diesel use"),
            Some((NumberingKind::Decimal, vec![2, 1]))
        );
        assert_eq!(
            parse_numbering("IV. Results"),
            Some((NumberingKind::Roman, vec![4]))
        );
        assert_eq!(parse_numbering("3 apples"), None);
        assert_eq!(parse_numbering("I think"), None);
    }
}
