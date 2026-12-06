//! Package fixes made as a Word file opens, before the engine reads it.
//!
//! EndNote keeps a long citation's data out of its field code: base64 in the `w:fldData` of the
//! field's begin marker and of a nested `ADDIN EN.CITE.DATA` field without a result. The engine's
//! DOCX reader (craft-docx) does not keep `w:fldData`, so every save would leave EndNote with
//! citations that have lost their data. Here the data moves into the field code
//! (` ADDIN EN.CITE <EndNote>…</EndNote>`, the form EndNote writes for short citations) and the
//! nested field goes, so the citation keeps its data through a save and the host can list its
//! works. Nothing else in the package changes; other entries are copied as they are. Each field
//! inlined so is recorded ([`ENDNOTE_DATA`], kept with the document, never a part), and
//! [`restore_endnote_data`] puts the original form back into every saved package for each field
//! whose code is still the one inlined: an untouched citation saves with its field code and
//! `w:fldData` as the file had them; an edited one stays in the inline form, which EndNote reads.
//!
//! Content control tags longer than craft-docx keeps (`MAX_CONTROL_TEXT`, 1024 characters) lose
//! their end as the engine reads them: Mendeley Cite keeps a citation's works in its tag (base64
//! JSON, often several kilobytes), so every save would leave Mendeley with broken citations. Here
//! each long tag becomes a short placeholder (its own prefix, `KEYTAG<n>`) as the file opens; the
//! tags themselves stay in the document's passthrough store under [`LONG_TAGS`] (never a part of a
//! saved file), where the host reads them ([`long_tag`]), and [`restore_long_tags`] puts them back
//! into every saved package.
//!
//! Word's bibliography sources (`customXml/itemN.xml` with a `b:Sources` root) are written anew
//! by the engine from its model on every save, losing what the model doesn't hold (source GUIDs,
//! `RefOrder`, `LCID`, the style file name, `Version`, the store's `itemID`) and giving the part a
//! content type Word's validator rejects. [`kept_sources`] keeps the original part as the file
//! opens; [`restore_sources`] puts it back into a saved package when the sources weren't edited,
//! or merges those details into the new part when they were.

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

/// A package as the engine should read it: EndNote's `w:fldData` citations inlined and long
/// content control tags shortened.
#[derive(Debug, Default)]
pub struct Prepared {
    /// The package, when anything changed.
    pub bytes: Option<Vec<u8>>,
    /// The long tags by placeholder (for [`LONG_TAGS`]), when there were any.
    pub long_tags: Option<String>,
    /// EndNote fields whose data was inlined (for [`ENDNOTE_DATA`]), when there were any.
    pub endnote: Option<String>,
    /// Citation field codes whose spacing the engine changes (for [`FIELD_CODES`]).
    pub field_codes: Option<String>,
}

/// The passthrough entry holding the citation field codes (`ADDIN …`, `CITATION …`,
/// `BIBLIOGRAPHY …`) of a file that the engine would write with other spacing: it writes every
/// code as ` <code trimmed> `, and managers write some without the spaces (Papers, Citavi) or with
/// more. One JSON object a line, `{t, raw}`: the code trimmed, and its `w:instrText` text as
/// the file had it (XML-escaped, its runs joined). [`restore_field_codes`] puts them back in a
/// saved package. Not a part: no save writes it.
pub const FIELD_CODES: &str = "key:fieldCodes";

/// The passthrough entry holding the EndNote fields whose `w:fldData` was inlined as the file
/// opened: one JSON object a line, `{x, code, data, nested?: {code, data}}` (`x` the inlined
/// EndNote XML, `code` the field's own code as the file had it, `data` its begin marker's
/// `w:fldData`; `nested` the `ADDIN EN.CITE.DATA` field it held). Not a part: no save writes it.
pub const ENDNOTE_DATA: &str = "key:endnoteData";

/// The passthrough entry holding a document's long content control tags: one line per tag,
/// `<placeholder>\t<the tag as the file wrote it, XML-escaped>`. Not a part: no save writes it.
pub const LONG_TAGS: &str = "key:controlTags";
/// Tags longer than this become placeholders (craft-docx keeps 1024 characters).
const LONG_TAG: usize = 1000;
const TAG_MARK: &str = "KEYTAG";

/// The package with EndNote's `w:fldData` citations inlined and long tags shortened.
pub fn prepare(bytes: &[u8]) -> Prepared {
    prepare_package(bytes).unwrap_or_default()
}

fn prepare_package(bytes: &[u8]) -> Option<Prepared> {
    let mut z = zip::ZipArchive::new(Cursor::new(bytes)).ok()?;
    let mut changed: Vec<(usize, String)> = Vec::new();
    let mut tags = String::new();
    let mut endnote: Vec<serde_json::Value> = Vec::new();
    let mut codes: Vec<serde_json::Value> = Vec::new();
    let mut n = 0usize;
    for i in 0..z.len() {
        let Ok(mut f) = z.by_index(i) else { continue };
        if !is_story(f.name()) {
            continue;
        }
        let mut xml = String::new();
        if f.read_to_string(&mut xml).is_err() {
            continue;
        }
        if xml.contains("instrText") {
            record_field_codes(&xml, &mut codes);
        }
        let mut out = None;
        if xml.contains("fldData") && xml.contains("EN.CITE") {
            out = inline_endnote(&xml, &mut endnote);
        }
        if let Some(short) = shorten_tags(out.as_deref().unwrap_or(&xml), &mut tags, &mut n) {
            out = Some(short);
        }
        if let Some(out) = out {
            changed.push((i, out));
        }
    }
    let long_tags = (!tags.is_empty()).then_some(tags);
    let endnote = (!endnote.is_empty()).then(|| endnote.iter().map(|v| format!("{v}\n")).collect::<String>());
    let field_codes = (!codes.is_empty()).then(|| codes.iter().map(|v| format!("{v}\n")).collect::<String>());
    if changed.is_empty() {
        return Some(Prepared { bytes: None, long_tags, endnote, field_codes });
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
    Some(Prepared { bytes: Some(w.finish().ok()?.into_inner()), long_tags, endnote, field_codes })
}

// ── Long content control tags ────────────────────────────────────────────────

/// Each `w:tag` value of a story part longer than [`LONG_TAG`] as a placeholder (appended to
/// `tags`); `None` when there is none.
fn shorten_tags(xml: &str, tags: &mut String, n: &mut usize) -> Option<String> {
    if !xml.contains("<w:tag ") {
        return None;
    }
    let mut out = String::with_capacity(xml.len());
    let mut rest = xml;
    let mut any = false;
    while let Some(at) = rest.find("<w:tag ") {
        let end = rest[at..].find('>').map_or(rest.len(), |e| at + e);
        let head = &rest[at..end];
        let value = head.find("w:val=").and_then(|v| {
            let q = head[v + 6..].chars().next().filter(|q| *q == '"' || *q == '\'')?;
            let s = v + 7;
            let e = head[s..].find(q)? + s;
            Some((at + s, at + e))
        });
        match value {
            Some((s, e)) if e - s > LONG_TAG => {
                let raw = &rest[s..e];
                // The tag's own prefix stays readable (`MENDELEY_CITATION_v3_`).
                let window: String = raw.chars().take(64).collect();
                let prefix = window.rfind('_').map_or("", |i| &window[..=i]);
                *n += 1;
                let placeholder = format!("{prefix}{TAG_MARK}{n}");
                tags.push_str(&format!("{placeholder}\t{raw}\n"));
                out.push_str(&rest[..s]);
                out.push_str(&placeholder);
                rest = &rest[e..];
                any = true;
            }
            _ => {
                out.push_str(&rest[..end]);
                rest = &rest[end..];
            }
        }
    }
    out.push_str(rest);
    any.then_some(out)
}

/// The tag a placeholder stands for (XML-unescaped), from a document's [`LONG_TAGS`] entry.
pub fn long_tag(tags: &[u8], placeholder: &str) -> Option<String> {
    if !placeholder.contains(TAG_MARK) {
        return None;
    }
    let text = std::str::from_utf8(tags).ok()?;
    let key = format!("{placeholder}\t");
    let line = text.lines().find(|l| l.starts_with(&key))?;
    Some(unescape(&line[key.len()..]))
}

/// A saved package with the long tags its placeholders stand for back in place. `None` when
/// nothing changes.
pub fn restore_long_tags(saved: &[u8], tags: &[u8]) -> Option<Vec<u8>> {
    let text = std::str::from_utf8(tags).ok()?;
    let pairs: Vec<(&str, &str)> = text.lines().filter_map(|l| l.split_once('\t')).collect();
    if pairs.is_empty() {
        return None;
    }
    let mut z = zip::ZipArchive::new(Cursor::new(saved)).ok()?;
    let mut changed: Vec<(String, Vec<u8>)> = Vec::new();
    for i in 0..z.len() {
        let name = z.by_index_raw(i).ok()?.name().to_string();
        if !is_story(&name) {
            continue;
        }
        let Some(b) = entry(&mut z, &name) else { continue };
        let xml = String::from_utf8_lossy(&b);
        if !xml.contains(TAG_MARK) {
            continue;
        }
        let mut out = xml.clone().into_owned();
        for (placeholder, raw) in &pairs {
            for q in ['"', '\''] {
                out = out.replace(&format!("={q}{placeholder}{q}"), &format!("={q}{raw}{q}"));
            }
        }
        if out != xml {
            changed.push((name, out.into_bytes()));
        }
    }
    rewrite_entries(&mut z, saved.len(), &changed)
}

// ── Word's sources ───────────────────────────────────────────────────────────

const BIB_NS: &str = "http://schemas.openxmlformats.org/officeDocument/2006/bibliography";

/// Word's sources part as a file had it: the part and its data store properties.
#[derive(Clone, Debug)]
pub struct KeptSources {
    pub item: Vec<u8>,
    pub props: Option<Vec<u8>>,
}

fn entry(z: &mut zip::ZipArchive<Cursor<&[u8]>>, name: &str) -> Option<Vec<u8>> {
    let mut f = z.by_name(name).ok()?;
    let mut b = Vec::new();
    f.read_to_end(&mut b).ok()?;
    Some(b)
}

/// The local name of an XML document's root element.
fn root_local(xml: &str) -> Option<&str> {
    let mut rest = xml;
    loop {
        let i = rest.find('<')?;
        rest = &rest[i + 1..];
        if rest.starts_with('?') || rest.starts_with('!') {
            continue;
        }
        let end = rest.find(|c: char| c.is_whitespace() || c == '>' || c == '/')?;
        let name = &rest[..end];
        return Some(name.rsplit(':').next().unwrap_or(name));
    }
}

/// The sources part's name and its properties part's name in a package.
fn sources_names(z: &mut zip::ZipArchive<Cursor<&[u8]>>) -> Option<(String, Option<String>)> {
    let names: Vec<String> = z.file_names().map(str::to_string).collect();
    for n in &names {
        let lower = n.to_ascii_lowercase();
        let Some(file) = lower.strip_prefix("customxml/") else { continue };
        if file.contains('/') || !file.ends_with(".xml") || file.starts_with("itemprops") {
            continue;
        }
        let Some(b) = entry(z, n) else { continue };
        let xml = String::from_utf8_lossy(&b);
        if root_local(&xml) != Some("Sources") || !xml.contains(BIB_NS) {
            continue;
        }
        // Its properties: the customXmlProps relationship of its rels part.
        let rels_name = format!("{}/_rels/{}.rels", &n[..n.rfind('/').unwrap_or(0)], &n[n.rfind('/').map_or(0, |i| i + 1)..]);
        let props = names.iter().find(|k| k.eq_ignore_ascii_case(&rels_name)).cloned().and_then(|r| entry(z, &r)).and_then(|rels| {
            let rels = String::from_utf8_lossy(&rels).into_owned();
            rels.split("<Relationship ").skip(1).find(|r| r.contains("/customXmlProps\"")).and_then(|r| attr(r, "Target").map(str::to_string))
        });
        let props = props.and_then(|t| {
            let t = t.trim_start_matches("./");
            let full = if let Some(abs) = t.strip_prefix('/') { abs.to_string() } else { format!("customXml/{t}") };
            names.iter().find(|k| k.eq_ignore_ascii_case(&full)).cloned()
        });
        return Some((n.clone(), props));
    }
    None
}

/// Word's sources part of a package as it opens.
pub fn kept_sources(bytes: &[u8]) -> Option<KeptSources> {
    let mut z = zip::ZipArchive::new(Cursor::new(bytes)).ok()?;
    let (item, props) = sources_names(&mut z)?;
    Some(KeptSources { item: entry(&mut z, &item)?, props: props.and_then(|p| entry(&mut z, &p)) })
}

/// The start tag of the root element: (start, end) byte offsets.
fn root_tag(xml: &str) -> Option<(usize, usize)> {
    let mut at = 0;
    loop {
        let i = xml[at..].find('<')? + at;
        let rest = &xml[i + 1..];
        if rest.starts_with('?') || rest.starts_with('!') {
            at = i + 1;
            continue;
        }
        return Some((i, xml[i..].find('>')? + i + 1));
    }
}

/// `name="…"` attributes of a start tag, by local name.
fn local_attr<'a>(tag: &'a str, local: &str) -> Option<(&'a str, &'a str)> {
    let mut rest = tag;
    while let Some(eq) = rest.find("=\"") {
        let name_start = rest[..eq].rfind(|c: char| c.is_whitespace()).map_or(0, |i| i + 1);
        let name = &rest[name_start..eq];
        let v = &rest[eq + 2..];
        let end = v.find('"')?;
        if name.rsplit(':').next() == Some(local) {
            return Some((name, &v[..end]));
        }
        rest = &v[end + 1..];
    }
    None
}

/// Each source's direct children with text only, by local name, as raw (escaped) text:
/// (tag, [(name, text)]).
fn source_fields(xml: &str) -> Vec<(String, Vec<(String, String)>)> {
    let mut out: Vec<(String, Vec<(String, String)>)> = Vec::new();
    // Open elements' local names; the current source's fields; a direct child's text start.
    let mut stack: Vec<String> = Vec::new();
    let mut fields: Option<Vec<(String, String)>> = None;
    let mut child: Option<(String, usize, bool)> = None;
    let mut i = 0;
    while let Some(lt) = xml[i..].find('<').map(|k| k + i) {
        let Some(gt) = xml[lt..].find('>').map(|k| k + lt) else { break };
        let tag = &xml[lt + 1..gt];
        i = gt + 1;
        if tag.starts_with('?') || tag.starts_with('!') {
            continue;
        }
        if let Some(name) = tag.strip_prefix('/') {
            let local = name.trim().rsplit(':').next().unwrap_or("").to_string();
            stack.pop();
            let depth = stack.len();
            if let Some((n, start, nested)) = child.take_if(|c| c.0 == local && depth == 2)
                && let Some(f) = fields.as_mut()
                && !nested
            {
                f.push((n, xml[start..lt].to_string()));
            }
            if local == "Source"
                && depth == 1
                && let Some(f) = fields.take()
            {
                let tag = f.iter().find(|x| x.0 == "Tag").map(|x| x.1.clone()).unwrap_or_default();
                out.push((tag, f));
            }
            continue;
        }
        let empty = tag.ends_with('/');
        let name = tag.trim_end_matches('/').split_whitespace().next().unwrap_or("");
        let local = name.rsplit(':').next().unwrap_or(name).to_string();
        let depth = stack.len();
        if depth == 1 && local == "Source" && !empty {
            fields = Some(Vec::new());
        } else if depth == 2 && fields.is_some() && !empty {
            child = Some((local.clone(), i, false));
        } else if depth > 2
            && let Some(c) = child.as_mut()
        {
            c.2 = true;
        }
        if !empty {
            stack.push(local);
        }
    }
    out
}

/// Kept per source: what Word tracks that the engine's model doesn't.
const SOURCE_KEEP: [&str; 3] = ["Guid", "LCID", "RefOrder"];
/// Kept on the root while the citation style is the same (the style's file name and version).
const ROOT_KEEP: [&str; 3] = ["SelectedStyle", "StyleName", "Version"];

/// The newly written sources part with the original's GUIDs, `RefOrder`, `LCID` and (`keep_style`)
/// root style attributes put back.
fn merge_sources(new: &str, orig: &str, keep_style: bool) -> String {
    let mut out = new.to_string();
    // Root attributes.
    if keep_style && let (Some((a, b)), Some((oa, ob))) = (root_tag(&out), root_tag(orig)) {
        let mut tag = out[a..b].to_string();
        for k in ROOT_KEEP {
            let Some((_, v)) = local_attr(&orig[oa..ob], k) else { continue };
            if let Some((name, old)) = local_attr(&tag, k) {
                tag = tag.replacen(&format!("{name}=\"{old}\""), &format!("{name}=\"{v}\""), 1);
            } else {
                let at = tag.len() - if tag.ends_with("/>") { 2 } else { 1 };
                tag.insert_str(at, &format!(" {k}=\"{v}\""));
            }
        }
        out.replace_range(a..b, &tag);
    }
    // Per source, by tag.
    let orig_fields = source_fields(orig);
    let mut result = String::with_capacity(out.len() + 256);
    let mut rest = out.as_str();
    while let Some(i) = rest.find("</b:Source>") {
        let (block, after) = rest.split_at(i);
        let start = block.rfind("<b:Source>").unwrap_or(0);
        let tag = block[start..].split("<b:Tag>").nth(1).and_then(|t| t.split("</b:Tag>").next()).unwrap_or("");
        result.push_str(block);
        if let Some((_, fields)) = orig_fields.iter().find(|(t, _)| t == tag) {
            for k in SOURCE_KEEP {
                if block[start..].contains(&format!("<b:{k}>")) {
                    continue;
                }
                if let Some((_, v)) = fields.iter().find(|f| f.0 == k) {
                    result.push_str(&format!("<b:{k}>{v}</b:{k}>"));
                }
            }
        }
        result.push_str("</b:Source>");
        rest = &after["</b:Source>".len()..];
    }
    result.push_str(rest);
    result
}

/// `saved` with Word's sources part as it was: the original bytes when neither the sources nor
/// the citation style changed, else the new part with the original's details (and its style
/// attributes when only the sources changed); the store's original `itemID`; and the part's
/// content type `application/xml`. `None` when the saved package has no sources part (or is not
/// a zip).
pub fn restore_sources(saved: &[u8], kept: &KeptSources, sources_edited: bool, style_changed: bool) -> Option<Vec<u8>> {
    let edited = sources_edited || style_changed;
    let mut z = zip::ZipArchive::new(Cursor::new(saved)).ok()?;
    let (item, props) = sources_names(&mut z)?;
    let mut changed: Vec<(String, Vec<u8>)> = Vec::new();
    let new_item = entry(&mut z, &item)?;
    let item_bytes = if edited {
        merge_sources(&String::from_utf8_lossy(&new_item), &String::from_utf8_lossy(&kept.item), !style_changed).into_bytes()
    } else {
        kept.item.clone()
    };
    if item_bytes != new_item {
        changed.push((item.clone(), item_bytes));
    }
    if let (Some(p), Some(orig)) = (&props, &kept.props) {
        let new_props = entry(&mut z, p)?;
        let bytes = if edited {
            let n = String::from_utf8_lossy(&new_props).into_owned();
            let o = String::from_utf8_lossy(orig);
            match (
                root_tag(&n).and_then(|(a, b)| local_attr(&n[a..b], "itemID").map(|(k, v)| (k.to_string(), v.to_string()))),
                root_tag(&o).and_then(|(a, b)| local_attr(&o[a..b], "itemID")),
            ) {
                (Some((k, v)), Some((_, ov))) => n.replacen(&format!("{k}=\"{v}\""), &format!("{k}=\"{ov}\""), 1).into_bytes(),
                _ => new_props.clone(),
            }
        } else {
            orig.clone()
        };
        if bytes != new_props {
            changed.push((p.clone(), bytes));
        }
    }
    if let Some(ct) = plain_xml_type(&mut z, &item) {
        changed.push(ct);
    }
    rewrite_entries(&mut z, saved.len(), &changed)
}

/// `[Content_Types].xml` without an override giving the sources part `item` a type of its own:
/// plain XML (the default for .xml), as Word's validator wants. `None` when it has none.
fn plain_xml_type(z: &mut zip::ZipArchive<Cursor<&[u8]>>, item: &str) -> Option<(String, Vec<u8>)> {
    let ct_name = "[Content_Types].xml";
    let ct = String::from_utf8_lossy(&entry(z, ct_name)?).into_owned();
    let part = format!("/{item}");
    let mut fixed = ct.clone();
    let mut search = 0;
    while let Some(i) = fixed[search..].find("<Override ").map(|i| i + search) {
        let end = fixed[i..].find("/>").map_or(fixed.len(), |e| i + e + 2);
        let o = &fixed[i..end];
        if attr(o, "PartName").is_some_and(|n| n.eq_ignore_ascii_case(&part)) && attr(o, "ContentType") != Some("application/xml") {
            fixed.replace_range(i..end, "");
            continue;
        }
        search = end;
    }
    (fixed != ct).then(|| (ct_name.to_string(), fixed.into_bytes()))
}

/// A saved package whose Word sources part Key made (no file had one): only its content type
/// fixed. `None` when nothing changes.
pub fn sources_content_type(saved: &[u8]) -> Option<Vec<u8>> {
    let mut z = zip::ZipArchive::new(Cursor::new(saved)).ok()?;
    let (item, _) = sources_names(&mut z)?;
    let ct = plain_xml_type(&mut z, &item)?;
    rewrite_entries(&mut z, saved.len(), &[ct])
}

/// The package with `changed` entries replaced (the others copied as they are).
fn rewrite_entries(z: &mut zip::ZipArchive<Cursor<&[u8]>>, size: usize, changed: &[(String, Vec<u8>)]) -> Option<Vec<u8>> {
    if changed.is_empty() {
        return None;
    }
    let mut w = zip::ZipWriter::new(Cursor::new(Vec::with_capacity(size)));
    for i in 0..z.len() {
        let name = z.by_index_raw(i).ok()?.name().to_string();
        if let Some((_, b)) = changed.iter().find(|(k, _)| *k == name) {
            let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
            w.start_file(name, opts).ok()?;
            w.write_all(b).ok()?;
        } else {
            w.raw_copy_file(z.by_index_raw(i).ok()?).ok()?;
        }
    }
    Some(w.finish().ok()?.into_inner())
}

// ── EndNote's field data ─────────────────────────────────────────────────────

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
    inline_endnote(xml, &mut Vec::new())
}

/// The same, each inlined field recorded in `kept` (see [`ENDNOTE_DATA`]).
fn inline_endnote(xml: &str, kept: &mut Vec<serde_json::Value>) -> Option<String> {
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
                    kept.push(serde_json::json!({"x": x, "code": parent.code, "data": parent.data, "nested": {"code": f.code, "data": f.data}}));
                    parent.inlined = true;
                    parent.code.push_str(&x);
                } else if code == "ADDIN EN.CITE"
                    && !f.inlined
                    && let Some(x) = decode(&f.data)
                    && let Some(at) = run_span(f.sep.unwrap_or(run))
                {
                    edits.push((at.0, at.0, format!("<w:r><w:instrText xml:space=\"preserve\">{} </w:instrText></w:r>", escape(&x))));
                    kept.push(serde_json::json!({"x": x, "code": f.code, "data": f.data}));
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

/// One story part's XML with each EndNote field whose code is still one [`inline_endnote`]
/// wrote put back as the file had it: its code, its begin marker's `w:fldData` and its nested
/// `ADDIN EN.CITE.DATA` field. `None` when nothing changed.
fn restore_endnote_part(xml: &str, kept: &[(String, serde_json::Value)]) -> Option<String> {
    const OPEN: &str = "<w:instrText";
    const CLOSE: &str = "</w:instrText>";
    const BEGIN: &str = "<w:fldChar w:fldCharType=\"begin\"/>";
    let mut edits: Vec<(usize, usize, String)> = Vec::new();
    let mut from = 0;
    while let Some(at) = xml[from..].find(OPEN).map(|i| from + i) {
        let Some(body) = xml[at..].find('>').map(|i| at + i + 1) else { break };
        let Some(end) = xml[body..].find(CLOSE).map(|i| body + i) else { break };
        from = end + CLOSE.len();
        if xml[at..body].ends_with("/>") {
            continue;
        }
        let code = unescape(&xml[body..end]);
        let Some(x) = code.trim().strip_prefix("ADDIN EN.CITE").map(str::trim) else { continue };
        let Some((_, k)) = kept.iter().find(|(kx, _)| kx == x) else { continue };
        let s = |v: &serde_json::Value| v.as_str().unwrap_or("").to_string();
        // The field's begin marker: the last field character before the code, a begin.
        let Some(b) = xml[..at].rfind("<w:fldChar ") else { continue };
        if !xml[b..].starts_with(BEGIN) || b + BEGIN.len() > at {
            continue;
        }
        let data = s(&k["data"]);
        if !data.trim().is_empty() {
            edits.push((
                b,
                b + BEGIN.len(),
                format!("<w:fldChar w:fldCharType=\"begin\"><w:fldData xml:space=\"preserve\">{data}</w:fldData></w:fldChar>"),
            ));
        }
        edits.push((body, end, escape(&s(&k["code"]))));
        if let Some(nested) = k.get("nested").filter(|n| n.is_object()) {
            let Some(run_end) = xml[end..].find("</w:r>").map(|i| end + i + "</w:r>".len()) else { continue };
            // The code's own run formatting, for the runs added after it.
            let run_start = xml[..at].rfind("<w:r>").into_iter().chain(xml[..at].rfind("<w:r ")).max().unwrap_or(at);
            let rpr = xml[run_start..at].find("<w:rPr>").and_then(|i| {
                let i = run_start + i;
                xml[i..at].find("</w:rPr>").map(|e| &xml[i..i + e + "</w:rPr>".len()])
            });
            let rpr = rpr.unwrap_or("");
            edits.push((
                run_end,
                run_end,
                format!(
                    "<w:r>{rpr}<w:fldChar w:fldCharType=\"begin\"><w:fldData xml:space=\"preserve\">{}</w:fldData></w:fldChar></w:r><w:r>{rpr}<w:instrText xml:space=\"preserve\">{}</w:instrText></w:r><w:r>{rpr}<w:fldChar w:fldCharType=\"end\"/></w:r>",
                    s(&nested["data"]),
                    escape(&s(&nested["code"]))
                ),
            ));
        }
    }
    if edits.is_empty() {
        return None;
    }
    edits.sort_by_key(|e| (e.0, e.1));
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

// ── Citation field codes as the file spaced them ────────────────────────────

/// Whether a trimmed field code is a citation's or a bibliography's.
fn is_citation_code(t: &str) -> bool {
    let up = t.get(..t.len().min(12)).unwrap_or("").to_ascii_uppercase();
    up.starts_with("ADDIN") || up.starts_with("CITATION") || up.starts_with("BIBLIOGRAPHY")
}

/// Each citation field code of a story part whose text isn't ` <code trimmed> ` (what the engine
/// writes), appended to `out` (see [`FIELD_CODES`]).
fn record_field_codes(xml: &str, out: &mut Vec<serde_json::Value>) {
    const OPEN: &str = "<w:instrText";
    const CLOSE: &str = "</w:instrText>";
    // Open fields, innermost last: their raw code so far.
    let mut stack: Vec<String> = Vec::new();
    let mut at = 0;
    while let Some(i) = xml[at..].find('<').map(|i| at + i) {
        let Some(e) = xml[i..].find('>').map(|e| i + e) else { break };
        let tag = &xml[i..=e];
        at = e + 1;
        if tag.starts_with("<w:fldChar ") {
            match attr(tag, "w:fldCharType") {
                Some("begin") => stack.push(String::new()),
                Some("end") => {
                    let Some(raw) = stack.pop() else { continue };
                    let t = unescape(&raw);
                    let t = t.trim();
                    if is_citation_code(t) && raw != format!(" {} ", escape_quoted(t)) {
                        out.push(serde_json::json!({"t": t, "raw": raw}));
                    }
                }
                _ => {}
            }
        } else if tag.starts_with(OPEN)
            && (tag.as_bytes().get(OPEN.len()) == Some(&b'>') || tag.as_bytes().get(OPEN.len()) == Some(&b' '))
            && !tag.ends_with("/>")
        {
            let Some(end) = xml[at..].find(CLOSE).map(|c| at + c) else { break };
            if let Some(code) = stack.last_mut() {
                code.push_str(&xml[at..end]);
            }
            at = end + CLOSE.len();
        }
    }
}

/// Text escaped as the engine writes it (quotes too).
fn escape_quoted(s: &str) -> String {
    escape(s).replace('"', "&quot;")
}

/// A saved package with each citation field code recorded in [`FIELD_CODES`] spaced as the file
/// had it again, where the code is still the same. `None` when nothing changes.
pub fn restore_field_codes(saved: &[u8], recorded: &[u8]) -> Option<Vec<u8>> {
    const OPEN: &str = "<w:instrText";
    const CLOSE: &str = "</w:instrText>";
    let mut kept: Vec<(String, String)> = Vec::new();
    for v in std::str::from_utf8(recorded).ok()?.lines().filter_map(|l| serde_json::from_str::<serde_json::Value>(l).ok()) {
        if let (Some(t), Some(raw)) = (v["t"].as_str(), v["raw"].as_str())
            && !kept.iter().any(|(k, _)| k == t)
        {
            kept.push((t.to_string(), raw.to_string()));
        }
    }
    if kept.is_empty() {
        return None;
    }
    let mut z = zip::ZipArchive::new(Cursor::new(saved)).ok()?;
    let mut changed: Vec<(String, Vec<u8>)> = Vec::new();
    for i in 0..z.len() {
        let name = z.by_index_raw(i).ok()?.name().to_string();
        if !is_story(&name) {
            continue;
        }
        let Some(b) = entry(&mut z, &name) else { continue };
        let xml = String::from_utf8_lossy(&b);
        let mut out = String::with_capacity(xml.len());
        let mut at = 0;
        let mut any = false;
        while let Some(i) = xml[at..].find(OPEN).map(|i| at + i) {
            let Some(body) = xml[i..].find('>').map(|e| i + e + 1) else { break };
            if xml[i..body].ends_with("/>") {
                out.push_str(&xml[at..body]);
                at = body;
                continue;
            }
            let Some(end) = xml[body..].find(CLOSE).map(|e| body + e) else { break };
            out.push_str(&xml[at..body]);
            let text = unescape(&xml[body..end]);
            let t = text.trim();
            match kept.iter().find(|(k, _)| k == t) {
                Some((_, raw)) if text.starts_with(' ') && text.ends_with(' ') => {
                    out.push_str(raw);
                    any = true;
                }
                _ => out.push_str(&xml[body..end]),
            }
            at = end;
        }
        out.push_str(&xml[at..]);
        if any && out != xml {
            changed.push((name, out.into_bytes()));
        }
    }
    rewrite_entries(&mut z, saved.len(), &changed)
}

/// A saved package with EndNote's fields that are as the file had them (see [`ENDNOTE_DATA`])
/// back in their original form. `None` when nothing changes.
pub fn restore_endnote_data(saved: &[u8], recorded: &[u8]) -> Option<Vec<u8>> {
    let kept: Vec<(String, serde_json::Value)> = std::str::from_utf8(recorded)
        .ok()?
        .lines()
        .filter_map(|l| serde_json::from_str::<serde_json::Value>(l).ok())
        .filter_map(|v| Some((v["x"].as_str()?.trim().to_string(), v)))
        .collect();
    if kept.is_empty() {
        return None;
    }
    let mut z = zip::ZipArchive::new(Cursor::new(saved)).ok()?;
    let mut changed: Vec<(String, Vec<u8>)> = Vec::new();
    for i in 0..z.len() {
        let name = z.by_index_raw(i).ok()?.name().to_string();
        if !is_story(&name) {
            continue;
        }
        let Some(b) = entry(&mut z, &name) else { continue };
        let xml = String::from_utf8_lossy(&b);
        if !xml.contains("EN.CITE") {
            continue;
        }
        if let Some(out) = restore_endnote_part(&xml, &kept) {
            changed.push((name, out.into_bytes()));
        }
    }
    rewrite_entries(&mut z, saved.len(), &changed)
}

// ── Zotero's reference marks in OpenDocument ─────────────────────────────────

/// A saved OpenDocument file (`.odt` package or flat `.fodt`) with each bookmark named as Zotero
/// names its LibreOffice citations (`ZOTERO_ITEM CSL_CITATION {…} RND…`) written as the reference
/// mark it was: the engine reads reference marks as bookmarks and writes them back as bookmarks,
/// which Zotero's LibreOffice plugin does not read. `None` when there is none.
pub fn zotero_reference_marks(name: &str, saved: &[u8]) -> Option<Vec<u8>> {
    if name.to_ascii_lowercase().ends_with(".fodt") {
        return zotero_marks_xml(std::str::from_utf8(saved).ok()?).map(String::into_bytes);
    }
    let mut z = zip::ZipArchive::new(Cursor::new(saved)).ok()?;
    let mut changed: Vec<(usize, String)> = Vec::new();
    for i in 0..z.len() {
        let Ok(mut f) = z.by_index(i) else { continue };
        if !matches!(f.name(), "content.xml" | "styles.xml") {
            continue;
        }
        let mut xml = String::new();
        if f.read_to_string(&mut xml).is_err() {
            continue;
        }
        if let Some(out) = zotero_marks_xml(&xml) {
            changed.push((i, out));
        }
    }
    if changed.is_empty() {
        return None;
    }
    let mut w = zip::ZipWriter::new(Cursor::new(Vec::with_capacity(saved.len())));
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

/// [`zotero_reference_marks`] over one XML file.
fn zotero_marks_xml(xml: &str) -> Option<String> {
    const MARK: &str = "ZOTERO_ITEM ";
    if !xml.contains(&format!("text:name=\"{MARK}")) {
        return None;
    }
    let mut out = String::with_capacity(xml.len());
    let mut rest = xml;
    let mut changed = false;
    while let Some(at) = rest.find("<text:bookmark") {
        out.push_str(&rest[..at]);
        let tag_end = rest[at..].find('>').map(|e| at + e + 1);
        let Some(tag_end) = tag_end else { break };
        let tag = &rest[at..tag_end];
        let elem = tag[1..].split(|c: char| c.is_whitespace() || c == '/' || c == '>').next().unwrap_or("");
        let mark = match elem {
            "text:bookmark" => Some("text:reference-mark"),
            "text:bookmark-start" => Some("text:reference-mark-start"),
            "text:bookmark-end" => Some("text:reference-mark-end"),
            _ => None,
        };
        let name = tag.split_once("text:name=\"").and_then(|(_, n)| n.split_once('"')).map(|(n, _)| n);
        match (mark, name) {
            (Some(mark), Some(name)) if name.starts_with(MARK) && tag.ends_with("/>") => {
                out.push_str(&format!("<{mark} text:name=\"{name}\"/>"));
                changed = true;
            }
            _ => out.push_str(tag),
        }
        rest = &rest[tag_end..];
    }
    out.push_str(rest);
    changed.then_some(out)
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

    #[test]
    fn edited_sources_keep_word_s_own_details() {
        // Word writes some files with the default namespace only.
        let orig = r#"<?xml version="1.0"?><Sources xmlns="http://schemas.openxmlformats.org/officeDocument/2006/bibliography" SelectedStyle="\APASixthEditionOfficeOnline.xsl" StyleName="APA" Version="6"><Source><Tag>Doe20</Tag><Guid>{G1}</Guid><LCID>1033</LCID><Author><Author><NameList><Person><Last>Doe</Last></Person></NameList></Author></Author><RefOrder>3</RefOrder></Source></Sources>"#;
        let new = r#"<?xml version="1.0"?><b:Sources SelectedStyle="\APA.XSL" StyleName="APA" xmlns:b="http://schemas.openxmlformats.org/officeDocument/2006/bibliography"><b:Source><b:Tag>Doe20</b:Tag><b:Title>T</b:Title></b:Source><b:Source><b:Tag>New</b:Tag></b:Source></b:Sources>"#;
        let m = merge_sources(new, orig, true);
        assert!(m.contains(r#"SelectedStyle="\APASixthEditionOfficeOnline.xsl""#) && m.contains(r#"Version="6""#), "{m}");
        assert!(m.contains("<b:Title>T</b:Title><b:Guid>{G1}</b:Guid><b:LCID>1033</b:LCID><b:RefOrder>3</b:RefOrder></b:Source><b:Source><b:Tag>New</b:Tag></b:Source>"), "{m}");
        // A new style: its own attributes stay.
        let m = merge_sources(new, orig, false);
        assert!(m.contains(r#"SelectedStyle="\APA.XSL""#) && !m.contains("Version"), "{m}");
        assert!(m.contains("<b:Guid>{G1}</b:Guid>"), "{m}");
    }
}
