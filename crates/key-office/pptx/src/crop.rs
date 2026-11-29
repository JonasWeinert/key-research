//! Crop mode on the canvas (Picture Format › Crop), as PowerPoint has it: the picture's frame
//! gets crop marks, the whole picture shows behind it, dimmed where it is cut away. Dragging a
//! mark moves that side of the frame over the picture; dragging inside moves the picture under
//! the frame. A drop is one undo step (`shape.setBounds` and `picture.crop` together). DeckCraft's
//! own crop is numeric only (`picture.crop`), so the gesture lives here.

use deckcraft_engine::cmd::xfrm_of;
use deckcraft_engine::geom::{Point, Rect, Xfrm};
use deckcraft_engine::model::{ShapeId, ShapeKind};
use deckcraft_engine::tools::box_handles;
use deckcraft_engine::{DocState, Session};
use serde_json::{Value, json};

use crate::geometry::rect_of;
use crate::protocol::{Handle, PageRect};

/// The smallest a cropped frame gets, in points.
const MIN_SIDE: f64 = 4.0;

#[derive(Clone, Debug)]
pub struct CropDrag {
    /// The crop mark being dragged (0..8: NW, N, NE, E, SE, S, SW, W), or none: the picture moves.
    handle: Option<u8>,
    start: Point,
    frame0: Xfrm,
    src0: Rect,
    pub frame: Xfrm,
    pub src: Rect,
}

#[derive(Clone, Debug)]
pub struct CropMode {
    pub id: ShapeId,
    pub drag: Option<CropDrag>,
}

/// The picture's crop fractions (left, top, right, bottom).
fn crop_of(st: &DocState, id: ShapeId) -> Option<[f64; 4]> {
    match &st.shape(id)?.kind {
        ShapeKind::Picture { fill } => Some(fill.crop),
        _ => None,
    }
}

/// The whole picture: the frame grown by what is cropped away.
pub fn source_of(x: &Xfrm, c: [f64; 4]) -> Rect {
    let fw = (1.0 - c[0] - c[2]).max(0.01);
    let fh = (1.0 - c[1] - c[3]).max(0.01);
    let (sw, sh) = (x.w / fw, x.h / fh);
    let (sx, sy) = (x.x - c[0] * sw, x.y - c[1] * sh);
    Rect::new(sx, sy, sx + sw, sy + sh)
}

/// The crop fractions that show `frame` of picture `src`.
fn fractions(frame: &Xfrm, src: Rect) -> [f64; 4] {
    let (sw, sh) = (src.width().max(1e-6), src.height().max(1e-6));
    [(frame.x - src.x0) / sw, (frame.y - src.y0) / sh, (src.x1 - frame.x - frame.w) / sw, (src.y1 - frame.y - frame.h) / sh]
}

impl CropMode {
    /// Crop mode for the one selected picture, unturned (as Word's crop is too).
    pub fn start(s: &Session) -> Result<CropMode, String> {
        let st = s.active().ok_or("no presentation open")?;
        let [id] = st.selection.shapes.as_slice() else { return Err("select one picture to crop".into()) };
        let sh = st.shape(*id).ok_or("select one picture to crop")?;
        if !matches!(sh.kind, ShapeKind::Picture { .. }) {
            return Err("only pictures can be cropped on the slide".into());
        }
        if sh.locked {
            return Err("the picture is locked".into());
        }
        if xfrm_of(&st.doc, &st.selection, sh).rot != 0.0 {
            return Err("turned pictures are cropped in Format Picture › Crop".into());
        }
        Ok(CropMode { id: *id, drag: None })
    }

    /// The frame and the whole picture now (as dragged so far).
    fn boxes(&self, st: &DocState) -> Option<(Xfrm, Rect)> {
        if let Some(d) = &self.drag {
            return Some((d.frame, d.src));
        }
        let sh = st.shape(self.id)?;
        let x = xfrm_of(&st.doc, &st.selection, sh);
        Some((x, source_of(&x, crop_of(st, self.id)?)))
    }

    /// `crop` (the frame, its 8 marks in `resize`), `cropSource` and the `cropShade`s.
    pub fn handles(&self, st: &DocState, page: usize) -> Option<Vec<Handle>> {
        let (frame, src) = self.boxes(st)?;
        let (marks, _) = box_handles(&frame);
        let mut out = vec![
            Handle {
                kind: "crop".into(),
                rect: rect_of(page, &frame),
                id: Some(self.id.0),
                resize: Some(marks.iter().map(|p| [p.x, p.y]).collect()),
                ..Default::default()
            },
            Handle {
                kind: "cropSource".into(),
                rect: PageRect { page, x: src.x0, y: src.y0, w: src.width(), h: src.height() },
                id: Some(self.id.0),
                ..Default::default()
            },
        ];
        let (fx0, fy0, fx1, fy1) = (frame.x, frame.y, frame.x + frame.w, frame.y + frame.h);
        let shade = |x0: f64, y0: f64, x1: f64, y1: f64| {
            (x1 - x0 > 1e-6 && y1 - y0 > 1e-6).then(|| Handle {
                kind: "cropShade".into(),
                rect: PageRect { page, x: x0, y: y0, w: x1 - x0, h: y1 - y0 },
                ..Default::default()
            })
        };
        out.extend(
            [shade(src.x0, src.y0, src.x1, fy0), shade(src.x0, fy1, src.x1, src.y1), shade(src.x0, fy0, fx0, fy1), shade(fx1, fy0, src.x1, fy1)]
                .into_iter()
                .flatten(),
        );
        Some(out)
    }

    /// A press: on a mark or the picture starts a drag (true); elsewhere it leaves crop mode.
    pub fn down(&mut self, st: &DocState, p: Point, tol: f64) -> bool {
        let Some((frame, src)) = self.boxes(st) else { return false };
        let (marks, _) = box_handles(&frame);
        let handle = marks.iter().position(|q| (*q - p).hypot() <= tol * 1.6).map(|i| i as u8);
        if handle.is_none() && !src.contains(p) {
            return false;
        }
        self.drag = Some(CropDrag { handle, start: p, frame0: frame, src0: src, frame, src });
        true
    }

    pub fn drag(&mut self, p: Point) {
        let Some(d) = &mut self.drag else { return };
        let (dx, dy) = (p.x - d.start.x, p.y - d.start.y);
        let f0 = d.frame0;
        let s0 = d.src0;
        match d.handle {
            None => {
                // The picture moves under the frame, which stays inside it.
                let dx = dx.clamp(f0.x + f0.w - s0.x1, f0.x - s0.x0);
                let dy = dy.clamp(f0.y + f0.h - s0.y1, f0.y - s0.y0);
                d.src = Rect::new(s0.x0 + dx, s0.y0 + dy, s0.x1 + dx, s0.y1 + dy);
            }
            Some(h) => {
                let (mut x0, mut y0, mut x1, mut y1) = (f0.x, f0.y, f0.x + f0.w, f0.y + f0.h);
                if matches!(h, 0 | 6 | 7) {
                    x0 = (x0 + dx).clamp(s0.x0, x1 - MIN_SIDE);
                }
                if matches!(h, 2..=4) {
                    x1 = (x1 + dx).clamp(x0 + MIN_SIDE, s0.x1);
                }
                if matches!(h, 0..=2) {
                    y0 = (y0 + dy).clamp(s0.y0, y1 - MIN_SIDE);
                }
                if matches!(h, 4..=6) {
                    y1 = (y1 + dy).clamp(y0 + MIN_SIDE, s0.y1);
                }
                d.frame = Xfrm { x: x0, y: y0, w: x1 - x0, h: y1 - y0, ..f0 };
            }
        }
    }

    /// The drop: the steps that make it so (none when nothing moved).
    pub fn up(&mut self) -> Vec<(String, Value)> {
        let Some(d) = self.drag.take() else { return vec![] };
        if d.frame == d.frame0 && d.src == d.src0 {
            return vec![];
        }
        let c = fractions(&d.frame, d.src);
        let ids = json!([self.id.0]);
        let f = d.frame;
        vec![
            ("shape.setBounds".into(), json!({"x": f.x, "y": f.y, "w": f.w, "h": f.h, "ids": ids})),
            ("picture.crop".into(), json!({"left": c[0], "top": c[1], "right": c[2], "bottom": c[3], "ids": ids})),
        ]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_whole_picture_and_the_crop_fractions_agree() {
        let x = Xfrm::new(100.0, 50.0, 200.0, 100.0);
        let c = [0.1, 0.2, 0.3, 0.0];
        let src = source_of(&x, c);
        let back = fractions(&x, src);
        for (a, b) in c.iter().zip(back) {
            assert!((a - b).abs() < 1e-9);
        }
        assert!(src.x0 < x.x && src.x1 > x.x + x.w && src.y0 < x.y && (src.y1 - (x.y + x.h)).abs() < 1e-9);
    }
}
