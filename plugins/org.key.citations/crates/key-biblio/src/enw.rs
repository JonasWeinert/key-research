// EndNote tagged format (.enw; File › Export with the "EndNote Export" style, and the
// "EndNote" download many publisher sites offer), a descendant of Refer/BibIX: one field a
// line as `%T Title`, records separated by a blank line, `%0` (the reference type, with
// EndNote XML's type names) first. Lines without a tag continue the value before them;
// EndNote writes keywords that way, one a line under a single `%K`.
// Tags as in EndNote's "EndNote Import" filter and Zotero's "Refer/BibIX" translator.
use crate::endnote::{is_issn, person, person_name, read_date, read_type, ref_type, write_date};
use crate::export::{ExportItem, ExportOptions};
use crate::fields::{self, keep, put};
use crate::{Record, Warning};
use key_store::SourceInput;
use serde_json::Value as Json;

const NS: &str = "enw";

/// Tags that are not letters or digits, by the name their kept property gets.
const SYMBOLS: &[(char, &str)] = &[
    ('+', "author-address"),
    ('^', "caption"),
    ('~', "database"),
    ('&', "section"),
    ('(', "original-publication"),
    (')', "reprint-edition"),
    ('*', "reviewed-item"),
    ('#', "custom5"),
    ('$', "custom6"),
    (']', "custom7"),
    ('=', "last-modified"),
];

/// `('T', "A title")` for a tag line.
fn tag_line(line: &str) -> Option<(char, &str)> {
    let mut chars = line.chars();
    if chars.next() != Some('%') {
        return None;
    }
    let tag = chars.next().filter(|c| c.is_ascii_graphic())?;
    let rest = chars.as_str();
    (rest.is_empty() || rest.starts_with([' ', '\t'])).then(|| (tag, rest.trim()))
}

/// Whether text starts like an EndNote tagged file.
pub fn looks_like(text: &str) -> bool {
    text.lines().map(str::trim_end).find(|l| !l.trim().is_empty()).is_some_and(|l| tag_line(l).is_some_and(|(tag, value)| tag == '0' && !value.is_empty()))
}

fn finish(tags: Vec<(char, String)>, line: usize) -> Option<Record> {
    let value_of = |tag: char| tags.iter().find(|(t, _)| *t == tag).map(|(_, v)| v.trim()).filter(|v| !v.is_empty());
    let (item_type, kept_type) = read_type(value_of('0').unwrap_or(""));
    let mut input: SourceInput = fields::reference_input(item_type);
    if let Some(name) = kept_type {
        keep(&mut input, NS, "0", &name);
    }
    let mut record = Record { line, ..Default::default() };
    let pubmed = ['W', '~'].iter().any(|t| value_of(*t).is_some_and(|v| ["nlm", "pubmed", "medline"].iter().any(|n| v.to_lowercase().contains(n))));
    let article = matches!(item_type, "article" | "magazine-article" | "newspaper-article");
    for (tag, value) in &tags {
        let value = value.trim();
        if value.is_empty() {
            continue;
        }
        match tag {
            '0' | 'D' | '8' => {}
            'A' => input.creators.push(person(value, "author")),
            'E' => input.creators.push(person(value, "editor")),
            'Y' => input.creators.push(person(value, "series-editor")),
            '?' => input.creators.push(person(value, "translator")),
            'T' => put(&mut input, "title", value),
            'J' => put(&mut input, "containerTitle", value),
            // A book's secondary title is its series; elsewhere it is what the work is in.
            'B' if matches!(item_type, "book" | "edited-volume" | "thesis" | "report") => put(&mut input, "series", value),
            'B' => put(&mut input, "containerTitle", value),
            'S' => put(&mut input, "series", value),
            'V' => put(&mut input, "volume", value),
            'N' => put(&mut input, "issue", value),
            'P' => put(&mut input, "pages", value),
            '7' => put(&mut input, "edition", value),
            'I' if item_type == "thesis" => put(&mut input, "institution", value),
            'I' => put(&mut input, "publisher", value),
            'C' => put(&mut input, "place", value),
            '@' => {
                for number in value.lines().map(str::trim).filter(|n| !n.is_empty()) {
                    put(&mut input, if is_issn(number) { "issn" } else { "isbn" }, number);
                }
            }
            'R' => put(&mut input, "doi", value),
            'U' => {
                for url in value.lines().map(str::trim).filter(|u| !u.is_empty()) {
                    if fields::text(&input.fields, "url").is_none() {
                        put(&mut input, "url", url);
                    } else {
                        keep(&mut input, NS, "U", url);
                    }
                }
            }
            'X' => put(&mut input, "abstract", value),
            'K' => fields::add_tags(&mut input, value.split(['\n', ';']).map(|k| k.trim().to_string()).filter(|k| !k.is_empty())),
            'Z' | '<' => record.notes.push(value.to_string()),
            'G' => put(&mut input, "language", value),
            '9' => put(&mut input, "genre", value),
            'F' => put(&mut input, "citationKey", value),
            '!' => put(&mut input, "shortTitle", value),
            'O' if article => put(&mut input, "containerShort", value),
            '[' => put(&mut input, "accessed", value),
            '>' => record.files.extend(value.lines().map(|f| f.trim().strip_prefix("file://").unwrap_or(f.trim()).to_string()).filter(|f| !f.is_empty())),
            'M' if pubmed && value.chars().all(|c| c.is_ascii_digit()) => put(&mut input, "pmid", value),
            'W' if pubmed && value.eq_ignore_ascii_case("nlm") => {}
            '2' if value.to_ascii_uppercase().starts_with("PMC") && value[3..].chars().all(|c| c.is_ascii_digit()) => put(&mut input, "pmcid", value),
            other => match SYMBOLS.iter().find(|(c, _)| c == other) {
                Some((_, name)) => keep(&mut input, NS, name, value),
                None if other.is_ascii_alphanumeric() => keep(&mut input, NS, &other.to_string(), value),
                None => {}
            },
        }
    }
    if let Some(date) = read_date(value_of('D'), value_of('8')) {
        put(&mut input, "date", &date);
    }
    record.source = input;
    (fields::text(&record.source.fields, "title").is_some() || !record.source.creators.is_empty()).then_some(record)
}

pub fn parse(text: &str, progress: &dyn Fn(usize, usize)) -> (Vec<Record>, Vec<Warning>) {
    let mut records = Vec::new();
    let mut warnings = Vec::new();
    let mut tags: Vec<(char, String)> = Vec::new();
    let mut start_line = 0;
    let total = text.len();
    let mut done = 0;
    let flush = |tags: &mut Vec<(char, String)>, start: usize, records: &mut Vec<Record>, warnings: &mut Vec<Warning>| {
        if tags.is_empty() {
            return;
        }
        match finish(std::mem::take(tags), start) {
            Some(record) => records.push(record),
            None => warnings.push(Warning { line: start, message: format!("The entry at line {start} has no title or author and was left out") }),
        }
    };
    for (index, line) in text.lines().enumerate() {
        done += line.len() + 1;
        if index % 20000 == 0 {
            progress(done.min(total), total);
        }
        let line = line.trim_end();
        if line.trim().is_empty() {
            flush(&mut tags, start_line, &mut records, &mut warnings);
            continue;
        }
        match tag_line(line) {
            Some((tag, value)) => {
                if tag == '0' {
                    flush(&mut tags, start_line, &mut records, &mut warnings);
                }
                if tags.is_empty() {
                    start_line = index + 1;
                }
                tags.push((tag, value.to_string()));
            }
            None => match tags.last_mut() {
                Some((tag, value)) => {
                    let joiner = if matches!(tag, 'X' | 'Z' | '<' | 'K' | 'U' | '>' | '@') { "\n" } else { " " };
                    if !value.is_empty() {
                        value.push_str(joiner);
                    }
                    value.push_str(line.trim());
                }
                None => warnings.push(Warning { line: index + 1, message: format!("Line {} is outside an entry", index + 1) }),
            },
        }
    }
    flush(&mut tags, start_line, &mut records, &mut warnings);
    progress(total, total);
    (records, warnings)
}

// ── Writing ──────────────────────────────────────────────────────────────────

pub fn write_entry(item: &ExportItem, options: &ExportOptions) -> String {
    let source = item.source;
    let f = &source.fields;
    let text = |name: &str| fields::text(f, name).map(str::to_string);
    let item_type = text("itemType").unwrap_or_else(|| "document".into());
    let type_name = source.properties.get("enw.0").and_then(Json::as_str).map(str::to_string).unwrap_or_else(|| ref_type(&item_type).to_string());
    let mut out = String::new();
    let mut line = |tag: char, value: &str| {
        // A blank line would end the record, and a further line starting with a tag would
        // read as a field.
        let lines: Vec<String> = value.lines().map(str::trim).filter(|l| !l.is_empty()).map(|l| if tag_line(l).is_some() { format!(" {l}") } else { l.to_string() }).collect();
        if !lines.is_empty() {
            out.push_str(&format!("%{tag} {}\n", lines.join("\n")));
        }
    };
    let opt = |value: Option<String>| value.unwrap_or_default();
    line('0', &type_name);
    for (role, tag) in [("author", 'A'), ("editor", 'E'), ("series-editor", 'Y'), ("translator", '?')] {
        for name in source.creators.iter().filter(|c| c.role == role).filter_map(person_name) {
            line(tag, &name);
        }
    }
    line('T', &opt(text("title")));
    let article = matches!(item_type.as_str(), "article" | "magazine-article" | "newspaper-article");
    let book_like = matches!(item_type.as_str(), "book" | "edited-volume" | "thesis" | "report");
    if !book_like {
        line(if article { 'J' } else { 'B' }, &opt(text("containerTitle")));
    }
    line(if book_like { 'B' } else { 'S' }, &opt(text("series")));
    let (year, date) = write_date(f);
    line('D', &opt(year));
    line('8', &opt(date));
    line('V', &opt(text("volume")));
    line('N', &opt(text("issue")));
    line('P', &opt(text("pages")));
    line('7', &opt(text("edition")));
    line('I', &opt(text("publisher").or(text("institution"))));
    line('C', &opt(text("place")));
    line('@', &opt(text("isbn")));
    line('@', &opt(text("issn")));
    line('R', &opt(text("doi")));
    if let Some(pmid) = text("pmid") {
        line('M', &pmid);
        line('W', "NLM");
    }
    line('2', &opt(text("pmcid")));
    line('U', &opt(text("url")));
    line('[', &opt(text("accessed")));
    line('9', &opt(text("genre")));
    line('G', &opt(text("language")));
    line('!', &opt(text("shortTitle")));
    if article {
        line('O', &opt(text("containerShort")));
    }
    if options.abstracts {
        line('X', &opt(text("abstract")));
    }
    if options.keywords {
        line('K', &source.tags.join("\n"));
    }
    if options.files {
        if let Some(path) = text("filePath") {
            line('>', &format!("file://{path}"));
        }
    }
    if options.notes {
        for note in &item.notes {
            line('<', note);
        }
    }
    line('Z', &opt(text("extra")));
    line('F', &item.key);
    for (name, value) in &source.properties {
        let Some(field) = name.strip_prefix("enw.").filter(|f| *f != "0") else { continue };
        let Some(value) = value.as_str() else { continue };
        let tag = match SYMBOLS.iter().find(|(_, n)| *n == field) {
            Some((tag, _)) => *tag,
            None if field.len() == 1 => field.chars().next().unwrap_or('1'),
            None => continue,
        };
        for part in value.split("; ") {
            line(tag, part);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_tags_continuations_and_records() {
        let text = "%0 Journal Article\n%A Smith, John\n%A World Health Organization,\n%T A long title\nthat continues\n%J Journal of Tests\n%D 2020\n%8 May 3\n%V 12\n%N 4\n%P 10-20\n%@ 1234-5678\n%R 10.1/abc\n%K alpha\nbeta\n%Z A note\n%> file:///tmp/x.pdf\n%1 custom\n\n%0 Book\n%A Doe, Jane\n%T A Book\n%B A Series\n%I Press\n%@ 978-0-201-03801-3\n";
        assert!(looks_like(text));
        let (records, warnings) = parse(text, &|_, _| {});
        assert!(warnings.is_empty(), "{warnings:?}");
        assert_eq!(records.len(), 2);
        let r = &records[0];
        assert_eq!(r.title(), "A long title that continues");
        assert_eq!(r.source.creators[0].family.as_deref(), Some("Smith"));
        assert_eq!(r.source.creators[1].literal.as_deref(), Some("World Health Organization"));
        assert_eq!(fields::text(&r.source.fields, "date"), Some("2020-05-03"));
        assert_eq!(fields::text(&r.source.fields, "containerTitle"), Some("Journal of Tests"));
        assert_eq!(fields::text(&r.source.fields, "issn"), Some("1234-5678"));
        assert_eq!(r.source.tags, ["alpha", "beta"]);
        assert_eq!(r.notes, ["A note"]);
        assert_eq!(r.files, ["/tmp/x.pdf"]);
        assert_eq!(r.source.properties.get("enw.1").and_then(Json::as_str), Some("custom"));
        assert_eq!(fields::text(&records[1].source.fields, "series"), Some("A Series"));
        assert_eq!(fields::text(&records[1].source.fields, "isbn"), Some("978-0-201-03801-3"));
        assert_eq!(records[1].line, 20);
    }
}
