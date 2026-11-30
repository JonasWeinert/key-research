//! `key-plugin-host --packages <dir> [--packages <dir>…] [--socket <path>]`, supervised by main.
use key_plugin_host::serve::{StdioBridge, serve_stdio};
use key_plugin_host::{Host, discover};
use serde_json::json;
use std::path::PathBuf;
use std::sync::Arc;

fn main() {
    if let Err(error) = run() {
        eprintln!("key-plugin-host: {error}");
        std::process::exit(1);
    }
}

fn run() -> Result<(), String> {
    let mut roots = Vec::new();
    let mut socket = None;
    let mut args = std::env::args().skip(1).peekable();
    // `key-plugin-host digest <dir>`: the canonical content digest a package folder is pinned by.
    if args.peek().map(String::as_str) == Some("digest") {
        let dir = args.nth(1).ok_or("digest needs a package folder")?;
        let loader = key_extension_package::PackageLoader::new(Default::default(), key_extension_package::SignaturePolicy { require_signed_archives: true, allow_unsigned_development_directories: true });
        let package = loader.load_development_directory(&dir, &key_extension_package::DenyAllSignatureVerifier).map_err(|e| e.to_string())?;
        println!("{}", package.content_sha256());
        return Ok(());
    }
    while let Some(flag) = args.next() {
        let value = args.next().ok_or_else(|| format!("{flag} needs a value"))?;
        match flag.as_str() {
            "--packages" => roots.push(PathBuf::from(value)),
            "--socket" => socket = Some(PathBuf::from(value)),
            other => return Err(format!("Unknown option {other}")),
        }
    }
    let bridge = StdioBridge::new(Box::new(std::io::stdout()));
    let host = Arc::new(Host::new(bridge.clone())?);
    let (mut plugins, mut issues) = (Vec::new(), Vec::new());
    for root in &roots {
        let (packages, problems) = discover(root);
        issues.extend(problems);
        for p in packages {
            plugins.push(json!({"id": p.manifest.id, "sha256": p.sha256, "dir": p.dir, "manifest": p.manifest}));
            host.add(p);
        }
    }
    #[cfg(unix)]
    if let Some(path) = &socket {
        key_plugin_host::serve::serve_socket(host.clone(), path).map_err(|e| format!("Cannot open the extractor socket: {e}"))?;
    }
    let packages = json!({"plugins": plugins, "issues": issues});
    serve_stdio(host, bridge, packages, &mut std::io::stdin().lock()).map_err(|e| e.to_string())?;
    if let Some(path) = socket {
        let _ = std::fs::remove_file(path);
    }
    Ok(())
}
