//! Fonts in the kernel (plugins.md §4.2): font packages and the fonts installed on this Mac.
//! A plugin's `contributes.fonts` is installed with its package: every file is checked (inside
//! the package, a real font, under 16 MB) and copied into Key's font store
//! (`<data>/fonts/<sha256>.<ext>`), so the shell serves the verified copy and never the
//! package file. Themes name a font package's family; Settings › Appearance offers both kinds.
//! Nothing is ever fetched: there is no remote font.
use key_plugin_api::{FontRole, Manifest};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

pub const FONT_LIMIT: u64 = 16 * 1024 * 1024;

/// The file's first bytes say it is a TrueType, OpenType or WOFF2 font.
pub fn is_font(path: &Path) -> bool {
    use std::io::Read;
    let mut magic = [0u8; 4];
    std::fs::File::open(path).and_then(|mut f| f.read_exact(&mut magic)).is_ok() && matches!(&magic, [0, 1, 0, 0] | b"OTTO" | b"true" | b"wOF2")
}

/// A package file resolved inside `root` and checked to be a font under the limit.
pub fn verify(root: &Path, rel: &str, owner: &str) -> Result<PathBuf, String> {
    let file = root.join(rel).canonicalize().map_err(|_| format!("{owner} is missing {rel}"))?;
    if !file.starts_with(root) {
        return Err(format!("{owner}: {rel} is outside its package"));
    }
    let size = std::fs::metadata(&file).map(|m| m.len()).unwrap_or(0);
    if size == 0 || size > FONT_LIMIT || !is_font(&file) {
        return Err(format!("{owner}: {rel} is not a font file under 16 MB"));
    }
    Ok(file)
}

/// One face of an installed font: the stored, verified copy.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Face {
    pub weight: u16,
    pub italic: bool,
    pub file: PathBuf,
    pub sha256: String,
}

/// A font package's family as the kernel installed it, or why it could not.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledFont {
    pub plugin: String,
    pub family: String,
    /// Empty: every role.
    pub roles: Vec<FontRole>,
    pub license: String,
    pub faces: Vec<Face>,
    pub problem: Option<String>,
}

impl InstalledFont {
    pub fn suits(&self, role: FontRole) -> bool {
        self.roles.is_empty() || self.roles.contains(&role)
    }
}

/// Installs every declared plugin's font packages. With a store folder the verified files are
/// copied there under their hash (files no package names any more are removed); without one
/// (tests) the verified package file itself is used.
pub fn install(manifests: &[(&Manifest, Option<PathBuf>)], store: Option<&Path>) -> Vec<InstalledFont> {
    let mut out = Vec::new();
    let mut kept = std::collections::BTreeSet::new();
    for (m, root) in manifests {
        for font in &m.contributes.fonts {
            let owner = format!("{} ({})", font.family, m.name);
            let faces = root
                .as_ref()
                .and_then(|r| r.canonicalize().ok())
                .ok_or_else(|| format!("{owner}: its package folder is not installed"))
                .and_then(|root| {
                    font.files
                        .iter()
                        .map(|f| {
                            let file = verify(&root, &f.path, &owner)?;
                            let bytes = std::fs::read(&file).map_err(|e| format!("{owner}: {e}"))?;
                            let sha256 = format!("{:x}", Sha256::digest(&bytes));
                            let file = match store {
                                Some(dir) => {
                                    let ext = file.extension().and_then(|e| e.to_str()).unwrap_or("ttf").to_ascii_lowercase();
                                    let stored = dir.join(format!("{sha256}.{ext}"));
                                    let same = std::fs::read(&stored).is_ok_and(|b| format!("{:x}", Sha256::digest(&b)) == sha256);
                                    if !same {
                                        std::fs::create_dir_all(dir).map_err(|e| format!("{owner}: {e}"))?;
                                        let tmp = stored.with_extension("tmp");
                                        std::fs::write(&tmp, &bytes).and_then(|_| std::fs::rename(&tmp, &stored)).map_err(|e| format!("{owner}: {e}"))?;
                                    }
                                    kept.insert(stored.clone());
                                    stored
                                }
                                None => file,
                            };
                            Ok(Face { weight: f.weight, italic: f.italic, file, sha256 })
                        })
                        .collect::<Result<Vec<_>, String>>()
                });
            let (faces, problem) = match faces {
                Ok(faces) => (faces, None),
                Err(problem) => (Vec::new(), Some(problem)),
            };
            out.push(InstalledFont { plugin: m.id.clone(), family: font.family.clone(), roles: font.roles.clone(), license: font.license.clone(), faces, problem });
        }
    }
    if let Some(dir) = store {
        for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            if !kept.contains(&entry.path()) {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
    out
}

/// A stored face is still the file that was verified (its hash), else the reason.
pub fn intact(font: &InstalledFont) -> Result<(), String> {
    for face in &font.faces {
        let ok = std::fs::read(&face.file).is_ok_and(|b| format!("{:x}", Sha256::digest(&b)) == face.sha256);
        if !ok {
            return Err(format!("{}: a stored font file changed or is gone; reinstall its plugin", font.family));
        }
    }
    Ok(())
}

/// The font families installed on this Mac (`NSFontManager`), without hidden system families.
/// Empty off macOS or off the main thread.
pub fn system_families() -> Vec<String> {
    #[cfg(target_os = "macos")]
    {
        use objc2_app_kit::NSFontManager;
        let Some(mtm) = objc2::MainThreadMarker::new() else { return Vec::new() };
        let mut out: Vec<String> = NSFontManager::sharedFontManager(mtm).availableFontFamilies().iter().map(|s| s.to_string()).filter(|s| !s.starts_with('.') && valid_family(s)).collect();
        out.sort_by_key(|s| s.to_lowercase());
        out.dedup();
        out
    }
    #[cfg(not(target_os = "macos"))]
    Vec::new()
}

/// A family the shell may name in a custom property: letters, digits, spaces and hyphens.
pub fn valid_family(family: &str) -> bool {
    !family.trim().is_empty() && family.len() <= 64 && family.chars().all(|ch| ch.is_alphanumeric() || ch == ' ' || ch == '-')
}
