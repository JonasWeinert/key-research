//! `kernel.secrets` per plugin (plugins.md §2.7, §2.11; sealed). A plugin with the `secrets`
//! permission has its own namespace in the kernel's store (`plugin:<id>:<name>`). The person
//! sets and removes its values in Settings › Plugins (main acts for the person, never for the
//! plugin); the plugin may only ask whether one is set (`secrets.has`) and name one in a `net`
//! request, which the kernel places into that one hop to a host the plugin's `network` grant
//! lists. No plugin, client or host ever reads a value: `secrets.values` and `secrets.list`
//! leave plugin namespaces out. Every use is an audit entry (`secret`).
use crate::Kernel;
use crate::policy::{Verdict, refuse};
use crate::runtime::host_allowed;
use crate::secrets::{SecretInfo, SecretStore};
use key_plugin_api::Permission;
use serde::{Deserialize, Serialize};

/// Names in the store that belong to plugins start with this.
pub const PREFIX: &str = "plugin:";

/// Whether a store name is in a plugin's namespace.
pub fn is_plugin_name(name: &str) -> bool {
    name.starts_with(PREFIX)
}

/// A plugin's own secret name: `[a-z0-9][a-z0-9._-]*`, at most 48 characters.
pub fn valid_secret_name(name: &str) -> bool {
    let b = name.as_bytes();
    !b.is_empty() && b.len() <= 48 && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit()) && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || b"._-".contains(c))
}

/// The store's name for one of a plugin's secrets.
pub fn store_name(plugin_id: &str, name: &str) -> String {
    format!("{PREFIX}{plugin_id}:{name}")
}

/// Where the kernel puts a secret in a request: a query parameter or a header.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Placement {
    pub name: String,
    #[serde(default)]
    pub query: Option<String>,
    #[serde(default)]
    pub header: Option<String>,
}

/// What main adds to the one hop the kernel approved.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Insert {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub header: Option<(String, String)>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub query: Option<(String, String)>,
}

fn token_ok(t: &str) -> bool {
    !t.is_empty() && t.len() <= 64 && t.bytes().all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
}

impl Kernel {
    fn grants_secrets(&self, plugin_id: &str) -> bool {
        self.registry.manifest(plugin_id).is_some_and(|m| m.permissions.iter().any(|r| matches!(r.permission, Permission::Secrets)))
    }

    /// The plugin exists, is on and was granted `secrets`.
    fn secrets_allowed(&self, plugin_id: &str, name: &str) -> Result<(), Verdict> {
        if self.registry.manifest(plugin_id).is_none() {
            return Err(refuse(404, "unknown_action", format!("No plugin {plugin_id}")));
        }
        if !self.registry.is_on(plugin_id) {
            return Err(refuse(403, "plugin_disabled", format!("{plugin_id} is turned off")));
        }
        if !self.grants_secrets(plugin_id) {
            return Err(refuse(403, "scope_denied", format!("{plugin_id} has no secrets permission")));
        }
        if !valid_secret_name(name) {
            return Err(refuse(400, "invalid_params", "Invalid secret name"));
        }
        Ok(())
    }

    /// `secrets.has` for a plugin: false when it was not granted, or the secret is not set.
    pub fn plugin_secret_has(&mut self, store: &SecretStore, plugin_id: &str, name: &str) -> bool {
        let caller = format!("plugin:{plugin_id}");
        let has = self.secrets_allowed(plugin_id, name).is_ok() && store.has(&store_name(plugin_id, name));
        self.audit.append("secret", &caller, name, None, if has { "has" } else { "missing" }, None);
        has
    }

    /// A plugin's secret names and hints, for Settings (the person). Empty without the grant.
    pub fn plugin_secret_list(&self, store: &SecretStore, plugin_id: &str) -> Vec<SecretInfo> {
        let prefix = store_name(plugin_id, "");
        store.list().into_iter().filter_map(|mut s| s.name.strip_prefix(&prefix).map(str::to_string).map(|n| {
            s.name = n;
            s
        })).collect()
    }

    /// The person sets (or, with an empty value, removes) one of a plugin's secrets.
    pub fn plugin_secret_set(&mut self, store: &mut SecretStore, plugin_id: &str, name: &str, value: &str) -> Result<(), String> {
        if self.registry.manifest(plugin_id).is_none() {
            return Err(format!("No plugin {plugin_id}"));
        }
        if !self.grants_secrets(plugin_id) {
            return Err(format!("{plugin_id} has no secrets permission"));
        }
        if !valid_secret_name(name) {
            return Err("Invalid secret name".into());
        }
        store.set(&store_name(plugin_id, name), value)?;
        self.audit.append("secret", "main", &store_name(plugin_id, name), None, if value.trim().is_empty() { "deleted" } else { "set" }, None);
        Ok(())
    }

    /// The person removes one of a plugin's secrets, or all of them (`name: None`).
    pub fn plugin_secret_delete(&mut self, store: &mut SecretStore, plugin_id: &str, name: Option<&str>) -> Result<usize, String> {
        let names: Vec<String> = match name {
            Some(n) => vec![store_name(plugin_id, n)],
            None => self.plugin_secret_list(store, plugin_id).into_iter().map(|s| store_name(plugin_id, &s.name)).collect(),
        };
        let mut removed = 0;
        for n in names {
            if store.delete(&n)? {
                removed += 1;
                self.audit.append("secret", "main", &n, None, "deleted", None);
            }
        }
        Ok(removed)
    }

    /// A plugin names a secret in a `net` request: the kernel places it into that hop when the
    /// plugin was granted secrets, the secret is set and the URL is HTTPS to a host its
    /// `network` grant lists. Main adds what this returns to the hop and to nothing else.
    pub fn plugin_secret_place(&mut self, store: &SecretStore, plugin_id: &str, url: &str, placement: &Placement) -> Result<Insert, Verdict> {
        let caller = format!("plugin:{plugin_id}");
        let result = (|| {
            self.secrets_allowed(plugin_id, &placement.name)?;
            let host = url.strip_prefix("https://").and_then(|r| r.split(['/', '?', '#', ':']).next()).filter(|h| !h.is_empty());
            let Some(host) = host else { return Err(refuse(403, "scope_denied", "Secrets go over HTTPS only")) };
            let hosts: Vec<String> = self.registry.manifest(plugin_id).into_iter().flat_map(|m| m.permissions.iter()).filter_map(|r| match &r.permission {
                Permission::Network { hosts } => Some(hosts.clone()),
                _ => None,
            }).flatten().collect();
            if !host_allowed(&hosts, host) {
                return Err(refuse(403, "scope_denied", format!("{host} is not among the hosts {plugin_id} declares")));
            }
            let (query, header) = (placement.query.as_deref(), placement.header.as_deref());
            if query.is_some() == header.is_some() {
                return Err(refuse(400, "invalid_params", "Place a secret in one query parameter or one header"));
            }
            if !query.or(header).is_some_and(token_ok) {
                return Err(refuse(400, "invalid_params", "Invalid parameter or header name"));
            }
            if header.is_some_and(|h| h.eq_ignore_ascii_case("cookie") || h.eq_ignore_ascii_case("host")) {
                return Err(refuse(400, "invalid_params", "A secret cannot go in that header"));
            }
            let value = store.get(&store_name(plugin_id, &placement.name)).ok_or_else(|| refuse(404, "target_unavailable", format!("The secret {} is not set; set it in Settings › Plugins", placement.name)))?;
            Ok(Insert { header: header.map(|h| (h.to_string(), value.to_string())), query: query.map(|q| (q.to_string(), value.to_string())) })
        })();
        let (outcome, detail) = match &result {
            Ok(_) => ("placed", crate::runtime::origin(url)),
            Err(Verdict::Refuse { code, .. }) => ("refuse", Some(code.clone())),
            Err(_) => ("refuse", None),
        };
        self.audit.append("secret", &caller, &placement.name, None, outcome, detail);
        result
    }
}
