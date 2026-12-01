//! Turning org.key.media off and on again (docs/architecture/plugin-packages.md, "Disabling"):
//! the kernel refuses its actions, the workspace host stops its instance and refuses its
//! commands, everything else keeps working, its sources stay in the library as plain sources
//! with their media state, annotations and transcripts dormant (still found by search), and
//! turning it on restores all of it.
use key_kernel::policy::{Call, Verdict};
use key_kernel::{Audit, Caller, Kernel, PluginState, Registry, Route};
use key_plugin::{Host, Plugins};
use key_store::Store;
use key_store::media::Media;
use serde_json::{Value, json};
use std::path::PathBuf;

fn kernel() -> Kernel {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../first-party");
    let registry = Registry::load_dir(&dir).unwrap();
    assert!(registry.issues.is_empty(), "{:?}", registry.issues);
    let manifest = registry.manifest("org.key.media").expect("the package's manifest sits beside the first-party ones");
    assert_eq!(serde_json::to_value(&manifest.layer).unwrap(), "core");
    Kernel::new(registry, Audit::memory(), None)
}

fn decide(k: &mut Kernel, action: &str, params: Value) -> (Option<Route>, Option<String>, String) {
    let call: Call = serde_json::from_value(json!({"caller": Caller::Ui { window_id: 1 }, "action": action, "params": params})).unwrap();
    let d = k.decide(call);
    let verdict = match d.verdict {
        Verdict::Refuse { code, .. } => code,
        Verdict::Confirm { .. } => "confirm".into(),
        Verdict::Allow => "allow".into(),
    };
    (d.route, d.owner, verdict)
}

fn media_actions() -> Vec<(&'static str, Value)> {
    vec![
        ("library.media.get", json!({"workspaceId": "w1", "id": "v"})),
        ("library.media.save", json!({"workspaceId": "w1", "id": "v", "media": {}})),
        ("library.media.annotations", json!({"workspaceId": "w1", "id": "v", "upserts": [], "deleted": []})),
        ("library.media.parseCaptions", json!({"workspaceId": "w1", "text": "WEBVTT"})),
        ("library.media.attachTranscript", json!({"workspaceId": "w1", "id": "v", "text": "WEBVTT", "format": "webvtt", "provider": "youtube"})),
        ("library.media.parseAnchor", json!({"workspaceId": "w1", "fragment": "t=1"})),
        ("library.media.link", json!({"workspaceId": "w1", "id": "v", "anchor": {"kind": "time", "start": 1}})),
        ("library.media.importFile", json!({"workspaceId": "w1", "path": "/a.png"})),
    ]
}

#[test]
fn the_kernel_refuses_media_actions_while_it_is_off() {
    let mut k = kernel();
    let w = json!({"workspaceId": "w1"});
    assert_eq!(decide(&mut k, "library.media.get", json!({"workspaceId": "w1", "id": "v"})), (Some(Route::Desktop), Some("org.key.media".into()), "allow".into()));

    k.disable("org.key.media").unwrap();
    assert_eq!(k.registry.state("org.key.media"), Some(PluginState::Disabled));
    for (action, params) in media_actions() {
        assert_eq!(decide(&mut k, action, params).2, "plugin_disabled", "{action}");
    }
    // The rest of the app: the library (adding a video by its address too), notes and search.
    assert_eq!(decide(&mut k, "library.summary.get", w.clone()).2, "allow");
    assert_eq!(decide(&mut k, "library.source.importUrl", json!({"workspaceId": "w1", "url": "https://youtu.be/abcdefghijk"})).2, "allow");
    assert_eq!(decide(&mut k, "note.list", w.clone()).2, "allow");

    k.enable("org.key.media").unwrap();
    for (action, params) in media_actions() {
        assert_ne!(decide(&mut k, action, params).2, "plugin_disabled", "{action}");
    }
}

#[test]
fn the_host_stops_media_refuses_its_commands_and_keeps_its_sources() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let plugins = Plugins::new(vec![key_media::plugin()], Host::new(store.clone()));
    let video = store.insert_source(serde_json::from_value(json!({"kind":"video","title":"Talk"})).unwrap()).unwrap().id;
    let attach = plugins
        .prepare("library.media.attachTranscript", json!({"workspaceId": "w1", "id": video, "text": "WEBVTT\n\n00:01.000 --> 00:02.000\nDormant speech", "format": "webvtt", "provider": "vimeo"}))
        .unwrap()
        .unwrap();
    assert_eq!(plugins.dispatch(attach.command, &attach.args).unwrap().unwrap()["cues"], 1);
    let get = |plugins: &Plugins| plugins.dispatch("store_media_get", &json!({"id": video})).unwrap();
    assert_eq!(get(&plugins).unwrap()["media"]["captions"][0]["text"], "Dormant speech");

    plugins.set_disabled(&["org.key.media".into()]);
    assert_eq!(get(&plugins), Err("Media is turned off in Settings › Plugins".into()));
    for command in [
        "store_media_save", "store_media_annotations", "store_media_captions_parse", "store_media_transcript_attach",
        "store_media_anchor_parse", "store_media_link", "store_media_import_file",
    ] {
        assert!(plugins.dispatch(command, &json!({"id": video})).unwrap().is_err(), "{command}");
    }
    assert!(plugins.prepare("library.media.get", json!({"workspaceId": "w1", "id": video})).unwrap().is_err());
    assert!(plugins.dispatch("store_source", &json!({})).is_none(), "library sources are not the plugin's");
    // Its sources stay, dormant: a plain source in the library with its media state, and its
    // transcript still found by search.
    let source = store.source(&video).unwrap().unwrap();
    assert_eq!(source.kind, "video");
    let media: Media = store.media(&video).unwrap();
    assert_eq!(media.captions.len(), 1);
    let query = key_store::SearchQuery { text: "Dormant speech".into(), mode: Some("keyword".into()), ..Default::default() };
    assert!(store.search(&query, None).unwrap().hits.iter().any(|h| h.source_id == video));

    plugins.set_disabled(&[]);
    assert_eq!(get(&plugins).unwrap()["media"]["captions"][0]["text"], "Dormant speech");
}
