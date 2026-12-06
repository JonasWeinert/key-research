//! The PDF engine's seam: the shapes the workspace host and org.key.pdf
//! (`plugins/org.key.pdf/crates/key-pdf`) speak, like media's `Cue` (docs/architecture/
//! plugin-packages.md §26). The engine (PDFium, its helper process, rendering, text, search and
//! the paper analysis) is the plugin's; the host's indexer, reference worker and the reader's
//! companion ask it through the host command `pdf_engine` with an [`EngineRequest`] and get an
//! [`EngineReply`] back, framed by [`encode_reply`]. While the plugin is off the request is refused
//! and they do without (what was already indexed stays).
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageDto {
    pub index: usize,
    pub width: f32,
    pub height: f32,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TocDto {
    pub title: String,
    pub page: usize,
    pub depth: u16,
    pub destination_y: Option<f32>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum LinkTargetDto {
    Internal { page: usize, x_fraction: Option<f32>, y_fraction: Option<f32> },
    External { url: String },
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkDto {
    pub id: usize,
    pub page: usize,
    pub bounds: BoundsDto,
    pub target: LinkTargetDto,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
pub struct BoundsDto {
    pub left: f32,
    pub top: f32,
    pub right: f32,
    pub bottom: f32,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentDto {
    pub id: String,
    pub title: Option<String>,
    pub pages: Vec<PageDto>,
    pub toc: Vec<TocDto>,
    pub links: Vec<LinkDto>,
    /// The document information values (title, author, subject, keywords …).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub metadata: Vec<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct TextCharacterDto {
    pub value: String,
    pub bounds: Option<BoundsDto>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextPageDto {
    pub page: usize,
    pub text: String,
    pub characters: Vec<TextCharacterDto>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchMatchDto {
    pub page: usize,
    pub start: usize,
    pub end: usize,
    pub preview: String,
    pub bounds: Vec<BoundsDto>,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScientificSignalsDto {
    pub reference_entries: usize,
    pub doi_entries: usize,
    pub bracket_citations: usize,
    pub superscript_citations: usize,
    #[serde(default)]
    pub author_year_citations: usize,
    pub concentrated_internal_links: usize,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScholarlyMetadataDto {
    pub source: String,
    pub sources: Vec<String>,
    pub title: String,
    pub abstract_text: Option<String>,
    pub tldr_text: Option<String>,
    pub authors: Vec<String>,
    pub year: Option<u32>,
    pub journal: Option<String>,
    pub journal_short: Option<String>,
    pub journal_url: Option<String>,
    pub doi: Option<String>,
    pub open_access: Option<bool>,
    pub full_text_url: Option<String>,
    pub landing_url: Option<String>,
    pub certainty: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScientificReferenceDto {
    pub number: u32,
    pub page: usize,
    pub x_fraction: Option<f32>,
    pub y_fraction: Option<f32>,
    pub text: String,
    pub text_runs: Vec<BoundsDto>,
    pub metadata: Option<ScholarlyMetadataDto>,
    pub metadata_error: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScientificCitationDto {
    pub id: String,
    pub page: usize,
    pub start: usize,
    pub end: usize,
    pub bounds: BoundsDto,
    pub source: String,
    pub numbers: Vec<u32>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PaperPreprocessingDto {
    pub document: DocumentDto,
    pub is_scientific: bool,
    pub synthetic_links: Vec<LinkDto>,
    pub citations: Vec<ScientificCitationDto>,
    pub references: Vec<ScientificReferenceDto>,
    pub signals: ScientificSignalsDto,
    pub processing_ms: f64,
}

/// A whole document's analysis and text, as the engine's extraction helper writes it.
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskPreprocessingSidecar {
    pub analysis: PaperPreprocessingDto,
    pub text_pages: Vec<TextPageDto>,
}

/// One request to the engine. A PDF's bytes (`Preprocess`, `OpenBytes`) travel beside it, in
/// the call's binary input.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub enum EngineRequest {
    Preprocess { id: String },
    OpenFile { id: String, path: std::path::PathBuf },
    OpenBytes { id: String },
    Text { id: String, page: usize },
    /// A whole page as pixels (BGRA, premultiplied, `width` × `height`), off screen: what text
    /// recognition (org.key.ocr) reads a scanned page from. The reader draws with PDF.js.
    Render { id: String, page: usize, width: u32, height: u32 },
    Search { id: String, query: String },
    /// Search pages of text the caller already has (a reader's cached pages).
    SearchPages { pages: Vec<TextPageDto>, query: String },
    Hibernate { id: String },
    Close { id: String },
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub enum EngineReply {
    Preprocessing(PaperPreprocessingDto),
    Document(DocumentDto),
    Pixels(Vec<u8>),
    Text(TextPageDto),
    Search(Vec<SearchMatchDto>),
    Hibernated,
    Closed,
}

/// A reply as one frame: `1` and the pixels, or `0` and the reply (or its error) as JSON.
pub fn encode_reply(result: &Result<EngineReply, String>) -> Vec<u8> {
    match result {
        Ok(EngineReply::Pixels(pixels)) => {
            let mut bytes = Vec::with_capacity(pixels.len() + 1);
            bytes.push(1);
            bytes.extend_from_slice(pixels);
            bytes
        }
        result => {
            let mut bytes = vec![0];
            let _ = serde_json::to_writer(&mut bytes, result);
            bytes
        }
    }
}

/// The reply a frame holds (see [`encode_reply`]).
pub fn decode_reply(bytes: &[u8]) -> Result<Result<EngineReply, String>, String> {
    match bytes.split_first() {
        Some((1, pixels)) => Ok(Ok(EngineReply::Pixels(pixels.to_vec()))),
        Some((0, json)) => serde_json::from_slice(json).map_err(|e| e.to_string()),
        _ => Err("Invalid PDF engine reply".into()),
    }
}
