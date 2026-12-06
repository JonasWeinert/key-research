//! Outputs placed in a linked text file (`Target::File`): a LaTeX source (`.tex`) takes the
//! LaTeX payload, Markdown (`.md`, `.qmd`, `.Rmd`) takes Markdown between HTML-comment markers.
//! The file is searched for the output's marker: a marked block is replaced (refresh), otherwise
//! the block is added at the end. A figure is written beside the file (SVG unless PNG was asked
//! for) and the block points at it.
use super::insert::{Payload, replace_block};
use super::{ImageFormat, png};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FileKind {
    Latex,
    Markdown,
}

/// The kind of text file an output can go into, from its extension.
pub fn kind_of(path: &Path) -> Result<FileKind, String> {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "tex" | "ltx" => Ok(FileKind::Latex),
        "md" | "markdown" | "qmd" | "rmd" => Ok(FileKind::Markdown),
        _ => Err(format!("Outputs go into .tex and Markdown files, not {}", path.file_name().and_then(|n| n.to_str()).unwrap_or("this file"))),
    }
}

/// What placing did.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Placed {
    pub path: String,
    /// Whether a marked block was there and was replaced (else the block was added at the end).
    pub replaced: bool,
    /// Figure files written beside it.
    pub files: Vec<String>,
}

/// The Markdown block for a payload: its figure as an image (file `figure`), else its text.
pub fn markdown_block(payload: &Payload, figure: Option<&str>) -> String {
    let body = match (figure, &payload.figure) {
        (Some(file), Some(f)) => format!("![{}]({file})", f.alt.replace(['[', ']'], "")),
        _ => payload.text.clone().unwrap_or_default(),
    };
    let m = &payload.marker;
    format!("<!-- {m} -->\n{}\n<!-- /{m} -->", body.trim_end())
}

/// The figure file's name: LaTeX's own (`prisma-flow.svg`), else one from the output's id.
fn figure_name(payload: &Payload) -> Option<String> {
    let f = payload.figure.as_ref()?;
    if let Some(name) = &payload.file_name {
        return Some(name.clone());
    }
    let id = payload.marker.rsplit('/').next().unwrap_or("figure");
    let stem: String = id.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' { c } else { '-' }).collect();
    Some(format!("{stem}.{}", if f.format == ImageFormat::Png { "png" } else { "svg" }))
}

/// Puts a payload (built for the file's kind) into the file at `path`.
pub fn place(path: &Path, payload: &Payload) -> Result<Placed, String> {
    let kind = kind_of(path)?;
    let text = std::fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let dir = path.parent().map(Path::to_path_buf).unwrap_or_else(|| PathBuf::from("."));
    let mut files = Vec::new();
    let figure = figure_name(payload);
    if let (Some(name), Some(f)) = (&figure, &payload.figure) {
        let bytes = if name.ends_with(".png") { png::render(&f.svg, 2.0)? } else { f.svg.clone().into_bytes() };
        let to = dir.join(name);
        std::fs::write(&to, bytes).map_err(|e| format!("{}: {e}", to.display()))?;
        files.push(to.to_string_lossy().into_owned());
    }
    let block = match kind {
        FileKind::Latex => payload.latex.clone().ok_or("This output has no LaTeX form")?,
        FileKind::Markdown => markdown_block(payload, figure.as_deref()),
    };
    let (next, replaced) = match replace_block(&text, &payload.marker, &block) {
        Some(next) => (next, true),
        None => {
            let sep = if text.is_empty() { "" } else if text.ends_with("\n\n") { "" } else if text.ends_with('\n') { "\n" } else { "\n\n" };
            let end = if block.ends_with('\n') { "" } else { "\n" };
            (format!("{text}{sep}{block}{end}"), false)
        }
    };
    let tmp = dir.join(format!(".{}.key-review", path.file_name().and_then(|n| n.to_str()).unwrap_or("file")));
    std::fs::write(&tmp, next).map_err(|e| format!("{}: {e}", tmp.display()))?;
    std::fs::rename(&tmp, path).map_err(|e| format!("{}: {e}", path.display()))?;
    Ok(Placed { path: path.to_string_lossy().into_owned(), replaced, files })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::outputs::Figure;
    use crate::outputs::insert::{Target, marker, wrap_latex};

    fn payload(m: &str) -> Payload {
        Payload { target: Target::File, marker: m.into(), text: Some("| a | b |\n|---|---|\n| 1 | 2 |".into()), ..Default::default() }
    }

    #[test]
    fn markdown_and_latex_files_get_the_block_and_a_refresh_replaces_it() {
        let dir = tempfile::tempdir().unwrap();
        let md = dir.path().join("paper.md");
        std::fs::write(&md, "# Results\n").unwrap();
        let m = marker("rv1", "studyTable");
        assert_eq!(place(&md, &payload(&m)).unwrap(), Placed { path: md.to_string_lossy().into(), replaced: false, files: vec![] });
        let mut again = payload(&m);
        again.text = Some("| a | b |\n|---|---|\n| 3 | 4 |".into());
        assert!(place(&md, &again).unwrap().replaced);
        let text = std::fs::read_to_string(&md).unwrap();
        assert_eq!(text, format!("# Results\n\n<!-- {m} -->\n| a | b |\n|---|---|\n| 3 | 4 |\n<!-- /{m} -->\n"));

        let fig = marker("rv1", "prisma");
        let mut f = Payload { target: Target::File, marker: fig.clone(), ..Default::default() };
        f.figure = Some(Figure { format: ImageFormat::Svg, svg: "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"10\" height=\"10\"/>".into(), alt: "PRISMA [flow]".into(), width: 10.0, height: 10.0, png_base64: None });
        let placed = place(&md, &f).unwrap();
        assert!(placed.files[0].ends_with("prisma.svg") && std::fs::read_to_string(&placed.files[0]).unwrap().starts_with("<svg"));
        assert!(std::fs::read_to_string(&md).unwrap().ends_with(&format!("<!-- {fig} -->\n![PRISMA flow](prisma.svg)\n<!-- /{fig} -->\n")));

        let tex = dir.path().join("main.tex");
        std::fs::write(&tex, "\\section{Results}").unwrap();
        f.latex = Some(wrap_latex(&fig, "\\includesvg{prisma-flow}"));
        f.file_name = Some("prisma-flow.svg".into());
        let placed = place(&tex, &f).unwrap();
        assert!(!placed.replaced && placed.files[0].ends_with("prisma-flow.svg"));
        f.latex = Some(wrap_latex(&fig, "\\includesvg{prisma-flow-2}"));
        assert!(place(&tex, &f).unwrap().replaced);
        assert_eq!(std::fs::read_to_string(&tex).unwrap(), format!("\\section{{Results}}\n\n% {fig}\n\\includesvg{{prisma-flow-2}}\n% end {fig}\n"));

        assert!(place(&dir.path().join("x.docx"), &f).unwrap_err().contains(".tex and Markdown"));
    }
}
