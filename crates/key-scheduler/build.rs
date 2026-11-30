// Embeds the first-party manifests (plugins/first-party/*.json, and the packages'
// plugins/org.key.*/manifest.json): the ledger registers every first-party plugin from them
// until the kernel's registry (K1) hands registrations over.
use std::{env, fs, path::PathBuf};

fn main() {
    let dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap()).join("../../plugins/first-party");
    println!("cargo:rerun-if-changed={}", dir.display());
    let mut names: Vec<_> = fs::read_dir(&dir).map(|d| d.filter_map(|e| e.ok()).map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| x == "json")).collect()).unwrap_or_default();
    let root = dir.join("..");
    println!("cargo:rerun-if-changed={}", root.display());
    for entry in fs::read_dir(&root).into_iter().flatten().filter_map(|e| e.ok()) {
        let manifest = entry.path().join("manifest.json");
        if entry.file_name().to_string_lossy().starts_with("org.key.") && manifest.is_file() {
            names.push(manifest);
        }
    }
    names.sort();
    let mut out = String::from("pub const MANIFESTS: &[&str] = &[\n");
    for path in names {
        println!("cargo:rerun-if-changed={}", path.display());
        out.push_str(&format!("    include_str!({:?}),\n", path.canonicalize().unwrap()));
    }
    out.push_str("];\n");
    fs::write(PathBuf::from(env::var("OUT_DIR").unwrap()).join("manifests.rs"), out).unwrap();
}
