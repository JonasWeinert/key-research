//! Region-led assembly of pages PP-DocLayoutV4 has read.
//!
//! V4 decides a page's blocks, their kinds and their reading order; the rules then work inside
//! each region on PDFium's lines, so every block keeps its characters' geometry (sentences, read
//! aloud, highlights). Pages without V4 results keep the rules-only assembly.
//!
//! - Each source line goes to the region that holds most of it (the smallest on a tie).
//! - Regions are emitted in V4's reading order:
//!   - titles become headings (their levels are set later, `heading_levels`);
//!   - text regions become paragraphs;
//!   - `reference_content` boxes become one reference list entry each;
//!   - footnotes become notes;
//!   - headers, footers and page numbers become furniture;
//!   - figures and charts become picture regions (their text leaves the reading flow);
//!   - tables take the rules' table at that place, else the rules run on the region's lines
//!     alone, else a row scaffold.
//! - Lines no region holds become paragraphs placed by geometry among the regions.
//!
//! Formulas, algorithms, lists, notes' links, citations and sentences are recognised later by the
//! same passes as on rules-only pages, from the blocks made here.

use std::collections::HashMap;

use crate::model::{BBox, Block, NoteItem, Page, ReferenceItem, SemanticRegion, TextLine};
use crate::onnx_layout::Detection;

/// What a region becomes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Kind {
    Title,
    SectionTitle,
    Text,
    Caption,
    Table,
    Picture,
    Header,
    Footer,
    PageNumber,
    Footnote,
    Reference,
    /// The box around a whole reference list (a column of it): its entries are `Reference`.
    ReferenceBlock,
    Formula,
    FormulaNumber,
    Algorithm,
}

fn kind(class_id: i32) -> Option<Kind> {
    Some(match class_id {
        0 | 2 | 4 | 22 | 23 => Kind::Text, // abstract, aside, content, text, vertical
        1 => Kind::Algorithm,
        3 | 9 | 13 | 14 | 20 => Kind::Picture,  // chart, footer_image, header_image, image, seal
        5 => Kind::Formula,
        6 => Kind::Title,
        7 => Kind::Caption,
        8 => Kind::Footer,
        10 => Kind::Footnote,
        24 => Kind::Caption, // vision_footnote: the note under a figure or table
        11 => Kind::FormulaNumber,
        12 => Kind::Header,
        16 => Kind::PageNumber,
        17 => Kind::SectionTitle,
        18 => Kind::ReferenceBlock,
        19 => Kind::Reference,
        21 => Kind::Table,
        _ => return None, // inline_formula (15) stays inside its text region
    })
}

/// The lowest score a V4 box needs to lead the page's assembly.
fn min_score(class_id: i32) -> f32 {
    match class_id {
        21 => 0.45,
        3 | 14 => 0.50,
        6 | 17 => 0.50,
        _ => 0.45,
    }
}

struct Region {
    kind: Kind,
    class_id: i32,
    score: f32,
    bbox: BBox,
    order: u32,
    lines: Vec<TextLine>,
}

/// Whether a page's detections can lead its assembly: V4's (they carry a reading order).
pub(crate) fn leads(detections: &[Detection]) -> bool {
    !detections.is_empty() && detections.iter().all(|d| d.order.is_some())
}

/// Rebuilds `page.blocks` from V4's regions and the page's source lines (`page.lines`, still
/// present at this stage). The rules' tables (`page.blocks`) are reused where V4 sees a table.
/// On page 1 it also answers the front matter its regions hold.
pub(crate) fn assemble(page: &mut Page, detections: &[Detection]) -> Option<crate::model::FrontMatter> {
    if !leads(detections) || page.lines.is_empty() {
        return None;
    }
    let mut regions = regions_from(detections);
    if regions.is_empty() {
        return None;
    }
    let mut leftover = Vec::new();
    for line in &repaired_lines(page) {
        match best_region(&regions, line.bbox) {
            Some(index) => regions[index].lines.push(line.clone()),
            None => leftover.push(line.clone()),
        }
    }
    attach_to_entries(&mut regions);
    let (labels, numbers) = formula_labels(&regions);
    let front = (page.number == 1).then(|| front_matter(&regions)).flatten();
    let rule_tables: Vec<Block> = page.blocks.iter().filter(|b| matches!(b, Block::Table { .. })).cloned().collect();
    let mut used_tables = vec![false; rule_tables.len()];

    // Region index → its blocks, in V4's order.
    let mut placed: Vec<(BBox, Vec<Block>)> = Vec::new();
    let mut semantic = Vec::new();
    let mut images = Vec::new();
    let mut references: Vec<ReferenceItem> = Vec::new();
    let mut reference_bbox: Option<BBox> = None;
    let flush_references = |placed: &mut Vec<(BBox, Vec<Block>)>, references: &mut Vec<ReferenceItem>, bbox: &mut Option<BBox>| {
        if references.is_empty() {
            return;
        }
        let items = std::mem::take(references);
        let bbox = bbox.take().unwrap_or_else(|| items.iter().map(|i| i.bbox).reduce(BBox::union).unwrap());
        let numbering_style = if items.iter().any(|i| i.label.is_some()) { "numeric" } else { "none" };
        placed.push((
            bbox,
            vec![Block::ReferenceList { bbox, numbering_style: numbering_style.into(), continued_from_previous: false, continues_on_next: false, items }],
        ));
    };
    // Text regions that start with a list marker, held until the run of them ends (V4 often
    // boxes each item of a list on its own).
    let mut items: Vec<(BBox, Vec<TextLine>)> = Vec::new();
    // Where the rules and V4 disagree strongly: kept as V4 has it, marked for review.
    let mut disputes: Vec<(BBox, &str)> = Vec::new();
    for (index, region) in regions.iter_mut().enumerate() {
        if !matches!(region.kind, Kind::Reference | Kind::ReferenceBlock) {
            flush_references(&mut placed, &mut references, &mut reference_bbox);
        }
        sort_lines(&mut region.lines);
        let lines = std::mem::take(&mut region.lines);
        let item = region.kind == Kind::Text
            && lines.first().is_some_and(crate::lists::starts_with_marker)
            && items.first().is_none_or(|(_, first)| (first[0].bbox.x - lines[0].bbox.x).abs() <= 18.0);
        if !item {
            flush_items(&mut placed, &mut items);
        }
        let mut add_semantic = |role: &str| {
            semantic.push(SemanticRegion {
                id: format!("onnx:{}:{}", page.number, index),
                role: role.into(),
                bbox: region.bbox,
                confidence: region.score,
                source: "onnx:pp-doclayoutv4".into(),
                alt_text: None,
                label: None,
                caption: None,
                target_id: None,
                external_url: None,
            });
        };
        match region.kind {
            Kind::Picture => {
                images.push(region.bbox);
                add_semantic("Figure");
                // A chart's or a diagram's own text (axis values, labels) stays readable after
                // it; a logo's or a seal's is dropped.
                if matches!(region.class_id, 3 | 14) && !lines.is_empty() {
                    placed.push((region.bbox, paragraphs(&lines)));
                }
            }
            Kind::Table => {
                add_semantic("TableRegion");
                let mut blocks = Vec::new();
                for (t, table) in rule_tables.iter().enumerate() {
                    if !used_tables[t] && share(table.bbox(), region.bbox) >= 0.5 {
                        used_tables[t] = true;
                        blocks.push(table.clone());
                    }
                }
                if blocks.is_empty() {
                    blocks = table_from_lines(&lines, &page.rules, page.width, region.bbox);
                    if !blocks.iter().any(|b| matches!(b, Block::Table { .. })) {
                        disputes.push((region.bbox, "table-without-grid"));
                    }
                } else {
                    // Text inside the region the rules' table does not hold (a title or a note
                    // set inside the table's box) stays in the flow.
                    let rest: Vec<TextLine> = lines.iter().filter(|l| !blocks.iter().any(|b| held_by_table(l, b))).cloned().collect();
                    blocks.extend(paragraphs(&rest));
                }
                if !blocks.is_empty() {
                    placed.push((region.bbox, blocks));
                }
            }
            _ if lines.is_empty() => {}
            Kind::ReferenceBlock => {
                // Lines no entry claimed were moved to their entries above; any left (no entry
                // above them in the column) are entries of their own.
                for group in paragraphs(&lines) {
                    if let Block::Paragraph { lines, .. } = group {
                        references.push(crate::document_semantics::reference_entry(&lines));
                    }
                }
                if region.kind == Kind::ReferenceBlock && !lines.is_empty() {
                    reference_bbox = Some(reference_bbox.map_or(region.bbox, |b| b.union(region.bbox)));
                }
            }
            Kind::Title | Kind::SectionTitle => {
                let level = if region.kind == Kind::Title { 1 } else { 2 };
                let (bbox, text) = joined(&lines);
                placed.push((region.bbox, vec![Block::Heading { bbox, text, level, lines }]));
            }
            Kind::Caption => {
                add_semantic("Caption");
                placed.push((region.bbox, paragraphs(&lines)));
            }
            Kind::Header => {
                let (bbox, text) = joined(&lines);
                placed.push((region.bbox, vec![Block::Header { bbox, text, lines }]));
            }
            Kind::Footer => {
                let (bbox, text) = joined(&lines);
                placed.push((region.bbox, vec![Block::Footer { bbox, text, lines }]));
            }
            Kind::PageNumber => {
                let (bbox, text) = joined(&lines);
                let block = match page_number(&text) {
                    Some(value) => Block::PageNumber { bbox, text, value, lines },
                    None if bbox.center_y() < page.height / 2.0 => Block::Header { bbox, text, lines },
                    None => Block::Footer { bbox, text, lines },
                };
                placed.push((region.bbox, vec![block]));
            }
            // Lines before the first note marker (a credit line, a note set under a figure)
            // read as text where they stand; the marked notes become footnotes.
            Kind::Footnote => {
                let first = lines.iter().position(|l| crate::notes_citations::note_marker(l).is_some()).unwrap_or(lines.len());
                let mut blocks = paragraphs(&lines[..first]);
                blocks.extend(footnotes(page.number, index, &lines[first..]));
                placed.push((region.bbox, blocks));
            }
            Kind::Reference => {
                add_semantic("ReferenceRegion");
                references.push(crate::document_semantics::reference_entry(&lines));
                reference_bbox = Some(reference_bbox.map_or(region.bbox, |b| b.union(region.bbox)));
            }
            Kind::Text if item => items.push((region.bbox, lines)),
            Kind::Text => match crate::lists::list_from_lines(&lines) {
                Some((before, list)) => {
                    let mut blocks = paragraphs(&before);
                    blocks.push(list);
                    placed.push((region.bbox, blocks));
                }
                None => placed.push((region.bbox, paragraphs(&lines))),
            },
            Kind::FormulaNumber if numbers.contains(&index) => {}
            Kind::FormulaNumber => placed.push((region.bbox, paragraphs(&lines))),
            Kind::Formula => {
                let label = labels.get(&index).cloned().or_else(|| lines.iter().find_map(|l| crate::equations::equation_label(&l.text)));
                let body: Vec<TextLine> = lines.iter().filter(|l| crate::equations::equation_label(&l.text).is_none()).cloned().collect();
                let (bbox, text) = joined(&body);
                let latex = crate::equations::reconstruct_formula(&body, &page.rules, region.bbox);
                placed.push((region.bbox, vec![Block::Equation { bbox, latex, text, label, lines }]));
            }
            Kind::Algorithm => {
                let mut lines = lines;
                // Its "Algorithm 1 …" title: its own first line, or a caption V4 set just above.
                let mut title = crate::algorithms::algorithm_title(&lines[0].text);
                if title.is_none() {
                    if let Some((_, blocks)) = placed.last().filter(|(_, b)| b.len() == 1 && matches!(b[0], Block::Paragraph { .. })) {
                        if let Some(found) = crate::algorithms::algorithm_title(&blocks[0].text()) {
                            if let Some((_, mut blocks)) = placed.pop() {
                                if let Block::Paragraph { lines: caption, .. } = blocks.remove(0) {
                                    lines.splice(0..0, caption);
                                }
                            }
                            title = Some(found);
                        }
                    }
                }
                let (bbox, _) = joined(&lines);
                let text = lines.iter().map(|l| l.text.trim()).filter(|t| !t.is_empty()).collect::<Vec<_>>().join("\n");
                placed.push((region.bbox, vec![Block::Algorithm { bbox, title: title.unwrap_or_default(), text, lines }]));
            }
        }
    }
    flush_items(&mut placed, &mut items);
    flush_references(&mut placed, &mut references, &mut reference_bbox);

    // Rules' tables V4 did not see as tables stay where they are when V4 saw nothing there
    // (a figure region vetoes them).
    for (t, table) in rule_tables.into_iter().enumerate() {
        let covering = regions.iter().find(|r| share(table.bbox(), r.bbox) >= 0.5);
        match covering {
            _ if used_tables[t] => {}
            None => {
                leftover.retain(|l| share(l.bbox, table.bbox()) < 0.5);
                insert_by_geometry(&mut placed, table.bbox(), vec![table]);
            }
            Some(r) if r.kind == Kind::Picture => disputes.push((table.bbox(), "table-in-figure")),
            Some(_) => disputes.push((table.bbox(), "table-in-text")),
        }
    }
    if leftover.len() >= 3 {
        if let Some(bbox) = leftover.iter().map(|l| l.bbox).reduce(BBox::union) {
            disputes.push((bbox, "text-outside-regions"));
        }
    }
    for (n, (bbox, reason)) in disputes.into_iter().enumerate() {
        semantic.push(SemanticRegion {
            id: format!("onnx:{}:dispute:{n}", page.number),
            role: "Disputed".into(),
            bbox,
            confidence: 1.0,
            source: "onnx:pp-doclayoutv4".into(),
            alt_text: None,
            label: Some(reason.into()),
            caption: None,
            target_id: None,
            external_url: None,
        });
    }
    sort_lines(&mut leftover);
    for block in paragraphs(&leftover) {
        insert_by_geometry(&mut placed, block.bbox(), vec![block]);
    }
    page.blocks = placed.into_iter().flat_map(|(_, blocks)| blocks).collect();
    page.images.extend(images);
    page.semantic_regions.extend(semantic);
    front
}

/// Page 1's regions as the front matter reader sees them, in V4's order.
fn front_matter(regions: &[Region]) -> Option<crate::model::FrontMatter> {
    use crate::front_matter::{FrontRegion, Role};
    let regions: Vec<FrontRegion> = regions
        .iter()
        .filter(|r| !matches!(r.kind, Kind::Header | Kind::Footer | Kind::PageNumber))
        .map(|r| {
            let role = match r.kind {
                Kind::Title => Role::Title,
                Kind::SectionTitle => Role::SectionTitle,
                Kind::Text if r.class_id == 0 => Role::Abstract,
                Kind::Text => Role::Text,
                Kind::Footnote => Role::Note,
                _ => Role::Other,
            };
            let mut lines = r.lines.clone();
            sort_lines(&mut lines);
            FrontRegion { role, lines }
        })
        .collect();
    crate::front_matter::read(&regions)
}

/// The page's lines as the rules' blocks hold them: the rules split raw lines that run two
/// tight rows together character by character, and V4's regions need those split rows. Raw
/// lines no block line covers (table text, text the rules set aside) are added as they are.
fn repaired_lines(page: &Page) -> Vec<TextLine> {
    let mut lines: Vec<TextLine> = Vec::new();
    for block in &page.blocks {
        match block {
            Block::Paragraph { lines: l, .. }
            | Block::Heading { lines: l, .. }
            | Block::List { lines: l, .. }
            | Block::Equation { lines: l, .. }
            | Block::Algorithm { lines: l, .. }
            | Block::Header { lines: l, .. }
            | Block::Footer { lines: l, .. }
            | Block::PageNumber { lines: l, .. } => lines.extend(l.iter().cloned()),
            Block::ReferenceList { items, .. } => lines.extend(items.iter().flat_map(|i| i.lines.iter().cloned())),
            Block::Footnote { item, .. } => lines.extend(item.lines.iter().cloned()),
            Block::EndnoteList { items, .. } => lines.extend(items.iter().flat_map(|i| i.lines.iter().cloned())),
            Block::Table { .. } => {}
        }
    }
    let raw: Vec<TextLine> = page
        .lines
        .iter()
        .filter(|raw| lines.iter().map(|l| share(raw.bbox, l.bbox)).sum::<f32>() < 0.5)
        .cloned()
        .collect();
    lines.extend(raw);
    lines
}

/// Whether a table's cells hold a line's text: most of the line lies in cells with text (the
/// table's box alone is not enough: a table may leave lines inside its box out of its cells).
fn held_by_table(line: &TextLine, table: &Block) -> bool {
    let Block::Table { cells, .. } = table else { return false };
    cells.iter().filter(|c| !c.text.trim().is_empty()).map(|c| share(line.bbox, c.bbox)).sum::<f32>() >= 0.5
}

/// A run of marker-led text regions: one list when the markers make a credible sequence, else
/// each region's paragraphs.
fn flush_items(placed: &mut Vec<(BBox, Vec<Block>)>, items: &mut Vec<(BBox, Vec<TextLine>)>) {
    if items.is_empty() {
        return;
    }
    let run = std::mem::take(items);
    let lines: Vec<TextLine> = run.iter().flat_map(|(_, l)| l.iter().cloned()).collect();
    match crate::lists::list_from_lines(&lines) {
        Some((before, list)) if before.is_empty() => {
            let bbox = run.iter().map(|(b, _)| *b).reduce(BBox::union).unwrap();
            placed.push((bbox, vec![list]));
        }
        _ => {
            for (bbox, lines) in run {
                placed.push((bbox, paragraphs(&lines)));
            }
        }
    }
}

/// Each formula number V4 boxed, given to the formula on its row (nearest to its left, else
/// nearest at all): formula index → label, and the numbers so placed.
fn formula_labels(regions: &[Region]) -> (HashMap<usize, String>, std::collections::HashSet<usize>) {
    let mut labels = HashMap::new();
    let mut placed = std::collections::HashSet::new();
    for (n, number) in regions.iter().enumerate().filter(|(_, r)| r.kind == Kind::FormulaNumber && !r.lines.is_empty()) {
        let cy = number.bbox.center_y();
        let formula = regions
            .iter()
            .enumerate()
            .filter(|(_, r)| r.kind == Kind::Formula && cy >= r.bbox.y - 4.0 && cy <= r.bbox.bottom() + 4.0)
            .min_by(|a, b| {
                let gap = |r: &Region| if r.bbox.right() <= number.bbox.x + 2.0 { number.bbox.x - r.bbox.right() } else { 1000.0 + (r.bbox.center_x() - number.bbox.center_x()).abs() };
                gap(a.1).total_cmp(&gap(b.1))
            })
            .map(|(i, _)| i);
        if let Some(f) = formula {
            if labels.contains_key(&f) {
                continue;
            }
            let (_, text) = joined(&number.lines);
            labels.insert(f, text.trim().to_owned());
            placed.insert(n);
        }
    }
    (labels, placed)
}

fn regions_from(detections: &[Detection]) -> Vec<Region> {
    let mut regions: Vec<Region> = detections
        .iter()
        .filter(|d| d.score >= min_score(d.class_id))
        .filter_map(|d| {
            Some(Region { kind: kind(d.class_id)?, class_id: d.class_id, score: d.score, bbox: d.bbox, order: d.order?, lines: Vec::new() })
        })
        .collect();
    regions.sort_by_key(|r| r.order);
    // The same box twice (one class, nearly the same place): the more confident stays.
    let mut keep = vec![true; regions.len()];
    for i in 0..regions.len() {
        for j in 0..regions.len() {
            if i != j && keep[i] && keep[j] && regions[i].class_id == regions[j].class_id && share(regions[i].bbox, regions[j].bbox) > 0.85 && share(regions[j].bbox, regions[i].bbox) > 0.85 && (regions[j].score, j) < (regions[i].score, i) {
                keep[j] = false;
            }
        }
    }
    let mut index = 0;
    regions.retain(|_| {
        index += 1;
        keep[index - 1]
    });
    regions
}

/// The smallest region holding the line's centre (so an entry wins over the list around it,
/// though the line pokes out of the entry's tight box), else the region holding most of the
/// line (at least half of it).
fn best_region(regions: &[Region], line: BBox) -> Option<usize> {
    let (cx, cy) = (line.center_x(), line.center_y());
    let holds = |b: BBox| cx >= b.x - 1.5 && cx <= b.right() + 1.5 && cy >= b.y - 1.5 && cy <= b.bottom() + 1.5;
    regions
        .iter()
        .enumerate()
        .filter(|(_, r)| holds(r.bbox) && share(line, r.bbox) >= 0.25)
        .min_by(|a, b| a.1.bbox.area().total_cmp(&b.1.bbox.area()))
        .map(|(i, _)| i)
        .or_else(|| {
            regions
                .iter()
                .enumerate()
                .map(|(i, r)| (i, share(line, r.bbox), r.bbox.area()))
                .filter(|(_, s, _)| *s >= 0.5)
                .max_by(|a, b| a.1.total_cmp(&b.1).then(b.2.total_cmp(&a.2)))
                .map(|(i, _, _)| i)
        })
}

/// A reference list's lines no entry claimed belong to the entry just above them in their
/// column (an entry's last line often pokes out of its box).
fn attach_to_entries(regions: &mut [Region]) {
    for block in 0..regions.len() {
        if regions[block].kind != Kind::ReferenceBlock {
            continue;
        }
        let lines = std::mem::take(&mut regions[block].lines);
        let mut kept = Vec::new();
        for line in lines {
            let above = regions
                .iter()
                .enumerate()
                .filter(|(_, r)| r.kind == Kind::Reference)
                .filter(|(_, r)| r.bbox.right().min(line.bbox.right()) - r.bbox.x.max(line.bbox.x) > 0.0)
                .filter(|(_, r)| r.bbox.y <= line.bbox.center_y() && line.bbox.y - r.bbox.bottom() <= line.bbox.height.max(6.0) * 1.5)
                .max_by(|a, b| a.1.bbox.y.total_cmp(&b.1.bbox.y))
                .map(|(i, _)| i);
            match above {
                Some(entry) => regions[entry].lines.push(line),
                None => kept.push(line),
            }
        }
        regions[block].lines = kept;
    }
}

/// How much of `a` lies inside `b` (0..1).
fn share(a: BBox, b: BBox) -> f32 {
    let inter = (a.right().min(b.right()) - a.x.max(b.x)).max(0.0) * (a.bottom().min(b.bottom()) - a.y.max(b.y)).max(0.0);
    inter / a.area().max(0.01)
}

/// Lines top to bottom; lines on one row (their centres within half a line) left to right.
fn sort_lines(lines: &mut Vec<TextLine>) {
    lines.sort_by(|a, b| a.bbox.center_y().total_cmp(&b.bbox.center_y()).then(a.bbox.x.total_cmp(&b.bbox.x)));
    let mut rows: Vec<Vec<TextLine>> = Vec::new();
    for line in lines.drain(..) {
        let joins = rows.last().and_then(|row| row.first()).is_some_and(|first| {
            (line.bbox.center_y() - first.bbox.center_y()).abs() <= first.bbox.height.min(line.bbox.height).max(1.0) * 0.5
        });
        if joins {
            rows.last_mut().unwrap().push(line);
        } else {
            rows.push(vec![line]);
        }
    }
    for mut row in rows {
        row.sort_by(|a, b| a.bbox.x.total_cmp(&b.bbox.x));
        lines.extend(row);
    }
}

/// The lines' box and text, joined as one paragraph is (a hyphen before a lowercase
/// continuation is dropped).
fn joined(lines: &[TextLine]) -> (BBox, String) {
    let bbox = lines.iter().map(|l| l.bbox).reduce(BBox::union).unwrap_or(BBox { x: 0.0, y: 0.0, width: 0.0, height: 0.0 });
    let mut text = String::new();
    for line in lines {
        let next = line.text.trim();
        if next.is_empty() {
            continue;
        }
        if text.ends_with('-') && next.chars().next().is_some_and(char::is_lowercase) {
            text.pop();
        } else if !text.is_empty() {
            text.push(' ');
        }
        text.push_str(next);
    }
    (bbox, text)
}

/// Paragraphs from a region's lines: one, unless a clear vertical gap or a change of column
/// splits them.
fn paragraphs(lines: &[TextLine]) -> Vec<Block> {
    let mut groups: Vec<Vec<TextLine>> = Vec::new();
    for line in lines {
        let starts_new = groups.last().and_then(|g| g.last()).is_none_or(|previous| {
            let gap = line.bbox.y - previous.bbox.bottom();
            let height = previous.bbox.height.max(line.bbox.height).max(1.0);
            let same_row = (line.bbox.center_y() - previous.bbox.center_y()).abs() <= height * 0.5;
            let overlap = previous.bbox.right().min(line.bbox.right()) - previous.bbox.x.max(line.bbox.x);
            !same_row && (gap > height * 1.2 || overlap <= 0.0)
        });
        if starts_new {
            groups.push(vec![line.clone()]);
        } else {
            groups.last_mut().unwrap().push(line.clone());
        }
    }
    groups
        .into_iter()
        .filter_map(|lines| {
            let (bbox, text) = joined(&lines);
            (!text.is_empty()).then_some(Block::Paragraph { bbox, text, lines })
        })
        .collect()
}

/// A table region the rules found no table in: the rules on the region's lines and rules alone,
/// else rows of the lines' spans as a scaffold, else its paragraphs.
fn table_from_lines(lines: &[TextLine], rules: &[crate::model::Rule], page_width: f32, region: BBox) -> Vec<Block> {
    if lines.is_empty() {
        return Vec::new();
    }
    let inside: Vec<crate::model::Rule> = rules
        .iter()
        .copied()
        .filter(|r| {
            let (x, y) = ((r.x1 + r.x2) / 2.0, (r.y1 + r.y2) / 2.0);
            x >= region.x - 2.0 && x <= region.right() + 2.0 && y >= region.y - 2.0 && y <= region.bottom() + 2.0
        })
        .collect();
    let rebuilt = crate::layout::reconstruct_page_profiled(lines.to_vec(), &inside, page_width, &mut None);
    if rebuilt.blocks.iter().any(|b| matches!(b, Block::Table { .. })) {
        return rebuilt.blocks;
    }
    scaffold_table(lines, region).map(|t| vec![t]).unwrap_or_else(|| paragraphs(lines))
}

/// Rows of spans (cells split where the gap between spans is wide) as a provisional table.
fn scaffold_table(lines: &[TextLine], region: BBox) -> Option<Block> {
    let mut rows: Vec<Vec<(BBox, String)>> = Vec::new();
    let mut sorted = lines.to_vec();
    sort_lines(&mut sorted);
    let mut previous: Option<BBox> = None;
    for line in &sorted {
        let cells = cells_of(line);
        let same_row = previous.is_some_and(|p| (p.center_y() - line.bbox.center_y()).abs() <= p.height.min(line.bbox.height).max(1.0) * 0.5);
        if same_row {
            rows.last_mut().unwrap().extend(cells);
        } else {
            rows.push(cells);
        }
        previous = Some(line.bbox);
    }
    let columns = rows.iter().map(Vec::len).max().unwrap_or(0);
    if rows.len() < 2 || columns < 2 || !columns_align(&rows) {
        return None;
    }
    let mut cells = Vec::new();
    for (row_index, row) in rows.iter_mut().enumerate() {
        row.sort_by(|a, b| a.0.x.total_cmp(&b.0.x));
        for (column, (bbox, text)) in row.drain(..).enumerate() {
            cells.push(crate::model::TableCell { row: row_index, column, row_span: 1, column_span: 1, text, bbox });
        }
    }
    Some(Block::Table {
        bbox: region,
        rows: rows.len(),
        columns,
        cells,
        ruled: false,
        semantic_table_id: None,
        semantic_confidence: None,
        continues_from_previous_page: false,
        continues_on_next_page: false,
    })
}

/// Whether the rows' cells start at shared x positions, as a table's columns do. Justified
/// prose split at its wide word gaps has cells that start anywhere.
fn columns_align(rows: &[Vec<(BBox, String)>]) -> bool {
    let multi: Vec<&Vec<(BBox, String)>> = rows.iter().filter(|r| r.len() >= 2).collect();
    if multi.len() < 2 {
        return false;
    }
    let needed = ((multi.len() - 1) / 3).max(1);
    let (mut cells, mut aligned) = (0usize, 0usize);
    for (i, row) in multi.iter().enumerate() {
        for (bbox, _) in row.iter() {
            cells += 1;
            let others = multi
                .iter()
                .enumerate()
                .filter(|(j, other)| *j != i && other.iter().any(|(b, _)| (b.x - bbox.x).abs() <= 4.0))
                .count();
            if others >= needed {
                aligned += 1;
            }
        }
    }
    aligned as f32 >= cells as f32 * 0.6
}

/// A line's cells: its spans, split where the gap is wider than about two characters.
fn cells_of(line: &TextLine) -> Vec<(BBox, String)> {
    let mut cells: Vec<(BBox, String)> = Vec::new();
    for span in &line.spans {
        let text = span.text.trim();
        if text.is_empty() {
            continue;
        }
        let gap_wide = cells.last().is_some_and(|(b, _)| span.bbox.x - b.right() > span.font_size.max(4.0) * 1.2);
        match cells.last_mut() {
            Some((bbox, cell)) if !gap_wide => {
                *bbox = bbox.union(span.bbox);
                if !cell.is_empty() && !span.text.starts_with(' ') && !cell.ends_with(' ') && span.bbox.x - bbox.right() > 0.5 {
                    cell.push(' ');
                }
                cell.push_str(text);
            }
            _ => cells.push((span.bbox, text.to_owned())),
        }
    }
    if cells.is_empty() && !line.text.trim().is_empty() {
        cells.push((line.bbox, line.text.trim().to_owned()));
    }
    cells
}

/// A footnote region's notes: split where a line starts with a note marker; a region without one
/// is one note with no label.
fn footnotes(page_number: usize, region: usize, lines: &[TextLine]) -> Vec<Block> {
    let mut groups: Vec<(Option<String>, usize, Vec<TextLine>)> = Vec::new();
    for line in lines {
        match crate::notes_citations::note_marker(line) {
            Some((label, start)) => groups.push((Some(label), start, vec![line.clone()])),
            None if groups.is_empty() => groups.push((None, 0, vec![line.clone()])),
            None => groups.last_mut().unwrap().2.push(line.clone()),
        }
    }
    let mut seen: HashMap<String, usize> = HashMap::new();
    groups
        .into_iter()
        .filter_map(|(label, start, lines)| {
            let (bbox, _) = joined(&lines);
            let mut text = lines[0].text.get(start..).unwrap_or("").trim().to_owned();
            for line in &lines[1..] {
                let next = line.text.trim();
                if text.ends_with('-') && next.chars().next().is_some_and(char::is_lowercase) {
                    text.pop();
                } else if !text.is_empty() {
                    text.push(' ');
                }
                text.push_str(next);
            }
            if text.chars().count() < 2 {
                return None;
            }
            let base = match &label {
                Some(label) => format!("fn-p{page_number}-{}", crate::notes_citations::note_id(label)),
                None => format!("fn-p{page_number}-r{region}"),
            };
            let count = seen.entry(base.clone()).or_insert(0);
            *count += 1;
            let id = if *count == 1 { base } else { format!("{base}-{count}") };
            Some(Block::Footnote { bbox, item: NoteItem { id, label, text, bbox, lines } })
        })
        .collect()
}

fn page_number(text: &str) -> Option<usize> {
    let digits: String = text.trim().chars().filter(|c| !matches!(c, '–' | '-' | '—' | ' ')).collect();
    digits.parse::<usize>().ok().filter(|v| *v > 0 && *v < 100_000)
}

/// Puts blocks V4 has no region for after the last placed block above them in their column,
/// else before the first below them, else at the end.
fn insert_by_geometry(placed: &mut Vec<(BBox, Vec<Block>)>, bbox: BBox, blocks: Vec<Block>) {
    let overlaps_x = |a: BBox, b: BBox| a.right().min(b.right()) - a.x.max(b.x) > 0.0;
    let above = placed.iter().rposition(|(other, _)| overlaps_x(*other, bbox) && other.bottom() <= bbox.y + bbox.height * 0.5);
    let at = match above {
        Some(i) => i + 1,
        None => placed.iter().position(|(other, _)| overlaps_x(*other, bbox) && other.y >= bbox.center_y()).unwrap_or(placed.len()),
    };
    placed.insert(at, (bbox, blocks));
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Span;

    fn line(text: &str, x: f32, y: f32, width: f32) -> TextLine {
        TextLine {
            text: text.into(),
            bbox: BBox { x, y, width, height: 10.0 },
            font_size: 10.0,
            font_weight: 400,
            spans: vec![Span { text: text.into(), bbox: BBox { x, y, width, height: 10.0 }, font_size: 10.0, font_weight: 400, font_name: "Times".into(), rotation: 0.0 }],
        }
    }

    fn det(class_id: i32, order: u32, x: f32, y: f32, width: f32, height: f32) -> Detection {
        Detection { class_id, score: 0.9, bbox: BBox { x, y, width, height }, order: Some(order) }
    }

    fn page(lines: Vec<TextLine>) -> Page {
        Page {
            number: 1,
            width: 600.0,
            height: 800.0,
            blocks: Vec::new(),
            citations: Vec::new(),
            note_references: Vec::new(),
            sentences: Vec::new(),
            semantic_regions: Vec::new(),
            internal_links: Vec::new(),
            marked_objects: Vec::new(),
            images: Vec::new(),
            lines,
            rules: Vec::new(),
        }
    }

    /// A line of spans set at the given x positions (one word each).
    fn spaced(words: &[(&str, f32)], y: f32) -> TextLine {
        let spans: Vec<Span> = words
            .iter()
            .map(|(w, x)| Span { text: (*w).into(), bbox: BBox { x: *x, y, width: w.len() as f32 * 5.0, height: 10.0 }, font_size: 10.0, font_weight: 400, font_name: "Times".into(), rotation: 0.0 })
            .collect();
        let bbox = spans.iter().map(|s| s.bbox).reduce(BBox::union).unwrap();
        let text = words.iter().map(|(w, _)| *w).collect::<Vec<_>>().join(" ");
        TextLine { text, bbox, font_size: 10.0, font_weight: 400, spans }
    }

    #[test]
    fn justified_prose_in_a_table_region_stays_paragraphs() {
        // Wide word gaps that start anywhere: not columns.
        let mut p = page(vec![
            spaced(&[("Check", 50.0), ("your", 90.0), ("emotions.", 140.0)], 100.0),
            spaced(&[("If", 50.0), ("a", 75.0), ("claim", 112.0), ("causes", 163.0)], 112.0),
            spaced(&[("strong", 50.0), ("emotion", 100.0), ("STOP.", 152.0)], 124.0),
        ]);
        assemble(&mut p, &[det(21, 0, 45.0, 95.0, 200.0, 45.0)]);
        assert!(p.blocks.iter().all(|b| matches!(b, Block::Paragraph { .. })), "{:?}", p.blocks);
    }

    #[test]
    fn aligned_cells_in_a_table_region_become_a_table() {
        let mut p = page(vec![
            spaced(&[("Name", 50.0), ("Year", 150.0), ("Value", 250.0)], 100.0),
            spaced(&[("Alpha", 50.0), ("2001", 150.0), ("12", 250.0)], 112.0),
            spaced(&[("Beta", 50.0), ("2003", 150.0), ("15", 250.0)], 124.0),
        ]);
        assemble(&mut p, &[det(21, 0, 45.0, 95.0, 240.0, 45.0)]);
        assert!(matches!(p.blocks[0], Block::Table { columns: 3, rows: 3, .. }), "{:?}", p.blocks);
    }

    #[test]
    fn a_note_region_keeps_unmarked_lines_as_text() {
        let mut p = page(vec![line("Figure 6. Mussel farms. Photo from a newspaper.", 50.0, 700.0, 300.0), line("1 A real note.", 50.0, 712.0, 200.0)]);
        assemble(&mut p, &[det(10, 0, 45.0, 695.0, 320.0, 30.0)]);
        assert!(matches!(p.blocks[0], Block::Paragraph { .. }), "{:?}", p.blocks);
        let Block::Footnote { item, .. } = &p.blocks[1] else { panic!("{:?}", p.blocks) };
        assert_eq!((item.label.as_deref(), item.text.as_str()), (Some("1"), "A real note."));
    }

    #[test]
    fn regions_read_the_rules_repaired_lines() {
        // The raw line runs two rows together; the rules' paragraph holds them apart.
        let mut p = page(vec![line("1t7h.eCnasr", 50.0, 100.0, 300.0)]);
        p.lines[0].bbox.height = 24.0;
        let rows = vec![line("17. Carefully pour", 50.0, 100.0, 300.0), line("then spin.", 50.0, 114.0, 100.0)];
        p.blocks.push(Block::Paragraph { bbox: BBox { x: 50.0, y: 100.0, width: 300.0, height: 24.0 }, text: String::new(), lines: rows });
        assemble(&mut p, &[det(22, 0, 45.0, 95.0, 320.0, 35.0)]);
        assert_eq!(p.blocks.len(), 1);
        assert_eq!(p.blocks[0].text(), "17. Carefully pour then spin.");
    }

    #[test]
    fn a_formula_region_is_an_equation_with_the_number_v4_boxed_beside_it() {
        let mut p = page(vec![line("E = m c 2", 200.0, 300.0, 80.0), line("(3)", 500.0, 300.0, 20.0)]);
        assemble(&mut p, &[det(5, 0, 190.0, 295.0, 110.0, 20.0), det(11, 1, 495.0, 295.0, 30.0, 20.0)]);
        assert_eq!(p.blocks.len(), 1, "{:?}", p.blocks);
        let Block::Equation { label, text, .. } = &p.blocks[0] else { panic!("{:?}", p.blocks) };
        assert_eq!((label.as_deref(), text.as_str()), (Some("(3)"), "E = m c 2"));
    }

    #[test]
    fn an_algorithm_region_takes_the_title_v4_set_above_it() {
        let mut p = page(vec![
            line("Algorithm 1 Greedy search.", 50.0, 100.0, 200.0),
            line("for each node do", 60.0, 114.0, 150.0),
            line("visit node", 70.0, 126.0, 100.0),
        ]);
        assemble(&mut p, &[det(7, 0, 45.0, 95.0, 220.0, 15.0), det(1, 1, 55.0, 111.0, 220.0, 30.0)]);
        assert_eq!(p.blocks.len(), 1, "{:?}", p.blocks);
        let Block::Algorithm { title, text, lines, .. } = &p.blocks[0] else { panic!("{:?}", p.blocks) };
        assert_eq!(title, "Algorithm 1 Greedy search.");
        assert_eq!(text, "Algorithm 1 Greedy search.\nfor each node do\nvisit node");
        assert_eq!(lines.len(), 3);
    }

    #[test]
    fn list_items_v4_boxed_one_by_one_become_one_list() {
        let mut p = page(vec![
            line("We did three things:", 50.0, 100.0, 200.0),
            line("1. Collected the data", 50.0, 114.0, 200.0),
            line("2. Cleaned it", 50.0, 128.0, 120.0),
            line("3. Fitted the model", 50.0, 142.0, 160.0),
        ]);
        let detections = vec![
            det(22, 0, 45.0, 95.0, 220.0, 15.0),
            det(22, 1, 45.0, 111.0, 220.0, 14.0),
            det(22, 2, 45.0, 125.0, 220.0, 14.0),
            det(22, 3, 45.0, 139.0, 220.0, 14.0),
        ];
        assemble(&mut p, &detections);
        assert_eq!(p.blocks.len(), 2, "{:?}", p.blocks);
        let Block::List { items, ordered, .. } = &p.blocks[1] else { panic!("{:?}", p.blocks) };
        assert!(*ordered);
        assert_eq!(items.iter().map(|i| i.text.as_str()).collect::<Vec<_>>(), ["Collected the data", "Cleaned it", "Fitted the model"]);
    }

    #[test]
    fn a_list_inside_one_text_region_follows_its_lead_in() {
        let mut p = page(vec![
            line("Inclusion criteria were:", 50.0, 100.0, 200.0),
            line("• adults over 18", 50.0, 114.0, 200.0),
            line("• living at home", 50.0, 128.0, 120.0),
        ]);
        assemble(&mut p, &[det(22, 0, 45.0, 95.0, 220.0, 50.0)]);
        let kinds: Vec<bool> = p.blocks.iter().map(|b| matches!(b, Block::List { .. })).collect();
        assert_eq!(kinds, [false, true], "{:?}", p.blocks);
    }

    #[test]
    fn a_rules_table_inside_a_v4_text_region_is_marked_disputed_and_read_as_text() {
        let mut p = page(vec![line("Plain prose that the rules", 50.0, 100.0, 200.0), line("took for a table.", 50.0, 112.0, 200.0)]);
        let table_bbox = BBox { x: 50.0, y: 100.0, width: 200.0, height: 22.0 };
        p.blocks.push(Block::Table {
            bbox: table_bbox,
            rows: 2,
            columns: 1,
            cells: Vec::new(),
            ruled: false,
            semantic_table_id: None,
            semantic_confidence: None,
            continues_from_previous_page: false,
            continues_on_next_page: false,
        });
        assemble(&mut p, &[det(22, 0, 45.0, 95.0, 220.0, 35.0)]);
        assert!(matches!(p.blocks[0], Block::Paragraph { .. }), "{:?}", p.blocks);
        let disputed: Vec<&str> = p.semantic_regions.iter().filter(|r| r.role == "Disputed").filter_map(|r| r.label.as_deref()).collect();
        assert_eq!(disputed, ["table-in-text"]);
    }

    #[test]
    fn regions_lead_the_order_and_kinds() {
        // Two columns; V4 reads the right column's title before the left paragraph (as it says).
        let mut p = page(vec![
            line("Left column text that goes on", 50.0, 100.0, 200.0),
            line("and on.", 50.0, 112.0, 60.0),
            line("Methods", 320.0, 100.0, 60.0),
            line("Running head", 50.0, 20.0, 100.0),
        ]);
        let detections = vec![
            det(12, 0, 45.0, 15.0, 120.0, 20.0),
            det(17, 1, 315.0, 95.0, 80.0, 20.0),
            det(22, 2, 45.0, 95.0, 220.0, 30.0),
        ];
        assemble(&mut p, &detections);
        let kinds: Vec<&str> = p
            .blocks
            .iter()
            .map(|b| match b {
                Block::Header { .. } => "header",
                Block::Heading { .. } => "heading",
                Block::Paragraph { .. } => "paragraph",
                _ => "other",
            })
            .collect();
        assert_eq!(kinds, ["header", "heading", "paragraph"]);
        assert_eq!(p.blocks[2].text(), "Left column text that goes on and on.");
    }

    #[test]
    fn reference_entries_become_one_list_with_their_labels() {
        let mut p = page(vec![
            line("1. Smith J. A paper. Journal 2001;", 50.0, 100.0, 300.0),
            line("12:1-10.", 60.0, 112.0, 60.0),
            line("2. Jones K. Another. 2003.", 50.0, 126.0, 300.0),
        ]);
        let detections = vec![det(19, 0, 45.0, 95.0, 320.0, 30.0), det(19, 1, 45.0, 122.0, 320.0, 16.0)];
        assemble(&mut p, &detections);
        let Block::ReferenceList { items, numbering_style, .. } = &p.blocks[0] else { panic!("{:?}", p.blocks) };
        assert_eq!(items.len(), 2);
        assert_eq!(numbering_style, "numeric");
        assert_eq!((items[0].label.as_deref(), items[0].text.as_str()), (Some("1"), "Smith J. A paper. Journal 2001; 12:1-10."));
        assert_eq!(items[1].label.as_deref(), Some("2"));
        assert_eq!(items[0].lines.len(), 2, "entries keep their lines");
    }

    #[test]
    fn figure_text_follows_the_figure_logo_text_leaves_and_unclaimed_lines_are_placed_by_geometry() {
        let mut p = page(vec![
            line("ECO Circle", 50.0, 20.0, 80.0),
            line("Intro paragraph.", 50.0, 100.0, 200.0),
            line("x axis 0 10 20", 60.0, 220.0, 100.0),
            line("A line V4 missed below the figure.", 50.0, 400.0, 250.0),
        ]);
        let detections = vec![det(13, 0, 45.0, 15.0, 100.0, 20.0), det(22, 1, 45.0, 95.0, 220.0, 20.0), det(14, 2, 45.0, 150.0, 300.0, 200.0)];
        assemble(&mut p, &detections);
        let texts: Vec<String> = p.blocks.iter().map(Block::text).collect();
        assert_eq!(texts, ["Intro paragraph.", "x axis 0 10 20", "A line V4 missed below the figure."]);
        assert_eq!(p.images.len(), 2);
    }

    #[test]
    fn footnote_regions_become_notes_split_at_markers() {
        let mut p = page(vec![line("1 First note.", 50.0, 700.0, 200.0), line("2 Second note goes", 50.0, 712.0, 200.0), line("on.", 50.0, 724.0, 20.0)]);
        assemble(&mut p, &[det(10, 0, 45.0, 695.0, 220.0, 40.0)]);
        let notes: Vec<(String, String)> = p
            .blocks
            .iter()
            .filter_map(|b| match b {
                Block::Footnote { item, .. } => Some((item.id.clone(), item.text.clone())),
                _ => None,
            })
            .collect();
        assert_eq!(notes, [("fn-p1-1".to_string(), "First note.".to_string()), ("fn-p1-2".to_string(), "Second note goes on.".to_string())]);
    }

    #[test]
    fn a_v3_result_does_not_lead() {
        let mut p = page(vec![line("Text", 50.0, 100.0, 50.0)]);
        p.blocks.push(Block::Paragraph { bbox: p.lines[0].bbox, text: "Text".into(), lines: p.lines.clone() });
        assemble(&mut p, &[Detection { class_id: 22, score: 0.9, bbox: BBox { x: 0.0, y: 0.0, width: 600.0, height: 800.0 }, order: None }]);
        assert_eq!(p.blocks.len(), 1);
    }
}
