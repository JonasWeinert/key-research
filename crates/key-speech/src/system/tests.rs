use super::*;

#[test]
fn powershell_is_launched_from_the_system_folder() {
    let tail = std::path::Path::new("System32").join("WindowsPowerShell").join("v1.0").join("powershell.exe");
    let p = windows_powershell(Some("D:\\Win".into()));
    assert!(p.starts_with("D:\\Win") && p.ends_with(&tail), "{}", p.display());
    // No SystemRoot, or an empty one: the default Windows folder.
    for root in [None, Some("".into())] {
        let p = windows_powershell(root);
        assert!(p.starts_with("C:\\Windows") && p.ends_with(&tail), "{}", p.display());
    }
}

#[test]
fn powershell_starts_without_a_console_window() {
    // The flags `speak` passes to `creation_flags` (std can't read them back from the
    // `Command`): Win32's CREATE_NO_WINDOW (0x0800_0000), or every sentence flashes a
    // console (#1122).
    let w = windows_speech(Some("D:\\Win".into()), 1.0, None, false);
    assert_eq!(w.creation_flags, 0x0800_0000);
    assert_eq!(w.program, windows_powershell(Some("D:\\Win".into())));
    assert_eq!(w.args[..3], ["-NoProfile", "-NonInteractive", "-Command"]);
    assert!(w.args[3].contains("$s.Rate = 0;"), "{}", w.args[3]);
    assert!(windows_speech(None, 3.0, None, false).args[3].contains("$s.Rate = 10;"));
}

#[cfg(all(unix, not(target_os = "macos")))]
#[test]
fn a_sentence_that_never_began_says_so_not_another_program() {
    // No begin event within the queue bound: no other program need be involved, so the
    // message names the sentence not starting, not another program stopping it.
    let halted = |o| match dispatcher_spoken(Ok(o)) {
        Spoken::Halted(m) => m,
        _ => String::new(),
    };
    assert_eq!(halted(ssip::Outcome::NotStarted), NOT_STARTED);
    assert!(!NOT_STARTED.contains("another program"));
    assert_eq!(halted(ssip::Outcome::Halted), HALTED_BY_OTHER);
}

#[test]
fn windows_script_reads_utf8_and_picks_the_voice() {
    let w = windows_speech(None, 1.0, Some("ru"), false);
    let script = &w.args[3];
    assert!(script.contains("UTF8"), "{script}");
    assert!(script.contains("GetInstalledVoices") && script.contains("SelectVoice"), "{script}");
    assert!(script.contains("'ru'"), "{script}");
    // The default voice when the language is unknown, and no voice code at all.
    let d = windows_speech(None, 1.0, None, false);
    assert!(d.args[3].contains("UTF8") && !d.args[3].contains("SelectVoice"), "{}", d.args[3]);
    // The sentence is never in the script: it arrives on stdin.
    assert!(!windows_speech(None, 1.0, Some("ru-RU"), false).args[3].contains("Привет"));
    // A tag that isn't a plain language tag is dropped, not put in the script.
    let h = windows_speech(None, 1.0, Some("ru'; Remove-Item x; '"), false);
    assert!(!h.args[3].contains("Remove-Item"), "{}", h.args[3]);
}

#[test]
fn espeak_gets_the_language() {
    assert_eq!(espeak_args("180", Some("ru-RU")), ["-s", "180", "-v", "ru", "--stdin"]);
    assert_eq!(espeak_args("180", Some("uk")), ["-s", "180", "-v", "uk", "--stdin"]);
    assert_eq!(espeak_args("180", None), ["-s", "180", "--stdin"]);
    assert_eq!(espeak_args("180", Some("--evil")), ["-s", "180", "--stdin"]);
    assert_eq!(espeak_args("180", Some("hu-HU")), ["-s", "180", "-v", "hu", "--stdin"]);
}

#[test]
fn speech_dispatcher_rate_follows_the_speed() {
    assert_eq!(spd_rate(1.0), 0);
    assert_eq!(spd_rate(MIN_RATE), -50);
    assert_eq!(spd_rate(MAX_RATE), 100);
    assert_eq!(spd_rate(2.0), 50);
    assert_eq!(spd_rate(10.0), 100);
    assert_eq!(spd_rate(0.0), -50);
    assert_eq!(spd_rate(f32::NAN), 0);
    assert_eq!(spd_rate(1.5), 25);
}

#[test]
fn speech_dispatcher_keeps_the_region() {
    let tag = |t| dispatcher_language(Some(t));
    assert_eq!(tag("en-GB").as_deref(), Some("en-GB"));
    assert_eq!(tag(" pt-BR ").as_deref(), Some("pt-BR"));
    assert_eq!(tag("zh-TW").as_deref(), Some("zh-TW"));
    assert_eq!(tag("hu").as_deref(), Some("hu"));
    assert_eq!(tag("HU-hu").as_deref(), Some("hu-HU"));
    // SSIP takes language and region: script and variant subtags are left out.
    assert_eq!(tag("sr-Latn-RS").as_deref(), Some("sr-RS"));
    assert_eq!(tag("zh-Hant-TW").as_deref(), Some("zh-TW"));
    assert_eq!(tag("es-419").as_deref(), Some("es-419"));
    assert_eq!(tag("de-CH-1996").as_deref(), Some("de-CH"));
    assert_eq!(tag("sr-Cyrl").as_deref(), Some("sr"));
    assert_eq!(dispatcher_language(Some("x-none")), None);
    assert_eq!(dispatcher_language(Some("hu\r\nQUIT")), None);
    assert_eq!(dispatcher_language(None), None);
}

#[test]
fn english_text_keeps_the_default_voice() {
    // Word writes `en-US` on almost every run: espeak's default voice is English already, so
    // no `-v` (as before #1843), and Word's language-less `x-none` is no voice either.
    assert_eq!(espeak_args("180", Some("en-US")), ["-s", "180", "--stdin"]);
    assert_eq!(espeak_args("180", Some("en-GB")), ["-s", "180", "--stdin"]);
    assert_eq!(espeak_args("180", Some("x-none")), ["-s", "180", "--stdin"]);
    // Windows: the user's default voice stays when it already speaks the language, any region.
    let script = &windows_speech(None, 1.0, Some("en-US"), false).args[3];
    let guard = script.find("if ($s.Voice.Culture.TwoLetterISOLanguageName -ne 'en')");
    let pick = script.find("GetInstalledVoices");
    assert!(guard.is_some() && pick.is_some() && guard < pick, "{script}");
}

#[test]
fn macos_keeps_the_system_voice_for_its_language() {
    // Current macOS lists its novelty voices first, in alphabetical order.
    let list = "Albert              en_US    # Hello! My name is Albert.\n\
                    Bad News            en_US    # The light you see at the end of the tunnel.\n\
                    Bahh                en_US    # Do not pull the wool over my eyes.\n\
                    Samantha            en_US    # Hello! My name is Samantha.\n\
                    Milena              ru_RU    # Здравствуйте!\n";
    // English text with an English system voice: no `-v`, so `say` keeps the user's voice.
    assert_eq!(mac_voice("en-US", list, "en"), None);
    assert_eq!(mac_voice("en", list, "en"), None);
    // English text on a Russian system: an English voice, never a novelty one.
    assert_eq!(mac_voice("en-US", list, "ru").as_deref(), Some("Samantha"));
    assert_eq!(mac_voice("en-US", "Albert en_US # Hi\nBahh en_US # Hi\n", "ru"), None);
    // The system voice's language: the chosen voice's, else the locale's, else English.
    assert_eq!(mac_default_language(Some("Milena"), list, Some("en_US")), "ru");
    assert_eq!(mac_default_language(Some("Gone"), list, Some("de_DE")), "de");
    assert_eq!(mac_default_language(None, list, Some("ru_RU.UTF-8")), "ru");
    assert_eq!(mac_default_language(None, list, Some("C")), "en");
    assert_eq!(mac_default_language(None, "", None), "en");
}

#[test]
fn a_voice_the_program_lacks_falls_back_to_the_default() {
    // espeak-ng exits with a failure, saying nothing, for a `-v` it doesn't know.
    assert!(retry_without_voice(true, Some(false)));
    // It spoke, it was given no voice, or it was stopped (or never exited on its own).
    assert!(!retry_without_voice(true, Some(true)));
    assert!(!retry_without_voice(false, Some(false)));
    assert!(!retry_without_voice(true, None));
}

#[test]
fn macos_voice_matches_the_language() {
    let list = "Alex                en_US    # Most people recognize me by my voice.\n\
                    Eddy (Russian (Russia)) ru_RU    # Привет!\n\
                    Milena              ru_RU    # Здравствуйте!\n\
                    Samantha            en_US    # Hello!\n\
                    Lesya               uk_UA    # Привіт!\n\
                    Daniel              en_GB    # Hello!\n";
    assert_eq!(mac_voice("ru", list, "en").as_deref(), Some("Eddy (Russian (Russia))"));
    assert_eq!(mac_voice("ru-RU", list, "en").as_deref(), Some("Eddy (Russian (Russia))"));
    assert_eq!(mac_voice("uk", list, "en").as_deref(), Some("Lesya"));
    assert_eq!(mac_voice("en-GB", list, "ru").as_deref(), Some("Daniel"));
    // No voice for the language, or nothing listed: the default voice.
    assert_eq!(mac_voice("el", list, "en"), None);
    assert_eq!(mac_voice("ru", "", "en"), None);
    assert_eq!(mac_voice("ru", "garbage line\n\n  \n", "en"), None);
}

#[test]
fn a_chosen_voice_never_becomes_an_option_or_part_of_a_script() {
    assert_eq!(plain_voice(" Milena "), Some("Milena"));
    assert_eq!(plain_voice("Eddy (Russian (Russia))"), Some("Eddy (Russian (Russia))"));
    assert_eq!(plain_voice("--output=x"), None);
    assert_eq!(plain_voice("a\nb"), None);
    assert_eq!(plain_voice(""), None);
    // Windows takes the name from the environment, never from the script.
    let named = windows_speech(None, 1.0, Some("ru"), true);
    assert!(named.args[3].contains("$env:KEY_SPEECH_VOICE") && !named.args[3].contains("GetInstalledVoices"), "{}", named.args[3]);
}

#[test]
fn the_users_speech_command_gets_the_sentence_settings_in_its_environment() {
    let (shell, args) = command_shell("piper -m en.onnx | aplay");
    assert!(args.contains(&"piper -m en.onnx | aplay"), "{shell} {args:?}");
    let env = command_env(Some("ru-RU"), 2.0, Some("Milena"));
    let get = |k: &str| env.iter().find(|(n, _)| *n == k).map(|(_, v)| v.as_str());
    assert_eq!(get("KEY_SPEECH_LANG"), Some("ru-RU"));
    assert_eq!(get("KEY_SPEECH_VOICE"), Some("Milena"));
    assert!(get("KEY_SPEECH_WPM").and_then(|w| w.parse::<i64>().ok()) > Some(BASE_WPM as i64));
    // A hostile tag or voice is left empty, not passed on.
    let env = command_env(Some("en'; rm -rf ~; '"), 1.0, Some("-x"));
    assert!(env.iter().filter(|(n, _)| *n == "KEY_SPEECH_LANG" || *n == "KEY_SPEECH_VOICE").all(|(_, v)| v.is_empty()));
}

#[test]
fn voice_lists_name_the_language_each_voice_speaks() {
    assert_eq!(code_tag("en_us"), "en-US");
    assert_eq!(code_tag("ru_ru"), "ru-RU");
    let listing = "Pty Language       Age/Gender VoiceName          File                 Other Languages\n 5  af              --/M      Afrikaans          gmw/af\n 5  en-us           --/M      English_(America)  gmw/en-US            (en 2)\n";
    let v = espeak_voices(listing);
    assert_eq!(v.iter().map(|v| (v.id.as_str(), v.name.as_str())).collect::<Vec<_>>(), [("af", "Afrikaans"), ("en-us", "English (America)")]);
}

#[cfg(all(unix, not(target_arch = "wasm32")))]
#[test]
fn stopping_a_speech_command_stops_its_whole_pipeline() {
    // A command that would run for a long time, in a pipeline: interrupted, it ends at once.
    let started = std::time::Instant::now();
    let spoken =
        speak_command("cat > /dev/null; sleep 30 | cat", "One.", None, 1.0, None, &|| started.elapsed() > std::time::Duration::from_millis(200));
    assert!(matches!(spoken, Spoken::Interrupted));
    assert!(started.elapsed() < std::time::Duration::from_secs(10));
    // One that fails says so; one that succeeds is done.
    assert!(matches!(speak_command("cat > /dev/null; exit 3", "One.", None, 1.0, None, &|| false), Spoken::Failed(_)));
    assert!(matches!(speak_command("cat > /dev/null", "One.", None, 1.0, None, &|| false), Spoken::Done));
}
