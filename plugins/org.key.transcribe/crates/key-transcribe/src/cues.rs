//! NeMo-Speech.cpp's JSON (`transcribe --format json`: `{text, duration, languages, words:
//! [{word, start, end}]}`, times in seconds) as caption cues: words joined into lines that end
//! at a sentence's end, a pause, or about seven seconds or eighty characters.
use key_store::media::captions::Cue;
use serde::Deserialize;

#[derive(Debug, Deserialize)]
struct Word {
    word: String,
    start: f64,
    end: f64,
}

#[derive(Debug, Deserialize)]
struct Output {
    #[serde(default)]
    text: String,
    #[serde(default)]
    duration: f64,
    #[serde(default)]
    languages: Vec<String>,
    #[serde(default)]
    words: Vec<Word>,
}

#[derive(Debug, PartialEq)]
pub struct Transcribed {
    pub cues: Vec<Cue>,
    pub languages: Vec<String>,
}

const MAX_SECONDS: f64 = 7.0;
const MAX_CHARS: usize = 80;
const PAUSE: f64 = 1.0;

/// The engine's output as cues. Without word times the whole text is one cue over the audio.
pub fn parse(output: &str) -> Result<Transcribed, String> {
    // The JSON object starts a line of its own (anything the engine printed first comes before it).
    let start = if output.starts_with('{') { Some(0) } else { output.find("\n{").map(|i| i + 1) }.ok_or("The engine answered no transcript")?;
    let out: Output = serde_json::from_str(output[start..].trim()).map_err(|e| format!("The engine's transcript could not be read: {e}"))?;
    let mut cues: Vec<Cue> = Vec::new();
    let mut line: Option<Cue> = None;
    for w in out.words.iter().filter(|w| !w.word.trim().is_empty() && w.end >= w.start && w.start.is_finite()) {
        let word = w.word.trim();
        if let Some(current) = &mut line {
            let gap = w.start - current.end;
            if gap > PAUSE || w.end - current.start > MAX_SECONDS || current.text.len() + word.len() + 1 > MAX_CHARS {
                cues.extend(line.take());
            }
        }
        match &mut line {
            Some(current) => {
                current.text.push(' ');
                current.text.push_str(word);
                current.end = w.end;
            }
            None => line = Some(Cue { start: w.start, end: w.end, text: word.to_string() }),
        }
        if word.ends_with(['.', '?', '!', '。', '？', '！']) {
            cues.extend(line.take());
        }
    }
    cues.extend(line);
    // A word with no length still needs a cue that ends after it starts.
    for cue in &mut cues {
        if cue.end <= cue.start {
            cue.end = cue.start + 0.5;
        }
    }
    if cues.is_empty() && !out.text.trim().is_empty() && out.duration > 0.0 {
        cues.push(Cue { start: 0.0, end: out.duration, text: out.text.trim().to_string() });
    }
    if cues.is_empty() {
        return Err("No speech was found in this audio".into());
    }
    Ok(Transcribed { cues, languages: out.languages })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn words_become_lines_at_sentence_ends_pauses_and_length() {
        let out = r#"loading model…
{"file":"a.wav","text":"Hello there. How are you","confidence":0.9,"duration":12.0,"languages":["en"],"words":[
 {"word":"Hello","start":0.1,"end":0.4,"confidence":1},{"word":"there.","start":0.5,"end":0.9,"confidence":1},
 {"word":"How","start":1.0,"end":1.2,"confidence":1},{"word":"are","start":1.3,"end":1.4,"confidence":1},
 {"word":"you","start":4.0,"end":4.3,"confidence":1}]}"#;
        let t = parse(out).unwrap();
        assert_eq!(t.languages, ["en"]);
        let lines: Vec<(f64, f64, &str)> = t.cues.iter().map(|c| (c.start, c.end, c.text.as_str())).collect();
        assert_eq!(lines, [(0.1, 0.9, "Hello there."), (1.0, 1.4, "How are"), (4.0, 4.3, "you")]);
        assert!(t.cues.iter().all(|c| c.validate().is_ok()));
    }

    #[test]
    fn a_model_without_word_times_gives_one_line_and_silence_is_an_error() {
        let t = parse(r#"{"text":"Bonjour","duration":3.5,"languages":[],"words":[]}"#).unwrap();
        assert_eq!(t.cues, [Cue { start: 0.0, end: 3.5, text: "Bonjour".into() }]);
        assert!(parse(r#"{"text":"","duration":3.5,"words":[]}"#).unwrap_err().contains("No speech"));
        assert!(parse("crashed").is_err());
    }
}
