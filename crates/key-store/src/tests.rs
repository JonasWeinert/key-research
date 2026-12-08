use super::*;
use serde_json::json;

fn input(value: Json) -> SourceInput {
    serde_json::from_value(value).unwrap()
}

fn unit(index: usize) -> Vec<f32> {
    let mut v = vec![0.0; EMBEDDING_DIMENSIONS];
    v[index] = 1.0;
    v
}

#[test]
fn stores_bibliographic_fields_properties_and_collections() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let thesis = store.create_collection("Thesis", None, None).unwrap();
    let chapter = store.create_collection("Chapter 2", Some(&thesis.id), None).unwrap();
    let source = store
        .insert_source(input(json!({
            "kind": "pdf", "itemType": "article", "title": "Health versus income",
            "creators": [{"family": "Palma", "given": "Marco"}], "year": 2022, "doi": "10.1/abc",
            "containerTitle": "Social Science & Medicine", "tags": ["covid", "valuation", "Covid"],
            "properties": {"rating": 4}, "collections": [chapter.id]
        })))
        .unwrap();
    assert_eq!(source.title(), "Health versus income");
    assert_eq!(source.tags, vec!["covid", "valuation"]);
    assert_eq!(source.fields["year"], json!(2022));
    assert_eq!(source.properties["rating"], json!(4));

    // Parent collections include sub-collection items; text search covers creators.
    let page = store.list_sources(&ListQuery { collection_id: Some(thesis.id.clone()), ..Default::default() }).unwrap();
    assert_eq!(page.total, 1);
    let page = store.list_sources(&ListQuery { text: Some("palm soc".into()), ..Default::default() }).unwrap();
    assert_eq!(page.total, 1);

    let mut patch = Map::new();
    patch.insert("properties".into(), json!({"rating": null, "status": "read"}));
    patch.insert("starred".into(), json!(true));
    let updated = store.update_source(&source.id, &patch).unwrap();
    assert!(updated.starred);
    assert_eq!(updated.properties, json!({"status": "read"}).as_object().unwrap().clone());
    assert_eq!(store.list_sources(&ListQuery { scope: Some("starred".into()), ..Default::default() }).unwrap().total, 1);

    store.trash(&[source.id.clone()], true).unwrap();
    let page = store.list_sources(&ListQuery::default()).unwrap();
    assert_eq!((page.total, page.counts.trashed), (0, 1));
}

#[test]
fn quoted_phrases_rank_passages_that_have_them_as_written_first() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let unit_text = store.insert_source(input(json!({"kind": "pdf", "title": "Ward outcomes"}))).unwrap();
    let scattered = store.insert_source(input(json!({"kind": "pdf", "title": "Care homes"}))).unwrap();
    store
        .replace_chunks(&unit_text.id, &[ChunkInput { page: Some(1), text: "Patients in the intensive care unit were followed.".into(), embedding: Some(unit(0)), ..Default::default() }])
        .unwrap();
    store
        .replace_chunks(&scattered.id, &[ChunkInput { page: Some(1), text: "Intensive training helps every care home unit.".into(), embedding: Some(unit(1)), ..Default::default() }])
        .unwrap();
    // Unquoted, the query vector next to the scattered words wins; quoted, the passage with
    // the phrase comes first, and the other still follows.
    let loose = store.search(&SearchQuery { text: "intensive care unit".into(), ..Default::default() }, Some(&unit(1))).unwrap();
    assert_eq!(loose.hits[0].source_id, scattered.id);
    for vector in [None, Some(unit(1))] {
        let exact = store.search(&SearchQuery { text: "\"intensive care unit\"".into(), ..Default::default() }, vector.as_deref()).unwrap();
        assert_eq!(exact.hits.iter().map(|h| h.source_id.as_str()).collect::<Vec<_>>(), [unit_text.id.as_str(), scattered.id.as_str()]);
    }
    // Function words count inside quotes; an unclosed quote is plain words.
    assert_eq!(fts_phrases("\"time on the ground\" gait"), Some("\"time on the ground\"".into()));
    assert_eq!(fts_phrases("\"a\" and \"b c\""), Some("\"a\" AND \"b c\"".into()));
    assert_eq!(fts_phrases("open \"quote"), None);
}

#[test]
fn words_find_their_other_forms_in_the_passages_language() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let icu = store.insert_source(input(json!({"kind": "pdf", "title": "Intensive care outcomes"}))).unwrap();
    let falls = store.insert_source(input(json!({"kind": "pdf", "title": "Stürze im Pflegeheim", "language": "de"}))).unwrap();
    store
        .replace_chunks(&icu.id, &[ChunkInput { page: Some(1), text: "The prediction of mortality in an intensive care unit.".into(), ..Default::default() }])
        .unwrap();
    store
        .replace_chunks(&falls.id, &[ChunkInput { page: Some(1), text: "Die Bewohnerinnen der Pflegeheime stürzten häufiger.".into(), ..Default::default() }])
        .unwrap();
    // "predicting" meets "prediction"; the snippet marks the word as written.
    let found = store.search(&SearchQuery { text: "predicting deaths".into(), ..Default::default() }, None).unwrap();
    assert_eq!(found.hits[0].source_id, icu.id);
    assert!(found.hits[0].passages[0].snippet.contains("[[prediction]]"), "{}", found.hits[0].passages[0].snippet);
    // German forms meet under German stems ("Pflegeheim" and "Pflegeheime", "stürzten" and "stürzen").
    let found = store.search(&SearchQuery { text: "stürzen im Pflegeheim".into(), ..Default::default() }, None).unwrap();
    assert_eq!(found.hits[0].source_id, falls.id);
    assert!(!found.hits[0].passages.is_empty());

    // A library from before the stems finds them once they are filled in.
    store
        .plugin_tables(|db| db.execute_batch("DELETE FROM chunks_stem; DELETE FROM sources_stem; DELETE FROM meta WHERE key = 'stemIndex';").map_err(e))
        .unwrap();
    let before = store.search(&SearchQuery { text: "predicting".into(), ..Default::default() }, None).unwrap();
    assert!(before.hits.is_empty());
    while !store.backfill_stems(1).unwrap() {}
    assert!(store.backfill_stems(1).unwrap());
    let after = store.search(&SearchQuery { text: "predicting".into(), ..Default::default() }, None).unwrap();
    assert_eq!(after.hits[0].source_id, icu.id);
    // Removing passages removes their stems.
    store.replace_chunks(&icu.id, &[]).unwrap();
    assert!(store.search(&SearchQuery { text: "predicting".into(), ..Default::default() }, None).unwrap().hits.is_empty());
}

#[test]
fn hybrid_search_fuses_keyword_and_vector_passages() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let a = store.insert_source(input(json!({"kind": "pdf", "title": "Willingness to pay"}))).unwrap();
    let b = store.insert_source(input(json!({"kind": "pdf", "title": "Malaria nets"}))).unwrap();
    store
        .replace_chunks(&a.id, &[ChunkInput { page: Some(2), text: "People value income over health in some countries.".into(), embedding: Some(unit(0)), ..Default::default() }])
        .unwrap();
    store
        .replace_chunks(&b.id, &[ChunkInput { page: Some(0), text: "Bed nets reduce malaria transmission.".into(), embedding: Some(unit(1)), ..Default::default() }])
        .unwrap();

    let keyword = store.search(&SearchQuery { text: "income".into(), ..Default::default() }, None).unwrap();
    assert_eq!(keyword.hits[0].source_id, a.id);
    assert!(keyword.hits[0].passages[0].snippet.contains("[[income]]"));

    // A query vector near document b finds it with no shared words.
    let semantic = store
        .search(&SearchQuery { text: "mosquito".into(), ..Default::default() }, Some(&unit(1)))
        .unwrap();
    assert_eq!(semantic.hits[0].source_id, b.id);
    assert_eq!(semantic.hits[0].passages[0].page, Some(0));

    let passage_id: i64 = keyword.hits[0].passages[0].id.parse().unwrap();
    assert_eq!(store.passage(passage_id).unwrap().unwrap().page, 2);

    // Re-indexing replaces chunks and their vectors.
    store.replace_chunks(&a.id, &[]).unwrap();
    assert_eq!(store.vector_count().unwrap(), 1);
}

#[test]
fn reimports_by_origin_key_without_duplicating() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let first = store
        .insert_sources(vec![input(json!({"kind": "reference", "title": "A", "origin": "zotero", "originKey": "K1"}))])
        .unwrap();
    let second = store
        .insert_sources(vec![input(json!({"kind": "reference", "title": "A (edited)", "origin": "zotero", "originKey": "K1"}))])
        .unwrap();
    assert_eq!(first, second);
    assert_eq!(store.source(&first[0]).unwrap().unwrap().title(), "A (edited)");
    let note = store.save_note(None, Some(&first[0]), "Reading note", "Key argument about trade-offs", Some("N1")).unwrap();
    assert_eq!(store.save_note(None, Some(&first[0]), "Reading note", "Edited", Some("N1")).unwrap().id, note.id);
    assert_eq!(store.list_sources(&ListQuery { text: Some("edited".into()), ..Default::default() }).unwrap().total, 1);
    let facets = store.facets(&ListQuery::default()).unwrap();
    assert_eq!(facets.kinds[0].value, "reference");
}

#[test]
fn property_definitions_rename_and_proposals() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    store.save_property_definition("Status", &json!({"type": "select", "options": ["To read", "Read"]})).unwrap();
    let source = store.insert_source(input(json!({"kind": "pdf", "title": "A", "properties": {"Status": "Read"}}))).unwrap();
    assert_eq!(store.property_definitions().unwrap()[0]["options"][1], "Read");
    store.rename_property("Status", "Reading status").unwrap();
    let renamed = store.source(&source.id).unwrap().unwrap();
    assert_eq!(renamed.properties["Reading status"], "Read");
    assert!(!renamed.properties.contains_key("Status"));
    // Proposals only land if the value is unchanged since they were generated.
    assert!(store.apply_property_proposal(&source.id, "Reading status", &json!("To read"), &Json::Null, &json!({})).is_err());
    store.apply_property_proposal(&source.id, "Reading status", &json!("To read"), &json!("Read"), &json!({"model": "m"})).unwrap();
    assert_eq!(store.property_provenance(&source.id).unwrap()["Reading status"]["model"], "m");
    assert_eq!(store.delete_property("Reading status", true).unwrap(), 1);
    assert!(store.source(&source.id).unwrap().unwrap().properties.is_empty());
}

#[test]
fn search_reports_matching_fields_and_follows_typing() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let source = store
        .insert_source(input(json!({
            "kind": "reference", "title": "Health versus income",
            "creators": [{"family": "Ozdemir"}, {"family": "Palma", "given": "Marco"}],
            "abstract": "Public efforts to battle COVID-19 trade health against income."
        })))
        .unwrap();
    store
        .replace_chunks(&source.id, &[ChunkInput { text: "Public efforts to battle COVID-19 trade health against income.".into(), ..Default::default() }])
        .unwrap();

    // Two letters already find the second author, and say where the match is.
    let typing = store.search(&SearchQuery { text: "pa".into(), ..Default::default() }, None).unwrap();
    let hit = &typing.hits[0];
    assert_eq!(hit.source.as_ref().unwrap().id, source.id);
    assert_eq!(hit.fields[0].field, "creators");
    assert!(hit.fields[0].snippet.contains("[[Palma]]"));

    // An abstract match is reported once, as the field, not again as a passage.
    let result = store.search(&SearchQuery { text: "battle".into(), ..Default::default() }, None).unwrap();
    assert!(result.hits[0].fields.iter().any(|f| f.field == "abstract" && f.snippet.contains("[[battle]]")));
    assert!(result.hits[0].passages.is_empty());
}

/// A source added a moment ago (by DOI: metadata and an abstract, no embeddings yet) must be
/// found by hybrid search, above sources whose embedded passages match its words and meaning.
#[test]
fn hybrid_search_finds_a_new_unembedded_source_by_its_exact_title() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    for i in 0..30 {
        let other = store
            .insert_source(input(json!({"kind": "pdf", "title": format!("Scientific programming study {i}"), "abstract": "Array programming in Python"})))
            .unwrap();
        let chunks: Vec<ChunkInput> = (0..6)
            .map(|p| ChunkInput { page: Some(p), text: format!("Array programming with NumPy and Python arrays, part {p}."), embedding: Some(unit(1)), ..Default::default() })
            .collect();
        store.replace_chunks(&other.id, &chunks).unwrap();
    }
    let numpy = store
        .insert_source(input(json!({"kind": "reference", "title": "Array programming with NumPy", "abstract": "Array programming provides a powerful syntax for NumPy users."})))
        .unwrap();
    store
        .replace_chunks(&numpy.id, &[ChunkInput { text: "Array programming provides a powerful syntax for NumPy users.".into(), embedding: None, ..Default::default() }])
        .unwrap();

    for text in ["Array programming with NumPy", "array programming with numpy", "Array programming"] {
        let query = SearchQuery { text: text.into(), filter: ListQuery { limit: Some(10), ..Default::default() }, ..Default::default() };
        let hybrid = store.search(&query, Some(&unit(1))).unwrap();
        assert!(hybrid.semantic);
        assert_eq!(hybrid.hits[0].source_id, numpy.id, "{text}: {:?}", hybrid.hits.iter().map(|h| &h.title).collect::<Vec<_>>());
        let keyword = store.search(&SearchQuery { mode: Some("keyword".into()), ..query }, None).unwrap();
        assert_eq!(keyword.hits[0].source_id, numpy.id, "{text}");
    }

    // With no passage at all (metadata only), the exact title still comes first.
    store.replace_chunks(&numpy.id, &[]).unwrap();
    let query = SearchQuery { text: "Array programming with NumPy".into(), filter: ListQuery { limit: Some(10), ..Default::default() }, ..Default::default() };
    assert_eq!(store.search(&query, Some(&unit(1))).unwrap().hits[0].source_id, numpy.id);
}

#[test]
fn title_closeness_tiers() {
    use crate::search::tests_support::{closeness, normalized};
    assert_eq!(closeness(&normalized("Array programming with NumPy"), &normalized("Array Programming with NumPy.")), 1.0);
    assert_eq!(closeness(&normalized("attention is all you need"), &normalized("Attention Is All You Need: a study")), 0.5);
    assert_eq!(closeness(&normalized("all you need"), &normalized("Attention Is All You Need")), 0.25);
    assert_eq!(closeness(&normalized("numpy"), &normalized("NumPy arrays")), 0.0);
    assert_eq!(closeness(&normalized("array prog"), &normalized("Array programming")), 0.0);
}

#[test]
fn hybrid_search_works_with_filters() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let thesis = store.create_collection("Thesis", None, None).unwrap();
    let a = store.insert_source(input(json!({"kind": "pdf", "title": "Nets", "tags": ["malaria"], "collections": [thesis.id]}))).unwrap();
    store
        .replace_chunks(&a.id, &[ChunkInput { page: Some(0), text: "Bed nets reduce malaria.".into(), embedding: Some(unit(1)), ..Default::default() }])
        .unwrap();
    // Each filter adds a bound value next to the query vector and keyword parameters.
    for filter in [
        json!({"text": "malaria", "collectionId": thesis.id}),
        json!({"text": "malaria", "kind": "pdf", "tag": "malaria"}),
        json!({"text": "mosquito", "collectionId": thesis.id, "scope": "starred"}),
    ] {
        let query: SearchQuery = serde_json::from_value(filter.clone()).unwrap();
        let result = store.search(&query, Some(&unit(1))).unwrap_or_else(|e| panic!("{filter}: {e}"));
        assert_eq!(result.hits.len(), usize::from(filter["scope"].is_null()), "{filter}");
    }
}

#[test]
fn search_filters_past_a_window_of_better_matches_outside_the_scope() {
    // More strong matches than the keyword lists look at first (1,200) are in the trash; the
    // weaker ones in the library must still be found, with marked snippets made for them.
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let trashed = store.insert_source(input(json!({"kind": "pdf", "title": "Old copy"}))).unwrap();
    let passages: Vec<ChunkInput> =
        (0..1300).map(|i| ChunkInput { page: Some(i), text: format!("glacier glacier moraine {i}"), ..Default::default() }).collect();
    store.replace_chunks(&trashed.id, &passages).unwrap();
    store.trash(std::slice::from_ref(&trashed.id), true).unwrap();
    let kept = store.insert_source(input(json!({"kind": "pdf", "title": "Field notes"}))).unwrap();
    let text = "Notes from a long walk past a single glacier on a wet day, with much else besides in them.";
    store.replace_chunks(&kept.id, &[ChunkInput { page: Some(3), text: text.into(), ..Default::default() }]).unwrap();

    for query in ["glacier", "glaciers", "\"single glacier\""] {
        let found = store.search(&SearchQuery { text: query.into(), mode: Some("keyword".into()), ..Default::default() }, None).unwrap();
        assert_eq!(found.hits.len(), 1, "{query}");
        assert_eq!(found.hits[0].source_id, kept.id, "{query}");
        assert!(found.hits[0].passages[0].snippet.contains("glacier]]"), "{query}: {}", found.hits[0].passages[0].snippet);
    }
    // In the trash it is the other way round, and the window alone has enough.
    let trash = store
        .search(&serde_json::from_value(json!({"text": "glacier", "mode": "keyword", "scope": "trashed"})).unwrap(), None)
        .unwrap();
    assert_eq!(trash.hits.len(), 1);
    assert_eq!(trash.hits[0].source_id, trashed.id);
    assert_eq!(trash.hits[0].passages.len(), 3);
}

#[test]
fn status_counts_are_kept_until_the_database_changes() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let whole = ListQuery { limit: Some(0), ..Default::default() };
    assert_eq!(store.list_sources(&whole).unwrap().counts.all, 0);
    assert_eq!(store.vector_count().unwrap(), 0);
    let a = store.insert_source(input(json!({"kind": "pdf", "title": "Nets"}))).unwrap();
    assert_eq!(store.list_sources(&whole).unwrap().counts.all, 1);
    store.replace_chunks(&a.id, &[ChunkInput { text: "Bed nets.".into(), embedding: Some(unit(1)), ..Default::default() }]).unwrap();
    assert_eq!(store.vector_count().unwrap(), 1);
    // A write from another connection (another process) counts too.
    let other = rusqlite::Connection::open(dir.path().join("key.db")).unwrap();
    other.execute("UPDATE chunks SET embedded = 0", []).unwrap();
    assert_eq!(store.vector_count().unwrap(), 0);
    store.trash(std::slice::from_ref(&a.id), true).unwrap();
    let counts = store.list_sources(&whole).unwrap().counts;
    assert_eq!((counts.all, counts.trashed), (0, 1));
    // A narrowed list counts its own sources, never the kept whole-library answer.
    assert_eq!(store.list_sources(&ListQuery { limit: Some(0), kind: Some("note".into()), ..Default::default() }).unwrap().counts.trashed, 0);
}

#[test]
fn status_counts_follow_only_the_changes_they_count() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let whole = ListQuery { limit: Some(0), ..Default::default() };
    let counts = || store.list_sources(&whole).unwrap().counts;
    let a = store.insert_source(input(json!({"kind": "pdf", "title": "Nets"}))).unwrap();
    assert_eq!((counts().all, counts().unfiled, counts().starred), (1, 1, 0));
    let other = rusqlite::Connection::open(dir.path().join("key.db")).unwrap();
    crate::find::register_database_subject_titles(&other).unwrap();
    crate::duplicates::register(&other).unwrap();
    crate::formula::register(&other).unwrap();
    // Counted values written straight to the table, past the store, are logged and counted.
    other.execute("UPDATE sources SET starred = 1", []).unwrap();
    assert_eq!(counts().starred, 1);
    // Changes nothing counts keep the answer: shown by a counted change logged under another
    // kind, which the kept answer then misses.
    other.execute("UPDATE sources SET doi = '10.1/x', title = 'Bed nets'", []).unwrap();
    let seq: i64 = other.query_row("SELECT seq FROM sqlite_sequence WHERE name = 'source_input_changes'", [], |r| r.get(0)).unwrap();
    other.execute("UPDATE sources SET starred = 0", []).unwrap();
    other.execute("UPDATE source_input_changes SET kind = 'title' WHERE seq > ?1", [seq]).unwrap();
    assert_eq!(counts().starred, 1);
    // A gap in the log (pruned rows) reads them again.
    other.execute("INSERT INTO source_input_changes(source_id, kind) VALUES ('x', 'title')", []).unwrap();
    other.execute("DELETE FROM source_input_changes WHERE seq > ?1", [seq]).unwrap();
    assert_eq!(counts().starred, 0);
    // Filing, and a collection removed with its members filed in it.
    let collection = store.create_collection("Malaria", None, None).unwrap();
    store.set_membership(&collection.id, std::slice::from_ref(&a.id), true).unwrap();
    assert_eq!(counts().unfiled, 0);
    store.delete_collection(&collection.id).unwrap();
    assert_eq!(counts().unfiled, 1);
    store.trash(std::slice::from_ref(&a.id), true).unwrap();
    assert_eq!((counts().all, counts().trashed), (0, 1));
}

#[test]
fn standalone_and_source_notes_stay_searchable() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let source = store.insert_source(input(json!({"kind": "reference", "title": "Nets"}))).unwrap();
    let attached = store.save_note(None, Some(&source.id), "", "Mosquito density fell", None).unwrap();
    let standalone = store.save_note(None, None, "Ideas", "# Chapter plan", None).unwrap();
    assert_eq!(store.standalone_notes().unwrap().iter().map(|n| n.id.clone()).collect::<Vec<_>>(), vec![standalone.id.clone()]);
    assert_eq!(store.note(&standalone.id).unwrap().unwrap().title, "Ideas");

    // Editing from a note tab passes no source; the note keeps it and stays searchable.
    let edited = store.save_note(Some(&attached.id), None, "", "Larval habitats shrank", None).unwrap();
    assert_eq!(edited.source_id.as_deref(), Some(source.id.as_str()));
    let find = |text: &str| store.list_sources(&ListQuery { text: Some(text.into()), ..Default::default() }).unwrap().total;
    assert_eq!((find("larval"), find("mosquito")), (1, 0));
    store.delete_note(&attached.id).unwrap();
    assert_eq!(find("larval"), 0);
}

#[test]
fn summary_counts_live_sources_and_every_note() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    assert_eq!(store.summary().unwrap(), (0, 0));
    let source = store.insert_source(input(json!({"kind": "reference", "title": "Nets"}))).unwrap();
    store.insert_source(input(json!({"kind": "reference", "title": "Bed nets"}))).unwrap();
    store.save_note(None, Some(&source.id), "", "Attached", None).unwrap();
    store.save_note(None, None, "Ideas", "Standalone", None).unwrap();
    assert_eq!(store.summary().unwrap(), (2, 2));
}

#[test]
fn note_passages_keep_unchanged_vectors_and_show_in_search() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let source = store.insert_source(input(json!({"kind": "reference", "title": "Nets"}))).unwrap();
    let chunk = |text: &str| ChunkInput { text: text.into(), kind: Some("paragraph".into()), ..Default::default() };
    let attached = store.save_note(None, Some(&source.id), "", "…", None).unwrap();
    let standalone = store.save_note(None, None, "Ideas", "…", None).unwrap();
    assert_eq!(store.stale_notes(10).unwrap().len(), 2);
    store.replace_note_chunks(&attached.id, attached.updated_at, &[chunk("Larval habitats shrank near rivers."), chunk("Bed nets cut transmission.")]).unwrap();
    store.replace_note_chunks(&standalone.id, standalone.updated_at, &[chunk("Chapter plan for malaria work.")]).unwrap();
    assert!(store.stale_notes(10).unwrap().is_empty());
    // An outdated version never overwrites newer passages.
    store.replace_note_chunks(&standalone.id, standalone.updated_at - 1, &[chunk("Old text.")]).unwrap();

    // Vectors wait until a note has been left alone; then each passage gets its note's title, or its source's.
    assert!(store.chunks_without_vectors(10).unwrap().is_empty());
    let settle = |store: &Store| store.db().unwrap().execute("UPDATE notes SET updated_at = updated_at - 60000, indexed_at = indexed_at - 60000", []).unwrap();
    settle(&store);
    let waiting = store.chunks_without_vectors(10).unwrap();
    let titles: Vec<(&str, &str)> = waiting.iter().map(|(_, title, text)| (title.as_str(), text.as_str())).collect();
    assert_eq!(titles, vec![("Nets", "Larval habitats shrank near rivers."), ("Nets", "Bed nets cut transmission."), ("Ideas", "Chapter plan for malaria work.")]);
    // The vector lane reads on past the batch it took last, in passage order.
    let after = store.chunks_without_vectors_after(waiting[0].0, 10).unwrap();
    assert_eq!(after.iter().map(|(id, _, _)| *id).collect::<Vec<_>>(), waiting[1..].iter().map(|(id, _, _)| *id).collect::<Vec<_>>());
    assert!(store.chunks_without_vectors_after(waiting[2].0, 10).unwrap().is_empty());
    store.set_chunk_vectors(&waiting.iter().enumerate().map(|(i, (id, _, _))| (*id, unit(i))).collect::<Vec<_>>()).unwrap();

    // An edit re-embeds only the passage that changed.
    let edited = store.save_note(Some(&attached.id), None, "", "…", None).unwrap();
    store.replace_note_chunks(&edited.id, edited.updated_at, &[chunk("Larval habitats shrank near rivers."), chunk("Bed nets cut transmission sharply.")]).unwrap();
    settle(&store);
    let waiting = store.chunks_without_vectors(10).unwrap();
    assert_eq!(waiting.iter().map(|(_, _, text)| text.as_str()).collect::<Vec<_>>(), vec!["Bed nets cut transmission sharply."]);
    assert_eq!(store.vector_count().unwrap(), 2);

    // A source's note passages show under the source; standalone notes beside the sources.
    let search = |text: &str, filter: ListQuery| store.search(&SearchQuery { text: text.into(), filter, ..Default::default() }, None).unwrap();
    let found = search("larval", ListQuery::default());
    assert_eq!(found.hits[0].source_id, source.id);
    assert_eq!(found.hits[0].passages[0].note_id.as_deref(), Some(attached.id.as_str()));
    assert!(found.hits[0].fields.iter().all(|f| f.field != "notes"));
    let found = search("malaria", ListQuery::default());
    assert_eq!((found.notes[0].note_id.as_str(), found.notes[0].title.as_str()), (standalone.id.as_str(), "Ideas"));
    assert!(search("malaria", ListQuery { kind: Some("pdf".into()), ..Default::default() }).notes.is_empty());

    // Deleting a note takes its passages and vectors with it.
    store.delete_note(&attached.id).unwrap();
    assert!(search("larval", ListQuery::default()).hits.is_empty());
    assert_eq!(store.vector_count().unwrap(), 1);
    assert_eq!(store.db().unwrap().query_row("SELECT count(*) FROM chunk_vectors", [], |r| r.get::<_, i64>(0)).unwrap(), 1);
}

#[test]
fn suggestions_become_filters_that_narrow_lists_and_search() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let thesis = store.create_collection("Thesis chapters", None, None).unwrap();
    let a = store
        .insert_source(input(json!({
            "kind": "pdf", "title": "Health versus income", "year": 2022, "containerTitle": "PLoS ONE",
            "creators": [{"given": "Mohamed", "family": "Ali"}, {"given": "Marco", "family": "Palma"}],
            "tags": ["covid"], "properties": {"Status": "To read"}, "collections": [thesis.id]
        })))
        .unwrap();
    let b = store
        .insert_source(input(json!({
            "kind": "reference", "title": "Malaria nets", "year": 2019, "containerTitle": "The Lancet",
            "creators": [{"given": "Sara", "family": "Mohamedi"}], "tags": ["malaria"]
        })))
        .unwrap();
    store.replace_chunks(&b.id, &[ChunkInput { page: Some(0), text: "Bed nets reduce transmission.".into(), ..Default::default() }]).unwrap();
    store.save_property_definition("Status", &json!({"type": "select", "options": ["To read", "Read"]})).unwrap();

    // Word starts match: "moh" finds both names, the exact first-word match first.
    let people: Vec<_> = store
        .suggest("moh", &ListQuery::default(), 6)
        .unwrap()
        .into_iter()
        .filter(|s| s.filter.field == "creator")
        .map(|s| (s.label, s.count))
        .collect();
    assert_eq!(people, vec![("Mohamed Ali".to_string(), 1), ("Sara Mohamedi".to_string(), 1)]);
    // A later word in a name ("Ali"), a journal, a tag, a collection, a property value and a year.
    let labels = |text: &str| store.suggest(text, &ListQuery::default(), 6).unwrap().into_iter().map(|s| (s.filter.field, s.label)).collect::<Vec<_>>();
    assert!(labels("ali").contains(&("creator".into(), "Mohamed Ali".into())));
    assert!(labels("lan").contains(&("container".into(), "The Lancet".into())));
    assert!(labels("mal").contains(&("tag".into(), "malaria".into())));
    assert!(labels("chap").contains(&("collection".into(), "Thesis chapters".into())));
    assert!(labels("to r").contains(&("property".into(), "To read".into())));
    assert_eq!(labels("2019"), vec![("year".to_string(), "2019".to_string())]);
    assert!(labels("m").is_empty(), "one letter suggests nothing");

    // Each filter narrows the list; several must all match; search respects them too.
    let count = |filters: Vec<Filter>| store.list_sources(&ListQuery { filters, ..Default::default() }).unwrap().total;
    let f = |field: &str, op: &str, value: &str| Filter { field: field.into(), op: Some(op.into()), value: value.into(), key: None, ..Default::default() };
    assert_eq!(count(vec![f("creator", "is", "mohamed ali")]), 1);
    assert_eq!(count(vec![f("creator", "contains", "moham")]), 2);
    assert_eq!(count(vec![f("container", "contains", "lancet")]), 1);
    assert_eq!(count(vec![f("tag", "is", "COVID")]), 1);
    assert_eq!(count(vec![f("collection", "is", &thesis.id)]), 1);
    assert_eq!(count(vec![f("year", "is", "2019")]), 1);
    assert_eq!(count(vec![f("fulltext", "contains", "transmission")]), 1);
    assert_eq!(count(vec![Filter { field: "property".into(), op: Some("is".into()), value: "to read".into(), key: Some("Status".into()), ..Default::default() }]), 1);
    assert_eq!(count(vec![f("creator", "contains", "moham"), f("year", "is", "2022")]), 1);
    let found = store
        .search(&SearchQuery { text: "nets".into(), filter: ListQuery { filters: vec![f("year", "is", "2022")], ..Default::default() }, ..Default::default() }, Some(&unit(0)))
        .unwrap();
    assert!(found.hits.iter().all(|h| h.source_id == a.id));
    // Suggestion counts follow the current view.
    let in_view = store.suggest("moh", &ListQuery { filters: vec![f("year", "is", "2019")], ..Default::default() }, 6).unwrap();
    assert_eq!(in_view.iter().filter(|s| s.filter.field == "creator").map(|s| s.label.as_str()).collect::<Vec<_>>(), vec!["Sara Mohamedi"]);
}

#[test]
fn analysis_keeps_references_with_their_place_and_links_cited_works() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let citing = store.insert_source(input(json!({"kind": "pdf", "title": "Health versus income", "filePath": "/tmp/a.pdf"}))).unwrap();
    let cited = store.insert_source(input(json!({"kind": "pdf", "title": "Income and health over the life course", "doi": "10.1/Cited"}))).unwrap();
    store
        .replace_chunks(&citing.id, &[ChunkInput { page: Some(2), text: "Health and income".into(), kind: Some("paragraph".into()), section: Some("1 Introduction".into()), ..Default::default() }])
        .unwrap();
    store.set_analysis(&citing.id, "layout-onnx", Some("# Health versus income\n\nHealth and income"), true).unwrap();
    assert_eq!(store.next_reference_job(&[], 0).unwrap(), Some(citing.id.clone()));
    store
        .replace_references(
            &citing.id,
            &[
                ReferenceInput { number: Some(1), page: Some(9), rects: vec![[1, 2, 3, 4]], text: "Someone (2020) Income and health.".into(), metadata: None },
                ReferenceInput { number: Some(2), page: Some(9), rects: vec![], text: "Nobody (2019) Unknown.".into(), metadata: None },
            ],
        )
        .unwrap();
    let matched = store.resolve_reference(&citing.id, 0, Some(&json!({"title": "Something else", "doi": "10.1/cited"})), None).unwrap();
    assert_eq!(matched.as_deref(), Some(cited.id.as_str()), "matched by DOI, case-insensitively");
    store.resolve_reference(&citing.id, 1, None, Some("Not found")).unwrap();
    store.set_references_status(&citing.id, "done", None, 2, 2).unwrap();

    let analysis = store.analysis(&citing.id).unwrap().unwrap();
    assert_eq!((analysis.engine.as_str(), analysis.references_status.as_str(), analysis.references_matched), ("layout-onnx", "done", 1));
    assert!(analysis.has_markdown);
    let references = store.references(&citing.id).unwrap();
    assert_eq!(references[0].rects, vec![[1, 2, 3, 4]]);
    assert_eq!(references[1].error.as_deref(), Some("Not found"));
    assert_eq!(store.next_reference_job(&[], 0).unwrap(), None);
    assert_eq!(store.outdated_analyses("layout-onnx").unwrap(), 0, "a PDF without a file is not counted");

    // In-text citations are found with the references; a newer analyser finds them again.
    assert_eq!(store.next_reference_job(&[], 1).unwrap(), Some(citing.id.clone()), "no citations stored yet");
    store
        .replace_citations(
            &citing.id,
            1,
            true,
            Some(&json!({"bracketCitations": 1})),
            &[CitationInput { page: 2, start: 10, end: 14, rect: [5, 6, 7, 8], text: "[1, 2]".into(), numbers: vec![1, 2] }],
        )
        .unwrap();
    assert_eq!(store.next_reference_job(&[], 1).unwrap(), None);
    assert_eq!(store.next_reference_job(&[], 2).unwrap(), Some(citing.id.clone()));
    let citations = store.citations(&citing.id).unwrap();
    assert_eq!((citations[0].text.as_str(), citations[0].numbers.clone(), citations[0].rect), ("[1, 2]", vec![1, 2], [5, 6, 7, 8]));
    let analysis = store.analysis(&citing.id).unwrap().unwrap();
    assert_eq!((analysis.citations_version, analysis.scientific), (Some(1), Some(true)));

    // Running it again starts from scratch.
    store.reanalyze(&citing.id).unwrap();
    assert!(store.analysis(&citing.id).unwrap().is_none());
    assert!(store.references(&citing.id).unwrap().is_empty());
    assert!(store.citations(&citing.id).unwrap().is_empty());
    assert_eq!(store.source(&citing.id).unwrap().unwrap().index_status, "pending");
    assert_eq!(store.outdated_analyses("layout-onnx").unwrap(), 1);
}

#[test]
fn finds_imported_sources_and_notes_by_origin_and_moves_notes() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let ids = store
        .insert_sources(vec![
            input(json!({"kind": "reference", "title": "One", "origin": "zotero", "originKey": "AAAA1111"})),
            input(json!({"kind": "reference", "title": "Two", "origin": "zotero", "originKey": "BBBB2222"})),
            input(json!({"kind": "reference", "title": "Mine"})),
        ])
        .unwrap();
    let index = store.origin_index("zotero").unwrap();
    assert_eq!(index.len(), 2);
    assert_eq!(index["AAAA1111"].0, ids[0]);

    let note = store.save_note(None, Some(&ids[0]), "", "Walked **far**", Some("zotero:NOTE0001")).unwrap();
    assert_eq!(store.note_by_origin("zotero:NOTE0001").unwrap().unwrap().id, note.id);
    assert!(store.note_by_origin("zotero:NOPE").unwrap().is_none());
    store.set_note_source(&note.id, Some(&ids[1])).unwrap();
    assert!(store.notes(&ids[0]).unwrap().is_empty());
    assert_eq!(store.notes(&ids[1]).unwrap()[0].body, "Walked **far**");
    // Note text is searchable under the source it moved to.
    let page = store.list_sources(&ListQuery { text: Some("walked".into()), ..Default::default() }).unwrap();
    assert_eq!(page.items.iter().map(|s| s.id.clone()).collect::<Vec<_>>(), vec![ids[1].clone()]);
    store.set_note_source(&note.id, None).unwrap();
    assert_eq!(store.standalone_notes().unwrap().len(), 1);
}

#[test]
fn sorts_by_several_levels_and_reorders_nested_collections() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    for (title, year) in [("Beta", 2020), ("Alpha", 2020), ("Gamma", 2019)] {
        store.insert_source(input(json!({"kind": "reference", "title": title, "year": year}))).unwrap();
    }
    let page = store
        .list_sources(&ListQuery {
            sorts: vec![SortKey { field: "year".into(), descending: true }, SortKey { field: "title".into(), descending: false }],
            ..Default::default()
        })
        .unwrap();
    let titles: Vec<_> = page.items.iter().map(|s| s.title().to_string()).collect();
    assert_eq!(titles, ["Alpha", "Beta", "Gamma"]);
    for (title, rank) in [("Alpha", 2), ("Gamma", 1)] {
        let id = page.items.iter().find(|s| s.title() == title).unwrap().id.clone();
        store.update_source(&id, json!({"properties": {"Rank": rank}}).as_object().unwrap()).unwrap();
    }
    let page = store
        .list_sources(&ListQuery { sorts: vec![SortKey { field: "property:Rank".into(), descending: false }], ..Default::default() })
        .unwrap();
    let titles: Vec<_> = page.items.iter().map(|s| s.title().to_string()).collect();
    assert_eq!(titles, ["Gamma", "Alpha", "Beta"]);

    let a = store.create_collection("A", None, None).unwrap();
    let b = store.create_collection("B", None, None).unwrap();
    let c = store.create_collection("C", Some(&a.id), None).unwrap();
    // A collection cannot move into its own descendant.
    assert!(store.update_collection(&a.id, None, Some(Some(&c.id))).is_err());
    store.reorder_collections(None, &[b.id.clone(), c.id.clone()]).unwrap();
    let all = store.collections().unwrap();
    let top: Vec<_> = all.iter().filter(|x| x.parent_id.is_none()).map(|x| x.name.as_str()).collect();
    assert_eq!(top, ["B", "C", "A"]);
}

fn link(from: ItemRef, to: ItemRef, label: &str) -> LinkInput {
    LinkInput { from, to, label: Some(label.into()), context: Some(format!("about {label}")) }
}

#[test]
fn backlinks_follow_renames_and_survive_deletes_as_broken() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let paper = store.insert_source(input(json!({"kind": "pdf", "title": "Health versus income"}))).unwrap();
    let plan = store.save_note(None, None, "Plan", "", None).unwrap();
    let draft = store.save_note(None, None, "", "Draft first line\n\nmore", None).unwrap();
    store.apply_annotations(&paper.id, &[json!({"id": "h1", "text": "Income  and health", "color": "green", "anchor": {"pages": [{"page": 3}]}})], &[]).unwrap();
    let from = ItemRef::new("note", &draft.id, None);
    store
        .replace_note_links(
            &draft.id,
            draft.updated_at,
            &[
                link(from.clone(), ItemRef::new("source", &paper.id, None), "Palma"),
                link(from.clone(), ItemRef::new("source", &paper.id, Some("highlight:h1")), "quote"),
                link(from.clone(), ItemRef::new("note", &plan.id, None), "the plan"),
            ],
        )
        .unwrap();

    let links = store.item_links("note", &plan.id).unwrap();
    assert_eq!(links.backlinks.len(), 1);
    assert_eq!(links.backlinks[0].from.title, "Draft first line");
    assert_eq!(links.backlinks[0].context.as_deref(), Some("about the plan"));
    let out = store.item_links("note", &draft.id).unwrap().outgoing;
    assert_eq!(out.iter().map(|l| l.to.title.as_str()).collect::<Vec<_>>(), vec!["Health versus income", "Health versus income", "Plan"]);
    assert_eq!(out[1].to.anchor_label.as_deref(), Some("Income and health"));
    assert!(out.iter().all(|l| !l.broken));

    // Renames show at once: titles are read by id.
    store.save_note(Some(&plan.id), None, "Research plan", "", None).unwrap();
    let mut patch = Map::new();
    patch.insert("title".into(), json!("Health vs income"));
    store.update_source(&paper.id, &patch).unwrap();
    let out = store.item_links("note", &draft.id).unwrap().outgoing;
    assert_eq!(out[0].to.title, "Health vs income");
    assert_eq!(out[2].to.title, "Research plan");

    // A deleted highlight breaks the link to it; bringing it back mends it.
    store.apply_annotations(&paper.id, &[], &["h1".into()]).unwrap();
    assert!(store.item_links("note", &draft.id).unwrap().outgoing[1].broken);
    store.apply_annotations(&paper.id, &[json!({"id": "h1", "text": "Income and health"})], &[]).unwrap();
    assert!(!store.item_links("note", &draft.id).unwrap().outgoing[1].broken);

    // Deleting the target keeps the link, broken, under the label it was written with.
    store.delete_note(&plan.id).unwrap();
    let out = store.item_links("note", &draft.id).unwrap().outgoing;
    assert!(out[2].broken && !out[2].to.exists);
    assert_eq!(out[2].to.title, "the plan");

    // Deleting the linking note removes what it wrote.
    assert_eq!(store.item_links("source", &paper.id).unwrap().backlinks.len(), 2);
    store.delete_note(&draft.id).unwrap();
    assert!(store.item_links("source", &paper.id).unwrap().backlinks.is_empty());
}

#[test]
fn a_newer_save_wins_and_a_sources_own_notes_are_not_backlinks() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let paper = store.insert_source(input(json!({"kind": "pdf", "title": "Paper"}))).unwrap();
    let own = store.save_note(None, Some(&paper.id), "", "quote", None).unwrap();
    let to_paper = |note: &str| vec![link(ItemRef::new("note", note, None), ItemRef::new("source", &paper.id, Some("page:2")), "p")];
    store.replace_note_links(&own.id, own.updated_at, &to_paper(&own.id)).unwrap();
    assert!(store.item_links("source", &paper.id).unwrap().backlinks.is_empty());
    assert_eq!(store.item_links("note", &own.id).unwrap().outgoing[0].to.anchor_label.as_deref(), Some("p. 3"));
    // A stale version (saved before the current one) writes nothing.
    store.replace_note_links(&own.id, own.updated_at - 1, &[]).unwrap();
    assert_eq!(store.item_links("note", &own.id).unwrap().outgoing.len(), 1);

    // Deleting the source takes its notes and their links with it; links to it break.
    let other = store.save_note(None, None, "Other", "", None).unwrap();
    store.replace_note_links(&other.id, other.updated_at, &to_paper(&other.id)).unwrap();
    store.delete(&[paper.id.clone()]).unwrap();
    let out = store.item_links("note", &other.id).unwrap().outgoing;
    assert!(out[0].broken);
    assert!(store.item_links("note", &own.id).unwrap().outgoing.is_empty());
}

#[test]
fn the_link_picker_finds_every_kind() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let paper = store.insert_source(input(json!({"kind": "pdf", "title": "Growth paper"}))).unwrap();
    store.save_note(None, None, "Growth ideas", "", None).unwrap();
    store.save_canvas(None, Some("Growth board"), None, |_, _| Vec::new()).unwrap();
    store.apply_annotations(&paper.id, &[json!({"id": "h9", "text": "growth slows", "color": "blue", "anchor": {"pages": [{"page": 1}]}})], &[]).unwrap();
    let found = store.link_targets("growth", &[], 10).unwrap();
    let kinds: Vec<(&str, Option<&str>)> = found.iter().map(|t| (t.item.kind.as_str(), t.item.anchor.as_deref())).collect();
    assert_eq!(kinds, vec![("note", None), ("source", None), ("canvas", None), ("source", Some("highlight:h9"))]);
    assert_eq!(found[3].context.as_deref(), Some("Growth paper"));
    assert_eq!(found[3].page, Some(1));
    assert_eq!(store.link_targets("growth", &["canvas".into()], 10).unwrap().len(), 1);
    // With no text, recent highlights come only when asked for.
    assert!(store.link_targets("", &[], 10).unwrap().iter().all(|t| t.item.anchor.is_none()));
    assert_eq!(store.link_targets("", &["highlight".into()], 10).unwrap().len(), 1);
}

#[test]
fn notes_and_sources_keep_page_fields_properties_and_appearance() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let note = store.save_note(None, None, "Plan", "Body", None).unwrap();
    assert!(note.fields.is_empty() && note.properties.is_empty() && note.appearance.is_empty());
    let patch = |value: Json| value.as_object().unwrap().clone();
    store
        .update_note_meta(&note.id, &patch(json!({
            "fields": {"creators": [{"family": "Ada"}], "year": 2024},
            "properties": {"Status": "Draft"},
            "appearance": {"icon": "🌿", "cover": {"kind": "gradient", "value": "sunset"}}
        })))
        .unwrap();
    // A text save leaves the page metadata alone, and a later patch merges into it.
    store.save_note(Some(&note.id), None, "Plan 2", "Body 2", None).unwrap();
    let updated = store.update_note_meta(&note.id, &patch(json!({"fields": {"year": null}, "properties": {"Score": 3}}))).unwrap();
    assert_eq!(updated.title, "Plan 2");
    assert_eq!(updated.fields, patch(json!({"creators": [{"family": "Ada"}]})));
    assert_eq!(updated.properties, patch(json!({"Status": "Draft", "Score": 3})));
    assert_eq!(store.note(&note.id).unwrap().unwrap().appearance["icon"], json!("🌿"));

    let source = store.insert_source(input(json!({"kind": "reference", "title": "Nets"}))).unwrap();
    let source = store.update_source(&source.id, &patch(json!({"appearance": {"icon": "📘"}}))).unwrap();
    assert_eq!(source.appearance["icon"], json!("📘"));
    let source = store.update_source(&source.id, &patch(json!({"appearance": {"cover": {"kind": "color", "value": "#f4d9b0"}}}))).unwrap();
    assert_eq!(source.appearance.len(), 2);
}

fn linked_workspace() -> (tempfile::TempDir, tempfile::TempDir, Store) {
    let workspace = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    let store = Store::open(workspace.path().join(".key")).unwrap();
    (workspace, outside, store)
}

fn file_by_name(store: &Store, folder: &str, dir: &str, name: &str) -> LinkedFile {
    store.linked_entries(folder, dir).unwrap().files.into_iter().find(|f| f.name == name).unwrap()
}

#[test]
fn linked_folders_list_files_and_skip_hidden_ones() {
    let (workspace, outside, store) = linked_workspace();
    let root = outside.path();
    std::fs::create_dir_all(root.join("notes/deep")).unwrap();
    std::fs::create_dir_all(root.join(".git")).unwrap();
    std::fs::create_dir_all(root.join("node_modules/x")).unwrap();
    std::fs::write(root.join("readme.md"), "# Hello").unwrap();
    std::fs::write(root.join("notes/a.txt"), "alpha").unwrap();
    std::fs::write(root.join("notes/deep/b.pdf"), "%PDF").unwrap();
    std::fs::write(root.join(".DS_Store"), "x").unwrap();
    std::fs::write(root.join(".git/HEAD"), "x").unwrap();
    std::fs::write(root.join("node_modules/x/i.js"), "x").unwrap();

    assert!(store.link_folder(workspace.path()).is_err(), "the workspace itself cannot be linked");
    let folder = store.link_folder(root).unwrap();
    assert!(folder.tracked && !folder.indexed);
    let report = store.sync_linked_folder(&folder.id, &[]).unwrap();
    assert_eq!(report.added, 3);
    let top = store.linked_entries(&folder.id, "").unwrap();
    assert_eq!(top.dirs.iter().map(|d| d.name.as_str()).collect::<Vec<_>>(), ["notes"]);
    assert_eq!(top.files.iter().map(|f| f.name.as_str()).collect::<Vec<_>>(), ["readme.md"]);
    assert_eq!(top.files[0].kind, "markdown");
    let notes = store.linked_entries(&folder.id, "notes").unwrap();
    assert_eq!(notes.dirs[0].path, "notes/deep");
    assert_eq!(store.linked_folders().unwrap()[0].files, 3);
    // Linking it again answers the same folder.
    assert_eq!(store.link_folder(root).unwrap().id, folder.id);
}

#[test]
fn linked_files_keep_their_id_and_links_across_renames_moves_and_absence() {
    let (_workspace, outside, store) = linked_workspace();
    let root = outside.path();
    std::fs::create_dir_all(root.join("sub")).unwrap();
    std::fs::write(root.join("plan.md"), "# Plan").unwrap();
    let folder = store.link_folder(root).unwrap();
    store.sync_linked_folder(&folder.id, &[]).unwrap();
    let plan = file_by_name(&store, &folder.id, "", "plan.md");

    let note = store.save_note(None, None, "Index", "", None).unwrap();
    let file_ref = ItemRef::new("file", &plan.id, None);
    store.replace_links(&ItemRef::new("note", &note.id, None), &[link(ItemRef::new("note", &note.id, None), file_ref.clone(), "plan.md")]).unwrap();
    assert_eq!(store.item_links("file", &plan.id).unwrap().backlinks.len(), 1);

    // A rename, seen only as two changed paths, keeps the id (same inode).
    std::fs::rename(root.join("plan.md"), root.join("sub/plan v2.md")).unwrap();
    let report = store.sync_linked_folder(&folder.id, &["plan.md".into(), "sub/plan v2.md".into()]).unwrap();
    assert_eq!((report.moved, report.added, report.removed), (1, 0, 0));
    let moved = store.linked_file(&plan.id).unwrap().unwrap();
    assert_eq!(moved.path, "sub/plan v2.md");
    let outgoing = store.item_links("note", &note.id).unwrap().outgoing;
    assert_eq!(outgoing[0].to.title, "plan v2.md");
    assert!(!outgoing[0].broken);

    // Gone: the link breaks but the row stays; back: it mends.
    let saved = std::fs::read(root.join("sub/plan v2.md")).unwrap();
    std::fs::remove_file(root.join("sub/plan v2.md")).unwrap();
    assert_eq!(store.sync_linked_folder(&folder.id, &["sub".into()]).unwrap().removed, 1);
    assert!(store.linked_file(&plan.id).unwrap().unwrap().missing);
    assert!(store.item_links("note", &note.id).unwrap().outgoing[0].broken);
    // Returns as a new file elsewhere: matched by content (its hash was read when opened).
    store.read_linked_text(&plan.id).ok();
    let _ = store.remember_linked_hash(&plan.id, moved.mtime, &linked_hash(&saved));
    std::fs::write(root.join("restored.md"), &saved).unwrap();
    let report = store.sync_linked_folder(&folder.id, &["restored.md".into()]).unwrap();
    assert_eq!(report.moved, 1);
    assert_eq!(store.linked_file(&plan.id).unwrap().unwrap().path, "restored.md");
    assert!(!store.item_links("note", &note.id).unwrap().outgoing[0].broken);

    // A folder that cannot be read keeps its manifest.
    let folder_path = root.to_path_buf();
    let away = folder_path.with_file_name(format!("{}-away", folder_path.file_name().unwrap().to_string_lossy()));
    std::fs::rename(&folder_path, &away).unwrap();
    assert!(store.sync_linked_folder(&folder.id, &[]).unwrap().missing);
    assert!(store.linked_folder(&folder.id).unwrap().unwrap().missing);
    assert!(!store.linked_file(&plan.id).unwrap().unwrap().missing);
    std::fs::rename(&away, &folder_path).unwrap();
    store.sync_linked_folder(&folder.id, &[]).unwrap();
    assert!(!store.linked_folder(&folder.id).unwrap().unwrap().missing);

    // Unlinking breaks links for good.
    store.unlink_folder(&folder.id).unwrap();
    assert!(store.linked_file(&plan.id).unwrap().is_none());
    assert!(store.item_links("note", &note.id).unwrap().outgoing[0].broken);
}

fn linked_hash(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

#[test]
fn markdown_in_linked_folders_is_editable_with_a_conflict_guard() {
    let (_workspace, outside, store) = linked_workspace();
    std::fs::write(outside.path().join("todo.md"), "one").unwrap();
    std::fs::write(outside.path().join("data.csv"), "a,b").unwrap();
    let folder = store.link_folder(outside.path()).unwrap();
    store.sync_linked_folder(&folder.id, &[]).unwrap();
    let todo = file_by_name(&store, &folder.id, "", "todo.md");
    let (read, text) = store.read_linked_text(&todo.id).unwrap();
    assert_eq!(text, "one");
    let written = store.write_linked_text(&todo.id, "two", Some(read.mtime)).unwrap();
    assert_eq!(std::fs::read_to_string(outside.path().join("todo.md")).unwrap(), "two");
    assert_eq!(written.size, 3);
    // Saving over a version changed elsewhere is refused.
    std::thread::sleep(std::time::Duration::from_millis(20));
    std::fs::write(outside.path().join("todo.md"), "three!").unwrap();
    assert!(store.write_linked_text(&todo.id, "four", Some(written.mtime)).is_err());
    // Only Markdown is writable; the temporary file never stays behind or shows.
    let csv = file_by_name(&store, &folder.id, "", "data.csv");
    assert!(store.write_linked_text(&csv.id, "x", None).is_err());
    assert_eq!(store.sync_linked_folder(&folder.id, &[]).unwrap().added, 0);
}

#[test]
fn indexed_linked_files_are_searchable_and_untracked_folders_list_from_disk() {
    let (_workspace, outside, store) = linked_workspace();
    std::fs::write(outside.path().join("malaria.md"), "Bed nets reduce malaria.").unwrap();
    std::fs::write(outside.path().join("photo.jpg"), [0u8, 1, 2]).unwrap();
    let folder = store.link_folder(outside.path()).unwrap();
    store.sync_linked_folder(&folder.id, &[]).unwrap();
    // Tracked but not indexed: nothing to index, nothing found.
    assert!(store.stale_linked_files(10, &[]).unwrap().is_empty());
    store.set_linked_folder(&folder.id, None, Some(true)).unwrap();
    let stale = store.stale_linked_files(10, &[]).unwrap();
    assert_eq!(stale.iter().map(|f| f.name.as_str()).collect::<Vec<_>>(), ["malaria.md"]);
    let file = &stale[0];
    store.replace_file_chunks(&file.id, file.mtime, &[ChunkInput { text: "Bed nets reduce malaria.".into(), embedding: Some(unit(3)), ..Default::default() }], None).unwrap();
    assert!(store.stale_linked_files(10, &[]).unwrap().is_empty());
    assert_eq!(store.linked_folders().unwrap()[0].indexed_files, 1);

    let found = store.search(&SearchQuery { text: "malaria".into(), ..Default::default() }, None).unwrap();
    assert_eq!(found.files.len(), 1);
    assert_eq!(found.files[0].file_id, file.id);
    assert!(found.files[0].passages[0].snippet.contains("[[malaria]]"));
    let by_meaning = store.search(&SearchQuery { text: "mosquito".into(), mode: Some("semantic".into()), ..Default::default() }, Some(&unit(3))).unwrap();
    assert_eq!(by_meaning.files.len(), 1);
    // The link picker finds it by name.
    let targets = store.link_targets("mala", &["file".into()], 5).unwrap();
    assert_eq!(targets[0].item.id, file.id);

    // Indexing off drops the passages; tracking off lists from disk.
    store.set_linked_folder(&folder.id, Some(false), None).unwrap();
    assert!(store.search(&SearchQuery { text: "malaria".into(), ..Default::default() }, None).unwrap().files.is_empty());
    let entries = store.linked_entries(&folder.id, "").unwrap();
    assert_eq!(entries.files.len(), 2);
    let photo = entries.files.iter().find(|f| f.name == "photo.jpg").unwrap();
    assert!(!photo.id.is_empty() || store.linked_file_at(&folder.id, "photo.jpg").is_ok());
}

#[test]
fn documents_folder_indexes_documents_by_heading_and_skips_unchanged_bytes() {
    let (workspace, _outside, store) = linked_workspace();
    let folder = store.documents_folder().unwrap();
    assert!(folder.builtin && folder.tracked && folder.indexed);
    assert_eq!(store.documents_folder().unwrap().id, folder.id, "made once");
    let dir = workspace.path().join("Documents");
    std::fs::write(dir.join("Thesis.docx"), b"PK fake").unwrap();
    std::fs::write(dir.join("~$Thesis.docx"), b"owner").unwrap();
    store.sync_linked_folder(&folder.id, &[]).unwrap();
    let file = store.linked_file_for_path(&dir.join("Thesis.docx")).unwrap().unwrap();
    assert_eq!(file.kind, "document");
    assert!(store.linked_file_for_path(std::path::Path::new("/nowhere/x.docx")).unwrap().is_none());
    let stale = store.stale_linked_files(10, &[]).unwrap();
    assert_eq!(stale.iter().map(|f| f.name.as_str()).collect::<Vec<_>>(), ["Thesis.docx"], "Word's owner file is skipped");

    let chunks = [
        ChunkInput { text: "Methods".into(), kind: Some("heading".into()), section: Some("heading:methods".into()), ..Default::default() },
        ChunkInput { text: "We sampled villages for bed nets.".into(), kind: Some("paragraph".into()), section: Some("heading:methods".into()), ..Default::default() },
    ];
    store.replace_file_chunks_hashed(&file.id, file.mtime, Some("h1"), &chunks, None).unwrap();
    assert!(store.stale_linked_files(10, &[]).unwrap().is_empty());
    // Search opens the passage at its heading; the picker offers the heading itself.
    let found = store.search(&SearchQuery { text: "villages".into(), ..Default::default() }, None).unwrap();
    assert_eq!(found.files[0].passages[0].anchor.as_deref(), Some("heading:methods"));
    assert_eq!(found.files[0].passages[0].heading.as_deref(), Some("Methods"));
    let targets = store.link_targets("meth", &["file".into()], 5).unwrap();
    assert!(targets.iter().any(|t| t.item.id == file.id && t.item.anchor.as_deref() == Some("heading:methods") && t.title == "Methods"));
    // A link to the heading reads as the heading.
    let note = store.save_note(None, None, "Plan", "", None).unwrap();
    let to = ItemRef::new("file", &file.id, Some("heading:methods"));
    store.replace_links(&ItemRef::new("note", &note.id, None), &[link(ItemRef::new("note", &note.id, None), to, "Methods")]).unwrap();
    assert_eq!(store.item_links("note", &note.id).unwrap().outgoing[0].to.anchor_label.as_deref(), Some("Methods"));

    // Saved again with the same bytes: current without reading it; other bytes: not.
    std::thread::sleep(std::time::Duration::from_millis(20));
    std::fs::write(dir.join("Thesis.docx"), b"PK fake").unwrap();
    store.sync_linked_folder(&folder.id, &["Thesis.docx".into()]).unwrap();
    let again = store.stale_linked_files(10, &[]).unwrap().remove(0);
    assert!(!store.mark_file_unchanged(&again.id, again.mtime, "h2").unwrap());
    assert!(store.mark_file_unchanged(&again.id, again.mtime, "h1").unwrap());
    assert!(store.stale_linked_files(10, &[]).unwrap().is_empty());
}

#[test]
fn a_document_key_renames_keeps_its_linked_file() {
    let (workspace, _outside, store) = linked_workspace();
    let folder = store.documents_folder().unwrap();
    let dir = workspace.path().join("Documents");
    std::fs::write(dir.join("Document 1.docx"), b"PK fake").unwrap();
    store.sync_linked_folder(&folder.id, &[]).unwrap();
    let before = store.linked_file_for_path(&dir.join("Document 1.docx")).unwrap().unwrap();
    // Saved atomically since the folder was last read (a new inode), then renamed.
    std::fs::write(dir.join(".tmp"), b"PK fake two").unwrap();
    std::fs::rename(dir.join(".tmp"), dir.join("Document 1.docx")).unwrap();
    std::fs::rename(dir.join("Document 1.docx"), dir.join("Field notes.docx")).unwrap();
    // The folder's watcher may have read the new name first.
    store.sync_linked_folder(&folder.id, &["Field notes.docx".into()]).unwrap();
    let after = store.linked_file_moved(&dir.join("Document 1.docx"), &dir.join("Field notes.docx")).unwrap().unwrap();
    assert_eq!((after.id.as_str(), after.name.as_str()), (before.id.as_str(), "Field notes.docx"));
    assert!(store.linked_file_moved(std::path::Path::new("/nowhere/a.docx"), std::path::Path::new("/nowhere/b.docx")).unwrap().is_none());
}

#[test]
fn an_autosave_read_mid_write_still_updates_the_document() {
    let (workspace, _outside, store) = linked_workspace();
    let folder = store.documents_folder().unwrap();
    let dir = workspace.path().join("Documents");
    let deck = dir.join("Talk.pptx");
    std::fs::write(&deck, b"PK one").unwrap();
    store.sync_linked_folder(&folder.id, &[]).unwrap();
    let before = store.linked_file_for_path(&deck).unwrap().unwrap();
    // The watcher reads the folder while the autosave's temporary file is there…
    std::thread::sleep(std::time::Duration::from_millis(20));
    let temp = dir.join("Talk.pptx.key-tmp");
    std::fs::write(&temp, b"PK two, longer").unwrap();
    store.sync_linked_folder(&folder.id, &["Talk.pptx.key-tmp".into()]).unwrap();
    // …and again once it was renamed over the document.
    std::fs::rename(&temp, &deck).unwrap();
    store.sync_linked_folder(&folder.id, &["Talk.pptx.key-tmp".into(), "Talk.pptx".into()]).unwrap();
    let after = store.linked_file_for_path(&deck).unwrap().unwrap();
    assert_eq!(after.id, before.id, "the document keeps its id");
    assert_eq!(after.size, 14, "the document's row follows the new bytes");
    assert_ne!(after.mtime, before.mtime);
}

#[test]
fn library_documents_are_found_and_linked_by_heading() {
    let (workspace, _outside, store) = linked_workspace();
    let path = workspace.path().join("Draft.docx");
    std::fs::write(&path, b"PK fake").unwrap();
    let source = store.insert_source(input(json!({"kind": "file", "title": "Draft chapter", "filePath": path.to_string_lossy()}))).unwrap();
    assert_eq!(store.source_for_file(&path).unwrap().map(|s| s.id), Some(source.id.clone()));
    assert!(store.source_for_file(std::path::Path::new("/nowhere/x.docx")).unwrap().is_none());
    let chunks = [
        ChunkInput { text: "A short preface.".into(), kind: Some("paragraph".into()), ..Default::default() },
        ChunkInput { text: "Methods".into(), kind: Some("heading".into()), section: Some("heading:methods".into()), ..Default::default() },
        ChunkInput { text: "We sampled zebrafinch villages.".into(), kind: Some("paragraph".into()), section: Some("heading:methods".into()), ..Default::default() },
    ];
    store.replace_chunks(&source.id, &chunks).unwrap();
    // A hit opens the source at its heading.
    let found = store.search(&SearchQuery { text: "zebrafinch".into(), ..Default::default() }, None).unwrap();
    let passage = &found.hits[0].passages[0];
    assert_eq!((passage.anchor.as_deref(), passage.heading.as_deref()), (Some("heading:methods"), Some("Methods")));
    let all = store.find(&find::FindQuery { text: "zebrafinch".into(), ..Default::default() }, &[], None).unwrap();
    let hit = all.text.iter().find(|f| f.id == source.id).unwrap();
    assert_eq!((hit.anchor.as_deref(), hit.at.as_deref()), (Some("heading:methods"), Some("Methods")));
    // Text before the first heading is still found (no place to open at).
    let preface = store.search(&SearchQuery { text: "preface".into(), ..Default::default() }, None).unwrap();
    assert_eq!(preface.hits[0].passages[0].anchor, None);
    // The picker offers the heading; a link to it reads as the heading.
    let targets = store.link_targets("meth", &["source".into()], 5).unwrap();
    assert!(targets.iter().any(|t| t.item.id == source.id && t.item.anchor.as_deref() == Some("heading:methods") && t.title == "Methods"));
    let note = store.save_note(None, None, "Plan", "", None).unwrap();
    let to = ItemRef::new("source", &source.id, Some("heading:methods"));
    store.replace_links(&ItemRef::new("note", &note.id, None), &[link(ItemRef::new("note", &note.id, None), to, "Methods")]).unwrap();
    assert_eq!(store.item_links("note", &note.id).unwrap().outgoing[0].to.anchor_label.as_deref(), Some("Methods"));
}

// ── Metadata graph and OpenAlex (migration 010) ──────────────

fn fixture(name: &str) -> Json {
    let path = format!("{}/../../tests/fixtures/openalex/{name}", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

fn filtered(store: &Store, filters: Value) -> Vec<String> {
    let filters: Vec<Filter> = serde_json::from_value(filters).unwrap();
    let page = store.list_sources(&ListQuery { filters, sort: Some("title".into()), ..Default::default() }).unwrap();
    page.items.into_iter().map(|s| s.title().to_string()).collect()
}
use serde_json::Value;

#[test]
fn identifier_and_year_range_filters_match_stored_forms() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    for source in [
        json!({"kind": "reference", "title": "a", "year": 2015, "doi": "https://doi.org/10.1000/ABC", "pmid": "123456", "pmcid": "PMC777"}),
        json!({"kind": "reference", "title": "b", "year": 2019, "doi": "10.48550/arxiv.1706.03762", "isbn": "978-0-306-40615-7"}),
        json!({"kind": "reference", "title": "c", "year": 2021, "arxivId": "2101.00001v2", "url": "https://example.org/paper"}),
    ] {
        store.insert_source(input(source)).unwrap();
    }
    assert_eq!(filtered(&store, json!([{"field": "doi", "value": "10.1000/abc"}])), vec!["a"]);
    assert_eq!(filtered(&store, json!([{"field": "pmid", "value": "123456"}])), vec!["a"]);
    assert_eq!(filtered(&store, json!([{"field": "pmcid", "value": "777"}])), vec!["a"]);
    assert_eq!(filtered(&store, json!([{"field": "arxiv", "value": "1706.03762"}])), vec!["b"]);
    assert_eq!(filtered(&store, json!([{"field": "arxiv", "value": "2101.00001"}])), vec!["c"]);
    assert_eq!(filtered(&store, json!([{"field": "isbn", "value": "9780306406157"}])), vec!["b"]);
    assert_eq!(filtered(&store, json!([{"field": "url", "value": "example.org"}])), vec!["c"]);
    assert_eq!(filtered(&store, json!([{"field": "year", "op": "gt", "value": "2015"}])), vec!["b", "c"]);
    assert_eq!(filtered(&store, json!([{"field": "year", "op": "gte", "value": "2015"}, {"field": "year", "op": "lte", "value": "2019"}])), vec!["a", "b"]);
    assert_eq!(filtered(&store, json!([{"field": "year", "value": "2021"}])), vec!["c"]);
}

#[test]
fn migration_links_existing_creators_and_journals() {
    register_vector_extension();
    let dir = tempfile::tempdir().unwrap();
    {
        let conn = Connection::open(dir.path().join("key.db")).unwrap();
        for sql in &MIGRATIONS[..9] {
            conn.execute_batch(sql).unwrap();
        }
        conn.execute_batch("PRAGMA user_version = 9").unwrap();
        for (id, creators, journal, doi) in [
            ("a", r#"[{"family":"Priem","given":"Jason"},{"family":"Piwowar","given":"Heather"}]"#, "PeerJ", Some("10.7717/peerj.4375")),
            ("b", r#"[{"family":"Priem","given":"Jason"}]"#, "peerj", None),
            ("c", r#"[{"family":"Priem","given":"J."},{"literal":"World Health Organization"}]"#, "Scientometrics", None),
        ] {
            conn.execute(
                "INSERT INTO sources(id, kind, title, creators, container_title, doi, added_at, updated_at) VALUES (?1, 'pdf', ?1, ?2, ?3, ?4, 0, 0)",
                params![id, creators, journal, doi],
            )
            .unwrap();
        }
        conn.execute("INSERT INTO property_definitions(name, config, updated_at) VALUES ('Status', '{\"type\":\"select\",\"options\":[\"Read\",\"Later\"]}', 0)", [])
            .unwrap();
        conn.execute("UPDATE sources SET properties = '{\"Status\":\"Read\"}' WHERE id IN ('a', 'b')", []).unwrap();
    }
    let store = Store::open(dir.path()).unwrap();
    let a = store.source("a").unwrap().unwrap();
    let b = store.source("b").unwrap().unwrap();
    let c = store.source("c").unwrap().unwrap();
    // The same spelling is one person; "J. Priem" is suggested, not merged.
    assert_eq!(a.creators[0].person_id, b.creators[0].person_id);
    assert_ne!(a.creators[0].person_id, c.creators[0].person_id);
    let suggestions = store.merge_suggestions().unwrap();
    assert_eq!(suggestions.len(), 1);
    assert_eq!(suggestions[0].person.id, a.creators[0].person_id.clone().unwrap(), "the one with more sources is kept");
    // "PeerJ" and "peerj" are one venue; the person filter finds their sources.
    assert_eq!(a.fields["venueId"], b.fields["venueId"]);
    assert_eq!(filtered(&store, json!([{"field": "person", "value": a.creators[0].person_id}])), vec!["a", "b"]);
    assert_eq!(filtered(&store, json!([{"field": "venue", "value": a.fields["venueId"]}])), vec!["a", "b"]);
    // Sources with a DOI wait for a lookup; select values have rows.
    assert_eq!(a.field("enrichStatus"), Some("pending"));
    assert_eq!(b.field("enrichStatus"), None);
    let options = store.property_options("Status").unwrap();
    assert_eq!(options.iter().map(|o| (o.value.as_str(), o.count)).collect::<Vec<_>>(), vec![("Read", 2), ("Later", 0)]);
}

#[test]
fn the_duplicate_count_sees_the_library_unchanged_until_a_source_changes() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let source = store.insert_source(input(json!({"kind": "reference", "title": "A study"}))).unwrap();
    let seq = store.input_change_seq().unwrap();
    store.duplicate_groups(false).unwrap();
    assert_eq!(store.input_change_seq().unwrap(), seq, "reading changes nothing");
    store.update_source(&source.id, json!({"title": "A study, revised"}).as_object().unwrap()).unwrap();
    assert!(store.input_change_seq().unwrap() > seq);
}

#[test]
fn the_lookup_queue_takes_asked_then_in_view_then_newest_and_skips_those_waiting_to_retry() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let add = |title: &str| {
        let source = store.insert_source(input(json!({"kind": "reference", "title": title, "doi": format!("10.1000/{}", title.to_lowercase())}))).unwrap();
        assert_eq!(source.field("enrichStatus"), Some("pending"));
        std::thread::sleep(std::time::Duration::from_millis(3));
        source.id
    };
    let oldest = add("Oldest");
    let middle = add("Middle");
    let newest = add("Newest");
    let next = |auto: bool, focus: &[String]| store.next_enrichment(auto, focus).unwrap().map(|job| job.id);
    assert_eq!(next(true, &[]), Some(newest.clone()), "newest first");
    assert_eq!(next(true, std::slice::from_ref(&oldest)), Some(oldest.clone()), "a source open in a view first");
    assert_eq!(next(false, &[]), None, "automatic lookups off");
    store.request_enrichment(std::slice::from_ref(&middle)).unwrap();
    assert_eq!(next(false, &[]), Some(middle.clone()));
    assert_eq!(next(true, std::slice::from_ref(&oldest)), Some(middle.clone()), "asked for goes before everything");
    // Waiting to retry: skipped until then.
    store.enrichment_failed(&middle, "requested", "busy", Some(i64::MAX)).unwrap();
    store.enrichment_failed(&newest, "pending", "busy", Some(i64::MAX)).unwrap();
    assert_eq!(next(true, &[]), Some(oldest.clone()));
}

#[test]
fn openalex_work_fills_blanks_and_links_people_venue_topics_and_citations() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let work = fixture("W2741809807.json");
    let source = store
        .insert_source(input(json!({
            "kind": "pdf", "title": "The state of OA", "doi": "https://doi.org/10.7717/peerj.4375",
            "creators": [{"family": "Piwowar", "given": "Heather"}, {"family": "Priem", "given": "J."}],
        })))
        .unwrap();
    // A source the paper cites, already in the library, and an older one by "Jason Priem".
    let cited = store.insert_source(input(json!({"kind": "reference", "title": "How open science helps researchers succeed", "doi": "10.7554/eLife.16800"}))).unwrap();
    let older = store.insert_source(input(json!({"kind": "reference", "title": "Altmetrics", "creators": [{"family": "Priem", "given": "Jason"}]}))).unwrap();
    assert_eq!(source.field("enrichStatus"), Some("pending"));
    // Sources open in a view go first.
    let job = store.next_enrichment(true, std::slice::from_ref(&source.id)).unwrap().unwrap();
    assert_eq!(job.id, source.id);
    assert!(store.next_enrichment(false, &[]).unwrap().is_none(), "automatic lookups wait while the setting is off");

    store.apply_openalex_work(&source.id, &work).unwrap();
    let source = store.source(&source.id).unwrap().unwrap();
    assert_eq!(source.title(), "The state of OA", "what the user wrote is kept");
    assert_eq!(source.field("openalexId"), Some("W2741809807"));
    assert_eq!(source.field("containerTitle"), Some("PeerJ"));
    assert_eq!(source.field("oaStatus"), Some("gold"));
    assert_eq!(source.field("language"), Some("en"));
    assert_eq!(source.field("pmid"), Some("29456894"));
    assert_eq!(source.field("date"), Some("2018-02-13"));
    assert_eq!(source.fields["retracted"], json!(0));
    assert_eq!(source.fields["citedByCount"], json!(1238));
    assert_eq!(source.field("enrichStatus"), Some("done"));
    assert!(source.field("abstract").unwrap_or_default().starts_with("Despite growing interest in Open Access"));
    assert_eq!(source.field("itemType"), Some("article"), "a dropped PDF becomes the journal article OpenAlex says it is");
    assert_eq!(source.creators.len(), 2, "the user's creators are kept");

    let graph = store.source_graph(&source.id).unwrap();
    assert_eq!(graph.people[0].orcid.as_deref(), Some("0000-0003-1613-5981"));
    assert!(graph.people[0].corresponding);
    assert_eq!(graph.people[0].institutions[0].name, "OpenAlex");
    assert_eq!(graph.people[1].openalex_id.as_deref(), Some("A5023888391"), "J. Priem is matched to Jason R Priem");
    let venue = graph.venue.unwrap();
    assert_eq!((venue.name.as_str(), venue.openalex_id.as_deref(), venue.issn_l.as_deref()), ("PeerJ", Some("S1983995261"), Some("2167-8359")));
    assert_eq!(venue.publisher.unwrap().name, "PeerJ, Inc.");
    assert_eq!(graph.topics[0].id, "T13607");
    assert!(graph.topics[0].primary);
    assert_eq!(graph.topics[0].path.iter().map(|t| t.id.as_str()).collect::<Vec<_>>(), vec!["D2", "F18", "S1802"]);
    assert!(graph.keywords.iter().any(|k| k.name == "open access"));
    assert_eq!(graph.references.len(), 47);

    // Cited works get their details; the one in the library becomes a link both ways.
    store.apply_openalex_cited(&source.id, fixture("works-batch.json")["results"].as_array().unwrap()).unwrap();
    let graph = store.source_graph(&source.id).unwrap();
    let matched: Vec<_> = graph.references.iter().filter(|r| r.matched_source_id.is_some()).collect();
    assert_eq!(matched.len(), 1);
    assert_eq!(matched[0].matched_source_id.as_deref(), Some(cited.id.as_str()));
    assert!(graph.references.iter().filter(|r| r.title.is_some()).count() >= 40);
    // What OpenAlex did not return is not asked about again.
    let unknown = store.cites_without_details(&source.id, 50).unwrap();
    assert!(!unknown.is_empty() && unknown.len() < 47);
    store.mark_cited_unknown(&source.id, &unknown).unwrap();
    assert!(store.cites_without_details(&source.id, 50).unwrap().is_empty());
    assert!(store.source_graph(&source.id).unwrap().references.iter().filter(|r| r.title.as_deref().is_some_and(|t| !t.is_empty())).count() >= 40);
    assert_eq!(store.source_graph(&cited.id).unwrap().cited_by[0].id, source.id);
    let backlinks = store.item_links("source", &cited.id).unwrap().backlinks;
    assert_eq!(backlinks[0].from.id, source.id);
    // A cited work added later is linked when it arrives.
    let later = store.insert_source(input(json!({"kind": "reference", "title": "Journal coverage", "doi": "10.1007/s11192-015-1765-5"}))).unwrap();
    assert_eq!(store.source_graph(&later.id).unwrap().cited_by.len(), 1);

    // Filters: topic at any level, citation counts, retracted, people by id.
    assert_eq!(filtered(&store, json!([{"field": "topic", "value": "F18"}])), vec!["The state of OA"]);
    assert_eq!(filtered(&store, json!([{"field": "topic", "value": "T13607"}])), vec!["The state of OA"]);
    assert_eq!(filtered(&store, json!([{"field": "citations", "op": "gt", "value": "100"}])), vec!["The state of OA"]);
    assert!(filtered(&store, json!([{"field": "citations", "op": "gt", "value": "5000"}])).is_empty());
    assert!(filtered(&store, json!([{"field": "retracted", "value": "true"}])).is_empty());
    let keyword = graph.keywords[0].id.clone();
    assert_eq!(filtered(&store, json!([{"field": "keyword", "value": keyword}])), vec!["The state of OA"]);
    let suggestions = store.suggest("cited >100", &ListQuery::default(), 5).unwrap();
    assert!(suggestions.iter().any(|s| s.filter.field == "citations" && s.count == 1 && s.label == "Cited more than 100 times"));
    let suggestions = store.suggest("academic", &ListQuery::default(), 5).unwrap();
    assert!(suggestions.iter().any(|s| s.filter.field == "topic" && s.filter.value == "T13607"));

    // The older "Jason Priem" is suggested as the identified Jason R Priem, not merged.
    let priem = graph.people[1].person_id.clone();
    let older_person = store.source(&older.id).unwrap().unwrap().creators[0].person_id.clone().unwrap();
    assert_ne!(priem, older_person);
    let page = store.person_page(&priem).unwrap().unwrap();
    assert_eq!(page.suggestions.len(), 1);
    assert_eq!(page.suggestions[0].person.id, priem, "the identified person is kept");
    assert!(page.coauthors.iter().any(|c| c.name == "Heather Piwowar"));
    let merged = store.merge_people(&priem, &older_person).unwrap();
    assert_eq!(merged.source_count, 2);
    assert!(store.person(&older_person).unwrap().is_none());
    assert!(store.merge_suggestions().unwrap().is_empty());
    // The confirmed spelling now joins the merged person on new sources.
    let next = store.insert_source(input(json!({"kind": "reference", "title": "Next", "creators": [{"family": "Priem", "given": "Jason"}]}))).unwrap();
    assert_eq!(next.creators[0].person_id.as_deref(), Some(priem.as_str()));

    // The author record fills the cached counts and other spellings.
    store.apply_openalex_author(&priem, &fixture("A5023888391.json")).unwrap();
    let person = store.person(&priem).unwrap().unwrap();
    assert_eq!((person.works_count, person.h_index), (Some(55), Some(18)));
    assert!(person.metrics_at.is_some());
    assert!(person.names.iter().any(|n| n == "J. Priem"));
    assert_eq!(person.institution.unwrap().name, "OpenAlex");
}

#[test]
fn people_merge_by_identifier_and_keep_their_place_when_creators_are_edited() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let work = fixture("W2741809807.json");
    let one = store.insert_source(input(json!({"kind": "reference", "title": "One", "doi": "10.7717/peerj.4375"}))).unwrap();
    store.apply_openalex_work(&one.id, &work).unwrap();
    let one = store.source(&one.id).unwrap().unwrap();
    assert_eq!(one.creators.len(), 9, "a source without creators takes OpenAlex's");
    assert_eq!(one.creators[1].family.as_deref(), Some("Priem"));
    // A second source of the same work: the people are the same rows, by identifier.
    let two = store.insert_source(input(json!({"kind": "reference", "title": "Two", "doi": "10.7717/peerj.4375"}))).unwrap();
    store.apply_openalex_work(&two.id, &work).unwrap();
    let two = store.source(&two.id).unwrap().unwrap();
    assert_eq!(one.creators[1].person_id, two.creators[1].person_id);
    assert!(store.merge_suggestions().unwrap().is_empty());

    // Editing a creator's role keeps the person; renaming one makes a new one.
    let mut creators = serde_json::to_value(&two.creators).unwrap();
    creators[0]["role"] = json!("editor");
    creators[1]["given"] = json!("Someone");
    let mut patch = Map::new();
    patch.insert("creators".into(), creators);
    let edited = store.update_source(&two.id, &patch).unwrap();
    assert_eq!(edited.creators[0].person_id, two.creators[0].person_id);
    assert_ne!(edited.creators[1].person_id, two.creators[1].person_id);
    assert!(store.source(&two.id).unwrap().unwrap().creators.iter().all(|c| c.person_id.is_some()));
    let stored: String = store.db().unwrap().query_row("SELECT creators FROM sources WHERE id = ?", [&two.id], |r| r.get(0)).unwrap();
    assert!(!stored.contains("personId"), "person ids are not written into the JSON");

    // Changing the DOI queues a new lookup; deleting the sources removes their people.
    let mut patch = Map::new();
    patch.insert("doi".into(), json!("10.1/other"));
    assert_eq!(store.update_source(&one.id, &patch).unwrap().field("enrichStatus"), Some("pending"));
    store.delete(&[one.id.clone(), two.id.clone()]).unwrap();
    let left: i64 = store.db().unwrap().query_row("SELECT count(*) FROM people", [], |r| r.get(0)).unwrap();
    assert_eq!(left, 0);
}

#[test]
fn renaming_a_select_value_renames_it_on_every_source() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    store.save_property_definition("Status", &json!({"type": "select", "options": ["Read", "Later", "Done"]})).unwrap();
    let a = store.insert_source(input(json!({"kind": "pdf", "title": "A", "properties": {"Status": "Read"}}))).unwrap();
    let b = store.insert_source(input(json!({"kind": "pdf", "title": "B", "properties": {"Status": "Later"}}))).unwrap();
    let mut patch = Map::new();
    patch.insert("properties".into(), json!({"Status": "Read"}));
    store.update_source(&b.id, &patch).unwrap();
    assert_eq!(store.rename_property_option("Status", "Read", "Finished").unwrap(), 2);
    assert_eq!(store.source(&a.id).unwrap().unwrap().properties["Status"], json!("Finished"));
    assert_eq!(store.source(&b.id).unwrap().unwrap().properties["Status"], json!("Finished"));
    let definition = store.property_definitions().unwrap().into_iter().find(|d| d["name"] == "Status").unwrap();
    assert_eq!(definition["options"], json!(["Finished", "Later", "Done"]));
    // Renaming onto another value merges them; renaming the property keeps the rows.
    assert_eq!(store.rename_property_option("Status", "Finished", "Done").unwrap(), 2);
    store.rename_property("Status", "State").unwrap();
    let options = store.property_options("State").unwrap();
    assert_eq!(options.iter().map(|o| (o.value.as_str(), o.count)).collect::<Vec<_>>(), vec![("Done", 2), ("Later", 0)]);
}

#[test]
fn long_documents_and_bulk_requests_are_written_in_batches() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let a = store.insert_source(input(json!({"kind": "pdf", "title": "A long book", "doi": "10.1/book"}))).unwrap();
    let chunks: Vec<ChunkInput> = (0..WRITE_BATCH * 2 + 17).map(|i| ChunkInput { page: Some(i as i64 / 10), text: format!("Passage {i}"), ..Default::default() }).collect();
    store.replace_chunks(&a.id, &chunks).unwrap();
    // Written again (a re-index): the old passages go first, every batch keeps its order.
    store.replace_chunks(&a.id, &chunks[..WRITE_BATCH + 3]).unwrap();
    let db = store.read().unwrap();
    let (count, last): (i64, i64) = db.query_row("SELECT count(*), max(seq) FROM chunks WHERE source_id = ?", [&a.id], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
    assert_eq!((count, last), (WRITE_BATCH as i64 + 3, WRITE_BATCH as i64 + 2));
    let text: String = db.query_row("SELECT text FROM chunks WHERE source_id = ? AND seq = ?", params![a.id, WRITE_BATCH as i64 + 1], |r| r.get(0)).unwrap();
    assert_eq!(text, format!("Passage {}", WRITE_BATCH + 1));
    drop(db);
    let mut ids: Vec<String> = (0..WRITE_BATCH * 2).map(|i| format!("missing-{i}")).collect();
    ids.push(a.id.clone());
    assert_eq!(store.request_enrichment(&ids).unwrap(), 1);
}

#[test]
fn a_finished_analysis_is_carried_to_another_library_once() {
    let scratch_dir = tempfile::tempdir().unwrap();
    let scratch = Store::open(scratch_dir.path()).unwrap();
    let web = scratch.insert_source(input(json!({"kind": "pdf", "title": "A web PDF", "fileHash": "h1", "pageCount": 3, "abstract": "An abstract."}))).unwrap();
    let mut chunks = vec![ChunkInput { text: "An abstract.".into(), ..Default::default() }];
    chunks.extend((0..3).map(|p| ChunkInput { page: Some(p), text: format!("Page {p} text"), rects: vec![[1, 2, 3, 4]], kind: Some("paragraph".into()), ..Default::default() }));
    scratch.replace_chunks(&web.id, &chunks).unwrap();
    scratch.set_analysis(&web.id, "layout-onnx", Some("# A web PDF"), true).unwrap();
    scratch.set_index_status(&web.id, "ready", None, 4, 4).unwrap();
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    assert!(!store.carry_analysis("other", scratch_dir.path()).unwrap());
    assert!(store.carry_analysis("h1", scratch_dir.path()).unwrap());
    let carried = store.take_carried_analysis("h1").unwrap().unwrap();
    assert_eq!((carried.engine.as_str(), carried.markdown.as_deref(), carried.page_count), ("layout-onnx", Some("# A web PDF"), Some(3)));
    assert_eq!(carried.chunks.iter().map(|c| c.text.as_str()).collect::<Vec<_>>(), ["Page 0 text", "Page 1 text", "Page 2 text"]);
    assert_eq!(carried.chunks[1].rects, vec![[1, 2, 3, 4]]);
    assert!(store.take_carried_analysis("h1").unwrap().is_none());
}

/// While a user action runs, a large import pauses between its batches; each batch commits on
/// its own, so the writer is free between them. Ids come back in input order, and an origin
/// key a later batch repeats updates the source an earlier batch wrote.
#[test]
fn large_imports_commit_in_batches_and_pause_for_user_actions() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let n = WRITE_BATCH * 2 + 7;
    let inputs: Vec<SourceInput> = (0..n)
        .map(|i| {
            let key = if i == n - 1 { 0 } else { i };
            input(json!({"kind": "reference", "title": format!("Imported {i}"), "creators": [{"family": format!("Author{}", i % 13)}], "origin": "test", "originKey": format!("K{key}")}))
        })
        .collect();
    let action = priority::begin(priority::Class::Interactive);
    let importer = store.clone();
    let (ready, started) = std::sync::mpsc::channel();
    let worker = std::thread::spawn(move || {
        priority::set_thread_class(priority::Class::Background);
        ready.send(()).unwrap();
        importer.insert_sources(inputs).unwrap()
    });
    started.recv().unwrap();
    let count = || -> i64 { store.read().unwrap().query_row("SELECT count(*) FROM sources", [], |r| r.get(0)).unwrap() };
    let mut partial = None;
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(30);
    while partial.is_none() && !worker.is_finished() && std::time::Instant::now() < deadline {
        let now = count();
        if now > 0 && now < (n - 1) as i64 {
            partial = Some(now);
            // The writer is free while the import pauses: a user's write goes through now.
            store.set_meta("test.between", "1").unwrap();
        }
        std::thread::sleep(std::time::Duration::from_millis(2));
    }
    drop(action);
    let ids = worker.join().unwrap();
    assert_eq!(partial.map(|p| p % WRITE_BATCH as i64), Some(0), "a whole batch committed while the rest waited: {partial:?}");
    assert_eq!(ids.len(), n);
    assert_eq!(ids[n - 1], ids[0], "the repeated origin key updated the first batch's source");
    assert_eq!(ids.iter().collect::<std::collections::HashSet<_>>().len(), n - 1);
    assert_eq!(count(), (n - 1) as i64);
    for (i, id) in ids.iter().enumerate().skip(1).take(n - 2) {
        assert_eq!(store.source(id).unwrap().unwrap().title(), format!("Imported {i}"));
    }
    assert_eq!(store.source(&ids[0]).unwrap().unwrap().title(), format!("Imported {}", n - 1));
    // Again: idempotent by origin key, same ids in the same order.
    let again: Vec<SourceInput> = (0..n - 1).map(|i| input(json!({"kind": "reference", "title": format!("Imported {i}"), "origin": "test", "originKey": format!("K{i}")}))).collect();
    assert_eq!(store.insert_sources(again).unwrap(), ids[..n - 1].to_vec());
    assert_eq!(count(), (n - 1) as i64);
}

/// Rebuilding the stems (a new stemmer version) is resumable: sources first, then passages,
/// a short write at a time, and what was edited meanwhile keeps the stems its edit wrote.
#[test]
fn the_stem_rebuild_runs_in_short_resumable_steps() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let a = store.insert_source(input(json!({"kind": "pdf", "title": "Predicting outcomes", "language": "en"}))).unwrap();
    let chunks: Vec<ChunkInput> = (0..WRITE_BATCH + 50).map(|i| ChunkInput { text: format!("predictions number {i}"), ..Default::default() }).collect();
    store.replace_chunks(&a.id, &chunks).unwrap();
    let hits = |store: &Store, text: &str| store.search(&SearchQuery { text: text.into(), ..Default::default() }, None).unwrap().hits.len();
    assert_eq!(hits(&store, "predicted"), 1);
    // An older version's stems: the rebuild starts over.
    store.set_meta("stemIndex", "0").unwrap();
    assert!(!store.backfill_stems(1).unwrap(), "one call does a bounded share");
    assert_eq!(stem::phase(&store.read().unwrap()).unwrap(), stem::Phase::Chunks(0), "sources first, cleared at once");
    assert!(!store.backfill_stems(WRITE_BATCH).unwrap());
    let stemmed: i64 = store.read().unwrap().query_row("SELECT max(id) FROM chunks WHERE id <= (SELECT min(id) FROM chunks) + ?", [WRITE_BATCH as i64 - 1], |r| r.get(0)).unwrap();
    assert_eq!(stem::phase(&store.read().unwrap()).unwrap(), stem::Phase::Chunks(stemmed));
    // A store opened again goes on where it stopped.
    drop(store);
    let store = Store::open(dir.path()).unwrap();
    assert!(store.backfill_stems(10_000).unwrap());
    assert_eq!(stem::phase(&store.read().unwrap()).unwrap(), stem::Phase::Done);
    assert_eq!(hits(&store, "predicted"), 1);
    let stems: i64 = store.read().unwrap().query_row("SELECT count(*) FROM chunks_stem WHERE chunks_stem MATCH 'predict'", [], |r| r.get(0)).unwrap();
    assert_eq!(stems, (WRITE_BATCH + 50) as i64);
    // Passages rewritten between the rebuild's read and its write keep the stems their own
    // write gave them: the stale ones are not written.
    let rows = stem::stem_chunks(&store.read().unwrap(), 0, 10).unwrap();
    assert_eq!(rows.len(), 10);
    store.replace_chunks(&a.id, &[ChunkInput { text: "entirely different words".into(), ..Default::default() }]).unwrap();
    stem::write_chunks(&store.db().unwrap(), &rows, true, 0).unwrap();
    let stale: i64 = store.read().unwrap().query_row("SELECT count(*) FROM chunks_stem WHERE chunks_stem MATCH 'predict'", [], |r| r.get(0)).unwrap();
    assert_eq!(stale, 0);
    assert_eq!(hits(&store, "different"), 1);
}

/// A large library (50,000 sources with titles and authors but no identifier, and 100,000
/// rows of the duplicate index's change log) from before the one-time title-lookup backfill,
/// opened again: prints how long `Store::open` takes (`--nocapture`).
#[test]
fn opening_a_large_library_measured() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let started = std::time::Instant::now();
    store
        .plugin_tables(|db| {
            db.execute_batch(
                "BEGIN;
                 WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 50000)
                 INSERT INTO sources(id, kind, title, creators, added_at, updated_at)
                 SELECT printf('s%06d', i), 'reference', printf('A synthetic source about topic %d', i), '[{\"family\":\"Doe\",\"given\":\"Jane\"}]', i, i FROM n;
                 WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 100000)
                 INSERT INTO source_key_changes(source_id) SELECT printf('s%06d', 1 + i % 50000) FROM n;
                 DELETE FROM meta WHERE key = 'titleLookupBackfill';
                 COMMIT;",
            )
            .map_err(e)
        })
        .unwrap();
    eprintln!("filled 50,000 sources in {:?}", started.elapsed());
    drop(store);
    let started = std::time::Instant::now();
    let store = Store::open(dir.path()).unwrap();
    eprintln!("Store::open on 50,000 sources: {:?}", started.elapsed());
    let counts = |store: &Store| -> (i64, i64) {
        let db = store.read().unwrap();
        let queued = db.query_row("SELECT count(*) FROM sources WHERE enrich_status = 'backfill'", [], |r| r.get(0)).unwrap();
        let log = db.query_row("SELECT count(*) FROM source_key_changes", [], |r| r.get(0)).unwrap();
        (queued, log)
    };
    // Open leaves the marking and the log's trim to the upkeep after it.
    let (queued, log) = counts(&store);
    assert_eq!(queued, 0);
    assert!(log > 100_000, "{log}");
    // A source added before the upkeep ran is not one the library had: it is not marked.
    let later = store.insert_source(input(json!({"kind": "reference", "title": "A source added after opening", "creators": [{"family": "Roe"}]}))).unwrap();
    let started = std::time::Instant::now();
    assert_eq!(store.maintain_after_open().unwrap(), 50_000);
    eprintln!("maintain_after_open (in the background): {:?}", started.elapsed());
    let (queued, log) = counts(&store);
    assert_eq!(queued, 50_000);
    assert!(log <= 20_001, "{log}");
    assert_ne!(store.source(&later.id).unwrap().unwrap().field("enrichStatus"), Some("backfill"));
    assert_eq!(store.meta("titleLookupBackfill").unwrap().as_deref(), Some("1"));
    assert_eq!(store.meta("titleLookupBackfillUpTo").unwrap(), None);
    // Done once: nothing more to mark.
    assert_eq!(store.maintain_after_open().unwrap(), 0);
    drop(store);
    let started = std::time::Instant::now();
    let store = Store::open(dir.path()).unwrap();
    eprintln!("Store::open again (nothing pending): {:?}", started.elapsed());
    assert_eq!(store.meta("titleLookupBackfillUpTo").unwrap(), None);
}

/// The identification backfill's pick and count read a partial index of what is left, newest
/// first; a source it looked at leaves the index; a library from before the column keeps what
/// its records say was looked at.
#[test]
fn the_identification_backfill_reads_only_what_is_left_from_its_index() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let pdf = |name: &str, added: i64| {
        let path = dir.path().join(format!("{name}.pdf"));
        std::fs::write(&path, "%PDF-1.7").unwrap();
        let s = store.insert_source(input(json!({"kind": "pdf", "title": name, "filePath": path, "indexStatus": "ready"}))).unwrap();
        store.plugin_tables(|db| db.execute("UPDATE sources SET added_at = ?2 WHERE id = ?1", params![s.id, added]).map(|_| ()).map_err(e)).unwrap();
        s.id
    };
    let (old, newer, newest) = (pdf("old", 1), pdf("newer", 2), pdf("newest", 3));
    store.insert_source(input(json!({"kind": "reference", "title": "No file"}))).unwrap();
    let plan: String = store
        .read()
        .unwrap()
        .query_row(&format!("EXPLAIN QUERY PLAN SELECT id {} ORDER BY added_at DESC LIMIT 1", identify::backfill_candidates()), [], |r| r.get(3))
        .unwrap();
    assert!(plan.contains("sources_identify_backfill_v"), "{plan}");
    assert_eq!(store.backfill_status().unwrap().identify, 3);
    assert_eq!(store.next_backfill_identification().unwrap().as_deref(), Some(newest.as_str()));
    store.mark_backfilled(&newest).unwrap();
    assert_eq!(store.next_backfill_identification().unwrap().as_deref(), Some(newer.as_str()));
    assert_eq!(store.backfill_status().unwrap().identify, 2);
    // A library from before the column: the records say `newest` was looked at.
    drop(store);
    let db = Connection::open(dir.path().join("key.db")).unwrap();
    db.execute_batch(&format!("DROP INDEX sources_identify_backfill_v{BACKFILL_VERSION}; ALTER TABLE sources DROP COLUMN identify_backfill;")).unwrap();
    drop(db);
    let store = Store::open(dir.path()).unwrap();
    assert_eq!(store.next_backfill_identification().unwrap().as_deref(), Some(newer.as_str()));
    store.mark_backfilled(&newer).unwrap();
    store.mark_backfilled(&old).unwrap();
    assert_eq!(store.next_backfill_identification().unwrap(), None);
    assert_eq!(store.backfill_status().unwrap().identify, 0);
}

/// Checkpoint C1: annotations a pre-v2 build wrote (a library from before migration 27, rows
/// written raw, bypassing the v2 writer) read as v2 through the app's read paths
/// (`annotations`, which `annotation.highlight.list` reads, and `query_annotations`, which
/// `annotation.query` reads), pass v2 validation, read the same twice and stay v2 written back.
#[test]
fn old_annotation_payloads_read_correctly_as_v2() {
    register_vector_extension();
    let dir = tempfile::tempdir().unwrap();
    // Every colour a reader wrote before the palette, and the palette id it reads as.
    let colours: &[(Option<&str>, &str)] =
        &[(Some("yellow"), "orange"), (Some(" yellow "), "orange"), (None, "orange"), (Some(""), "orange"), (Some("  "), "orange"), (Some("orange"), "orange"), (Some("green"), "green"), (Some("blue"), "blue"), (Some("pink"), "pink"), (Some("purple"), "purple")];
    let dialect = "**bold** _italic_ `code`";
    let pdf_range = json!({"start":{"page":2,"index":4},"end":{"page":2,"index":9}});
    let pdf_pages = json!({"version":1,"pages":[{"page":3,"bounds":[{"left":1.0,"top":2.0,"right":3.0,"bottom":4.0}]}]});
    let web_anchor = json!({"version":1,"kind":"web","selectors":[{"type":"TextQuoteSelector","exact":"forty sites","prefix":"we sample ","suffix":" in all"},{"type":"TextPositionSelector","start":10,"end":21}]});
    let mut old: Vec<(String, Json)> = Vec::new();
    for (i, (colour, _)) in colours.iter().enumerate() {
        let mut p = json!({"id": format!("c{i}"), "documentId": "s", "range": pdf_range, "text": "quote", "createdAt": "2026-01-01T00:00:00Z", "updatedAt": "2026-01-01T00:00:00Z"});
        if let Some(colour) = colour {
            p["color"] = json!(colour);
        }
        old.push((format!("c{i}"), p));
    }
    // The PDF reader: a range highlight with a comment in the old dialect, and its anchored form.
    old.push(("pdf-range".into(), json!({"id":"pdf-range","documentId":"s","range":pdf_range,"text":"quote","color":"yellow","comment":dialect,"createdAt":"t","updatedAt":"t"})));
    old.push(("pdf-pages".into(), json!({"id":"pdf-pages","documentId":"s","range":pdf_range,"anchor":pdf_pages,"text":"quote","color":"blue","createdAt":"t","updatedAt":"t"})));
    // The web reader's text-quote anchor (its `web` form).
    old.push(("web".into(), json!({"id":"web","documentId":"s","text":"forty sites","color":"green","anchor":web_anchor,"comment":dialect,"createdAt":"t","updatedAt":"t"})));
    // The media reader: a time anchor and a region anchor (numbers for dates).
    old.push(("time".into(), json!({"id":"time","documentId":"s","anchor":{"kind":"time","start":12.5,"end":20.0},"text":"said","color":"pink","createdAt":1,"updatedAt":1})));
    old.push(("time-open".into(), json!({"id":"time-open","documentId":"s","anchor":{"kind":"time","start":0.0},"text":"","color":"yellow","createdAt":1,"updatedAt":1})));
    old.push(("region".into(), json!({"id":"region","documentId":"s","anchor":{"kind":"region","x":0.1,"y":0.2,"width":0.3,"height":0.4},"text":"","color":"purple","createdAt":1,"updatedAt":1})));
    // Kinds: the web reader's mark kinds, an unknown spelling, and lists that are not lists.
    old.push(("underline".into(), json!({"id":"underline","documentId":"s","kind":"underline","text":"x","color":"blue","anchor":web_anchor})));
    old.push(("strike".into(), json!({"id":"strike","documentId":"s","kind":"strike","text":"x","color":"blue","anchor":web_anchor})));
    old.push(("odd-kind".into(), json!({"id":"odd-kind","documentId":"s","kind":"squiggly","text":"x","range":pdf_range})));
    old.push(("odd-lists".into(), json!({"id":"odd-lists","documentId":"s","text":"x","range":pdf_range,"tags":"method","mergedFrom":null})));
    {
        let conn = Connection::open(dir.path().join("key.db")).unwrap();
        duplicates::register(&conn).unwrap();
        find::register_database_subject_titles(&conn).unwrap();
        for sql in &MIGRATIONS[..26] {
            conn.execute_batch(sql).unwrap();
        }
        conn.execute_batch("PRAGMA user_version = 26").unwrap();
        conn.execute("INSERT INTO sources(id, kind, title, added_at, updated_at) VALUES ('s', 'pdf', 'Old', 0, 0)", []).unwrap();
        for (n, (id, payload)) in old.iter().enumerate() {
            conn.execute("INSERT INTO annotations(id, source_id, payload, updated_at) VALUES (?1, 's', ?2, ?3)", params![id, payload.to_string(), n as i64]).unwrap();
        }
    }
    let store = Store::open(dir.path()).unwrap();
    let read = store.annotations("s").unwrap();
    assert_eq!(read.len(), old.len());
    let by_id = |list: &[Json], id: &str| list.iter().find(|a| a["id"] == id).unwrap_or_else(|| panic!("{id} not read")).clone();
    let columns = |id: &str| store.db().unwrap().query_row("SELECT kind, color FROM annotations WHERE id = ?", [id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).unwrap();

    // Every one: v2, valid, reads the same twice, keeps what its reader wrote.
    assert_eq!(store.annotations("s").unwrap(), read, "reading twice is stable");
    for (id, payload) in &old {
        let a = by_id(&read, id);
        assert_eq!(a["v"], 2, "{id}");
        assert!(a["tags"].is_array() && a["mergedFrom"].is_array(), "{id}: {a}");
        let typed = annotations::validate(a.clone()).unwrap_or_else(|err| panic!("{id}: {err}"));
        assert_eq!(typed.to_json(), a, "{id}: validation changes nothing");
        assert_eq!(annotations::upgrade(a.clone()), a, "{id}: upgrading again changes nothing");
        for field in ["documentId", "text", "comment", "range", "createdAt", "updatedAt"] {
            assert_eq!(a.get(field), payload.get(field), "{id}: {field} kept");
        }
    }

    // Colours: each old name is its palette id, in the payload and in the column.
    for (i, (colour, palette)) in colours.iter().enumerate() {
        let id = format!("c{i}");
        assert_eq!(by_id(&read, &id)["color"], *palette, "{colour:?}");
        assert_eq!(columns(&id), ("highlight".to_string(), palette.to_string()), "{colour:?}");
    }

    // Kinds: none is a highlight, a region anchor is a region, a kind it knows is kept.
    for (id, kind) in [("pdf-range", "highlight"), ("pdf-pages", "highlight"), ("web", "highlight"), ("time", "highlight"), ("region", "region"), ("underline", "underline"), ("strike", "strike"), ("odd-kind", "highlight")] {
        assert_eq!(by_id(&read, id)["kind"], kind, "{id}");
        assert_eq!(columns(id).0, kind, "{id}");
    }

    // Anchors: the tagged union.
    let typed = |id: &str| annotations::validate(by_id(&read, id)).unwrap();
    let range = typed("pdf-range");
    assert_eq!((range.anchor_kind(), range.page(), range.anchor.is_none()), (Some("pdf-text"), Some(2), true), "a range highlight is anchored by its range");
    let pages = typed("pdf-pages");
    assert_eq!((pages.anchor_kind(), pages.page()), (Some("pdf-text"), Some(3)));
    let mut expected = pdf_pages.clone();
    expected["kind"] = json!("pdf-text");
    assert_eq!(pages.anchor.as_ref().unwrap(), &expected, "pages and bounds kept, kind added");
    let web = typed("web");
    assert_eq!((web.anchor_kind(), web.anchor.as_ref().unwrap()), (Some("web"), &web_anchor), "the web reader's text-quote anchor is kept as written");
    assert_eq!(typed("time").anchor.unwrap(), json!({"kind":"time","start":12.5,"end":20.0}));
    assert_eq!(typed("time-open").anchor.unwrap(), json!({"kind":"time","start":0.0}));
    assert_eq!(typed("region").anchor_kind(), Some("region"));

    // Comments in the old dialect are note Markdown as they stand.
    assert_eq!(by_id(&read, "pdf-range")["comment"], dialect);
    assert_eq!(by_id(&read, "web")["comment"], dialect);

    // Missing or malformed lists read as empty.
    let lists = by_id(&read, "odd-lists");
    assert_eq!((lists["tags"].clone(), lists["mergedFrom"].clone()), (json!([]), json!([])));

    // annotation.query reads the same v2 payloads and filters old rows by their palette ids.
    let page = store.query_annotations(&annotations::Query { limit: Some(2000), ..Default::default() }).unwrap();
    assert_eq!(page.total, old.len());
    for found in &page.items {
        assert_eq!(found.annotation, by_id(&read, found.annotation["id"].as_str().unwrap()));
    }
    let ids = |q: annotations::Query| {
        let mut ids: Vec<String> = store.query_annotations(&q).unwrap().items.into_iter().map(|f| f.annotation["id"].as_str().unwrap().to_string()).collect();
        ids.sort();
        ids
    };
    assert_eq!(ids(annotations::Query { colors: vec!["pink".into()], ..Default::default() }), ["c8", "time"]);
    assert_eq!(ids(annotations::Query { kinds: vec!["region".into()], ..Default::default() }), ["region"]);
    assert_eq!(ids(annotations::Query { text: Some("italic".into()), ..Default::default() }), ["pdf-range", "web"]);
    // Orange: every no-colour, blank or yellow row, and the one written orange.
    assert_eq!(ids(annotations::Query { colors: vec!["orange".into()], ..Default::default() }), ["c0", "c1", "c2", "c3", "c4", "c5", "odd-kind", "odd-lists", "pdf-range", "time-open"]);

    // Written back as read, they stay v2 and read the same.
    store.apply_annotations("s", &read, &[]).unwrap();
    let raw: Vec<Json> = {
        let db = store.db().unwrap();
        let mut s = db.prepare("SELECT payload FROM annotations WHERE source_id = 's'").unwrap();
        s.query_map([], |r| r.get::<_, String>(0)).unwrap().map(|p| serde_json::from_str(&p.unwrap()).unwrap()).collect()
    };
    assert!(raw.iter().all(|p| p["v"] == 2), "stored as v2");
    let again = store.annotations("s").unwrap();
    for a in &read {
        assert_eq!(&by_id(&again, a["id"].as_str().unwrap()), a);
    }
}


/// A colour with spaces round it (" blue ") reads as "blue", and the `color` column agrees, so a
/// filter by blue finds it: on a library migrated from before 027 (027 trims) and on one that
/// already ran 027 when it copied the colour untrimmed (030 trims those rows).
#[test]
fn untrimmed_annotation_colours_filter_by_their_palette_id() {
    register_vector_extension();
    // A library at `version` holding raw rows: (id, payload colour, colour column as an old 027 left it).
    let library = |version: usize, rows: &[(&str, &str, Option<&str>)]| {
        let dir = tempfile::tempdir().unwrap();
        let conn = Connection::open(dir.path().join("key.db")).unwrap();
        duplicates::register(&conn).unwrap();
        find::register_database_subject_titles(&conn).unwrap();
        for sql in &MIGRATIONS[..version] {
            conn.execute_batch(sql).unwrap();
        }
        conn.execute_batch(&format!("PRAGMA user_version = {version}")).unwrap();
        conn.execute("INSERT INTO sources(id, kind, title, added_at, updated_at) VALUES ('s', 'pdf', 'Old', 0, 0)", []).unwrap();
        for (n, (id, colour, column)) in rows.iter().enumerate() {
            let payload = json!({"id": id, "documentId": "s", "range": {"start": {"page": 1, "index": 0}, "end": {"page": 1, "index": 4}}, "text": "quote", "color": colour});
            conn.execute("INSERT INTO annotations(id, source_id, payload, updated_at) VALUES (?1, 's', ?2, ?3)", params![id, payload.to_string(), n as i64]).unwrap();
            if let Some(column) = column {
                conn.execute("UPDATE annotations SET color = ?2 WHERE id = ?1", params![id, column]).unwrap();
            }
        }
        dir
    };
    let check = |dir: &tempfile::TempDir| {
        let store = Store::open(dir.path()).unwrap();
        let colour = |id: &str| store.db().unwrap().query_row("SELECT color FROM annotations WHERE id = ?", [id], |r| r.get::<_, String>(0)).unwrap();
        let ids = |c: &str| {
            let mut ids: Vec<String> = store.query_annotations(&annotations::Query { colors: vec![c.into()], ..Default::default() }).unwrap().items.into_iter().map(|f| f.annotation["id"].as_str().unwrap().to_string()).collect();
            ids.sort();
            ids
        };
        assert_eq!((colour("spaced"), colour("tabbed"), colour("yellow"), colour("plain")), ("blue".into(), "green".into(), "orange".into(), "blue".into()));
        assert_eq!(ids("blue"), ["plain", "spaced"]);
        assert_eq!(ids("green"), ["tabbed"]);
        assert_eq!(ids("orange"), ["yellow"]);
        let read = store.annotations("s").unwrap();
        assert!(read.iter().all(|a| a["color"].as_str() == Some(colour(a["id"].as_str().unwrap()).as_str())), "payload and column agree");
    };
    // From before 027: 027 copies the colour trimmed.
    check(&library(26, &[("spaced", " blue ", None), ("tabbed", "\tgreen", None), ("yellow", " yellow ", None), ("plain", "blue", None)]));
    // 027 already ran and left the colour untrimmed: 030 trims it.
    check(&library(29, &[("spaced", " blue ", Some(" blue ")), ("tabbed", "\tgreen", Some("\tgreen")), ("yellow", " yellow ", Some(" yellow ")), ("plain", "blue", Some("blue"))]));
}

fn front_layout(title: &str) -> String {
    json!({
        "engine": "layout-v4", "pageCount": 1, "markdown": "", "blocks": [],
        "front": {
            "title": title,
            "authors": ["Jane Smith", "Wei Zhang"],
            "affiliations": ["Department of Economics, University of Oslo"],
            "abstract": "We study whether cash transfers improve child health.",
            "keywords": ["cash transfers"]
        }
    })
    .to_string()
}

#[test]
fn the_first_page_fills_a_pdf_named_by_its_file_once_no_lookup_is_pending() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let pdf = store.insert_source(input(json!({"kind": "pdf", "title": "smith2020_final", "filePath": "/tmp/smith2020_final.pdf"}))).unwrap();
    store.set_identification(&pdf.id, &Identification { placeholder: Some("smith2020_final".into()), ..Default::default() }).unwrap();
    store.set_structure(&pdf.id, "h1", "layout-v4", &front_layout("Cash transfers and child health")).unwrap();
    store.queue_lookup(&pdf.id).unwrap();
    assert!(store.fill_from_first_page(&pdf.id).unwrap().is_empty(), "a lookup is pending: it fills better");
    // The lookup found nothing: the first page fills what is empty.
    store.enrichment_failed(&pdf.id, "not_found", "no match", None).unwrap();
    let filled = store.source(&pdf.id).unwrap().unwrap();
    assert_eq!(filled.title(), "Cash transfers and child health");
    assert_eq!(filled.creators.iter().filter_map(|c| c.family.clone()).collect::<Vec<_>>(), ["Smith", "Zhang"]);
    assert_eq!(filled.field("abstract"), Some("We study whether cash transfers improve child health."));
    assert!(store.fill_from_first_page(&pdf.id).unwrap().is_empty(), "nothing left to fill");
}

#[test]
fn the_first_page_of_another_work_fills_nothing_and_known_authors_stay() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let other = store.insert_source(input(json!({"kind": "pdf", "title": "Income and health over the life course", "filePath": "/tmp/a.pdf"}))).unwrap();
    store.set_structure(&other.id, "h1", "layout-v4", &front_layout("Supplementary material")).unwrap();
    assert!(store.fill_from_first_page(&other.id).unwrap().is_empty());
    assert_eq!(store.source(&other.id).unwrap().unwrap().field("abstract"), None);

    let same = store
        .insert_source(input(json!({"kind": "pdf", "title": "Cash transfers and child health", "filePath": "/tmp/b.pdf", "creators": [{"family": "Smith", "given": "J."}]})))
        .unwrap();
    store.set_structure(&same.id, "h2", "layout-v4", &front_layout("Cash Transfers and Child Health.")).unwrap();
    // A title and an author queue a title lookup; once it finds nothing the page fills.
    assert!(store.fill_from_first_page(&same.id).unwrap().is_empty());
    store.enrichment_failed(&same.id, "not_found", "no match", None).unwrap();
    let same = store.source(&same.id).unwrap().unwrap();
    assert_eq!(same.field("abstract"), Some("We study whether cash transfers improve child health."));
    assert_eq!(same.creators.len(), 1, "the library's authors stay");
    assert_eq!(same.title(), "Cash transfers and child health");
}

#[test]
fn a_typed_query_filters_as_the_search_field_does_and_facets_name_journals_and_authors() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    for (title, journal, family, year) in [
        ("Why inequality could spread COVID-19", "The Lancet Public Health", "Ahmed", 2020),
        ("High-quality health systems", "The Lancet Global Health", "Kruk", 2018),
        ("Screening for retinopathy", "Diabetes Care", "Verbraak", 2019),
    ] {
        store.insert_source(input(json!({"kind": "reference", "title": title, "containerTitle": journal, "creators": [{"family": family, "given": "A."}], "year": year}))).unwrap();
    }
    let titles = |q: &str| {
        let page = store.list_sources(&ListQuery { query: Some(q.into()), ..Default::default() }).unwrap();
        let mut t: Vec<String> = page.items.iter().map(|s| s.title().to_string()).collect();
        t.sort();
        t
    };
    assert_eq!(titles("journal:lancet"), ["High-quality health systems", "Why inequality could spread COVID-19"]);
    assert_eq!(titles("journal:lancet year:2019..2021"), ["Why inequality could spread COVID-19"]);
    assert_eq!(titles("-journal:lancet"), ["Screening for retinopathy"]);
    // Words that are no filter are searched as text.
    assert_eq!(titles("journal:lancet inequality"), ["Why inequality could spread COVID-19"]);

    let facets = store.facets(&ListQuery { query: Some("journal:lancet".into()), ..Default::default() }).unwrap();
    let journals: Vec<&str> = facets.journals.iter().map(|f| f.value.as_str()).collect();
    assert_eq!(journals.len(), 2);
    assert!(journals.iter().all(|j| j.contains("Lancet")), "{journals:?}");
    assert!(store.facets(&ListQuery::default()).unwrap().journals.iter().any(|f| f.value == "Diabetes Care" && f.count == 1));
    let authors = store.facets(&ListQuery::default()).unwrap().authors;
    assert!(authors.iter().any(|a| a.value.contains("Verbraak") && a.id.is_some()), "{authors:?}");
    // An id from the facets filters by that person (or journal), as the sidebar does.
    let verbraak = authors.iter().find(|a| a.value.contains("Verbraak")).and_then(|a| a.id.clone()).unwrap();
    assert_eq!(titles(&format!("author:{verbraak}")), ["Screening for retinopathy"]);
    assert!(titles("journal:4220fee3122180d0c58ec084").is_empty());
    // OR across fields, typed or as a group with no field of its own.
    assert_eq!(titles(&format!("journal:diabetes OR author:{verbraak} OR author:kruk")), ["High-quality health systems", "Screening for retinopathy"]);
    let group: crate::Filter = serde_json::from_value(json!({"any": [{"field": "container", "value": "diabetes"}, {"field": "creator", "value": "kruk"}]})).unwrap();
    let page = store.list_sources(&ListQuery { filters: vec![group], ..Default::default() }).unwrap();
    assert_eq!(page.items.len(), 2);
}
