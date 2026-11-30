//! `kernel.permissions` (plugins.md §2.7, §8): the grants the kernel owns and persists.
//!
//! - **API clients** (B2's REST and MCP clients and the `key` CLI, which pairs as one): a name,
//!   a grant and the SHA-256 digest of a random 256-bit token. The token is shown once, when
//!   it is issued, and never stored. Main authenticates a bearer by asking the kernel, which
//!   compares digests in constant time and answers with the client and the caller it is.
//! - **Plugin grants** (Q13): per-workspace and per-action narrowing of what a plugin's
//!   manifest grants. No record means the manifest's grant, in every workspace.
//!
//! The file (`<data-dir>/permissions.json`, mode 0600) is written before memory changes, so a
//! failed write never exposes a token or loses a revocation.
use crate::caller::{Caller, Grant};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

pub const MAX_CLIENTS: usize = 128;

/// How a client was made: in Settings › Local API, or by `key login` pairing (the CLI).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ClientKind {
    #[default]
    Api,
    Cli,
}

/// A client as main and Settings see it: never its digest.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientInfo {
    pub id: String,
    pub name: String,
    pub created_at: String,
    pub grant: Grant,
    #[serde(default)]
    pub kind: ClientKind,
}

impl ClientInfo {
    /// The caller main stamps for this client's calls.
    pub fn caller(&self) -> Caller {
        match self.kind {
            ClientKind::Api => Caller::Api {
                client_id: self.id.clone(),
            },
            ClientKind::Cli => Caller::Cli {
                client_id: self.id.clone(),
            },
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Stored {
    #[serde(flatten)]
    info: ClientInfo,
    /// Lowercase hex SHA-256 of the token.
    digest: String,
}

/// A record main's old credential store kept (`<userData>/api/clients.json`, B2): migrated
/// once, digests as they are.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LegacyClient {
    pub id: String,
    pub name: String,
    pub created_at: String,
    pub grant: Grant,
    pub digest: String,
}

/// The person's narrowing of a plugin's manifest grant.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PluginGrant {
    /// The workspaces it may use; `None` is "All workspaces".
    #[serde(default)]
    pub workspace_ids: Option<Vec<String>>,
    /// The actions it may call, as patterns, within what its manifest asks; `None` is all of those.
    #[serde(default)]
    pub action_names: Option<Vec<String>>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FileShape {
    version: u32,
    #[serde(default)]
    clients: Vec<Stored>,
    #[serde(default)]
    plugins: BTreeMap<String, PluginGrant>,
}

pub struct Permissions {
    path: Option<PathBuf>,
    clients: Vec<Stored>,
    plugins: BTreeMap<String, PluginGrant>,
    /// Clients revoked in this run: refused even when main attaches a grant for them.
    revoked: BTreeSet<String>,
    /// Set when the file could not be read; it was moved aside and the kernel started empty.
    pub recovered: Option<String>,
}

pub fn digest(token: &str) -> String {
    Sha256::digest(token.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn constant_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// `key_` and 43 URL-safe base64 characters (32 random bytes).
pub fn token_shape(token: &str) -> bool {
    token.len() == 47
        && token.starts_with("key_")
        && token[4..]
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}

fn valid_pattern(p: &str) -> bool {
    let body = p.strip_suffix(".*").unwrap_or(p);
    !body.is_empty()
        && body.split('.').all(|seg| {
            let b = seg.as_bytes();
            !b.is_empty()
                && b[0].is_ascii_alphabetic()
                && b.iter().all(|c| c.is_ascii_alphanumeric() || *c == b'_')
        })
}

fn strings(list: &[String]) -> bool {
    list.len() <= 128
        && list.iter().all(|s| !s.trim().is_empty() && s.len() <= 1024)
        && list.iter().collect::<BTreeSet<_>>().len() == list.len()
}

/// The checks a grant record must pass before the kernel stores it (B2's `validateGrant`).
pub fn validate_grant(grant: &Grant) -> Result<(), String> {
    let bad = || Err("Invalid API grant".to_string());
    if let Some(ids) = &grant.workspace_ids
        && (!strings(ids) || ids.iter().any(|id| id == "all"))
    {
        return bad();
    }
    if let Some(names) = &grant.action_names
        && (!strings(names) || !names.iter().all(|p| valid_pattern(p)))
    {
        return bad();
    }
    if !strings(&grant.file_roots) || !grant.file_roots.iter().all(|r| r.starts_with('/')) {
        return bad();
    }
    if grant.os.len() != grant.os.iter().collect::<BTreeSet<_>>().len()
        || (grant.read_only && grant.preapproved_destructive)
    {
        return bad();
    }
    Ok(())
}

/// A folder the person granted, canonical; `None` unless it is an existing directory other than `/`.
pub fn canonical_folder(folder: &str) -> Option<String> {
    if !folder.starts_with('/') {
        return None;
    }
    let path = std::fs::canonicalize(folder).ok()?;
    (path.is_dir() && path != Path::new("/")).then(|| path.to_string_lossy().into_owned())
}

fn valid_name(name: &str) -> Result<String, String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 128 || name.chars().any(char::is_control) {
        return Err("Name the API client (1–128 characters)".into());
    }
    Ok(name.to_string())
}

fn uuid() -> String {
    let mut b = [0u8; 16];
    getrandom::fill(&mut b).expect("random bytes");
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    let h: String = b.iter().map(|x| format!("{x:02x}")).collect();
    format!(
        "{}-{}-{}-{}-{}",
        &h[0..8],
        &h[8..12],
        &h[12..16],
        &h[16..20],
        &h[20..32]
    )
}

/// RFC 3339 in UTC with milliseconds, as JavaScript's `toISOString`.
pub fn iso_now() -> String {
    let ms = crate::now_ms();
    let (secs, millis) = ((ms / 1000) as i64, ms % 1000);
    let (days, rem) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    // Civil date from days since 1970-01-01 (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{millis:03}Z",
        rem / 3600,
        rem % 3600 / 60,
        rem % 60
    )
}

impl Permissions {
    /// Nothing on disk (tests, or a kernel without a data folder).
    pub fn memory() -> Self {
        Permissions {
            path: None,
            clients: Vec::new(),
            plugins: BTreeMap::new(),
            revoked: BTreeSet::new(),
            recovered: None,
        }
    }

    /// The store at `path`. An unreadable file is moved aside (`.unreadable`) and the kernel
    /// starts with no clients: every token is refused until the person pairs again.
    pub fn open(path: PathBuf) -> Self {
        let mut p = Permissions {
            path: Some(path.clone()),
            ..Permissions::memory()
        };
        match std::fs::read_to_string(&path) {
            Ok(text) => match serde_json::from_str::<FileShape>(&text)
                .map_err(|e| e.to_string())
                .and_then(Self::checked)
            {
                Ok(f) => {
                    p.clients = f.clients;
                    p.plugins = f.plugins;
                }
                Err(e) => {
                    let _ = std::fs::rename(&path, path.with_extension("json.unreadable"));
                    p.recovered = Some(e);
                }
            },
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => p.recovered = Some(e.to_string()),
        }
        p
    }

    fn checked(f: FileShape) -> Result<FileShape, String> {
        if f.version != 1 || f.clients.len() > MAX_CLIENTS {
            return Err("Unsupported permissions file".into());
        }
        let (mut ids, mut digests) = (BTreeSet::new(), BTreeSet::new());
        for c in &f.clients {
            validate_grant(&c.info.grant)?;
            if c.info.id.is_empty()
                || c.digest.len() != 64
                || !c.digest.bytes().all(|b| b.is_ascii_hexdigit())
                || !ids.insert(&c.info.id)
                || !digests.insert(&c.digest)
            {
                return Err("Invalid API client record".into());
            }
        }
        Ok(f)
    }

    fn save(
        &self,
        clients: &[Stored],
        plugins: &BTreeMap<String, PluginGrant>,
    ) -> Result<(), String> {
        let Some(path) = &self.path else {
            return Ok(());
        };
        let shape = FileShape {
            version: 1,
            clients: clients.to_vec(),
            plugins: plugins.clone(),
        };
        let text = serde_json::to_vec_pretty(&shape).map_err(|e| e.to_string())?;
        crate::secrets::write_private(path, &text)
            .map_err(|_| "Could not save the API clients".to_string())
    }

    pub fn list(&self) -> Vec<ClientInfo> {
        self.clients.iter().map(|c| c.info.clone()).collect()
    }

    pub fn client(&self, id: &str) -> Option<&ClientInfo> {
        self.clients
            .iter()
            .find(|c| c.info.id == id)
            .map(|c| &c.info)
    }

    pub fn is_revoked(&self, id: &str) -> bool {
        self.revoked.contains(id)
    }

    /// The client a bearer token belongs to. Every record is compared, in constant time.
    pub fn authenticate(&self, token: &str) -> Option<ClientInfo> {
        if !token_shape(token) {
            return None;
        }
        let presented = digest(token);
        let mut found = None;
        for c in &self.clients {
            if constant_eq(c.digest.as_bytes(), presented.as_bytes()) {
                found = Some(c.info.clone());
            }
        }
        found
    }

    /// A new client with a fresh token, which is returned once and never stored.
    pub fn issue(
        &mut self,
        name: &str,
        mut grant: Grant,
        kind: ClientKind,
    ) -> Result<(ClientInfo, String), String> {
        let name = valid_name(name)?;
        validate_grant(&grant)?;
        if self.clients.len() >= MAX_CLIENTS {
            return Err("Revoke an API client before adding another".into());
        }
        let mut roots = Vec::new();
        for root in &grant.file_roots {
            let canonical =
                std::fs::canonicalize(root).map_err(|_| format!("{root} does not exist"))?;
            if !canonical.is_dir() {
                return Err("API file roots must be directories".into());
            }
            let canonical = canonical.to_string_lossy().into_owned();
            if !roots.contains(&canonical) {
                roots.push(canonical);
            }
        }
        grant.file_roots = roots;
        let mut bytes = [0u8; 32];
        getrandom::fill(&mut bytes).map_err(|_| "No random source".to_string())?;
        let token = format!("key_{}", URL_SAFE_NO_PAD.encode(bytes));
        let info = ClientInfo {
            id: uuid(),
            name,
            created_at: iso_now(),
            grant,
            kind,
        };
        let mut next = self.clients.clone();
        next.push(Stored {
            info: info.clone(),
            digest: digest(&token),
        });
        self.save(&next, &self.plugins)?;
        self.clients = next;
        Ok((info, token))
    }

    /// Changes a client's grant (its workspaces, actions, …); the token stays.
    pub fn update(&mut self, id: &str, grant: Grant) -> Result<ClientInfo, String> {
        validate_grant(&grant)?;
        let mut next = self.clients.clone();
        let c = next
            .iter_mut()
            .find(|c| c.info.id == id)
            .ok_or("That API client has been revoked")?;
        c.info.grant = grant;
        let info = c.info.clone();
        self.save(&next, &self.plugins)?;
        self.clients = next;
        Ok(info)
    }

    /// Removes a client; `false` when there was none.
    pub fn revoke(&mut self, id: &str) -> Result<bool, String> {
        let next: Vec<Stored> = self
            .clients
            .iter()
            .filter(|c| c.info.id != id)
            .cloned()
            .collect();
        if next.len() == self.clients.len() {
            return Ok(false);
        }
        self.save(&next, &self.plugins)?;
        self.clients = next;
        self.revoked.insert(id.into());
        Ok(true)
    }

    /// Main's old records, digests as they are. Records already here (by id or digest) and
    /// invalid ones are skipped. Returns how many were added.
    pub fn import(&mut self, legacy: Vec<LegacyClient>) -> Result<usize, String> {
        let mut next = self.clients.clone();
        let mut added = 0;
        for l in legacy {
            let digest = l.digest.to_ascii_lowercase();
            if next.len() >= MAX_CLIENTS
                || validate_grant(&l.grant).is_err()
                || valid_name(&l.name).is_err()
                || l.id.is_empty()
                || digest.len() != 64
                || !digest.bytes().all(|b| b.is_ascii_hexdigit())
                || next.iter().any(|c| c.info.id == l.id || c.digest == digest)
            {
                continue;
            }
            next.push(Stored {
                info: ClientInfo {
                    id: l.id,
                    name: l.name.trim().into(),
                    created_at: l.created_at,
                    grant: l.grant,
                    kind: ClientKind::Api,
                },
                digest,
            });
            added += 1;
        }
        if added > 0 {
            self.save(&next, &self.plugins)?;
            self.clients = next;
        }
        Ok(added)
    }

    pub fn plugin_grant(&self, plugin: &str) -> Option<&PluginGrant> {
        self.plugins.get(plugin)
    }

    pub fn plugin_grants(&self) -> &BTreeMap<String, PluginGrant> {
        &self.plugins
    }

    /// Narrows (or, with `None` for both, restores) what a plugin may use.
    pub fn set_plugin_grant(&mut self, plugin: &str, grant: PluginGrant) -> Result<(), String> {
        if let Some(ids) = &grant.workspace_ids
            && (!strings(ids) || ids.iter().any(|id| id == "all"))
        {
            return Err("Invalid plugin grant".into());
        }
        if let Some(names) = &grant.action_names
            && (!strings(names) || !names.iter().all(|p| p == "*" || valid_pattern(p)))
        {
            return Err("Invalid plugin grant".into());
        }
        let mut next = self.plugins.clone();
        if grant == PluginGrant::default() {
            next.remove(plugin);
        } else {
            next.insert(plugin.into(), grant);
        }
        self.save(&self.clients, &next)?;
        self.plugins = next;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn digests_tokens_and_dates() {
        assert_eq!(
            digest("abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert!(token_shape(&format!("key_{}", "A".repeat(43))));
        assert!(
            !token_shape(&format!("key_{}", "A".repeat(42)))
                && !token_shape(&format!("key_{}=", "A".repeat(42)))
        );
        let now = iso_now();
        assert_eq!(now.len(), 24);
        assert!(now.ends_with('Z') && now.starts_with("20"));
        assert!(
            valid_pattern("ui.tab.*")
                && valid_pattern("library")
                && !valid_pattern("ui..x")
                && !valid_pattern("*")
                && !valid_pattern("1a")
        );
    }
}
