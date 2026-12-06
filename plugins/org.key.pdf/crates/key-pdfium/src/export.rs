//! A copy of a PDF with Key's annotations written in as standard PDF annotations (R15):
//! highlights, underlines and strike-throughs over their text's lines, regions as squares, each
//! with its comment as the annotation's contents (what viewers open as its note). Ink waits for
//! the reader's ink (R14).
use crate::{PdfiumDocumentSource, PdfiumEngine, PdfiumEngineError};
use pdfium_render::prelude::{
    PdfColor, PdfPageAnnotationCommon, PdfQuadPoints, PdfRect, PdfiumError,
};
use std::path::Path;

/// What an exported annotation draws as.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MarkKind {
    Highlight,
    Underline,
    StrikeOut,
    Square,
}

/// One annotation to write: its page (from 0), its rectangles as fractions of the page from the
/// top left (`left, top, right, bottom`, as Key's anchors keep them), its colour and its note.
#[derive(Clone, Debug, PartialEq)]
pub struct Mark {
    pub page: usize,
    pub kind: MarkKind,
    pub rects: Vec<[f32; 4]>,
    pub color: [u8; 3],
    pub contents: Option<String>,
    pub author: Option<String>,
}

/// How many marks were written and how many were left out (no page, no area).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Exported {
    pub written: usize,
    pub skipped: usize,
}

impl PdfiumEngine {
    /// Opens `source`, writes `marks` into its pages and saves the copy to `output`. The source
    /// file is left as it is.
    pub fn export_annotated(&mut self, source: PdfiumDocumentSource, marks: &[Mark], output: &Path) -> Result<Exported, PdfiumEngineError> {
        let pdfium = self.pdfium()?;
        let mut document = match source {
            PdfiumDocumentSource::File { path, password } => pdfium.load_pdf_from_file(&path, password.as_deref()),
            PdfiumDocumentSource::Bytes { bytes, password } => pdfium.load_pdf_from_byte_vec(bytes, password.as_deref()),
        }
        .map_err(|error| PdfiumEngineError::Open(error.to_string()))?;
        let failed = |error: PdfiumError| PdfiumEngineError::Operation(error.to_string());
        let mut exported = Exported::default();
        let count = document.pages().len() as usize;
        for mark in marks {
            let rects: Vec<[f32; 4]> = mark.rects.iter().copied().filter(|[l, t, r, b]| [l, t, r, b].iter().all(|v| v.is_finite()) && r > l && b > t).collect();
            if mark.page >= count || rects.is_empty() {
                exported.skipped += 1;
                continue;
            }
            let mut page = document.pages_mut().get(mark.page as i32).map_err(failed)?;
            let (width, height) = (page.width().value, page.height().value);
            // Fractions from the top left → PDF points from the bottom left.
            let points = |[l, t, r, b]: [f32; 4]| PdfRect::new_from_values(height * (1.0 - b.clamp(0.0, 1.0)), width * l.clamp(0.0, 1.0), height * (1.0 - t.clamp(0.0, 1.0)), width * r.clamp(0.0, 1.0));
            let boxes: Vec<PdfRect> = rects.into_iter().map(points).collect();
            let union = boxes.iter().skip(1).fold(boxes[0], |u, r| {
                PdfRect::new_from_values(u.bottom().value.min(r.bottom().value), u.left().value.min(r.left().value), u.top().value.max(r.top().value), u.right().value.max(r.right().value))
            });
            let [red, green, blue] = mark.color;
            let color = PdfColor::new(red, green, blue, 255);
            // Quad points in the order viewers read them: top left, top right, bottom left, bottom right.
            let quad = |r: &PdfRect| PdfQuadPoints::new(r.left(), r.top(), r.right(), r.top(), r.left(), r.bottom(), r.right(), r.bottom());
            let annotations = page.annotations_mut();
            macro_rules! common {
                ($annotation:expr) => {{
                    let annotation = &mut $annotation;
                    annotation.set_bounds(union).map_err(failed)?;
                    annotation.set_stroke_color(color).map_err(failed)?;
                    if let Some(text) = mark.contents.as_deref().filter(|t| !t.trim().is_empty()) {
                        annotation.set_contents(text).map_err(failed)?;
                    }
                    if let Some(author) = mark.author.as_deref() {
                        annotation.set_creator(author).map_err(failed)?;
                    }
                }};
            }
            macro_rules! markup {
                ($annotation:expr) => {{
                    let mut annotation = $annotation.map_err(failed)?;
                    for rect in &boxes {
                        annotation.attachment_points_mut().create_attachment_point_at_end(quad(rect)).map_err(failed)?;
                    }
                    common!(annotation);
                }};
            }
            match mark.kind {
                MarkKind::Highlight => markup!(annotations.create_highlight_annotation()),
                MarkKind::Underline => markup!(annotations.create_underline_annotation()),
                MarkKind::StrikeOut => markup!(annotations.create_strikeout_annotation()),
                MarkKind::Square => {
                    let mut annotation = annotations.create_square_annotation().map_err(failed)?;
                    common!(annotation);
                }
            }
            exported.written += 1;
        }
        document.save_to_file(output).map_err(failed)?;
        Ok(exported)
    }
}
