//! A copy of a PDF with Key's annotations written in as standard PDF annotations (R15):
//! highlights, underlines and strike-throughs over their text's lines, regions as squares, each
//! with its comment as the annotation's contents (what viewers open as its note). Pen strokes
//! (R14) become /Ink: each stroke in its /InkList, drawn in its appearance as a path.
use crate::{PdfiumDocumentSource, PdfiumEngine, PdfiumEngineError};
use pdfium_render::prelude::{
    PdfColor, PdfPageAnnotationCommon, PdfPageAnnotationObjects, PdfPageObjectCommon, PdfPageObjectLineCap, PdfPageObjectLineJoin, PdfPageObjectsCommon, PdfPagePathObject, PdfPoints, PdfQuadPoints, PdfRect, PdfiumError,
};
use std::path::Path;

/// What an exported annotation draws as.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MarkKind {
    Highlight,
    Underline,
    StrikeOut,
    Square,
    /// Pen strokes (`Mark::strokes`); `rects` is left out and taken from the strokes.
    Ink,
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
    /// Ink only: each stroke's points as fractions of the page from the top left, and the line's
    /// width as a fraction of the page's width.
    pub strokes: Vec<Vec<[f32; 2]>>,
    pub stroke_width: f32,
}

impl Mark {
    /// The box a mark covers: its rectangles, or for ink its strokes' with half the line around.
    fn rects(&self) -> Vec<[f32; 4]> {
        if self.kind != MarkKind::Ink {
            return self.rects.clone();
        }
        let points: Vec<[f32; 2]> = self.strokes.iter().flatten().copied().filter(|[x, y]| x.is_finite() && y.is_finite()).collect();
        let Some(first) = points.first() else { return Vec::new() };
        let pad = (self.stroke_width.max(0.0) / 2.0).max(0.001);
        let [mut l, mut t, mut r, mut b] = [first[0], first[1], first[0], first[1]];
        for [x, y] in &points {
            (l, t, r, b) = (l.min(*x), t.min(*y), r.max(*x), b.max(*y));
        }
        vec![[l - pad, t - pad, r + pad, b + pad]]
    }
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
            let rects: Vec<[f32; 4]> = mark.rects().into_iter().filter(|[l, t, r, b]| [l, t, r, b].iter().all(|v| v.is_finite()) && r > l && b > t).collect();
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
            // A stroke's points in page coordinates, and the line's width in points.
            let point = |[x, y]: [f32; 2]| (PdfPoints::new(width * x.clamp(0.0, 1.0)), PdfPoints::new(height * (1.0 - y.clamp(0.0, 1.0))));
            let line = PdfPoints::new((width * mark.stroke_width).max(0.5));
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
                MarkKind::Ink => {
                    let mut annotation = annotations.create_ink_annotation().map_err(failed)?;
                    common!(annotation);
                    let strokes: Vec<Vec<(PdfPoints, PdfPoints)>> = mark.strokes.iter().map(|stroke| stroke.iter().copied().filter(|[x, y]| x.is_finite() && y.is_finite()).map(point).collect::<Vec<_>>()).filter(|s| !s.is_empty()).collect();
                    for stroke in &strokes {
                        annotation.add_ink_stroke(stroke).map_err(failed)?;
                    }
                    // The appearance: every stroke as one round-capped path in the mark's colour.
                    let ((x, y), rest) = (strokes[0][0], &strokes[0][1..]);
                    let mut path = PdfPagePathObject::new(&document, x, y, Some(color), Some(line), None).map_err(failed)?;
                    for (i, stroke) in strokes.iter().enumerate() {
                        let points = if i == 0 { rest } else { &stroke[..] };
                        if i > 0 {
                            path.move_to(stroke[0].0, stroke[0].1).map_err(failed)?;
                        }
                        for (x, y) in if i == 0 { points } else { &points[1..] } {
                            path.line_to(*x, *y).map_err(failed)?;
                        }
                        // A dot (one point) still shows.
                        if stroke.len() == 1 {
                            path.line_to(stroke[0].0, stroke[0].1).map_err(failed)?;
                        }
                    }
                    path.set_line_cap(PdfPageObjectLineCap::Round).map_err(failed)?;
                    path.set_line_join(PdfPageObjectLineJoin::Round).map_err(failed)?;
                    let objects: &mut PdfPageAnnotationObjects = annotation.objects_mut();
                    objects.add_path_object(path).map_err(failed)?;
                }
            }
            exported.written += 1;
        }
        document.save_to_file(output).map_err(failed)?;
        Ok(exported)
    }
}
