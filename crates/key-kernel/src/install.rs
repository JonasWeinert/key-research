//! Sideloading (M2): `plugin.install` puts a plugin package the person chose into Key. The
//! kernel reads and checks the package (its manifest validates, it is a `user`-layer plugin
//! outside `org.key.*`, a JS worker or WASM component whose code is in the package, no links,
//! bounded in files and bytes), copies it into `<data-dir>/installed-plugins/<id>/` and declares
//! it turned off: the person turns it on after reading what it asks for. With `dryRun` nothing
//! is copied and the answer is what the install sheet lists (its permissions with reasons).
//! Key loads the folder's packages at every start (`key-kernel-host`, main's plugin runtimes);
//! uninstalling removes the copy, never the folder the person chose.
//!
//! The install records the copy's SHA-256 ([`package_digest`]: every file's package-relative
//! path and content, in path order) and Key checks it before it loads the package, at every
//! start and when the person turns it on: a package whose files changed on disk since is not
//! loaded and stays listed, turned off, with the reason. Installing it again records the new
//! digest.
use crate::Kernel;
use crate::registry::PluginState;
use key_plugin_api::{Layer, Manifest, PermissionRequest, Runtime};
use serde::Serialize;
use std::path::{Path, PathBuf};

/// The folder installed packages are copied into, under the kernel's data folder.
pub const INSTALLED_DIR: &str = "installed-plugins";
/// At most this many files in a package.
pub const MAX_FILES: usize = 2_000;
/// At most this many bytes in a package.
pub const MAX_BYTES: u64 = 64 * 1024 * 1024;

/// What the install sheet shows, and what an install did.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallAnswer {
    pub plugin: String,
    pub name: String,
    pub version: String,
    pub publisher: String,
    pub description: String,
    /// `jsWorker` or `wasm`.
    pub runtime: String,
    pub permissions: Vec<PermissionRequest>,
    /// The seams it uses (`consumes`) and offers (`provides`).
    pub consumes: Vec<String>,
    pub provides: Vec<String>,
    /// False for a dry run.
    pub installed: bool,
    /// Where the copy is, once installed.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub root: Option<String>,
    pub files: usize,
    pub bytes: u64,
}

/// The installed packages' folders in `<data-dir>/installed-plugins` (each with a manifest).
pub fn installed_packages(data_dir: &Path) -> Vec<PathBuf> {
    let mut found: Vec<PathBuf> = std::fs::read_dir(data_dir.join(INSTALLED_DIR))
        .into_iter()
        .flatten()
        .filter_map(|e| e.ok())
        .filter(|e| !e.file_name().to_string_lossy().starts_with('.'))
        .map(|e| e.path())
        .filter(|p| p.join("manifest.json").is_file())
        .collect();
    found.sort();
    found
}

fn bad(message: impl Into<String>) -> String {
    format!("invalid_params: {}", message.into())
}

/// Every regular file under `root`, package-relative; links and other special files refuse the
/// package (a link could point anywhere on this Mac).
fn package_files(root: &Path) -> Result<(Vec<(PathBuf, u64)>, u64), String> {
    let mut files = Vec::new();
    let mut bytes = 0u64;
    let mut stack = vec![PathBuf::new()];
    while let Some(rel) = stack.pop() {
        let dir = root.join(&rel);
        let entries = std::fs::read_dir(&dir).map_err(|e| bad(format!("Cannot read {}: {e}", dir.display())))?;
        for entry in entries {
            let entry = entry.map_err(|e| bad(e.to_string()))?;
            let kind = entry.file_type().map_err(|e| bad(e.to_string()))?;
            let path = rel.join(entry.file_name());
            if kind.is_symlink() {
                return Err(bad(format!("{} is a link; a plugin package holds its own files only", path.display())));
            }
            if kind.is_dir() {
                stack.push(path);
            } else if kind.is_file() {
                let size = entry.metadata().map_err(|e| bad(e.to_string()))?.len();
                bytes += size;
                files.push((path, size));
                if files.len() > MAX_FILES {
                    return Err(bad(format!("The package has more than {MAX_FILES} files")));
                }
                if bytes > MAX_BYTES {
                    return Err(bad(format!("The package is larger than {} MB", MAX_BYTES / (1024 * 1024))));
                }
            } else {
                return Err(bad(format!("{} is not a regular file", path.display())));
            }
        }
    }
    files.sort();
    Ok((files, bytes))
}

/// Reads and checks a package folder: its manifest and its files.
pub fn read_package(source: &Path) -> Result<(Manifest, Vec<(PathBuf, u64)>, u64), String> {
    let meta = std::fs::symlink_metadata(source).map_err(|_| format!("not_found: {} does not exist", source.display()))?;
    if !meta.is_dir() {
        return Err(bad("Choose the plugin's package folder: the folder with its manifest.json"));
    }
    let text = std::fs::read_to_string(source.join("manifest.json")).map_err(|_| bad(format!("{} has no manifest.json", source.display())))?;
    let manifest: Manifest = serde_json::from_str(&text).map_err(|e| bad(format!("manifest.json: {e}")))?;
    if let Err(issues) = manifest.validate() {
        return Err(bad(format!("manifest.json: {}", issues.iter().map(|i| format!("{}: {}", i.path, i.message)).collect::<Vec<_>>().join("; "))));
    }
    if manifest.layer != Layer::User || manifest.id.starts_with("org.key.") || manifest.publisher.id == "org.key" {
        return Err(bad(format!("{}: only third-party (user-layer) plugins are installed; Key's own plugins come with Key", manifest.id)));
    }
    let (files, bytes) = package_files(source)?;
    let code = match &manifest.runtime {
        Runtime::JsWorker { entry } => Some(entry.as_str()),
        Runtime::Wasm { component, .. } => Some(component.as_str()),
        Runtime::Declarative => None,
        Runtime::Rust { .. } => return Err(bad("Compiled-in plugins are Key's own")),
    };
    if let Some(code) = code
        && !files.iter().any(|(p, _)| p == Path::new(code))
    {
        return Err(bad(format!("{}: {code} is not in the package (build it first)", manifest.id)));
    }
    Ok((manifest, files, bytes))
}

/// A package folder's SHA-256 over its files in a stable order: for each file, sorted by its
/// package-relative path (`/`-separated), the path's bytes, a zero byte, the content's length
/// as 8 little-endian bytes, then the content. A link or special file refuses the package.
pub fn package_digest(root: &Path) -> Result<String, String> {
    use sha2::{Digest, Sha256};
    use std::io::Read;
    let (files, _) = package_files(root)?;
    let mut named: Vec<(String, PathBuf)> = files.into_iter().map(|(rel, _)| (rel.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect::<Vec<_>>().join("/"), rel)).collect();
    named.sort();
    let mut hash = Sha256::new();
    let mut buffer = vec![0u8; 64 * 1024];
    for (name, rel) in named {
        let mut file = std::fs::File::open(root.join(&rel)).map_err(|e| format!("Cannot read {name}: {e}"))?;
        let len = file.metadata().map_err(|e| e.to_string())?.len();
        hash.update(name.as_bytes());
        hash.update([0u8]);
        hash.update(len.to_le_bytes());
        loop {
            let n = file.read(&mut buffer).map_err(|e| format!("Cannot read {name}: {e}"))?;
            if n == 0 {
                break;
            }
            hash.update(&buffer[..n]);
        }
    }
    Ok(hash.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

fn copy_package(source: &Path, files: &[(PathBuf, u64)], target: &Path) -> Result<(), String> {
    let parent = target.parent().ok_or("No folder to install into")?;
    std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let staging = parent.join(format!(".{}.installing", target.file_name().unwrap_or_default().to_string_lossy()));
    let _ = std::fs::remove_dir_all(&staging);
    let copied = (|| -> std::io::Result<()> {
        for (rel, _) in files {
            let to = staging.join(rel);
            if let Some(dir) = to.parent() {
                std::fs::create_dir_all(dir)?;
            }
            std::fs::copy(source.join(rel), &to)?;
        }
        std::fs::create_dir_all(&staging)?;
        if target.exists() {
            std::fs::remove_dir_all(target)?;
        }
        std::fs::rename(&staging, target)
    })();
    if let Err(e) = copied {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(format!("Cannot copy the package: {e}"));
    }
    Ok(())
}

impl Kernel {
    /// `<data-dir>/installed-plugins`, when the kernel keeps its state on disk.
    pub fn installed_dir(&self) -> Option<PathBuf> {
        self.choices_path.as_ref().and_then(|p| p.parent()).map(|d| d.join(INSTALLED_DIR))
    }

    /// Checks a package folder and, unless `dry_run`, copies it into Key and declares it off.
    pub fn install_package(&mut self, source: &Path, dry_run: bool) -> Result<InstallAnswer, String> {
        let (manifest, files, bytes) = read_package(source)?;
        if self.registry.manifest(&manifest.id).is_some() {
            return Err(bad(format!("{} is already installed. Uninstall it first to install this copy.", manifest.name)));
        }
        let mut answer = InstallAnswer {
            plugin: manifest.id.clone(),
            name: manifest.name.clone(),
            version: manifest.version.clone(),
            publisher: manifest.publisher.name.clone(),
            description: manifest.description.clone(),
            runtime: match &manifest.runtime {
                Runtime::JsWorker { .. } => "jsWorker",
                Runtime::Wasm { .. } => "wasm",
                Runtime::Declarative => "declarative",
                Runtime::Rust { .. } => "rust",
            }
            .into(),
            permissions: manifest.permissions.clone(),
            consumes: manifest.consumes.iter().map(|u| u.seam.clone()).collect(),
            provides: manifest.provides.iter().map(|p| p.seam.clone()).collect(),
            installed: false,
            root: None,
            files: files.len(),
            bytes,
        };
        if dry_run {
            return Ok(answer);
        }
        let dir = self.installed_dir().ok_or("This kernel keeps no data folder to install plugins into")?;
        let target = dir.join(&manifest.id);
        copy_package(source, &files, &target)?;
        let id = manifest.id.clone();
        let digest = package_digest(&target)?;
        self.installed_digests.set(&id, &digest, crate::now_ms())?;
        self.register.declare(&id, &crate::declared_actions(&manifest));
        self.register.declare_facts(&manifest.contributes.actions);
        self.choices.enabled.remove(&id);
        self.save_choices();
        self.registry.insert(manifest, target.clone());
        self.registry.set_state(&id, PluginState::Disabled);
        self.audit.append("lifecycle", "kernel", &id, None, "installed", Some(format!("{} sha256 {digest}", source.display())));
        self.changed(&id);
        answer.installed = true;
        answer.root = Some(target.display().to_string());
        Ok(answer)
    }

    /// Whether a plugin was read from Key's folder of installed packages.
    pub fn is_installed_copy(&self, id: &str) -> bool {
        match (self.registry.root(id), self.installed_dir()) {
            (Some(root), Some(dir)) => root.parent() == Some(dir.as_path()),
            _ => false,
        }
    }

    /// Checks an installed package against the digest recorded when it was installed (a copy
    /// installed before digests were recorded is recorded now). One whose files changed is
    /// turned off and marked with the reason, which is
    /// the error; it loads again only once installed again. Other plugins pass.
    pub fn verify_installed(&mut self, id: &str) -> Result<(), String> {
        if !self.is_installed_copy(id) {
            return Ok(());
        }
        if let Some(reason) = self.registry.blocked(id) {
            return Err(reason.to_string());
        }
        let root = self.registry.root(id).map(Path::to_path_buf).unwrap_or_default();
        let found = package_digest(&root);
        let recorded = self.installed_digests.get(id).map(|p| p.sha256.clone());
        let detail = match (&found, &recorded) {
            (Ok(found), Some(recorded)) if found == recorded => return Ok(()),
            (Ok(found), Some(recorded)) => format!("installed {recorded}, found {found}"),
            // Installed before Key recorded digests: this copy becomes the record.
            (Ok(found), None) => return self.installed_digests.set(id, found, crate::now_ms()),
            (Err(e), _) => e.clone(),
        };
        let name = self.registry.manifest(id).map_or_else(|| id.to_string(), |m| m.name.clone());
        let reason = format!("{name} changed on disk since it was installed, so Key did not load it. Install it again to use it.");
        if self.registry.is_on(id) {
            for dependent in self.registry.required_by(id) {
                let _ = self.disable(&dependent);
            }
            self.turn_off(id);
        }
        self.registry.set_state(id, PluginState::Disabled);
        self.registry.set_blocked(id, Some(reason.clone()));
        self.audit.append("lifecycle", "kernel", id, None, "changedOnDisk", Some(detail));
        self.changed(id);
        Err(reason)
    }

    /// Removes an uninstalled plugin's copy in `installed-plugins` (never another folder).
    pub(crate) fn remove_installed_copy(&self, root: Option<PathBuf>) {
        if let (Some(root), Some(dir)) = (root, self.installed_dir())
            && root.parent() == Some(dir.as_path())
        {
            let _ = std::fs::remove_dir_all(root);
        }
    }
}
