mod algorithms;
mod document_semantics;
mod equations;
#[cfg(feature = "onnx")]
mod front_matter;
#[cfg(feature = "xml")]
pub mod external_xml;
pub mod extract;
mod heading_levels;
mod heading_sequences;
pub mod layout;
mod lists;
pub mod model_order;
pub mod metrics;
pub mod model;
mod notes_citations;
#[cfg(feature = "onnx")]
pub mod onnx_layout;
#[cfg(feature = "onnx")]
mod regions;
pub mod reading_order;
mod sentences;
pub mod table_evidence;
pub mod table_partition;
pub mod tagged_pdf;
pub mod visualize;
#[cfg(feature = "xml")]
pub mod xml_fusion;

use std::path::Path;

use anyhow::Result;
use metrics::Profiler;
use model::{Block, Document, Page};
pub use tagged_pdf::TableReconciliationMode;

/// Called per page as a conversion goes: ("layout", done, total) while pages are read,
/// ("layout-model", done, total) while the layout model runs. One per process.
static PROGRESS: std::sync::OnceLock<fn(&str, usize, usize)> = std::sync::OnceLock::new();

/// Sets the per-page progress hook (once; later calls are ignored).
pub fn set_progress_hook(hook: fn(&str, usize, usize)) {
    let _ = PROGRESS.set(hook);
}

pub(crate) fn report_progress(phase: &str, done: usize, total: usize) {
    if let Some(hook) = PROGRESS.get() {
        hook(phase, done, total);
    }
}

/// Which pages the layout model reads.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ModelPages {
    /// Every page (a document the person opened).
    All,
    /// The pages where the model pays off, chosen from the rules' reading, at most `budget`:
    /// the first page, the bibliography's pages, then pages with tables or figures
    /// (`select_model_pages`). The rest keep the rules-only assembly.
    Selected { budget: usize },
}

#[derive(Clone, Debug)]
pub struct ConvertOptions {
    pub password: Option<String>,
    pub pages: Option<Vec<usize>>,
    pub include_debug_lines: bool,
    /// Fuse the raw PDF structure tree and MCID geometry into the geometric
    /// layout result. Disable this only for controlled geometry-only baselines.
    pub reconcile_structure: bool,
    /// Determines whether table output comes from PDFium geometry, the PDF
    /// structure tree, or confidence-gated fusion of both.
    pub table_reconciliation: TableReconciliationMode,
    /// Minimum per-table trust score required to create a table directly from
    /// structure-tree and MCID evidence.
    pub tree_trust_threshold: f32,
    /// Optional normalized TEI or publisher JATS used as semantic evidence.
    pub xml_input: Option<std::path::PathBuf>,
    /// Optional layout model: PP-DocLayoutV4 int8, or the PP-DocLayoutV3 export an older Key
    /// downloaded. V4 leads the assembly of the pages it reads (`regions.rs`); V3's detections
    /// are confidence-gated into the rules' result (`onnx_layout::reconcile`).
    pub onnx_model: Option<std::path::PathBuf>,
    /// Which pages the layout model reads (when there is one).
    pub model_pages: ModelPages,
    pub table_partition: table_partition::TablePartitionConfig,
}

impl Default for ConvertOptions {
    fn default() -> Self {
        Self {
            password: None,
            pages: None,
            include_debug_lines: false,
            reconcile_structure: true,
            table_reconciliation: TableReconciliationMode::Fused,
            tree_trust_threshold: 0.9,
            xml_input: None,
            onnx_model: None,
            model_pages: ModelPages::All,
            table_partition: table_partition::TablePartitionConfig::default(),
        }
    }
}

impl ConvertOptions {
    /// Use the layout model a developer put next to this crate (`models/model_int8.onnx`,
    /// gitignored; Key downloads it on demand). No network request.
    #[cfg(feature = "onnx")]
    pub fn with_bundled_onnx(mut self) -> Result<Self> {
        self.onnx_model = Some(bundled_onnx_model_path());
        Ok(self)
    }

    #[cfg(not(feature = "onnx"))]
    pub fn with_bundled_onnx(self) -> Result<Self> {
        anyhow::bail!("ONNX support is not compiled in; enable the `onnx` Cargo feature")
    }

    /// Reconcile a local publisher JATS or normalized TEI file with the PDF.
    #[cfg(feature = "xml")]
    pub fn with_xml(mut self, path: impl Into<std::path::PathBuf>) -> Result<Self> {
        self.xml_input = Some(path.into());
        Ok(self)
    }

    #[cfg(not(feature = "xml"))]
    pub fn with_xml(self, path: impl Into<std::path::PathBuf>) -> Result<Self> {
        let _ = path;
        anyhow::bail!("XML support is not compiled in; enable the `xml` Cargo feature")
    }
}

/// Path to the ONNX model bundled with this crate.
#[cfg(feature = "onnx")]
pub fn bundled_onnx_model_path() -> std::path::PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("models")
        .join("model_int8.onnx")
}

pub fn convert(path: &Path, options: &ConvertOptions) -> Result<Document> {
    let mut profiler = None;
    convert_internal(path, options, &mut profiler, None)
}

pub fn convert_profiled(path: &Path, options: &ConvertOptions) -> Result<(Document, Profiler)> {
    let mut profiler = Profiler::new();
    let document = convert_internal(path, options, &mut Some(&mut profiler), None)?;
    Ok((document, profiler))
}

/// Streams raw pages into reconstruction and persists resumable extraction checkpoints.
/// Document-wide reconciliation still sees the reconstructed pages together.
pub fn convert_with_page_cache(
    path: &Path,
    options: &ConvertOptions,
    cache: &mut dyn extract::RawPageCache,
) -> Result<Document> {
    convert_internal(path, options, &mut None, Some(cache))
}

fn convert_internal(
    path: &Path,
    options: &ConvertOptions,
    profiler: &mut Option<&mut Profiler>,
    cache: Option<&mut dyn extract::RawPageCache>,
) -> Result<Document> {
    #[cfg(not(feature = "onnx"))]
    if options.onnx_model.is_some() {
        anyhow::bail!("ONNX support is not compiled in; enable the `onnx` Cargo feature");
    }
    #[cfg(not(feature = "xml"))]
    if options.xml_input.is_some() {
        anyhow::bail!("XML support is not compiled in; enable the `xml` Cargo feature");
    }
    // With every page to read, the layout model runs first, on its own: its session (most of
    // the helper's memory) is gone before the page extraction builds its structures, so the two
    // never peak together (scripts/bench-host.cjs). Selected pages are chosen from the rules'
    // reading, so the model runs after the extraction there.
    #[cfg(feature = "onnx")]
    let mut model_kind: Option<onnx_layout::ModelKind> = None;
    #[cfg(feature = "onnx")]
    let mut detections = match (options.onnx_model.as_deref(), &options.model_pages) {
        (Some(model_path), ModelPages::All) => {
            let before = profiler.as_deref().map(Profiler::start);
            let (found, kind) = onnx_layout::detect_document_with_kind(path, options.password.as_deref(), options.pages.as_deref(), model_path)?;
            if let (Some(profiler), Some(before)) = (profiler.as_deref_mut(), before) {
                profiler.record("onnx_layout", before);
            }
            model_kind = kind;
            Some(found)
        }
        _ => None,
    };
    let before = profiler.as_deref().map(Profiler::start);
    let mut structure = tagged_pdf::inspect(path, options.password.as_deref()).ok();
    if let (Some(profiler), Some(before)) = (profiler.as_deref_mut(), before) {
        profiler.record("raw_pdf_structure", before);
    }
    let mut pages = Vec::new();
    let number_of_pages = extract::extract_document_streamed(
        path,
        options.password.as_deref(),
        profiler,
        cache,
        |index, raw, profiler| {
            let number = index + 1;
            if options
                .pages
                .as_ref()
                .is_some_and(|selected| !selected.contains(&number))
            {
                return Ok(());
            }
            let reconstructed =
                layout::reconstruct_page_with_rects_profiled(raw.lines, &raw.rules, &raw.rects, raw.width, profiler);
            let page_rules = raw.rules.clone();
            let before = profiler.as_deref().map(Profiler::start);
            let mut images = raw.images;
            images.extend(infer_figure_regions(
                &reconstructed.blocks,
                raw.width,
                raw.height,
            ));
            deduplicate_regions(&mut images);
            if let (Some(profiler), Some(before)) = (profiler.as_deref_mut(), before) {
                profiler.record("image_figure_region_inference", before);
            }
            pages.push(Page {
                number,
                width: raw.width,
                height: raw.height,
                blocks: reconstructed.blocks,
                citations: Vec::new(),
                note_references: Vec::new(),
                sentences: Vec::new(),
                semantic_regions: Vec::new(),
                internal_links: raw.internal_links,
                marked_objects: raw.marked_objects,
                images,
                // Raw lines remain available through tagged reconciliation so a
                // semantic table can repair split geometric fragments. They are
                // removed immediately afterwards unless explicitly requested.
                lines: reconstructed.source_lines,
                rules: page_rules,
            });
            Ok(())
        },
    )?;
    #[cfg(feature = "onnx")]
    if let (Some(model_path), ModelPages::Selected { budget }) = (options.onnx_model.as_deref(), &options.model_pages) {
        let selected = select_model_pages(&pages, *budget);
        let before = profiler.as_deref().map(Profiler::start);
        let (found, kind) = onnx_layout::detect_document_with_kind(path, options.password.as_deref(), Some(&selected), model_path)?;
        model_kind = kind;
        if let (Some(profiler), Some(before)) = (profiler.as_deref_mut(), before) {
            profiler.record("onnx_layout", before);
        }
        detections = Some(found);
    }
    // Pages V4 read are assembled from its regions; V3's detections are reconciled later.
    #[allow(unused_mut)]
    let mut front_matter: Option<model::FrontMatter> = None;
    #[cfg(feature = "onnx")]
    let mut layout_model_pages = Vec::new();
    #[cfg(not(feature = "onnx"))]
    let layout_model_pages = Vec::new();
    #[cfg(feature = "onnx")]
    let layout_model = model_kind.map(|kind| match kind {
        onnx_layout::ModelKind::V4 => "pp-doclayoutv4".to_owned(),
        onnx_layout::ModelKind::V3 => "pp-doclayoutv3".to_owned(),
    });
    #[cfg(not(feature = "onnx"))]
    let layout_model: Option<String> = None;
    #[cfg(feature = "onnx")]
    if let Some(found) = detections.as_mut() {
        let before = profiler.as_deref().map(Profiler::start);
        for page in &mut pages {
            let Some(page_detections) = found.get(&page.number) else { continue };
            if regions::leads(page_detections) {
                if let Some(front) = regions::assemble(page, page_detections) {
                    front_matter = Some(front);
                }
                layout_model_pages.push(page.number);
            }
        }
        // What is left is V3's, for `reconcile`.
        found.retain(|_, page_detections| !regions::leads(page_detections));
        if let (Some(profiler), Some(before)) = (profiler.as_deref_mut(), before) {
            profiler.record("onnx_region_assembly", before);
        }
    }
    let before = profiler.as_deref().map(Profiler::start);
    layout::reconcile_geometry_table_continuations(&mut pages);
    if let (Some(profiler), Some(before)) = (profiler.as_deref_mut(), before) {
        profiler.record("geometry_table_continuation", before);
    }
    let before = profiler.as_deref().map(Profiler::start);
    if options.reconcile_structure {
        if let Some(report) = structure.as_mut() {
            tagged_pdf::reconcile(
                report,
                &mut pages,
                options.table_reconciliation,
                options.tree_trust_threshold,
            );
        }
    }
    if let (Some(profiler), Some(before)) = (profiler.as_deref_mut(), before) {
        profiler.record("tagged_table_reconciliation", before);
    }
    #[cfg(feature = "onnx")]
    if let Some(detections) = detections.as_ref() {
        let before = profiler.as_deref().map(Profiler::start);
        onnx_layout::reconcile(&mut pages, detections);
        if let (Some(profiler), Some(before)) = (profiler.as_deref_mut(), before) {
            profiler.record("onnx_layout_reconciliation", before);
        }
    }
    let before = profiler.as_deref().map(Profiler::start);
    table_partition::normalize_pages(&mut pages, &options.table_partition);
    if let (Some(profiler), Some(before)) = (profiler.as_deref_mut(), before) {
        profiler.record("table_partition_normalization", before);
    }
    #[cfg(feature = "xml")]
    let mut xml_evidence = None;
    #[cfg(feature = "xml")]
    if let Some(xml_path) = options.xml_input.as_deref() {
        let before = profiler.as_deref().map(Profiler::start);
        let evidence = xml_fusion::parse_xml_evidence(xml_path)?;
        xml_fusion::reconcile_xml(&evidence, &mut pages);
        xml_evidence = Some(evidence);
        if let (Some(profiler), Some(before)) = (profiler.as_deref_mut(), before) {
            profiler.record("xml_semantic_reconciliation", before);
        }
    }
    if !options.include_debug_lines {
        for page in &mut pages {
            page.lines.clear();
        }
    }
    let before = profiler.as_deref().map(Profiler::start);
    algorithms::recognize_algorithms(&mut pages, &layout_model_pages);
    if let (Some(profiler), Some(before)) = (profiler.as_deref_mut(), before) {
        profiler.record("geometry_algorithm_detection", before);
    }
    let before = profiler.as_deref().map(Profiler::start);
    equations::recognize_display_equations(&mut pages, &layout_model_pages);
    if let (Some(profiler), Some(before)) = (profiler.as_deref_mut(), before) {
        profiler.record("geometry_equation_detection", before);
    }
    let before = profiler.as_deref().map(Profiler::start);
    document_semantics::recognize_document_semantics(&mut pages);
    if let (Some(profiler), Some(before)) = (profiler.as_deref_mut(), before) {
        profiler.record("document_semantics", before);
    }
    let before = profiler.as_deref().map(Profiler::start);
    lists::recognize_lists(&mut pages, &layout_model_pages);
    if let (Some(profiler), Some(before)) = (profiler.as_deref_mut(), before) {
        profiler.record("geometry_list_detection", before);
    }
    let before = profiler.as_deref().map(Profiler::start);
    notes_citations::recognize_notes_and_citations(&mut pages);
    #[cfg(feature = "xml")]
    if let Some(evidence) = xml_evidence.as_ref() {
        xml_fusion::reconcile_references(&evidence.references, &mut pages);
        xml_fusion::link_citations(evidence, &mut pages);
    }
    if let (Some(profiler), Some(before)) = (profiler.as_deref_mut(), before) {
        profiler.record("notes_citations_and_xml_links", before);
    }
    let before = profiler.as_deref().map(Profiler::start);
    sentences::recognize_sentences(&mut pages);
    if let (Some(profiler), Some(before)) = (profiler.as_deref_mut(), before) {
        profiler.record("sentence_coordinates", before);
    }
    let before = profiler.as_deref().map(Profiler::start);
    heading_sequences::promote_heading_sequences(&mut pages);
    heading_levels::normalize_heading_levels(&mut pages);
    #[cfg(feature = "xml")]
    if let Some(evidence) = xml_evidence.as_ref() {
        xml_fusion::reconcile_sections(&evidence.sections, &mut pages);
    }
    if let (Some(profiler), Some(before)) = (profiler.as_deref_mut(), before) {
        profiler.record("document_heading_normalization", before);
    }
    let page_labels = structure
        .as_ref()
        .map(|report| report.page_labels.clone())
        .unwrap_or_default();
    Ok(Document {
        file_name: path
            .file_name()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_default(),
        number_of_pages,
        pages,
        page_labels,
        structure,
        front_matter,
        layout_model,
        layout_model_pages,
    })
}

/// The pages the layout model reads under [`ModelPages::Selected`]: every page of a document
/// no longer than `budget`, else at most `budget` in priority order: the first page (title, authors, abstract), the bibliography's pages (from the
/// last reference heading on), then pages whose rules' reading has tables or figures, fewest
/// blocks of plain text first. Returned sorted, 1-based.
pub fn select_model_pages(pages: &[Page], budget: usize) -> Vec<usize> {
    if pages.len() <= budget {
        return pages.iter().map(|page| page.number).collect();
    }
    let mut chosen = Vec::<usize>::new();
    let take = |number: usize, chosen: &mut Vec<usize>| {
        if chosen.len() < budget && !chosen.contains(&number) {
            chosen.push(number);
        }
    };
    if let Some(first) = pages.first() {
        take(first.number, &mut chosen);
    }
    let reference_page = pages.iter().rposition(|page| {
        page.blocks.iter().any(|block| match block {
            Block::Heading { text, .. } => document_semantics::is_reference_heading(text),
            Block::Paragraph { text, .. } => text.chars().count() <= 40 && document_semantics::is_reference_heading(text),
            _ => false,
        })
    });
    if let Some(start) = reference_page {
        for page in &pages[start..] {
            take(page.number, &mut chosen);
        }
    }
    let mut busy: Vec<(usize, usize)> = pages
        .iter()
        .filter(|page| !page.images.is_empty() || page.blocks.iter().any(|b| matches!(b, Block::Table { .. })))
        .map(|page| (page.blocks.iter().filter(|b| matches!(b, Block::Paragraph { .. })).count(), page.number))
        .collect();
    busy.sort();
    for (_, number) in busy {
        take(number, &mut chosen);
    }
    chosen.sort_unstable();
    chosen
}

/// Many academic-paper figures are entirely vector content, so PDFium exposes
/// no image object to label. Figure captions provide a strong semantic anchor:
/// use the horizontal caption extent and the closest substantial block above
/// it to recover the visual region without treating ordinary vector rules as
/// images.
fn infer_figure_regions(blocks: &[Block], page_width: f32, page_height: f32) -> Vec<model::BBox> {
    let mut figures = Vec::new();
    for caption in blocks {
        let Block::Paragraph { bbox, text, .. } = caption else {
            continue;
        };
        let normalized = text.trim_start();
        if !normalized.starts_with("Figure ") || bbox.y < 40.0 {
            continue;
        }
        let default_top = (bbox.y - page_height * 0.75).max(0.0);
        let top = blocks
            .iter()
            .filter(|candidate| candidate.bbox().bottom() <= bbox.y - 24.0)
            .filter(|candidate| match candidate {
                Block::Heading { text, .. } => {
                    // Repeated labels such as "Input-Input Layer5" belong to
                    // the graphic itself, not to the surrounding document.
                    blocks
                        .iter()
                        .filter(|other| {
                            matches!(other, Block::Heading { text: other_text, .. } if other_text == text)
                                && other.bbox().y < bbox.y
                        })
                        .count()
                        == 1
                }
                Block::Paragraph { text, .. } => text.chars().count() >= 80,
                Block::List { items, .. } => items.iter().map(|item| item.text.len()).sum::<usize>() >= 80,
                Block::Table { .. } => true,
                Block::Header { .. }
                | Block::Footer { .. }
                | Block::PageNumber { .. }
                | Block::ReferenceList { .. }
                | Block::Footnote { .. }
                | Block::EndnoteList { .. } => false,
                Block::Equation { .. } => false,
                Block::Algorithm { .. } => false,
            })
            .map(|candidate| candidate.bbox().bottom())
            .filter(|bottom| *bottom >= default_top)
            .max_by(f32::total_cmp)
            .map(|bottom| bottom + 6.0)
            .unwrap_or(default_top);
        let bottom = bbox.y - 4.0;
        if bottom - top < 28.0 {
            continue;
        }
        let horizontal_padding = (bbox.width * 0.03).clamp(4.0, 16.0);
        let left = (bbox.x - horizontal_padding).max(0.0);
        let right = (bbox.right() + horizontal_padding).min(page_width);
        figures.push(model::BBox {
            x: left,
            y: top,
            width: right - left,
            height: bottom - top,
        });
    }
    figures
}

fn deduplicate_regions(regions: &mut Vec<model::BBox>) {
    regions.sort_by(|a, b| a.y.total_cmp(&b.y).then(a.x.total_cmp(&b.x)));
    let mut unique = Vec::<model::BBox>::new();
    for region in regions.drain(..) {
        let duplicate = unique.iter().any(|existing| {
            let left = existing.x.max(region.x);
            let top = existing.y.max(region.y);
            let right = existing.right().min(region.right());
            let bottom = existing.bottom().min(region.bottom());
            let intersection = (right - left).max(0.0) * (bottom - top).max(0.0);
            intersection / existing.area().min(region.area()).max(1.0) > 0.8
        });
        if !duplicate {
            unique.push(region);
        }
    }
    *regions = unique;
}

pub fn to_markdown(document: &Document) -> String {
    let mut output = String::new();
    let notes: Vec<&model::NoteItem> = document
        .pages
        .iter()
        .flat_map(|page| page.blocks.iter())
        .flat_map(|block| match block {
            Block::Footnote { item, .. } => vec![item],
            Block::EndnoteList { items, .. } => items.iter().collect(),
            _ => Vec::new(),
        })
        .collect();
    for (page_index, page) in document.pages.iter().enumerate() {
        if page_index > 0 {
            output.push_str("\n\n---\n\n");
        }
        for (block_index, block) in page.blocks.iter().enumerate() {
            match block {
                Block::Heading { text, level, .. } => {
                    output.push_str(&"#".repeat((*level).clamp(1, 6) as usize));
                    output.push(' ');
                    output.push_str(text.trim());
                    output.push_str("\n\n");
                }
                Block::Paragraph { text, .. } => {
                    output.push_str(
                        render_note_references(text, block_index, &page.note_references).trim(),
                    );
                    output.push_str("\n\n");
                }
                Block::Table {
                    rows,
                    columns,
                    cells,
                    ..
                } => {
                    if *rows == 0 || *columns == 0 {
                        continue;
                    }
                    if needs_html_table(cells) {
                        output.push_str(&html_table(*rows, *columns, cells));
                        output.push_str("\n\n");
                        continue;
                    }
                    let mut grid = vec![vec![String::new(); *columns]; *rows];
                    for cell in cells {
                        if cell.row < *rows && cell.column < *columns {
                            grid[cell.row][cell.column] = escape_table_text(&cell.text);
                        }
                    }
                    output.push('|');
                    for cell in &grid[0] {
                        output.push(' ');
                        output.push_str(cell);
                        output.push_str(" |");
                    }
                    output.push('\n');
                    output.push('|');
                    for _ in 0..*columns {
                        output.push_str(" --- |");
                    }
                    output.push('\n');
                    for row in grid.iter().skip(1) {
                        output.push('|');
                        for cell in row {
                            output.push(' ');
                            output.push_str(cell);
                            output.push_str(" |");
                        }
                        output.push('\n');
                    }
                    output.push('\n');
                }
                Block::List { ordered, items, .. } => {
                    for (item_index, item) in items.iter().enumerate() {
                        output.push_str(&"  ".repeat(item.level));
                        if *ordered {
                            output.push_str(&format!("{}. ", item_index + 1));
                        } else {
                            output.push_str("- ");
                        }
                        output.push_str(item.text.trim());
                        output.push('\n');
                    }
                    output.push('\n');
                }
                Block::Equation {
                    text, latex, label, ..
                } => {
                    output.push_str("$$\n");
                    output.push_str(latex.as_deref().unwrap_or(text).trim());
                    if let Some(label) = label {
                        output.push(' ');
                        output.push_str(label);
                    }
                    output.push_str("\n$$\n\n");
                }
                Block::Algorithm { title, text, .. } => {
                    output.push_str("**");
                    output.push_str(title.trim());
                    output.push_str("**\n\n```text\n");
                    let body = text.strip_prefix(title).unwrap_or(text).trim();
                    output.push_str(body);
                    output.push_str("\n```\n\n");
                }
                Block::ReferenceList { items, .. } => {
                    for item in items {
                        if let Some(label) = &item.label {
                            output.push_str(label);
                            output.push_str(". ");
                        } else {
                            output.push_str("- ");
                        }
                        output.push_str(item.text.trim());
                        output.push('\n');
                    }
                    output.push('\n');
                }
                Block::Header { .. }
                | Block::Footer { .. }
                | Block::PageNumber { .. }
                | Block::Footnote { .. }
                | Block::EndnoteList { .. } => {}
            }
        }
    }
    if !notes.is_empty() {
        // Note definitions after a rule, not under a heading the document never had.
        output.push_str("\n\n---\n\n");
        for note in notes {
            output.push_str("[^");
            output.push_str(&note.id);
            output.push_str("]: ");
            output.push_str(note.text.trim());
            output.push('\n');
        }
    }
    output.trim_end().to_owned() + "\n"
}

fn render_note_references(
    text: &str,
    block_index: usize,
    references: &[model::NoteReference],
) -> String {
    let mut output = text.to_owned();
    let mut ranges: Vec<_> = references
        .iter()
        .filter(|reference| reference.block_index == block_index)
        .collect();
    ranges.sort_by_key(|reference| std::cmp::Reverse(reference.start));
    for reference in ranges {
        if reference.start <= reference.end
            && reference.end <= output.len()
            && output.is_char_boundary(reference.start)
            && output.is_char_boundary(reference.end)
        {
            output.replace_range(
                reference.start..reference.end,
                &format!("[^{}]", reference.note_id),
            );
        }
    }
    output
}

/// A pipe table cannot hold merged or multi-line cells, so those tables are written as an HTML
/// table inside the Markdown.
fn needs_html_table(cells: &[model::TableCell]) -> bool {
    cells.iter().any(|cell| {
        cell.row_span > 1 || cell.column_span > 1 || cell.text.trim().contains(['\n', '\r'])
    })
}

fn html_table(rows: usize, columns: usize, cells: &[model::TableCell]) -> String {
    let mut by_row: Vec<Vec<&model::TableCell>> = vec![Vec::new(); rows];
    for cell in cells.iter().filter(|cell| cell.row < rows && cell.column < columns) {
        by_row[cell.row].push(cell);
    }
    // A top cell spanning several rows makes all of them header rows.
    let header_rows = by_row[0]
        .iter()
        .map(|cell| cell.row_span)
        .max()
        .unwrap_or(1)
        .clamp(1, rows.saturating_sub(1).max(1));
    let mut html = String::from("<table>\n");
    for (index, row) in by_row.iter_mut().enumerate() {
        row.sort_by_key(|cell| cell.column);
        let tag = if index < header_rows { "th" } else { "td" };
        if index == 0 {
            html.push_str("<thead>\n");
        } else if index == header_rows {
            html.push_str("<tbody>\n");
        }
        html.push_str("<tr>");
        for cell in row.iter() {
            html.push('<');
            html.push_str(tag);
            let row_span = cell.row_span.min(rows - cell.row);
            let column_span = cell.column_span.min(columns - cell.column);
            if row_span > 1 {
                html.push_str(&format!(" rowspan=\"{row_span}\""));
            }
            if column_span > 1 {
                html.push_str(&format!(" colspan=\"{column_span}\""));
            }
            html.push('>');
            let lines: Vec<String> = cell
                .text
                .lines()
                .map(str::trim)
                .filter(|line| !line.is_empty())
                .map(escape_html_text)
                .collect();
            html.push_str(&lines.join("<br>"));
            html.push_str("</");
            html.push_str(tag);
            html.push('>');
        }
        html.push_str("</tr>\n");
        if index + 1 == header_rows {
            html.push_str("</thead>\n");
        }
    }
    if rows > header_rows {
        html.push_str("</tbody>\n");
    }
    html.push_str("</table>");
    html
}

fn escape_html_text(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

fn escape_table_text(text: &str) -> String {
    text.replace('|', "\\|").replace(['\n', '\r'], " ")
}

#[cfg(test)]
mod tests {
    use super::*;
    use model::BBox;

    fn paragraph(text: &str, y: f32) -> Block {
        Block::Paragraph {
            bbox: BBox {
                x: 100.0,
                y,
                width: 400.0,
                height: 30.0,
            },
            text: text.into(),
            lines: Vec::new(),
        }
    }

    fn heading(text: &str, y: f32) -> Block {
        Block::Heading {
            bbox: BBox {
                x: 100.0,
                y,
                width: 200.0,
                height: 25.0,
            },
            text: text.into(),
            level: 2,
            lines: Vec::new(),
        }
    }

    #[test]
    fn vector_figure_uses_caption_and_ignores_repeated_internal_labels() {
        let blocks = vec![
            heading("Input-Input Layer5", 100.0),
            heading("Input-Input Layer5", 320.0),
            paragraph("Figure 5: vector attention visualization", 600.0),
        ];
        let figures = infer_figure_regions(&blocks, 612.0, 792.0);
        assert_eq!(figures.len(), 1);
        assert_eq!(figures[0].y, 6.0);
        assert_eq!(figures[0].bottom(), 596.0);
    }

    fn cell(row: usize, column: usize, row_span: usize, column_span: usize, text: &str) -> model::TableCell {
        model::TableCell { row, column, row_span, column_span, text: text.into(), bbox: BBox { x: 0.0, y: 0.0, width: 1.0, height: 1.0 } }
    }

    #[test]
    fn plain_grids_stay_pipe_tables() {
        let cells = vec![cell(0, 0, 1, 1, "a"), cell(0, 1, 1, 1, "b"), cell(1, 0, 1, 1, "1"), cell(1, 1, 1, 1, "2")];
        assert!(!needs_html_table(&cells));
    }

    #[test]
    fn merged_and_multi_line_cells_become_an_html_table() {
        let cells = vec![
            cell(0, 0, 2, 1, "Group"),
            cell(0, 1, 1, 2, "Outcome"),
            cell(1, 1, 1, 1, "n"),
            cell(1, 2, 1, 1, "Mean\n(SD)"),
            cell(2, 0, 1, 1, "A & B"),
            cell(2, 1, 1, 1, "12"),
            cell(2, 2, 1, 1, "3 < 4"),
        ];
        assert!(needs_html_table(&cells));
        assert_eq!(
            html_table(3, 3, &cells),
            "<table>\n<thead>\n<tr><th rowspan=\"2\">Group</th><th colspan=\"2\">Outcome</th></tr>\n<tr><th>n</th><th>Mean<br>(SD)</th></tr>\n</thead>\n<tbody>\n<tr><td>A &amp; B</td><td>12</td><td>3 &lt; 4</td></tr>\n</tbody>\n</table>"
        );
    }
}
