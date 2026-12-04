//! `kernel.secrets` (sealed): API keys and other named secrets, encrypted at rest. Values are
//! sealed with AES-256-GCM; the key lives in the Keychain (`keychain` backend, signed builds)
//! or in a file only this user can read beside the secrets (`local` backend: development,
//! unsigned builds and tests, which never touch the Keychain). Plugins name a secret and never
//! read it; only main asks for values, to hand them to the hosts that place them in requests.
//! Nothing here logs a value or puts one in an error.
use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::Engine;
use base64::engine::general_purpose::STANDARD as B64;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Backend {
    Keychain,
    Local,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Stored {
    pub value: String,
    pub hint: String,
    pub updated_at: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FileShape {
    version: u32,
    backend: Backend,
    secrets: BTreeMap<String, Stored>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SecretInfo {
    pub name: String,
    pub hint: String,
    pub updated_at: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SecretsStatus {
    pub backend: Backend,
    /// Stored secrets this process could not open (a missing key, a refused Keychain read).
    pub locked: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// Where the sealing key is kept.
pub trait KeyStore {
    fn load(&self) -> Result<Option<[u8; 32]>, String>;
    fn save(&self, key: &[u8; 32]) -> Result<(), String>;
}

pub struct FileKey(pub PathBuf);
impl KeyStore for FileKey {
    fn load(&self) -> Result<Option<[u8; 32]>, String> {
        match std::fs::read_to_string(&self.0) {
            Ok(text) => {
                let bytes = B64.decode(text.trim()).map_err(|_| "The key that encrypts stored API keys is unreadable".to_string())?;
                let key: [u8; 32] = bytes.try_into().map_err(|_| "The key that encrypts stored API keys is unreadable".to_string())?;
                Ok(Some(key))
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(_) => Err("The key that encrypts stored API keys is unreadable".into()),
        }
    }
    fn save(&self, key: &[u8; 32]) -> Result<(), String> {
        write_private(&self.0, B64.encode(key).as_bytes())
    }
}

/// The sealing key as one generic-password item, so there is at most one Keychain prompt.
pub struct KeychainKey;
#[cfg(target_os = "macos")]
impl KeyStore for KeychainKey {
    fn load(&self) -> Result<Option<[u8; 32]>, String> {
        use security_framework::passwords::get_generic_password;
        match get_generic_password(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT) {
            Ok(bytes) => {
                let bytes = B64.decode(bytes).map_err(|_| "The Keychain item is unreadable".to_string())?;
                bytes.try_into().map(Some).map_err(|_| "The Keychain item is unreadable".to_string())
            }
            Err(e) if e.code() == -25300 => Ok(None),
            Err(e) if e.code() == -128 || e.code() == -25293 => Err("Keychain access was refused".into()),
            Err(_) => Err("The stored keys could not be read".into()),
        }
    }
    fn save(&self, key: &[u8; 32]) -> Result<(), String> {
        security_framework::passwords::set_generic_password(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT, B64.encode(key).as_bytes())
            .map_err(|_| "The Keychain could not store the key".to_string())
    }
}
#[cfg(not(target_os = "macos"))]
impl KeyStore for KeychainKey {
    fn load(&self) -> Result<Option<[u8; 32]>, String> {
        Err("The Keychain is not available".into())
    }
    fn save(&self, _: &[u8; 32]) -> Result<(), String> {
        Err("The Keychain is not available".into())
    }
}

/// Stands in while an unlock has the real key store on another thread.
struct Unlocking;
impl KeyStore for Unlocking {
    fn load(&self) -> Result<Option<[u8; 32]>, String> {
        Err("The stored keys are being unlocked".into())
    }
    fn save(&self, _: &[u8; 32]) -> Result<(), String> {
        Err("The stored keys are being unlocked".into())
    }
}

pub const KEYCHAIN_SERVICE: &str = "Key Secrets";
pub const KEYCHAIN_ACCOUNT: &str = "kernel.secrets";

pub(crate) fn write_private(path: &std::path::Path, bytes: &[u8]) -> Result<(), String> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|_| "Could not create the secrets folder".to_string())?;
    }
    let tmp = path.with_extension(format!("{}.tmp", std::process::id()));
    let mut f = std::fs::OpenOptions::new().create(true).write(true).truncate(true).mode(0o600).open(&tmp).map_err(|_| "Could not write the secrets".to_string())?;
    f.write_all(bytes).and_then(|_| f.sync_all()).map_err(|_| "Could not write the secrets".to_string())?;
    std::fs::rename(&tmp, path).map_err(|_| "Could not write the secrets".to_string())
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn valid_name(name: &str) -> bool {
    let b = name.as_bytes();
    !b.is_empty()
        && b.len() <= 160
        && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit())
        && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || b":._-".contains(c))
}

/// The last four characters, for "••••abcd".
pub fn hint_of(value: &str) -> String {
    let chars: Vec<char> = value.chars().collect();
    chars[chars.len().saturating_sub(4)..].iter().collect()
}

/// Seals a value: base64(iv ‖ tag ‖ ciphertext), the layout main's store used.
pub fn seal(key: &[u8; 32], value: &str) -> Result<String, String> {
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| "Invalid key".to_string())?;
    let mut iv = [0u8; 12];
    getrandom::fill(&mut iv).map_err(|_| "No randomness".to_string())?;
    let out = cipher.encrypt(&Nonce::from(iv), value.as_bytes()).map_err(|_| "Could not seal the secret".to_string())?;
    let (body, tag) = out.split_at(out.len() - 16);
    Ok(B64.encode([&iv[..], tag, body].concat()))
}

pub fn open(key: &[u8; 32], sealed: &str) -> Result<String, String> {
    let raw = B64.decode(sealed).map_err(|_| "The stored keys could not be read".to_string())?;
    if raw.len() < 28 {
        return Err("The stored keys could not be read".into());
    }
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| "Invalid key".to_string())?;
    let iv: [u8; 12] = raw[..12].try_into().map_err(|_| "The stored keys could not be read".to_string())?;
    let combined = [&raw[28..], &raw[12..28]].concat();
    let plain = cipher.decrypt(&Nonce::from(iv), combined.as_slice()).map_err(|_| "The stored keys could not be read".to_string())?;
    String::from_utf8(plain).map_err(|_| "The stored keys could not be read".into())
}

pub struct SecretStore {
    path: PathBuf,
    backend: Backend,
    keys: Box<dyn KeyStore + Send>,
    file: BTreeMap<String, Stored>,
    values: BTreeMap<String, String>,
    locked: bool,
    error: Option<String>,
}

impl SecretStore {
    /// The store in `dir` (`secrets.json`; `secrets.key` for the local backend).
    pub fn open(dir: PathBuf, backend: Backend) -> Self {
        let keys: Box<dyn KeyStore + Send> = match backend {
            Backend::Local => Box::new(FileKey(dir.join("secrets.key"))),
            Backend::Keychain => Box::new(KeychainKey),
        };
        Self::with_keys(dir.join("secrets.json"), backend, keys)
    }

    pub fn with_keys(path: PathBuf, backend: Backend, keys: Box<dyn KeyStore + Send>) -> Self {
        let mut store = SecretStore { path, backend, keys, file: BTreeMap::new(), values: BTreeMap::new(), locked: false, error: None };
        store.load();
        store
    }

    fn load(&mut self) {
        let Ok(text) = std::fs::read_to_string(&self.path) else { return };
        let Ok(shape) = serde_json::from_str::<FileShape>(&text) else {
            self.locked = true;
            self.error = Some("The stored keys could not be read".into());
            return;
        };
        self.file = shape.secrets;
        if self.file.is_empty() {
            return;
        }
        if shape.backend != self.backend {
            // Kept by another kind of build; reading them could prompt. Settings may unlock.
            self.locked = true;
            return;
        }
        if let Err(e) = self.open_all() {
            self.locked = true;
            self.values.clear();
            self.error = Some(e);
        }
    }

    fn open_all(&mut self) -> Result<(), String> {
        let key = self.keys.load()?.ok_or_else(|| "The key that encrypts stored API keys is missing".to_string())?;
        for (name, stored) in &self.file {
            self.values.insert(name.clone(), open(&key, &stored.value)?);
        }
        Ok(())
    }

    fn key(&self, create: bool) -> Result<[u8; 32], String> {
        if let Some(k) = self.keys.load()? {
            return Ok(k);
        }
        if !create {
            return Err("The key that encrypts stored API keys is missing".into());
        }
        let mut key = [0u8; 32];
        getrandom::fill(&mut key).map_err(|_| "No randomness".to_string())?;
        self.keys.save(&key)?;
        Ok(key)
    }

    fn persist(&mut self) -> Result<(), String> {
        let key = if self.values.is_empty() { None } else { Some(self.key(true)?) };
        let mut secrets = BTreeMap::new();
        for (name, value) in &self.values {
            let meta = self.file.get(name).cloned();
            secrets.insert(
                name.clone(),
                Stored {
                    value: seal(key.as_ref().expect("a key for values"), value)?,
                    hint: meta.as_ref().map_or_else(|| hint_of(value), |m| m.hint.clone()),
                    updated_at: meta.map_or_else(now, |m| m.updated_at),
                },
            );
        }
        let shape = FileShape { version: 1, backend: self.backend, secrets: secrets.clone() };
        write_private(&self.path, serde_json::to_string_pretty(&shape).map_err(|e| e.to_string())?.as_bytes())?;
        self.file = secrets;
        Ok(())
    }

    pub fn status(&self) -> SecretsStatus {
        SecretsStatus { backend: self.backend, locked: self.locked, error: self.error.clone() }
    }

    pub fn list(&self) -> Vec<SecretInfo> {
        self.file.iter().map(|(name, s)| SecretInfo { name: name.clone(), hint: s.hint.clone(), updated_at: s.updated_at }).collect()
    }

    pub fn get(&self, name: &str) -> Option<&str> {
        self.values.get(name).map(String::as_str)
    }

    pub fn has(&self, name: &str) -> bool {
        self.file.contains_key(name)
    }

    pub fn set(&mut self, name: &str, value: &str) -> Result<(), String> {
        if !valid_name(name) {
            return Err("Invalid secret name".into());
        }
        let clean = value.trim();
        if clean.is_empty() {
            return self.delete(name).map(|_| ());
        }
        if clean.chars().count() > 1000 {
            return Err("That key is too long".into());
        }
        if self.locked {
            return Err("Unlock the stored keys first, or remove them".into());
        }
        self.values.insert(name.into(), clean.into());
        self.file.insert(name.into(), Stored { value: String::new(), hint: hint_of(clean), updated_at: now() });
        self.persist()
    }

    pub fn delete(&mut self, name: &str) -> Result<bool, String> {
        let had = self.file.remove(name).is_some();
        self.values.remove(name);
        if self.locked {
            if self.file.is_empty() {
                self.locked = false;
                self.error = None;
            } else {
                let shape = FileShape { version: 1, backend: self.backend, secrets: self.file.clone() };
                write_private(&self.path, serde_json::to_string_pretty(&shape).map_err(|e| e.to_string())?.as_bytes())?;
                return Ok(had);
            }
        }
        self.persist()?;
        Ok(had)
    }

    pub fn clear(&mut self) -> Result<(), String> {
        self.values.clear();
        self.file.clear();
        self.locked = false;
        self.error = None;
        self.persist()
    }

    /// Reads secrets left locked, when the person asks (may prompt once).
    pub fn unlock(&mut self) -> SecretsStatus {
        match self.begin_unlock() {
            Some(keys) => {
                let loaded = keys.load();
                self.finish_unlock(keys, loaded)
            }
            None => self.status(),
        }
    }

    /// The part of an unlock that may wait on the person (a Keychain prompt), to run off the
    /// kernel's request thread: the key store, lent out until `finish_unlock` (meanwhile the
    /// store stays locked, so nothing else needs it). None when nothing is locked.
    pub fn begin_unlock(&mut self) -> Option<Box<dyn KeyStore + Send>> {
        if !self.locked {
            return None;
        }
        Some(std::mem::replace(&mut self.keys, Box::new(Unlocking)))
    }

    /// Ends an unlock with what `keys.load()` answered on the other thread.
    pub fn finish_unlock(&mut self, keys: Box<dyn KeyStore + Send>, loaded: Result<Option<[u8; 32]>, String>) -> SecretsStatus {
        self.keys = keys;
        if self.locked {
            let opened = loaded
                .and_then(|key| key.ok_or_else(|| "The key that encrypts stored API keys is missing".to_string()))
                .and_then(|key| self.file.iter().map(|(name, stored)| Ok((name.clone(), open(&key, &stored.value)?))).collect::<Result<BTreeMap<_, _>, String>>());
            match opened {
                Ok(values) => {
                    self.values = values;
                    self.locked = false;
                    self.error = None;
                    let _ = self.persist();
                }
                Err(e) => {
                    self.values.clear();
                    self.error = Some(e);
                }
            }
        }
        self.status()
    }

    /// Migration from main's store: takes values main decrypted, keeping their hints and dates.
    /// Existing values of the same name are kept (the kernel's are newer).
    pub fn import(&mut self, entries: BTreeMap<String, ImportEntry>) -> Result<usize, String> {
        if self.locked {
            return Err("Unlock the stored keys first, or remove them".into());
        }
        let mut count = 0;
        for (name, entry) in entries {
            if !valid_name(&name) || entry.value.trim().is_empty() || self.file.contains_key(&name) {
                continue;
            }
            self.values.insert(name.clone(), entry.value.trim().into());
            self.file.insert(name, Stored { value: String::new(), hint: hint_of(entry.value.trim()), updated_at: entry.updated_at.unwrap_or_else(now) });
            count += 1;
        }
        self.persist()?;
        Ok(count)
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportEntry {
    pub value: String,
    #[serde(default)]
    pub updated_at: Option<u64>,
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn seals_in_mains_layout_and_round_trips() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = SecretStore::open(dir.path().into(), Backend::Local);
        store.set("openai", "sk-abcdef1234").unwrap();
        assert_eq!(store.list()[0].hint, "1234");
        let again = SecretStore::open(dir.path().into(), Backend::Local);
        assert_eq!(again.get("openai"), Some("sk-abcdef1234"));
        let text = std::fs::read_to_string(dir.path().join("secrets.json")).unwrap();
        assert!(!text.contains("abcdef"));
        // Another backend's file stays locked rather than prompting.
        let other = SecretStore::with_keys(dir.path().join("secrets.json"), Backend::Keychain, Box::new(FileKey(dir.path().join("none"))));
        assert!(other.status().locked && other.get("openai").is_none());
        assert!(SecretStore::open(dir.path().into(), Backend::Local).set("Bad Name", "x").is_err());
    }
    #[test]
    fn import_keeps_newer_values_and_missing_key_locks() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = SecretStore::open(dir.path().into(), Backend::Local);
        store.set("a", "kernel-value").unwrap();
        let n = store
            .import(BTreeMap::from([
                ("a".into(), ImportEntry { value: "old".into(), updated_at: None }),
                ("b".into(), ImportEntry { value: " imported ".into(), updated_at: Some(5) }),
            ]))
            .unwrap();
        assert_eq!(n, 1);
        assert_eq!(store.get("a"), Some("kernel-value"));
        assert_eq!(store.get("b"), Some("imported"));
        std::fs::remove_file(dir.path().join("secrets.key")).unwrap();
        let locked = SecretStore::open(dir.path().into(), Backend::Local);
        assert!(locked.status().locked && locked.get("b").is_none());
    }
}
