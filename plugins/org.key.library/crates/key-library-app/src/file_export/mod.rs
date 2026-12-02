// The library's writing to disk (moved from the desktop host, and before that from key-biblio):
// the Markdown export of highlights and notes (`md_export`, `md_region`), file naming rules
// (`filenames`, `template`) and the readable mirror folder (`file_mirror`). What the Markdown
// export needs from citations (a source's reference, a public citation link's items) it asks
// through the host's `citations.text` seam (export.rs), so it works while Citations is off.
pub mod export;
pub mod file_mirror;
pub mod filenames;
pub mod md_export;
pub mod md_region;
pub mod template;
