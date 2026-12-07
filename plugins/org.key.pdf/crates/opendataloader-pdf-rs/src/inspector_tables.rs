//! Table detection through pdf-inspector's detectors (MIT, pinned in Cargo.toml),
//! called unmodified.
//!
//! Text stays PDFium's: a page's `TextLine`s are cut into phrases (words joined
//! up to a column gap or a cell border, the granularity of upstream's
//! content-stream runs), handed to the detectors as `TextItem`s, and every
//! table that comes back is rebuilt from those same phrases, so cell text and
//! geometry keep pointing at PDFium characters. Only the decision which
//! phrases form which cell is inspector's.
//!
//! The calls follow upstream's markdown pipeline (`markdown::mod`): bar-chart
//! regions masked first, rect tables, line tables only when no rect table or
//! chart claimed text, the text heuristic last; each table read back through
//! `table_to_markdown` so upstream's row cleanup applies.
//!
//! Coordinates: ours are top-left, y down; inspector's are PDF user space, y
//! up, with `TextItem::y` the baseline. The page height is not known here, so
//! the frame is flipped about a height that covers every line, rule and
//! rectangle on the page; the detectors only compare positions.

use std::collections::HashSet;

use pdf_inspector::tables::{
    detect_chart_regions, detect_tables, detect_tables_from_lines, detect_tables_from_rects,
    table_to_markdown, Table, TableKind,
};
use pdf_inspector::types::{ItemType, PdfLine, PdfRect, TextItem};

use crate::model::{BBox, Block, Rule, TableCell, TextLine};

/// One word of a PDFium line: consecutive spans with no space between them.
#[derive(Clone, Debug)]
struct Word {
    line: usize,
    text: String,
    bbox: BBox,
}

/// A table found by inspector, rebuilt from PDFium words.
pub(super) struct InspectorTable {
    pub block: Block,
    /// Indices into the page's lines that the table took.
    pub lines: HashSet<usize>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Source {
    Rects,
    Lines,
    Heuristic,
}

/// Which inspector detectors run.
#[derive(Clone, Copy, Debug)]
pub(super) struct Detectors {
    /// Vector-rule tables (full grids, booktabs, open-edge grids).
    pub ruled: bool,
    /// Inspector's text-alignment heuristic, for tables without rules.
    pub heuristic: bool,
}

pub(super) fn inspector_tables(
    lines: &[TextLine],
    rules: &[Rule],
    rects: &[BBox],
    detectors: Detectors,
) -> Vec<InspectorTable> {
    let words = page_phrases(page_words(lines), rules, rects);
    if words.len() < 4 {
        return Vec::new();
    }
    let flip = lines
        .iter()
        .map(|line| line.bbox.bottom())
        .chain(rules.iter().map(|rule| rule.y1.max(rule.y2)))
        .chain(rects.iter().map(|rect| rect.bottom()))
        .fold(0.0_f32, f32::max)
        + 72.0;
    let items: Vec<TextItem> = words.iter().map(|word| text_item(word, lines, flip)).collect();
    let pdf_rects: Vec<PdfRect> = rects
        .iter()
        .map(|rect| PdfRect {
            x: rect.x,
            y: flip - rect.bottom(),
            width: rect.width,
            height: rect.height,
            page: 1,
        })
        .collect();
    // Bar-chart regions, as upstream masks them: their labels and values
    // must not be gridded into a table by any detector.
    let charts = detect_chart_regions(&items, &pdf_rects, 1);
    let in_chart: Vec<bool> = items
        .iter()
        .map(|item| item_in_chart(item, &charts))
        .collect();
    let mut result: Vec<InspectorTable> = Vec::new();
    let mut taken: HashSet<usize> = HashSet::new();

    // As upstream's markdown pipeline: rect tables first (none that reach
    // into a chart); line tables only when neither a rect table nor a chart
    // claimed any word.
    let mut rect_claimed = false;
    if detectors.ruled && !pdf_rects.is_empty() {
        let (rect_tables, _hints) = detect_tables_from_rects(&items, &pdf_rects, 1);
        rect_claimed = !rect_tables.is_empty();
        for table in rect_tables {
            if table.item_indices.iter().any(|&index| in_chart.get(index) == Some(&true)) {
                continue;
            }
            if let Some(found) = accept(&table, &words, lines, rules, &taken, Source::Rects) {
                taken.extend(found.lines.iter().copied());
                result.push(found);
            }
        }
    }

    if detectors.ruled && !rect_claimed && charts.is_empty() && !rules.is_empty() {
        let pdf_lines: Vec<PdfLine> = rules
            .iter()
            .map(|rule| PdfLine {
                x1: rule.x1,
                y1: flip - rule.y1,
                x2: rule.x2,
                y2: flip - rule.y2,
                page: 1,
            })
            .collect();
        for table in detect_tables_from_lines(&items, &pdf_lines, 1) {
            if let Some(found) = accept(&table, &words, lines, rules, &taken, Source::Lines) {
                taken.extend(found.lines.iter().copied());
                result.push(found);
            }
        }
    }

    if detectors.heuristic {
        // The heuristic clusters item edges into columns, so it gets phrases
        // as upstream's content-stream runs are, not words: one item per
        // PDFium line (lines already break at gaps wider than a word space).
        // Lines a ruled table took or that sit in a chart are left out.
        let phrases: Vec<Word> = lines
            .iter()
            .enumerate()
            .filter(|(index, line)| !taken.contains(index) && !line.text.trim().is_empty())
            .filter(|(index, _)| {
                let (inside, total) = words
                    .iter()
                    .zip(&in_chart)
                    .filter(|(word, _)| word.line == *index)
                    .fold((0, 0), |(inside, total), (_, &chart)| (inside + chart as usize, total + 1));
                inside * 2 <= total
            })
            .map(|(index, line)| Word {
                line: index,
                text: line.text.trim().to_owned(),
                bbox: line.bbox,
            })
            .collect();
        if phrases.len() >= 6 {
            let phrase_items: Vec<TextItem> =
                phrases.iter().map(|phrase| text_item(phrase, lines, flip)).collect();
            let base = body_font_size(lines);
            for table in detect_tables(&phrase_items, base, false) {
                if let Some(found) = accept(&table, &phrases, lines, rules, &taken, Source::Heuristic) {
                    taken.extend(found.lines.iter().copied());
                    result.push(found);
                }
            }
        }
    }
    result
}

/// Upstream's chart test (`markdown::item_is_in_chart_region`) without its
/// adjacent-label refinement: the item's centre within the padded region.
fn item_in_chart(item: &TextItem, charts: &[(f32, f32, f32, f32)]) -> bool {
    const PAD: f32 = 20.0;
    let centre = item.x + item.width / 2.0;
    charts.iter().any(|&(x0, y0, x1, y1)| {
        centre >= x0 - PAD && centre <= x1 + PAD && item.y >= y0 - PAD && item.y <= y1 + PAD
    })
}

/// Words joined into phrases, the granularity of upstream's content-stream
/// runs: neighbours on one line stay together unless a vertical rule or a
/// rectangle edge stands in the gap between them (a cell border).
const PHRASE_GAP: f32 = 0.5;

fn page_phrases(words: Vec<Word>, rules: &[Rule], rects: &[BBox]) -> Vec<Word> {
    let mut separators: Vec<(f32, f32, f32)> = rules
        .iter()
        .filter(|rule| rule.vertical())
        .map(|rule| ((rule.x1 + rule.x2) * 0.5, rule.y1.min(rule.y2), rule.y1.max(rule.y2)))
        .collect();
    for rect in rects.iter().filter(|rect| rect.height >= 5.0) {
        separators.push((rect.x, rect.y, rect.bottom()));
        separators.push((rect.right(), rect.y, rect.bottom()));
    }
    let mut phrases: Vec<Word> = Vec::new();
    for word in words {
        if let Some(last) = phrases.last_mut() {
            let centre_y = (last.bbox.center_y() + word.bbox.center_y()) * 0.5;
            let divided = separators.iter().any(|&(x, top, bottom)| {
                x > last.bbox.right() - 1.0
                    && x < word.bbox.x + 1.0
                    && top <= centre_y
                    && bottom >= centre_y
            });
            // Wider than a word space: a column gap, as a producer would
            // have started a new run there.
            let size = last.bbox.height.min(word.bbox.height);
            let wide = word.bbox.x - last.bbox.right() > size * PHRASE_GAP;
            if last.line == word.line && !divided && !wide {
                last.text.push(' ');
                last.text.push_str(&word.text);
                last.bbox = last.bbox.union(word.bbox);
                continue;
            }
        }
        phrases.push(word);
    }
    phrases
}

fn page_words(lines: &[TextLine]) -> Vec<Word> {
    let mut words = Vec::new();
    for (line_index, line) in lines.iter().enumerate() {
        let mut current: Option<Word> = None;
        let mut previous_right: Option<f32> = None;
        for span in &line.spans {
            let text = span.text.trim();
            if text.is_empty() {
                continue;
            }
            // `line_from_glyphs` puts a space between spans more than 0.1 pt apart.
            let joined = previous_right.is_some_and(|right| span.bbox.x - right <= 0.1);
            match current.as_mut() {
                Some(word) if joined => {
                    word.text.push_str(text);
                    word.bbox = word.bbox.union(span.bbox);
                }
                _ => {
                    if let Some(word) = current.take() {
                        words.push(word);
                    }
                    current = Some(Word {
                        line: line_index,
                        text: text.to_owned(),
                        bbox: span.bbox,
                    });
                }
            }
            previous_right = Some(span.bbox.right());
        }
        if let Some(word) = current {
            words.push(word);
        }
    }
    words
}

fn text_item(word: &Word, lines: &[TextLine], flip: f32) -> TextItem {
    let line = &lines[word.line];
    let span = line
        .spans
        .iter()
        .filter(|span| span.bbox.x < word.bbox.right() && span.bbox.right() > word.bbox.x)
        .max_by(|a, b| a.font_size.total_cmp(&b.font_size))
        .or(line.spans.first());
    let font_size = span.map_or(line.font_size, |span| span.font_size).max(1.0);
    let font_name = span.map_or_else(String::new, |span| span.font_name.clone());
    let weight = span.map_or(line.font_weight, |span| span.font_weight);
    let lower = font_name.to_ascii_lowercase();
    // PDFium's loose glyph box reaches the descender; the baseline sits about a
    // fifth of the box above its bottom.
    let baseline = word.bbox.bottom() - word.bbox.height * 0.2;
    TextItem {
        text: word.text.clone(),
        x: word.bbox.x,
        y: flip - baseline,
        width: word.bbox.width,
        height: font_size,
        rotation: 0.0,
        advance_known: true,
        font: font_name,
        font_tag: String::new(),
        legacy_symbol_rewrite: false,
        font_size,
        page: 1,
        is_bold: weight >= 600 || lower.contains("bold") || lower.contains("black"),
        is_italic: lower.contains("italic") || lower.contains("oblique"),
        font_weight: Some(weight),
        bold_source: None,
        fixed_pitch: None,
        fill_color: None,
        stroke_color: None,
        render_mode: None,
        is_underline: false,
        is_strikeout: false,
        layout_strikeout: false,
        item_type: ItemType::Text,
        mcid: None,
        baseline_shift: 0.0,
    }
}

fn body_font_size(lines: &[TextLine]) -> f32 {
    let mut counts: Vec<(i32, usize)> = Vec::new();
    for line in lines {
        let key = (line.font_size * 2.0).round() as i32;
        let chars = line.text.chars().filter(|c| !c.is_whitespace()).count();
        match counts.iter_mut().find(|entry| entry.0 == key) {
            Some(entry) => entry.1 += chars,
            None => counts.push((key, chars)),
        }
    }
    counts
        .into_iter()
        .max_by_key(|entry| entry.1)
        .map_or(10.0, |entry| entry.0 as f32 / 2.0)
}

/// Text of an inspector cell with its markup and whitespace removed, for
/// matching against words.
fn normalized(text: &str) -> String {
    text.replace("<sup>", "")
        .replace("</sup>", "")
        .replace("<sub>", "")
        .replace("</sub>", "")
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect()
}

fn accept(
    table: &Table,
    words: &[Word],
    lines: &[TextLine],
    rules: &[Rule],
    taken: &HashSet<usize>,
    source: Source,
) -> Option<InspectorTable> {
    let from_rects = source == Source::Rects;
    if table.kind == TableKind::Toc {
        return None;
    }
    // Upstream's markdown cleanup: continuation rows merged into the row
    // they continue, footnote rows and empty rows dropped.
    let grid = cleaned_cells(table);
    let rows = grid.len();
    let columns = grid.iter().map(Vec::len).max().unwrap_or(0);
    // A one-column table is a stack of ruled boxes; only the rect detector,
    // which sees the boxes, may report one.
    if rows < 2 || columns == 0 || (columns == 1 && (!from_rects || rows < 3)) {
        return None;
    }
    if looks_like_figure(&grid, source) {
        return None;
    }
    // Rules make a table more likely but also frame text boxes (author
    // panels, sidebars): ruled grids get a laxer prose test.
    let prose_share = if source == Source::Heuristic { 0.4 } else { 0.6 };
    if looks_like_prose(&grid, prose_share) {
        return None;
    }
    let members: Vec<usize> = table
        .item_indices
        .iter()
        .copied()
        .filter(|&index| index < words.len())
        .collect();
    if members.is_empty() {
        return None;
    }
    // Whole lines: a line goes to the table when most of its words do. Its
    // remaining words are placed too, so no text is lost.
    let mut per_line: Vec<(usize, usize)> = Vec::new();
    for &index in &members {
        let line = words[index].line;
        match per_line.iter_mut().find(|entry| entry.0 == line) {
            Some(entry) => entry.1 += 1,
            None => per_line.push((line, 1)),
        }
    }
    let table_lines: HashSet<usize> = per_line
        .iter()
        .filter(|(line, count)| {
            let total = words.iter().filter(|word| word.line == *line).count();
            *count * 2 >= total
        })
        .map(|entry| entry.0)
        .collect();
    if table_lines.is_empty() || table_lines.iter().any(|line| taken.contains(line)) {
        return None;
    }
    // A line several text heights tall holds two rows whose characters the
    // line builder interleaved; cells built from it would be garbled, so the
    // page's text is left to the paragraph path.
    if table_lines.iter().any(|&line| interleaved(&lines[line])) {
        return None;
    }
    let mut chosen: Vec<usize> = (0..words.len())
        .filter(|&index| table_lines.contains(&words[index].line))
        .collect();
    chosen.sort_by(|&a, &b| {
        let (a, b) = (&words[a], &words[b]);
        a.bbox.y.total_cmp(&b.bbox.y).then(a.bbox.x.total_cmp(&b.bbox.x))
    });

    let normalized_cells: Vec<Vec<String>> = grid
        .iter()
        .map(|row| {
            let mut row: Vec<String> = row.iter().map(|text| normalized(text)).collect();
            row.resize(columns, String::new());
            row
        })
        .collect();
    let assignment = assign_words(&chosen, words, &normalized_cells, members.as_slice());
    // Lines none of whose words any cell accounts for (a footnote row the
    // cleanup moved out) stay outside the table.
    let matched_lines: HashSet<usize> = chosen
        .iter()
        .zip(&assignment)
        .filter(|(_, (_, matched))| *matched)
        .map(|(&word, _)| words[word].line)
        .collect();
    let table_lines: HashSet<usize> = table_lines.intersection(&matched_lines).copied().collect();
    let kept: Vec<(usize, (usize, usize))> = chosen
        .iter()
        .zip(&assignment)
        .filter(|(&word, _)| table_lines.contains(&words[word].line))
        .map(|(&word, &(cell, _))| (word, cell))
        .collect();
    if kept.is_empty() {
        return None;
    }
    let chosen: Vec<usize> = kept.iter().map(|entry| entry.0).collect();

    let mut texts: Vec<Vec<Vec<usize>>> = vec![vec![Vec::new(); columns]; rows];
    for &(word, (row, column)) in &kept {
        texts[row][column].push(word);
    }
    // Rows and columns without any word: keep them only where inspector had
    // text (a detector may carry a header into a spanned cell).
    let bbox = chosen
        .iter()
        .map(|&index| words[index].bbox)
        .reduce(BBox::union)?;
    let (xs, ys) = cell_edges(&texts, words, bbox, columns, rows);
    let mut cells = Vec::with_capacity(rows * columns);
    for row in 0..rows {
        for column in 0..columns {
            let mut fragments = texts[row][column].clone();
            fragments.sort_by(|&a, &b| {
                let (a, b) = (&words[a], &words[b]);
                a.line
                    .cmp(&b.line)
                    .then(a.bbox.x.total_cmp(&b.bbox.x))
            });
            let text = fragments
                .iter()
                .map(|&index| words[index].text.as_str())
                .collect::<Vec<_>>()
                .join(" ");
            cells.push(TableCell {
                row,
                column,
                row_span: 1,
                column_span: 1,
                text,
                bbox: BBox {
                    x: xs[column],
                    y: ys[row],
                    width: xs[column + 1] - xs[column],
                    height: ys[row + 1] - ys[row],
                },
            });
        }
    }
    let filled = cells.iter().filter(|cell| !cell.text.is_empty()).count();
    if filled < 3 {
        return None;
    }
    let ruled = source != Source::Heuristic && has_rule_frame(bbox, rules);
    Some(InspectorTable {
        block: Block::Table {
            bbox,
            rows,
            columns,
            cells,
            ruled,
            semantic_table_id: None,
            semantic_confidence: None,
            continues_from_previous_page: false,
            continues_on_next_page: false,
        },
        lines: table_lines,
    })
}

/// The table as upstream's `table_to_markdown` renders it, read back into
/// rows: that rendering carries upstream's cleanup (continuation rows merged,
/// footnote and empty rows dropped). Falls back to the raw cells when the
/// rendering does not read back as a rectangular grid.
fn cleaned_cells(table: &Table) -> Vec<Vec<String>> {
    let raw = || -> Vec<Vec<String>> {
        let columns = table.cells.iter().map(Vec::len).max().unwrap_or(0);
        table
            .cells
            .iter()
            .map(|row| {
                let mut row = row.clone();
                row.resize(columns, String::new());
                row
            })
            .collect()
    };
    let columns = table.cells.iter().map(Vec::len).max().unwrap_or(0);
    let markdown = table_to_markdown(table);
    let mut rows: Vec<Vec<String>> = Vec::new();
    for line in markdown.lines() {
        let line = line.trim();
        if !line.starts_with('|') {
            if line.is_empty() {
                continue;
            }
            // Footnotes follow the grid.
            break;
        }
        let inner = line.strip_prefix('|').unwrap_or(line);
        let inner = inner.strip_suffix('|').unwrap_or(inner);
        let row: Vec<String> = inner.split('|').map(|cell| cell.trim().to_owned()).collect();
        if row.iter().all(|cell| !cell.is_empty() && cell.chars().all(|c| c == '-')) {
            continue;
        }
        rows.push(row);
    }
    // The cleanup may also drop empty columns; any rectangular grid will do.
    let width = rows.first().map_or(0, Vec::len);
    if rows.is_empty() || width == 0 || width > columns || rows.iter().any(|row| row.len() != width) {
        return raw();
    }
    rows
}

/// Places every chosen word in a cell. Inspector built each cell's text from
/// its words in reading order, so the words are walked in reading order and
/// each goes to a cell whose text continues with it; when several do, the one
/// nearest the row and column the placed words establish wins. Words no cell
/// text accounts for (inspector left them out, or rewrote them) go to the
/// nearest cell by geometry.
fn assign_words(
    chosen: &[usize],
    words: &[Word],
    cells: &[Vec<String>],
    members: &[usize],
) -> Vec<((usize, usize), bool)> {
    let rows = cells.len();
    let columns = cells.first().map_or(0, Vec::len);
    let member_set: HashSet<usize> = members.iter().copied().collect();
    let mut cursor = vec![vec![0usize; columns]; rows];
    let mut assignment: Vec<Option<(usize, usize)>> = vec![None; chosen.len()];
    let token = |index: usize| -> String {
        words[index]
            .text
            .chars()
            .filter(|c| !c.is_whitespace())
            .collect()
    };
    // Reading order: line by line, left to right.
    let mut order: Vec<usize> = (0..chosen.len()).collect();
    order.sort_by(|&a, &b| {
        let (a, b) = (&words[chosen[a]], &words[chosen[b]]);
        a.line.cmp(&b.line).then(a.bbox.x.total_cmp(&b.bbox.x))
    });
    for pass in 0..2 {
        for &slot in &order {
            if assignment[slot].is_some() || !member_set.contains(&chosen[slot]) {
                continue;
            }
            let text = token(chosen[slot]);
            if text.is_empty() {
                continue;
            }
            let mut candidates: Vec<(usize, usize)> = Vec::new();
            for row in 0..rows {
                for column in 0..columns {
                    let rest = &cells[row][column][cursor[row][column]..];
                    let fits = if pass == 0 {
                        rest.starts_with(&text)
                    } else {
                        rest.contains(&text)
                    };
                    if fits {
                        candidates.push((row, column));
                    }
                }
            }
            if candidates.is_empty() {
                continue;
            }
            let (row_centres, column_spans) =
                placed_geometry(chosen, words, &assignment, rows, columns);
            let best = nearest(&words[chosen[slot]], &candidates, &row_centres, &column_spans);
            let rest = &cells[best.0][best.1][cursor[best.0][best.1]..];
            let offset = rest.find(&text).unwrap_or(0) + text.len();
            cursor[best.0][best.1] += offset;
            assignment[slot] = Some(best);
        }
    }
    let (row_centres, column_spans) = placed_geometry(chosen, words, &assignment, rows, columns);
    let everywhere: Vec<(usize, usize)> = (0..rows)
        .flat_map(|row| (0..columns).map(move |column| (row, column)))
        .collect();
    (0..chosen.len())
        .map(|slot| match assignment[slot] {
            Some(cell) => (cell, true),
            None => (
                nearest(&words[chosen[slot]], &everywhere, &row_centres, &column_spans),
                false,
            ),
        })
        .collect()
}

fn nearest(
    word: &Word,
    candidates: &[(usize, usize)],
    row_centres: &RowCentres,
    column_spans: &ColumnSpans,
) -> (usize, usize) {
    let score = |&(row, column): &(usize, usize)| {
        let dy = row_centres[row].map_or(500.0, |centre| (word.bbox.center_y() - centre).abs());
        let dx = column_spans[column].map_or(500.0, |(left, right)| {
            if word.bbox.right() < left {
                left - word.bbox.right()
            } else if word.bbox.x > right {
                word.bbox.x - right
            } else {
                0.0
            }
        });
        dy * 2.0 + dx
    };
    candidates
        .iter()
        .copied()
        .min_by(|a, b| score(a).total_cmp(&score(b)))
        .unwrap_or((0, 0))
}

type RowCentres = Vec<Option<f32>>;
type ColumnSpans = Vec<Option<(f32, f32)>>;

fn placed_geometry(
    chosen: &[usize],
    words: &[Word],
    assignment: &[Option<(usize, usize)>],
    rows: usize,
    columns: usize,
) -> (RowCentres, ColumnSpans) {
    let mut row_sum = vec![(0.0_f32, 0usize); rows];
    let mut column_spans: ColumnSpans = vec![None; columns];
    for (slot, &index) in chosen.iter().enumerate() {
        let Some((row, column)) = assignment[slot] else {
            continue;
        };
        let bbox = words[index].bbox;
        row_sum[row].0 += bbox.center_y();
        row_sum[row].1 += 1;
        column_spans[column] = Some(match column_spans[column] {
            Some((left, right)) => (left.min(bbox.x), right.max(bbox.right())),
            None => (bbox.x, bbox.right()),
        });
    }
    let row_centres = row_sum
        .into_iter()
        .map(|(sum, count)| (count > 0).then(|| sum / count as f32))
        .collect();
    (row_centres, column_spans)
}

/// Cell edges from the words placed in each row and column: boundaries fall
/// midway between neighbours, the outer ones on the table box. Empty rows and
/// columns share the space between their neighbours.
fn cell_edges(
    texts: &[Vec<Vec<usize>>],
    words: &[Word],
    bbox: BBox,
    columns: usize,
    rows: usize,
) -> (Vec<f32>, Vec<f32>) {
    let extent = |indices: &mut dyn Iterator<Item = usize>, vertical: bool| {
        indices.fold(None, |acc: Option<(f32, f32)>, index| {
            let b = words[index].bbox;
            let (low, high) = if vertical { (b.y, b.bottom()) } else { (b.x, b.right()) };
            Some(acc.map_or((low, high), |(l, h)| (l.min(low), h.max(high))))
        })
    };
    let column_extents: Vec<Option<(f32, f32)>> = (0..columns)
        .map(|column| {
            extent(
                &mut texts.iter().flat_map(|row| row[column].iter().copied()),
                false,
            )
        })
        .collect();
    let row_extents: Vec<Option<(f32, f32)>> = (0..rows)
        .map(|row| extent(&mut texts[row].iter().flatten().copied(), true))
        .collect();
    (
        edges(&column_extents, bbox.x, bbox.right()),
        edges(&row_extents, bbox.y, bbox.bottom()),
    )
}

fn edges(extents: &[Option<(f32, f32)>], start: f32, end: f32) -> Vec<f32> {
    let count = extents.len();
    let mut result = vec![f32::NAN; count + 1];
    result[0] = start;
    result[count] = end;
    for boundary in 1..count {
        let before = extents[..boundary].iter().rev().find_map(|e| *e);
        let after = extents[boundary..].iter().find_map(|e| *e);
        if let (Some(before), Some(after)) = (extents[boundary - 1], extents[boundary]) {
            result[boundary] = ((before.1 + after.0) * 0.5).clamp(start, end);
        } else if let (Some(before), Some(after)) = (before, after) {
            // Spread empty tracks evenly over the gap they sit in.
            let first_empty = (0..boundary).rev().find(|&i| extents[i].is_some()).map_or(0, |i| i + 1);
            let last_empty = (boundary..count).find(|&i| extents[i].is_some()).unwrap_or(count);
            let gap_start = before.1.min(after.0);
            let gap_end = after.0.max(gap_start);
            let slots = (last_empty - first_empty + 1) as f32;
            let position = (boundary - first_empty) as f32 + 0.5;
            result[boundary] = gap_start + (gap_end - gap_start) * (position / slots).min(1.0);
        }
    }
    // Fill anything still unknown linearly and keep the edges ordered.
    for boundary in 1..count {
        if result[boundary].is_nan() {
            let next = (boundary + 1..=count).find(|&i| !result[i].is_nan()).unwrap_or(count);
            let step = (result[next] - result[boundary - 1]) / (next - boundary + 1) as f32;
            result[boundary] = result[boundary - 1] + step;
        }
        result[boundary] = result[boundary].max(result[boundary - 1]);
    }
    result[count] = result[count].max(result[count - 1]);
    result
}

fn interleaved(line: &TextLine) -> bool {
    line.bbox.height > line.font_size.max(1.0) * 2.5
}

/// Figures read as tables (timelines, diagrams with labels) leave most cells
/// empty or holding single characters.
fn looks_like_figure(cells: &[Vec<String>], source: Source) -> bool {
    let total: usize = cells.iter().map(Vec::len).sum();
    let filled: Vec<&str> = cells
        .iter()
        .flatten()
        .map(|cell| cell.trim())
        .filter(|cell| !cell.is_empty())
        .collect();
    // Without rules nothing but the text says it is a table: ask for a
    // denser grid.
    let minimum_fill = if source == Source::Heuristic { 0.4 } else { 0.25 };
    if total == 0 || (filled.len() as f32) < total as f32 * minimum_fill {
        return true;
    }
    let tiny = filled
        .iter()
        .filter(|cell| {
            let plain = normalized(cell);
            plain.chars().count() <= 1 && !plain.chars().all(|c| c.is_ascii_digit())
        })
        .count();
    tiny * 2 > filled.len()
}

/// Prose columns projected onto one grid (two-column pages, justified text
/// whose word gaps open into "columns", ruled text boxes): at least
/// `long_share` of the filled cells long sentences, or cells that run on into
/// the cell below.
fn looks_like_prose(cells: &[Vec<String>], long_share: f32) -> bool {
    let filled: Vec<&str> = cells
        .iter()
        .flatten()
        .map(|cell| cell.trim())
        .filter(|cell| !cell.is_empty())
        .collect();
    if filled.is_empty() {
        return true;
    }
    let long = filled
        .iter()
        .filter(|cell| {
            let chars = cell.chars().filter(|c| !c.is_whitespace()).count();
            let letters = cell.chars().filter(|c| c.is_alphabetic()).count();
            chars >= 28 && cell.split_whitespace().count() >= 5 && letters * 5 >= chars * 3
        })
        .count();
    if long as f32 >= filled.len() as f32 * long_share {
        return true;
    }
    let columns = cells.iter().map(Vec::len).max().unwrap_or(0);
    let mut run_ons = 0;
    for column in 0..columns {
        let mut previous: Option<&str> = None;
        for row in cells {
            let current = row.get(column).map_or("", |cell| cell.trim());
            if current.is_empty() {
                continue;
            }
            if let Some(previous) = previous {
                let open = !previous.ends_with(['.', ':', ';', '!', '?', ')', '%'])
                    && previous.chars().last().is_some_and(char::is_alphabetic);
                let continues = current.chars().next().is_some_and(char::is_lowercase);
                if open && continues {
                    run_ons += 1;
                }
            }
            previous = Some(current);
        }
    }
    run_ons >= 3 && run_ons * 5 >= filled.len()
}

/// Whether rules frame the table: two horizontal rules across most of its
/// width, at or beyond its top and bottom text.
fn has_rule_frame(bbox: BBox, rules: &[Rule]) -> bool {
    let spanning: Vec<f32> = rules
        .iter()
        .filter(|rule| rule.horizontal())
        .filter(|rule| {
            let left = rule.x1.min(rule.x2);
            let right = rule.x1.max(rule.x2);
            (right.min(bbox.right()) - left.max(bbox.x)).max(0.0) >= bbox.width * 0.6
        })
        .map(|rule| (rule.y1 + rule.y2) * 0.5)
        .filter(|y| *y >= bbox.y - 30.0 && *y <= bbox.bottom() + 30.0)
        .collect();
    spanning.len() >= 2
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Span;

    fn bbox(x: f32, y: f32, width: f32, height: f32) -> BBox {
        BBox { x, y, width, height }
    }

    /// A line of spans, one per word, each 5 pt per character on 10 pt type.
    fn line(words: &[(&str, f32)], y: f32) -> TextLine {
        let spans: Vec<Span> = words
            .iter()
            .map(|(text, x)| Span {
                text: (*text).to_owned(),
                bbox: bbox(*x, y, text.chars().count() as f32 * 5.0, 10.0),
                font_size: 10.0,
                font_weight: 400,
                font_name: "Test".into(),
                rotation: 0.0,
            })
            .collect();
        let mut extent = spans[0].bbox;
        for span in &spans {
            extent = extent.union(span.bbox);
        }
        TextLine {
            text: words.iter().map(|(text, _)| *text).collect::<Vec<_>>().join(" "),
            bbox: extent,
            font_size: 10.0,
            font_weight: 400,
            spans,
        }
    }

    fn rule(x1: f32, y1: f32, x2: f32, y2: f32) -> Rule {
        Rule { x1, y1, x2, y2, width: 0.5 }
    }

    /// A full grid: 3 columns × 4 rows of 20 pt, text set inside each cell,
    /// drawn as cell rectangles over border rules (as Word and LaTeX
    /// producers draw them).
    fn grid_page() -> (Vec<TextLine>, Vec<Rule>, Vec<BBox>) {
        let rows = [
            ["Name", "Count", "Share"],
            ["Alpha", "12", "40%"],
            ["Beta", "9", "30%"],
            ["Gamma", "9", "25%"],
        ];
        let columns = [100.0, 200.0, 300.0, 400.0];
        let lines = rows
            .iter()
            .enumerate()
            .map(|(row, cells)| {
                let y = 105.0 + row as f32 * 20.0;
                let words: Vec<(&str, f32)> =
                    cells.iter().enumerate().map(|(column, text)| (*text, columns[column] + 5.0)).collect();
                line(&words, y)
            })
            .collect();
        let mut rules = Vec::new();
        for row in 0..=4 {
            let y = 100.0 + row as f32 * 20.0;
            rules.push(rule(100.0, y, 400.0, y));
        }
        for x in columns {
            rules.push(rule(x, 100.0, x, 180.0));
        }
        let mut rects = Vec::new();
        for row in 0..4 {
            for column in 0..3 {
                rects.push(bbox(columns[column], 100.0 + row as f32 * 20.0, 100.0, 20.0));
            }
        }
        (lines, rules, rects)
    }

    const ALL: Detectors = Detectors { ruled: true, heuristic: true };

    #[test]
    fn ruled_grid_becomes_a_table_with_pdfium_text() {
        let (lines, rules, rects) = grid_page();
        let tables = inspector_tables(&lines, &rules, &rects, ALL);
        assert_eq!(tables.len(), 1);
        let Block::Table { rows, columns, cells, ruled, .. } = &tables[0].block else {
            panic!("expected a table");
        };
        assert_eq!((*rows, *columns), (4, 3));
        assert!(*ruled);
        let text = |row: usize, column: usize| {
            cells
                .iter()
                .find(|cell| cell.row == row && cell.column == column)
                .map(|cell| cell.text.clone())
                .unwrap_or_default()
        };
        assert_eq!(text(0, 0), "Name");
        assert_eq!(text(2, 1), "9");
        assert_eq!(text(3, 1), "9");
        assert_eq!(text(3, 2), "25%");
        assert_eq!(tables[0].lines.len(), 4);
    }

    #[test]
    fn detectors_off_find_nothing() {
        let (lines, rules, rects) = grid_page();
        let none = Detectors { ruled: false, heuristic: false };
        assert!(inspector_tables(&lines, &rules, &rects, none).is_empty());
    }

    #[test]
    fn interleaved_lines_never_join_a_table() {
        let (mut lines, rules, rects) = grid_page();
        // A line built from two text rows woven together stands far taller
        // than its type (the line-builder fault seen on bench doc 121).
        lines[2].bbox.height = 60.0;
        assert!(interleaved(&lines[2]));
        let tables = inspector_tables(&lines, &rules, &rects, ALL);
        assert!(tables.iter().all(|table| !table.lines.contains(&2)));
    }

    #[test]
    fn prose_is_not_a_table() {
        let sentence = [
            "the committee reviewed every submission carefully and",
            "found that most of the proposals were incomplete when",
            "they arrived so it asked each author for the missing",
        ];
        let cells: Vec<Vec<String>> = sentence
            .iter()
            .map(|text| vec![(*text).to_owned(), (*text).to_owned()])
            .collect();
        assert!(looks_like_prose(&cells, 0.6));
        let numbers = vec![
            vec!["Year".to_owned(), "Total".to_owned()],
            vec!["2020".to_owned(), "14".to_owned()],
            vec!["2021".to_owned(), "17".to_owned()],
        ];
        assert!(!looks_like_prose(&numbers, 0.4));
    }

    #[test]
    fn sparse_or_single_letter_grids_read_as_figures() {
        let sparse = vec![
            vec!["A".to_owned(), String::new(), String::new(), String::new()],
            vec![String::new(), String::new(), String::new(), "B".to_owned()],
        ];
        assert!(looks_like_figure(&sparse, Source::Rects));
        let letters = vec![
            vec!["x".to_owned(), "y".to_owned()],
            vec!["z".to_owned(), "w".to_owned()],
        ];
        assert!(looks_like_figure(&letters, Source::Lines));
        let digits = vec![
            vec!["1".to_owned(), "2".to_owned()],
            vec!["3".to_owned(), "4".to_owned()],
        ];
        assert!(!looks_like_figure(&digits, Source::Lines));
    }

    #[test]
    fn markdown_read_back_keeps_empty_first_cells() {
        let table = Table {
            columns: vec![0.0, 100.0],
            rows: vec![0.0, 20.0, 40.0],
            cells: vec![
                vec![String::new(), "2020".to_owned()],
                vec!["Total".to_owned(), "14".to_owned()],
                vec!["Mean".to_owned(), "7".to_owned()],
            ],
            item_indices: Vec::new(),
            kind: TableKind::Data,
        };
        let cells = cleaned_cells(&table);
        assert_eq!(cells.len(), 3);
        assert!(cells.iter().all(|row| row.len() == 2));
        assert_eq!(cells[1], vec!["Total".to_owned(), "14".to_owned()]);
    }

    #[test]
    fn rule_frame_needs_two_spanning_rules() {
        let area = bbox(100.0, 100.0, 300.0, 80.0);
        let booktabs = [rule(95.0, 98.0, 405.0, 98.0), rule(95.0, 182.0, 405.0, 182.0)];
        assert!(has_rule_frame(area, &booktabs));
        assert!(!has_rule_frame(area, &booktabs[..1]));
        let short = [rule(100.0, 98.0, 150.0, 98.0), rule(100.0, 182.0, 150.0, 182.0)];
        assert!(!has_rule_frame(area, &short));
    }
}
