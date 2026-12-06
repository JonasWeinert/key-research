//! org.key.review in a workspace host: the `review_*` host commands and the `library.review.*`
//! typed actions (manifest.json), over the workspace's store and the seams the host lends
//! (docs/architecture/plugin-packages.md). Other areas are reached only through those seams:
//!
//! - `library.files`: a file imported as a source, a file attached keeping the one it had, the
//!   indexer and hygiene woken;
//! - `metadata.openalex`: the library's paced, keyed OpenAlex requests and Crossref's notices;
//! - `web.identifiers`: a DOI or PubMed id looked up through web search;
//! - `literature.runs`: database search runs (connectors, runs, results, strategies);
//! - `bibtex.records`: records files read by key-biblio.
use key_plugin::{Host, Service};
use serde_json::{Value as Json, json};
use std::path::Path;

pub mod commands;
pub mod std_b;

/// A host command's argument (absent is null).
pub(crate) fn arg<T: serde::de::DeserializeOwned>(args: &Json, name: &str) -> Result<T, String> {
    key_plugin::arg(args, name)
}

/// A file's content hash, as the library names its files (SHA-256, hex).
pub(crate) fn file_hash(path: &Path) -> Result<String, String> {
    use sha2::{Digest, Sha256};
    use std::io::Read;
    let mut file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 1 << 20];
    loop {
        let read = file.read(&mut buffer).map_err(|e| e.to_string())?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(hasher.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

fn call(service: &Option<Service>, seam: &str, method: &str, args: &Json) -> Result<Json, String> {
    let service = service.as_ref().ok_or_else(|| format!("This host has no {seam}"))?;
    service(method, args).map_err(|e| e.message)
}

/// Something the library does in the background, woken through `library.files`.
pub struct Wake(Option<Service>, &'static str);
impl Wake {
    pub fn wake(&self) {
        if let Some(files) = &self.0 {
            let _ = files("wake", &json!({ "what": self.1 }));
        }
    }
}

/// The library's OpenAlex client and Crossref's notices (`metadata.openalex`).
#[derive(Clone)]
pub struct OpenAlex(Option<Service>);
impl OpenAlex {
    /// The JSON body; None when OpenAlex has no such record.
    pub fn get(&self, path: &str, query: &[(&str, &str)]) -> Result<Option<Json>, String> {
        let answer = call(&self.0, "metadata.openalex", "get", &json!({ "path": path, "params": query }))?;
        Ok(if answer.get("notFound").and_then(Json::as_bool) == Some(true) { None } else { answer.get("body").cloned() })
    }
    /// The most serious notice Crossref lists for a DOI.
    pub fn crossref_notice(&self, doi: &str) -> Result<Option<Notice>, String> {
        let answer = call(&self.0, "metadata.openalex", "crossrefNotice", &json!({ "doi": doi }))?;
        serde_json::from_value(answer).map_err(|e| e.to_string())
    }
}

/// A Crossref notice on a DOI: retraction, withdrawal, expression of concern, correction …
#[derive(Clone, Debug, serde::Deserialize)]
pub(crate) struct Notice {
    pub kind: String,
    pub doi: Option<String>,
    pub date: Option<String>,
}

/// The library as the review commands see it: the workspace's store and the seams.
pub struct Library {
    pub store: key_store::Store,
    pub indexer: Wake,
    pub hygiene: Wake,
    pub openalex: OpenAlex,
    files: Option<Service>,
    identifiers: Option<Service>,
    runs: Option<Service>,
    records: Option<Service>,
    /// `pdf.text`: PDFium's page text, to anchor highlights carried from another file again.
    text: Option<Service>,
}

impl Library {
    /// Without seams (tests, offline tools): files, lookups, runs and records files are not
    /// available.
    pub fn none(store: key_store::Store) -> Self {
        Library { store, indexer: Wake(None, "indexer"), hygiene: Wake(None, "hygiene"), openalex: OpenAlex(None), files: None, identifiers: None, runs: None, records: None, text: None }
    }
    pub fn new(host: &Host) -> Self {
        let files = host.service("library.files");
        Library {
            store: host.store.clone(),
            indexer: Wake(files.clone(), "indexer"),
            hygiene: Wake(files.clone(), "hygiene"),
            openalex: OpenAlex(host.service("metadata.openalex")),
            files,
            identifiers: host.service("web.identifiers"),
            runs: host.service("literature.runs"),
            records: host.service("bibtex.records"),
            text: host.service("pdf.text"),
        }
    }
    /// A source's PDF as PDFium's page text, through `pdf.text`.
    pub fn pdf_pages(&self, source: &key_store::Source) -> Option<Vec<key_store::reanchor::PageChars>> {
        let path = source.file_path().filter(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("pdf")))?;
        let call = |method: &str, args: &Json| call(&self.text, "pdf.text", method, args);
        key_store::reanchor::read_pdf(&call, &path.to_string_lossy()).ok()
    }
    /// A file imported into the library as a source (the import's answer).
    pub fn import_file(&self, path: &Path, expected_hash: Option<&str>, _root: &Path, collection: Option<&str>) -> Result<Json, String> {
        call(&self.files, "library.files", "importFile", &json!({ "path": path, "expectedHash": expected_hash, "collection": collection }))
    }
    /// A file attached to a source, keeping the one it had as another full text.
    pub fn attach_keeping(&self, id: &str, path: &Path, _root: &Path) -> Result<key_store::Source, String> {
        let source = call(&self.files, "library.files", "attachKeeping", &json!({ "id": id, "path": path }))?;
        serde_json::from_value(source).map_err(|e| e.to_string())
    }
    /// A database search command (`db_connectors`, `db_run`, `db_results`, `db_strategy`, `db_runs`).
    pub fn databases(&self, command: &str, args: Json) -> Result<Json, String> {
        let method = command.strip_prefix("db_").unwrap_or(command);
        call(&self.runs, "literature.runs", method, &args)
    }
    /// A work found by its DOI or PubMed id (web search's result shape), or null.
    pub fn resolve(&self, kind: &str, value: &str) -> Result<Json, String> {
        call(&self.identifiers, "web.identifiers", "resolve", &json!({ "kind": kind, "value": value }))
    }
}

impl crate::port::import::Formats for Library {
    fn read(&self, content: &str, file_name: Option<&str>) -> Result<crate::port::import::ReadFile, String> {
        // Tests read files with key-biblio itself, as the host's seam does.
        #[cfg(test)]
        if self.records.is_none() {
            return crate::port::import::Formats::read(&crate::port::import::Biblio, content, file_name);
        }
        let answer = call(&self.records, "bibtex.records", "read", &json!({ "content": content, "fileName": file_name }))?;
        serde_json::from_value(answer).map_err(|e| e.to_string())
    }
}

