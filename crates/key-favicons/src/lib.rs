//! Site icons: decode one fetched favicon under fixed limits, rasterise SVG in Rust,
//! normalise to square PNGs at 128 and 64 px, and keep them in one content-addressed
//! store. Identical icons (the same pixels, however they arrived) are one file on disk.
//!
//! Nothing here fetches. Choosing which candidate to fetch is key-store's (`icons`),
//! fetching is the host's safe fetcher; this crate only turns bytes into stored PNGs.
use base64::Engine;
use image::{ImageFormat, ImageReader, Limits, RgbaImage, imageops::FilterType};
use sha2::{Digest, Sha256};
use std::{
    io::Cursor,
    path::{Path, PathBuf},
};

/// Largest raster icon accepted, as downloaded.
pub const MAX_RASTER_BYTES: usize = 1024 * 1024;
/// Largest SVG accepted. Icons are tiny; anything bigger is not an icon.
pub const MAX_SVG_BYTES: usize = 256 * 1024;
/// Largest decoded width or height (Substack serves 1024 px touch icons).
pub const MAX_DIMENSION: u32 = 1024;
/// Most SVG elements accepted (a rough count of tags).
const MAX_SVG_TAGS: usize = 20_000;
/// The stored sizes. 128 serves 2x displays up to 64 pt; 64 serves the 16–32 pt rows.
pub const LARGE: u32 = 128;
pub const SMALL: u32 = 64;

/// How an icon reads against a background, so the UI can put a subtle tile behind
/// icons that would vanish: a dark glyph on transparent in dark mode, a light one in light.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tone {
    /// Mostly opaque, or mid-tone: legible on either background.
    Plain,
    /// Dark marks on transparency.
    Dark,
    /// Light marks on transparency.
    Light,
}
impl Tone {
    pub fn as_str(self) -> &'static str {
        match self {
            Tone::Plain => "plain",
            Tone::Dark => "dark",
            Tone::Light => "light",
        }
    }
    pub fn parse(value: &str) -> Tone {
        match value {
            "dark" => Tone::Dark,
            "light" => Tone::Light,
            _ => Tone::Plain,
        }
    }
}

/// One normalised icon. `hash` is the SHA-256 of `large`, the 128 px PNG.
#[derive(Clone, Debug)]
pub struct Icon {
    pub hash: String,
    pub tone: Tone,
    pub large: Vec<u8>,
    pub small: Vec<u8>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Kind {
    Svg,
    Raster(ImageFormat),
}

fn sniff(bytes: &[u8], mime: Option<&str>) -> Result<Kind, String> {
    let head = &bytes[..bytes.len().min(512)];
    if head.starts_with(&[0x1f, 0x8b]) {
        // svgz and gzip-wrapped anything: a decompression bomb waiting to happen.
        return Err("Compressed icons are not accepted".into());
    }
    if let Ok(format) = image::guess_format(bytes) {
        return match format {
            ImageFormat::Png | ImageFormat::Ico | ImageFormat::Gif | ImageFormat::Jpeg | ImageFormat::WebP | ImageFormat::Bmp => Ok(Kind::Raster(format)),
            _ => Err("Unsupported icon format".into()),
        };
    }
    let text = String::from_utf8_lossy(head).to_ascii_lowercase();
    let svg_mime = mime.is_some_and(|m| m.trim().to_ascii_lowercase().starts_with("image/svg+xml"));
    if text.contains("<svg") || (svg_mime && text.trim_start().starts_with('<')) {
        return Ok(Kind::Svg);
    }
    Err("Not an icon image".into())
}

/// Decodes, rasterises and normalises one icon. Refuses anything over the limits, any
/// compressed or entity-bearing SVG, and blank images.
pub fn normalise(bytes: &[u8], mime: Option<&str>) -> Result<Icon, String> {
    if bytes.is_empty() {
        return Err("Empty icon".into());
    }
    let image = match sniff(bytes, mime)? {
        Kind::Svg => rasterise_svg(bytes)?,
        Kind::Raster(format) => decode_raster(bytes, format)?,
    };
    if image.pixels().all(|p| p[3] < 8) {
        return Err("The icon is blank".into());
    }
    let large = fit(&image, LARGE);
    let small = fit(&image, SMALL);
    let tone = tone(&large);
    let large = encode(&large)?;
    let small = encode(&small)?;
    let hash = Sha256::digest(&large).iter().map(|b| format!("{b:02x}")).collect();
    Ok(Icon { hash, tone, large, small })
}

fn decode_raster(bytes: &[u8], format: ImageFormat) -> Result<RgbaImage, String> {
    if bytes.len() > MAX_RASTER_BYTES {
        return Err("The icon exceeds 1 MiB".into());
    }
    let mut reader = ImageReader::with_format(Cursor::new(bytes), format);
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_DIMENSION);
    limits.max_image_height = Some(MAX_DIMENSION);
    limits.max_alloc = Some(32 * 1024 * 1024);
    reader.limits(limits);
    // Animated GIFs and WebPs decode their first frame only.
    let image = reader.decode().map_err(|e| format!("Unreadable icon: {e}"))?;
    if image.width() == 0 || image.height() == 0 {
        return Err("The icon has no pixels".into());
    }
    Ok(image.to_rgba8())
}

fn rasterise_svg(bytes: &[u8]) -> Result<RgbaImage, String> {
    use resvg::{tiny_skia, usvg};
    if bytes.len() > MAX_SVG_BYTES {
        return Err("The SVG icon exceeds 256 KiB".into());
    }
    let text = std::str::from_utf8(bytes).map_err(|_| "The SVG icon is not UTF-8")?;
    let lower = text.to_ascii_lowercase();
    // Entities are the billion-laughs vector; no favicon needs them.
    if lower.contains("<!entity") {
        return Err("SVG entities are not accepted".into());
    }
    if text.matches('<').count() > MAX_SVG_TAGS {
        return Err("The SVG icon is too complex".into());
    }
    let mut options = usvg::Options::default();
    // Never read files or decode nested images: an icon is vector paths.
    options.resources_dir = None;
    options.image_href_resolver = usvg::ImageHrefResolver { resolve_data: Box::new(|_, _, _| None), resolve_string: Box::new(|_, _| None) };
    let tree = usvg::Tree::from_data(bytes, &options).map_err(|e| format!("Unreadable SVG icon: {e}"))?;
    let size = tree.size();
    let (w, h) = (size.width(), size.height());
    if !(w.is_finite() && h.is_finite()) || w <= 0.0 || h <= 0.0 {
        return Err("The SVG icon has no size".into());
    }
    // Render straight at the large size, keeping the aspect ratio.
    let scale = LARGE as f32 / w.max(h);
    let (pw, ph) = (((w * scale).round() as u32).clamp(1, LARGE), ((h * scale).round() as u32).clamp(1, LARGE));
    let mut pixmap = tiny_skia::Pixmap::new(pw, ph).ok_or("SVG canvas failed")?;
    resvg::render(&tree, tiny_skia::Transform::from_scale(scale, scale), &mut pixmap.as_mut());
    let mut image = RgbaImage::new(pw, ph);
    for (out, pixel) in image.pixels_mut().zip(pixmap.pixels()) {
        let c = pixel.demultiply();
        *out = image::Rgba([c.red(), c.green(), c.blue(), c.alpha()]);
    }
    Ok(image)
}

/// Fits the image into a transparent square of `size`, centred, aspect kept.
fn fit(image: &RgbaImage, size: u32) -> RgbaImage {
    let (w, h) = image.dimensions();
    let scale = size as f32 / w.max(h) as f32;
    let (nw, nh) = (((w as f32 * scale).round() as u32).clamp(1, size), ((h as f32 * scale).round() as u32).clamp(1, size));
    let resized = if (nw, nh) == (w, h) {
        image.clone()
    } else {
        // Lanczos rings when enlarging a 16 px favicon; Catmull-Rom stays clean.
        image::imageops::resize(image, nw, nh, if scale > 1.0 { FilterType::CatmullRom } else { FilterType::Lanczos3 })
    };
    let mut square = RgbaImage::new(size, size);
    image::imageops::overlay(&mut square, &resized, ((size - nw) / 2) as i64, ((size - nh) / 2) as i64);
    square
}

fn encode(image: &RgbaImage) -> Result<Vec<u8>, String> {
    let mut out = Cursor::new(Vec::new());
    image.write_to(&mut out, ImageFormat::Png).map_err(|e| e.to_string())?;
    Ok(out.into_inner())
}

fn tone(image: &RgbaImage) -> Tone {
    let total = image.pixels().len() as f64;
    let (mut clear, mut weight, mut light) = (0.0, 0.0, 0.0);
    for p in image.pixels() {
        let a = p[3] as f64 / 255.0;
        if a < 0.06 {
            clear += 1.0;
            continue;
        }
        let l = (0.2126 * p[0] as f64 + 0.7152 * p[1] as f64 + 0.0722 * p[2] as f64) / 255.0;
        weight += a;
        light += a * l;
    }
    // A filled square (most touch icons) carries its own background.
    if clear / total < 0.12 || weight == 0.0 {
        return Tone::Plain;
    }
    match light / weight {
        l if l < 0.25 => Tone::Dark,
        l if l > 0.8 => Tone::Light,
        _ => Tone::Plain,
    }
}

/// `data:image/...;base64,` URLs, as browsers report a tab's icon. Bounded like a fetch.
pub fn decode_data_url(url: &str) -> Option<(String, Vec<u8>)> {
    let rest = url.strip_prefix("data:")?;
    let (meta, data) = rest.split_once(',')?;
    let mime = meta.split(';').next()?.trim().to_ascii_lowercase();
    if !mime.starts_with("image/") || data.len() > MAX_RASTER_BYTES * 4 / 3 + 4 {
        return None;
    }
    let bytes = if meta.split(';').any(|p| p.eq_ignore_ascii_case("base64")) {
        base64::engine::general_purpose::STANDARD.decode(data.trim()).ok()?
    } else {
        percent_decode(data)?
    };
    (!bytes.is_empty() && bytes.len() <= MAX_RASTER_BYTES).then_some((mime, bytes))
}

fn percent_decode(text: &str) -> Option<Vec<u8>> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = std::str::from_utf8(bytes.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    Some(out)
}

/// A stored icon's name: 64 lowercase hex digits.
pub fn valid_hash(hash: &str) -> bool {
    hash.len() == 64 && hash.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// What a sweep of the store did.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Sweep {
    /// Icon files looked at (two per icon).
    pub files: usize,
    /// Files removed: unused icons and half-written ones.
    pub removed_files: usize,
    pub freed_bytes: u64,
}

/// The shared icon store: `<dir>/<first two hex>/<hash>.png` (128 px) and `<hash>-64.png`.
/// Files are written once, atomically, and never change, so readers may cache them forever.
#[derive(Clone, Debug)]
pub struct IconStore {
    dir: PathBuf,
}
impl IconStore {
    pub fn new(dir: impl Into<PathBuf>) -> Self {
        Self { dir: dir.into() }
    }
    /// `KEY_ICON_DIR` (the app's shared store), else `fallback`.
    pub fn from_env(fallback: &Path) -> Self {
        Self::new(std::env::var_os("KEY_ICON_DIR").map(PathBuf::from).unwrap_or_else(|| fallback.to_path_buf()))
    }
    pub fn dir(&self) -> &Path {
        &self.dir
    }
    /// The file for `hash` at `size` (64 or 128), whether or not it exists.
    pub fn path(&self, hash: &str, size: u32) -> Option<PathBuf> {
        if !valid_hash(hash) {
            return None;
        }
        let name = if size <= SMALL { format!("{hash}-64.png") } else { format!("{hash}.png") };
        Some(self.dir.join(&hash[..2]).join(name))
    }
    pub fn contains(&self, hash: &str) -> bool {
        self.path(hash, LARGE).is_some_and(|p| p.is_file()) && self.path(hash, SMALL).is_some_and(|p| p.is_file())
    }
    /// Stores both sizes unless this icon is already there. Returns whether it wrote.
    pub fn put(&self, icon: &Icon) -> Result<bool, String> {
        if self.contains(&icon.hash) {
            return Ok(false);
        }
        for (size, bytes) in [(LARGE, &icon.large), (SMALL, &icon.small)] {
            let path = self.path(&icon.hash, size).ok_or("Invalid icon hash")?;
            let parent = path.parent().ok_or("Invalid icon path")?;
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            let temp = parent.join(format!(".{}.{}.tmp", icon.hash, std::process::id()));
            std::fs::write(&temp, bytes).map_err(|e| e.to_string())?;
            std::fs::rename(&temp, &path).map_err(|e| {
                let _ = std::fs::remove_file(&temp);
                e.to_string()
            })?;
        }
        Ok(true)
    }
    /// Marks an icon as still in use: both files' modification time becomes now, so a sweep
    /// keeps it. Every workspace shares the store and marks only its own icons.
    pub fn touch(&self, hash: &str) -> bool {
        let now = std::time::SystemTime::now();
        [LARGE, SMALL].into_iter().all(|size| {
            self.path(hash, size)
                .and_then(|p| std::fs::OpenOptions::new().append(true).open(p).ok())
                .is_some_and(|f| f.set_modified(now).is_ok())
        })
    }

    /// Clears out the store. `in_use` (the caller's own icons) are marked as used; any other
    /// icon not marked by any workspace for `unused_for` is removed (another workspace that
    /// still shows it fetches it again), with the half-written files of a crashed write and
    /// empty folders. An icon written moments ago is never old enough to go.
    pub fn sweep(&self, in_use: &std::collections::HashSet<String>, unused_for: std::time::Duration) -> Sweep {
        let mut report = Sweep::default();
        let now = std::time::SystemTime::now();
        let age = |meta: &std::fs::Metadata| meta.modified().ok().and_then(|m| now.duration_since(m).ok()).unwrap_or_default();
        let Ok(folders) = std::fs::read_dir(&self.dir) else { return report };
        for folder in folders.flatten() {
            let path = folder.path();
            let name = folder.file_name().to_string_lossy().into_owned();
            if !(path.is_dir() && name.len() == 2 && name.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))) {
                continue;
            }
            let Ok(files) = std::fs::read_dir(&path) else { continue };
            for file in files.flatten() {
                let file_name = file.file_name().to_string_lossy().into_owned();
                let Ok(meta) = file.metadata() else { continue };
                if !meta.is_file() {
                    continue;
                }
                // A temp file left by a write that never finished.
                if file_name.starts_with('.') && file_name.ends_with(".tmp") {
                    if age(&meta) > std::time::Duration::from_secs(3600) && std::fs::remove_file(file.path()).is_ok() {
                        report.removed_files += 1;
                        report.freed_bytes += meta.len();
                    }
                    continue;
                }
                let Some(hash) = file_name.strip_suffix("-64.png").or_else(|| file_name.strip_suffix(".png")) else { continue };
                if !valid_hash(hash) || !hash.starts_with(&name) {
                    continue;
                }
                report.files += 1;
                if in_use.contains(hash) {
                    // Marked about once a day at most: each sweep, not each look.
                    if age(&meta) > std::time::Duration::from_secs(24 * 3600) {
                        let _ = std::fs::OpenOptions::new().append(true).open(file.path()).and_then(|f| f.set_modified(now));
                    }
                    continue;
                }
                if age(&meta) > unused_for && std::fs::remove_file(file.path()).is_ok() {
                    report.removed_files += 1;
                    report.freed_bytes += meta.len();
                }
            }
            let _ = std::fs::remove_dir(&path); // only when empty
        }
        report
    }

    /// The small PNG as a `data:` URL, for surfaces that cannot reach Key's protocol
    /// (the browser extension's panel).
    pub fn data_url(&self, hash: &str) -> Option<String> {
        let bytes = std::fs::read(self.path(hash, SMALL)?).ok()?;
        Some(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
    }
}

#[cfg(test)]
mod tests;
