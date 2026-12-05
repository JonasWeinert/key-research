// The shared search server stops once nobody used it for a while and starts again on the next
// query. Needs the real model and llama-server: run with
// `KEY_EMBED_TEST=1 KEY_LLAMA_SERVER=<llama/llama-server> cargo test -p key-embed --test idle -- --nocapture`.
use key_embed::{Embedder, ModelDir};
use std::time::{Duration, Instant};

#[test]
fn the_shared_server_stops_when_unused_and_the_next_query_starts_it_again() {
    if std::env::var_os("KEY_EMBED_TEST").is_none() {
        return;
    }
    let dir = ModelDir::from_env();
    dir.models().ensure(key_models::EMBEDDINGS).unwrap();
    let started = Instant::now();
    let owner = Embedder::load(&dir).unwrap();
    owner.embed_query("coral reef bleaching").unwrap();
    println!("start to first answer: {} ms", started.elapsed().as_millis());
    // A second host in the same models folder uses the same server.
    let other = Embedder::load(&dir).unwrap();
    assert!(!other.has_own_server(), "the second host shares the running server");
    other.embed_query("ocean warming").unwrap();
    // Used just now (by either host): it stays.
    assert!(!owner.idle_for(Duration::from_secs(60)) && !other.idle_for(Duration::from_secs(60)), "the ledger's unload waits too");
    assert!(owner.idle_for(Duration::ZERO));
    assert!(!owner.stop_server_if_idle(Duration::from_secs(60)));
    assert!(!other.stop_server_if_idle(Duration::ZERO), "only the host that started it stops it");
    let pid = owner.server_process().expect("server pid");
    assert!(owner.stop_server_if_idle(Duration::ZERO));
    assert!(!owner.has_own_server());
    std::thread::sleep(Duration::from_millis(300));
    assert!(std::process::Command::new("kill").args(["-0", &pid.to_string()]).status().map(|s| !s.success()).unwrap_or(true), "the server process ended");
    // The next query starts it again.
    let again = Instant::now();
    owner.embed_query("coral reef bleaching").unwrap();
    println!("restart to first answer: {} ms", again.elapsed().as_millis());
    assert!(owner.has_own_server());
    // The other host's next query finds it (its old port is gone: it reconnects).
    let reconnect = Instant::now();
    other.embed_query("ocean warming").unwrap();
    println!("other host's query after the restart: {} ms", reconnect.elapsed().as_millis());
    key_embed::shutdown();
}
