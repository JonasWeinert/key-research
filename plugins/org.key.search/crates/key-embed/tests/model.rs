// Downloads the real model; run with `KEY_EMBED_TEST=1 cargo test -p key-embed`.
use key_embed::{Embedder, ModelDir};

#[test]
fn ranks_documents_by_meaning() {
    if std::env::var_os("KEY_EMBED_TEST").is_none() {
        return;
    }
    let dir = ModelDir::from_env();
    dir.models().ensure(key_models::EMBEDDINGS).unwrap();
    let embedder = Embedder::load(&dir).unwrap();
    let docs = [
        ("", "Venus is often called Earth's twin because of its similar size and proximity."),
        ("", "Mars, known for its reddish appearance, is often referred to as the Red Planet."),
        ("", "Jupiter, the largest planet in our solar system, has a prominent red spot."),
    ];
    let documents = embedder.embed_documents(&docs).unwrap();
    let query = embedder.embed_query("Which planet is known as the Red Planet?").unwrap();
    let scores: Vec<f32> = documents.iter().map(|d| d.iter().zip(&query).map(|(a, b)| a * b).sum()).collect();
    println!("scores {scores:?}");
    assert!(scores[1] > scores[0] && scores[1] > scores[2]);
}

/// The bulk server (16 slots, a physical batch's context each, two CPU threads that sleep
/// between GPU jobs) gives the same vectors as the shared server, with two lanes' requests in
/// flight at once; a passage longer than its batch still gets its vector (from the shared one).
#[test]
fn the_bulk_server_matches_the_shared_server_with_requests_in_flight() {
    if std::env::var_os("KEY_EMBED_TEST").is_none() {
        return;
    }
    let dir = ModelDir::from_env();
    dir.models().ensure(key_models::EMBEDDINGS).unwrap();
    let embedder = Embedder::load(&dir).unwrap();
    let texts: Vec<String> = (0..96).map(|i| format!("Passage {i}: rivers fed the towns that grew along them, and floods renewed the soil {i} times.")).collect();
    // About 3,000 tokens (a digit is a token): past the bulk server's batch, within the shared one's slot.
    let long = "0123456789".repeat(300);
    let items: Vec<(&str, &str)> = texts.iter().map(|t| ("Rivers", t.as_str())).chain([("Rivers", long.as_str())]).collect();
    let shared = embedder.embed_documents(&items).unwrap();
    let (a, b) = std::thread::scope(|scope| {
        let first = scope.spawn(|| embedder.embed_bulk(&items[..48]).unwrap());
        let second = scope.spawn(|| embedder.embed_bulk(&items[48..]).unwrap());
        (first.join().unwrap(), second.join().unwrap())
    });
    assert!(embedder.has_bulk_server());
    let bulk: Vec<Vec<f32>> = a.into_iter().chain(b).collect();
    assert_eq!(bulk.len(), shared.len());
    for (x, y) in bulk.iter().zip(&shared) {
        let cosine: f32 = x.iter().zip(y).map(|(a, b)| a * b).sum();
        assert!(cosine > 0.999, "cosine {cosine}");
    }
}
