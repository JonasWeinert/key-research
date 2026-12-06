//! On-demand engines: programs Key downloads when a feature first needs them (speech-to-text,
//! OCR), like the models: one binary per platform, pinned to a version and to a revision of
//! Key's own Hugging Face mirror, each file with its SHA-256 and its upstream release asset.
//! An engine for this platform is a model-store entry like any model (the same download,
//! verification, lock and progress); an archive is then unpacked beside itself once, through
//! the kernel's `process.run` (key-process), and the program is run through it too.
//!
//!   manifest.json `engines[]`: {id, name, title, purpose, version, repo, revision, license,
//!     licenseUrl, upstream, usedBy, release?: {github, tag}, platforms: {"macos-aarch64":
//!     {files: [{path, size, sha256, upstream}], archive?, binary}}}
//!
//! `tools/engine-update.mjs` checks the upstream releases and writes a new version's sizes and
//! hashes (vendor/README.md: downloaded engines track upstream like vendored code).
use super::{FileSpec, Models, Result, Spec, gate, sha256_file};
use key_process::{LocalProcess, Process, ProcessRequest};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EnginePlatform {
    /// Paths relative to the engine's revision folder (`<platform>/<asset>` by convention).
    pub files: Vec<FileSpec>,
    /// One of `files` that is an archive (.tar.gz, .tgz, .tar.xz, .zip): unpacked into its own
    /// folder once verified.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub archive: Option<String>,
    /// The program, relative to the revision folder (inside the unpacked archive when there is one).
    pub binary: String,
}

/// Where the update script looks for new versions.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EngineRelease {
    /// `owner/repo` on GitHub.
    pub github: String,
    /// The release tag, `{version}` replaced (e.g. `v{version}`).
    pub tag: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EngineSpec {
    pub id: String,
    pub name: String,
    pub title: String,
    pub purpose: String,
    /// The pinned upstream version.
    pub version: String,
    /// Key's mirror on Hugging Face and its pinned revision (every platform's files).
    pub repo: String,
    pub revision: String,
    pub license: String,
    pub license_url: String,
    pub upstream: String,
    /// The plugin whose automatic downloads it is booked to.
    pub used_by: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub release: Option<EngineRelease>,
    pub platforms: BTreeMap<String, EnginePlatform>,
}

impl EngineSpec {
    /// This engine on `platform` as a model-store entry (its files, Key's mirror, the revision).
    pub fn spec_for(&self, platform: &str) -> Option<Spec> {
        let p = self.platforms.get(platform)?;
        Some(Spec {
            id: self.id.clone(),
            name: self.name.clone(),
            title: format!("{} {}", self.title, self.version),
            purpose: self.purpose.clone(),
            repo: self.repo.clone(),
            revision: self.revision.clone(),
            license: self.license.clone(),
            license_url: self.license_url.clone(),
            upstream: self.upstream.clone(),
            files: p.files.clone(),
        })
    }
}

/// `<os>-<arch>` as Rust names them: `macos-aarch64`, `linux-x86_64`, `windows-x86_64`.
pub fn current_platform() -> String {
    format!("{}-{}", std::env::consts::OS, std::env::consts::ARCH)
}

#[derive(Deserialize)]
struct Manifest {
    #[serde(default)]
    engines: Vec<EngineSpec>,
}

/// The engines this build knows: compiled in from manifest.json.
pub fn engines() -> &'static [EngineSpec] {
    static ENGINES: OnceLock<Vec<EngineSpec>> = OnceLock::new();
    ENGINES.get_or_init(|| serde_json::from_str::<Manifest>(include_str!("../manifest.json")).expect("valid engine manifest").engines)
}

/// The engine `id` (built in) for this platform, as a model-store entry.
pub(crate) fn builtin_specs() -> Vec<Spec> {
    let platform = current_platform();
    engines().iter().filter_map(|e| e.spec_for(&platform)).collect()
}

/// The marker an unpacked archive leaves: the archive's hash, so a new version unpacks again.
fn unpacked_marker(archive: &Path) -> PathBuf {
    let name = archive.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    archive.with_file_name(format!(".unpacked-{name}"))
}

impl Models {
    /// Adds engines for `platform` (tests; `new` adds the built-in ones for this machine).
    pub fn with_engines(mut self, engines: Vec<EngineSpec>, platform: &str) -> Self {
        let mut specs = (*self.specs).clone();
        specs.extend(engines.iter().filter_map(|e| e.spec_for(platform)));
        self.specs = std::sync::Arc::new(specs);
        self.engines = std::sync::Arc::new(engines);
        self.platform = platform.to_string();
        self
    }

    pub fn engine(&self, id: &str) -> Result<&EngineSpec> {
        self.engines.iter().find(|e| e.id == id).ok_or_else(|| format!("Unknown engine {id}"))
    }

    fn engine_platform(&self, id: &str) -> Result<&EnginePlatform> {
        let engine = self.engine(id)?;
        engine.platforms.get(&self.platform).ok_or_else(|| format!("{} has no build for this computer ({})", engine.title, self.platform))
    }

    /// The engine's program when it is downloaded, verified and unpacked (no download).
    pub fn engine_path(&self, id: &str) -> Option<PathBuf> {
        let platform = self.engine_platform(id).ok()?;
        let dir = self.path(id)?;
        if let Some(archive) = &platform.archive {
            let archive = dir.join(archive);
            let marker = fs::read_to_string(unpacked_marker(&archive)).ok()?;
            let expected = platform.files.iter().find(|f| dir.join(&f.path) == archive).map(|f| f.sha256.as_str());
            if Some(marker.trim()) != expected {
                return None;
            }
        }
        Some(dir.join(&platform.binary)).filter(|p| p.is_file())
    }

    /// The engine's program: downloaded and verified like a model (blocking; `ensure`), its
    /// archive unpacked once, the program made executable.
    pub fn engine_binary(&self, id: &str) -> Result<PathBuf> {
        if let Some(path) = self.engine_path(id) {
            return Ok(path);
        }
        let platform = self.engine_platform(id)?.clone();
        let dir = self.ensure(id)?;
        let _one = gate(&format!("{}#unpack", dir.display()));
        let _held = _one.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(path) = self.engine_path(id) {
            return Ok(path);
        }
        if let Some(archive) = &platform.archive {
            unpack(&dir.join(archive))?;
        }
        let binary = dir.join(&platform.binary);
        let real = fs::canonicalize(&binary).map_err(|_| format!("{} is not in the engine's download", platform.binary))?;
        if !real.starts_with(fs::canonicalize(&dir).map_err(|e| e.to_string())?) {
            return Err(format!("{} points outside the engine's folder", platform.binary));
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&real, fs::Permissions::from_mode(0o755)).map_err(|e| e.to_string())?;
        }
        let title = &self.engine(id)?.title;
        self.engine_path(id).ok_or_else(|| format!("{title} could not be prepared"))
    }
}

/// Unpacks a verified archive into its own folder with the system's tar (or unzip for a zip
/// on Linux), run through the kernel's `process.run`: writes only there, no network. Entries
/// with absolute paths or `..` are refused by tar itself.
fn unpack(archive: &Path) -> Result<()> {
    let folder = archive.parent().ok_or("The archive has no folder")?;
    let staging = folder.join(".unpacking");
    let _ = fs::remove_dir_all(&staging);
    fs::create_dir_all(&staging).map_err(|e| e.to_string())?;
    let name = archive.to_string_lossy().into_owned();
    let argv: Vec<String> = if name.ends_with(".zip") && cfg!(target_os = "linux") {
        vec!["unzip".into(), "-q".into(), "-o".into(), name.clone(), "-d".into(), ".unpacking".into()]
    } else {
        vec![if cfg!(windows) { "tar.exe".into() } else { "/usr/bin/tar".into() }, "-xf".into(), name.clone(), "-C".into(), ".unpacking".into()]
    };
    let (code, output) = LocalProcess::new().run(&ProcessRequest { argv, cwd: folder.to_path_buf(), ..Default::default() })?;
    if code != 0 {
        let _ = fs::remove_dir_all(&staging);
        return Err(format!("The engine's archive could not be unpacked: {}", output.trim()));
    }
    for entry in fs::read_dir(&staging).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let target = folder.join(entry.file_name());
        if target.is_dir() {
            let _ = fs::remove_dir_all(&target);
        } else {
            let _ = fs::remove_file(&target);
        }
        fs::rename(entry.path(), &target).map_err(|e| e.to_string())?;
    }
    let _ = fs::remove_dir_all(&staging);
    fs::write(unpacked_marker(archive), sha256_file(archive)?).map_err(|e| e.to_string())
}
