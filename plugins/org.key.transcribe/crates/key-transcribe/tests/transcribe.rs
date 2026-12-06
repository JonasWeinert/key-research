//! org.key.transcribe over a real workspace store and the real kernel: a video's WAV file runs
//! through a stand-in for NeMo-Speech.cpp (a script answering its JSON) under process.run, and
//! the timed words become the video's transcript that search finds; the kernel routes the
//! actions to the plugin and refuses them while it is off. No engine or model is downloaded.
use key_kernel::policy::{Call, Verdict};
use key_kernel::{Audit, Caller, Kernel, PluginState, Registry};
use key_plugin::Instance;
use key_store::Store;
use key_transcribe::{Resolver, Transcriber, pick_model};
use serde_json::{Value, json};
use std::path::PathBuf;
use std::sync::Arc;

struct Fixture {
    engine: PathBuf,
    model: PathBuf,
}

impl Resolver for Fixture {
    fn engine(&self) -> Result<PathBuf, String> {
        Ok(self.engine.clone())
    }
    fn model(&self, _id: &str) -> Result<PathBuf, String> {
        Ok(self.model.clone())
    }
}

#[test]
#[cfg(unix)]
fn a_videos_speech_becomes_its_transcript() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path().join("ws")).unwrap();
    // The stand-in engine checks its arguments and answers as `transcribe --format json` does.
    let engine = dir.path().join("nemo-speech");
    std::fs::write(
        &engine,
        "#!/bin/sh\n[ \"$1\" = transcribe ] && [ -f \"$2\" ] && [ \"$4\" = json ] && [ \"$6\" = \"$KEY_MODEL\" ] || { echo bad args >&2; exit 2; }\n\
         echo '{\"file\":\"x\",\"text\":\"Sleep consolidates memory.\",\"duration\":4.0,\"languages\":[\"en\"],\"words\":[{\"word\":\"Sleep\",\"start\":0.2,\"end\":0.6},{\"word\":\"consolidates\",\"start\":0.7,\"end\":1.4},{\"word\":\"memory.\",\"start\":1.5,\"end\":2.0}]}'\n"
            .replace("$KEY_MODEL", &dir.path().join("model.gguf").to_string_lossy()),
    )
    .unwrap();
    std::fs::set_permissions(&engine, std::fs::Permissions::from_mode(0o755)).unwrap();
    std::fs::write(dir.path().join("model.gguf"), b"GGUF").unwrap();
    let wav = dir.path().join("talk.wav");
    std::fs::write(&wav, b"RIFF....WAVE").unwrap();
    let video = store.insert_source(serde_json::from_value(json!({"kind":"video","title":"Talk","filePath":wav})).unwrap()).unwrap().id;
    let page = store.insert_source(serde_json::from_value(json!({"kind":"web","title":"Page"})).unwrap()).unwrap().id;

    let plugin = Transcriber::new(store.clone(), Arc::new(Fixture { engine, model: dir.path().join("model.gguf") }));
    let done = plugin.dispatch("transcribe_media", &json!({"source": video})).unwrap().unwrap();
    assert_eq!(done, json!({"source": video, "cues": 1, "language": "en", "model": "parakeet-tdt-0.6b-v3-q8"}));
    let media = store.media(&video).unwrap();
    assert_eq!(media.captions.len(), 1);
    assert_eq!(media.captions[0].text, "Sleep consolidates memory.");
    let transcript = media.transcript.unwrap();
    assert_eq!((transcript.via.as_str(), transcript.provider.as_str(), transcript.auto_generated), ("nemo-speech", "key", true));
    let query = key_store::SearchQuery { text: "consolidates".into(), mode: Some("keyword".into()), ..Default::default() };
    assert!(store.search(&query, None).unwrap().hits.iter().any(|h| h.source_id == video), "search finds the transcript");

    assert!(plugin.dispatch("transcribe_media", &json!({"source": page})).unwrap().unwrap_err().contains("video and audio"));
    assert_eq!(plugin.dispatch("transcribe_cancel", &json!({"source": video})).unwrap().unwrap(), json!({"cancelled": false}));
    // Japanese is not one of Parakeet's languages: Nemotron takes it.
    assert_eq!(pick_model(None, Some("ja-JP")).unwrap().id, "nemotron-3.5-asr-0.6b-q8");
    assert_eq!(pick_model(None, Some("de")).unwrap().id, "parakeet-tdt-0.6b-v3-q8");
}

fn decide(k: &mut Kernel, action: &str, params: Value) -> String {
    let call: Call = serde_json::from_value(json!({"caller": Caller::Ui { window_id: 1 }, "action": action, "params": params})).unwrap();
    let d = k.decide(call);
    if action.starts_with("media.transcribe") {
        assert_eq!(d.owner.as_deref(), Some("org.key.transcribe"), "{action}");
    }
    match d.verdict {
        Verdict::Refuse { code, .. } => code,
        Verdict::Confirm { .. } => "confirm".into(),
        Verdict::Allow => "allow".into(),
    }
}

#[test]
fn the_kernel_routes_transcription_to_the_plugin_and_refuses_it_while_off() {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../first-party");
    let registry = Registry::load_dir(&dir).unwrap();
    assert!(registry.issues.is_empty(), "{:?}", registry.issues);
    assert!(registry.manifest("org.key.transcribe").is_some());
    let mut k = Kernel::new(registry, Audit::memory(), None);
    let transcribe = json!({"workspaceId": "w1", "source": "v"});
    assert_eq!(decide(&mut k, "media.transcribe.models", json!({"workspaceId": "w1"})), "allow");
    assert_ne!(decide(&mut k, "media.transcribe", transcribe.clone()), "plugin_disabled");
    k.disable("org.key.transcribe").unwrap();
    assert_eq!(k.registry.state("org.key.transcribe"), Some(PluginState::Disabled));
    assert_eq!(decide(&mut k, "media.transcribe", transcribe), "plugin_disabled");
    // Media itself keeps working.
    assert_eq!(decide(&mut k, "library.media.get", json!({"workspaceId": "w1", "id": "v"})), "allow");
}
