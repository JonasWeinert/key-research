//! Which library source a KOReader book is: the same file (KOReader's partial MD5 of the
//! source's file), else the same file name as on the device, else one source with the same
//! title (and an author in common when both name one). Otherwise the person chooses; the
//! closest titles are offered.
use crate::koreader::{Book, partial_md5};
use key_store::{ListQuery, Source, Store};
use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    pub id: String,
    pub title: String,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum MatchedBy {
    Checksum,
    FileName,
    Title,
    Chosen,
}

/// The library's sources with a file, read once per import; partial MD5s worked out on demand.
pub struct Library {
    sources: Vec<Source>,
    checksums: HashMap<String, Option<String>>,
}

pub fn words(text: &str) -> String {
    text.chars().flat_map(char::to_lowercase).map(|c| if c.is_alphanumeric() { c } else { ' ' }).collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ")
}

fn family_names(source: &Source) -> Vec<String> {
    source.creators.iter().filter_map(|c| c.family.clone().or_else(|| c.literal.clone())).map(|n| words(&n)).filter(|n| !n.is_empty()).collect()
}

impl Library {
    pub fn read(store: &Store) -> Result<Self, String> {
        let mut sources = Vec::new();
        let mut offset = 0;
        loop {
            let page = store.list_sources(&ListQuery { limit: Some(2000), offset, ..Default::default() })?;
            let n = page.items.len();
            sources.extend(page.items.into_iter().filter(|s| s.trashed_at.is_none()));
            offset += n;
            if n == 0 || offset >= page.total {
                break;
            }
        }
        Ok(Self { sources, checksums: HashMap::new() })
    }

    fn checksum(&mut self, index: usize) -> Option<String> {
        let source = &self.sources[index];
        self.checksums
            .entry(source.id.clone())
            .or_insert_with(|| source.file_path().filter(|p| p.is_file()).and_then(|p| partial_md5(&p).ok()))
            .clone()
    }

    /// The source a book is, and how it was found; `None` with the closest titles otherwise.
    pub fn find(&mut self, book: &Book) -> (Option<(Source, MatchedBy)>, Vec<Candidate>) {
        if let Some(sum) = &book.checksum {
            for i in 0..self.sources.len() {
                if self.sources[i].file_path().is_some() && self.checksum(i).as_deref() == Some(sum.as_str()) {
                    return (Some((self.sources[i].clone(), MatchedBy::Checksum)), Vec::new());
                }
            }
        }
        if let Some(file) = book.file.as_deref().and_then(|f| f.rsplit(['/', '\\']).next()).filter(|f| !f.is_empty()) {
            let same: Vec<&Source> = self.sources.iter().filter(|s| s.file_path().and_then(|p| p.file_name().map(|n| n.to_string_lossy().to_lowercase())).as_deref() == Some(&file.to_lowercase())).collect();
            if let [one] = same.as_slice() {
                return (Some(((*one).clone(), MatchedBy::FileName)), Vec::new());
            }
        }
        let title = book.title.as_deref().map(words).unwrap_or_default();
        let authors = book.authors.as_deref().map(words).unwrap_or_default();
        if !title.is_empty() {
            let same: Vec<&Source> = self
                .sources
                .iter()
                .filter(|s| words(s.title()) == title)
                .filter(|s| {
                    let names = family_names(s);
                    authors.is_empty() || names.is_empty() || names.iter().any(|n| authors.split(' ').any(|a| n.split(' ').any(|w| w == a)))
                })
                .collect();
            if let [one] = same.as_slice() {
                return (Some(((*one).clone(), MatchedBy::Title)), Vec::new());
            }
        }
        (None, self.candidates(&title))
    }

    /// Up to five sources whose titles share the most words with the book's.
    fn candidates(&self, title: &str) -> Vec<Candidate> {
        let wanted: Vec<&str> = title.split(' ').filter(|w| w.len() > 2).collect();
        if wanted.is_empty() {
            return Vec::new();
        }
        let mut scored: Vec<(usize, &Source)> = self
            .sources
            .iter()
            .map(|s| {
                let have = words(s.title());
                (wanted.iter().filter(|w| have.split(' ').any(|h| h == **w)).count(), s)
            })
            .filter(|(n, _)| *n * 2 >= wanted.len().max(1))
            .collect();
        scored.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.title().cmp(b.1.title())));
        scored.into_iter().take(5).map(|(_, s)| Candidate { id: s.id.clone(), title: s.title().to_string() }).collect()
    }
}

/// Whether a source's file is a PDF.
pub fn is_pdf(source: &Source) -> bool {
    source.file_path().is_some_and(|p| has_ext(&p, "pdf"))
}

pub fn has_ext(path: &Path, ext: &str) -> bool {
    path.extension().is_some_and(|e| e.eq_ignore_ascii_case(ext))
}
