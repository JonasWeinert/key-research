// The files area's writing to disk, from key-biblio when it became org.key.citations': the
// Markdown export of highlights and notes (`md_export`, `md_region`), file naming rules
// (`filenames`, `template`) and the readable mirror folder (`file_mirror`). What the Markdown
// export needs from citations (a source's reference, a public citation link's items) it asks
// through the host's bridge to the package (`citations.rs`), so it works while Citations is off.
pub mod export;
pub mod file_mirror;
pub mod filenames;
pub mod md_export;
pub mod md_region;
pub mod template;
