use key_agent_core::{host::Host, sessions::Store};
use std::{io, path::PathBuf};
fn run() -> Result<(), String> {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if args.len() != 2 || args[0] != "--data-dir" {
        return Err("Usage: key-agent-host --data-dir <absolute Key data directory>".into());
    }
    let store = Store::open(&PathBuf::from(&args[1]))?;
    Host::new(store)
        .serve(&mut io::stdin().lock(), &mut io::stdout().lock())
        .map_err(|e| e.to_string())
}
fn main() {
    if let Err(error) = run() {
        eprintln!("key-agent-host: {error}");
        std::process::exit(1);
    }
}
