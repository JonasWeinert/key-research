//! Insertion payloads for documents and the link back that lets "refresh from review" find an
//! inserted output and replace it. Targets: Key's DOCX editor (HTML paste or an image in a
//! bookmark named for the output), notes (HTML), and through the browser add-on Overleaf
//! (LaTeX/TikZ), Google Docs and generic editors (HTML), linked files (`.tex`, `.md`) and Word
//! on the desktop and LibreOffice Writer through Key Cite. The engine builds payloads and
//! replaces marked blocks in text; the editors place them.
use super::Figure;
use serde::{Deserialize, Serialize};
use serde_json::{Value as Json, json};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Target {
    /// Key's DOCX editor.
    #[default]
    Docx,
    Note,
    /// Overleaf and other LaTeX editors.
    Latex,
    GoogleDocs,
    /// Any other editor the add-on reaches (HTML paste, plain text fallback).
    Generic,
    /// A linked text file (.tex, .md): the marked block is found and replaced in the file.
    File,
    /// Word on the desktop, through Key Cite for Word (HTML in a content control).
    WordDesktop,
    /// LibreOffice Writer, through Key Cite for LibreOffice (HTML in a section).
    LibreOffice,
}

impl Target {
    pub fn parse(text: &str) -> Result<Self, String> {
        serde_json::from_value(json!(text)).map_err(|_| format!("Unknown target {text}: docx, note, latex, googleDocs, generic, file, wordDesktop or libreOffice"))
    }
    /// Whether the target takes SVG images (Google Docs does not).
    pub fn takes_svg(self) -> bool {
        !matches!(self, Target::GoogleDocs)
    }
    /// Whether an add-in in another app takes the output: insert queues it in the review's
    /// outbox (`review.output.outbox`), which the add-in reads when asked to insert from Key.
    pub fn is_addin(self) -> bool {
        matches!(self, Target::WordDesktop | Target::LibreOffice)
    }
}

/// The link-back marker: `key-review:<reviewId>/<outputId>`.
pub fn marker(review: &str, output: &str) -> String {
    format!("key-review:{review}/{output}")
}

/// The DOCX bookmark an inserted output sits in (Word bookmark names: letters, digits, _; ≤ 40).
pub fn bookmark(output: &str) -> String {
    let clean: String = output.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '_' }).collect();
    format!("_KeyReview_{clean}").chars().take(40).collect()
}

pub fn link(review: &str, output: &str) -> String {
    format!("key://review/{review}/output/{output}")
}

/// What the editor inserts.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Payload {
    pub target: Target,
    pub marker: String,
    /// The DOCX bookmark to wrap the inserted content in.
    pub bookmark: String,
    pub link: String,
    /// HTML (tables, snippets, a figure as an <img>), wrapped in the marker.
    pub html: Option<String>,
    pub text: Option<String>,
    /// LaTeX between `% key-review:…` and `% end key-review:…` lines.
    pub latex: Option<String>,
    /// Lines the LaTeX needs in the preamble.
    pub preamble: Vec<String>,
    /// A figure to place (and, for LaTeX figures, the file to add to the project).
    pub figure: Option<Figure>,
    pub file_name: Option<String>,
    /// Citation keys the content uses (the editor adds them to its bibliography).
    pub citations: Vec<String>,
    /// For a file target: what the engine wrote (it places these itself).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub placed: Option<super::file::Placed>,
}

pub fn wrap_html(marker: &str, link: &str, html: &str) -> String {
    format!("<!-- {marker} --><div data-key-review=\"{marker}\" data-key-review-link=\"{link}\">{html}</div><!-- /{marker} -->")
}

pub fn wrap_latex(marker: &str, latex: &str) -> String {
    let body = latex.trim_end_matches('\n');
    let body = body.strip_prefix(&format!("% {marker}\n")).unwrap_or(body);
    format!("% {marker}\n{body}\n% end {marker}\n")
}

/// Replaces a marked block (HTML comment pair or LaTeX comment lines) in a document's text.
/// Answers None when the marker is not there.
pub fn replace_block(document: &str, marker: &str, replacement: &str) -> Option<String> {
    for (open, close) in [(format!("<!-- {marker} -->"), format!("<!-- /{marker} -->")), (format!("% {marker}\n"), format!("% end {marker}\n"))] {
        if let Some(start) = document.find(&open) {
            if let Some(rel) = document[start..].find(&close) {
                let end = start + rel + close.len();
                return Some(format!("{}{}{}", &document[..start], replacement, &document[end..]));
            }
        }
    }
    None
}

/// Every review output marked in a document's text: (review id, output id).
pub fn markers_in(document: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    for (i, _) in document.match_indices("key-review:") {
        let rest = &document[i + "key-review:".len()..];
        let id: String = rest.chars().take_while(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '_' | '-' | '.')).collect();
        if let Some((review, output)) = id.split_once('/') {
            let pair = (review.to_string(), output.trim_end_matches('.').to_string());
            if !out.contains(&pair) && !document[..i].ends_with("end ") && !document[..i].ends_with("/") {
                out.push(pair);
            }
        }
    }
    out
}

/// Figures as HTML: SVG inline as a data URL unless the target needs PNG.
pub fn figure_html(figure: &Figure, caption: &str) -> String {
    format!(
        "<figure><img src=\"{}\" alt=\"{}\" width=\"{}\" height=\"{}\"><figcaption>{}</figcaption></figure>",
        figure.data_url(),
        super::html_escape(&figure.alt),
        super::svg::n(figure.width),
        super::svg::n(figure.height),
        super::html_escape(caption)
    )
}

/// References the review's texts cite besides the tools: added to the library on first use so
/// the citation tokens resolve.
pub fn method_references() -> Vec<Json> {
    vec![
        json!({ "id": "page2021prisma", "type": "article-journal", "title": "The PRISMA 2020 statement: an updated guideline for reporting systematic reviews", "author": [{ "family": "Page", "given": "Matthew J." }, { "family": "McKenzie", "given": "Joanne E." }, { "family": "Bossuyt", "given": "Patrick M." }, { "family": "Boutron", "given": "Isabelle" }], "container-title": "BMJ", "volume": "372", "page": "n71", "issued": { "date-parts": [[2021]] }, "DOI": "10.1136/bmj.n71" }),
        json!({ "id": "guyatt2008grade", "type": "article-journal", "title": "GRADE: an emerging consensus on rating quality of evidence and strength of recommendations", "author": [{ "family": "Guyatt", "given": "Gordon H." }, { "family": "Oxman", "given": "Andrew D." }, { "family": "Vist", "given": "Gunn E." }, { "family": "Kunz", "given": "Regina" }], "container-title": "BMJ", "volume": "336", "issue": "7650", "page": "924-926", "issued": { "date-parts": [[2008]] }, "DOI": "10.1136/bmj.39489.470347.AD" }),
        json!({ "id": "viechtbauer2010metafor", "type": "article-journal", "title": "Conducting meta-analyses in R with the metafor package", "author": [{ "family": "Viechtbauer", "given": "Wolfgang" }], "container-title": "Journal of Statistical Software", "volume": "36", "issue": "3", "page": "1-48", "issued": { "date-parts": [[2010]] }, "DOI": "10.18637/jss.v036.i03" }),
        json!({ "id": "salo_pymare", "type": "software", "title": "PyMARE: Python Meta-Analysis & Regression Engine", "author": [{ "family": "Salo", "given": "Taylor" }, { "family": "Yarkoni", "given": "Tal" }, { "family": "Nichols", "given": "Thomas E." }], "URL": "https://github.com/neurostuff/PyMARE" }),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn marked_blocks_are_found_and_replaced() {
        let m = marker("rv1", "prisma");
        let doc = format!("Intro\n{}\nOutro\n", wrap_latex(&m, &format!("% {m}\n\\begin{{figure}}old\\end{{figure}}\n")));
        assert_eq!(doc.matches(&format!("% {m}\n")).count(), 1, "the body's own marker line is not doubled");
        let new = replace_block(&doc, &m, &wrap_latex(&m, "\\begin{figure}new\\end{figure}")).unwrap();
        assert!(new.contains("new") && !new.contains("old") && new.starts_with("Intro\n") && new.ends_with("Outro\n"));
        let html = format!("<p>a</p>{}<p>b</p>", wrap_html(&m, &link("rv1", "prisma"), "<table>old</table>"));
        let new = replace_block(&html, &m, &wrap_html(&m, &link("rv1", "prisma"), "<table>new</table>")).unwrap();
        assert!(new.contains("<table>new</table>") && !new.contains("old") && new.ends_with("<p>b</p>"));
        assert_eq!(markers_in(&new), vec![("rv1".to_string(), "prisma".to_string())]);
        assert!(replace_block("nothing", &m, "x").is_none());
        assert_eq!(bookmark("forest-1"), "_KeyReview_forest_1");
        assert_eq!(Target::parse("googleDocs").unwrap(), Target::GoogleDocs);
        assert!(!Target::GoogleDocs.takes_svg());
        assert_eq!(Target::parse("file").unwrap(), Target::File);
        assert_eq!(Target::parse("wordDesktop").unwrap(), Target::WordDesktop);
        assert_eq!(Target::parse("libreOffice").unwrap(), Target::LibreOffice);
        assert!(Target::LibreOffice.is_addin() && !Target::Docx.is_addin());
    }
}
