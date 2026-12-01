// org.key.media (docs/architecture/plugin-packages.md): images, video and audio sources, their
// captions and transcripts, anchors (a time of a video, a region of an image) and annotations.
// A media source is an ordinary library source: its state lives in the source's properties,
// its annotations in the shared `annotations` table and its caption and annotation text in the
// shared search `chunks`, all key-store's (`key_store::media`), so search, links and the
// library keep them while the plugin is off. This plugin reads caption formats (`captions.rs`)
// and answers the media commands. Turned off, its actions and commands are refused and its
// sources stay, dormant: plain sources in the library, their transcripts still found by search.
pub mod captions;

use key_plugin::{Host, Instance, Service, Store};
use key_store::media::{MediaAnnotation, Transcript, anchors::Anchor};
use serde_json::{Value as Json, json};
use std::sync::Arc;

key_plugin::register! {
    id: "org.key.media",
    manifest: "../../../manifest.json",
    // The renderer's existing command names, so the move changes no behaviour. A note's pasted
    // image (`store_media_save` without `media`, as bytes) is the notes' and the host answers it
    // before the packages.
    commands: [
        "store_media_get", "store_media_save", "store_media_annotations", "store_media_captions_parse",
        "store_media_transcript_attach", "store_media_anchor_parse", "store_media_link", "store_media_import_file",
    ],
    start: Media::start,
    actions: {
        "library.media.get" => "store_media_get",
        "library.media.save" => "store_media_save",
        "library.media.annotations" => "store_media_annotations",
        "library.media.parseCaptions" => "store_media_captions_parse",
        "library.media.attachTranscript" => "store_media_transcript_attach",
        "library.media.parseAnchor" => "store_media_anchor_parse",
        "library.media.link" => "store_media_link",
        "library.media.importFile" => "store_media_import_file",
    },
}

/// A named argument, with the messages the host's media commands always gave.
fn arg<T: serde::de::DeserializeOwned>(args: &Json, key: &str) -> Result<T, String> {
    serde_json::from_value(args.get(key).cloned().unwrap_or(Json::Null)).map_err(|e| format!("Invalid {key}: {e}"))
}

/// The media plugin in one workspace host.
pub struct Media {
    store: Store,
    /// The library's `library.import` seam: an added media file wakes indexing and lookups.
    import: Option<Service>,
}

impl Media {
    pub fn new(store: Store, import: Option<Service>) -> Self {
        Self { store, import }
    }

    pub fn start(host: &Host) -> Result<Arc<dyn Instance>, String> {
        Ok(Arc::new(Self::new(host.store.clone(), host.service("library.import"))))
    }
}

/// Takes caption text read from a video's page (in `format`) as its transcript.
pub fn attach_transcript(store: &Store, id: &str, text: &str, format: captions::Format, transcript: Transcript) -> Result<usize, String> {
    let cues = captions::parse_as(text, format)?;
    let name = serde_json::to_value(format).ok().and_then(|v| v.as_str().map(String::from)).unwrap_or_default();
    store.attach_transcript(id, cues, &name, transcript)
}

impl Instance for Media {
    fn dispatch(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        let store = &self.store;
        Some(match command {
            "store_media_import_file" => (|| {
                let path: String = arg(args, "path")?;
                let title: Option<String> = arg(args, "title")?;
                let source = store.import_media_file(std::path::Path::new(&path), title.as_deref(), json!({"kind":"media-file"}))?;
                if let Some(collection) = arg::<Option<String>>(args, "collectionId")? {
                    store.set_membership(&collection, std::slice::from_ref(&source.id), true)?;
                }
                if let Some(import) = &self.import {
                    let _ = import("imported", &json!({ "id": source.id }));
                }
                Ok(json!(store.source(&source.id)?))
            })(),
            "store_media_get" => (|| {
                let id: String = arg(args, "id")?;
                Ok(json!({"source":store.source(&id)?.ok_or("Source not found")?, "media":store.media(&id)?, "annotations":store.annotations(&id)?}))
            })(),
            "store_media_save" => (|| {
                store.save_media(&arg::<String>(args, "id")?, &arg(args, "media")?)?;
                Ok(json!({"saved":true}))
            })(),
            "store_media_annotations" => (|| {
                store.apply_media_annotations(&arg::<String>(args, "id")?, &arg::<Vec<MediaAnnotation>>(args, "upserts")?, &arg::<Vec<String>>(args, "deleted")?)?;
                Ok(json!({"saved":true}))
            })(),
            "store_media_captions_parse" => (|| {
                let text: String = arg(args, "text")?;
                let format = match arg::<Option<String>>(args, "format")? {
                    Some(name) => captions::Format::parse(&name)?,
                    None => captions::Format::detect(&text),
                };
                Ok(json!(captions::parse_as(&text, format)?))
            })(),
            "store_media_transcript_attach" => (|| {
                let id: String = arg(args, "id")?;
                let provider: String = arg(args, "provider")?;
                if !matches!(provider.as_str(), "youtube" | "vimeo" | "ted" | "html5") {
                    return Err("Unknown transcript provider".into());
                }
                let via = arg::<Option<String>>(args, "via")?.unwrap_or_else(|| "track".into());
                if !matches!(via.as_str(), "track" | "panel") {
                    return Err("Unknown transcript origin".into());
                }
                let transcript = Transcript {
                    language: arg(args, "language")?,
                    label: arg(args, "label")?,
                    auto_generated: arg::<Option<bool>>(args, "autoGenerated")?.unwrap_or(false),
                    provider,
                    url: arg(args, "url")?,
                    via,
                    ..Default::default()
                };
                let format = captions::Format::parse(&arg::<String>(args, "format")?)?;
                let cues = attach_transcript(store, &id, &arg::<String>(args, "text")?, format, transcript)?;
                Ok(json!({"cues": cues, "transcript": store.media(&id)?.transcript}))
            })(),
            "store_media_anchor_parse" => (|| Ok(json!(Anchor::from_fragment(&arg::<String>(args, "fragment")?)?)))(),
            "store_media_link" => (|| {
                let anchor: Anchor = arg(args, "anchor")?;
                Ok(json!(anchor.source_link(&arg::<String>(args, "id")?)?))
            })(),
            _ => return None,
        })
    }
}
