// The bulk server's physical batch (`KEY_EMBED_BULK_UBATCH`): bulk throughput, how long one bulk
// request keeps the GPU, and a person's query latency on the shared server meanwhile (the GPU
// is one: a long bulk job delays everything else drawn on it). Run once per setting, each with a
// fresh bulk server:
//
//   for u in 8192 2048 1024; do KEY_EMBED_BULK_UBATCH=$u KEY_LLAMA_SERVER=/opt/homebrew/bin/llama-server \
//     KEY_MODEL_DIR=... cargo run --release --example ubatch_bench; done
use key_embed::{Embedder, ModelDir};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

fn passage(i: usize) -> String {
    format!(
        "Passage {i}. Rivers supplied water, food and a road for trade, and settlements that grew along them could feed far more people than those inland. \
         Floods were a hazard, but they also renewed the soil every year, which made the floodplain the most fertile land for miles. {}",
        "Bridges and fords decided where roads crossed, so markets formed at the crossings and towns followed the markets. ".repeat(6)
    )
}

fn percentile(sorted: &[f64], p: f64) -> f64 {
    sorted[((sorted.len() - 1) as f64 * p).round() as usize]
}

fn main() {
    let ubatch = std::env::var("KEY_EMBED_BULK_UBATCH").unwrap_or_else(|_| "default".into());
    let dir = ModelDir::from_env();
    let embedder = Arc::new(Embedder::load(&dir).expect("embedder"));
    embedder.embed_query("warm up").unwrap();
    embedder.embed_bulk(&[("warm", "up")]).unwrap();
    // The same vectors either way: the physical batch changes how the work is cut, not the result.
    let texts: Vec<String> = (0..32).map(passage).collect();
    let items: Vec<(&str, &str)> = texts.iter().map(|t| ("A study of rivers", t.as_str())).collect();
    let (bulk, shared) = (embedder.embed_bulk(&items).unwrap(), embedder.embed_documents(&items).unwrap());
    let least = bulk.iter().zip(&shared).map(|(a, b)| a.iter().zip(b).map(|(x, y)| x * y).sum::<f32>()).fold(1.0f32, f32::min);
    println!("lowest cosine between bulk-server and shared-server vectors: {least:.6}");
    let stop = Arc::new(AtomicBool::new(false));
    let done = Arc::new(AtomicUsize::new(0));
    let requests = Arc::new(Mutex::new(Vec::new()));
    let worker = {
        let (embedder, stop, done, requests) = (embedder.clone(), stop.clone(), done.clone(), requests.clone());
        std::thread::spawn(move || {
            let texts: Vec<String> = (0..32).map(passage).collect();
            let items: Vec<(&str, &str)> = texts.iter().map(|t| ("A study of rivers", t.as_str())).collect();
            while !stop.load(Ordering::SeqCst) {
                let t = Instant::now();
                if embedder.embed_bulk(&items).is_ok() {
                    done.fetch_add(items.len(), Ordering::SeqCst);
                    requests.lock().unwrap().push(t.elapsed().as_secs_f64() * 1000.0);
                }
            }
        })
    };
    std::thread::sleep(Duration::from_millis(1000));
    let started = Instant::now();
    let before = done.load(Ordering::SeqCst);
    let mut times = Vec::new();
    for i in 0..40 {
        let t = Instant::now();
        embedder.embed_query(&format!("fertile floodplain soil {i}")).unwrap();
        times.push(t.elapsed().as_secs_f64() * 1000.0);
        std::thread::sleep(Duration::from_millis(150));
    }
    let span = started.elapsed().as_secs_f64();
    let throughput = (done.load(Ordering::SeqCst) - before) as f64 / span;
    stop.store(true, Ordering::SeqCst);
    worker.join().unwrap();
    times.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let mut requests = requests.lock().unwrap().clone();
    requests.sort_by(|a, b| a.partial_cmp(b).unwrap());
    println!(
        "ubatch {ubatch}: bulk {throughput:.0} passages/s, bulk request (32 passages) p50 {:.0} ms max {:.0} ms; query during bulk p50 {:.1} ms p95 {:.1} ms max {:.1} ms",
        percentile(&requests, 0.5),
        requests.last().copied().unwrap_or(0.0),
        percentile(&times, 0.5),
        percentile(&times, 0.95),
        times.last().unwrap()
    );
}
