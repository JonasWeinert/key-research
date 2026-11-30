//! Rust's own Save preview for every committed browser corpus fixture, for the extension's
//! end-to-end panel test (`extensions/key-browser/test/corpus-headless.mjs`).
//!
//! cargo run -p key-store --example web_meta_previews -- <fixtures dir> <output.json>
//!
//! Each fixture is previewed against an empty temporary library with no registry lookup, so
//! the answer is exactly what the page's own metadata yields.
use serde_json::{Map, Value, json};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args().skip(1);
    let (Some(dir), Some(out)) = (args.next(), args.next()) else {
        return Err("usage: web_meta_previews <fixtures dir> <output.json>".into());
    };
    let library = tempfile::tempdir()?;
    let store = key_store::Store::open(library.path())?;
    let mut previews = Map::new();
    let mut paths: Vec<_> = std::fs::read_dir(&dir)?.map(|e| e.map(|e| e.path())).collect::<Result<_, _>>()?;
    paths.sort();
    for path in paths.into_iter().filter(|p| p.to_string_lossy().ends_with(".expected.json")) {
        let expected: Value = serde_json::from_str(&std::fs::read_to_string(&path)?)?;
        let name = expected["name"].as_str().ok_or("fixture without a name")?;
        let html_path = std::path::Path::new(&dir).join(format!("{name}.html"));
        if expected["expected"].is_null() || !html_path.exists() {
            continue;
        }
        let url = expected["url"].as_str().ok_or("fixture without a URL")?;
        let html = std::fs::read_to_string(&html_path)?;
        let preview = key_store::web_meta::preview::preview(&store, &html, url, false, |_| Ok(None))?;
        previews.insert(name.into(), json!({ "url": url, "preview": preview }));
    }
    std::fs::write(&out, serde_json::to_vec_pretty(&Value::Object(previews))?)?;
    Ok(())
}
