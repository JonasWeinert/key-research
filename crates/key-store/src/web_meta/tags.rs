//! Original mappings from Highwire/Google Scholar, DCMI, PRISM and repository vocabularies.
use super::{Builder, clean};
use crate::normalize;
use serde_json::json;

pub(super) fn extract(name: &str, value: &str, b: &mut Builder) {
    // Namespace separators differ across publishers; names are case-insensitive.
    let name = name.to_ascii_lowercase();
    let name = name
        .replace("dc:", "dc.")
        .replace("dcterms:", "dcterms.")
        .replace("prism:", "prism.");
    let (name, rank) = if let Some(s) = name.strip_prefix("bepress_citation_") {
        (format!("citation_{s}"), 15)
    } else {
        (name, 10)
    };
    let value = clean(value);
    if value.is_empty() {
        return;
    }
    let (field, rank) = match name.as_str() {
        "citation_title" => ("title", rank),
        "citation_author" => {
            b.author(&value, rank);
            return;
        }
        "dc.creator" | "dcterms.creator" => {
            b.author(&value, 20);
            return;
        }
        "dc.contributor" | "dcterms.contributor" => {
            b.author(&value, 25);
            return;
        }
        "eprints.creators_name" | "eprints.creator" => {
            b.author(&value, 18);
            return;
        }
        "author" | "byl" => {
            b.author(&value, 60);
            return;
        }
        "article:author" => {
            if !value.starts_with("http") {
                b.author(&value, 70);
            }
            return;
        }
        "citation_author_institution" => {
            let list = b
                .properties
                .entry("authorInstitutions")
                .or_insert_with(|| json!([]))
                .as_array_mut()
                .unwrap();
            if list.len() < 200 && !list.contains(&json!(value)) {
                list.push(json!(value));
            }
            return;
        }
        "citation_doi" | "publication_doi" => ("doi", rank),
        "citation_pmid" => ("pmid", rank),
        "citation_pmcid" | "citation_pmc_id" => ("pmcid", rank),
        "citation_arxiv_id" => ("arxivId", rank),
        "citation_isbn" => {
            if normalize::isbn(&value).is_some() {
                b.put("itemType", "book", rank + 4);
            }
            ("isbn", rank)
        }
        "citation_issn" => ("issn", rank),
        "citation_journal_title" => {
            b.put("itemType", "journalArticle", rank + 5);
            ("containerTitle", rank)
        }
        "citation_conference_title" => {
            b.put("itemType", "conferencePaper", rank);
            ("containerTitle", rank)
        }
        "citation_inbook_title" | "citation_book_title" => {
            b.put("itemType", "bookSection", rank);
            ("containerTitle", rank)
        }
        "citation_dissertation_institution" => {
            b.put("itemType", "thesis", rank);
            ("university", rank)
        }
        "citation_technical_report_institution" => {
            b.put("itemType", "report", rank);
            b.put("containerTitle", &*value, rank);
            ("institution", rank)
        }
        "citation_technical_report_number" => ("reportNumber", rank),
        "citation_publication_date" => ("date", rank),
        "citation_date" => {
            b.put("_citationDate", &*value, rank);
            ("date", rank)
        }
        "citation_online_date" => ("date", 35),
        "citation_volume" => ("volume", rank),
        "citation_issue" => ("issue", rank),
        "citation_firstpage" => ("pages", rank),
        "citation_lastpage" => ("_lastPage", rank),
        "citation_publisher" => ("publisher", rank),
        "citation_language" => ("language", rank),
        "citation_abstract" | "citation_description" => ("abstract", rank),
        "citation_article_type" | "dc.type" | "dcterms.type" | "eprints.type" => {
            if let Some(ty) = item_type(&value) {
                b.put("itemType", ty, 12);
            }
            return;
        }
        "dc.title" | "dcterms.title" => ("title", 20),
        "dc.title.subtitle" => ("_subtitle", 20),
        "dc.date" | "dcterms.date" | "dcterms.issued" => ("date", 20),
        "dcterms.modified" => ("dateModified", 20),
        "dc.publisher" | "dcterms.publisher" => ("publisher", 20),
        "dc.description" | "dcterms.abstract" | "dcterms.description" => ("abstract", 20),
        "dc.language" | "dcterms.language" => ("language", 20),
        "dc.rights" | "dcterms.rights" => ("rights", 20),
        "dc.identifier" | "dcterms.identifier" => {
            if let Some(doi) = normalize::doi(&value) {
                b.put("doi", doi, 20);
            }
            if let Some(isbn) = value.strip_prefix("urn:isbn:").and_then(normalize::isbn) {
                b.put("isbn", isbn, 20);
            }
            return;
        }
        "prism.doi" => ("doi", 22),
        "prism.isbn" => ("isbn", 22),
        "prism.issn" | "prism.eissn" => ("issn", 22),
        "prism.publicationname" => {
            b.put("itemType", "journalArticle", 25);
            ("containerTitle", 22)
        }
        "prism.publicationdate" => ("date", 22),
        "prism.volume" => ("volume", 22),
        "prism.number" | "prism.issueidentifier" => ("issue", 22),
        "prism.startingpage" => ("pages", 22),
        "prism.endingpage" => ("_lastPage", 22),
        "prism.section" | "article:section" => ("section", 70),
        "eprints.title" => ("title", 18),
        "eprints.abstract" => ("abstract", 18),
        "eprints.date" => ("date", 18),
        "eprints.publication" => ("containerTitle", 18),
        "eprints.publisher" => ("publisher", 18),
        "eprints.volume" => ("volume", 18),
        "eprints.number" => ("issue", 18),
        "eprints.pagerange" => ("pages", 18),
        "eprints.id_number" => ("doi", 18),
        "eprints.isbn" => ("isbn", 18),
        "eprints.issn" => ("issn", 18),
        "og:title" | "og-title" | "twitter:title" => ("title", 70),
        "og:description" | "og-description" | "twitter:description" => ("abstract", 70),
        "og:site_name" => ("containerTitle", 70),
        "article:published_time" | "og:article:published_time" => ("date", 70),
        "article:modified_time" => ("dateModified", 70),
        "description" => ("abstract", 80),
        "publisher" => ("publisher", 80),
        _ => return,
    };
    if field == "doi" {
        if let Some(doi) = normalize::doi(&value) {
            b.put(field, doi, rank);
        }
    } else {
        b.put(field, value, rank);
    }
}
fn item_type(value: &str) -> Option<&'static str> {
    Some(
        match value
            .to_ascii_lowercase()
            .replace(['-', '_', ' '], "")
            .as_str()
        {
            "article" | "researcharticle" | "journalarticle" | "originalpaper" | "review"
            | "letter" | "essay" => "journalArticle",
            "conferencepaper" | "conferenceitem" | "conferenceproceedings" => "conferencePaper",
            "book" | "monograph" => "book",
            "booksection" | "chapter" => "bookSection",
            "thesis" | "dissertation" | "doctoralthesis" => "thesis",
            "report" | "technicalreport" | "workingpaper" => "report",
            "preprint" | "postedcontent" => "preprint",
            "dataset" => "dataset",
            "software" => "computerProgram",
            _ => return None,
        },
    )
}
pub(super) fn finish(b: &mut Builder) {
    if let Some((rank, serde_json::Value::String(last))) = b.fields.remove("_lastPage") {
        if let Some((first_rank, serde_json::Value::String(first))) = b.fields.get_mut("pages") {
            if rank == *first_rank && *first != last {
                first.push('–');
                first.push_str(&last);
            }
        }
    }
    if let Some((_, serde_json::Value::String(subtitle))) = b.fields.remove("_subtitle") {
        if let Some((20, serde_json::Value::String(title))) = b.fields.get_mut("title") {
            if !title.contains(&subtitle) {
                title.push_str(": ");
                title.push_str(&subtitle);
            }
        }
    }
}
