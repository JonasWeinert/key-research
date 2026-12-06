// What an engine recognised on a page, and the page's character sequence made from it: the same
// shape as PDFium's page text (`pdf.text` `page`, the reader's `NativeTextPage`), so search
// chunks it, the reader selects and finds in it, and annotations anchor to it.
use key_store::reanchor::PageChars;

/// A word (or, for scripts without spaces, a run of text) and its box as fractions of the page:
/// left, top, right, bottom, from the top-left corner.
#[derive(Clone, Debug, PartialEq)]
pub struct Word {
    pub text: String,
    pub bounds: [f32; 4],
}

/// A line of text in reading order, its words left to right as they stand in the line's text.
#[derive(Clone, Debug, PartialEq, Default)]
pub struct Line {
    pub words: Vec<Word>,
}

/// Whether a character is written right to left (Hebrew, Arabic, Syriac, Thaana, N'Ko and their
/// presentation forms).
fn right_to_left(c: char) -> bool {
    matches!(c as u32, 0x0590..=0x08FF | 0xFB1D..=0xFDFF | 0xFE70..=0xFEFF)
}

/// The page's characters: each word's characters share its box out along the line (from the
/// right for a right-to-left word), a space between words and a line break after each line
/// carry no box, as PDFium's and PDF.js's breaks do.
pub fn page_chars(page: usize, lines: &[Line]) -> PageChars {
    let mut chars: Vec<(String, Option<[f32; 4]>)> = Vec::new();
    for line in lines.iter().filter(|l| l.words.iter().any(|w| !w.text.trim().is_empty())) {
        if !chars.is_empty() {
            chars.push(("\n".into(), None));
        }
        let mut first = true;
        for word in line.words.iter().filter(|w| !w.text.trim().is_empty()) {
            if !first {
                chars.push((" ".into(), None));
            }
            first = false;
            let letters: Vec<char> = word.text.trim().chars().collect();
            let [left, top, right, bottom] = word.bounds;
            let step = (right - left) / letters.len() as f32;
            let rtl = letters.iter().any(|c| right_to_left(*c));
            for (i, c) in letters.iter().enumerate() {
                let (l, r) = if rtl { (right - step * (i + 1) as f32, right - step * i as f32) } else { (left + step * i as f32, left + step * (i + 1) as f32) };
                chars.push((c.to_string(), Some([l, top, r, bottom])));
            }
        }
    }
    PageChars { page, chars }
}

/// Words of `text` with their spans in UTF-16 units (what Vision's ranges count), split at
/// whitespace.
pub fn word_spans(text: &str) -> Vec<(String, usize, usize)> {
    let mut out = Vec::new();
    let mut at = 0;
    let mut current: Option<(String, usize)> = None;
    for c in text.chars() {
        let units = c.len_utf16();
        if c.is_whitespace() {
            if let Some((word, start)) = current.take() {
                out.push((word, start, at - start));
            }
        } else {
            current.get_or_insert_with(|| (String::new(), at)).0.push(c);
        }
        at += units;
    }
    if let Some((word, start)) = current {
        out.push((word, start, at - start));
    }
    out
}

/// A line's words when only the line's box is known: the box shared out by characters.
pub fn spread(text: &str, bounds: [f32; 4]) -> Line {
    let total: usize = text.chars().count().max(1);
    let width = bounds[2] - bounds[0];
    let mut seen = 0;
    let mut words = Vec::new();
    for c in text.split_inclusive(char::is_whitespace) {
        let n = c.chars().count();
        let word = c.trim();
        if !word.is_empty() {
            let left = bounds[0] + width * seen as f32 / total as f32;
            let right = bounds[0] + width * (seen + word.chars().count()) as f32 / total as f32;
            words.push(Word { text: word.to_string(), bounds: [left, bounds[1], right, bounds[3]] });
        }
        seen += n;
    }
    Line { words }
}
