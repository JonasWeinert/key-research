// org.key.media over a workspace host's real store and dispatch (docs/architecture/
// plugin-packages.md, "Tests"): its typed actions reach the package through the host's plugin
// list and answer like the host commands they were; a note's pasted image is the notes' own
// host command (`store_note_image_save`), not Media's; a video added by its address takes its page's captions
// through the plugin. The host compiles this file under cfg(test) from its generated
// registration list (plugins.rs).
mod tests {
    use crate::actions::files_tests::{ok, outside};
    use crate::actions::tests::with_workspace_action_host;
    use serde_json::{Value, json};

    #[test]
    fn actions_media_keep_state_captions_anchors_annotations_and_note_images_apart() {
        with_workspace_action_host(false, |root, legacy, reply| {
            let run = |action: &str, params: Value| ok(reply, action, params);
            let png = outside();
            let image = png.path().join("figure.png");
            // A 1×1 PNG.
            std::fs::write(&image, [137u8, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 15, 4, 0, 9, 251, 3, 253, 227, 85, 242, 156, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]).unwrap();
            let source = run("library.media.importFile", json!({"path":image,"title":"Figure"}));
            let id = source["id"].as_str().unwrap().to_string();
            assert_eq!(source["kind"], "image");
            let state = run("library.media.get", json!({"id":id}));
            assert_eq!(state, legacy("store_media_get", json!({"id":id})));
            let cues = run("library.media.parseCaptions", json!({"text":"WEBVTT\n\n00:01.000 --> 00:02.500\nHello"}));
            assert_eq!(cues, legacy("store_media_captions_parse", json!({"text":"WEBVTT\n\n00:01.000 --> 00:02.500\nHello"})));
            // Saving a media source's state reaches key-store (the legacy command was taken by the
            // note-image path, so imported captions were refused with "No image to save").
            let video = run("library.source.create", json!({"source":{"kind":"video","title":"Talk","indexStatus":"metadata"}}))["id"].as_str().unwrap().to_string();
            let mut media = run("library.media.get", json!({"id":video}))["media"].clone();
            media["duration"] = json!(10);
            media["captions"] = cues.clone();
            assert_eq!(run("library.media.save", json!({"id":video,"media":media})), json!({"saved":true}));
            assert_eq!(run("library.media.get", json!({"id":video}))["media"]["captions"], cues);
            assert_eq!(legacy("store_media_save", json!({"id":video,"media":media})), json!({"saved":true}));
            let bad = reply("library.media.save", json!({"id":id,"media":media.clone()}));
            assert_eq!(bad["error"]["message"], "Transcript is unordered or outside media duration");
            // A note's image is the notes' own command: it takes a file and answers with its
            // media/ address (Media's `store_media_save` needs a source's `media`).
            let note_image = legacy("store_note_image_save", json!({"path":image,"name":"figure.png"}));
            assert!(note_image["src"].as_str().unwrap().starts_with("media/"), "{note_image}");
            assert!(root.join(note_image["src"].as_str().unwrap()).is_file());
            // With Media off, notes still keep pasted images; Media's own save is refused.
            legacy("plugins_state", json!({"disabled":["org.key.media"]}));
            let off_image = legacy("store_note_image_save", json!({"path":image,"name":"figure.png"}));
            assert_eq!(off_image["src"], note_image["src"]);
            let refused = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| legacy("store_media_get", json!({"id":id}))));
            assert!(refused.is_err(), "Media's commands are refused while it is off");
            legacy("plugins_state", json!({"disabled":[]}));
            assert_eq!(reply("library.media.get", json!({"id":id}))["ok"], true);
            // Anchors, links and annotations.
            let anchor = run("library.media.parseAnchor", json!({"fragment":"region=0.1,0.1,0.2,0.2"}));
            assert_eq!(anchor, legacy("store_media_anchor_parse", json!({"fragment":"region=0.1,0.1,0.2,0.2"})));
            let link = run("library.media.link", json!({"id":id,"anchor":anchor}));
            assert_eq!(link, legacy("store_media_link", json!({"id":id,"anchor":anchor})));
            assert!(link.as_str().unwrap().starts_with("key://"));
            let note = json!({"id":"a1","anchor":anchor,"text":"Look here","color":null});
            let upsert = reply("library.media.annotations", json!({"id":id,"upserts":[note],"deleted":[]}));
            if upsert["ok"] == true {
                assert_eq!(run("library.media.get", json!({"id":id}))["annotations"].as_array().unwrap().len(), 1);
                run("library.media.annotations", json!({"id":id,"upserts":[],"deleted":["a1"]}));
                assert_eq!(run("library.media.get", json!({"id":id}))["annotations"], json!([]));
            } else {
                let legacy_upsert = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| legacy("store_media_annotations", json!({"id":id,"upserts":[note],"deleted":[]}))));
                assert!(legacy_upsert.is_err(), "{upsert}");
            }
            // Web metadata from HTML; nothing is fetched.
            let html = "<meta name=citation_title content=Article><meta name=citation_doi content=10.1234/x>";
            assert_eq!(run("library.web.metadata", json!({"url":"https://e.org","html":html})), legacy("store_web_meta_extract", json!({"url":"https://e.org","html":html})));
            assert_eq!(reply("library.source.importUrl", json!({"url":"not a url"}))["ok"], false);
        });
    }

    #[test]
    fn video_transcripts_attach_through_typed_actions() {
        with_workspace_action_host(false, |_, _legacy, reply| {
            let run = |action: &str, params: Value| ok(reply, action, params);
            // A video's captions, parsed by Key, kept with their track.
            let video = run("library.source.ingest", json!({"candidate":{"kind":"video","title":"Talk","url":"https://vimeo.com/1"},"origin":{"kind":"test"},"target":{"to":"library"}}));
            let video = video["sourceId"].as_str().or(video["id"].as_str()).unwrap();
            let saved = run("library.media.attachTranscript", json!({"id":video,"text":"WEBVTT\n\n00:01.000 --> 00:02.000\nHello\n\n00:02.000 --> 00:03.000\nworld","format":"webvtt","provider":"vimeo","language":"en","label":"English","autoGenerated":false,"url":"https://vimeo.com/1","via":"track"}));
            assert_eq!(saved["cues"], 2);
            assert_eq!(saved["transcript"]["provider"], "vimeo");
            let media = run("library.media.get", json!({"id":video}));
            assert_eq!(media["media"]["captions"][1]["text"], "world");
            assert_eq!(media["media"]["transcript"]["language"], "en");
            assert_eq!(reply("library.media.attachTranscript", json!({"id":video,"text":"[]","format":"segments","provider":"youtube"}))["ok"], false);
            assert_eq!(run("library.media.parseCaptions", json!({"text":"[{\"start\":\"0:04\",\"text\":\"Hi\"}]","format":"segments"}))[0]["end"], 9.0);
        });
    }

    #[test]
    fn a_video_address_reads_its_captions_through_the_plugin() {
        let plugins = std::sync::Arc::new(key_plugin::Plugins::new(vec![key_media::plugin()], key_plugin::Host::new(key_store::Store::open(tempfile::tempdir().unwrap().keep()).unwrap())));
        let packages = std::sync::OnceLock::new();
        let _ = packages.set(std::sync::Arc::downgrade(&plugins));
        assert_eq!(crate::backend::read_captions(&packages, "WEBVTT\n\n00:01.000 --> 00:02.000\nSpeech").unwrap()[0].text, "Speech");
        // Off, nothing is read: the video is still added, without captions.
        plugins.set_disabled(&["org.key.media".into()]);
        assert!(crate::backend::read_captions(&packages, "WEBVTT\n\n00:01.000 --> 00:02.000\nSpeech").is_err());
    }

    #[test]
    fn imports_available_video_captions() {
        let dir = tempfile::tempdir().unwrap();
        let store = key_store::Store::open(dir.path()).unwrap();
        let fetch = |url: &str| {
            Ok(key_store::media::web_import::Resource {
                url: url.into(),
                mime: if url.ends_with(".vtt") {
                    "text/vtt"
                } else {
                    "text/html"
                }
                .into(),
                bytes: if url.ends_with(".vtt") {
                    b"WEBVTT\n\n00:01.000 --> 00:02.000\nCaption speech".to_vec()
                } else {
                    b"<title>Hosted video</title><track kind=captions src='/captions.vtt'>".to_vec()
                },
            })
        };
        let source = crate::backend::media_commands::dispatch_with_fetch(
            &store,
            "store_source_import_url",
            &json!({"url":"https://youtu.be/abcdefghijk"}),
            &fetch,
            &|text| key_media::captions::parse(text),
        )
        .unwrap()
        .unwrap();
        let id = source["id"].as_str().unwrap();
        assert_eq!(store.media(id).unwrap().captions[0].text, "Caption speech");
    }
}
