//! Media import policies and content-addressed copies, shared by UI, clipper and CLI.
use crate::{
    Result, Source, Store, e,
    ingest::{Candidate, IngestRequest},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Seek, Write},
    path::Path,
};
use url::Url;
pub const MAX_IMAGE_BYTES: u64 = 100 * 1024 * 1024;
pub const MAX_VIDEO_BYTES: u64 = 8 * 1024 * 1024 * 1024;
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Playback {
    pub mode: String,
    pub url: String,
}
pub fn video_playback(raw: &str) -> Result<Playback> {
    let url = public_url(raw)?;
    let host = url.host_str().unwrap_or("");
    let youtube = matches!(
        host,
        "youtube.com" | "www.youtube.com" | "m.youtube.com" | "youtu.be"
    );
    let id = if host == "youtu.be" {
        url.path_segments()
            .and_then(|mut p| p.next())
            .map(str::to_string)
    } else if youtube && url.path() == "/watch" {
        url.query_pairs()
            .find(|(k, _)| k == "v")
            .map(|(_, v)| v.into_owned())
    } else if youtube {
        let parts: Vec<_> = url.path().split('/').collect();
        (parts.len() == 3 && matches!(parts[1], "embed" | "shorts" | "live"))
            .then(|| parts[2].to_string())
    } else {
        None
    };
    if let Some(id) = id.filter(|s| {
        s.len() == 11
            && s.bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
    }) {
        return Ok(Playback {
            mode: "embed".into(),
            url: format!("https://www.youtube-nocookie.com/embed/{id}"),
        });
    }
    if matches!(host, "vimeo.com" | "www.vimeo.com" | "player.vimeo.com") {
        let id = url
            .path_segments()
            .and_then(|p| p.filter(|s| !s.is_empty()).next_back())
            .unwrap_or("");
        if !id.is_empty() && id.len() <= 15 && id.bytes().all(|b| b.is_ascii_digit()) {
            return Ok(Playback {
                mode: "embed".into(),
                url: format!("https://player.vimeo.com/video/{id}"),
            });
        }
    }
    if !youtube
        && [".mp4", ".webm", ".mov", ".m4v"]
            .iter()
            .any(|ext| url.path().to_ascii_lowercase().ends_with(ext))
    {
        return Ok(Playback {
            mode: "video".into(),
            url: url.to_string(),
        });
    }
    Err("Use a local video, a direct video URL, YouTube or Vimeo".into())
}
pub fn public_url(raw: &str) -> Result<Url> {
    let url = Url::parse(raw).map_err(e)?;
    if !matches!(url.scheme(), "https" | "http")
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("Media URL must be HTTP(S), without credentials".into());
    }
    Ok(url)
}
pub(super) fn format(bytes: &[u8]) -> Option<(&'static str, &'static str, &'static str)> {
    let bytes = &bytes[..bytes.len().min(4096)];
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some(("image", "png", "image/png"))
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        Some(("image", "jpg", "image/jpeg"))
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some(("image", "gif", "image/gif"))
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        Some(("image", "webp", "image/webp"))
    } else if bytes.starts_with(b"II*\0") || bytes.starts_with(b"MM\0*") {
        Some(("image", "tiff", "image/tiff"))
    } else if bytes.starts_with(b"BM") {
        Some(("image", "bmp", "image/bmp"))
    } else if bytes.get(4..8) == Some(b"ftyp") {
        if bytes
            .get(8..12)
            .is_some_and(|b| matches!(b, b"avif" | b"avis"))
        {
            Some(("image", "avif", "image/avif"))
        } else if bytes
            .get(8..12)
            .is_some_and(|b| matches!(b, b"heic" | b"heix" | b"hevc" | b"hevx" | b"mif1" | b"msf1"))
        {
            Some(("image", "heic", "image/heic"))
        } else if bytes.get(8..12) == Some(b"qt  ") {
            Some(("video", "mov", "video/quicktime"))
        } else {
            Some(("video", "mp4", "video/mp4"))
        }
    } else if bytes.starts_with(b"\x1aE\xdf\xa3") {
        Some(("video", "webm", "video/webm"))
    } else {
        let text = String::from_utf8_lossy(bytes);
        let dom = crate::html_dom::Dom::parse(text.trim_start_matches('\u{feff}'));
        let first = dom.nodes[crate::html_dom::ROOT]
            .children
            .iter()
            .find(|&&id| !dom.nodes[id].tag.is_empty());
        first
            .filter(|&&id| dom.tag(id) == "svg")
            .map(|_| ("image", "svg", "image/svg+xml"))
    }
}
struct Temp(std::path::PathBuf);
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}
impl Store {
    /// Copy while hashing, then classify the actual copied bytes, never the extension.
    pub fn import_media_file(
        &self,
        path: &Path,
        title: Option<&str>,
        origin: Value,
    ) -> Result<Source> {
        let mut input = File::open(path).map_err(e)?;
        if !input.metadata().map_err(e)?.is_file() {
            return Err("Media path is not a file".into());
        }
        let directory = self.root().join("files").join("media");
        fs::create_dir_all(&directory).map_err(e)?;
        let temporary = Temp(directory.join(format!("{}.tmp", crate::new_id())));
        let mut output = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&temporary.0)
            .map_err(e)?;
        let mut prefix = [0; 4096];
        let read = input.read(&mut prefix).map_err(e)?;
        input.rewind().map_err(e)?;
        let (kind,ext,mime) = format(&prefix[..read]).ok_or("Unsupported media signature (PNG, JPEG, GIF, WebP, TIFF, AVIF, HEIC, BMP, SVG, MP4, MOV or WebM required)")?;
        let limit = if kind == "image" {
            MAX_IMAGE_BYTES
        } else {
            MAX_VIDEO_BYTES
        };
        if input.metadata().map_err(e)?.len() > limit {
            return Err("Media file exceeds size limit".into());
        }
        let mut hash = Sha256::new();
        let mut bytes = [0; 64 * 1024];
        let mut size = 0u64;
        loop {
            let n = input.read(&mut bytes).map_err(e)?;
            if n == 0 {
                break;
            }
            size += n as u64;
            if size > limit {
                return Err("Media file exceeds size limit".into());
            }
            hash.update(&bytes[..n]);
            output.write_all(&bytes[..n]).map_err(e)?;
        }
        output.sync_all().map_err(e)?;
        drop(output);
        let hash = format!("{:x}", hash.finalize());
        if let Some(existing) = self.source_by_hash(&hash)? {
            return Ok(existing);
        }
        let stored = directory.join(format!("{hash}.{ext}"));
        // Content-addressed destination; a concurrent identical import has identical bytes.
        fs::rename(&temporary.0, &stored).map_err(e)?;
        let title = title
            .filter(|s| !s.trim().is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| {
                path.file_stem()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into_owned()
            });
        let candidate: Candidate = serde_json::from_value(json!({"kind":kind,"itemType":if kind=="image" {"artwork"} else {"videoRecording"},"title":title})).map_err(e)?;
        let mut input = candidate.source_input(vec![]);
        input.index_status = Some("ready".into());
        input.fields.extend(json!({"filePath":stored.to_string_lossy(),"fileHash":hash,"fileSize":size,"mime":mime}).as_object().unwrap().clone());
        self.create_from_input(input, &candidate, &origin)
    }
    pub fn import_media_video_url(&self, url: &str, title: &str, origin: Value) -> Result<Source> {
        let playback = video_playback(url)?;
        let candidate = serde_json::from_value(json!({"kind":"video","itemType":"videoRecording","title":if title.trim().is_empty() {url} else {title},"url":url,"properties":{"mediaPlayback":playback}})).map_err(e)?;
        self.ingest(&IngestRequest {
            candidate,
            origin,
            ..Default::default()
        })?
        .source
        .ok_or_else(|| "Media import did not produce a source".into())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn identifies_additional_image_formats() {
        assert_eq!(
            format(b"<?xml version='1.0'?><svg xmlns='http://www.w3.org/2000/svg'><rect/></svg>")
                .unwrap()
                .2,
            "image/svg+xml"
        );
        assert!(format(b"<html><svg></svg></html>").is_none());
        assert_eq!(format(b"BMfixture").unwrap().0, "image");
        assert_eq!(format(b"\0\0\0\x18ftypheic").unwrap().0, "image");
        assert_eq!(format(b"\0\0\0\x18ftypavif").unwrap().2, "image/avif");
    }
    #[test]
    fn copies_classifies_and_deduplicates() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path().join("store")).unwrap();
        let input = dir.path().join("wrong.mp4");
        fs::write(&input, b"\x89PNG\r\n\x1a\nfixture").unwrap();
        let first = store
            .import_media_file(&input, Some("Image"), json!({"kind":"drop"}))
            .unwrap();
        assert_eq!(first.kind, "image");
        assert_eq!(first.field("mime"), Some("image/png"));
        fs::remove_file(&input).unwrap();
        assert_eq!(
            fs::read(first.file_path().unwrap()).unwrap(),
            b"\x89PNG\r\n\x1a\nfixture"
        );
        assert_eq!(
            store
                .import_media_file(&first.file_path().unwrap(), None, json!({}))
                .unwrap()
                .id,
            first.id
        );
        let origins = store.source_origins(&first.id).unwrap();
        assert_eq!(origins.records.len(), 1);
        assert_eq!(
            fs::read_dir(store.root().join("files/media"))
                .unwrap()
                .count(),
            1
        );
        let bad = dir.path().join("fake.png");
        fs::write(&bad, b"<script>bad</script>").unwrap();
        assert!(store.import_media_file(&bad, None, json!({})).is_err());
    }
    #[test]
    fn url_media_policy() {
        assert_eq!(
            video_playback("https://youtu.be/abcdefghijk?t=3")
                .unwrap()
                .url,
            "https://www.youtube-nocookie.com/embed/abcdefghijk"
        );
        assert_eq!(
            video_playback("https://vimeo.com/123456").unwrap().url,
            "https://player.vimeo.com/video/123456"
        );
        for bad in [
            "javascript:alert(1)",
            "https://youtube.com.evil.org/watch?v=abcdefghijk",
            "https://youtube.com/watch?v=bad",
            "https://user:pass@e.org/a.mp4",
        ] {
            assert!(video_playback(bad).is_err(), "{bad}");
        }
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let first = store
            .import_media_video_url(
                "https://youtu.be/abcdefghijk",
                "Video",
                json!({"kind":"url"}),
            )
            .unwrap();
        assert_eq!(
            store
                .import_media_video_url(
                    "https://youtu.be/abcdefghijk",
                    "Video",
                    json!({"kind":"paste"})
                )
                .unwrap()
                .id,
            first.id
        );
    }
}

pub fn is_media_file(path: &Path) -> Result<bool> {
    let mut file = File::open(path).map_err(e)?;
    let mut bytes = [0; 4096];
    let n = file.read(&mut bytes).map_err(e)?;
    Ok(format(&bytes[..n]).is_some())
}
pub fn url_kind(raw: &str) -> Result<&'static str> {
    let url = public_url(raw)?;
    let host = url.host_str().unwrap_or("");
    if matches!(
        host,
        "youtube.com"
            | "www.youtube.com"
            | "m.youtube.com"
            | "youtu.be"
            | "vimeo.com"
            | "www.vimeo.com"
            | "player.vimeo.com"
    ) || [".mp4", ".webm", ".mov", ".m4v"]
        .iter()
        .any(|e| url.path().to_ascii_lowercase().ends_with(e))
    {
        Ok("video")
    } else if [
        ".png", ".jpg", ".jpeg", ".gif", ".webp", ".tif", ".tiff", ".avif", ".svg", ".bmp", ".heic",
    ]
    .iter()
    .any(|e| url.path().to_ascii_lowercase().ends_with(e))
    {
        Ok("image")
    } else {
        Ok("web")
    }
}
