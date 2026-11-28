//! key-docx-host: framed stdio protocol (or `--dev-ws <port>`).

use std::sync::Arc;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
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
