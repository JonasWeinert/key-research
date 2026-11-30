//! key-kernel-host --data-dir <dir> --plugins <dir> [--plugin-package <dir>]… [--first-party-package <dir>]… [--secrets-dir <dir> --secrets-backend local|keychain]
use key_kernel::secrets::{Backend, SecretStore};
use key_kernel::{Audit, Bus, Kernel, Permissions, Registry, host::Host};
use std::path::PathBuf;

const AUDIT_LIMIT: u64 = 8 * 1024 * 1024;
const EVENTS_LIMIT: u64 = 8 * 1024 * 1024;

fn run() -> Result<(), String> {
    // Mail compose's one-shot helper (key_kernel::native::mac): its own run loop.
    #[cfg(target_os = "macos")]
    {
        let argv: Vec<String> = std::env::args().skip(1).collect();
        if argv.first().map(String::as_str) == Some("--os-helper") {
            std::process::exit(key_kernel::native::mac::helper_main(argv.get(1).map_or("", String::as_str)));
        }
    }
    let mut data = None;
    let mut plugins = None;
    let mut packages = Vec::new();
    let mut first_party = Vec::new();
    let mut secrets_dir = None;
    let mut backend = Backend::Local;
    let mut args = std::env::args_os().skip(1);
    while let Some(flag) = args.next() {
        let value = args.next().ok_or("Each option needs a value")?;
        match flag.to_str() {
            Some("--data-dir") => data = Some(PathBuf::from(value)),
            Some("--plugins") => plugins = Some(PathBuf::from(value)),
            // A third-party plugin package in developer mode (K5); repeatable.
            Some("--plugin-package") => packages.push(PathBuf::from(value)),
            // One of Key's own WASM plugin packages (plugins/packages, K8); repeatable.
            Some("--first-party-package") => first_party.push(PathBuf::from(value)),
            Some("--secrets-dir") => secrets_dir = Some(PathBuf::from(value)),
            Some("--secrets-backend") => {
                backend = match value.to_str() {
                    Some("keychain") => Backend::Keychain,
                    Some("local") => Backend::Local,
                    _ => return Err("--secrets-backend is local or keychain".into()),
                }
            }
            _ => return Err("Usage: key-kernel-host --data-dir <dir> --plugins <dir> [--plugin-package <dir>]… [--first-party-package <dir>]… [--secrets-dir <dir> --secrets-backend local|keychain]".into()),
        }
    }
    let data = data.filter(|d| d.is_absolute()).ok_or("--data-dir must be absolute")?;
    let plugins = plugins.ok_or("--plugins is required")?;
    let registry = Registry::load_with(&plugins, &packages, &first_party).map_err(|e| format!("Cannot read plugins: {e}"))?;
    let audit = Audit::open(data.join("audit.jsonl"), AUDIT_LIMIT).unwrap_or_else(|_| Audit::memory());
    let bus = Bus::open(data.clone(), EVENTS_LIMIT).unwrap_or_else(|_| Bus::memory());
    let kernel = Kernel::open(registry, audit, Some(data.join("plugins.json")), bus).with_permissions(Permissions::open(data.join("permissions.json")));
    let secrets = secrets_dir.map(|dir| SecretStore::open(dir, backend));
    Host::new(kernel, secrets).serve(&mut std::io::stdin().lock(), &mut std::io::stdout().lock()).map_err(|e| e.to_string())
}

fn main() {
    if let Err(error) = run() {
        eprintln!("key-kernel-host: {error}");
        std::process::exit(1);
    }
}
