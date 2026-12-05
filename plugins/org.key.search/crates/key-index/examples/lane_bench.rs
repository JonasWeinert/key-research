//! The vector lane on a copy of a real library: every passage loses its vector, the indexer
//! starts as the host starts it, and the lane gives them back. Prints vectors per second from
//! the first new vector until none waits, and the person's query times meanwhile (the shared
//! server, every half second; a query past `key_embed::QUERY_TIMEOUT` searches by keywords).
//! Needs the search model and a llama-server (`KEY_LLAMA_SERVER`, or `llama/` beside the binary).
//!
//!   KEY_LLAMA_SERVER=target/backend/release/llama/llama-server \
//!     cargo run --release --example lane_bench -- <workspace>/.key [max seconds]
use key_embed::ModelDir;
use key_index::{Indexer, PageText, PdfText};
use key_store::Store;
use std::{
    path::Path,
    sync::Arc,
    time::{Duration, Instant},
};

struct NoPdf;

impl PdfText for NoPdf {
    fn pages(&self, _: &Path, _: &str, _: &dyn Fn(usize, usize)) -> key_index::Result<Vec<PageText>> {
        Ok(Vec::new())
    }
}

fn main() {
    let mut args = std::env::args().skip(1);
    let source = args.next().expect("workspace .key directory");
    let limit = Duration::from_secs(args.next().and_then(|s| s.parse().ok()).unwrap_or(1800));
    let dir = tempfile::tempdir().unwrap();
    {
        let from = rusqlite::Connection::open(Path::new(&source).join("key.db")).unwrap();
        from.execute(&format!("VACUUM INTO '{}'", dir.path().join("key.db").display()), []).unwrap();
    }
    // The store registers the vector extension for every connection this process opens.
    let store = Store::open(dir.path()).unwrap();
    rusqlite::Connection::open(dir.path().join("key.db")).unwrap().execute_batch("DELETE FROM chunk_vectors; UPDATE chunks SET embedded = 0").unwrap();
    let total = store.unembedded_chunks().unwrap();
    println!("{total} passages wait for vectors");
    // SAFETY: set before any thread of this process reads the environment.
    unsafe { std::env::set_var("KEY_INDEX_START_DELAY_MS", "0") };
    let indexer = Indexer::start(store.clone(), ModelDir::from_env(), Arc::new(NoPdf));
    let started = Instant::now();
    let mut first: Option<(Instant, i64)> = None;
    let mut queries: Vec<f64> = Vec::new();
    let mut missed = 0;
    let mut i = 0;
    loop {
        std::thread::sleep(Duration::from_millis(500));
        let pending = store.unembedded_chunks().unwrap();
        if first.is_none() && pending < total {
            first = Some((Instant::now(), pending));
        }
        if first.is_some() {
            i += 1;
            let asked = Instant::now();
            match indexer.embed_query(&format!("malaria transmission near rivers {i}")) {
                Some(_) => queries.push(asked.elapsed().as_secs_f64() * 1000.0),
                None => missed += 1,
            }
        }
        if pending == 0 || started.elapsed() > limit {
            let (from, at) = first.unwrap_or((started, total));
            let built = at - pending;
            let seconds = from.elapsed().as_secs_f64();
            queries.sort_by(f64::total_cmp);
            let pick = |p: f64| queries.get(((queries.len().max(1) - 1) as f64 * p).round() as usize).copied().unwrap_or(f64::NAN);
            println!(
                "{built} vectors in {seconds:.1} s: {:.1} vectors/s ({pending} still waiting); queries p50 {:.0} ms, p95 {:.0} ms, max {:.0} ms, {missed} past the timeout",
                built as f64 / seconds,
                pick(0.5),
                pick(0.95),
                pick(1.0)
            );
            break;
        }
    }
    indexer.stop();
    key_embed::shutdown();
}
