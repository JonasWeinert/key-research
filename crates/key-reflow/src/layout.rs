// What layout analysis finds in a document: blocks in reading order with sentence geometry, and
// each page's size and pictures. Stored with a source's analysis (key-store), read by reading
// mode (reflow.rs) and by search's indexing (org.key.search), which cuts it into passages.
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayoutSentence {
    pub text: String,
    /// [x, y, width, height] on a 0..65535 page scale.
    pub rects: Vec<[u16; 4]>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayoutBlock {
    /// Zero-based page.
    pub page: i64,
    /// paragraph | heading | list | table | equation | algorithm | header | footer |
    /// page_number | reference_list | footnote | endnote_list
    pub kind: String,
    pub text: String,
    pub bounds: [u16; 4],
    pub sentences: Vec<LayoutSentence>,
    /// A heading's level as the analyser saw it (1 the largest); None for older analyses.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub level: Option<u8>,
    /// What labelled the block when not the analyser: "html" (the article's web page, html_align.rs).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin: Option<String>,
    /// The block is a figure's or a table's caption ("figure" | "table"), as the web page shows.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub caption: Option<String>,
    /// A reference list's lines where each entry starts (from the web page's list).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub entries: Vec<u32>,
}

/// A page's geometry: its size in points and where it shows pictures (figures).
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayoutPage {
    pub page: i64,
    pub width: f32,
    pub height: f32,
    /// Picture regions, [x, y, width, height] on the 0..65535 page scale.
    #[serde(default)]
    pub images: Vec<[u16; 4]>,
    /// The layout model (PP-DocLayoutV4) assembled this page; otherwise the rules did.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub model: bool,
}

/// A document as layout analysis sees it.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Layout {
    /// layout-v4 when PP-DocLayoutV4 ran, layout-onnx for the older V3 model, layout for geometry
    /// and structure only.
    pub engine: String,
    pub page_count: usize,
    pub markdown: String,
    pub blocks: Vec<LayoutBlock>,
    /// Page sizes and pictures (reading mode); empty for older analyses.
    #[serde(default)]
    pub pages: Vec<LayoutPage>,
    /// What the first page says about the work, when the layout model read it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub front: Option<FrontMatter>,
}

/// The first page's title, authors, affiliations, corresponding author, abstract and keywords.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FrontMatter {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub authors: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub affiliations: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub corresponding: Option<String>,
    #[serde(default, rename = "abstract", skip_serializing_if = "Option::is_none")]
    pub abstract_text: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub keywords: Vec<String>,
}
