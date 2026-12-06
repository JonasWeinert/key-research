// A rendered page as an image file both engines read: an uncompressed 24-bit BMP (ImageIO for
// Vision, Leptonica for Tesseract), made from PDFium's premultiplied BGRA over white.
use std::path::Path;

/// Writes `width` × `height` BGRA pixels (premultiplied) as a BMP at `path`.
pub fn write_bmp(pixels: &[u8], width: u32, height: u32, path: &Path) -> Result<(), String> {
    let (w, h) = (width as usize, height as usize);
    if pixels.len() < w * h * 4 {
        return Err(format!("The page image is {} bytes, not {}", pixels.len(), w * h * 4));
    }
    let row = (w * 3).div_ceil(4) * 4;
    let size = 54 + row * h;
    let mut out = Vec::with_capacity(size);
    out.extend_from_slice(b"BM");
    out.extend_from_slice(&(size as u32).to_le_bytes());
    out.extend_from_slice(&[0; 4]);
    out.extend_from_slice(&54u32.to_le_bytes());
    out.extend_from_slice(&40u32.to_le_bytes());
    out.extend_from_slice(&(width as i32).to_le_bytes());
    out.extend_from_slice(&(height as i32).to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&24u16.to_le_bytes());
    out.extend_from_slice(&[0; 4]);
    out.extend_from_slice(&((row * h) as u32).to_le_bytes());
    out.extend_from_slice(&2835i32.to_le_bytes());
    out.extend_from_slice(&2835i32.to_le_bytes());
    out.extend_from_slice(&[0; 8]);
    // Rows bottom-up; a transparent pixel is white paper.
    for y in (0..h).rev() {
        let start = out.len();
        for x in 0..w {
            let p = &pixels[(y * w + x) * 4..][..4];
            let paper = 255 - p[3] as u16;
            for c in &p[..3] {
                out.push((*c as u16 + paper).min(255) as u8);
            }
        }
        out.resize(start + row, 0);
    }
    std::fs::write(path, out).map_err(|e| e.to_string())
}

/// The raster for a page of `points` (width, height): about 300 dots per inch, at most 3300
/// pixels on its long side and 32 MiB of pixels (the engine's tile budget).
pub fn raster(points: [f32; 2]) -> (u32, u32) {
    let [pw, ph] = [points[0].max(1.0), points[1].max(1.0)];
    let mut scale: f32 = 300.0 / 72.0;
    scale = scale.min(3300.0 / pw.max(ph));
    let budget = (32.0 * 1024.0 * 1024.0 / 4.0 / (pw * ph)).sqrt();
    scale = scale.min(budget * 0.99);
    (((pw * scale).round() as u32).max(1), ((ph * scale).round() as u32).max(1))
}
