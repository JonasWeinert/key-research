//! Explicit user edits after import, using the ordinary journal, origins, tags and notes.
use crate::{BatchEdit, Creator, Result, Source, Store, ingest::Candidate};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Draft {
    #[serde(default)]
    pub patch: Map<String, Value>,
    pub authors: Option<Vec<String>>,
    /// A chapter's (or an edited book's) editors, as display names; other creators are kept.
    pub editors: Option<Vec<String>>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub note: String,
    pub collection_id: Option<String>,
    pub update_id: Option<String>,
    #[serde(default)]
    pub save_pdf: bool,
    /// For an academic item: capture its full text after saving (a PDF through the browser,
    /// else the page). The source is saved with its details only, and the page waits beside it
    /// (`set_html_hint`) for the PDF's structure or as the fallback. `None`: the page is the
    /// source's file, as for any web page.
    pub full_text: Option<bool>,
    /// For a video: save its captions as its transcript after saving (the extension reads
    /// them from the page; Rust parses them with `library.media.attachTranscript`).
    pub transcript: Option<bool>,
}
/// Item types whose full text is an article, a book or a report rather than the page.
pub const ACADEMIC_TYPES: &[&str] = &["journalArticle", "article", "article-journal", "preprint", "conferencePaper", "paper-conference", "bookSection", "chapter", "book", "report", "thesis", "manuscript"];
pub fn is_academic(item_type: Option<&str>) -> bool {
    item_type.is_some_and(|t| ACADEMIC_TYPES.contains(&t))
}
impl Draft {
    pub fn validate(&self, store: &Store) -> Result<()> {
        for (key, value) in &self.patch {
            if ![
                "itemType",
                "title",
                "containerTitle",
                "date",
                "volume",
                "issue",
                "pages",
                "doi",
                "isbn",
                "issn",
                "pmid",
                "pmcid",
                "arxivId",
                "publisher",
                "abstract",
                "language",
                "edition",
                "series",
                "place",
                "institution",
                "genre",
                "url",
                "section",
                "version",
            ]
            .contains(&key.as_str())
                || value.as_str().is_none_or(|s| {
                    s.chars().count() > if key == "abstract" { 20000 } else { 2000 }
                })
            {
                return Err(format!("Invalid metadata edit: {key}"));
            }
            if key == "title" && value.as_str().is_none_or(|s| s.trim().is_empty()) {
                return Err("Give this source a title".into());
            }
            if key == "url" && value.as_str().is_some_and(|s| !s.is_empty() && !(s.starts_with("https://") || s.starts_with("http://"))) {
                return Err("A source's address must start with http:// or https://".into());
            }
        }
        if self
            .authors
            .iter()
            .chain(&self.editors)
            .any(|a| a.len() > 200 || a.iter().any(|a| a.chars().count() > 500))
            || self.tags.len() > 100
            || self.tags.iter().any(|a| a.chars().count() > 500)
            || self.note.chars().count() > 10000
        {
            return Err("Save draft exceeds its limits".into());
        }
        if let Some(id) = &self.collection_id {
            if !store.collections()?.iter().any(|c| &c.id == id) {
                return Err("That collection no longer exists. Choose another destination.".into());
            }
        }
        if let Some(id) = &self.update_id {
            if store.source(id)?.is_none() {
                return Err("That source is no longer in this workspace".into());
            }
        }
        Ok(())
    }
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Saved {
    pub id: String,
    pub title: String,
    pub note_id: Option<String>,
    pub source: Source,
}
pub fn apply(
    store: &Store,
    id: &str,
    candidate: &Candidate,
    draft: &Draft,
    url: &str,
) -> Result<Saved> {
    draft.validate(store)?;
    store.reconcile(
        id,
        candidate,
        &json!({"kind":"browser-clip","url":url}),
        &[],
    )?;
    let mut patch = draft.patch.clone();
    if draft.authors.is_some() || draft.editors.is_some() {
        let current = store.source(id)?.map(|s| s.creators).unwrap_or_default();
        patch.insert("creators".into(), json!(creators_with(&current, draft.authors.as_deref(), draft.editors.as_deref())));
    }
    store.edit_sources(
        &[id.to_string()],
        &BatchEdit {
            patch,
            tags_add: draft.tags.clone(),
            collections_add: draft.collection_id.iter().cloned().collect(),
            by_hand: true,
            ..Default::default()
        },
        Some("Save from browser"),
    )?;
    let note_id = if draft.note.trim().is_empty() {
        None
    } else {
        use sha2::{Digest, Sha256};
        let origin = format!(
            "browser-clip:{id}:{:x}",
            Sha256::digest(draft.note.as_bytes())
        );
        Some(if let Some(note) = store.note_by_origin(&origin)? {
            note.id
        } else {
            store
                .save_note(None, Some(id), "Browser clip", &draft.note, Some(&origin))?
                .id
        })
    };
    let source = store.source(id)?.ok_or("Saved source disappeared")?;
    Ok(Saved {
        id: source.id.clone(),
        title: source.title().to_string(),
        note_id,
        source,
    })
}
/// The creators after the card's edit: its authors and editors replace those roles (each kept
/// as it was when the card left it alone), every other role (translator, host …) stays.
pub fn creators_with(current: &[Creator], authors: Option<&[String]>, editors: Option<&[String]>) -> Vec<Creator> {
    let named = |names: &[String], role: &str| -> Vec<Creator> {
        let c = Candidate { authors: names.to_vec(), ..Default::default() };
        c.clean_creators().into_iter().map(|a| Creator { role: role.into(), person_id: None, ..a.creator }).collect()
    };
    let kept = |role: &str| current.iter().filter(|c| c.role == role).cloned().map(|c| Creator { person_id: None, ..c }).collect::<Vec<_>>();
    let mut out = authors.map(|a| named(a, "author")).unwrap_or_else(|| kept("author"));
    out.extend(editors.map(|e| named(e, "editor")).unwrap_or_else(|| kept("editor")));
    out.extend(current.iter().filter(|c| c.role != "author" && c.role != "editor").cloned().map(|c| Creator { person_id: None, ..c }));
    out
}
/// Save one captured source; callers provide only network/media byte acquisition.
pub fn clip(
    store: &Store,
    preview: &super::preview::Preview,
    html: &str,
    url: &str,
    kind: &str,
    draft: &Draft,
    import: impl Fn() -> Result<Source>,
) -> Result<Saved> {
    draft.validate(store)?;
    if preview.extracted.page_state != "page" {
        return Err("Finish the check in this tab, then retry. No page was saved.".into());
    }
    if html.len() > super::MAX_HTML_BYTES {
        return Err("Page exceeds 8 MiB".into());
    }
    let source = if let Some(id) = &draft.update_id {
        let source = store.source(id)?.ok_or("Source disappeared")?;
        let pdf_target = kind == "pdf"
            && (source.kind == "pdf"
                || source.fields.get("mime").and_then(Value::as_str) == Some("application/pdf"));
        if !pdf_target
            && !preview
                .matches
                .iter()
                .any(|m| m.certain && &m.source_id == id)
        {
            return Err(
                "The page no longer matches that source. Read it again before updating.".into(),
            );
        }
        source
    } else if preview.extracted.candidate.kind.as_deref() == Some("video") {
        store.import_media_video_url(
            url,
            preview
                .extracted
                .candidate
                .fields
                .get("title")
                .and_then(Value::as_str)
                .unwrap_or(url),
            json!({"kind":"browser-clip","url":url}),
        )?
    } else if kind == "page"
        && draft.full_text.is_some()
        && is_academic(draft.patch.get("itemType").and_then(Value::as_str).or_else(|| preview.extracted.candidate.fields.get("itemType").and_then(Value::as_str)))
    {
        // Its details now; its full text follows (a PDF, else this page), so saving is quick.
        let mut candidate = preview.extracted.candidate.clone();
        candidate.kind = None;
        let source = store
            .ingest(&crate::ingest::IngestRequest { candidate, origin: json!({"kind":"browser-clip","url":url}), ..Default::default() })?
            .source
            .ok_or("No saved source")?;
        if draft.full_text == Some(true) {
            store.set_html_hint(&source.id, html, Some(url))?;
        }
        source
    } else if matches!(kind, "page" | "selection") {
        store.import_web_html(url, html)?
    } else if kind == "pdf" {
        return Err("Upload this PDF through the browser before saving its metadata".into());
    } else {
        import()?
    };
    let empty = Candidate::default();
    apply(
        store,
        &source.id,
        if kind == "pdf" {
            &empty
        } else {
            &preview.extracted.candidate
        },
        draft,
        url,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn saves_a_real_snapshot_and_refuses_checks_and_unrelated_updates_before_mutation() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let html = "<meta name=citation_title content='Work'><main><p>Evidence</p><script>attack()</script></main>";
        let preview =
            super::super::preview::preview(&store, html, "https://e.org/work", false, |_| panic!())
                .unwrap();
        let result = clip(
            &store,
            &preview,
            html,
            "https://e.org/work",
            "page",
            &Draft::default(),
            || panic!("page does not fetch media"),
        )
        .unwrap();
        assert_eq!(result.source.kind, "web");
        let snapshot = std::fs::read_to_string(result.source.file_path().unwrap()).unwrap();
        assert!(snapshot.contains("Evidence"));
        assert!(!snapshot.contains("attack()"));
        let blocked = super::super::preview::preview(
            &store,
            "<title>Just a moment...</title>",
            "https://e.org/check",
            false,
            |_| panic!(),
        )
        .unwrap();
        assert!(
            clip(
                &store,
                &blocked,
                "",
                "https://e.org/check",
                "page",
                &Draft::default(),
                || panic!()
            )
            .is_err()
        );
        let unrelated = super::super::preview::preview(
            &store,
            "<title>Other work</title>",
            "https://other.test/",
            false,
            |_| panic!(),
        )
        .unwrap();
        assert!(
            clip(
                &store,
                &unrelated,
                "",
                "https://other.test/",
                "page",
                &Draft {
                    update_id: Some(result.id),
                    ..Default::default()
                },
                || panic!()
            )
            .is_err()
        );
        assert_eq!(store.summary().unwrap().0, 1);
    }
    #[test]
    fn edited_fields_tags_collection_and_note_use_existing_models() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let collection = store.create_collection("Papers", None, None).unwrap();
        let source = store
            .insert_source(
                serde_json::from_value(json!({"kind":"web","title":"Page","doi":"10.1234/work"}))
                    .unwrap(),
            )
            .unwrap();
        let candidate =
            serde_json::from_value(json!({"title":"Registry","doi":"10.1234/work","year":2024}))
                .unwrap();
        let draft = Draft {
            patch: json!({"title":"My title","edition":"2nd","place":"Berlin","institution":"ETH Zürich","genre":"PhD thesis","url":"https://e.org/work"}).as_object().unwrap().clone(),
            authors: Some(vec!["Jane Doe".into()]),
            tags: vec!["AI".into()],
            note: "Evidence to revisit".into(),
            collection_id: Some(collection.id.clone()),
            ..Default::default()
        };
        let saved = apply(&store, &source.id, &candidate, &draft, "https://e.org/work").unwrap();
        assert_eq!(saved.title, "My title");
        let stored = store.source(&source.id).unwrap().unwrap();
        let fields = serde_json::to_value(&stored).unwrap();
        for (key, value) in [("edition", "2nd"), ("place", "Berlin"), ("institution", "ETH Zürich"), ("genre", "PhD thesis")] {
            assert_eq!(fields[key], value, "{key}");
        }
        assert_eq!(
            store.notes(&source.id).unwrap()[0].body,
            "Evidence to revisit"
        );
        assert!(saved.source.tags.iter().any(|s| s == "AI"));
        assert!(saved.source.collections.contains(&collection.id));
        let repeated = apply(&store, &source.id, &candidate, &draft, "https://e.org/work").unwrap();
        assert_eq!(saved.note_id, repeated.note_id);
        assert_eq!(store.notes(&source.id).unwrap().len(), 1);
        assert!(store.source_origins(&source.id).unwrap().records.len() >= 2);
    }
    #[test]
    fn an_academic_page_with_full_text_capture_saves_its_details_and_keeps_the_page_waiting() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let html = "<meta name=citation_title content='Work'><meta name=citation_journal_title content='Journal'><meta name=citation_doi content=10.1234/work><main><p>Abstract only</p></main>";
        let preview = super::super::preview::preview(&store, html, "https://e.org/work", false, |_| panic!()).unwrap();
        assert!(is_academic(preview.extracted.candidate.fields.get("itemType").and_then(Value::as_str)));
        let draft: Draft = serde_json::from_value(json!({"fullText":true,"transcript":false})).unwrap();
        let saved = clip(&store, &preview, html, "https://e.org/work", "page", &draft, || panic!()).unwrap();
        assert!(saved.source.file_path().is_none(), "no page snapshot as its file");
        assert_eq!(store.html_hint(&saved.id).unwrap().unwrap().1.as_deref(), Some("https://e.org/work"));
        // Off: details only, nothing waiting. A news page keeps its snapshot either way.
        let other = "<meta name=citation_title content='Other'><meta name=citation_journal_title content='Journal'><meta name=citation_doi content=10.1234/other>";
        let preview = super::super::preview::preview(&store, other, "https://e.org/other", false, |_| panic!()).unwrap();
        let off: Draft = serde_json::from_value(json!({"fullText":false})).unwrap();
        let saved = clip(&store, &preview, other, "https://e.org/other", "page", &off, || panic!()).unwrap();
        assert!(saved.source.file_path().is_none() && store.html_hint(&saved.id).unwrap().is_none());
        let news = "<meta property=og:type content=article><meta property=og:title content='News'><article><p>Story</p></article>";
        let preview = super::super::preview::preview(&store, news, "https://news.test/story", false, |_| panic!()).unwrap();
        let saved = clip(&store, &preview, news, "https://news.test/story", "page", &draft, || panic!()).unwrap();
        assert!(saved.source.file_path().is_some());
    }
    #[test]
    fn section_version_and_editors_are_saved_and_other_creators_kept() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let source = store
            .insert_source(serde_json::from_value(json!({"kind":"web","title":"Chapter","creators":[{"family":"Doe","given":"Jane"},{"family":"Roe","role":"translator"}]})).unwrap())
            .unwrap();
        let draft: Draft = serde_json::from_value(json!({"patch":{"section":"Opinion","version":"2.1.0"},"editors":["Ann Smith","Lee, Bo"]})).unwrap();
        draft.validate(&store).unwrap();
        let saved = apply(&store, &source.id, &Candidate::default(), &draft, "https://e.org/c").unwrap();
        assert_eq!((saved.source.field("section"), saved.source.field("version")), (Some("Opinion"), Some("2.1.0")));
        let roles: Vec<(String, String)> = saved.source.creators.iter().map(|c| (c.family.clone().unwrap_or_default(), c.role.clone())).collect();
        assert_eq!(roles, [("Doe", "author"), ("Smith", "editor"), ("Lee", "editor"), ("Roe", "translator")].map(|(a, b)| (a.to_string(), b.to_string())));
        // Authors edited alone: the editors stay.
        let draft: Draft = serde_json::from_value(json!({"authors":["Max Mustermann"]})).unwrap();
        let saved = apply(&store, &source.id, &Candidate::default(), &draft, "https://e.org/c").unwrap();
        assert_eq!(saved.source.creators.iter().filter(|c| c.role == "editor").count(), 2);
        assert_eq!(saved.source.creators[0].family.as_deref(), Some("Mustermann"));
    }
    #[test]
    fn rejects_missing_targets_and_foreign_fields_before_writing() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let draft = Draft {
            collection_id: Some("missing".into()),
            ..Default::default()
        };
        assert!(draft.validate(&store).is_err());
        let draft = Draft {
            patch: json!({"filePath":"/private/data"})
                .as_object()
                .unwrap()
                .clone(),
            ..Default::default()
        };
        assert!(draft.validate(&store).is_err());
        let draft = Draft { patch: json!({"url":"javascript:alert(1)"}).as_object().unwrap().clone(), ..Default::default() };
        assert!(draft.validate(&store).is_err());
        assert_eq!(store.summary().unwrap().0, 0);
    }
}
