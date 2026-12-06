//! Outputs for documents (docs/program/review-v2.md §4): figures as SVG (default) or PNG,
//! tables as HTML, LaTeX and Markdown, PRISMA in LaTeX as an `\includegraphics` figure or TikZ,
//! and methods/results snippets. Every output carries a link back to the review so "refresh
//! from review" can find and replace it.
pub mod figures;
pub mod file;
pub mod insert;
pub mod png;
pub mod prisma;
pub mod snippets;
pub mod svg;
pub mod tables;

use serde::{Deserialize, Serialize};

pub fn html_escape(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// LaTeX special characters escaped for text mode.
pub fn latex_escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '\\' => out.push_str("\\textbackslash{}"),
            '&' | '%' | '$' | '#' | '_' | '{' | '}' => {
                out.push('\\');
                out.push(c);
            }
            '~' => out.push_str("\\textasciitilde{}"),
            '^' => out.push_str("\\textasciicircum{}"),
            '–' => out.push_str("--"),
            '—' => out.push_str("---"),
            '²' => out.push_str("\\textsuperscript{2}"),
            'τ' => out.push_str("$\\tau$"),
            'χ' => out.push_str("$\\chi$"),
            '≥' => out.push_str("$\\geq$"),
            '≤' => out.push_str("$\\leq$"),
            '×' => out.push_str("$\\times$"),
            '−' => out.push('-'),
            _ => out.push(c),
        }
    }
    out
}

/// What a figure is delivered as.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ImageFormat {
    #[default]
    Svg,
    Png,
}

/// A rendered figure.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Figure {
    pub format: ImageFormat,
    /// The SVG text (always present: PNG is rendered from it).
    pub svg: String,
    /// PNG bytes, base64, when asked for.
    pub png_base64: Option<String>,
    pub width: f64,
    pub height: f64,
    /// Alternative text for accessibility.
    pub alt: String,
}

impl Figure {
    pub fn from_svg(svg: svg::Svg, alt: String, format: ImageFormat, scale: f32) -> Result<Figure, String> {
        let (width, height) = (svg.width, svg.height);
        let text = svg.finish();
        let png_base64 = match format {
            ImageFormat::Png => Some(png::encode_base64(&png::render(&text, scale)?)),
            ImageFormat::Svg => None,
        };
        Ok(Figure { format, svg: text, png_base64, width, height, alt })
    }
    /// The figure as a data URL (for HTML insertion).
    pub fn data_url(&self) -> String {
        match (&self.format, &self.png_base64) {
            (ImageFormat::Png, Some(b64)) => format!("data:image/png;base64,{b64}"),
            _ => format!("data:image/svg+xml;base64,{}", png::encode_base64(self.svg.as_bytes())),
        }
    }
}
