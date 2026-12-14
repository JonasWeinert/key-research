//! Read Aloud in the PDF reader and reading mode (Annotate › Read Aloud).
//!
//! The text is the PDF's structure as reading mode shows it (key-reflow's items: the layout
//! analysis stored for the PDF, without running headers, footers and page numbers). The reader
//! sends its items; here they become sentences (key-speech splits them and picks each one's
//! language), with the item and the UTF-16 offsets each sentence covers, so the reader lights the
//! sentence being read in the page or in reading mode. What to leave out is the user's choice:
//! headings, footnotes, line numbers, citations and the reference list. Figures, tables, equations
//! and algorithms are never read.
//!
//! One player per workspace host: a reading another reader starts takes over, and the status says
//! which reader (`reader`) the current sentence belongs to.
use key_speech::{Backend, Player, Speakable, State, speech_language, split_sentences, tidy};
use serde::{Deserialize, Serialize};
use serde_json::{Value as Json, json};
use std::collections::HashMap;
use std::sync::Mutex;

/// Most sentences in one queue.
const MAX_SENTENCES: usize = 20_000;

/// One item of the reader's text (key-reflow's `Item`, the parts Read Aloud needs).
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub id: usize,
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub text: String,
    /// UTF-16 ranges of the text that are citations ("(Smith et al., 2020)", "[3]").
    #[serde(default)]
    pub citations: Vec<[usize; 2]>,
}

/// What a reading leaves out.
#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct Skip {
    pub headings: bool,
    pub footnotes: bool,
    pub line_numbers: bool,
    /// In-text citations and the reference list.
    pub citations: bool,
}

/// One sentence of an item: its text, and where it is (UTF-16 offsets into the item's text).
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Sentence {
    pub item: usize,
    pub start: usize,
    pub end: usize,
    pub text: String,
    #[serde(skip)]
    pub lang: Option<String>,
}

impl Speakable for Sentence {
    fn text(&self) -> &str {
        &self.text
    }
    fn lang(&self) -> Option<&str> {
        self.lang.as_deref()
    }
}

/// Kinds that are never read: their text is a picture's, a grid's or a formula's.
fn unread(kind: &str) -> bool {
    matches!(kind, "figure" | "table" | "equation" | "algorithm")
}

fn left_out(kind: &str, skip: &Skip) -> bool {
    unread(kind)
        || (skip.headings && kind == "heading")
        || (skip.footnotes && kind == "footnote")
        || (skip.citations && kind == "references")
}

/// The UTF-16 ranges of line numbers in `text`: numbers standing alone that count up one by one
/// through the text (a preprint's numbered lines, run into the paragraph), three or more of them.
/// A number that isn't part of such a run (a year, a count) stays.
pub fn line_numbers(text: &str) -> Vec<[usize; 2]> {
    // Whole tokens of one to four digits, with their UTF-16 ranges.
    let mut tokens: Vec<(u32, [usize; 2])> = Vec::new();
    let (mut at, mut start, mut word) = (0usize, 0usize, String::new());
    let mut flush = |word: &mut String, start: usize, end: usize| {
        if (1..=4).contains(&word.len())
            && word.chars().all(|c| c.is_ascii_digit())
            && let Ok(n) = word.parse::<u32>()
        {
            tokens.push((n, [start, end]));
        }
        word.clear();
    };
    for c in text.chars() {
        if c.is_whitespace() {
            flush(&mut word, start, at);
            start = at + c.len_utf16();
        } else {
            word.push(c);
        }
        at += c.len_utf16();
    }
    flush(&mut word, start, at);
    // Chains of numbers each one more than the last; a chain waits for its next number.
    let mut chains: Vec<Vec<[usize; 2]>> = Vec::new();
    let mut waiting: HashMap<u32, usize> = HashMap::new();
    for (n, range) in tokens {
        let chain = match waiting.remove(&n) {
            Some(i) => i,
            None => {
                chains.push(Vec::new());
                chains.len() - 1
            }
        };
        if let Some(c) = chains.get_mut(chain) {
            c.push(range);
        }
        waiting.insert(n.saturating_add(1), chain);
    }
    let mut out: Vec<[usize; 2]> = chains
        .into_iter()
        .filter(|c| c.len() >= 3)
        .flatten()
        .collect();
    out.sort_unstable();
    out
}

/// The sentences of `items` to read, from `from` (an item and a UTF-16 offset in it) on.
pub fn sentences(items: &[Item], skip: &Skip, from: Option<(usize, usize)>) -> Vec<Sentence> {
    let mut out = Vec::new();
    for item in items {
        if left_out(&item.kind, skip) || from.is_some_and(|(f, _)| item.id < f) {
            continue;
        }
        let mut gone: Vec<[usize; 2]> = Vec::new();
        if skip.citations {
            gone.extend(item.citations.iter().copied());
        }
        if skip.line_numbers {
            gone.extend(line_numbers(&item.text));
        }
        // The text to speak, and for each of its chars the UTF-16 range it came from.
        let mut text = String::new();
        let mut map: Vec<(usize, usize)> = Vec::new();
        let mut at = 0;
        for c in item.text.chars() {
            let end = at + c.len_utf16();
            if !gone.iter().any(|[a, b]| at >= *a && at < *b) {
                text.push(if c.is_whitespace() { ' ' } else { c });
                map.push((at, end));
            }
            at = end;
        }
        let chars: Vec<char> = text.chars().collect();
        for (a, b) in split_sentences(&text) {
            if out.len() >= MAX_SENTENCES {
                return out;
            }
            let spoken = tidy(&chars.get(a..b).unwrap_or(&[]).iter().collect::<String>());
            if !spoken.chars().any(char::is_alphanumeric) {
                continue;
            }
            let (Some(first), Some(last)) = (map.get(a), map.get(b.saturating_sub(1))) else {
                continue;
            };
            if from.is_some_and(|(f, offset)| item.id == f && last.1 <= offset) {
                continue;
            }
            let lang = speech_language(&spoken, None, None);
            out.push(Sentence {
                item: item.id,
                start: first.0,
                end: last.1,
                text: spoken,
                lang,
            });
        }
    }
    out
}

/// The reader's Read Aloud: the player and the reader whose sentences it reads.
pub struct ReadAloud {
    inner: Mutex<(Player<Sentence>, Option<String>)>,
}

impl Default for ReadAloud {
    fn default() -> Self {
        let mut player = Player::default();
        if std::env::var("KEY_SPEECH").is_ok_and(|v| v == "off") {
            player.backend = Backend::Hold;
        }
        ReadAloud {
            inner: Mutex::new((player, None)),
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Start {
    reader: String,
    items: Vec<Item>,
    #[serde(default)]
    skip: Skip,
    #[serde(default)]
    from: Option<From>,
    #[serde(default)]
    rate: Option<f32>,
    #[serde(default)]
    voice: Option<String>,
}

#[derive(Deserialize)]
struct From {
    item: usize,
    #[serde(default)]
    offset: usize,
}

impl ReadAloud {
    fn with<T>(&self, f: impl FnOnce(&mut Player<Sentence>, &mut Option<String>) -> T) -> T {
        let mut guard = self
            .inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let (player, reader) = &mut *guard;
        f(player, reader)
    }

    /// `read_aloud_start`: read the reader's items from a place (or the top).
    pub fn start(&self, args: &Json) -> Result<Json, String> {
        let start: Start = serde_json::from_value(args.clone()).map_err(|e| e.to_string())?;
        let mut queue = sentences(
            &start.items,
            &start.skip,
            start.from.as_ref().map(|f| (f.item, f.offset)),
        );
        // At the end of the text: read it from the top.
        if queue.is_empty() && start.from.is_some() {
            queue = sentences(&start.items, &start.skip, None);
        }
        if queue.is_empty() {
            return Err("There's nothing to read here".into());
        }
        self.with(|player, reader| {
            if let Some(rate) = start.rate {
                player.set_rate(rate);
            }
            player.set_voice(start.voice);
            player.start(queue);
            *reader = Some(start.reader);
        });
        Ok(self.status())
    }

    /// `read_aloud_set_command`: main-only prelude setting the user's configured speech command.
    pub fn set_command(&self, args: &Json) -> Result<Json, String> {
        #[derive(Deserialize)]
        struct CommandArgs {
            #[serde(default)]
            command: Option<String>,
        }
        let parsed: CommandArgs = serde_json::from_value(args.clone()).map_err(|e| e.to_string())?;
        self.with(|player, _| player.set_command(parsed.command));
        Ok(Json::Null)
    }

    /// `read_aloud_control`: `playPause`, `next`, `previous`, `stop` or `rate` (with `rate`).
    pub fn control(&self, args: &Json) -> Result<Json, String> {
        let action = args
            .get("action")
            .and_then(Json::as_str)
            .ok_or("`action` is required")?;
        self.with(|player, _| {
            match action {
                "playPause" => player.play_pause(),
                "next" => player.skip(1),
                "previous" => player.skip(-1),
                "stop" => player.stop(),
                "rate" => player.set_rate(
                    args.get("rate")
                        .and_then(Json::as_f64)
                        .ok_or("`rate` is required")? as f32,
                ),
                other => return Err(format!("No Read Aloud action {other}")),
            }
            Ok(())
        })?;
        Ok(self.status())
    }

    /// `read_aloud_status`: the state, the sentence being read and whose it is.
    pub fn status(&self) -> Json {
        self.with(|player, reader| {
            let s = player.snapshot();
            json!({
                "state": s.state.name(),
                "reader": if s.state == State::Stopped && s.count == 0 { None } else { reader.clone() },
                "index": s.index,
                "count": s.count,
                "rate": s.rate,
                "current": s.current,
                "error": s.error,
            })
        })
    }

    /// `read_aloud_voices`: the system's voices to choose from.
    pub fn voices() -> Json {
        json!({ "voices": key_speech::voices().into_iter().map(|v| json!({ "id": v.id, "name": v.name, "lang": v.lang })).collect::<Vec<_>>() })
    }

    #[cfg(test)]
    fn hold(&self) {
        self.with(|player, _| player.backend = Backend::Hold);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(id: usize, kind: &str, text: &str) -> Item {
        Item {
            id,
            kind: kind.into(),
            text: text.into(),
            citations: Vec::new(),
        }
    }

    fn texts(s: &[Sentence]) -> Vec<&str> {
        s.iter().map(|s| s.text.as_str()).collect()
    }

    #[test]
    fn sentences_come_from_the_items_with_where_each_one_is() {
        let items = [
            item(0, "heading", "Methods"),
            item(
                1,
                "paragraph",
                "We sampled 12 villages. Each was visited twice (see Fig. 2).",
            ),
            item(2, "table", "a b c"),
        ];
        let all = sentences(&items, &Skip::default(), None);
        assert_eq!(
            texts(&all),
            [
                "Methods",
                "We sampled 12 villages.",
                "Each was visited twice (see Fig. 2)."
            ]
        );
        let second = &all[2];
        assert_eq!(&items[1].text[second.start..second.end], second.text);
        // Skipping headings, and starting inside an item: the sentence there and what follows.
        let skip = Skip {
            headings: true,
            ..Skip::default()
        };
        assert_eq!(
            texts(&sentences(&items, &skip, None)),
            [
                "We sampled 12 villages.",
                "Each was visited twice (see Fig. 2)."
            ]
        );
        assert_eq!(
            texts(&sentences(&items, &skip, Some((1, 30)))),
            ["Each was visited twice (see Fig. 2)."]
        );
    }

    #[test]
    fn footnotes_citations_and_references_are_left_out_on_request() {
        let mut body = item(
            0,
            "paragraph",
            "Sleep helps memory (Smith et al., 2020). It also helps mood [3].",
        );
        let cite = |s: &str, t: &str| {
            let a = s.encode_utf16().count() - s[s.find(t).unwrap_or(0)..].encode_utf16().count();
            [a, a + t.encode_utf16().count()]
        };
        body.citations = vec![
            cite(&body.text, "(Smith et al., 2020)"),
            cite(&body.text, "[3]"),
        ];
        let items = [
            body,
            item(1, "footnote", "A note at the foot."),
            item(2, "references", "Smith, A. (2020). Sleep."),
        ];
        let all = Skip {
            footnotes: true,
            citations: true,
            ..Skip::default()
        };
        assert_eq!(
            texts(&sentences(&items, &all, None)),
            ["Sleep helps memory.", "It also helps mood."]
        );
        assert_eq!(sentences(&items, &Skip::default(), None).len(), 5);
    }

    #[test]
    fn line_numbers_are_the_numbers_that_count_up_through_the_text() {
        let text =
            "12 We found that the 2019 cohort 13 slept longer than 40 others 14 in the trial.";
        let gone: Vec<&str> = line_numbers(text)
            .iter()
            .map(|[a, b]| &text[*a..*b])
            .collect();
        assert_eq!(gone, ["12", "13", "14"]);
        let read = sentences(
            &[item(0, "paragraph", text)],
            &Skip {
                line_numbers: true,
                ..Skip::default()
            },
            None,
        );
        assert_eq!(
            texts(&read),
            ["We found that the 2019 cohort slept longer than 40 others in the trial."]
        );
        // Two numbers in a row are not enough to call them line numbers.
        assert!(line_numbers("Groups 1 and 2 differed.").is_empty());
    }

    #[test]
    fn a_reading_reports_its_reader_and_sentence_and_moves_on_command() {
        let read = ReadAloud::default();
        read.hold();
        let items = json!([{ "id": 0, "kind": "paragraph", "text": "One. Two. Three." }]);
        let status = read
            .start(&json!({ "reader": "pdf:a", "items": items, "skip": {} }))
            .expect("started");
        assert_eq!(
            (status["state"].as_str(), status["reader"].as_str()),
            (Some("playing"), Some("pdf:a"))
        );
        assert_eq!(status["current"]["text"].as_str(), Some("One."));
        let status = read.control(&json!({ "action": "next" })).expect("next");
        assert_eq!(
            (
                status["current"]["start"].as_u64(),
                status["current"]["end"].as_u64()
            ),
            (Some(5), Some(9))
        );
        assert!(read.control(&json!({ "action": "fly" })).is_err());
        assert_eq!(
            read.control(&json!({ "action": "stop" })).expect("stop")["state"],
            "stopped"
        );
        assert!(read.start(&json!({ "reader": "pdf:a", "items": [{ "id": 0, "kind": "table", "text": "1 2" }] })).is_err(), "nothing to read");
    }
}
