//! The keyword index's stems (Snowball, through rust-stemmers, MIT): "predicting",
//! "predicted" and "prediction" all find each other, in the language of the text.
//!
//! The words as written stay in `chunks_fts` and `sources_fts` (snippets, phrases, typing a
//! prefix); their stems go into `chunks_stem` and `sources_stem`, contentless FTS5 tables written
//! here, next to every write of the other two. A passage's language is its source's `language`
//! when the library knows it, else read from the text (function words); a query's words are
//! stemmed in English and in the language they look like, so a German query finds German
//! passages and English words still match English ones. Libraries from before the stems are
//! filled in the background (`Store::backfill_stems`, from the indexer's idle loop).
use crate::{Result, e};
use rusqlite::{Connection, OptionalExtension, params};
use rust_stemmers::{Algorithm, Stemmer};
use std::collections::BTreeSet;
use std::sync::OnceLock;

/// Bumped when the stems change (a new language, other tokens): the index is rebuilt. Migration
/// 024 marks an empty library as current at "1".
const VERSION: &str = "1";
const META: &str = "stemIndex";

const LANGUAGES: &[(&str, Algorithm, &[&str])] = &[
    ("en", Algorithm::English, &["the", "and", "of", "to", "in", "is", "that", "with", "for", "was", "were", "are", "this", "by", "from"]),
    ("de", Algorithm::German, &["der", "die", "und", "das", "ist", "mit", "von", "den", "nicht", "bei", "eine", "ein", "auf", "für", "zu", "dem", "des", "im"]),
    ("fr", Algorithm::French, &["le", "la", "les", "et", "des", "est", "une", "un", "du", "dans", "pour", "que", "qui", "sur", "avec"]),
    ("es", Algorithm::Spanish, &["el", "los", "las", "y", "del", "es", "una", "por", "con", "para", "que", "se", "como", "en"]),
    ("it", Algorithm::Italian, &["il", "gli", "della", "di", "che", "è", "per", "una", "con", "sono", "nel", "delle", "non"]),
    ("nl", Algorithm::Dutch, &["het", "een", "van", "en", "de", "is", "dat", "met", "voor", "zijn", "niet", "op", "ook"]),
    ("pt", Algorithm::Portuguese, &["os", "as", "uma", "um", "do", "da", "dos", "das", "com", "para", "não", "por", "que", "é"]),
    ("sv", Algorithm::Swedish, &["och", "att", "det", "som", "är", "för", "med", "inte", "av", "på", "en"]),
    ("da", Algorithm::Danish, &["og", "at", "det", "som", "er", "for", "med", "ikke", "af", "på", "til"]),
    ("no", Algorithm::Norwegian, &["og", "å", "det", "som", "er", "for", "med", "ikke", "av", "på", "til"]),
    ("fi", Algorithm::Finnish, &["ja", "on", "ei", "että", "se", "oli", "kun", "mutta", "tai"]),
    ("ru", Algorithm::Russian, &["и", "в", "не", "на", "что", "с", "по", "это", "как"]),
    ("tr", Algorithm::Turkish, &["ve", "bir", "bu", "ile", "için", "da", "de", "olarak"]),
    ("ro", Algorithm::Romanian, &["și", "în", "este", "cu", "pentru", "care", "din", "la"]),
    ("hu", Algorithm::Hungarian, &["a", "az", "és", "hogy", "nem", "egy", "is", "van"]),
];

fn stemmer(language: &str) -> &'static Stemmer {
    static STEMMERS: OnceLock<Vec<Stemmer>> = OnceLock::new();
    let all = STEMMERS.get_or_init(|| LANGUAGES.iter().map(|(_, a, _)| Stemmer::create(*a)).collect());
    let at = LANGUAGES.iter().position(|(code, _, _)| *code == language).unwrap_or(0);
    &all[at]
}

/// A language code the stemmers know for a source's `language` ("en-US", "eng", "German"),
/// else None.
pub fn known(language: &str) -> Option<&'static str> {
    let l = language.trim().to_lowercase();
    let names = [("en", "english"), ("de", "german"), ("fr", "french"), ("es", "spanish"), ("it", "italian"), ("nl", "dutch"), ("pt", "portuguese"), ("sv", "swedish"), ("da", "danish"), ("no", "norwegian"), ("fi", "finnish"), ("ru", "russian"), ("tr", "turkish"), ("ro", "romanian"), ("hu", "hungarian")];
    let three = [("eng", "en"), ("ger", "de"), ("deu", "de"), ("fre", "fr"), ("fra", "fr"), ("spa", "es"), ("ita", "it"), ("dut", "nl"), ("nld", "nl"), ("por", "pt"), ("swe", "sv"), ("dan", "da"), ("nor", "no"), ("nob", "no"), ("fin", "fi"), ("rus", "ru"), ("tur", "tr"), ("rum", "ro"), ("ron", "ro"), ("hun", "hu")];
    let head = l.split(['-', '_']).next().unwrap_or_default();
    names
        .iter()
        .find(|(code, name)| head == *code || l == *name)
        .map(|(code, _)| *code)
        .or_else(|| three.iter().find(|(three, _)| head == *three).map(|(_, code)| *code))
        .and_then(|code| LANGUAGES.iter().find(|(c, _, _)| *c == code).map(|(c, _, _)| *c))
}

fn tokens(text: &str) -> impl Iterator<Item = String> + '_ {
    text.split(|c: char| !c.is_alphanumeric()).filter(|t| !t.is_empty()).map(str::to_lowercase)
}

/// The language a text reads as, by its function words; English when nothing tells.
pub fn detect(text: &str) -> &'static str {
    let mut counts = vec![0usize; LANGUAGES.len()];
    for token in tokens(text).take(400) {
        for (i, (_, _, stop)) in LANGUAGES.iter().enumerate() {
            if stop.contains(&token.as_str()) {
                counts[i] += 1;
            }
        }
    }
    let (best, count) = counts.iter().enumerate().max_by_key(|(i, c)| (**c, usize::MAX - i)).map(|(i, c)| (i, *c)).unwrap_or((0, 0));
    // A single function word is not enough to leave English.
    if count < 2 { "en" } else { LANGUAGES[best].0 }
}

/// The language of a source's text: its own `language`, else what `sample` reads as.
pub fn language(declared: Option<&str>, sample: &str) -> &'static str {
    declared.and_then(known).unwrap_or_else(|| detect(sample))
}

/// The text as stems, for the stem index.
pub fn stems(text: &str, language: &str) -> String {
    let stemmer = stemmer(language);
    let mut out = String::with_capacity(text.len());
    for token in tokens(text) {
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(&stemmer.stem(&token));
    }
    out
}

/// The query's words as stems in English and in the language the query reads as: any may
/// match. Function words are left out (as in the keyword query).
pub fn query(text: &str) -> Option<String> {
    let words = crate::words(text);
    let detected = detect(text);
    let languages: Vec<&str> = if detected == "en" { vec!["en"] } else { vec!["en", detected] };
    let mut terms = BTreeSet::new();
    for word in &words {
        let word = word.to_lowercase();
        for language in &languages {
            let stem = stemmer(language).stem(&word).replace('"', "");
            if !stem.is_empty() {
                terms.insert(format!("\"{stem}\""));
            }
        }
    }
    (!terms.is_empty()).then(|| terms.into_iter().collect::<Vec<_>>().join(" OR "))
}

/// The share of the query's words the text has (0 to 1): as written, as a stem (in English or
/// the query's language), or for the last word, as the start of a word (typing).
pub fn coverage(text: &str, query: &str) -> f64 {
    let words = crate::words(query);
    if words.is_empty() {
        return 0.0;
    }
    let detected = detect(query);
    let languages: Vec<&str> = if detected == "en" { vec!["en"] } else { vec!["en", detected] };
    let present: Vec<String> = tokens(text).collect();
    let stems: BTreeSet<String> = present.iter().flat_map(|t| languages.iter().map(move |l| stemmer(l).stem(t).into_owned())).collect();
    let last = words.len() - 1;
    let found = words
        .iter()
        .enumerate()
        .filter(|(i, word)| {
            let word = word.to_lowercase();
            languages.iter().any(|l| stems.contains(stemmer(l).stem(&word).as_ref())) || (*i == last && present.iter().any(|t| t.starts_with(&word)))
        })
        .count();
    found as f64 / words.len() as f64
}

/// A passage's excerpt with the words whose stems the query has marked `[[` `]]`, around the
/// first of them (for passages found by their stems only).
pub fn snippet(text: &str, query: &str) -> String {
    let detected = detect(query);
    let languages: Vec<&str> = if detected == "en" { vec!["en"] } else { vec!["en", detected] };
    let wanted: BTreeSet<String> = crate::words(query).iter().flat_map(|w| languages.iter().map(move |l| stemmer(l).stem(&w.to_lowercase()).into_owned())).collect();
    let pieces: Vec<&str> = text.split_whitespace().collect();
    let hit = |piece: &str| tokens(piece).any(|t| languages.iter().any(|l| wanted.contains(stemmer(l).stem(&t).as_ref())));
    let first = pieces.iter().position(|p| hit(p)).unwrap_or(0);
    let start = first.saturating_sub(8);
    let end = (start + 28).min(pieces.len());
    let mut out: Vec<String> = pieces[start..end].iter().map(|p| if hit(p) { format!("[[{p}]]") } else { p.to_string() }).collect();
    if start > 0 {
        out.insert(0, "…".into());
    }
    if end < pieces.len() {
        out.push("…".into());
    }
    out.join(" ")
}

/// Stems one passage (a chunk's row id) in `language`.
pub(crate) fn index_chunk(db: &Connection, rowid: i64, text: &str, language: &str) -> Result<()> {
    db.prepare_cached("INSERT OR REPLACE INTO chunks_stem(rowid, text) VALUES (?1, ?2)")
        .map_err(e)?
        .execute(params![rowid, stems(text, language)])
        .map(|_| ())
        .map_err(e)
}

/// The language of a source's passages.
pub(crate) fn source_language(db: &Connection, source_id: &str) -> Result<&'static str> {
    let row: Option<(Option<String>, String)> = db
        .query_row("SELECT language, title || ' ' || coalesce(abstract, '') FROM sources WHERE id = ?", [source_id], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()
        .map_err(e)?;
    Ok(row.map(|(declared, sample)| language(declared.as_deref(), &sample)).unwrap_or("en"))
}

/// Rewrites a source's stem row from its `sources_fts` row (after `refresh_fts`).
pub(crate) fn refresh_source(db: &Connection, id: &str) -> Result<()> {
    db.execute("DELETE FROM sources_stem WHERE rowid = (SELECT rowid FROM sources WHERE id = ?)", [id]).map_err(e)?;
    let row = db
        .query_row(
            "SELECT f.rowid, f.title, f.creators, f.container, f.abstract, f.tags, f.notes, f.identifiers, f.plugins, s.language
             FROM sources s JOIN sources_fts f ON f.rowid = s.rowid WHERE s.id = ?",
            [id],
            |r| Ok((r.get::<_, i64>(0)?, [r.get::<_, Option<String>>(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?], r.get::<_, Option<String>>(9)?)),
        )
        .optional()
        .map_err(e)?;
    let Some((rowid, fields, declared)) = row else { return Ok(()) };
    let fields = fields.map(Option::unwrap_or_default);
    let language = language(declared.as_deref(), &format!("{} {}", fields[0], fields[3]));
    let stemmed: Vec<String> = fields.iter().map(|f| stems(f, language)).collect();
    db.prepare_cached("INSERT INTO sources_stem(rowid, title, creators, container, abstract, tags, notes, identifiers, plugins) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)")
        .map_err(e)?
        .execute(params![rowid, stemmed[0], stemmed[1], stemmed[2], stemmed[3], stemmed[4], stemmed[5], stemmed[6], stemmed[7]])
        .map(|_| ())
        .map_err(e)
}

pub(crate) fn delete_source(db: &Connection, id: &str) -> Result<()> {
    db.execute("DELETE FROM sources_stem WHERE rowid = (SELECT rowid FROM sources WHERE id = ?)", [id]).map(|_| ()).map_err(e)
}

/// Where a rebuild of the stems stands (meta `stemIndex`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Phase {
    /// Every source and passage has its stems.
    Done,
    /// The stems are from another version (or none): they are cleared, then refilled.
    Start,
    /// Sources' stems are refilled past this source row id ("VERSION:s:ROWID").
    Sources(i64),
    /// Only the sources' stems are refilled past this row id, the passages' are current
    /// ("VERSION:o:ROWID"): the sources' table gained a column.
    SourcesOnly(i64),
    /// Passages' stems are refilled past this chunk id ("VERSION:ID").
    Chunks(i64),
}

pub(crate) fn phase(db: &Connection) -> Result<Phase> {
    let state: Option<String> = db.query_row("SELECT value FROM meta WHERE key = ?", [META], |r| r.get(0)).optional().map_err(e)?;
    if state.as_deref() == Some(VERSION) {
        return Ok(Phase::Done);
    }
    let Some(rest) = state.as_deref().and_then(|s| s.split_once(':')).filter(|(v, _)| *v == VERSION).map(|(_, rest)| rest) else {
        return Ok(Phase::Start);
    };
    Ok(if let Some(rowid) = rest.strip_prefix("s:") {
        Phase::Sources(rowid.parse().unwrap_or(0))
    } else if let Some(rowid) = rest.strip_prefix("o:") {
        Phase::SourcesOnly(rowid.parse().unwrap_or(0))
    } else {
        Phase::Chunks(rest.parse().unwrap_or(0))
    })
}

fn set_phase(db: &Connection, phase: Phase) -> Result<()> {
    let value = match phase {
        Phase::Done => VERSION.to_string(),
        Phase::Start => return Ok(()),
        Phase::Sources(rowid) => format!("{VERSION}:s:{rowid}"),
        Phase::SourcesOnly(rowid) => format!("{VERSION}:o:{rowid}"),
        Phase::Chunks(id) => format!("{VERSION}:{id}"),
    };
    db.execute("INSERT OR REPLACE INTO meta(key, value) VALUES (?1, ?2)", params![META, value]).map(|_| ()).map_err(e)
}

/// The sources' stems table was rebuilt (empty): refill the sources' stems in the background,
/// keeping the passages' where they are. A rebuild under way starts its sources again.
pub(crate) fn restem_sources(db: &Connection) -> Result<()> {
    match phase(db)? {
        Phase::Start => Ok(()),
        Phase::Done | Phase::SourcesOnly(_) => set_phase(db, Phase::SourcesOnly(0)),
        Phase::Sources(_) | Phase::Chunks(_) => set_phase(db, Phase::Sources(0)),
    }
}

/// A new version: the old stems go at once (FTS5's `delete-all`, not row by row) and the
/// sources are refilled first. One short write.
pub(crate) fn start(db: &Connection) -> Result<()> {
    let tx = db.unchecked_transaction().map_err(e)?;
    tx.execute_batch("INSERT INTO chunks_stem(chunks_stem) VALUES ('delete-all'); INSERT INTO sources_stem(sources_stem) VALUES ('delete-all');").map_err(e)?;
    set_phase(&tx, Phase::Sources(0))?;
    tx.commit().map_err(e)
}

type SourceFields = ([Option<String>; 8], Option<String>);

/// What one source's stems were worked out from, and the stems.
pub(crate) struct SourceStems {
    rowid: i64,
    read: SourceFields,
    stems: [String; 8],
}

const SOURCE_COLUMNS: &str = "f.title, f.creators, f.container, f.abstract, f.tags, f.notes, f.identifiers, f.plugins, s.language";

fn source_fields(r: &rusqlite::Row) -> rusqlite::Result<SourceFields> {
    Ok(([r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?], r.get(8)?))
}

/// Up to `limit` sources after `after` (by row id), read on a reader and stemmed outside any
/// write.
pub(crate) fn stem_sources(reader: &Connection, after: i64, limit: usize) -> Result<Vec<SourceStems>> {
    let rows: Vec<(i64, SourceFields)> = {
        let mut statement = reader
            .prepare(&format!("SELECT {SOURCE_COLUMNS}, s.rowid FROM sources s JOIN sources_fts f ON f.rowid = s.rowid WHERE s.rowid > ?1 ORDER BY s.rowid LIMIT ?2"))
            .map_err(e)?;
        let rows = statement.query_map(params![after, limit as i64], |r| Ok((r.get(9)?, source_fields(r)?))).map_err(e)?;
        rows.collect::<std::result::Result<_, _>>().map_err(e)?
    };
    Ok(rows
        .into_iter()
        .map(|(rowid, read)| {
            let fields = read.0.clone().map(Option::unwrap_or_default);
            let language = language(read.1.as_deref(), &format!("{} {}", fields[0], fields[3]));
            SourceStems { rowid, stems: fields.map(|f| stems(&f, language)), read }
        })
        .collect())
}

/// Writes sources' stems worked out by `stem_sources`, each only if the source still reads as
/// it did (an edit since wrote its own, `refresh_source`), and moves the cursor; `done` goes
/// on to the passages.
pub(crate) fn write_sources(db: &Connection, rows: &[SourceStems], done: bool, after: i64, only: bool) -> Result<()> {
    let tx = db.unchecked_transaction().map_err(e)?;
    for row in rows {
        let now = tx
            .prepare_cached(&format!("SELECT {SOURCE_COLUMNS} FROM sources s JOIN sources_fts f ON f.rowid = s.rowid WHERE s.rowid = ?"))
            .and_then(|mut s| s.query_row([row.rowid], source_fields).optional())
            .map_err(e)?;
        if now.as_ref() != Some(&row.read) {
            continue;
        }
        tx.execute("DELETE FROM sources_stem WHERE rowid = ?", [row.rowid]).map_err(e)?;
        let s = &row.stems;
        tx.prepare_cached("INSERT INTO sources_stem(rowid, title, creators, container, abstract, tags, notes, identifiers, plugins) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)")
            .map_err(e)?
            .execute(params![row.rowid, s[0], s[1], s[2], s[3], s[4], s[5], s[6], s[7]])
            .map_err(e)?;
    }
    let last = rows.last().map(|r| r.rowid).unwrap_or(after);
    let next = match (done, only) {
        (true, true) => Phase::Done,
        (true, false) => Phase::Chunks(0),
        (false, true) => Phase::SourcesOnly(last),
        (false, false) => Phase::Sources(last),
    };
    set_phase(&tx, next)?;
    tx.commit().map_err(e)
}

/// One passage's text and its stems.
pub(crate) struct ChunkStems {
    id: i64,
    text: String,
    stems: String,
}

/// Up to `limit` passages after `after`, read on a reader; the language is detected and the
/// text stemmed outside any write.
pub(crate) fn stem_chunks(reader: &Connection, after: i64, limit: usize) -> Result<Vec<ChunkStems>> {
    let rows: Vec<(i64, String, Option<String>, Option<String>)> = {
        let mut statement = reader
            .prepare("SELECT c.id, c.text, s.language, s.title || ' ' || coalesce(s.abstract, '') FROM chunks c LEFT JOIN sources s ON s.id = c.source_id WHERE c.id > ?1 ORDER BY c.id LIMIT ?2")
            .map_err(e)?;
        let rows = statement.query_map(params![after, limit as i64], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).map_err(e)?;
        rows.collect::<std::result::Result<_, _>>().map_err(e)?
    };
    Ok(rows
        .into_iter()
        .map(|(id, text, declared, sample)| {
            let language = language(declared.as_deref(), sample.as_deref().filter(|s| s.trim().len() > 40).unwrap_or(&text));
            ChunkStems { id, stems: stems(&text, language), text }
        })
        .collect())
}

/// Writes passages' stems worked out by `stem_chunks`, each only if the passage is still
/// there with that text (one written since got its stems from `replace_chunks`), and moves
/// the cursor; `done` marks the index current.
pub(crate) fn write_chunks(db: &Connection, rows: &[ChunkStems], done: bool, after: i64) -> Result<()> {
    let tx = db.unchecked_transaction().map_err(e)?;
    for row in rows {
        let same = tx
            .prepare_cached("SELECT text = ?2 FROM chunks WHERE id = ?1")
            .and_then(|mut s| s.query_row(params![row.id, row.text], |r| r.get::<_, bool>(0)).optional())
            .map_err(e)?;
        if same == Some(true) {
            tx.prepare_cached("INSERT OR REPLACE INTO chunks_stem(rowid, text) VALUES (?1, ?2)").map_err(e)?.execute(params![row.id, row.stems]).map_err(e)?;
        }
    }
    let next = if done { Phase::Done } else { Phase::Chunks(rows.last().map(|r| r.id).unwrap_or(after)) };
    set_phase(&tx, next)?;
    tx.commit().map_err(e)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn words_meet_their_stems_in_their_language() {
        assert_eq!(stems("Predicting predicted prediction", "en"), "predict predict predict");
        assert_eq!(stems("Krankenhäuser Krankenhaus", "de"), stems("krankenhaus krankenhäuser", "de"));
        assert_eq!(detect("Die Erkennung von Stürzen bei Demenz ist schwierig"), "de");
        assert_eq!(detect("predicting mortality in the intensive care unit"), "en");
        assert_eq!(detect("ICU"), "en");
        assert_eq!(known("en-US"), Some("en"));
        assert_eq!(known("ger"), Some("de"));
        assert_eq!(known("German"), Some("de"));
        assert_eq!(known("xx"), None);
        assert_eq!(query("predicting which ICU patients"), Some("\"icu\" OR \"patient\" OR \"predict\"".into()));
        assert!(snippet("The prediction of mortality in the ICU", "predicting").contains("[[prediction]]"));
        // Words as stems; the last one also as typed so far.
        assert_eq!(coverage("Predicted mortality in intensive care", "predicting ICU mortality"), 2.0 / 3.0);
        assert_eq!(coverage("Palma, Marco. Social Science", "palm soc"), 0.5);
        assert_eq!(coverage("anything", "the of"), 0.0);
    }
}
