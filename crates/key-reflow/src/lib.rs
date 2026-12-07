// Reading mode's text: a PDF's layout analysis (layout.rs) reflowed into a document of headings,
// paragraphs, figures and tables (reflow.rs, with the layout model's page regions in
// reflow_regions.rs), a saved web page read the same way (web_reflow.rs), a publisher's landing
// page (landing.rs), and the web page's structure laid over a PDF's analysis (html_align.rs).
//
// It was key-index's until search became a plugin package (org.key.search): the reader, the
// host's web reading and search's indexing all read it, so it is the kernel's.
pub mod html_align;
pub mod landing;
mod layout;
pub mod reflow;
pub mod reflow_regions;
pub mod web_reflow;
pub use layout::{FrontMatter, Layout, LayoutBlock, LayoutPage, LayoutSentence};

pub type Result<T> = std::result::Result<T, String>;
