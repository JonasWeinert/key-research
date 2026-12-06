// The host's bridge to org.key.citations (plugins/org.key.citations), for the host's own areas
// that format or read citation data: the files area's Markdown export (a source's reference,
// a public citation link's items), the source move (a CSL-JSON record as a candidate) and the
// `bibtex.records` seam review reads files through. Each asks the package's host commands
// through the host's packages; while Citations is off (or before the packages are bound) each
// answers `None` and its caller goes on without it.
use serde_json::{Value as Json, json};
use std::sync::{Arc, OnceLock, Weak};

/// The host's plugin packages, bound once they exist (`Library::packages`).
pub type Packages = Arc<OnceLock<Weak<key_plugin::Plugins>>>;

/// A citations command's answer, or `None` while the package is off or not bound yet.
fn ask(packages: &OnceLock<Weak<key_plugin::Plugins>>, command: &str, args: &Json) -> Option<Result<Json, String>> {
    let plugins = packages.get().and_then(Weak::upgrade)?;
    if !plugins.answers(command) {
        return None;
    }
    plugins.dispatch(command, args)
}

/// A source's bibliography entry in the chosen style, as Markdown.
pub fn reference_markdown(packages: &OnceLock<Weak<key_plugin::Plugins>>, id: &str) -> Option<String> {
    ask(packages, "store_cite_reference_markdown", &json!({ "id": id }))?.ok()?.as_str().map(String::from).filter(|t| !t.is_empty())
}

/// The items (`[{ id, locator?, label?, … }]`) a public citation link names; `None` for any
/// other link.
pub fn link_items(packages: &OnceLock<Weak<key_plugin::Plugins>>, href: &str) -> Option<Json> {
    ask(packages, "store_cite_link_items", &json!({ "url": href }))?.ok().filter(|v| v.is_array())
}

/// Citations and a bibliography in a style (`store_cite_render`'s `{ citations, bibliography }`),
/// for the `cite.processor` seam; `None` while Citations is off.
pub fn render(packages: &OnceLock<Weak<key_plugin::Plugins>>, args: &Json) -> Option<Result<Json, String>> {
    ask(packages, "store_cite_render", args)
}

/// A CSL-JSON item read as a library record (`{ source, files }`), by key-biblio.
pub fn read_csl(packages: &OnceLock<Weak<key_plugin::Plugins>>, item: &Json) -> Option<Json> {
    ask(packages, "store_biblio_read_csl", &json!({ "item": item }))?.ok()
}

/// A bibliography file's records (`bibtex.records` `read`): `Err` names why it cannot be read.
pub fn read_records(packages: &OnceLock<Weak<key_plugin::Plugins>>, content: &str, file_name: Option<&str>) -> Result<Json, String> {
    match ask(packages, "store_biblio_read_records", &json!({ "content": content, "fileName": file_name })) {
        Some(result) => result,
        None => Err("Reading bibliography files needs Citations, which is turned off in Settings › Plugins".into()),
    }
}
