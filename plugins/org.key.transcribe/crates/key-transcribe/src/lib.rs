// org.key.transcribe: speech-to-text on this computer, the `media.transcriber` seam's provider
// (crates/key-plugin-api seam.rs, owned by org.key.media). A video or audio source's file is
// turned into WAV (macOS's afconvert), NeMo-Speech.cpp transcribes it (`nemo-speech transcribe
// --format json`) with the model the person picks, both run through the kernel's `process.run`
// (key-process), and its timed words become the source's caption cues (`attach_transcript`,
// `via: "nemo-speech"`), so the player, search and anchors use them as they use a page's
// captions. The engine and the models are key-models entries: downloaded on first need,
// verified by SHA-256 and kept once per machine.
pub mod cues;

use key_models::Models;
use key_plugin::{Host, Instance, Store};
use key_process::{LocalProcess, Process, ProcessRequest};
use key_store::media::Transcript;
use serde::Serialize;
use serde_json::{Value as Json, json};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

key_plugin::register! {
    id: "org.key.transcribe",
    manifest: "../../../manifest.json",
    commands: ["transcribe_media", "transcribe_models", "transcribe_cancel"],
    start: Transcriber::start,
    actions: {
        "media.transcribe" => "transcribe_media",
        "media.transcribe.models" => "transcribe_models",
        "media.transcribe.cancel" => "transcribe_cancel",
    },
}

/// A model the person can pick: its store id, what it covers, and whether it takes a language.
#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SpeechModel {
    pub id: &'static str,
    pub label: &'static str,
    /// BCP 47 codes it transcribes ("auto" finds the language itself).
    pub languages: &'static [&'static str],
    pub license: &'static str,
}

/// The models, the default first. Parakeet finds the language itself; Nemotron takes a code
/// (or `auto`).
pub const MODELS: &[SpeechModel] = &[
    SpeechModel {
        id: key_models::SPEECH_EUROPEAN,
        label: "Parakeet (25 European languages)",
        languages: &["bg", "hr", "cs", "da", "nl", "en", "et", "fi", "fr", "de", "el", "hu", "it", "lv", "lt", "mt", "pl", "pt", "ro", "sk", "sl", "es", "sv", "ru", "uk"],
        license: "CC-BY-4.0",
    },
    SpeechModel {
        id: key_models::SPEECH_MULTILINGUAL,
        label: "Nemotron (40 languages)",
        languages: &[
            "en-US", "en-GB", "es-US", "es-ES", "fr-FR", "fr-CA", "it-IT", "pt-BR", "pt-PT", "nl-NL", "de-DE", "tr-TR", "ru-RU", "ar-AR", "hi-IN", "ja-JP", "ko-KR", "vi-VN", "uk-UA", "pl-PL", "sv-SE", "cs-CZ", "nb-NO", "da-DK", "bg-BG", "fi-FI", "hr-HR", "sk-SK", "zh-CN", "hu-HU", "ro-RO", "et-EE",
            "el-GR", "lt-LT", "lv-LV", "mt-MT", "sl-SI", "he-IL", "th-TH", "nn-NO",
        ],
        license: "OpenMDW-1.1",
    },
];

/// Picks the model: the one named, else Nemotron for a language Parakeet lacks, else Parakeet.
pub fn pick_model(model: Option<&str>, language: Option<&str>) -> Result<&'static SpeechModel, String> {
    if let Some(id) = model {
        return MODELS.iter().find(|m| m.id == id).ok_or_else(|| format!("Unknown transcription model {id}"));
    }
    let base = |code: &str| code.split(['-', '_']).next().unwrap_or("").to_ascii_lowercase();
    match language.filter(|l| *l != "auto") {
        Some(lang) if !MODELS[0].languages.contains(&base(lang).as_str()) => Ok(&MODELS[1]),
        _ => Ok(&MODELS[0]),
    }
}

/// Where the engine and a model are: the store downloads them on first need (blocking).
pub trait Resolver: Send + Sync {
    fn engine(&self) -> Result<PathBuf, String>;
    fn model(&self, id: &str) -> Result<PathBuf, String>;
}

/// The model store's engine and models.
pub struct StoreResolver(pub Models);

impl Resolver for StoreResolver {
    fn engine(&self) -> Result<PathBuf, String> {
        self.0.engine_binary(key_models::SPEECH_ENGINE)
    }
    fn model(&self, id: &str) -> Result<PathBuf, String> {
        let dir = self.0.ensure(id)?;
        let spec = self.0.spec(id)?;
        let file = spec.files.first().ok_or("The model has no file")?;
        Ok(dir.join(&file.path))
    }
}

/// The plugin in one workspace host.
pub struct Transcriber {
    store: Store,
    resolver: Arc<dyn Resolver>,
    process: Arc<LocalProcess>,
    /// Source id → the run transcribing it (cancel stops it).
    running: Mutex<HashMap<String, String>>,
}

fn arg<T: serde::de::DeserializeOwned>(args: &Json, key: &str) -> Result<T, String> {
    serde_json::from_value(args.get(key).cloned().unwrap_or(Json::Null)).map_err(|e| format!("Invalid {key}: {e}"))
}

impl Transcriber {
    pub fn new(store: Store, resolver: Arc<dyn Resolver>) -> Self {
        Self { store, resolver, process: Arc::new(LocalProcess::new()), running: Mutex::new(HashMap::new()) }
    }

    pub fn start(host: &Host) -> Result<Arc<dyn Instance>, String> {
        Ok(Arc::new(Self::new(host.store.clone(), Arc::new(StoreResolver(Models::from_env())))))
    }

    /// Runs a program through process.run to the end (or until cancelled for `source`).
    fn run(&self, source: &str, request: &ProcessRequest) -> Result<(i32, String), String> {
        let id = self.process.start(request)?;
        self.running.lock().map_err(|_| "lock")?.insert(source.to_string(), id.clone());
        let mut out = String::new();
        let result = loop {
            match self.process.poll(&id) {
                Ok(poll) => {
                    out.push_str(&poll.output);
                    if poll.done {
                        break Ok((poll.exit_code.unwrap_or(-1), std::mem::take(&mut out)));
                    }
                }
                // Cancelled: the run is gone.
                Err(_) => break Err("Transcription was cancelled".to_string()),
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        };
        self.running.lock().map_err(|_| "lock")?.remove(source);
        result
    }

    /// The source's audio as 16 kHz mono WAV in `work` (WAV as it is; macOS converts the rest).
    fn wav(&self, source: &str, file: &Path, work: &Path) -> Result<PathBuf, String> {
        if file.extension().is_some_and(|e| e.eq_ignore_ascii_case("wav")) {
            return Ok(file.to_path_buf());
        }
        let out = work.join("audio.wav");
        if !cfg!(target_os = "macos") {
            return Err("Transcribing this file needs it as WAV on this computer; Key converts audio on macOS only for now".into());
        }
        let argv = ["/usr/bin/afconvert", "-f", "WAVE", "-d", "LEI16@16000", "-c", "1"].iter().map(|s| s.to_string()).chain([file.to_string_lossy().into_owned(), out.to_string_lossy().into_owned()]).collect();
        let (code, output) = self.run(source, &ProcessRequest { argv, cwd: work.to_path_buf(), ..Default::default() })?;
        if code != 0 || !out.is_file() {
            return Err(format!("Key could not read the audio of this file ({})", output.trim().lines().last().unwrap_or("afconvert failed")));
        }
        Ok(out)
    }

    pub fn transcribe(&self, args: &Json) -> Result<Json, String> {
        let id: String = arg(args, "source")?;
        let language: Option<String> = arg(args, "language")?;
        let model = pick_model(arg::<Option<String>>(args, "model")?.as_deref(), language.as_deref())?;
        if self.running.lock().map_err(|_| "lock")?.contains_key(&id) {
            return Err("This source is being transcribed".into());
        }
        let source = self.store.source(&id)?.ok_or("Source not found")?;
        if !matches!(source.kind.as_str(), "video" | "audio") {
            return Err("Only video and audio sources can be transcribed".into());
        }
        let file = source.file_path().filter(|p| p.is_file()).ok_or("This source has no audio file in the library to transcribe")?;
        let engine = self.resolver.engine()?;
        let model_path = self.resolver.model(model.id)?;
        let work = std::env::temp_dir().join(format!("key-transcribe-{}-{}", std::process::id(), id.chars().filter(|c| c.is_ascii_alphanumeric()).collect::<String>()));
        std::fs::create_dir_all(&work).map_err(|e| e.to_string())?;
        let result = (|| {
            let wav = self.wav(&id, &file, &work)?;
            let mut argv: Vec<String> = vec![engine.to_string_lossy().into(), "transcribe".into(), wav.to_string_lossy().into(), "--format".into(), "json".into(), "--model".into(), model_path.to_string_lossy().into(), "--quiet".into()];
            if let Some(lang) = language.as_deref().filter(|_| model.id == key_models::SPEECH_MULTILINGUAL) {
                argv.extend(["--language".into(), lang.to_string()]);
            }
            let (code, output) = self.run(&id, &ProcessRequest { argv, cwd: work.clone(), ..Default::default() })?;
            if code != 0 {
                return Err(format!("The transcription failed: {}", output.trim().lines().last().unwrap_or("no output")));
            }
            cues::parse(&output)
        })();
        let _ = std::fs::remove_dir_all(&work);
        let transcribed = result?;
        let detected = transcribed.languages.first().cloned().or(language.clone()).filter(|l| l != "auto");
        let transcript = Transcript { language: detected.clone(), label: Some(format!("Transcribed on this Mac ({})", model.label)), auto_generated: true, provider: "key".into(), via: "nemo-speech".into(), ..Default::default() };
        let kept = self.store.attach_transcript(&id, transcribed.cues, "json", transcript)?;
        Ok(json!({ "source": id, "cues": kept, "language": detected, "model": model.id }))
    }

    fn cancel(&self, args: &Json) -> Result<Json, String> {
        let id: String = arg(args, "source")?;
        let run = self.running.lock().map_err(|_| "lock")?.remove(&id);
        if let Some(run) = &run {
            self.process.cancel(run)?;
        }
        Ok(json!({ "cancelled": run.is_some() }))
    }
}

impl Instance for Transcriber {
    fn dispatch(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        Some(match command {
            "transcribe_media" => self.transcribe(args),
            "transcribe_cancel" => self.cancel(args),
            "transcribe_models" => {
                let models = Models::from_env();
                Ok(json!({
                    "engine": models.status(key_models::SPEECH_ENGINE).ok(),
                    "models": MODELS.iter().map(|m| json!({ "model": m, "status": models.status(m.id).ok() })).collect::<Vec<_>>(),
                }))
            }
            _ => return None,
        })
    }
}
