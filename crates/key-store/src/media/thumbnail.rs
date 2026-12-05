//! A hosted video's picture, saved once so the library can show it without the network:
//! YouTube's fixed still, else the page's own preview image (og:image, JSON-LD). The file is
//! content-addressed under `files/media/thumbs/`; the source records it as
//! `properties.mediaThumbnail` ({file, mime, from, at}), or that none could be had ({failedAt})
//! so a missing picture is retried only after a day. Local video files need none: Quick Look
//! draws them.
use super::import::{format, public_url, video_playback};
use crate::{Result, Source, Store, e, now_ms};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use std::{fs, path::PathBuf};

pub const MAX_THUMBNAIL_BYTES: usize = 8 * 1024 * 1024;
const RETRY_MS: i64 = 24 * 60 * 60 * 1000;

/// What a video source's picture needs now.
#[derive(Debug, PartialEq)]
pub enum Need {
    /// Saved: the file.
    Saved(PathBuf),
    /// Fetch this address (it is the picture).
    Image(String),
    /// Fetch the video's page and take its preview image.
    Page(String),
    /// None to be had (a local file, not a video, or tried lately).
    Nothing,
}

/// YouTube's still for an embed address, which never needs the page.
pub fn youtube_still(embed: &str) -> Option<String> {
    let id = embed.strip_prefix("https://www.youtube-nocookie.com/embed/")?;
    (id.len() == 11 && id.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-')))
        .then(|| format!("https://i.ytimg.com/vi/{id}/hqdefault.jpg"))
}

/// The preview image a page's metadata gave the source.
fn page_image(source: &Source) -> Option<String> {
    let url = source.properties.get("mediaMetadata")?.get("thumbnailUrl")?.as_str()?;
    public_url(url).ok().map(|u| u.to_string())
}

impl Store {
    fn thumbs_dir(&self) -> PathBuf {
        self.root().join("files").join("media").join("thumbs")
    }

    /// What `id`'s picture needs; `force` ignores a recent failure.
    pub fn media_thumbnail_need(&self, id: &str, force: bool) -> Result<Need> {
        let source = self.source(id)?.ok_or("Source not found")?;
        if source.kind != "video" || source.file_path().is_some() {
            return Ok(Need::Nothing);
        }
        let saved = source.properties.get("mediaThumbnail");
        if let Some(file) = saved.and_then(|t| t.get("file")).and_then(Value::as_str) {
            let path = self.thumbs_dir().join(file);
            if valid_name(file) && path.is_file() {
                return Ok(Need::Saved(path));
            }
        }
        let failed = saved.and_then(|t| t.get("failedAt")).and_then(Value::as_i64);
        if !force && failed.is_some_and(|at| now_ms() - at < RETRY_MS) {
            return Ok(Need::Nothing);
        }
        let Some(url) = source.field("url").map(str::to_string) else { return Ok(Need::Nothing) };
        if let Some(still) = video_playback(&url).ok().and_then(|p| youtube_still(&p.url)) {
            return Ok(Need::Image(still));
        }
        if let Some(image) = page_image(&source) {
            return Ok(Need::Image(image));
        }
        Ok(if public_url(&url).is_ok() { Need::Page(url) } else { Need::Nothing })
    }

    /// Keep `bytes` as `id`'s picture: an image by its signature (not SVG), at most 8 MiB.
    pub fn save_media_thumbnail(&self, id: &str, bytes: &[u8], from: &str) -> Result<PathBuf> {
        if bytes.len() > MAX_THUMBNAIL_BYTES {
            return Err("Thumbnail exceeds 8 MiB".into());
        }
        let (kind, ext, mime) = format(bytes).ok_or("Thumbnail is not an image")?;
        if kind != "image" || ext == "svg" {
            return Err("Thumbnail is not a raster image".into());
        }
        let dir = self.thumbs_dir();
        fs::create_dir_all(&dir).map_err(e)?;
        let name = format!("{:x}.{ext}", Sha256::digest(bytes));
        let path = dir.join(&name);
        if !path.is_file() {
            let temporary = dir.join(format!("{}.tmp", crate::new_id()));
            fs::write(&temporary, bytes).map_err(e)?;
            fs::rename(&temporary, &path).map_err(|err| {
                let _ = fs::remove_file(&temporary);
                e(err)
            })?;
        }
        self.set_thumbnail(id, json!({"file": name, "mime": mime, "from": from, "at": now_ms()}))?;
        Ok(path)
    }

    /// Record that no picture could be had now.
    pub fn media_thumbnail_failed(&self, id: &str) -> Result<()> {
        self.set_thumbnail(id, json!({"failedAt": now_ms()}))
    }

    fn set_thumbnail(&self, id: &str, value: Value) -> Result<()> {
        let mut properties = Map::new();
        properties.insert("mediaThumbnail".into(), value);
        let mut patch = Map::new();
        patch.insert("properties".into(), Value::Object(properties));
        self.update_source(id, &patch).map(|_| ())
    }
}

fn valid_name(name: &str) -> bool {
    name.split_once('.').is_some_and(|(hash, ext)| hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_hexdigit()) && (2..=5).contains(&ext.len()) && ext.bytes().all(|b| b.is_ascii_alphanumeric()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn youtube_still_from_embed() {
        assert_eq!(youtube_still("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ").as_deref(), Some("https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg"));
        assert_eq!(youtube_still("https://player.vimeo.com/video/1"), None);
    }

    #[test]
    fn needs_saves_and_backs_off() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path().join("store")).unwrap();
        let yt = store.import_media_video_url("https://www.youtube.com/watch?v=dQw4w9WgXcQ", "Clip", json!({})).unwrap();
        assert_eq!(store.media_thumbnail_need(&yt.id, false).unwrap(), Need::Image("https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg".into()));
        assert!(store.save_media_thumbnail(&yt.id, b"<svg xmlns='http://www.w3.org/2000/svg'/>", "x").is_err());
        let path = store.save_media_thumbnail(&yt.id, b"\xff\xd8\xff\xe0fixture", "https://i.ytimg.com/x.jpg").unwrap();
        assert_eq!(store.media_thumbnail_need(&yt.id, false).unwrap(), Need::Saved(path));
        assert_eq!(store.source(&yt.id).unwrap().unwrap().properties["mediaThumbnail"]["mime"], "image/jpeg");

        let vimeo = store.import_media_video_url("https://vimeo.com/76979871", "Vimeo", json!({})).unwrap();
        assert_eq!(store.media_thumbnail_need(&vimeo.id, false).unwrap(), Need::Page("https://vimeo.com/76979871".into()));
        store.media_thumbnail_failed(&vimeo.id).unwrap();
        assert_eq!(store.media_thumbnail_need(&vimeo.id, false).unwrap(), Need::Nothing);
        assert_eq!(store.media_thumbnail_need(&vimeo.id, true).unwrap(), Need::Page("https://vimeo.com/76979871".into()));
    }
}
