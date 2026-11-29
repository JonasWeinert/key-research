//! key-office-host: one process for Key's office editors (DOCX and PPTX) on one renderer.
//! Framed stdio protocol (default), `--dev-ws <port>` for the UI harnesses, or `--extract <path>`
//! (one document's text by section, for Key's search index).
#![deny(clippy::unwrap_used, clippy::expect_used)]

use std::sync::Arc;

use key_office_kit::host::{Router, StartBackend};
use key_office_kit::ipc::Sink;

/// The engines, in order: the first answers requests that name no document and no format.
const ENGINES: &[StartBackend] = &[key_office_docx::start, key_office_pptx::start];

fn start(sink: Arc<dyn Sink>) -> Router {
    Router::new(sink, ENGINES)
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    // Headless: no command threads, no renderer.
    if let Some(i) = args.iter().position(|a| a == "--extract") {
        key_office_kit::lower_priority();
        let Some(path) = args.get(i + 1) else {
            eprintln!("key-office-host: --extract needs a path");
            std::process::exit(2);
        };
        match extract(std::path::Path::new(path)) {
            Ok(v) => {
                use std::io::Write;
                let mut out = std::io::stdout().lock();
                if serde_json::to_writer(&mut out, &v).is_err() || out.write_all(b"\n").and_then(|()| out.flush()).is_err() {
                    std::process::exit(1);
                }
                std::process::exit(0);
            }
            Err(e) => {
                eprintln!("{e}");
                std::process::exit(1);
            }
        }
    }
    if let Some(i) = args.iter().position(|a| a == "--dev-ws") {
        let port = args.get(i + 1).and_then(|p| p.parse::<u16>().ok()).unwrap_or(8790);
        if let Err(e) = key_office_kit::ws::serve(port, start) {
            eprintln!("key-office-host: {e}");
            std::process::exit(1);
        }
        return;
    }
    std::process::exit(key_office_kit::host::run_stdio(start, "key-office-host"));
}

/// `--extract`: the engine that opens the file, by extension (DOCX's when none does: it also
/// reads files by their content).
fn extract(path: &std::path::Path) -> Result<serde_json::Value, String> {
    let ext = path.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
    if key_office_pptx::EXTENSIONS.contains(&ext.as_str()) {
        return key_office_pptx::extract(path);
    }
    key_office_docx::extract::extract_path(path)
}
