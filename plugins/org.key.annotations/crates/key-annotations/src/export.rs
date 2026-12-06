//! `annotation.export` (R8): the annotations a query finds as Markdown, HTML and plain text, with
//! citations. Grouped by source in reading order: each quote is followed by its in-text citation
//! (with its page) and its comment, and the sources close with their references. The citations
//! come from the `cite.processor` seam (org.key.citations, in the workspace's style); while it is
//! off, each quote names its source's title and page instead, and there is no reference list.
use key_plugin::Service;
use key_store::Store;
use key_store::annotations::{Found, Query};
use serde_json::{Value as Json, json};

/// At most this many annotations in one export.
const MOST: usize = 10_000;
const PAGE: u32 = 2_000;

/// What an export carries: the same text three ways, how many annotations, and whether the
/// citations are the citation style's.
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Export {
    pub markdown: String,
    pub html: String,
    pub text: String,
    pub count: usize,
    pub cited: bool,
}

/// The annotations an export takes: those with words to quote or a comment, not bookmarks.
fn exported(found: &Found) -> bool {
    let a = &found.annotation;
    let has = |key: &str| a[key].as_str().is_some_and(|t| !t.trim().is_empty());
    a["kind"].as_str() != Some("bookmark") && (has("text") || has("comment"))
}

/// Every annotation `query` finds, in source order.
pub fn collect(store: &Store, mut query: Query) -> Result<Vec<Found>, String> {
    query.sort = Some("source".into());
    query.limit = Some(PAGE);
    let mut all = Vec::new();
    let mut offset = 0;
    loop {
        query.offset = Some(offset);
        let page = store.query_annotations(&query)?;
        let got = page.items.len();
        all.extend(page.items.into_iter().filter(exported));
        offset += got as u32;
        if got < PAGE as usize || offset as usize >= page.total || all.len() >= MOST {
            break;
        }
    }
    all.truncate(MOST);
    Ok(all)
}

/// Each annotation's citation (text, HTML) and the references (text, HTML), from the citation
/// processor; `None` while there is none or it cannot render these sources.
fn cite(
    cite: Option<&Service>,
    workspace: &str,
    found: &[Found],
    style: Option<&str>,
    locale: Option<&str>,
) -> Option<(Vec<(String, String)>, (String, String))> {
    let cite = cite?;
    let citations: Vec<Json> = found
        .iter()
        .map(|f| match f.page {
            Some(page) => json!({ "items": [{ "id": f.source_id, "locator": (page + 1).to_string(), "label": "page" }] }),
            None => json!({ "items": [{ "id": f.source_id }] }),
        })
        .collect();
    let out = cite("render", &json!({ "workspaceId": workspace, "citations": citations, "bibliography": true, "links": false, "style": style, "locale": locale })).ok()?;
    let rendered = out["citations"].as_array()?;
    if rendered.len() != found.len() {
        return None;
    }
    let field = |v: &Json, key: &str| v[key].as_str().unwrap_or_default().trim().to_string();
    let each = rendered
        .iter()
        .map(|c| (field(c, "text"), field(c, "html")))
        .collect();
    Some((
        each,
        (
            field(&out["bibliography"], "text"),
            field(&out["bibliography"], "html"),
        ),
    ))
}

fn escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// `found` as Markdown, HTML and text, cited through `processor` where it can.
pub fn export(
    found: &[Found],
    processor: Option<&Service>,
    workspace: &str,
    style: Option<&str>,
    locale: Option<&str>,
) -> Export {
    let cited = if found.is_empty() {
        None
    } else {
        cite(processor, workspace, found, style, locale)
    };
    let (mut markdown, mut html, mut text) = (String::new(), String::new(), String::new());
    let mut current: Option<&str> = None;
    for (i, f) in found.iter().enumerate() {
        if current != Some(f.source_id.as_str()) {
            current = Some(&f.source_id);
            let title = if f.source_title.trim().is_empty() {
                "Untitled"
            } else {
                f.source_title.trim()
            };
            if !text.is_empty() {
                markdown.push('\n');
                text.push('\n');
            }
            markdown.push_str(&format!("## {title}\n\n"));
            html.push_str(&format!("<h2>{}</h2>\n", escape(title)));
            text.push_str(&format!("{title}\n\n"));
        }
        let quote = f.annotation["text"].as_str().unwrap_or_default().trim();
        let comment = f.annotation["comment"].as_str().unwrap_or_default().trim();
        // Where it is from: the style's citation, or the source's title and page.
        let (from_text, from_html) = match &cited {
            Some((each, _)) => each[i].clone(),
            None => {
                let at = f
                    .page
                    .map(|p| format!(", p. {}", p + 1))
                    .unwrap_or_default();
                let plain = format!("{}{at}", f.source_title.trim());
                (plain.clone(), escape(&plain))
            }
        };
        if !quote.is_empty() {
            let lines: Vec<String> = quote.lines().map(|l| format!("> {}", l.trim())).collect();
            markdown.push_str(&format!("{}\n>\n> — {from_text}\n\n", lines.join("\n")));
            html.push_str(&format!(
                "<blockquote><p>{}</p><p>— {from_html}</p></blockquote>\n",
                escape(quote).replace('\n', "<br>")
            ));
            text.push_str(&format!("“{quote}” — {from_text}\n"));
        } else {
            markdown.push_str(&format!("— {from_text}\n\n"));
            html.push_str(&format!("<p>— {from_html}</p>\n"));
            text.push_str(&format!("— {from_text}\n"));
        }
        if !comment.is_empty() {
            markdown.push_str(&format!("{comment}\n\n"));
            html.push_str(&format!(
                "<p>{}</p>\n",
                escape(comment).replace('\n', "<br>")
            ));
            text.push_str(&format!("{comment}\n"));
        }
        text.push('\n');
    }
    if let Some((_, (bib_text, bib_html))) = &cited {
        if !bib_text.is_empty() {
            markdown.push_str(&format!(
                "## References\n\n{}\n",
                bib_text
                    .lines()
                    .map(str::trim)
                    .filter(|l| !l.is_empty())
                    .collect::<Vec<_>>()
                    .join("\n\n")
            ));
            html.push_str(&format!(
                "<h2>References</h2>\n{}\n",
                if bib_html.is_empty() {
                    format!("<p>{}</p>", escape(bib_text))
                } else {
                    bib_html.clone()
                }
            ));
            text.push_str(&format!("References\n\n{bib_text}\n"));
        }
    }
    Export {
        markdown: markdown.trim_end().to_string() + "\n",
        html,
        text: text.trim_end().to_string() + "\n",
        count: found.len(),
        cited: cited.is_some(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    fn found(source: &str, title: &str, page: Option<i64>, annotation: Json) -> Found {
        Found {
            source_id: source.into(),
            source_title: title.into(),
            page,
            annotation,
        }
    }

    #[test]
    fn quotes_are_grouped_by_source_and_cited_in_the_style_with_references() {
        let rows = vec![
            found(
                "s1",
                "Sleep and memory",
                Some(3),
                json!({"id":"a","text":"Sleep helps memory.","comment":"Key claim","kind":"highlight"}),
            ),
            found(
                "s1",
                "Sleep and memory",
                Some(5),
                json!({"id":"b","text":"It also helps mood.","kind":"underline"}),
            ),
            found(
                "s2",
                "Mood <study>",
                None,
                json!({"id":"c","text":"","comment":"Check this","kind":"region"}),
            ),
        ];
        let asked = Arc::new(std::sync::Mutex::new(Json::Null));
        let seen = asked.clone();
        let processor: Service = Arc::new(move |method, args| {
            assert_eq!(method, "render");
            *seen.lock().unwrap() = args.clone();
            let citations: Vec<Json> = args["citations"]
                .as_array()
                .unwrap()
                .iter()
                .map(|c| {
                    let item = &c["items"][0];
                    let at = item["locator"]
                        .as_str()
                        .map(|p| format!(", p. {p}"))
                        .unwrap_or_default();
                    json!({"text": format!("(Author{at})"), "html": format!("(<i>Author</i>{at})")})
                })
                .collect();
            Ok(
                json!({"citations": citations, "bibliography": {"text": "Author. Sleep and memory.\nOther. Mood study.", "html": "<div class=\"csl-bib-body\">…</div>"}}),
            )
        });
        let out = export(&rows, Some(&processor), "w1", None, None);
        assert!(out.cited);
        assert_eq!(out.count, 3);
        // Pages go to the processor 1-based.
        assert_eq!(
            asked.lock().unwrap()["citations"][0]["items"][0]["locator"],
            "4"
        );
        let md = &out.markdown;
        assert!(
            md.find("## Sleep and memory").unwrap() < md.find("> Sleep helps memory.").unwrap()
        );
        assert!(md.contains("> — (Author, p. 4)") && md.contains("Key claim"));
        assert!(md.find("## Mood <study>").unwrap() < md.find("## References").unwrap());
        assert!(
            out.html.contains("<h2>Mood &lt;study&gt;</h2>")
                && out.html.contains("(<i>Author</i>, p. 6)")
                && out.html.contains("csl-bib-body")
        );
        assert!(out.text.contains("“It also helps mood.” — (Author, p. 6)"));
    }

    #[test]
    fn without_a_citation_processor_quotes_name_their_source_and_page() {
        let rows = vec![found(
            "s1",
            "Sleep and memory",
            Some(0),
            json!({"id":"a","text":"Sleep helps memory."}),
        )];
        let out = export(&rows, None, "w1", None, None);
        assert!(!out.cited);
        assert!(out.markdown.contains("> — Sleep and memory, p. 1"));
        assert!(!out.markdown.contains("References"));
    }
}
