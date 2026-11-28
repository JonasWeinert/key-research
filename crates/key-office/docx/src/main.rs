//! key-docx-host: framed stdio protocol (or `--dev-ws <port>`, or `--extract <path>`).

use std::sync::Arc;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    // Headless: one document's text and headings as JSON, for Key's search index.
    if let Some(i) = args.iter().position(|a| a == "--extract") {
        key_docx_host::extract::lower_priority();
        let Some(path) = args.get(i + 1) else {
            eprintln!("key-docx-host: --extract needs a path");
            std::process::exit(2);
        };
        match key_docx_host::extract::extract_path(std::path::Path::new(path)) {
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
        if let Err(e) = key_docx_host::ws::serve(port) {
            eprintln!("key-docx-host: {e}");
            std::process::exit(1);
        }
        return;
    }
    let sink = Arc::new(key_docx_host::ipc::Stdout::new());
    let host = key_docx_host::host::Host::start(sink);
    let mut input = std::io::stdin().lock();
    loop {
        match key_docx_host::ipc::read_request(&mut input) {
            Ok(Some((env, bin))) => host.handle(env, bin),
            Ok(None) => break,
            Err(e) => {
                eprintln!("key-docx-host: {e}");
                std::process::exit(1);
            }
        }
    }
    host.close();
    std::process::exit(0);
}
