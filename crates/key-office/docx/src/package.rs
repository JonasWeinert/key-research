//! Package fixes made as a Word file opens, before the engine reads it.
//!
//! EndNote keeps a long citation's data out of its field code: base64 in the `w:fldData` of the
//! field's begin marker and of a nested `ADDIN EN.CITE.DATA` field without a result. The engine's
//! DOCX reader (craft-docx) does not keep `w:fldData`, so every save would leave EndNote with
//! citations that have lost their data. Here the data moves into the field code
//! (` ADDIN EN.CITE <EndNote>…</EndNote>`, the form EndNote writes for short citations) and the
//! nested field goes, so the citation keeps its data through a save and the host can list its
//! works. Nothing else in the package changes; other entries are copied as they are.

use std::io::{Cursor, Read, Write};

use base64::Engine as _;

/// Story parts that can hold fields.
fn is_story(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    let Some(rest) = n.strip_prefix("word/") else { return false };
    !rest.contains('/')
        && rest.ends_with(".xml")
        && ["document", "footnotes", "endnotes", "header", "footer", "comments"].iter().any(|p| rest.starts_with(p))
}

/// The package with EndNote's `w:fldData` citations inlined, or `None` when there are none (or it
/// is not a zip).
pub fn prepare(bytes: &[u8]) -> Option<Vec<u8>> {
    let mut z = zip::ZipArchive::new(Cursor::new(bytes)).ok()?;
    let mut changed: Vec<(usize, String)> = Vec::new();
    for i in 0..z.len() {
        let Ok(mut f) = z.by_index(i) else { continue };
        if !is_story(f.name()) {
            continue;
        }
        let mut xml = String::new();
        if f.read_to_string(&mut xml).is_err() || !xml.contains("fldData") || !xml.contains("EN.CITE") {
            continue;
        }
        if let Some(out) = inline_endnote_data(&xml) {
            changed.push((i, out));
        }
    }
    if changed.is_empty() {
        return None;
    }
    let mut w = zip::ZipWriter::new(Cursor::new(Vec::with_capacity(bytes.len())));
    for i in 0..z.len() {
        if let Some((_, xml)) = changed.iter().find(|(k, _)| *k == i) {
            let name = z.by_index(i).ok()?.name().to_string();
            let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
            w.start_file(name, opts).ok()?;
            w.write_all(xml.as_bytes()).ok()?;
        } else {
            let f = z.by_index_raw(i).ok()?;
            w.raw_copy_file(f).ok()?;
        }
    }
    Some(w.finish().ok()?.into_inner())
}

#[derive(Debug)]
enum Ev {
    Begin { run: usize, data: String },
    Instr { text: String },
    Sep { run: usize },
    End { run: usize },
}

fn attr<'a>(attrs: &'a str, name: &str) -> Option<&'a str> {
    let i = attrs.find(&format!("{name}="))?;
    let v = &attrs[i + name.len() + 1..];
    let q = v.chars().next()?;
    let v = &v[1..];
    Some(&v[..v.find(q)?])
}

fn unescape(s: &str) -> String {
    s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&amp;", "&")
}

fn escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

/// Base64 as Word add-ins write it: padding optional, and stray bits in the last character
/// allowed (EndNote writes some).
pub fn lenient_base64(s: &str) -> Option<Vec<u8>> {
    use base64::engine::{DecodePaddingMode, GeneralPurpose, GeneralPurposeConfig};
    const LENIENT: GeneralPurpose = GeneralPurpose::new(
        &base64::alphabet::STANDARD,
        GeneralPurposeConfig::new().with_decode_allow_trailing_bits(true).with_decode_padding_mode(DecodePaddingMode::Indifferent),
    );
    LENIENT.decode(s.as_bytes()).ok()
}

/// EndNote's XML from a `w:fldData` value (base64, often NUL-terminated).
fn decode(data: &str) -> Option<String> {
    let clean: String = data.chars().filter(|c| !c.is_whitespace()).collect();
    let bytes = lenient_base64(&clean)?;
    let s = String::from_utf8(bytes).ok()?;
    let s = s.trim_end_matches('\0').trim();
    (s.starts_with("<EndNote") && s.ends_with("</EndNote>")).then(|| s.to_string())
}

/// One story part's XML with EndNote's field data inlined; `None` when nothing changed.
pub fn inline_endnote_data(xml: &str) -> Option<String> {
    // Runs (byte spans) and the field events in them, in order.
    let mut runs: std::collections::HashMap<usize, usize> = std::collections::HashMap::new();
    let mut open_runs: Vec<usize> = Vec::new();
    let mut evs: Vec<Ev> = Vec::new();
    let (mut in_instr, mut in_data) = (false, false);
    let mut data = String::new();
    let mut i = 0;
    let b = xml.as_bytes();
    while i < b.len() {
        if b[i] != b'<' {
            let e = xml[i..].find('<').map_or(b.len(), |e| i + e);
            if in_instr {
                if let Some(Ev::Instr { text }) = evs.last_mut() {
                    text.push_str(&unescape(&xml[i..e]));
                }
            } else if in_data {
                data.push_str(&xml[i..e]);
            }
            i = e;
            continue;
        }
        let e = xml[i..].find('>').map(|e| i + e)?;
        let inner = &xml[i + 1..e];
        let start = i;
        i = e + 1;
        if inner.starts_with('?') || inner.starts_with('!') {
            continue;
        }
        if let Some(name) = inner.strip_prefix('/') {
            match name.trim() {
                "w:r" => {
                    let s = open_runs.pop()?;
                    runs.insert(s, i);
                }
                "w:instrText" => in_instr = false,
                "w:fldData" => {
                    in_data = false;
                    // The begin marker it sits in.
                    if let Some(Ev::Begin { data: d, .. }) = evs.last_mut() {
                        *d = std::mem::take(&mut data);
                    }
                }
                _ => {}
            }
            continue;
        }
        let empty = inner.ends_with('/');
        let inner = inner.trim_end_matches('/');
        let (name, attrs) = inner.split_once(char::is_whitespace).unwrap_or((inner, ""));
        let run = open_runs.last().copied().unwrap_or(usize::MAX);
        match name {
            "w:r" if !empty => open_runs.push(start),
            "w:fldChar" => match attr(attrs, "w:fldCharType") {
                Some("begin") => {
                    data.clear();
                    evs.push(Ev::Begin { run, data: String::new() });
                }
                Some("separate") => evs.push(Ev::Sep { run }),
                Some("end") => evs.push(Ev::End { run }),
                _ => {}
            },
            "w:fldData" if !empty => in_data = true,
            "w:instrText" if !empty => {
                in_instr = true;
                evs.push(Ev::Instr { text: String::new() });
            }
            _ => {}
        }
    }
    let run_span = |start: usize| runs.get(&start).map(|e| (start, *e));

    struct F {
        begin: usize,
        data: String,
        code: String,
        sep: Option<usize>,
        inlined: bool,
    }
    let mut stack: Vec<F> = Vec::new();
    // (start, end, replacement), not overlapping.
    let mut edits: Vec<(usize, usize, String)> = Vec::new();
    for ev in evs {
        match ev {
            Ev::Begin { run, data } => stack.push(F { begin: run, data, code: String::new(), sep: None, inlined: false }),
            Ev::Instr { text } => {
                if let Some(f) = stack.last_mut() {
                    f.code.push_str(&text);
                }
            }
            Ev::Sep { run } => {
                if let Some(f) = stack.last_mut() {
                    f.sep = Some(run);
                }
            }
            Ev::End { run } => {
                let Some(f) = stack.pop() else { continue };
                let code = f.code.trim().to_ascii_uppercase();
                let code = code.split_whitespace().collect::<Vec<_>>().join(" ");
                if code == "ADDIN EN.CITE.DATA"
                    && let Some(parent) = stack.last_mut()
                    && parent.code.trim().eq_ignore_ascii_case("ADDIN EN.CITE")
                    && !parent.inlined
                    && let Some(x) = decode(&f.data)
                    && let (Some(a), Some(z)) = (run_span(f.begin), run_span(run))
                    && a.0 <= z.0
                    && !xml[a.0..z.1].contains("</w:p>")
                {
                    edits.push((a.0, z.1, format!("<w:r><w:instrText xml:space=\"preserve\">{} </w:instrText></w:r>", escape(&x))));
                    parent.inlined = true;
                    parent.code.push_str(&x);
                } else if code == "ADDIN EN.CITE"
                    && !f.inlined
                    && let Some(x) = decode(&f.data)
                    && let Some(at) = run_span(f.sep.unwrap_or(run))
                {
                    edits.push((at.0, at.0, format!("<w:r><w:instrText xml:space=\"preserve\">{} </w:instrText></w:r>", escape(&x))));
                }
            }
        }
    }
    if edits.is_empty() {
        return None;
    }
    edits.sort_by_key(|e| e.0);
    let mut out = String::with_capacity(xml.len() + edits.iter().map(|e| e.2.len()).sum::<usize>());
    let mut at = 0;
    for (a, z, rep) in edits {
        if a < at {
            continue;
        }
        out.push_str(&xml[at..a]);
        out.push_str(&rep);
        at = z;
    }
    out.push_str(&xml[at..]);
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn b64(s: &str) -> String {
        base64::engine::general_purpose::STANDARD.encode(format!("{s}\0"))
    }

    #[test]
    fn endnote_field_data_moves_into_the_field_code() {
        let x = "<EndNote><Cite><Author>Roe</Author><Year>2019</Year><RecNum>13</RecNum></Cite></EndNote>";
        let d = b64(x);
        let xml = format!(
            r#"<w:p><w:r><w:t>See </w:t></w:r><w:r w:rsidR="1"><w:fldChar w:fldCharType="begin"><w:fldData xml:space="preserve">{d}</w:fldData></w:fldChar></w:r><w:r><w:instrText xml:space="preserve"> ADDIN EN.CITE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="begin"><w:fldData xml:space="preserve">{d}</w:fldData></w:fldChar></w:r><w:r><w:instrText xml:space="preserve"> ADDIN EN.CITE.DATA </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>(Roe 2019)</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>"#
        );
        let out = inline_endnote_data(&xml).unwrap();
        assert!(!out.contains("EN.CITE.DATA"), "{out}");
        assert!(
            out.contains(" ADDIN EN.CITE </w:instrText></w:r><w:r><w:instrText xml:space=\"preserve\">&lt;EndNote&gt;&lt;Cite&gt;&lt;Author&gt;Roe"),
            "{out}"
        );
        assert_eq!(out.matches("fldCharType=\"begin\"").count(), 1);
        assert_eq!(out.matches("fldCharType=\"end\"").count(), 1);
        assert!(out.contains("<w:t>(Roe 2019)</w:t>"));
        // EndNote's base64 can end in stray bits ("…PgB=" for "…>\0").
        assert_eq!(lenient_base64("PgB=").as_deref(), Some(&b">\0"[..]));
        // Inline citations and other fields are left alone.
        let plain = r#"<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> ADDIN EN.CITE &lt;EndNote&gt;&lt;/EndNote&gt;</w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>"#;
        assert!(inline_endnote_data(plain).is_none());
        // Only the outer marker carries data: it goes before the result.
        let outer = format!(
            r#"<w:p><w:r><w:fldChar w:fldCharType="begin"><w:fldData>{d}</w:fldData></w:fldChar></w:r><w:r><w:instrText> ADDIN EN.CITE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>x</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>"#
        );
        let out = inline_endnote_data(&outer).unwrap();
        assert!(
            out.contains(
                "&lt;RecNum&gt;13&lt;/RecNum&gt;&lt;/Cite&gt;&lt;/EndNote&gt; </w:instrText></w:r><w:r><w:fldChar w:fldCharType=\"separate\"/>"
            ),
            "{out}"
        );
    }
}
