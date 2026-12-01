//! org.key.media's commands over a real workspace store: a media source's state, captions,
//! transcripts, anchors, links and annotations, and adding a media file (moved from the
//! host's media commands and key-store with the plugin; same results).
use key_media::{Media, captions::Format};
use key_plugin::Instance;
use key_store::Store;
use key_store::media::{Media as MediaState, Transcript};
use serde_json::{Value, json};

fn source(store: &Store, kind: &str) -> String {
    store.insert_source(serde_json::from_value(json!({"kind":kind,"title":"Media"})).unwrap()).unwrap().id
}

/// Whether a keyword search of the library finds `text` in source `id` (its caption chunks).
fn found(store: &Store, id: &str, text: &str) -> bool {
    let query = key_store::SearchQuery { text: text.into(), mode: Some("keyword".into()), ..Default::default() };
    store.search(&query, None).unwrap().hits.iter().any(|h| h.source_id == id)
}

fn dispatch(media: &Media, command: &str, args: &Value) -> Option<Result<Value, String>> {
    media.dispatch(command, args)
}

#[test]
fn media_state_captions_links_and_annotations() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let media = Media::new(store.clone(), None);
    assert!(dispatch(&media, "store_web_meta_extract", &json!({})).is_none(), "web extraction is the host's");
    let id = store
        .insert_source(serde_json::from_value(json!({"kind":"video","title":"Video"})).unwrap())
        .unwrap()
        .id;
    let cues = dispatch(
        &media,
        "store_media_captions_parse",
        &json!({"text":"00:01.000 --> 00:02.000\nSpeech"}),
    )
    .unwrap()
    .unwrap();
    dispatch(
        &media,
        "store_media_save",
        &json!({"id":id,"media":{"duration":10,"captions":cues}}),
    )
    .unwrap()
    .unwrap();
    let state = dispatch(&media, "store_media_get", &json!({"id":id}))
        .unwrap()
        .unwrap();
    assert_eq!(state["media"]["captions"][0]["text"], "Speech");
    let link = dispatch(
        &media,
        "store_media_link",
        &json!({"id":id,"anchor":{"kind":"time","start":1}}),
    )
    .unwrap()
    .unwrap();
    assert_eq!(link, format!("key://source/{id}#t=1"));
    assert!(
        dispatch(
            &media,
            "store_media_annotations",
            &json!({"id":id,"upserts":[{}],"deleted":[]})
        )
        .unwrap()
        .is_err()
    );
}

#[test]
fn imports_a_media_file_into_a_collection() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path().join("store")).unwrap();
    let media = Media::new(store.clone(), None);
    let path = dir.path().join("image.dat");
    std::fs::write(&path, b"\x89PNG\r\n\x1a\nfixture").unwrap();
    let collection = store.create_collection("Media", None, None).unwrap();
    let source = dispatch(&media, "store_media_import_file", &json!({"path":path,"collectionId":collection.id})).unwrap().unwrap();
    assert_eq!(source["kind"], "image");
    assert_eq!(source["collections"][0], collection.id);
}

#[test]
fn attached_transcripts_keep_their_track_and_replace_the_previous_one() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let id = source(&store, "video");
    store.save_media(&id, &MediaState { duration: Some(12.0), ..Default::default() }).unwrap();
    let info = Transcript { language: Some("en".into()), label: Some("English (auto-generated)".into()), auto_generated: true, provider: "youtube".into(), url: Some("https://www.youtube.com/watch?v=x".into()), via: "panel".into(), ..Default::default() };
    let segments = r#"[{"start":"0:01","text":"first words"},{"start":"0:10","text":"runs past the end"},{"start":"0:13","text":"after the end"}]"#;
    assert_eq!(key_media::attach_transcript(&store, &id, segments, Format::Segments, info.clone()).unwrap(), 2);
    let media = store.media(&id).unwrap();
    assert_eq!(media.captions[1].end, 12.0);
    let kept = media.transcript.unwrap();
    assert_eq!((kept.format.as_str(), kept.auto_generated, kept.language.as_deref()), ("segments", true, Some("en")));
    assert!(kept.captured_at > 0);
    assert_eq!(media.duration, Some(12.0));
    assert!(found(&store, &id, "first words") && found(&store, &id, "runs past"));
    // A second attach replaces the first; a page or a bad payload is refused untouched.
    assert_eq!(key_media::attach_transcript(&store, &id, "WEBVTT\n\n00:02.000 --> 00:03.000\nManual", Format::Webvtt, Transcript { provider: "vimeo".into(), ..Default::default() }).unwrap(), 1);
    assert_eq!(store.media(&id).unwrap().captions[0].text, "Manual");
    assert!(key_media::attach_transcript(&store, &id, "WEBVTT\n\n", Format::Webvtt, Transcript::default()).is_err());
    assert!(key_media::attach_transcript(&store, &id, "[]", Format::Segments, Transcript { url: Some("javascript:x".into()), ..Default::default() }).is_err());
    assert_eq!(store.media(&id).unwrap().captions[0].text, "Manual");
    let page = source(&store, "web");
    assert!(key_media::attach_transcript(&store, &page, segments, Format::Segments, Transcript::default()).is_err());
}
