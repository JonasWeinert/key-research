//! Crop mode on the page (Picture Format › Crop), ported from the egui front end's `crop.rs`:
//! the selected, unturned picture shows crop handles on its frame and its whole source dimmed
//! around it. Dragging a side trims it while what stays visible keeps its scale and its place on
//! the page; dragging back out restores what was cropped away (never past the source's edge). A
//! drop is one `picture.crop` (crop and new size: one undo step). Enter, Esc, a press off the
//! picture or Crop again leave crop mode, keeping the crop.

use serde_json::{Value, json};
use wordcraft_doc::{InlineObject, Pos};
use wordcraft_engine::Session;
use wordcraft_layout::DocLayout;

/// The most of the source one side can crop away (as `picture.crop` and the renderer clamp).
const MAX_SIDE: f32 = 0.95;
/// The display sizes `picture.crop` accepts (points).
const MIN_SIZE: f32 = 1.0;
const MAX_SIZE: f32 = 4000.0;

/// A rectangle by its sides, page points.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Sides {
    pub x0: f32,
    pub y0: f32,
    pub x1: f32,
    pub y1: f32,
}

impl Sides {
    pub fn w(&self) -> f32 {
        self.x1 - self.x0
    }
    pub fn h(&self) -> f32 {
        self.y1 - self.y0
    }
    fn finite(&self) -> bool {
        [self.x0, self.y0, self.x1, self.y1].iter().all(|v| v.is_finite())
    }
}

/// Where a crop drag leaves a picture: its crop (left, top, right, bottom fractions of the
/// source) and its new display size (points).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Cropped {
    pub crop: [f32; 4],
    pub w: f32,
    pub h: f32,
}

/// One axis of [`crop_of`]: the crops (`lo`, `hi` as fractions of a `full` long source) the new
/// edges ask for, clamped to [`MAX_SIDE`] a side and to a visible length within
/// [`MIN_SIZE`]–[`MAX_SIZE`] at the same scale (unless it was already outside). Where the two sides
/// together go too far, the side that moved more gives way.
fn axis(full: f32, old: (f32, f32), new: (f32, f32)) -> (f32, f32) {
    let (mut lo, mut hi) = (new.0.clamp(0.0, MAX_SIDE), new.1.clamp(0.0, MAX_SIDE));
    let lo_moved = (lo - old.0).abs() >= (hi - old.1).abs();
    let old_sum = old.0 + old.1;
    let most = MAX_SIDE.min(1.0 - MIN_SIZE / full).max(old_sum);
    let least = (1.0 - MAX_SIZE / full).clamp(0.0, most).min(old_sum);
    let total = lo + hi;
    let d = total.clamp(least, most) - total;
    if lo_moved {
        lo = (lo + d).clamp(0.0, MAX_SIDE);
    } else {
        hi = (hi + d).clamp(0.0, MAX_SIDE);
    }
    (lo, hi)
}

/// The crop as it shows on screen: (left, top, right, bottom) of the displayed picture. Its own
/// inverse, so it also turns a screen crop into the source's.
fn on_screen(crop: [f32; 4], flip_h: bool, flip_v: bool) -> [f32; 4] {
    let [l, t, r, b] = crop;
    let (l, r) = if flip_h { (r, l) } else { (l, r) };
    let (t, b) = if flip_v { (b, t) } else { (t, b) };
    [l, t, r, b]
}

/// Where a picture lands when its crop frame is dragged to `frame`: `source` is the whole source
/// at the picture's scale and `crop0` its crop now. Hostile numbers leave it as it was.
pub fn crop_of(source: Sides, frame: Sides, crop0: [f32; 4], flips: (bool, bool)) -> Cropped {
    let fin = |x: f32| if x.is_finite() { x } else { 0.0 };
    let crop0 = crop0.map(|c| fin(c).clamp(0.0, MAX_SIDE));
    let shown = on_screen(crop0, flips.0, flips.1);
    let (fw, fh) = (source.w(), source.h());
    let same = Cropped { crop: crop0, w: fin(fw * (1.0 - shown[0] - shown[2])), h: fin(fh * (1.0 - shown[1] - shown[3])) };
    if !source.finite() || !frame.finite() || !(fw > 0.0 && fh > 0.0 && fw.is_finite() && fh.is_finite()) {
        return same;
    }
    let (l, r) = ((frame.x0 - source.x0) / fw, (source.x1 - frame.x1) / fw);
    let (t, b) = ((frame.y0 - source.y0) / fh, (source.y1 - frame.y1) / fh);
    if ![l, r, t, b].iter().all(|x| x.is_finite()) {
        return same;
    }
    let (l, r) = axis(fw, (shown[0], shown[2]), (l, r));
    let (t, b) = axis(fh, (shown[1], shown[3]), (t, b));
    let out = Cropped { crop: on_screen([l, t, r, b], flips.0, flips.1), w: fw * (1.0 - l - r), h: fh * (1.0 - t - b) };
    if [out.w, out.h].iter().chain(&out.crop).all(|x| x.is_finite()) { out } else { same }
}

/// The picture crop mode works on: the selected unturned picture.
pub struct Picture {
    pub pos: Pos,
    pub page: usize,
    /// Its frame on the page (what shows).
    pub frame: Sides,
    /// The whole source at the picture's scale.
    pub source: Sides,
    pub crop: [f32; 4],
    pub flips: (bool, bool),
}

/// The selected picture, if crop mode can work on it (`Err`: why not).
pub fn picture(s: &Session, layout: &DocLayout) -> Result<Picture, &'static str> {
    let Some((pos, InlineObject::Image { crop, float, .. })) = wordcraft_engine::cmd::objects::object_selection(s) else {
        return Err("select a picture first");
    };
    let hit = layout.object(&pos, s.page_hint).ok_or("the picture isn't laid out")?;
    if wordcraft_geom::normalize_degrees(float.rot).abs() > 0.01 || hit.spin.deg.abs() > 0.01 {
        return Err("Crop on the page works on unturned pictures: set Rotation to 0° first, or use Format Picture's crop boxes");
    }
    let r = hit.rect;
    let frame = Sides { x0: r.x, y0: r.y, x1: r.x + r.w, y1: r.y + r.h };
    let c = on_screen(*crop, float.flip_h, float.flip_v);
    let full_w = r.w / (1.0 - c[0] - c[2]).max(0.05);
    let full_h = r.h / (1.0 - c[1] - c[3]).max(0.05);
    let (sx, sy) = (r.x - c[0] * full_w, r.y - c[1] * full_h);
    Ok(Picture {
        page: hit.page,
        frame,
        source: Sides { x0: sx, y0: sy, x1: sx + full_w, y1: sy + full_h },
        crop: *crop,
        flips: (float.flip_h, float.flip_v),
        pos,
    })
}

/// The frame a drag of crop handle `handle` (0..8 clockwise from the top left) to (x, y) asks
/// for, kept within the source.
pub fn dragged(p: &Picture, handle: usize, x: f32, y: f32) -> Sides {
    let s = p.source;
    let (x, y) = (x.clamp(s.x0, s.x1), y.clamp(s.y0, s.y1));
    let mut f = p.frame;
    let min = 2.0;
    if matches!(handle, 0 | 6 | 7) {
        f.x0 = x.min(f.x1 - min);
    }
    if matches!(handle, 2..=4) {
        f.x1 = x.max(f.x0 + min);
    }
    if matches!(handle, 0..=2) {
        f.y0 = y.min(f.y1 - min);
    }
    if matches!(handle, 4..=6) {
        f.y1 = y.max(f.y0 + min);
    }
    f
}

/// The `picture.crop` params for a drop of the frame at `frame`.
pub fn params(p: &Picture, frame: Sides) -> Value {
    let c = crop_of(p.source, frame, p.crop, p.flips);
    json!({"left": c.crop[0], "top": c.crop[1], "right": c.crop[2], "bottom": c.crop[3], "width": c.w, "height": c.h})
}

#[cfg(test)]
mod tests {
    use super::*;

    fn close(a: Cropped, b: Cropped) -> bool {
        a.crop.iter().zip(b.crop).all(|(x, y)| (x - y).abs() < 1e-3) && (a.w - b.w).abs() < 1e-2 && (a.h - b.h).abs() < 1e-2
    }
    const SRC: Sides = Sides { x0: 0.0, y0: 0.0, x1: 200.0, y1: 100.0 };

    #[test]
    fn each_side_trims_itself_and_keeps_the_scale() {
        let left = crop_of(SRC, Sides { x0: 50.0, ..SRC }, [0.0; 4], (false, false));
        assert!(close(left, Cropped { crop: [0.25, 0.0, 0.0, 0.0], w: 150.0, h: 100.0 }));
        let bottom = crop_of(SRC, Sides { y1: 80.0, ..SRC }, [0.0; 4], (false, false));
        assert!(close(bottom, Cropped { crop: [0.0, 0.0, 0.0, 0.2], w: 200.0, h: 80.0 }));
        // Flipped left to right: the side on the page's left is the source's right.
        let flipped = crop_of(SRC, Sides { x0: 50.0, ..SRC }, [0.0; 4], (true, false));
        assert!(close(flipped, Cropped { crop: [0.0, 0.0, 0.25, 0.0], w: 150.0, h: 100.0 }));
    }

    #[test]
    fn crops_stay_within_the_source_and_hostile_numbers_change_nothing() {
        let all = crop_of(SRC, Sides { x0: 199.0, ..SRC }, [0.0; 4], (false, false));
        assert!(all.crop[0] <= MAX_SIDE && all.w >= 1.0);
        let same = crop_of(SRC, Sides { x0: f32::NAN, ..SRC }, [0.1, 0.0, 0.0, 0.0], (false, false));
        assert_eq!(same.crop, [0.1, 0.0, 0.0, 0.0]);
    }

    #[test]
    fn a_handle_drag_moves_only_its_sides_and_stops_at_the_source() {
        let p = Picture {
            pos: Pos::body(0, 0),
            page: 0,
            frame: Sides { x0: 20.0, y0: 10.0, x1: 180.0, y1: 90.0 },
            source: SRC,
            crop: [0.1, 0.1, 0.1, 0.1],
            flips: (false, false),
        };
        assert_eq!(dragged(&p, 0, -40.0, 30.0), Sides { x0: 0.0, y0: 30.0, x1: 180.0, y1: 90.0 });
        assert_eq!(dragged(&p, 3, 120.0, 0.0), Sides { x0: 20.0, y0: 10.0, x1: 120.0, y1: 90.0 });
        let v = params(&p, dragged(&p, 7, 0.0, 50.0));
        assert!((v["left"].as_f64().unwrap()).abs() < 1e-6 && (v["width"].as_f64().unwrap() - 180.0).abs() < 1e-3);
    }
}
