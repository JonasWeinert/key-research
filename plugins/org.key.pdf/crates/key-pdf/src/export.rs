//! `pdf.export.annotated` (R15): a copy of a source's PDF with its annotations written in as
//! standard PDF annotations, which other readers show and keep. The PDF is written in a helper
//! process (`--key-annotate-helper INPUT MARKS OUTPUT`), like the other PDFium work.
//!
//! - Text highlights, underlines and strike-throughs mark their lines (`anchor.pages[].bounds`);
//!   regions become squares. Each carries its comment as its note.
//! - Colours are the palette's (org.key.annotations' `palette` records), Key's defaults when
//!   there is none.
//! - Pen drawings (R14's `ink` anchors) become /Ink with their strokes and line width.
//! - Bookmarks, media and web anchors have nothing to draw.
use key_pdfium::{Mark, MarkKind};
use key_store::Store;
use key_store::plugin_data::{NoUpgrader, PluginId};
use serde::{Deserialize, Serialize};
use serde_json::{Value as Json, json};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// Key's palette entries, for a workspace whose palette has never been opened.
const DEFAULT_COLORS: &[(&str, &str)] = &[("orange", "#ffb93c"), ("green", "#5ed281"), ("blue", "#509eff"), ("pink", "#f468ac"), ("purple", "#a46ef4")];

/// A mark as the helper process reads it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub(crate) struct MarkDto {
    page: usize,
    kind: String,
    rects: Vec<[f32; 4]>,
    color: [u8; 3],
    #[serde(default, skip_serializing_if = "Option::is_none")]
    contents: Option<String>,
    /// Ink: the strokes' points (fractions of the page from the top left) and the line's width
    /// (a fraction of the page's width).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    strokes: Vec<Vec<[f32; 2]>>,
    #[serde(default)]
    width: f32,
}

impl MarkDto {
    fn mark(self) -> Option<Mark> {
        let kind = match self.kind.as_str() {
            "highlight" => MarkKind::Highlight,
            "underline" => MarkKind::Underline,
            "strike" => MarkKind::StrikeOut,
            "region" => MarkKind::Square,
            "ink" => MarkKind::Ink,
            _ => return None,
        };
        Some(Mark { page: self.page, kind, rects: self.rects, color: self.color, contents: self.contents, author: Some("Key".into()), strokes: self.strokes, stroke_width: self.width })
    }
}

fn rgb(hex: &str) -> Option<[u8; 3]> {
    let hex = hex.strip_prefix('#')?;
    let byte = |i: usize| u8::from_str_radix(hex.get(i..i + 2)?, 16).ok();
    Some([byte(0)?, byte(2)?, byte(4)?])
}

/// The palette's colours by entry id.
fn palette(store: &Store) -> HashMap<String, [u8; 3]> {
    let mut colors: HashMap<String, [u8; 3]> = DEFAULT_COLORS.iter().filter_map(|(id, hex)| Some((id.to_string(), rgb(hex)?))).collect();
    let Ok(plugin) = PluginId::new("org.key.annotations") else { return colors };
    let mut cursor: Option<String> = None;
    while let Ok(page) = store.list_plugin_records(&plugin, "palette", None, Some(200), cursor.as_deref(), &NoUpgrader) {
        for record in page.records {
            if let (Some(id), Some(color)) = (record.data["id"].as_str(), record.data["hex"].as_str().and_then(rgb)) {
                colors.insert(id.to_string(), color);
            }
        }
        match page.cursor {
            Some(next) => cursor = Some(next),
            None => break,
        }
    }
    colors
}

/// The marks a source's annotations draw as; the rest are counted as skipped.
pub(crate) fn marks(payloads: &[Json], colors: &HashMap<String, [u8; 3]>) -> (Vec<MarkDto>, usize) {
    let (mut marks, mut skipped) = (Vec::new(), 0);
    for payload in payloads {
        let kind = payload["kind"].as_str().unwrap_or("highlight");
        let anchor = &payload["anchor"];
        let color = payload["color"].as_str().and_then(|c| colors.get(c).copied().or_else(|| rgb(c))).unwrap_or([255, 185, 60]);
        let contents = payload["comment"].as_str().filter(|c| !c.trim().is_empty()).map(str::to_string);
        let before = marks.len();
        match (kind, anchor["kind"].as_str().unwrap_or("pdf-text")) {
            ("highlight" | "underline" | "strike", "pdf-text") => {
                for page in anchor["pages"].as_array().into_iter().flatten() {
                    let rects: Vec<[f32; 4]> = page["bounds"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(|b| Some([b["left"].as_f64()? as f32, b["top"].as_f64()? as f32, b["right"].as_f64()? as f32, b["bottom"].as_f64()? as f32]))
                        .collect();
                    let Some(index) = page["page"].as_u64() else { continue };
                    if !rects.is_empty() {
                        // The note goes on the first page's mark only.
                        let contents = if marks.len() == before { contents.clone() } else { None };
                        marks.push(MarkDto { page: index as usize, kind: kind.into(), rects, color, contents, strokes: Vec::new(), width: 0.0 });
                    }
                }
            }
            (_, "region") => {
                let value = |k: &str| anchor[k].as_f64().map(|v| v as f32);
                if let (Some(x), Some(y), Some(w), Some(h)) = (value("x"), value("y"), value("width"), value("height")) {
                    let page = anchor["page"].as_u64().or_else(|| payload["page"].as_u64()).unwrap_or(0) as usize;
                    marks.push(MarkDto { page, kind: "region".into(), rects: vec![[x, y, x + w, y + h]], color, contents, strokes: Vec::new(), width: 0.0 });
                }
            }
            (_, "ink") => {
                // Each stroke is `{points: [[x, y], …], width?}` (the reader's default width when
                // left out); the mark draws them all at the first stroke's width.
                let strokes: Vec<Vec<[f32; 2]>> = anchor["strokes"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(|stroke| stroke["points"].as_array().into_iter().flatten().filter_map(|p| Some([p[0].as_f64()? as f32, p[1].as_f64()? as f32])).collect::<Vec<_>>())
                    .filter(|points| !points.is_empty())
                    .collect();
                let width = anchor["strokes"][0]["width"].as_f64().unwrap_or(0.004) as f32;
                if !strokes.is_empty() {
                    let page = anchor["page"].as_u64().or_else(|| payload["page"].as_u64()).unwrap_or(0) as usize;
                    marks.push(MarkDto { page, kind: "ink".into(), rects: Vec::new(), color, contents, strokes, width });
                }
            }
            _ => {}
        }
        if marks.len() == before {
            skipped += 1;
        }
    }
    (marks, skipped)
}

/// Where a copy goes when no path is given: the Downloads folder, under a name not yet taken.
fn default_output(input: &Path) -> PathBuf {
    let folder = std::env::var_os("HOME").map(|home| PathBuf::from(home).join("Downloads")).filter(|d| d.is_dir()).unwrap_or_else(std::env::temp_dir);
    let stem = input.file_stem().and_then(|s| s.to_str()).unwrap_or("Document");
    (1..)
        .map(|n| folder.join(if n == 1 { format!("{stem} (annotated).pdf") } else { format!("{stem} (annotated {n}).pdf") }))
        .find(|path| !path.exists())
        .expect("a free name")
}

/// `pdf.export.annotated {ids | sourceId, annotations?, path?}`: one copy per source; `path` names
/// the copy of a single source, the rest go to the Downloads folder.
pub(crate) fn export(store: &Store, args: &Json) -> Result<Json, String> {
    let mut sources: Vec<String> = args["ids"].as_array().into_iter().flatten().filter_map(Json::as_str).map(str::to_string).collect();
    sources.extend(args["sourceId"].as_str().map(str::to_string));
    sources.dedup();
    if sources.is_empty() {
        return Err("Choose a source to export".into());
    }
    let only: Option<Vec<&str>> = args["annotations"].as_array().map(|ids| ids.iter().filter_map(Json::as_str).collect());
    let path = args["path"].as_str().filter(|p| !p.trim().is_empty() && sources.len() == 1).map(PathBuf::from);
    let colors = palette(store);
    let mut files = Vec::new();
    for source_id in &sources {
        let source = store.source(source_id)?.ok_or("Source not found")?;
        let input = source.file_path().filter(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("pdf"))).ok_or_else(|| format!("{} has no PDF", source.title()))?;
        let payloads: Vec<Json> = store.annotations(source_id)?.into_iter().filter(|p| only.as_ref().is_none_or(|ids| p["id"].as_str().is_some_and(|id| ids.contains(&id)))).collect();
        let (marks, skipped) = marks(&payloads, &colors);
        let output = path.clone().unwrap_or_else(|| default_output(&input));
        let written = write(&input, &marks, &output)?;
        files.push(json!({
            "sourceId": source_id,
            "path": output.to_string_lossy(),
            "written": written["written"],
            "skipped": skipped + written["skipped"].as_u64().unwrap_or(0) as usize,
        }));
    }
    Ok(json!({ "files": files }))
}

/// Writes the copy in the helper process.
fn write(input: &Path, marks: &[MarkDto], output: &Path) -> Result<Json, String> {
    let scratch = tempfile::tempdir().map_err(|e| e.to_string())?;
    let list = scratch.path().join("marks.json");
    std::fs::write(&list, serde_json::to_vec(marks).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let result = std::process::Command::new(std::env::current_exe().map_err(|e| e.to_string())?)
        .arg("--key-annotate-helper")
        .arg(input)
        .arg(&list)
        .arg(output)
        .output()
        .map_err(|e| format!("Could not start the PDF writer: {e}"))?;
    if !result.status.success() {
        return Err(format!("Could not write the PDF: {}", String::from_utf8_lossy(&result.stderr).trim()));
    }
    serde_json::from_slice(&result.stdout).map_err(|e| e.to_string())
}

/// The helper process: `--key-annotate-helper INPUT MARKS OUTPUT`; prints `{written, skipped}`.
pub(crate) fn run_helper() -> Option<i32> {
    let mut arguments = std::env::args_os().skip(1);
    if arguments.next().as_deref() != Some(std::ffi::OsStr::new("--key-annotate-helper")) {
        return None;
    }
    let (Some(input), Some(list), Some(output)) = (arguments.next().map(PathBuf::from), arguments.next().map(PathBuf::from), arguments.next().map(PathBuf::from)) else {
        eprintln!("missing input, marks or output path");
        return Some(2);
    };
    let run = || -> Result<Json, String> {
        let dtos: Vec<MarkDto> = serde_json::from_slice(&std::fs::read(&list).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        let marks: Vec<Mark> = dtos.into_iter().filter_map(MarkDto::mark).collect();
        let mut engine = key_pdfium::PdfiumEngine::new(crate::engine::pdfium_config());
        let done = engine.export_annotated(key_pdfium::PdfiumDocumentSource::file(&input), &marks, &output).map_err(|e| e.to_string())?;
        Ok(json!({ "written": done.written, "skipped": done.skipped }))
    };
    match run() {
        Ok(answer) => {
            println!("{answer}");
            Some(0)
        }
        Err(error) => {
            eprintln!("{error}");
            Some(1)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn annotations_become_marks_in_their_palette_colours() {
        let colors: HashMap<String, [u8; 3]> = [("claim".to_string(), [1, 2, 3])].into();
        let payloads = vec![
            json!({"id": "h", "kind": "highlight", "color": "claim", "comment": "Main point", "anchor": {"kind": "pdf-text", "pages": [
                {"page": 2, "bounds": [{"left": 0.1, "top": 0.2, "right": 0.5, "bottom": 0.22}]},
                {"page": 3, "bounds": [{"left": 0.1, "top": 0.1, "right": 0.4, "bottom": 0.12}]}]}}),
            json!({"id": "u", "kind": "strike", "color": "#00ff00", "anchor": {"kind": "pdf-text", "pages": [{"page": 0, "bounds": [{"left": 0.1, "top": 0.3, "right": 0.2, "bottom": 0.32}]}]}}),
            json!({"id": "r", "kind": "region", "color": "orange", "anchor": {"kind": "region", "page": 1, "x": 0.1, "y": 0.2, "width": 0.3, "height": 0.4}}),
            json!({"id": "i", "kind": "ink", "color": "blue", "anchor": {"kind": "ink", "strokes": []}}),
            json!({"id": "p", "kind": "ink", "color": "blue", "comment": "Circled", "anchor": {"kind": "ink", "page": 4, "strokes": [{"points": [[0.1, 0.2], [0.2, 0.3]], "width": 0.006}, {"points": [[0.5, 0.5]]}]}}),
        ];
        let (marks, skipped) = marks(&payloads, &colors);
        assert_eq!(skipped, 1, "an ink drawing without strokes has nothing to draw");
        assert_eq!(marks.len(), 5);
        let ink = marks[4].clone().mark().unwrap();
        assert_eq!((ink.kind, ink.page, ink.strokes.len(), ink.stroke_width, ink.contents.as_deref()), (MarkKind::Ink, 4, 2, 0.006, Some("Circled")));
        assert_eq!((marks[0].page, marks[0].color, marks[0].contents.as_deref()), (2, [1, 2, 3], Some("Main point")));
        assert_eq!((marks[1].page, marks[1].contents.as_deref()), (3, None), "the note is written once");
        assert_eq!((marks[2].kind.as_str(), marks[2].color), ("strike", [0, 255, 0]));
        assert_eq!((marks[3].kind.as_str(), marks[3].page, marks[3].rects[0]), ("region", 1, [0.1, 0.2, 0.4, 0.6]));
        assert_eq!(marks[3].clone().mark().unwrap().kind, MarkKind::Square);
    }
}
