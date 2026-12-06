//! Install-time digest pins for third-party WASM packages (K7, plugins.md §3.2). Key's own
//! packages are pinned in the repository (`plugins/packages/digests.json`); a third-party
//! package (today: one the developer flag names) is pinned the first time Key loads it. From
//! then on `key-plugin-host` loads it only with that digest, so a package whose files changed
//! is refused until the person pins it again (`packages.pin` with `repin`, which main sends for
//! the developer flag `--key-plugin-repin=<id>`). Pins persist in `<data-dir>/package-pins.json`
//! and go when the plugin is uninstalled.
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::PathBuf;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Pin {
    /// The package's canonical content digest (`key-plugin-host digest <dir>`).
    pub sha256: String,
    /// Milliseconds since the epoch.
    pub pinned_at: u64,
}

/// What `packages.pin` found.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum PinOutcome {
    /// First load: the digest is now the package's pin.
    Pinned { sha256: String },
    /// The package is what was pinned.
    Verified { sha256: String },
    /// The person pinned the changed package again.
    Repinned { sha256: String, previous: String },
    /// The package changed since it was pinned: it is not loaded.
    Changed { pinned: String, found: String },
}

impl PinOutcome {
    /// The digest the host may load the package with, if any.
    pub fn loadable(&self) -> Option<&str> {
        match self {
            PinOutcome::Pinned { sha256 } | PinOutcome::Verified { sha256 } | PinOutcome::Repinned { sha256, .. } => Some(sha256),
            PinOutcome::Changed { .. } => None,
        }
    }
}

#[derive(Default)]
pub struct PackagePins {
    pins: BTreeMap<String, Pin>,
    path: Option<PathBuf>,
}

/// A lower-case SHA-256 in hex.
pub fn valid_digest(sha: &str) -> bool {
    sha.len() == 64 && sha.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

impl PackagePins {
    pub fn open(path: Option<PathBuf>) -> Self {
        let pins = path.as_ref().and_then(|p| std::fs::read_to_string(p).ok()).and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
        PackagePins { pins, path }
    }

    fn save(&self) -> Result<(), String> {
        let Some(path) = &self.path else { return Ok(()) };
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        let tmp = path.with_extension("tmp");
        let text = serde_json::to_string_pretty(&self.pins).map_err(|e| e.to_string())?;
        std::fs::write(&tmp, text).and_then(|()| std::fs::rename(&tmp, path)).map_err(|e| format!("Key could not save the package pins: {e}"))
    }

    pub fn get(&self, id: &str) -> Option<&Pin> {
        self.pins.get(id)
    }

    pub fn list(&self) -> &BTreeMap<String, Pin> {
        &self.pins
    }

    /// Checks a package's digest against its pin, pinning it on first load. With `repin` a
    /// changed package becomes the pin (the person's choice).
    pub fn check(&mut self, id: &str, sha256: &str, repin: bool, now: u64) -> Result<PinOutcome, String> {
        let sha = sha256.to_ascii_lowercase();
        if !valid_digest(&sha) {
            return Err("A package digest is 64 hexadecimal characters".into());
        }
        let outcome = match self.pins.get(id) {
            None => PinOutcome::Pinned { sha256: sha.clone() },
            Some(pin) if pin.sha256 == sha => return Ok(PinOutcome::Verified { sha256: sha }),
            Some(pin) if repin => PinOutcome::Repinned { sha256: sha.clone(), previous: pin.sha256.clone() },
            Some(pin) => return Ok(PinOutcome::Changed { pinned: pin.sha256.clone(), found: sha }),
        };
        self.pins.insert(id.to_string(), Pin { sha256: sha, pinned_at: now });
        self.save()?;
        Ok(outcome)
    }

    /// Pins a digest whatever was pinned before (an install, the person's act).
    pub fn set(&mut self, id: &str, sha256: &str, now: u64) -> Result<(), String> {
        self.pins.insert(id.to_string(), Pin { sha256: sha256.to_ascii_lowercase(), pinned_at: now });
        self.save()
    }

    /// The plugin was uninstalled: its pin goes.
    pub fn forget(&mut self, id: &str) -> Result<bool, String> {
        if self.pins.remove(id).is_none() {
            return Ok(false);
        }
        self.save()?;
        Ok(true)
    }
}
