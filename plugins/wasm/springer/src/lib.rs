//! Springer Link pages (link.springer.com): books, chapters, reference work entries and
//! journal articles. Key's generic reading takes the site's `og:site_name` ("SpringerLink")
//! as the container; here a book has no container, a chapter's is its book and an article's
//! its journal. Book details (ISBN, publisher, authors, year) come from the page's JSON-LD.
//! Pure logic over the page snapshot: no network, no files, no clock.
use serde_json::{Map, Value, json};

/// A page as the extractor world hands it in.
pub struct Page<'a> {
    pub url: &'a str,
    pub meta: Vec<(&'a str, &'a str)>,
    pub json_ld: Vec<&'a str>,
}

impl Page<'_> {
    fn first(&self, name: &str) -> Option<&str> {
        self.meta.iter().find(|(n, c)| *n == name && !c.trim().is_empty()).map(|(_, c)| c.trim())
    }
    fn all(&self, name: &str) -> Vec<&str> {
        self.meta.iter().filter(|(n, c)| *n == name && !c.trim().is_empty()).map(|(_, c)| c.trim()).collect()
    }
}

fn kind_of(path: &str) -> Option<&'static str> {
    let first = path.trim_start_matches('/').split('/').next().unwrap_or_default();
    Some(match first {
        "book" => "book",
        "chapter" | "referenceworkentry" | "protocol" => "chapter",
        "article" => "article",
        _ => return None,
    })
}

/// The schema.org node for the work itself (Book, Chapter, ScholarlyArticle).
fn work(page: &Page) -> Option<Value> {
    for text in &page.json_ld {
        let Ok(value) = serde_json::from_str::<Value>(text) else { continue };
        let nodes: Vec<Value> = match value {
            Value::Array(list) => list,
            Value::Object(ref o) if o.contains_key("@graph") => o["@graph"].as_array().cloned().unwrap_or_default(),
            other => vec![other],
        };
        if let Some(node) = nodes.into_iter().find(|n| matches!(n["@type"].as_str(), Some("Book" | "Chapter" | "ScholarlyArticle" | "Article"))) {
            return Some(node);
        }
    }
    None
}

fn names(value: &Value) -> Vec<String> {
    let list = match value {
        Value::Array(list) => list.clone(),
        Value::Null => Vec::new(),
        other => vec![other.clone()],
    };
    list.iter().filter_map(|a| a["name"].as_str().or(a.as_str())).map(|s| s.split_whitespace().collect::<Vec<_>>().join(" ")).filter(|s| !s.is_empty()).collect()
}

fn isbn(raw: &str) -> Option<String> {
    let digits: String = raw.chars().filter(|c| c.is_ascii_digit() || *c == 'X' || *c == 'x').collect();
    matches!(digits.len(), 10 | 13).then(|| digits.to_ascii_uppercase())
}

/// The fields this plugin proposes for a page, or `None` when it is not a Springer work page.
pub fn propose(page: &Page) -> Option<Map<String, Value>> {
    let rest = page.url.strip_prefix("https://link.springer.com/")?;
    let kind = kind_of(rest)?;
    let ld = work(page).unwrap_or(Value::Null);
    let mut f = Map::new();
    // The site's name is never a container.
    f.insert("containerTitle".into(), Value::Null);
    match kind {
        "book" => {
            f.insert("itemType".into(), json!("book"));
            if let Some(title) = ld["name"].as_str().or(page.first("citation_title")).or(page.first("og:title")) {
                f.insert("title".into(), json!(title));
            }
            let authors = names(&ld["author"]);
            if !authors.is_empty() {
                f.insert("authors".into(), json!(authors));
            }
            if let Some(year) = ld["copyrightYear"].as_str().or(ld["datePublished"].as_str()) {
                f.insert("date".into(), json!(year));
            }
        }
        "chapter" => {
            f.insert("itemType".into(), json!("bookSection"));
            if let Some(book) = page.first("citation_inbook_title").or(page.first("citation_book_title")).or(ld["isPartOf"]["name"].as_str()) {
                f.insert("containerTitle".into(), json!(book));
            }
        }
        _ => {
            f.insert("itemType".into(), json!("journalArticle"));
            if let Some(journal) = page.first("citation_journal_title") {
                f.insert("containerTitle".into(), json!(journal));
            } else {
                // An article page without its journal: leave the container to other readers.
                f.remove("containerTitle");
            }
        }
    }
    if let Some(isbn) = page.first("citation_isbn").and_then(isbn).or_else(|| ld["isbn"].as_str().and_then(isbn)).or_else(|| ld["isPartOf"]["isbn"].as_str().and_then(isbn)) {
        f.insert("isbn".into(), json!(isbn));
    }
    if let Some(publisher) = page.first("citation_publisher").or(ld["publisher"]["name"].as_str()) {
        f.insert("publisher".into(), json!(publisher));
    }
    if kind != "article" {
        let authors = page.all("citation_author");
        if !authors.is_empty() && !f.contains_key("authors") {
            f.insert("authors".into(), json!(authors));
        }
    }
    Some(f)
}

#[cfg(target_arch = "wasm32")]
mod component {
    wit_bindgen::generate!({ path: "../../../crates/key-plugin-host/wit", world: "key:plugin/extractor", generate_all });

    use exports::key::plugin::extract::Guest;
    use key::plugin::types::{ExtractError, PageSnapshot, Proposal};

    struct Springer;

    impl Guest for Springer {
        fn extract(page: PageSnapshot) -> Result<Vec<Proposal>, ExtractError> {
            let view = super::Page {
                url: &page.url,
                meta: page.meta.iter().map(|m| (m.name.as_str(), m.content.as_str())).collect(),
                json_ld: page.json_ld.iter().map(String::as_str).collect(),
            };
            let fields = super::propose(&view).ok_or(ExtractError::NotApplicable)?;
            Ok(vec![Proposal { source: "springer".into(), confidence: 0.9, fields: serde_json::Value::Object(fields).to_string() }])
        }
    }

    export!(Springer);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_book_has_no_container_and_keeps_its_isbn() {
        let ld = r#"{"@type":"Book","name":"The Elements","author":[{"name":"Trevor Hastie"}],"copyrightYear":"2009","isbn":"978-0-387-84858-7","publisher":{"name":"Springer New York"}}"#;
        let page = Page { url: "https://link.springer.com/book/10.1007/978-0-387-84858-7", meta: vec![("og:site_name", "SpringerLink")], json_ld: vec![ld] };
        let f = propose(&page).unwrap();
        assert_eq!(f["containerTitle"], Value::Null);
        assert_eq!(f["isbn"], "9780387848587");
        assert_eq!(f["publisher"], "Springer New York");
        assert_eq!(f["authors"], json!(["Trevor Hastie"]));
    }

    #[test]
    fn a_chapter_sits_in_its_book_and_an_article_in_its_journal() {
        let page = Page { url: "https://link.springer.com/chapter/10.1007/978-3-030-1_2", meta: vec![("citation_inbook_title", "Handbook"), ("citation_isbn", "978-3-030-00000-1")], json_ld: vec![] };
        let f = propose(&page).unwrap();
        assert_eq!((f["itemType"].as_str(), f["containerTitle"].as_str()), (Some("bookSection"), Some("Handbook")));
        let page = Page { url: "https://link.springer.com/article/10.1007/s1", meta: vec![("citation_journal_title", "Scientometrics")], json_ld: vec![] };
        assert_eq!(propose(&page).unwrap()["containerTitle"], "Scientometrics");
        assert!(propose(&Page { url: "https://link.springer.com/search?q=x", meta: vec![], json_ld: vec![] }).is_none());
        assert!(propose(&Page { url: "https://link.springer.com.evil.test/book/x", meta: vec![], json_ld: vec![] }).is_none());
    }
}
