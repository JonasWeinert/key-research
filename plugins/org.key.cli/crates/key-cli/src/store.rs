//! Where the CLI keeps things: the token in the macOS Keychain, and a small non-secret config
//! (the client's name and id and the default workspace) in Application Support.
//!
//! `KEY_API_TOKEN` overrides the stored token (for agents and CI). Tests use
//! `KEY_CLI_TOKEN_FILE` instead of the Keychain and `KEY_CLI_CONFIG_DIR` for the config.

use crate::error::{CliError, Result};
use serde_json::{Map, Value, json};
use std::fs;
use std::io::Write;
use std::path::PathBuf;

pub const KEYCHAIN_SERVICE: &str = "org.key.cli";

fn home() -> PathBuf {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("/"))
}

/// The profile names a separate token and config (several Key installs, or a test Key).
pub fn profile() -> String {
    std::env::var("KEY_CLI_PROFILE")
        .ok()
        .filter(|p| !p.trim().is_empty())
        .unwrap_or_else(|| "default".into())
}

pub fn config_dir() -> PathBuf {
    if let Some(dir) = std::env::var_os("KEY_CLI_CONFIG_DIR") {
        return PathBuf::from(dir);
    }
    if cfg!(target_os = "macos") {
        home().join("Library/Application Support/org.key.cli")
    } else {
        std::env::var_os("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| home().join(".config"))
            .join("key")
    }
}

/// Key's user data folder: `KEY_USER_DATA` (as Key itself reads it) or Electron's default.
pub fn key_user_data() -> PathBuf {
    if let Some(dir) = std::env::var_os("KEY_USER_DATA") {
        return PathBuf::from(dir);
    }
    if cfg!(target_os = "macos") {
        home().join("Library/Application Support/Key")
    } else {
        std::env::var_os("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| home().join(".config"))
            .join("Key")
    }
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Config {
    pub client_id: Option<String>,
    pub client_name: Option<String>,
    pub workspace_id: Option<String>,
    pub workspace_name: Option<String>,
}

fn config_file() -> PathBuf {
    config_dir().join(format!("{}.json", profile()))
}

fn text(map: &Map<String, Value>, key: &str) -> Option<String> {
    map.get(key).and_then(Value::as_str).map(str::to_string)
}

impl Config {
    pub fn load() -> Config {
        let Ok(raw) = fs::read_to_string(config_file()) else {
            return Config::default();
        };
        let Ok(Value::Object(map)) = serde_json::from_str::<Value>(&raw) else {
            return Config::default();
        };
        Config {
            client_id: text(&map, "clientId"),
            client_name: text(&map, "clientName"),
            workspace_id: text(&map, "workspaceId"),
            workspace_name: text(&map, "workspaceName"),
        }
    }
    pub fn save(&self) -> Result<()> {
        let value = json!({
            "version": 1,
            "clientId": self.client_id,
            "clientName": self.client_name,
            "workspaceId": self.workspace_id,
            "workspaceName": self.workspace_name,
        });
        write_private(
            &config_file(),
            serde_json::to_string_pretty(&value).unwrap().as_bytes(),
        )
    }
    pub fn forget() -> Result<()> {
        match fs::remove_file(config_file()) {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error.into()),
            _ => Ok(()),
        }
    }
}

fn write_private(path: &PathBuf, bytes: &[u8]) -> Result<()> {
    use std::os::unix::fs::OpenOptionsExt;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let temp = path.with_extension(format!("tmp{}", std::process::id()));
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .mode(0o600)
        .open(&temp)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    fs::rename(&temp, path)?;
    Ok(())
}

/// Where the token came from, for `key status`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TokenSource {
    Environment,
    Keychain,
    File,
}

impl TokenSource {
    pub fn label(self) -> &'static str {
        match self {
            TokenSource::Environment => "KEY_API_TOKEN",
            TokenSource::Keychain => "macOS Keychain",
            TokenSource::File => "token file",
        }
    }
}

pub fn valid_token(token: &str) -> bool {
    token.len() == 47
        && token.starts_with("key_")
        && token[4..]
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn token_file() -> Option<PathBuf> {
    std::env::var_os("KEY_CLI_TOKEN_FILE")
        .map(PathBuf::from)
        .or_else(|| {
            (!cfg!(target_os = "macos")).then(|| config_dir().join(format!("{}.token", profile())))
        })
}

pub fn load_token() -> Result<Option<(String, TokenSource)>> {
    if let Ok(token) = std::env::var("KEY_API_TOKEN")
        && !token.trim().is_empty()
    {
        let token = token.trim().to_string();
        if !valid_token(&token) {
            return Err(CliError::new(
                crate::error::Class::Unauthorized,
                "invalid_token",
                "KEY_API_TOKEN isn't a Key API token (key_ followed by 43 characters)",
            ));
        }
        return Ok(Some((token, TokenSource::Environment)));
    }
    if let Some(file) = token_file() {
        return Ok(fs::read_to_string(file)
            .ok()
            .map(|t| t.trim().to_string())
            .filter(|t| valid_token(t))
            .map(|t| (t, TokenSource::File)));
    }
    Ok(keychain::get(&profile())?
        .filter(|t| valid_token(t))
        .map(|t| (t, TokenSource::Keychain)))
}

pub fn save_token(token: &str) -> Result<TokenSource> {
    if let Some(file) = token_file() {
        write_private(&file, token.as_bytes())?;
        return Ok(TokenSource::File);
    }
    keychain::set(&profile(), token)?;
    Ok(TokenSource::Keychain)
}

/// Forgets the stored token; true when there was one.
pub fn delete_token() -> Result<bool> {
    if let Some(file) = token_file() {
        return match fs::remove_file(file) {
            Ok(()) => Ok(true),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
            Err(error) => Err(error.into()),
        };
    }
    keychain::delete(&profile())
}

#[cfg(target_os = "macos")]
mod keychain {
    use super::KEYCHAIN_SERVICE;
    use crate::error::{CliError, Result};
    use security_framework::passwords::{
        delete_generic_password, get_generic_password, set_generic_password,
    };

    // errSecItemNotFound
    const NOT_FOUND: i32 = -25300;

    pub fn get(account: &str) -> Result<Option<String>> {
        match get_generic_password(KEYCHAIN_SERVICE, account) {
            Ok(bytes) => Ok(String::from_utf8(bytes).ok()),
            Err(error) if error.code() == NOT_FOUND => Ok(None),
            Err(error) => Err(CliError::failure(format!(
                "Couldn't read the token from the Keychain: {error}"
            ))),
        }
    }
    pub fn set(account: &str, token: &str) -> Result<()> {
        set_generic_password(KEYCHAIN_SERVICE, account, token.as_bytes()).map_err(|error| {
            CliError::failure(format!("Couldn't save the token in the Keychain: {error}"))
        })
    }
    pub fn delete(account: &str) -> Result<bool> {
        match delete_generic_password(KEYCHAIN_SERVICE, account) {
            Ok(()) => Ok(true),
            Err(error) if error.code() == NOT_FOUND => Ok(false),
            Err(error) => Err(CliError::failure(format!(
                "Couldn't remove the token from the Keychain: {error}"
            ))),
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod keychain {
    use crate::error::Result;
    pub fn get(_: &str) -> Result<Option<String>> {
        Ok(None)
    }
    pub fn set(_: &str, _: &str) -> Result<()> {
        Ok(())
    }
    pub fn delete(_: &str) -> Result<bool> {
        Ok(false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognises_tokens() {
        assert!(valid_token(&format!("key_{}", "a".repeat(43))));
        assert!(valid_token(&format!("key_{}", "A-_9".repeat(10) + "abc")));
        assert!(!valid_token(&format!("key_{}", "a".repeat(42))));
        assert!(!valid_token(&format!("kex_{}", "a".repeat(43))));
        assert!(!valid_token(&format!("key_{}", "a!".repeat(21) + "a")));
    }
}
