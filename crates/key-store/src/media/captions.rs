//! Bounded offline caption import. Cue text is plain text, not trusted markup.
//!
//! Formats: WebVTT, SRT, YouTube's timed text (json3, srv3 XML and the older `<transcript>`
//! XML), TED's transcript data (paragraphs of cues with start times in milliseconds) and plain
//! timed segments as a transcript panel shows them (`[{start, end?, text}]`). Every format
//! becomes the same cues: start and end in seconds, plain text, ordered by start. Cues may
//! overlap (two speakers, rolling captions); a cue without an end lasts until the next one.
use crate::{
    Result,
    html_dom::{Dom, ROOT, decode},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
pub const MAX_CAPTION_BYTES: usize = 4 * 1024 * 1024;
pub const MAX_CUES: usize = 50_000;
/// How long the last cue of a format without end times is shown.
const LAST_CUE_SECONDS: f64 = 5.0;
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

/// The caption formats Key reads.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Format {
    Webvtt,
    Srt,
    /// YouTube timed text, `fmt=json3`: `{events: [{tStartMs, dDurationMs, segs: [{utf8}]}]}`.
    YoutubeJson3,
    /// YouTube timed text, `fmt=srv3`: `<timedtext><body><p t d>…</p>`.
    YoutubeSrv3,
    /// YouTube's older timed text: `<transcript><text start dur>…</text>`.
    YoutubeXml,
    /// TED's transcript data: `{paragraphs: [{cues: [{text, time}]}]}` (time in milliseconds),
    /// alone or anywhere inside the page's data.
    Ted,
    /// Timed lines as a transcript panel shows them: `[{start, end?, text}]`, start and end in
    /// seconds or as "1:02:03".
    Segments,
}
impl Format {
    pub fn parse(name: &str) -> Result<Format> {
        serde_json::from_value(Value::String(name.into())).map_err(|_| format!("Unknown caption format: {name}"))
    }
    /// The format a payload is in, by its first characters.
    pub fn detect(text: &str) -> Format {
        let t = text.trim_start_matches('\u{feff}').trim_start();
        if t.starts_with("WEBVTT") {
            Format::Webvtt
        } else if t.starts_with('[') {
            Format::Segments
        } else if t.starts_with('{') {
            if t.contains("\"events\"") && t.contains("tStartMs") { Format::YoutubeJson3 } else { Format::Ted }
        } else if t.starts_with('<') {
            if t.contains("<transcript") || t.contains("<text ") { Format::YoutubeXml } else { Format::YoutubeSrv3 }
        } else {
            Format::Srt
        }
    }
}

fn timestamp(text: &str) -> Result<f64> {
    let text = text.trim().replace(',', ".");
    let parts: Vec<_> = text.split(':').collect();
    let (h, m, s) = match parts.as_slice() {
        [s] => ("0", "0", *s),
        [m, s] => ("0", *m, *s),
        [h, m, s] => (*h, *m, *s),
        _ => return Err("Invalid caption timestamp".into()),
    };
    let h: u32 = h.parse().map_err(|_| "Invalid caption hours")?;
    let m: u32 = m.parse().map_err(|_| "Invalid caption minutes")?;
    if !s.bytes().all(|b| b.is_ascii_digit() || b == b'.') || s.is_empty() {
        return Err("Invalid caption seconds".into());
    }
    let s: f64 = s.parse().map_err(|_| "Invalid caption seconds")?;
    if m >= 60 || !(0.0..60.0).contains(&s) || (parts.len() == 1 && s >= 60.0) {
        return Err("Caption minutes or seconds outside range".into());
    }
    Ok(f64::from(h) * 3600.0 + f64::from(m) * 60.0 + s)
}

/// Removes WebVTT's inline cue timestamps (`<00:00:01.250>`, karaoke) and ASS override blocks
/// some SRT files carry (`{\an8}`, `{\i1}`) before the markup is read as text.
fn strip_inline_codes(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find(['<', '{']) {
        out.push_str(&rest[..at]);
        let tail = &rest[at..];
        let close = if tail.starts_with('<') { '>' } else { '}' };
        let end = tail.find(close);
        let inner = end.map(|e| &tail[1..e]).unwrap_or("");
        let timestamp = close == '>' && !inner.is_empty() && inner.bytes().all(|b| b.is_ascii_digit() || b == b':' || b == b'.');
        let ass = close == '}' && inner.starts_with('\\');
        match end {
            Some(e) if timestamp || ass => rest = &tail[e + 1..],
            _ => {
                out.push_str(&tail[..1]);
                rest = &tail[1..];
            }
        }
    }
    out.push_str(rest);
    // WebVTT's direction marks, which the HTML reader does not name.
    out.replace("&lrm;", "\u{200e}").replace("&rlm;", "\u{200f}")
}

/// Cue markup as plain text: styling tags (`<b>`, `<i>`, `<c.yellow>`, `<v Speaker>`, `<font>`,
/// `<ruby>`) are dropped, line breaks kept, character references decoded, spaces tidied.
fn plain(text: &str) -> String {
    let dom = Dom::parse(&strip_inline_codes(text));
    let mut stack = vec![ROOT];
    let mut out = String::new();
    while let Some(id) = stack.pop() {
        let n = &dom.nodes[id];
        if n.tag.is_empty() {
            out.push_str(&n.text);
        } else if n.tag == "br" {
            out.push('\n');
        } else if !matches!(n.tag.as_str(), "script" | "style" | "rt") {
            stack.extend(n.children.iter().rev());
        }
    }
    tidy(&out)
}

/// Lines trimmed, runs of spaces (and no-break spaces, direction marks) made one space, empty
/// lines dropped.
fn tidy(text: &str) -> String {
    text.lines()
        .map(|line| line.replace(['\u{a0}', '\u{200e}', '\u{200f}'], " ").split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

/// Reads captions in the format they declare by their first characters.
pub fn parse(input: &str) -> Result<Vec<Cue>> {
    parse_as(input, Format::detect(input))
}

pub fn parse_as(input: &str, format: Format) -> Result<Vec<Cue>> {
    if input.len() > MAX_CAPTION_BYTES {
        return Err("Captions exceed 4 MiB".into());
    }
    let input = input.trim_start_matches('\u{feff}');
    let mut cues = match format {
        Format::Webvtt | Format::Srt => blocks(input)?,
        Format::YoutubeJson3 => json3(input)?,
        Format::YoutubeSrv3 | Format::YoutubeXml => timed_xml(input, format)?,
        Format::Ted => ted(input)?,
        Format::Segments => segments(input)?,
    };
    if cues.len() > MAX_CUES {
        return Err("Captions exceed 50000 cues".into());
    }
    let ms = |v: f64| (v * 1000.0).round() / 1000.0;
    for cue in &mut cues {
        (cue.start, cue.end) = (ms(cue.start), ms(cue.end));
    }
    cues.sort_by(|a, b| a.start.total_cmp(&b.start));
    for cue in &cues {
        cue.validate()?;
    }
    Ok(cues)
}

/// WebVTT and SRT: blocks separated by blank lines, a timing line, then the cue's text.
fn blocks(input: &str) -> Result<Vec<Cue>> {
    let text = input.replace("\r\n", "\n").replace('\r', "\n");
    let vtt = text.starts_with("WEBVTT");
    let mut cues = Vec::new();
    for block in text.split("\n\n") {
        let block = block.trim_matches('\n');
        if block.trim().is_empty() || block.starts_with("WEBVTT") || block.starts_with("NOTE") || block.starts_with("STYLE") || block.starts_with("REGION") {
            continue;
        }
        let lines: Vec<_> = block.lines().collect();
        let Some(at) = lines.iter().position(|line| line.contains("-->")) else {
            continue;
        };
        if at > 1 {
            return Err("Invalid caption block before timing".into());
        }
        let (start, rest) = lines[at].split_once("-->").ok_or("Missing caption timing")?;
        // WebVTT cue settings (align:start position:10%) follow the end time.
        let end = rest.split_whitespace().next().ok_or("Missing caption end")?;
        let text = plain(&lines[at + 1..].join("\n"));
        // Empty cues carry no searchable speech.
        if text.is_empty() {
            continue;
        }
        let cue = Cue { start: timestamp(start)?, end: timestamp(end)?, text };
        cue.validate()?;
        cues.push(cue);
        if cues.len() > MAX_CUES {
            return Err("Captions exceed 50000 cues".into());
        }
    }
    if cues.is_empty() && !vtt && !text.trim().is_empty() {
        return Err("No caption cues found".into());
    }
    Ok(cues)
}

fn json(input: &str) -> Result<Value> {
    serde_json::from_str(input).map_err(|e| format!("Captions are not valid JSON: {e}"))
}

fn millis(value: &Value) -> Option<f64> {
    value.as_f64().or_else(|| value.as_str()?.parse().ok()).filter(|v| v.is_finite() && *v >= 0.0).map(|v| v / 1000.0)
}

fn json3(input: &str) -> Result<Vec<Cue>> {
    let value = json(input)?;
    let events = value["events"].as_array().ok_or("YouTube captions have no events")?;
    let mut cues = Vec::new();
    for event in events {
        // Window and style definitions and the line breaks auto captions append carry no text.
        let Some(segs) = event["segs"].as_array() else { continue };
        let Some(start) = millis(&event["tStartMs"]) else { continue };
        let text = tidy(&decode(&segs.iter().filter_map(|s| s["utf8"].as_str()).collect::<String>()));
        if text.is_empty() {
            continue;
        }
        let duration = millis(&event["dDurationMs"]).unwrap_or(0.0);
        cues.push(Cue { start, end: if duration > 0.0 { start + duration } else { f64::NAN }, text });
    }
    Ok(close_open_ends(cues))
}

fn timed_xml(input: &str, format: Format) -> Result<Vec<Cue>> {
    let dom = Dom::parse(input);
    let (tag, start_attr, length_attr, scale) = if format == Format::YoutubeXml { ("text", "start", "dur", 1.0) } else { ("p", "t", "d", 1000.0) };
    let mut cues = Vec::new();
    for id in dom.descendants(ROOT) {
        if dom.tag(id) != tag {
            continue;
        }
        let number = |name: &str| dom.attr(id, name).and_then(|v| v.trim().parse::<f64>().ok()).filter(|v| v.is_finite() && *v >= 0.0).map(|v| v / scale);
        let Some(start) = number(start_attr) else { continue };
        let text = if format == Format::YoutubeXml {
            // The older format escapes its text twice (`&amp;#39;`); markup inside is styling.
            plain(&dom.text(id))
        } else {
            let mut raw = String::new();
            let mut stack: Vec<_> = dom.nodes[id].children.iter().rev().copied().collect();
            while let Some(n) = stack.pop() {
                match dom.tag(n) {
                    "" => raw.push_str(&dom.nodes[n].text),
                    "br" => raw.push('\n'),
                    _ => stack.extend(dom.nodes[n].children.iter().rev()),
                }
            }
            tidy(&raw)
        };
        if text.is_empty() {
            continue;
        }
        let duration = number(length_attr).unwrap_or(0.0);
        cues.push(Cue { start, end: if duration > 0.0 { start + duration } else { f64::NAN }, text });
    }
    if cues.is_empty() && !input.contains(&format!("<{tag}")) && !input.trim().is_empty() && !input.contains("<timedtext") && !input.contains("<transcript") {
        return Err("No caption cues found".into());
    }
    Ok(close_open_ends(cues))
}

fn ted(input: &str) -> Result<Vec<Cue>> {
    let value = json(input)?;
    fn paragraphs(value: &Value, depth: usize) -> Option<&Vec<Value>> {
        if depth > 12 {
            return None;
        }
        match value {
            Value::Object(map) => map.get("paragraphs").and_then(Value::as_array).or_else(|| map.values().find_map(|v| paragraphs(v, depth + 1))),
            Value::Array(list) => list.iter().find_map(|v| paragraphs(v, depth + 1)),
            _ => None,
        }
    }
    let paragraphs = paragraphs(&value, 0).ok_or("The transcript data has no paragraphs")?;
    let mut cues = Vec::new();
    for paragraph in paragraphs {
        for cue in paragraph["cues"].as_array().into_iter().flatten() {
            let (Some(start), Some(text)) = (millis(&cue["time"]), cue["text"].as_str()) else { continue };
            let text = tidy(&decode(text));
            if !text.is_empty() {
                cues.push(Cue { start, end: f64::NAN, text });
            }
        }
    }
    Ok(close_open_ends(cues))
}

fn segments(input: &str) -> Result<Vec<Cue>> {
    let value = json(input)?;
    let list = value.as_array().ok_or("Transcript segments must be a list")?;
    let time = |v: &Value| -> Result<Option<f64>> {
        Ok(match v {
            Value::Null => None,
            Value::Number(n) => n.as_f64().filter(|v| v.is_finite() && *v >= 0.0).map(Some).ok_or("Invalid segment time")?,
            Value::String(s) => Some(clock(s)?),
            _ => return Err("Invalid segment time".into()),
        })
    };
    let mut cues = Vec::new();
    for segment in list {
        let start = time(&segment["start"])?.ok_or("A transcript segment has no start")?;
        let end = time(&segment["end"])?.unwrap_or(f64::NAN);
        let text = tidy(&decode(segment["text"].as_str().unwrap_or("")));
        if !text.is_empty() {
            cues.push(Cue { start, end, text });
        }
    }
    Ok(close_open_ends(cues))
}

/// "1:02:03", "2:03", "4" (as a transcript panel shows them) in seconds.
fn clock(text: &str) -> Result<f64> {
    let parts: Vec<_> = text.trim().split(':').collect();
    if parts.len() > 3 || parts.iter().any(|p| p.is_empty()) {
        return Err("Invalid transcript time".into());
    }
    let mut seconds = 0.0;
    for (i, part) in parts.iter().enumerate() {
        let value: f64 = part.parse().map_err(|_| "Invalid transcript time")?;
        if !value.is_finite() || value < 0.0 || (i > 0 && value >= 60.0) {
            return Err("Invalid transcript time".into());
        }
        seconds = seconds * 60.0 + value;
    }
    Ok(seconds)
}

/// A cue without an end (NaN) lasts until the next cue starts, the last one a few seconds;
/// a cue whose end is not after its start gets a short positive length.
fn close_open_ends(mut cues: Vec<Cue>) -> Vec<Cue> {
    cues.sort_by(|a, b| a.start.total_cmp(&b.start));
    let starts: Vec<f64> = cues.iter().map(|c| c.start).collect();
    for (i, cue) in cues.iter_mut().enumerate() {
        if cue.end.is_nan() {
            let next = starts[i + 1..].iter().copied().find(|s| *s > cue.start);
            cue.end = next.unwrap_or(cue.start + LAST_CUE_SECONDS).min(cue.start + 30.0);
        }
        if cue.end <= cue.start {
            cue.end = cue.start + 0.5;
        }
    }
    cues
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn vtt_and_srt() {
        let cues = parse("\u{feff}WEBVTT\r\n\r\nNOTE private\r\nnot speech\r\n\r\nlater\r\n00:02.000 --> 00:04.000 align:start\r\n<v Jane><b>Hello</b> &amp; welcome</v>\r\n\r\n00:00.500 --> 00:03.000\r\nFirst<br>line<script>bad()</script>\r\n").unwrap();
        assert_eq!(cues.len(), 2);
        assert_eq!(cues[0], Cue { start: 0.5, end: 3.0, text: "First\nline".into() });
        assert_eq!(cues[1].text, "Hello & welcome");
        assert_eq!(parse("1\n01:02:03,400 --> 01:02:04,500\nSpeech\n").unwrap()[0].start, 3723.4);
        assert!(parse("WEBVTT\n\n").unwrap().is_empty());
    }
    #[test]
    fn webvtt_styling_inline_timestamps_entities_and_overlaps() {
        let vtt = "WEBVTT - with styles\n\nSTYLE\n::cue(.yellow) { color: yellow }\n\nREGION\nid:fred width:40%\n\n1\n00:00:01.000 --> 00:00:04.000 position:10%,line-left size:35%\n<c.yellow.bg_blue>Never</c> <i>drink</i> &lt;liquid&gt; nitrogen&nbsp;&nbsp;now\n\n00:00:02.000 --> 00:00:05.000\n<v.loud Roger Bingham>Overlapping &#39;second&#39; speaker</v>\n\n00:00:05.000 --> 00:00:07.000\n<00:00:05.000><c>Karaoke</c><00:00:05.500><c> words</c> <ruby>漢<rt>kan</rt></ruby>\n\n00:00:07.000 --> 00:00:08.000\n&lrm;\n";
        let cues = parse(vtt).unwrap();
        assert_eq!(cues.iter().map(|c| c.text.as_str()).collect::<Vec<_>>(), ["Never drink <liquid> nitrogen now", "Overlapping 'second' speaker", "Karaoke words 漢"]);
        // Overlapping cues are both kept, in start order.
        assert!(cues[1].start < cues[0].end);
        assert_eq!((cues[2].start, cues[2].end), (5.0, 7.0));
        assert_eq!(parse("WEBVTT\n\n100:00:00.000 --> 100:00:01.000\nLong film").unwrap()[0].start, 360000.0);
    }
    #[test]
    fn srt_with_font_tags_and_ass_overrides() {
        let srt = "1\r\n00:00:01,000 --> 00:00:02,500\r\n{\\an8}<font color=\"#ffff00\">Top</font> line\r\n\r\n2\r\n00:00:02,000 --> 00:00:03,000\r\n<i>Second</i>\r\nline two\r\n";
        let cues = parse_as(srt, Format::Srt).unwrap();
        assert_eq!(cues[0], Cue { start: 1.0, end: 2.5, text: "Top line".into() });
        assert_eq!(cues[1].text, "Second\nline two");
    }
    #[test]
    fn youtube_json3_manual_and_auto() {
        let manual = r#"{"wireMagic":"pb3","pens":[{}],"events":[{"tStartMs":0,"dDurationMs":4000,"segs":[{"utf8":"This is a 3. It&#39;s"},{"utf8":"\nsloppily written"}]},{"tStartMs":4000,"dDurationMs":2500,"segs":[{"utf8":"rendered at 28x28 pixels"}]}]}"#;
        let cues = parse(manual).unwrap();
        assert_eq!(cues[0], Cue { start: 0.0, end: 4.0, text: "This is a 3. It's\nsloppily written".into() });
        assert_eq!(cues[1].end, 6.5);
        // Auto captions: a window event, word segments with offsets, and appended line breaks.
        let auto = r#"{"events":[{"tStartMs":0,"dDurationMs":120000,"id":1,"wpWinPosId":1,"wsWinStyleId":1},{"tStartMs":1360,"dDurationMs":3200,"wWinId":1,"segs":[{"utf8":"hello","acAsrConf":0},{"utf8":" there","tOffsetMs":400,"acAsrConf":0}]},{"tStartMs":3000,"dDurationMs":1560,"wWinId":1,"aAppend":1,"segs":[{"utf8":"\n"}]},{"tStartMs":3010,"wWinId":1,"segs":[{"utf8":"general kenobi"}]}]}"#;
        let cues = parse_as(auto, Format::YoutubeJson3).unwrap();
        assert_eq!(cues.iter().map(|c| c.text.as_str()).collect::<Vec<_>>(), ["hello there", "general kenobi"]);
        // Overlap kept; an event without a duration lasts a few seconds at the end.
        assert!(cues[1].start < cues[0].end);
        assert_eq!(cues[1].end, 3.01 + LAST_CUE_SECONDS);
    }
    #[test]
    fn youtube_srv3_and_legacy_xml() {
        let srv3 = r#"<?xml version="1.0" encoding="utf-8" ?><timedtext format="3"><head><pen id="1" b="1"/></head><body><p t="1360" d="3200" w="1"><s ac="0">hello</s><s t="400" ac="0"> there</s></p><p t="3000" d="1560" w="1" a="1">
</p><p t="4560" d="2000">Tom &amp; Jerry<br/>second line</p></body></timedtext>"#;
        let cues = parse(srv3).unwrap();
        assert_eq!(cues[0], Cue { start: 1.36, end: 4.56, text: "hello there".into() });
        assert_eq!(cues[1].text, "Tom & Jerry\nsecond line");
        let legacy = r#"<?xml version="1.0" encoding="utf-8" ?><transcript><text start="0.5" dur="2.1">I&amp;#39;m here &amp;amp; &lt;b&gt;now&lt;/b&gt;</text><text start="2.6" dur="0">Next</text></transcript>"#;
        let cues = parse(legacy).unwrap();
        assert_eq!(cues[0], Cue { start: 0.5, end: 2.6, text: "I'm here & now".into() });
        assert_eq!(cues[1].end, 2.6 + LAST_CUE_SECONDS);
        assert!(parse_as("<timedtext><body></body></timedtext>", Format::YoutubeSrv3).unwrap().is_empty());
    }
    #[test]
    fn ted_transcript_data_anywhere_in_the_page_data() {
        let page = r#"{"props":{"pageProps":{"transcriptData":{"translation":{"language":{"internalLanguageCode":"en"},"paragraphs":[{"cues":[{"text":"So, I'll start with this: a couple\nyears ago","time":1600},{"text":"because I was going","time":5085}]},{"cues":[{"text":"&quot;Well,&quot; she said","time":7158}]}]}}}}}"#;
        let cues = parse_as(page, Format::Ted).unwrap();
        assert_eq!(cues.len(), 3);
        assert_eq!(cues[0], Cue { start: 1.6, end: 5.085, text: "So, I'll start with this: a couple\nyears ago".into() });
        assert_eq!(cues[2].text, "\"Well,\" she said");
        assert_eq!(cues[2].end, 12.158);
        assert!(parse_as("{\"props\":{}}", Format::Ted).is_err());
    }
    #[test]
    fn transcript_panel_segments() {
        let cues = parse(r#"[{"start":"0:04","text":"This is a 3."},{"start":"0:14","text":"  And I want you  "},{"start":"1:02:03","end":"1:02:05.5","text":"Much later"},{"start":3725.5,"text":""}]"#).unwrap();
        assert_eq!(cues[0], Cue { start: 4.0, end: 14.0, text: "This is a 3.".into() });
        assert_eq!(cues[1].text, "And I want you");
        // A long gap does not make a cue last for an hour.
        assert_eq!(cues[1].end, 44.0);
        assert_eq!((cues[2].start, cues[2].end), (3723.0, 3725.5));
        assert!(parse(r#"[{"start":"0:61","text":"x"}]"#).is_err());
        assert!(parse(r#"[{"text":"no time"}]"#).is_err());
    }
    /// The extension's committed caption fixtures (excerpts of real pages, test/corpus/captions).
    #[test]
    fn real_page_excerpts_parse() {
        let vimeo = include_str!("../../../../apps/key-office/extensions/key-browser/test/corpus/captions/vimeo-tracks.vtt");
        let cues = parse(vimeo).unwrap();
        assert_eq!(cues.len(), 4);
        assert_eq!(cues[0], Cue { start: 5.237, end: 8.043, text: "Here at Vimeo, there's always\none thing on our minds:".into() });
        let ted = include_str!("../../../../apps/key-office/extensions/key-browser/test/corpus/captions/ted-talk.html");
        let data = ted.split("type=\"application/json\">").nth(1).unwrap().split("</script>").next().unwrap();
        let cues = parse_as(data, Format::Ted).unwrap();
        assert_eq!(cues[0].start, 1.6);
        assert!(cues[0].text.starts_with("So, I'll start with this"));
        assert!(cues.windows(2).all(|w| w[0].end <= w[1].start + 1e-9));
    }
    #[test]
    fn detects_formats() {
        assert_eq!(Format::detect("WEBVTT\n"), Format::Webvtt);
        assert_eq!(Format::detect("1\n00:00:01,000 --> 00:00:02,000\nx"), Format::Srt);
        assert_eq!(Format::detect("{\"events\":[{\"tStartMs\":0}]}"), Format::YoutubeJson3);
        assert_eq!(Format::detect("<timedtext format=\"3\">"), Format::YoutubeSrv3);
        assert_eq!(Format::detect("<?xml version=\"1.0\"?><transcript><text start=\"1\">"), Format::YoutubeXml);
        assert_eq!(Format::detect("[{\"start\":1}]"), Format::Segments);
        assert_eq!(Format::parse("youtube-json3").unwrap(), Format::YoutubeJson3);
        assert!(Format::parse("ass").is_err());
    }
    #[test]
    fn rejects_bad_timing_and_size() {
        for text in ["00:60.000 --> 01:00.000\nx", "00:02.000 --> 00:01.000\nx", "00:NaN --> 00:03\nx", "-1:00 --> 00:03\nx", "not captions"] {
            assert!(parse(text).is_err(), "{text}");
        }
        assert!(parse(&"x".repeat(MAX_CAPTION_BYTES + 1)).is_err());
        assert!(parse_as("{nope", Format::YoutubeJson3).is_err());
    }
}
