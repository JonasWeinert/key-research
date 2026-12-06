use crate::player::lock;
use crate::{Backend, MAX_RATE, MAX_SENTENCE, MAX_UTTERANCE, Player, Speakable, State, detect_language, speech_language, split_sentences, tidy};

#[derive(Clone, Debug, PartialEq)]
struct Line(String);

impl Speakable for Line {
    fn text(&self) -> &str {
        &self.0
    }
    fn lang(&self) -> Option<&str> {
        None
    }
}

fn lines(text: &str) -> Vec<Line> {
    split_sentences(text).into_iter().map(|(a, b)| Line(text.chars().skip(a).take(b - a).collect())).collect()
}

#[test]
fn splits_sentences_but_not_abbreviations() {
    let t = "Smith et al. found 3.5 times more (see Fig. 2). J. Smith agreed! Did they? Yes… Pick one, e.g. this one.";
    let spans = split_sentences(t);
    let got: Vec<String> = spans.iter().map(|(a, b)| t.chars().skip(*a).take(b - a).collect()).collect();
    assert_eq!(got, ["Smith et al. found 3.5 times more (see Fig. 2).", "J. Smith agreed!", "Did they?", "Yes…", "Pick one, e.g. this one."]);
}

#[test]
fn long_sentences_are_split() {
    let t = "word ".repeat(400);
    let spans = split_sentences(&t);
    assert!(spans.len() >= 3);
    assert!(spans.iter().all(|(a, b)| b - a <= MAX_SENTENCE + 5));
}

/// A word with no space to split at, or a run of punctuation, is still cut into utterances of
/// at most `MAX_UTTERANCE` characters, covering all of it (#3680).
#[test]
fn sentences_without_spaces_are_split() {
    for t in ["x".repeat(10_000), "!".repeat(10_000), format!("Go {} now.", "a.".repeat(5_000))] {
        let spans = split_sentences(&t);
        assert!(spans.len() >= 8, "{} spans", spans.len());
        assert!(spans.iter().all(|(a, b)| a < b && b - a <= MAX_UTTERANCE));
        assert_eq!(spans.first().map(|s| s.0), Some(0));
        assert_eq!(spans.last().map(|s| s.1), Some(t.chars().count()));
        assert!(spans.windows(2).all(|w| w[0].1 <= w[1].0));
    }
}

#[test]
fn tidy_removes_citation_leftovers() {
    assert_eq!(tidy("as shown  ( ) ."), "as shown.");
    assert_eq!(tidy("as shown [] , and"), "as shown, and");
    assert_eq!(tidy(" a ( ( [ ] ) ) b ( x ) [ ) ] ; "), "a b ( x ) [ ) ];");
}

/// The tidy that ran replacements until nothing changed, kept to check the one-pass tidy gives
/// the same text.
fn tidy_by_replacing(s: &str) -> String {
    let mut t: String = s.split_whitespace().collect::<Vec<_>>().join(" ");
    loop {
        let before = t.len();
        for (from, to) in [("()", ""), ("[]", ""), ("( )", ""), ("[ ]", ""), (" .", "."), (" ,", ","), (" ;", ";"), (" :", ":"), ("  ", " ")] {
            t = t.replace(from, to);
        }
        if t.len() == before {
            break;
        }
    }
    t.trim().to_string()
}

#[test]
fn tidy_matches_replacing_until_nothing_changes() {
    let alphabet = ['(', ')', '[', ']', ' ', ' ', '\t', '\u{a0}', '.', ',', ';', ':', 'a', 'é'];
    let mut seed: u64 = 0x3680;
    for _ in 0..20_000 {
        seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
        let len = (seed >> 59) as usize + 1;
        let s: String = (0..len)
            .map(|i| {
                let r = seed.rotate_left(5 * i as u32 + 1) ^ (i as u64).wrapping_mul(0x9e37_79b9_7f4a_7c15);
                alphabet[(r % alphabet.len() as u64) as usize]
            })
            .collect();
        assert_eq!(tidy(&s), tidy_by_replacing(&s), "{s:?}");
    }
}

/// Nested empty brackets are removed in one pass: 40,000 pairs took seconds when each pass
/// removed one level (#3680).
#[test]
#[cfg_attr(coverage, ignore = "coverage instrumentation skews the measured time")]
fn tidy_is_linear_on_nested_brackets() {
    let n = 40_000;
    let started = std::time::Instant::now();
    assert_eq!(tidy(&format!("a {}{} b", "( [".repeat(n), "] )".repeat(n))), "a b");
    assert_eq!(tidy(&format!("{}x{}", "(".repeat(n), ")".repeat(n))).len(), 2 * n + 1);
    // Milliseconds here; `tidy_by_replacing` (the old tidy) takes about 5 minutes on this input.
    assert!(started.elapsed() < std::time::Duration::from_secs(10), "{:?}", started.elapsed());
}

#[test]
fn languages_are_detected_from_the_script() {
    for (text, tag) in [
        ("Привет как твои дела?", "ru"),
        ("Привіт, як справи? Їжак і ґанок", "uk"),
        ("Γειά σου κόσμε", "el"),
        ("مرحبا بالعالم", "ar"),
        ("שלום עולם", "he"),
        ("こんにちは、世界", "ja"),
        ("你好，世界", "zh"),
        ("안녕하세요 세계", "ko"),
        ("สวัสดีชาวโลก", "th"),
        ("Hello Привет мир как дела", "ru"),
        ("Hello world and Привет", "ru"),
    ] {
        assert_eq!(detect_language(text), Some(tag), "{text}");
    }
    // Latin text, nothing to read, or only punctuation: no guess.
    for text in ["Hello, world", "", "  ", "?!…", "123"] {
        assert_eq!(detect_language(text), None, "{text:?}");
    }
}

#[test]
fn an_explicit_language_wins_over_detection() {
    // The document says so (a Russian run, even of Latin letters).
    assert_eq!(speech_language("Privet", Some("ru-RU"), None).as_deref(), Some("ru-RU"));
    assert_eq!(speech_language("Привет", Some("uk-UA"), None).as_deref(), Some("uk-UA"));
    assert_eq!(speech_language("Hallo Welt", Some("de-DE"), None).as_deref(), Some("de-DE"));
    // The default English tag on Cyrillic text (Word writes it on every run): the script wins.
    assert_eq!(speech_language("Привет", Some("en-US"), None).as_deref(), Some("ru"));
    // Nothing to go on: the default voice.
    assert_eq!(speech_language("Hello", None, None), None);
    assert_eq!(speech_language("Привет", None, None).as_deref(), Some("ru"));
    // A hostile tag is never passed on.
    assert_eq!(speech_language("Hello", Some("en'; calc; '"), None), None);
}

#[test]
fn right_to_left_text_uses_the_complex_script_tag() {
    // Persian tagged `w:bidi="fa-IR"` on a `w:val="en-US"` run: Persian, not Arabic.
    assert_eq!(speech_language("سلام دنیا", Some("en-US"), Some("fa-IR")).as_deref(), Some("fa-IR"));
    assert_eq!(speech_language("שלום עולם", Some("en-US"), Some("he-IL")).as_deref(), Some("he-IL"));
    // The complex-script tag is for complex-script text only.
    assert_eq!(speech_language("Hello", Some("en-US"), Some("fa-IR")).as_deref(), Some("en-US"));
    assert_eq!(speech_language("سلام", Some("en-US"), Some("he-IL")).as_deref(), Some("ar"));
}

#[test]
fn mixed_sentences_follow_the_other_script() {
    // More English letters than Cyrillic ones: the English voice would spell the Russian out.
    assert_eq!(detect_language("Я открыл Microsoft Word and PowerPoint"), Some("ru"));
    // A single foreign word in an English sentence isn't a real share: the default voice.
    assert_eq!(detect_language("The word дом means house"), None);
    // Ties between scripts always go the same way, the first script in the list.
    assert_eq!(detect_language("αβ дг"), Some("ru"));
    assert_eq!(detect_language("дг αβ"), Some("ru"));
}

#[test]
fn han_letters_keep_a_japanese_or_korean_tag() {
    assert_eq!(speech_language("東京都。", Some("ja-JP"), None).as_deref(), Some("ja-JP"));
    assert_eq!(speech_language("東京都。", Some("ko-KR"), None).as_deref(), Some("ko-KR"));
    assert_eq!(speech_language("東京都。", Some("en-US"), None).as_deref(), Some("zh"));
}

#[test]
fn player_moves_through_sentences() {
    let mut r = Player::default();
    r.backend = Backend::Hold;
    r.start(lines("One. Two. Three."));
    assert_eq!(r.state(), State::Playing);
    assert_eq!(r.current(), Some(Line("One.".into())));
    r.skip(1);
    r.skip(5);
    assert_eq!(r.progress(), (2, 3));
    r.skip(-10);
    assert_eq!(r.progress(), (0, 3));
    r.play_pause();
    assert_eq!(r.state(), State::Paused);
    r.set_rate(99.0);
    assert_eq!(r.rate(), MAX_RATE);
    r.set_rate(f32::NAN);
    assert_eq!(r.rate(), 1.0);
    r.play_pause();
    assert_eq!(r.state(), State::Playing);
    r.stop();
    assert_eq!(r.state(), State::Stopped);
    assert!(r.current().is_none());
}

#[test]
fn player_finishes_on_its_own_and_plays_again_from_the_top() {
    let mut r = Player::default();
    r.backend = Backend::Instant;
    r.start(lines("One. Two. Three."));
    for _ in 0..200 {
        if r.state() == State::Stopped {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
    assert_eq!(r.state(), State::Stopped);
    assert_eq!(r.progress(), (3, 3));
    r.backend = Backend::Hold;
    r.play_pause();
    assert_eq!(r.progress().0, 0);
    assert_eq!(r.state(), State::Playing);
}

#[test]
fn a_reading_can_start_at_any_sentence() {
    let mut r = Player::default();
    r.backend = Backend::Hold;
    r.start_at(lines("One. Two. Three."), 1);
    assert_eq!(r.snapshot().current, Some(Line("Two.".into())));
    r.start_at(lines("One. Two."), 9);
    assert_eq!(r.progress(), (1, 2), "past the end starts on the last sentence");
    r.stop();
}

#[test]
fn a_chosen_voice_or_command_is_kept_and_blank_means_automatic() {
    let mut r: Player<Line> = Player::default();
    r.set_voice(Some("  Milena ".into()));
    r.set_command(Some("piper --model x | aplay".into()));
    assert_eq!((r.voice().as_deref(), r.command().as_deref()), (Some("Milena"), Some("piper --model x | aplay")));
    r.set_voice(Some("   ".into()));
    r.set_command(None);
    assert_eq!((r.voice(), r.command()), (None, None));
}

#[test]
fn every_reading_counts_as_a_new_one() {
    // The worker forgets what it learnt about the speech programs when a reading starts, even
    // when the same worker thread carries on (a pause, then Read Aloud again).
    let mut r = Player::default();
    r.backend = Backend::Hold;
    let readings = |r: &Player<Line>| lock(&r.shared.0).readings;
    r.start(lines("One. Two."));
    let first = readings(&r);
    r.play_pause();
    r.start(lines("One. Two."));
    assert_eq!(readings(&r), first + 1);
    r.play_pause();
    r.play_pause();
    assert_eq!(readings(&r), first + 1, "pause and play are the same reading");
    r.stop();
}

#[test]
fn play_after_a_failed_sentence_plays_it_again() {
    // A sentence whose end never came stops reading with an error (as the worker does on a
    // timeout); Play starts it again and the message goes.
    let mut r = Player::default();
    r.backend = Backend::Hold;
    r.start(lines("One. Two."));
    r.skip(1);
    {
        let mut s = lock(&r.shared.0);
        s.state = State::Stopped;
        s.error = Some("Read Aloud couldn't use Speech Dispatcher: the sentence didn't end".into());
    }
    r.play_pause();
    assert_eq!((r.state(), r.progress().0, r.error()), (State::Playing, 1, None));
    r.stop();
}

#[test]
fn play_after_a_halt_carries_on_and_clears_the_message() {
    // Another program stopped the sentence: reading paused on it with a message, and Play
    // goes on from the same sentence.
    let mut r = Player::default();
    r.backend = Backend::Hold;
    r.start(lines("One. Two."));
    {
        let mut s = lock(&r.shared.0);
        s.state = State::Paused;
        s.error = Some("stopped by another program".into());
    }
    r.play_pause();
    assert_eq!(r.state(), State::Playing);
    assert_eq!(r.progress().0, 0);
    assert_eq!(r.error(), None);
    r.stop();
}

#[test]
fn empty_queue_does_not_play() {
    let mut r: Player<Line> = Player::default();
    r.start(Vec::new());
    assert_eq!(r.state(), State::Stopped);
    r.skip(1);
    r.skip(-1);
    r.play_pause();
    assert_eq!(r.state(), State::Stopped);
}
