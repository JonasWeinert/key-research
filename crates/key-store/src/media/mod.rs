//! Ordinary sources with typed anchors and media properties; no parallel library.
pub mod anchors;
pub mod captions;
pub mod import;
pub mod web_import;

use crate::{Result, Store, e, now_ms};
use anchors::Anchor;
use captions::Cue;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct Media {
    pub duration: Option<f64>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub rotation: u16,
    pub captions: Vec<Cue>,
    /// Where the captions came from, when they were taken from the video's page.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub transcript: Option<Transcript>,
}
/// Where a video's captions came from: the track's language, whether the platform generated
/// it (speech recognition) or a person wrote it, and the page and format it was read from.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct Transcript {
    /// BCP 47 language of the track ("en", "pt-BR"), when the page says.
    pub language: Option<String>,
    /// The track's name as the page shows it ("English (auto-generated)").
    pub label: Option<String>,
    pub auto_generated: bool,
    /// youtube | vimeo | ted | html5
    pub provider: String,
    /// The page the captions were read from.
    pub url: Option<String>,
    /// The format the captions came in (captions::Format).
    pub format: String,
    /// How they were reached: "track" (the caption file), "panel" (the page's transcript).
    pub via: String,
    pub captured_at: i64,
}
impl Transcript {
    fn validate(&self) -> Result<()> {
        let short = |v: &Option<String>, max: usize| v.as_ref().is_some_and(|s| s.chars().count() > max);
        if short(&self.language, 40) || short(&self.label, 200) || short(&self.url, 4000) || self.provider.len() > 40 || self.format.len() > 40 || self.via.len() > 40 {
            return Err("Transcript details exceed their limits".into());
        }
        if self.language.as_ref().is_some_and(|l| !l.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')) {
            return Err("Invalid transcript language".into());
        }
        if self.url.as_ref().is_some_and(|u| !(u.starts_with("https://") || u.starts_with("http://"))) {
            return Err("A transcript's page must be an http(s) address".into());
        }
        Ok(())
    }
}
impl Media {
    pub fn validate(&self, kind: &str) -> Result<()> {
        if !matches!(kind, "image" | "video" | "audio") {
            return Err("Source is not image, video or audio".into());
        }
        if self.duration.is_some_and(|d| !d.is_finite() || d <= 0.0)
            || self.width == Some(0)
            || self.height == Some(0)
            || ![0, 90, 180, 270].contains(&self.rotation)
        {
            return Err("Invalid media duration, dimensions or rotation".into());
        }
        if self.captions.len() > captions::MAX_CUES
            || serde_json::to_vec(&self.captions).map_err(e)?.len() > captions::MAX_CAPTION_BYTES
        {
            return Err("Transcript is too large".into());
        }
        if let Some(transcript) = &self.transcript {
            transcript.validate()?;
        }
        let mut prev = 0.0;
        for cue in &self.captions {
            cue.validate()?;
            if cue.start < prev || self.duration.is_some_and(|d| cue.end > d) || kind == "image" {
                return Err("Transcript is unordered or outside media duration".into());
            }
            prev = cue.start;
        }
        Ok(())
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MediaAnnotation {
    pub id: String,
    pub document_id: String,
    pub anchor: Anchor,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub comment: Option<String>,
    pub color: String,
    pub created_at: i64,
    pub updated_at: i64,
}
impl MediaAnnotation {
    fn validate(&self, source: &crate::Source, media: &Media) -> Result<()> {
        self.anchor.validate()?;
        if self.id.trim().is_empty()
            || self.id.len() > 200
            || self.document_id != source.id
            || self.text.len() > 64 * 1024
            || self.comment.as_ref().is_some_and(|s| s.len() > 64 * 1024)
        {
            return Err("Invalid annotation id, source or text length".into());
        }
        match self.anchor {
            Anchor::Time { start, end } if matches!(source.kind.as_str(), "video" | "audio") => {
                if media.duration.is_some_and(|d| end.unwrap_or(start) > d) {
                    return Err("Annotation exceeds media duration".into());
                }
            }
            Anchor::Region { .. } if source.kind == "image" => {}
            _ => return Err("Annotation anchor does not match source medium".into()),
        }
        Ok(())
    }
}
impl Store {
    pub fn media(&self, id: &str) -> Result<Media> {
        let source = self.source(id)?.ok_or("Source not found")?;
        let media: Media = source
            .properties
            .get("media")
            .cloned()
            .map(serde_json::from_value)
            .transpose()
            .map_err(e)?
            .unwrap_or_default();
        media.validate(&source.kind)?;
        Ok(media)
    }
    /// Transcript properties and timed FTS chunks change together, including clearing captions.
    pub fn save_media(&self, id: &str, media: &Media) -> Result<()> {
        let db = self.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let (kind, properties): (String, String) = tx
            .query_row(
                "SELECT kind, properties FROM sources WHERE id=?1 AND trashed_at IS NULL",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(e)?
            .ok_or("Source not found")?;
        media.validate(&kind)?;
        // Refuse a duration change that would strand an existing time anchor.
        let annotations: Vec<String> = {
            let mut stmt = tx
                .prepare("SELECT payload FROM annotations WHERE source_id=?")
                .map_err(e)?;
            stmt.query_map([id], |r| r.get(0))
                .map_err(e)?
                .collect::<std::result::Result<_, _>>()
                .map_err(e)?
        };
        for raw in annotations {
            let value: Value = serde_json::from_str(&raw).map_err(e)?;
            if let Ok(Anchor::Time { start, end }) = serde_json::from_value(value["anchor"].clone())
            {
                if media.duration.is_some_and(|d| end.unwrap_or(start) > d) {
                    return Err("New duration would strand an annotation".into());
                }
            }
        }
        let mut properties: serde_json::Map<String, Value> =
            serde_json::from_str(&properties).map_err(e)?;
        properties.insert("media".into(), json!(media));
        tx.execute(
            "UPDATE sources SET properties=?2, updated_at=?3 WHERE id=?1",
            params![id, json!(properties).to_string(), now_ms()],
        )
        .map_err(e)?;
        tx.execute(
            "DELETE FROM chunks WHERE source_id=? AND kind='caption'",
            [id],
        )
        .map_err(e)?;
        {
            let mut insert = tx.prepare("INSERT INTO chunks(source_id,seq,start_seconds,text,kind,embedded) VALUES (?1,?2,?3,?4,'caption',0)").map_err(e)?;
            for (seq, cue) in media.captions.iter().enumerate() {
                insert
                    .execute(params![id, seq as i64, cue.start, cue.text])
                    .map_err(e)?;
            }
        }
        tx.commit().map_err(e)
    }
    /// Takes captions read from a video's page as the video's transcript: parsed in the
    /// format they came in, cues past a known duration dropped or shortened, the previous
    /// transcript replaced. Answers how many cues were kept.
    pub fn attach_transcript(&self, id: &str, text: &str, format: captions::Format, mut transcript: Transcript) -> Result<usize> {
        let source = self.source(id)?.ok_or("Source not found")?;
        if !matches!(source.kind.as_str(), "video" | "audio") {
            return Err("Transcripts are kept for video and audio sources".into());
        }
        let mut cues = captions::parse_as(text, format)?;
        let mut media = self.media(id)?;
        if let Some(duration) = media.duration {
            cues.retain(|c| c.start < duration);
            for cue in &mut cues {
                cue.end = cue.end.min(duration);
            }
            cues.retain(|c| c.end > c.start);
        }
        if cues.is_empty() {
            return Err("The captions have no lines".into());
        }
        if transcript.captured_at == 0 {
            transcript.captured_at = now_ms();
        }
        transcript.format = serde_json::to_value(format).ok().and_then(|v| v.as_str().map(String::from)).unwrap_or_default();
        media.captions = cues;
        media.transcript = Some(transcript);
        self.save_media(id, &media)?;
        Ok(media.captions.len())
    }
    pub fn apply_media_annotations(
        &self,
        id: &str,
        upserts: &[MediaAnnotation],
        deleted: &[String],
    ) -> Result<()> {
        let mut source = self.source(id)?.ok_or("Source not found")?;
        let db = self.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let (kind, properties): (String, String) = tx
            .query_row(
                "SELECT kind,properties FROM sources WHERE id=? AND trashed_at IS NULL",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(e)?
            .ok_or("Source not found")?;
        source.kind = kind;
        let properties: Value = serde_json::from_str(&properties).map_err(e)?;
        let media: Media = properties
            .get("media")
            .cloned()
            .map(serde_json::from_value)
            .transpose()
            .map_err(e)?
            .unwrap_or_default();
        media.validate(&source.kind)?;
        let mut seen = std::collections::HashSet::new();
        for a in upserts {
            a.validate(&source, &media)?;
            if !seen.insert(&a.id) {
                return Err("Duplicate annotation id".into());
            }
        }

        for a in upserts {
            let owner: Option<String> = tx
                .query_row(
                    "SELECT source_id FROM annotations WHERE id=?",
                    [&a.id],
                    |r| r.get(0),
                )
                .optional()
                .map_err(e)?;
            if owner.is_some_and(|owner| owner != id) {
                return Err("Annotation belongs to another source".into());
            }
            tx.execute("INSERT INTO annotations(id,source_id,payload,updated_at) VALUES (?1,?2,?3,?4) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at WHERE source_id=excluded.source_id", params![a.id, id, json!(a).to_string(), now_ms()]).map_err(e)?;
        }
        for a in deleted {
            tx.execute(
                "DELETE FROM annotations WHERE id=?1 AND source_id=?2",
                params![a, id],
            )
            .map_err(e)?;
        }
        tx.execute(
            "DELETE FROM chunks WHERE source_id=? AND kind='media-annotation'",
            [id],
        )
        .map_err(e)?;
        let payloads: Vec<String> = {
            let mut stmt = tx
                .prepare("SELECT payload FROM annotations WHERE source_id=? ORDER BY updated_at,id")
                .map_err(e)?;
            stmt.query_map([id], |r| r.get(0))
                .map_err(e)?
                .collect::<std::result::Result<_, _>>()
                .map_err(e)?
        };
        for (seq, payload) in payloads.iter().enumerate() {
            if let Ok(annotation) = serde_json::from_str::<MediaAnnotation>(payload) {
                let text = format!(
                    "{}\n{}",
                    annotation.text,
                    annotation.comment.unwrap_or_default()
                );
                if text.trim().is_empty() {
                    continue;
                }
                let start = match annotation.anchor {
                    Anchor::Time { start, .. } => Some(start),
                    _ => None,
                };
                tx.execute("INSERT INTO chunks(source_id,seq,start_seconds,text,kind,section,embedded) VALUES (?1,?2,?3,?4,'media-annotation',?5,0)",params![id,seq as i64,start,text,annotation.anchor.fragment()?]).map_err(e)?;
            }
        }
        crate::links::sync_highlight_links(&tx, id)?;
        tx.commit().map_err(e)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn source(store: &Store, kind: &str) -> String {
        store
            .insert_source(serde_json::from_value(json!({"kind":kind,"title":"Media"})).unwrap())
            .unwrap()
            .id
    }
    fn annotation(id: &str, key: &str, anchor: Anchor) -> MediaAnnotation {
        MediaAnnotation {
            id: key.into(),
            document_id: id.into(),
            anchor,
            text: "Speech".into(),
            comment: Some("Comment".into()),
            color: "orange".into(),
            created_at: 1,
            updated_at: 1,
        }
    }
    #[test]
    fn attached_transcripts_keep_their_track_and_replace_the_previous_one() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let id = source(&store, "video");
        store.save_media(&id, &Media { duration: Some(12.0), ..Default::default() }).unwrap();
        let info = Transcript { language: Some("en".into()), label: Some("English (auto-generated)".into()), auto_generated: true, provider: "youtube".into(), url: Some("https://www.youtube.com/watch?v=x".into()), via: "panel".into(), ..Default::default() };
        let segments = r#"[{"start":"0:01","text":"first words"},{"start":"0:10","text":"runs past the end"},{"start":"0:13","text":"after the end"}]"#;
        assert_eq!(store.attach_transcript(&id, segments, captions::Format::Segments, info.clone()).unwrap(), 2);
        let media = store.media(&id).unwrap();
        assert_eq!(media.captions[1].end, 12.0);
        let kept = media.transcript.unwrap();
        assert_eq!((kept.format.as_str(), kept.auto_generated, kept.language.as_deref()), ("segments", true, Some("en")));
        assert!(kept.captured_at > 0);
        assert_eq!(media.duration, Some(12.0));
        let hits: i64 = store.read().unwrap().query_row("SELECT count(*) FROM chunks WHERE source_id=? AND kind='caption'", [&id], |r| r.get(0)).unwrap();
        assert_eq!(hits, 2);
        // A second attach replaces the first; a page or a bad payload is refused untouched.
        assert_eq!(store.attach_transcript(&id, "WEBVTT\n\n00:02.000 --> 00:03.000\nManual", captions::Format::Webvtt, Transcript { provider: "vimeo".into(), ..Default::default() }).unwrap(), 1);
        assert_eq!(store.media(&id).unwrap().captions[0].text, "Manual");
        assert!(store.attach_transcript(&id, "WEBVTT\n\n", captions::Format::Webvtt, Transcript::default()).is_err());
        assert!(store.attach_transcript(&id, "[]", captions::Format::Segments, Transcript { url: Some("javascript:x".into()), ..Default::default() }).is_err());
        assert_eq!(store.media(&id).unwrap().captions[0].text, "Manual");
        let page = source(&store, "web");
        assert!(store.attach_transcript(&page, segments, captions::Format::Segments, Transcript::default()).is_err());
    }
    #[test]
    fn persistence_and_search() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let id = source(&store, "video");
        let media = Media {
            duration: Some(10.0),
            captions: vec![Cue {
                start: 2.0,
                end: 4.0,
                text: "Distinctive transcript phrase".into(),
            }],
            ..Default::default()
        };
        store.save_media(&id, &media).unwrap();
        let a = annotation(
            &id,
            "a",
            Anchor::Time {
                start: 2.0,
                end: Some(4.0),
            },
        );
        store.apply_media_annotations(&id, &[a], &[]).unwrap();
        let search = store
            .search(
                &crate::SearchQuery {
                    text: "Distinctive".into(),
                    ..Default::default()
                },
                None,
            )
            .unwrap();
        assert_eq!(search.hits[0].source_id, id);
        assert_eq!(search.hits[0].passages[0].start_seconds, Some(2.0));
        drop(store);
        let store = Store::open(dir.path()).unwrap();
        assert_eq!(store.media(&id).unwrap(), media);
        assert_eq!(store.annotations(&id).unwrap()[0]["comment"], "Comment");
        store
            .apply_media_annotations(&id, &[], &["a".into()])
            .unwrap();
        assert!(store.annotations(&id).unwrap().is_empty());
        store.save_media(&id, &Media::default()).unwrap();
        assert!(
            store
                .search(
                    &crate::SearchQuery {
                        text: "Distinctive".into(),
                        ..Default::default()
                    },
                    None
                )
                .unwrap()
                .hits
                .is_empty()
        );
    }
    #[test]
    fn searchable_citable_media_anchors() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let id = source(&store, "image");
        let mut a = annotation(
            &id,
            "a",
            Anchor::Region {
                x: 0.1,
                y: 0.2,
                width: 0.3,
                height: 0.4,
            },
        );
        a.comment = Some("Microscope canary".into());
        store.apply_media_annotations(&id, &[a], &[]).unwrap();
        let search = store
            .search(
                &crate::SearchQuery {
                    text: "canary".into(),
                    ..Default::default()
                },
                None,
            )
            .unwrap();
        let fragment = search.hits[0].passages[0].anchor.as_deref().unwrap();
        assert_eq!(fragment, "region=0.1,0.2,0.3,0.4");
        assert!(
            Anchor::from_fragment(fragment)
                .unwrap()
                .source_link(&id)
                .unwrap()
                .contains("#region=")
        );
        let found = store
            .find(
                &crate::find::FindQuery {
                    text: "canary".into(),
                    ..Default::default()
                },
                &[],
                None,
            )
            .unwrap();
        assert!(
            found
                .text
                .iter()
                .any(|f| f.anchor.as_deref() == Some(fragment))
        );
        store
            .apply_media_annotations(&id, &[], &["a".into()])
            .unwrap();
        assert!(
            store
                .search(
                    &crate::SearchQuery {
                        text: "canary".into(),
                        ..Default::default()
                    },
                    None
                )
                .unwrap()
                .hits
                .is_empty()
        );
    }
    #[test]
    fn rejects_invalid_edits_atomically() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let image = source(&store, "image");
        let video = source(&store, "video");
        let good = annotation(
            &image,
            "region",
            Anchor::Region {
                x: 0.1,
                y: 0.2,
                width: 0.3,
                height: 0.4,
            },
        );
        store
            .apply_media_annotations(&image, std::slice::from_ref(&good), &[])
            .unwrap();
        let mut stolen = good.clone();
        stolen.document_id = video.clone();
        stolen.anchor = Anchor::Time {
            start: 0.0,
            end: None,
        };
        assert!(
            store
                .apply_media_annotations(&video, &[stolen], &[])
                .is_err()
        );
        assert_eq!(
            store.annotations(&image).unwrap()[0]["anchor"]["kind"],
            "region"
        );
        assert!(
            store
                .apply_media_annotations(
                    &image,
                    &[annotation(
                        &image,
                        "wrong",
                        Anchor::Time {
                            start: 0.0,
                            end: None
                        }
                    )],
                    &["region".into()]
                )
                .is_err()
        );
        assert_eq!(store.annotations(&image).unwrap().len(), 1);
        assert!(
            store
                .save_media(
                    &video,
                    &Media {
                        duration: Some(f64::NAN),
                        ..Default::default()
                    }
                )
                .is_err()
        );
        assert_eq!(store.media(&video).unwrap(), Media::default());
        assert!(store.media(&source(&store, "web")).is_err());
    }
}
