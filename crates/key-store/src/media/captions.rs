//! Bounded offline WebVTT/SRT import. Cue text is plain text, not trusted markup.
use crate::{
    Result,
    html_dom::{Dom, ROOT},
};
use serde::{Deserialize, Serialize};
pub const MAX_CAPTION_BYTES: usize = 4 * 1024 * 1024;
pub const MAX_CUES: usize = 50_000;
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Cue {
    pub start: f64,
    pub end: f64,
    pub text: String,
}
impl Cue {
    pub fn validate(&self) -> Result<()> {
        if !self.start.is_finite()
            || !self.end.is_finite()
            || self.start < 0.0
            || self.end <= self.start
            || self.text.trim().is_empty()
            || self.text.len() > 64 * 1024
        {
            return Err(
                "Caption needs finite increasing times and nonempty text under 64 KiB".into(),
            );
        }
        Ok(())
    }
}
fn timestamp(text: &str) -> Result<f64> {
    let text = text.replace(',', ".");
    let parts: Vec<_> = text.split(':').collect();
    let (h, m, s) = match parts.as_slice() {
        [m, s] => ("0", *m, *s),
        [h, m, s] => (*h, *m, *s),
        _ => return Err("Invalid caption timestamp".into()),
    };
    let h: u32 = h.parse().map_err(|_| "Invalid caption hours")?;
    let m: u32 = m.parse().map_err(|_| "Invalid caption minutes")?;
    let s: f64 = s.parse().map_err(|_| "Invalid caption seconds")?;
    if m >= 60 || !(0.0..60.0).contains(&s) {
        return Err("Caption minutes or seconds outside range".into());
    }
    Ok(f64::from(h) * 3600.0 + f64::from(m) * 60.0 + s)
}
fn plain(text: &str) -> String {
    let dom = Dom::parse(text);
    let mut stack = vec![ROOT];
    let mut out = String::new();
    while let Some(id) = stack.pop() {
        let n = &dom.nodes[id];
        if n.tag.is_empty() {
            out.push_str(&n.text);
        } else if n.tag == "br" {
            out.push('\n');
        } else if !matches!(n.tag.as_str(), "script" | "style") {
            stack.extend(n.children.iter().rev());
        }
    }
    out.trim().to_string()
}
pub fn parse(input: &str) -> Result<Vec<Cue>> {
    if input.len() > MAX_CAPTION_BYTES {
        return Err("Captions exceed 4 MiB".into());
    }
    let text = input
        .trim_start_matches('\u{feff}')
        .replace("\r\n", "\n")
        .replace('\r', "\n");
    let vtt = text.starts_with("WEBVTT");
    let mut cues = Vec::new();
    for block in text.split("\n\n") {
        let block = block.trim();
        if block.is_empty()
            || block.starts_with("WEBVTT")
            || block.starts_with("NOTE")
            || block.starts_with("STYLE")
            || block.starts_with("REGION")
        {
            continue;
        }
        let lines: Vec<_> = block.lines().collect();
        let Some(at) = lines.iter().position(|line| line.contains("-->")) else {
            continue;
        };
        if at > 1 {
            return Err("Invalid caption block before timing".into());
        }
        let (start, rest) = lines[at]
            .split_once("-->")
            .ok_or("Missing caption timing")?;
        let end = rest
            .split_whitespace()
            .next()
            .ok_or("Missing caption end")?;
        let text = plain(&lines[at + 1..].join("\n"));
        // Empty cues carry no searchable speech.
        if text.is_empty() {
            continue;
        }
        let cue = Cue {
            start: timestamp(start.trim())?,
            end: timestamp(end)?,
            text,
        };
        cue.validate()?;
        cues.push(cue);
        if cues.len() > MAX_CUES {
            return Err("Captions exceed 50000 cues".into());
        }
    }
    if cues.is_empty() && !vtt && !text.trim().is_empty() {
        return Err("No caption cues found".into());
    }
    cues.sort_by(|a, b| a.start.total_cmp(&b.start));
    Ok(cues)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn vtt_and_srt() {
        let cues = parse("\u{feff}WEBVTT\r\n\r\nNOTE private\r\nnot speech\r\n\r\nlater\r\n00:02.000 --> 00:04.000 align:start\r\n<v Jane><b>Hello</b> &amp; welcome</v>\r\n\r\n00:00.500 --> 00:03.000\r\nFirst<br>line<script>bad()</script>\r\n").unwrap();
        assert_eq!(cues.len(), 2);
        assert_eq!(
            cues[0],
            Cue {
                start: 0.5,
                end: 3.0,
                text: "First\nline".into()
            }
        );
        assert_eq!(cues[1].text, "Hello & welcome");
        assert_eq!(
            parse("1\n01:02:03,400 --> 01:02:04,500\nSpeech\n").unwrap()[0].start,
            3723.4
        );
        assert!(parse("WEBVTT\n\n").unwrap().is_empty());
    }
    #[test]
    fn rejects_bad_timing_and_size() {
        for text in [
            "00:60.000 --> 01:00.000\nx",
            "00:02.000 --> 00:01.000\nx",
            "00:NaN --> 00:03\nx",
            "-1:00 --> 00:03\nx",
            "not captions",
        ] {
            assert!(parse(text).is_err(), "{text}");
        }
        assert!(parse(&"x".repeat(MAX_CAPTION_BYTES + 1)).is_err());
    }
}
