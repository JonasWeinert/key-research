//! Times the store queries that run on every status poll and indexer tick, and the library's
//! keyword search.
//! cargo run -p key-store --example timing -- <workspace>/.key
use std::time::Instant;

fn main() {
    let dir = std::env::args().nth(1).expect("workspace .key directory");
    let store = key_store::Store::open(&dir).expect("open store");
    let started = Instant::now();
    let missing = store.chunks_without_vectors(64).unwrap().len();
    println!("chunks_without_vectors: {missing} in {:.0?}", started.elapsed());
    let started = Instant::now();
    let count = store.vector_count().unwrap();
    println!("vector_count: {count} in {:.0?}", started.elapsed());
    let started = Instant::now();
    let page = store.list_sources(&key_store::ListQuery { limit: Some(0), ..Default::default() }).unwrap();
    println!("status counts: {} in {:.0?}", page.counts.all, started.elapsed());
    let started = Instant::now();
    let page = store.list_sources(&key_store::ListQuery { limit: Some(0), ..Default::default() }).unwrap();
    let count = store.vector_count().unwrap();
    println!("again, unless the library changed meanwhile: {} and {count} in {:.0?}", page.counts.all, started.elapsed());
    let started = Instant::now();
    let references = store.references_activity().unwrap().is_some();
    println!("references_activity: {references} in {:.0?}", started.elapsed());
    let started = Instant::now();
    let queued = store.enrichment_queue(true).unwrap();
    println!("enrichment_queue: {queued} in {:.0?}", started.elapsed());
    let started = Instant::now();
    let backfill = store.backfill_status().unwrap();
    println!("backfill_status: {}+{} in {:.0?}", backfill.identify, backfill.lookup, started.elapsed());
    let started = Instant::now();
    let next = store.next_backfill_identification().unwrap();
    println!("next_backfill_identification: {} in {:.0?}", next.is_some(), started.elapsed());
    for typed in ["mo", "moh", "palma", "health", "2021", "covid"] {
        let started = Instant::now();
        let found = store.suggest(typed, &key_store::ListQuery::default(), 5).unwrap();
        let shown: Vec<String> = found.iter().take(6).map(|s| format!("{}:{}({})", s.filter.field, s.label, s.count)).collect();
        println!("suggest {typed:>7}: {} in {:.0?}  {}", found.len(), started.elapsed(), shown.join(", "));
    }
    // The large-library suite's queries, and its probe during indexing.
    for text in ["income inequality", "moraine glacier", "klbdoc5p1", "randomised trial outcome", "coastal fisheries policy", "income policy"] {
        let query = key_store::SearchQuery {
            text: text.into(),
            mode: Some("keyword".into()),
            passages_per_source: Some(3),
            filter: key_store::ListQuery { limit: Some(60), scope: Some("all".into()), ..Default::default() },
        };
        let started = Instant::now();
        let found = store.search(&query, None).unwrap();
        println!("search {text:>26}: {} hits, {} passages in {} ms", found.hits.len(), found.keyword_passages, started.elapsed().as_millis());
    }
    // Hybrid, with a stored passage's vector standing in for the query's.
    let db = rusqlite::Connection::open(std::path::Path::new(&dir).join("key.db")).expect("open key.db");
    let Ok(blob) = db.query_row("SELECT embedding FROM chunk_vectors LIMIT 1 OFFSET 1000", [], |r| r.get::<_, Vec<u8>>(0)) else { return };
    let vector: Vec<f32> = blob.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect();
    for text in ["income inequality", "moraine glacier", "klbdoc5p1", "randomised trial outcome", "coastal fisheries policy"] {
        let query = key_store::SearchQuery {
            text: text.into(),
            mode: Some("hybrid".into()),
            passages_per_source: Some(3),
            filter: key_store::ListQuery { limit: Some(60), scope: Some("all".into()), ..Default::default() },
        };
        let started = Instant::now();
        let found = store.search(&query, Some(&vector)).unwrap();
        println!("hybrid {text:>26}: {} hits, {} + {} passages in {} ms", found.hits.len(), found.keyword_passages, found.semantic_passages, started.elapsed().as_millis());
    }
}
