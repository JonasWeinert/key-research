use super::*;
use image::{Rgba, codecs::ico::IcoEncoder, ImageEncoder};

fn png(w: u32, h: u32, f: impl Fn(u32, u32) -> [u8; 4]) -> Vec<u8> {
    let image = RgbaImage::from_fn(w, h, |x, y| Rgba(f(x, y)));
    encode(&image).unwrap()
}
fn ico(w: u32, h: u32, f: impl Fn(u32, u32) -> [u8; 4]) -> Vec<u8> {
    let image = RgbaImage::from_fn(w, h, |x, y| Rgba(f(x, y)));
    let mut out = Vec::new();
    IcoEncoder::new(&mut out).write_image(image.as_raw(), w, h, image::ExtendedColorType::Rgba8).unwrap();
    out
}
const MARK: fn(u32, u32) -> [u8; 4] = |x, y| if (x / 4 + y / 4) % 2 == 0 { [200, 30, 40, 255] } else { [20, 90, 200, 255] };

#[test]
fn normalises_every_format_to_two_square_pngs() {
    let svg = br##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10"><rect width="20" height="10" fill="#c00"/></svg>"##;
    for (bytes, mime) in [(png(32, 32, MARK), None), (ico(48, 48, MARK), Some("image/x-icon")), (svg.to_vec(), Some("image/svg+xml"))] {
        let icon = normalise(&bytes, mime).unwrap();
        for (data, size) in [(&icon.large, LARGE), (&icon.small, SMALL)] {
            let decoded = image::load_from_memory(data).unwrap();
            assert_eq!((decoded.width(), decoded.height()), (size, size));
        }
        assert!(valid_hash(&icon.hash));
    }
    // A wide SVG is centred with transparent bands, not stretched.
    let wide = normalise(svg, Some("image/svg+xml")).unwrap();
    let decoded = image::load_from_memory(&wide.large).unwrap().to_rgba8();
    assert_eq!(decoded.get_pixel(64, 0)[3], 0);
    assert_eq!(decoded.get_pixel(64, 64)[3], 255);
}

#[test]
fn identical_icons_from_two_sites_are_one_file() {
    let dir = tempfile::tempdir().unwrap();
    let store = IconStore::new(dir.path());
    // The same mark served as PNG by one site and as ICO by another normalises identically.
    let a = normalise(&png(32, 32, MARK), Some("image/png")).unwrap();
    let b = normalise(&ico(32, 32, MARK), Some("image/vnd.microsoft.icon")).unwrap();
    assert_eq!(a.hash, b.hash);
    assert!(store.put(&a).unwrap());
    assert!(!store.put(&b).unwrap());
    let files: Vec<_> = walk(dir.path());
    assert_eq!(files.len(), 2, "{files:?}");
    assert!(store.contains(&a.hash));
    assert!(store.data_url(&a.hash).unwrap().starts_with("data:image/png;base64,"));
    // A different icon is a different file pair.
    let c = normalise(&png(32, 32, |_, _| [0, 0, 0, 255]), None).unwrap();
    assert_ne!(c.hash, a.hash);
    store.put(&c).unwrap();
    assert_eq!(walk(dir.path()).len(), 4);
}
fn walk(dir: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    for entry in std::fs::read_dir(dir).unwrap().flatten() {
        if entry.path().is_dir() {
            out.extend(walk(&entry.path()));
        } else {
            out.push(entry.path());
        }
    }
    out
}

#[test]
fn bounds_refuse_oversized_and_blank_icons() {
    assert!(normalise(&png(MAX_DIMENSION + 1, 1, MARK), None).is_err());
    assert!(normalise(&png(16, 16, |_, _| [0, 0, 0, 0]), None).is_err());
    assert!(normalise(&vec![0x89; MAX_RASTER_BYTES + 1], None).is_err());
    let mut big = b"<svg xmlns='http://www.w3.org/2000/svg'>".to_vec();
    big.extend(std::iter::repeat_n(b' ', MAX_SVG_BYTES));
    big.extend(b"<rect width='1' height='1'/></svg>");
    assert!(normalise(&big, Some("image/svg+xml")).is_err());
    assert!(normalise(b"<html><body>Not found</body></html>", Some("text/html")).is_err());
    assert!(normalise(&[], None).is_err());
}

#[test]
fn hostile_svgs_and_icos_are_refused_or_inert() {
    let laughs = br#"<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">]><svg xmlns="http://www.w3.org/2000/svg"><text>&b;</text></svg>"#;
    assert!(normalise(laughs, Some("image/svg+xml")).is_err());
    assert!(normalise(&[0x1f, 0x8b, 8, 0, 0, 0, 0, 0], Some("image/svg+xml")).is_err());
    // External and local references are never followed: only the inline rect renders.
    let referencing = br##"<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10"><image href="file:///etc/passwd" width="10" height="10"/><image xlink:href="https://evil.test/x.png" width="10" height="10"/><script>alert(1)</script><rect x="4" y="4" width="2" height="2" fill="#000"/></svg>"##;
    let icon = normalise(referencing, Some("image/svg+xml")).unwrap();
    let decoded = image::load_from_memory(&icon.large).unwrap().to_rgba8();
    assert_eq!(decoded.get_pixel(5, 5)[3], 0);
    assert_eq!(decoded.get_pixel(64, 64)[3], 255);
    // A self-referencing <use> does not hang.
    let cycle = br##"<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10"><g id="g"><use xlink:href="#g"/></g><rect width="10" height="10"/></svg>"##;
    let _ = normalise(cycle, Some("image/svg+xml"));
    // An ICO whose header claims an image larger than the limit is refused.
    let mut header = vec![0, 0, 1, 0, 1, 0];
    header.extend([0, 0, 0, 0, 1, 0, 32, 0]);
    header.extend((1u32 << 30).to_le_bytes());
    header.extend(22u32.to_le_bytes());
    let mut huge = png(2, 2, MARK);
    huge[16..20].copy_from_slice(&5000u32.to_be_bytes());
    huge[20..24].copy_from_slice(&5000u32.to_be_bytes());
    header.extend(huge);
    assert!(normalise(&header, Some("image/x-icon")).is_err());
    // Truncated and garbage bytes fail cleanly.
    let truncated = &ico(32, 32, MARK)[..40];
    assert!(normalise(truncated, Some("image/x-icon")).is_err());
}

#[test]
fn tone_marks_glyphs_that_need_a_tile() {
    let ring = |c: [u8; 3]| move |x: u32, y: u32| {
        let (dx, dy) = (x as i32 - 16, y as i32 - 16);
        if (64..196).contains(&(dx * dx + dy * dy)) { [c[0], c[1], c[2], 255] } else { [0, 0, 0, 0] }
    };
    assert_eq!(normalise(&png(32, 32, ring([10, 10, 10])), None).unwrap().tone, Tone::Dark);
    assert_eq!(normalise(&png(32, 32, ring([250, 250, 250])), None).unwrap().tone, Tone::Light);
    assert_eq!(normalise(&png(32, 32, ring([220, 40, 40])), None).unwrap().tone, Tone::Plain);
    assert_eq!(normalise(&png(32, 32, |_, _| [0, 0, 0, 255]), None).unwrap().tone, Tone::Plain);
}

#[test]
fn data_urls_decode_within_bounds() {
    let bytes = png(16, 16, MARK);
    let url = format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(&bytes));
    assert_eq!(decode_data_url(&url).unwrap(), ("image/png".into(), bytes));
    let svg = "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%3E%3C/svg%3E";
    assert!(decode_data_url(svg).unwrap().1.starts_with(b"<svg"));
    assert!(decode_data_url("data:text/html;base64,PGh0bWw+").is_none());
    assert!(decode_data_url(&format!("data:image/png;base64,{}", "A".repeat(MAX_RASTER_BYTES * 2))).is_none());
}

#[test]
fn store_paths_reject_anything_but_a_hash() {
    let store = IconStore::new("/icons");
    assert!(store.path("../../etc/passwd", 64).is_none());
    assert!(store.path(&"A".repeat(64), 64).is_none());
    let hash = "ab".repeat(32);
    assert_eq!(store.path(&hash, 64).unwrap(), Path::new("/icons/ab").join(format!("{hash}-64.png")));
    assert_eq!(store.path(&hash, 128).unwrap(), Path::new("/icons/ab").join(format!("{hash}.png")));
}

#[test]
fn a_sweep_removes_only_icons_unused_for_long_and_marks_the_rest() {
    use std::collections::HashSet;
    use std::time::{Duration, SystemTime};
    let dir = tempfile::tempdir().unwrap();
    let store = IconStore::new(dir.path());
    let icon = |c: u8| normalise(&png(16, 16, move |_, _| [c, 40, 90, 255]), None).unwrap();
    let (used, old, fresh) = (icon(10), icon(120), icon(220));
    for i in [&used, &old, &fresh] {
        store.put(i).unwrap();
    }
    let long_ago = SystemTime::now() - Duration::from_secs(400 * 24 * 3600);
    let age = |hash: &str, when: SystemTime| {
        for size in [LARGE, SMALL] {
            std::fs::OpenOptions::new().append(true).open(store.path(hash, size).unwrap()).unwrap().set_modified(when).unwrap();
        }
    };
    age(&used.hash, long_ago);
    age(&old.hash, long_ago);
    // A temp file from a write that crashed long ago.
    let temp = store.path(&old.hash, LARGE).unwrap().parent().unwrap().join(format!(".{}.1.tmp", old.hash));
    std::fs::write(&temp, b"x").unwrap();
    std::fs::OpenOptions::new().append(true).open(&temp).unwrap().set_modified(long_ago).unwrap();
    // Junk that is not the store's is left alone.
    std::fs::write(dir.path().join("README"), b"x").unwrap();

    let in_use: HashSet<String> = [used.hash.clone()].into();
    let report = store.sweep(&in_use, Duration::from_secs(180 * 24 * 3600));
    assert_eq!(report.files, 6);
    assert_eq!(report.removed_files, 3, "the old icon's two files and the temp file");
    assert!(report.freed_bytes > 0);
    assert!(store.contains(&used.hash), "in use");
    assert!(store.contains(&fresh.hash), "unused, but not for long: another workspace may show it");
    assert!(!store.contains(&old.hash));
    assert!(!temp.exists());
    assert!(dir.path().join("README").exists());
    // The icon in use was marked: a later sweep from a workspace that does not use it keeps it.
    let modified = std::fs::metadata(store.path(&used.hash, SMALL).unwrap()).unwrap().modified().unwrap();
    assert!(SystemTime::now().duration_since(modified).unwrap() < Duration::from_secs(3600));
    assert_eq!(store.sweep(&HashSet::new(), Duration::from_secs(180 * 24 * 3600)).removed_files, 0);
    // Removing the last icon of a folder removes the folder.
    assert!(!store.path(&old.hash, LARGE).unwrap().parent().unwrap().exists() || old.hash[..2] == used.hash[..2] || old.hash[..2] == fresh.hash[..2]);
    // touch marks an icon by hand; a missing one is not marked.
    age(&fresh.hash, long_ago);
    assert!(store.touch(&fresh.hash));
    assert!(!store.touch(&old.hash));
    assert_eq!(store.sweep(&HashSet::new(), Duration::from_secs(180 * 24 * 3600)).removed_files, 0);
}
