//! The system's voices and speech programs: one sentence at a time, stopped as soon as the
//! player's state changes under it.

#[cfg(all(unix, not(target_os = "macos"), not(target_arch = "wasm32")))]
use crate::MAX_UTTERANCE;
#[cfg(any(unix, windows, test))]
use crate::lang::plain_tag;
#[cfg(any(all(unix, not(target_os = "macos")), test))]
use crate::{MAX_RATE, MIN_RATE};

/// Words per minute at speed 1.0 (`say` and `espeak` both default to about this).
#[cfg(not(target_arch = "wasm32"))]
const BASE_WPM: f32 = 180.0;

/// The primary language subtag of a plain tag, lowercased (`ru-RU` gives `ru`). `None` for tags
/// without a two- or three-letter language, such as Word's `x-none`.
#[cfg(any(unix, windows, test))]
fn primary_tag(tag: &str) -> Option<String> {
    let t = plain_tag(tag)?;
    t.split('-').next().filter(|p| (2..=3).contains(&p.len()) && p.chars().all(|c| c.is_ascii_alphabetic())).map(str::to_ascii_lowercase)
}

/// The language to ask the speech program for, or `None` to keep its default voice: only when
/// `lang` isn't the language the default voice speaks (`default`, a primary subtag) already.
#[cfg(any(unix, test))]
fn voice_language(lang: Option<&str>, default: &str) -> Option<String> {
    lang.and_then(primary_tag).filter(|p| !p.eq_ignore_ascii_case(default))
}

/// The arguments of `espeak-ng`/`espeak`: the speed, the voice for `lang` unless it's English
/// (espeak's default voice), and `--stdin`.
#[cfg(any(all(unix, not(target_os = "macos")), test))]
fn espeak_args(wpm: &str, lang: Option<&str>) -> Vec<String> {
    let mut a = vec!["-s".to_string(), wpm.to_string()];
    if let Some(p) = voice_language(lang, "en") {
        a.push("-v".into());
        a.push(p);
    }
    a.push("--stdin".into());
    a
}

/// The voices in `say -v '?'`'s `listing`: each line is `Name   ll_RR   # sample sentence`, and
/// names may contain spaces. Gives (name, lowercased `ll_rr` code) pairs.
#[cfg(any(target_os = "macos", test))]
fn mac_voices(listing: &str) -> impl Iterator<Item = (String, String)> + '_ {
    listing.lines().filter_map(|line| {
        let line = line.split('#').next().unwrap_or("");
        let words: Vec<&str> = line.split_whitespace().collect();
        let at = words.iter().skip(1).position(|w| {
            let mut p = w.split('_');
            p.next().is_some_and(|l| (2..=3).contains(&l.len()) && l.chars().all(|c| c.is_ascii_lowercase()))
                && p.next().is_some_and(|r| !r.is_empty())
        })? + 1;
        Some((words.get(..at)?.join(" "), words.get(at)?.to_ascii_lowercase()))
    })
}

/// macOS's novelty voices (sound effects and singing), never chosen to read a document.
#[cfg(any(target_os = "macos", test))]
const MAC_NOVELTY_VOICES: &[&str] = &[
    "Albert",
    "Bad News",
    "Bahh",
    "Bells",
    "Boing",
    "Bubbles",
    "Cellos",
    "Deranged",
    "Good News",
    "Hysterical",
    "Jester",
    "Organ",
    "Pipe Organ",
    "Superstar",
    "Trinoids",
    "Whisper",
    "Wobble",
    "Zarvox",
];

/// The voice `say` should use for `lang`, or `None` to keep the system voice: `None` when the
/// system voice already speaks the language (`default`, a primary subtag) or no voice does, else
/// the first voice in `listing` for the language, one of the same region first, never a novelty voice.
#[cfg(any(target_os = "macos", test))]
fn mac_voice(lang: &str, listing: &str, default: &str) -> Option<String> {
    let primary = voice_language(Some(lang), default)?;
    let tag = plain_tag(lang)?.replace('-', "_").to_ascii_lowercase();
    let mut first = None;
    for (name, code) in mac_voices(listing) {
        if code.split('_').next() != Some(primary.as_str()) || MAC_NOVELTY_VOICES.contains(&name.as_str()) {
            continue;
        }
        if code == tag {
            return Some(name);
        }
        first.get_or_insert(name);
    }
    first
}

/// The language (primary subtag) of the system voice: the `selected` voice's in `listing`, else
/// the `locale`'s (`ru_RU`, `ru_RU.UTF-8`), else English.
#[cfg(any(target_os = "macos", test))]
fn mac_default_language(selected: Option<&str>, listing: &str, locale: Option<&str>) -> String {
    let voice = selected
        .and_then(|v| mac_voices(listing).find(|(name, _)| name == v.trim()))
        .and_then(|(_, code)| code.split('_').next().map(str::to_string));
    let locale = || locale.and_then(|l| l.split(['_', '-', '.', '@']).next()).and_then(primary_tag);
    voice.or_else(locale).unwrap_or_else(|| "en".into())
}

/// The language of the voice `say` uses by default (asked once).
#[cfg(target_os = "macos")]
fn mac_default_voice_language() -> &'static str {
    static LANG: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    LANG.get_or_init(|| {
        let read = |args: &[&str]| {
            std::process::Command::new("defaults")
                .args(args)
                .output()
                .ok()
                .filter(|o| o.status.success())
                .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        };
        let voice = read(&["read", "com.apple.speech.voice.prefs", "SelectedVoiceName"]);
        let locale = read(&["read", "-g", "AppleLocale"]).or_else(|| std::env::var("LANG").ok());
        mac_default_language(voice.as_deref(), mac_voice_listing(), locale.as_deref())
    })
}

#[cfg(all(unix, not(target_os = "macos"), not(target_arch = "wasm32")))]
mod ssip;

/// What Read Aloud says when the system has none of the speech programs it knows.
#[cfg(not(target_arch = "wasm32"))]
const MISSING_PROGRAM: &str = if cfg!(all(unix, not(target_os = "macos"))) {
    "Read Aloud needs a speech program: install espeak-ng or Speech Dispatcher from your distribution's packages"
} else {
    "Read Aloud couldn't find the system's speech program"
};

/// Read Aloud's speed (1 = normal) as Speech Dispatcher's rate, -100 to 100 with 0 the voice's
/// normal speed: the slowest speed is -50 and the fastest 100.
#[cfg(any(all(unix, not(target_os = "macos")), test))]
fn spd_rate(rate: f32) -> i32 {
    let rate = if rate.is_finite() { rate.clamp(MIN_RATE, MAX_RATE) } else { 1.0 };
    let scaled = if rate >= 1.0 { (rate - 1.0) / (MAX_RATE - 1.0) * 100.0 } else { (rate - 1.0) * 100.0 };
    scaled.round().clamp(-100.0, 100.0) as i32
}

/// Say one sentence through Speech Dispatcher ([`ssip`]), in the sentence's language whenever it
/// has one, region included (its voices are per region: `en-GB`, `pt-BR`). Its default language is
/// its own setting (`en-US` unless configured), which SSIP can't ask for, so English is named too.
/// `None` when Speech Dispatcher isn't installed.
#[cfg(all(unix, not(target_os = "macos"), not(target_arch = "wasm32")))]
fn speak_dispatcher(text: &str, lang: Option<&str>, rate: f32, changed: &dyn Fn() -> bool) -> Option<Spoken> {
    let stream = match ssip::connect(changed) {
        ssip::Connection::Open(s) => s,
        ssip::Connection::Missing => return None,
        ssip::Connection::Interrupted => return Some(Spoken::Interrupted),
        ssip::Connection::Unreachable(why) => return Some(Spoken::Failed(format!("Read Aloud couldn't reach Speech Dispatcher: {why}"))),
    };
    let lang = dispatcher_language(lang);
    let req = ssip::Request { text, rate: spd_rate(rate), lang: lang.as_deref() };
    Some(dispatcher_spoken(ssip::converse(&stream, &req, changed)))
}

/// How a sentence Speech Dispatcher handled ended, for the worker.
#[cfg(all(unix, not(target_os = "macos"), not(target_arch = "wasm32")))]
fn dispatcher_spoken(outcome: std::io::Result<ssip::Outcome>) -> Spoken {
    match outcome {
        Ok(ssip::Outcome::Done) => Spoken::Done,
        Ok(ssip::Outcome::Interrupted) => Spoken::Interrupted,
        Ok(ssip::Outcome::Halted) => Spoken::Halted(HALTED_BY_OTHER.into()),
        Ok(ssip::Outcome::NotStarted) => Spoken::Halted(NOT_STARTED.into()),
        Err(e) => Spoken::Failed(format!("Read Aloud couldn't use Speech Dispatcher: {e}")),
    }
}

/// Why reading paused when another program cancelled or paused the sentence.
#[cfg(all(unix, not(target_os = "macos"), not(target_arch = "wasm32")))]
const HALTED_BY_OTHER: &str =
    "Speech Dispatcher kept stopping the sentence for another program (a screen reader, or a stop for every program): press Play to go on";

/// Why reading paused when Speech Dispatcher never began the sentence.
#[cfg(all(unix, not(target_os = "macos"), not(target_arch = "wasm32")))]
const NOT_STARTED: &str =
    "Speech Dispatcher didn't start the sentence (other speech may be queued before it, or its speech module may be stuck): press Play to try again";

#[cfg(all(unix, not(target_os = "macos"), not(target_arch = "wasm32")))]
thread_local! {
    /// Neither espeak command was found during this reading (the worker thread lives as long as
    /// one reading): the next sentences go straight to Speech Dispatcher.
    static NO_ESPEAK: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// The language tag Speech Dispatcher is given for a sentence in `lang`: its language and region,
/// as SSIP's `SET LANGUAGE` takes them (`sr-Latn-RS` gives `sr-RS`, `zh-Hant-TW` gives `zh-TW`),
/// when it names a language (Word's `x-none` doesn't).
#[cfg(any(all(unix, not(target_os = "macos"), not(target_arch = "wasm32")), test))]
fn dispatcher_language(lang: Option<&str>) -> Option<String> {
    let tag = lang.and_then(plain_tag)?;
    let primary = primary_tag(tag)?;
    let region = tag
        .split('-')
        .skip(1)
        .take(2)
        .find(|t| (t.len() == 2 && t.chars().all(|c| c.is_ascii_alphabetic())) || (t.len() == 3 && t.chars().all(|c| c.is_ascii_digit())));
    Some(match region {
        Some(r) => format!("{primary}-{}", r.to_ascii_uppercase()),
        None => primary,
    })
}

/// Should `speak` say the sentence again with the default voice? When it gave the program a voice
/// and the program then exited with a failure: espeak-ng does that, silently, for a voice it
/// doesn't know, and a missing voice must never mean silence. `exited_ok` is `None` when the
/// program didn't exit on its own (stopped, or never started).
#[cfg(any(not(target_arch = "wasm32"), test))]
fn retry_without_voice(gave_voice: bool, exited_ok: Option<bool>) -> bool {
    gave_voice && exited_ok == Some(false)
}

/// The names `say` can voice, as `say -v '?'` lists them (asked once).
#[cfg(target_os = "macos")]
fn mac_voice_listing() -> &'static str {
    static LISTING: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    LISTING.get_or_init(|| {
        std::process::Command::new("say").args(["-v", "?"]).output().map(|o| String::from_utf8_lossy(&o.stdout).into_owned()).unwrap_or_default()
    })
}

/// How a sentence ended.
#[cfg(not(target_arch = "wasm32"))]
pub(crate) enum Spoken {
    Done,
    Interrupted,
    /// Another program stopped the sentence: reading pauses on it, saying why.
    #[cfg_attr(not(all(unix, not(target_os = "macos"))), allow(dead_code))]
    Halted(String),
    Failed(String),
}

/// Windows PowerShell by its full path, `<SystemRoot>\System32\WindowsPowerShell\v1.0\powershell.exe`
/// (`C:\Windows` when `SystemRoot` is unset), rather than whichever `powershell` the program search
/// finds first.
#[cfg(any(target_os = "windows", test))]
fn windows_powershell(system_root: Option<std::ffi::OsString>) -> std::path::PathBuf {
    let root = system_root.filter(|r| !r.is_empty()).unwrap_or_else(|| "C:\\Windows".into());
    std::path::Path::new(&root).join("System32").join("WindowsPowerShell").join("v1.0").join("powershell.exe")
}

/// Win32 `CREATE_NO_WINDOW` process creation flag: a console program starts without a console window.
#[cfg(any(target_os = "windows", test))]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// How Read Aloud starts Windows PowerShell to speak at `rate`: the program, its arguments and
/// its process creation flags. `speak` builds its `Command` from exactly this; std can't read
/// creation flags back from a `Command`, so the tests check this value instead.
#[cfg(any(target_os = "windows", test))]
struct WindowsSpeech {
    program: std::path::PathBuf,
    args: [String; 4],
    creation_flags: u32,
}

#[cfg(any(target_os = "windows", test))]
fn windows_speech(system_root: Option<std::ffi::OsString>, rate: f32, lang: Option<&str>, named: bool) -> WindowsSpeech {
    // SAPI rate: -10 (a third of normal speed) … 10 (three times).
    let r = ((rate.ln() / 3f32.ln()) * 10.0).round().clamp(-10.0, 10.0) as i64;
    // The voice of the sentence's language, when one is installed (the default voice would spell
    // out Cyrillic, Greek… letters one by one), but only when the user's default voice doesn't
    // speak that language already, in any region. The tag is `primary_tag`-clean, so it can't end
    // the quote. A voice the user chose comes in `KEY_SPEECH_VOICE`, so its name is never part of
    // the script either.
    let voice = if named {
        "try { $s.SelectVoice($env:KEY_SPEECH_VOICE) } catch { }; ".to_string()
    } else {
        lang.and_then(primary_tag).map_or_else(String::new, |p| {
        format!(
            "if ($s.Voice.Culture.TwoLetterISOLanguageName -ne '{p}') {{ $v = $s.GetInstalledVoices() | Where-Object {{ $_.Enabled -and $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq '{p}' }} | Select-Object -First 1; if ($v) {{ $s.SelectVoice($v.VoiceInfo.Name) }} }}; "
        )
        })
    };
    // The sentence arrives on stdin as UTF-8 bytes; `[Console]::In` would decode them with the
    // console's code page (Cyrillic became `?` and the voice read single letters), so read the raw
    // stream and decode it as UTF-8. The text itself is never part of the script.
    let script = format!(
        "Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.Rate = {r}; {voice}$m = New-Object System.IO.MemoryStream; [Console]::OpenStandardInput().CopyTo($m); $s.Speak([System.Text.Encoding]::UTF8.GetString($m.ToArray()))"
    );
    WindowsSpeech {
        program: windows_powershell(system_root),
        args: ["-NoProfile".into(), "-NonInteractive".into(), "-Command".into(), script],
        // PowerShell is a console program: without this, every sentence flashes a console window
        // over the document (#1122).
        creation_flags: CREATE_NO_WINDOW,
    }
}

/// What the user chose instead of the automatic voice: a voice by name, or their own speech
/// command.
#[cfg(not(target_arch = "wasm32"))]
#[derive(Clone, Debug, Default)]
pub(crate) struct Choice {
    pub voice: Option<String>,
    pub command: Option<String>,
}

/// A voice name that is safe to hand to a speech program as an argument: never an option, no
/// control characters, at most 100 characters (a name from settings is still input).
#[cfg(any(not(target_arch = "wasm32"), test))]
fn plain_voice(voice: &str) -> Option<&str> {
    let v = voice.trim();
    (!v.is_empty() && v.chars().count() <= 100 && !v.starts_with('-') && !v.chars().any(char::is_control)).then_some(v)
}

/// A new reading: what the worker learnt about the system's speech programs is forgotten.
#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn new_reading() {
    #[cfg(all(unix, not(target_os = "macos")))]
    NO_ESPEAK.set(false);
}

/// Speak one sentence with the user's speech command or the system's speech program, stopping
/// early when `changed()`. When the program fails with the sentence's voice, the default voice
/// says it instead.
#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn speak(text: &str, lang: Option<&str>, rate: f32, choice: &Choice, changed: &dyn Fn() -> bool) -> Spoken {
    if let Some(command) = choice.command.as_deref() {
        return speak_command(command, text, lang, rate, choice.voice.as_deref(), changed);
    }
    let voice = choice.voice.as_deref().and_then(plain_voice);
    let (spoken, gave_voice, exited_ok) = speak_with(text, lang, voice, rate, changed);
    if retry_without_voice(gave_voice, exited_ok) {
        return speak_with(text, None, None, rate, changed).0;
    }
    spoken
}

/// [`speak`] in `voice` (else `lang`'s voice) once: how it ended, whether the program was given a
/// voice, and whether it exited successfully (`None` when it didn't exit on its own).
#[cfg(not(target_arch = "wasm32"))]
fn speak_with(text: &str, lang: Option<&str>, voice: Option<&str>, rate: f32, changed: &dyn Fn() -> bool) -> (Spoken, bool, Option<bool>) {
    use std::process::Command;
    let wpm = ((BASE_WPM * rate).round() as i64).to_string();
    // The text goes in on stdin so it can never be taken for an option. Each try is a program
    // and whether it was given a voice.
    let mut tries: Vec<(Command, bool)> = Vec::new();
    #[cfg(target_os = "macos")]
    {
        let mut c = Command::new("say");
        c.args(["-r", &wpm]);
        let voice = voice.map(str::to_string).or_else(|| lang.and_then(|l| mac_voice(l, mac_voice_listing(), mac_default_voice_language())));
        if let Some(voice) = &voice {
            c.args(["-v", voice.as_str()]);
        }
        tries.push((c, voice.is_some()));
    }
    #[cfg(target_os = "windows")]
    {
        let w = windows_speech(std::env::var_os("SystemRoot"), rate, lang, voice.is_some());
        let mut c = Command::new(&w.program);
        c.args(&w.args);
        if let Some(v) = voice {
            c.env("KEY_SPEECH_VOICE", v);
        }
        std::os::windows::process::CommandExt::creation_flags(&mut c, w.creation_flags);
        tries.push((c, voice.is_some() || lang.and_then(primary_tag).is_some()));
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let programs: &[&str] = if NO_ESPEAK.get() { &[] } else { &["espeak-ng", "espeak"] };
        for prog in programs {
            let args = match voice {
                Some(v) => vec!["-s".to_string(), wpm.clone(), "-v".into(), v.to_string(), "--stdin".into()],
                None => espeak_args(&wpm, lang),
            };
            let voiced = args.iter().any(|a| a == "-v");
            let mut c = Command::new(prog);
            c.args(args);
            tries.push((c, voiced));
        }
    }
    let _ = (&wpm, lang, voice);
    let mut child = None;
    let mut not_found = true;
    let mut last_err = String::from("no speech program on this system");
    for (c, voiced) in tries {
        match spawn_with_text(c, text) {
            Ok(ch) => {
                child = Some((ch, voiced));
                break;
            }
            Err(e) => {
                not_found &= e.kind() == std::io::ErrorKind::NotFound;
                last_err = e.to_string();
            }
        }
    }
    let Some((child, voiced)) = child else {
        // Speech Dispatcher, which many desktops install without the espeak command.
        #[cfg(all(unix, not(target_os = "macos")))]
        if not_found {
            NO_ESPEAK.set(true);
            if let Some(spoken) = speak_dispatcher(text, lang, rate, changed) {
                return (spoken, false, None);
            }
        }
        let message = if not_found { MISSING_PROGRAM.to_string() } else { format!("Read Aloud couldn't start the speech program: {last_err}") };
        return (Spoken::Failed(message), false, None);
    };
    let (spoken, exited_ok) = wait_spoken(child, false, changed);
    (spoken, voiced, exited_ok)
}

/// Start `c` with `text` on its stdin (closed after it, which tells the program the text is
/// complete) and its output thrown away.
#[cfg(not(target_arch = "wasm32"))]
fn spawn_with_text(mut c: std::process::Command, text: &str) -> std::io::Result<std::process::Child> {
    use std::io::Write;
    use std::process::Stdio;
    let mut child = c.stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null()).spawn()?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(text.as_bytes());
    }
    Ok(child)
}

/// Wait for a speaking program to finish, stopping it (and, for a shell command, everything it
/// started) as soon as `changed()`. Gives how it ended and whether it exited successfully.
#[cfg(not(target_arch = "wasm32"))]
fn wait_spoken(mut child: std::process::Child, group: bool, changed: &dyn Fn() -> bool) -> (Spoken, Option<bool>) {
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return (Spoken::Done, Some(status.success())),
            Ok(None) => {}
            Err(e) => return (Spoken::Failed(e.to_string()), None),
        }
        if changed() {
            #[cfg(unix)]
            if group {
                // The command runs in its own process group: a pipeline (`piper | aplay`) stops whole.
                let _ = std::process::Command::new("kill")
                    .args(["-TERM", "--", &format!("-{}", child.id())])
                    .stdout(std::process::Stdio::null())
                    .stderr(std::process::Stdio::null())
                    .status();
            }
            let _ = group;
            let _ = child.kill();
            let _ = child.wait();
            return (Spoken::Interrupted, None);
        }
        std::thread::sleep(std::time::Duration::from_millis(30));
    }
}

/// The shell and its arguments that run the user's speech `command`.
#[cfg(any(not(target_arch = "wasm32"), test))]
fn command_shell(command: &str) -> (&'static str, [&str; 2]) {
    if cfg!(windows) { ("cmd", ["/C", command]) } else { ("sh", ["-c", command]) }
}

/// The environment the user's speech command gets: the sentence's language (empty when unknown),
/// the speed (1 = normal) and as words per minute, and the chosen voice (empty when none).
#[cfg(any(not(target_arch = "wasm32"), test))]
fn command_env(lang: Option<&str>, rate: f32, voice: Option<&str>) -> [(&'static str, String); 4] {
    let wpm = (BASE_WPM * rate).round() as i64;
    [
        ("KEY_SPEECH_LANG", lang.and_then(plain_tag).unwrap_or("").to_string()),
        ("KEY_SPEECH_RATE", format!("{rate:.2}")),
        ("KEY_SPEECH_WPM", wpm.to_string()),
        ("KEY_SPEECH_VOICE", voice.and_then(plain_voice).unwrap_or("").to_string()),
    ]
}

/// Speak one sentence through the user's own speech command (a local or self-hosted
/// text-to-speech program). The sentence is never part of the command: it arrives on stdin.
#[cfg(not(target_arch = "wasm32"))]
fn speak_command(command: &str, text: &str, lang: Option<&str>, rate: f32, voice: Option<&str>, changed: &dyn Fn() -> bool) -> Spoken {
    let (shell, args) = command_shell(command);
    let mut c = std::process::Command::new(shell);
    c.args(args).envs(command_env(lang, rate, voice));
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut c, 0);
    #[cfg(target_os = "windows")]
    std::os::windows::process::CommandExt::creation_flags(&mut c, CREATE_NO_WINDOW);
    let child = match spawn_with_text(c, text) {
        Ok(child) => child,
        Err(e) => return Spoken::Failed(format!("Read Aloud couldn't start your speech command: {e}")),
    };
    match wait_spoken(child, true, changed) {
        (Spoken::Done, Some(false)) => Spoken::Failed("Your speech command failed: check it in Read Aloud's settings".into()),
        (spoken, _) => spoken,
    }
}

/// A voice the system can speak with.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Voice {
    /// What [`crate::Player::set_voice`] takes.
    pub id: String,
    /// The name to show.
    pub name: String,
    /// Its language, as the system lists it (`en_US`, `en-us`, `en-US`).
    pub lang: String,
}

/// The system's voices for reading (never macOS's novelty voices), in the system's order. Empty
/// when the system has none of the speech programs Read Aloud knows, or in the browser.
pub fn voices() -> Vec<Voice> {
    #[cfg(target_os = "macos")]
    {
        mac_voices(mac_voice_listing())
            .filter(|(name, _)| !MAC_NOVELTY_VOICES.contains(&name.as_str()))
            .map(|(name, code)| Voice { id: name.clone(), lang: code_tag(&code), name })
            .collect()
    }
    #[cfg(target_os = "windows")]
    {
        let w = windows_speech(std::env::var_os("SystemRoot"), 1.0, None, false);
        let script = "Add-Type -AssemblyName System.Speech; (New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() | Where-Object { $_.Enabled } | ForEach-Object { $_.VoiceInfo.Name + '|' + $_.VoiceInfo.Culture.Name }";
        let mut c = std::process::Command::new(&w.program);
        c.args(["-NoProfile", "-NonInteractive", "-Command", script]);
        std::os::windows::process::CommandExt::creation_flags(&mut c, w.creation_flags);
        let listing = c.output().map(|o| String::from_utf8_lossy(&o.stdout).into_owned()).unwrap_or_default();
        listing
            .lines()
            .filter_map(|l| l.trim().split_once('|'))
            .map(|(name, lang)| Voice { id: name.to_string(), name: name.to_string(), lang: lang.to_string() })
            .collect()
    }
    #[cfg(all(unix, not(target_os = "macos"), not(target_arch = "wasm32")))]
    {
        ["espeak-ng", "espeak"]
            .iter()
            .find_map(|prog| std::process::Command::new(prog).arg("--voices").output().ok().filter(|o| o.status.success()))
            .map(|o| espeak_voices(&String::from_utf8_lossy(&o.stdout)))
            .unwrap_or_default()
    }
    #[cfg(target_arch = "wasm32")]
    {
        Vec::new()
    }
}

/// `say`'s `ll_rr` language code as a BCP 47 tag (`en_us` gives `en-US`).
#[cfg(any(target_os = "macos", test))]
fn code_tag(code: &str) -> String {
    let mut parts = code.split('_');
    let lang = parts.next().unwrap_or("").to_ascii_lowercase();
    match parts.next() {
        Some(region) => format!("{lang}-{}", region.to_ascii_uppercase()),
        None => lang,
    }
}

/// The voices in `espeak-ng --voices`' `listing`: a header, then `Pty Language Age/Gender
/// VoiceName File Other-languages` per line. The language is what `-v` takes.
#[cfg(any(all(unix, not(target_os = "macos"), not(target_arch = "wasm32")), test))]
fn espeak_voices(listing: &str) -> Vec<Voice> {
    listing
        .lines()
        .skip(1)
        .filter_map(|line| {
            let cols: Vec<&str> = line.split_whitespace().collect();
            let (lang, name) = (cols.get(1)?, cols.get(3)?);
            Some(Voice { id: lang.to_string(), name: name.replace('_', " "), lang: lang.to_string() })
        })
        .collect()
}

#[cfg(test)]
mod tests;
