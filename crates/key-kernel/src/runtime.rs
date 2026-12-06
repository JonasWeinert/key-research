//! What the kernel decides for sandboxed runtimes beyond action calls (K8): a plugin's
//! `net` requests (declared hosts only), its page capabilities in the browser add-on (declared
//! per site, then allowed by the person per site), and its safety limits and usage in the
//! ledger. Every decision is audited like an action's.
use crate::policy::{Asker, Verdict, refuse};
use crate::{Kernel, now_ms};
use key_plugin_api::{PageCapability, Permission};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;

/// `*.crossref.org` matches subdomains; anything else matches exactly.
pub fn host_allowed(patterns: &[String], host: &str) -> bool {
    let host = host.to_ascii_lowercase();
    patterns.iter().any(|p| {
        let p = p.to_ascii_lowercase();
        match p.strip_prefix("*.") {
            Some(base) => host.ends_with(&format!(".{base}")),
            None => host == p,
        }
    })
}

/// A `*` glob over a whole URL (`https://link.springer.com/*`).
pub fn url_matches(pattern: &str, url: &str) -> bool {
    let parts: Vec<&str> = pattern.split('*').collect();
    if parts.len() == 1 {
        return pattern == url;
    }
    let (first, last) = (parts[0], parts[parts.len() - 1]);
    if url.len() < first.len() + last.len() || !url.starts_with(first) || !url.ends_with(last) {
        return false;
    }
    let mut rest = &url[first.len()..url.len() - last.len()];
    for part in &parts[1..parts.len() - 1] {
        match rest.find(part) {
            Some(i) => rest = &rest[i + part.len()..],
            None => return false,
        }
    }
    true
}

/// `https://host[:port]` of a URL, or `None` for anything that is not http(s).
pub fn origin(url: &str) -> Option<String> {
    let (scheme, rest) = url.split_once("://")?;
    if scheme != "https" && scheme != "http" {
        return None;
    }
    let authority = rest.split(['/', '?', '#']).next()?.rsplit('@').next()?.to_ascii_lowercase();
    (!authority.is_empty()).then(|| format!("{scheme}://{authority}"))
}

/// The loopback host and port of an `http(s)://` URL naming this computer (`127.0.0.1`,
/// `localhost`, `[::1]`), or `None` for any other URL. Credentials in the URL are never loopback
/// (they are refused as any other URL is).
pub fn loopback(url: &str) -> Option<(String, Option<u16>)> {
    let (scheme, rest) = url.split_once("://")?;
    if !scheme.eq_ignore_ascii_case("http") && !scheme.eq_ignore_ascii_case("https") {
        return None;
    }
    let authority = rest.split(['/', '?', '#']).next()?.to_ascii_lowercase();
    if authority.contains('@') {
        return None;
    }
    let (host, port) = match authority.strip_prefix('[') {
        Some(v6) => {
            let (host, after) = v6.split_once(']')?;
            (host.to_string(), after.strip_prefix(':'))
        }
        None => match authority.split_once(':') {
            Some((h, p)) => (h.to_string(), Some(p)),
            None => (authority.clone(), None),
        },
    };
    let host = host.trim_end_matches('.').to_string();
    if !matches!(host.as_str(), "127.0.0.1" | "localhost" | "::1") {
        return None;
    }
    let port = match port {
        None => None,
        Some(p) => Some(p.parse::<u16>().ok().filter(|p| *p != 0)?),
    };
    Some((host, port))
}

type SiteGrants = BTreeMap<String, BTreeSet<String>>;

impl Kernel {
    fn site_grants_path(&self) -> Option<PathBuf> {
        self.choices_path.as_ref().and_then(|p| p.parent()).map(|d| d.join("site-grants.json"))
    }

    pub(crate) fn site_grants(&self) -> SiteGrants {
        self.site_grants_path().and_then(|p| std::fs::read_to_string(p).ok()).and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_else(|| self.memory_site_grants.clone())
    }

    fn save_site_grants(&mut self, grants: SiteGrants) {
        if let Some(path) = self.site_grants_path() {
            if let Some(dir) = path.parent() {
                let _ = std::fs::create_dir_all(dir);
            }
            let tmp = path.with_extension("tmp");
            if let Ok(text) = serde_json::to_string_pretty(&grants)
                && std::fs::write(&tmp, text).is_ok()
            {
                let _ = std::fs::rename(&tmp, &path);
            }
        }
        self.memory_site_grants = grants;
    }

    fn plugin_on(&self, plugin_id: &str) -> Result<(), Verdict> {
        if self.registry.manifest(plugin_id).is_none() {
            return Err(refuse(404, "unknown_action", format!("No plugin {plugin_id}")));
        }
        if !self.registry.is_on(plugin_id) {
            return Err(refuse(403, "plugin_disabled", format!("{plugin_id} is turned off")));
        }
        Ok(())
    }

    fn audited(&mut self, plugin_id: &str, subject: &str, verdict: Verdict) -> Verdict {
        let (outcome, detail) = match &verdict {
            Verdict::Allow => ("allow", None),
            Verdict::Confirm { reason, .. } => ("confirm", Some(reason.clone())),
            Verdict::Refuse { code, .. } => ("refuse", Some(code.clone())),
        };
        self.audit.append("decision", &format!("plugin:{plugin_id}"), subject, None, outcome, detail);
        verdict
    }

    /// A plugin's request through the `net` service: HTTPS to a host its `network` grant lists,
    /// or (M2) HTTP(S) to this computer's loopback on a port its opt-in `localService` grant
    /// lists. Loopback without that grant, and every other private address, is refused.
    pub fn decide_net(&mut self, plugin_id: &str, url: &str) -> Verdict {
        let verdict = (|| {
            self.plugin_on(plugin_id)?;
            let permissions: Vec<Permission> = self.registry.manifest(plugin_id).into_iter().flat_map(|m| m.permissions.iter()).map(|r| r.permission.clone()).collect();
            if let Some((host, port)) = loopback(url) {
                let ports: Vec<u16> = permissions.iter().filter_map(|p| match p {
                    Permission::LocalService { ports } => Some(ports.clone()),
                    _ => None,
                }).flatten().collect();
                let Some(port) = port else { return Err(refuse(403, "scope_denied", "A local service is reached on an explicit port")) };
                if !ports.contains(&port) {
                    return Err(refuse(403, "scope_denied", format!("{host}:{port} is a service on this computer, and {plugin_id} has no localService permission for port {port}")));
                }
                return Ok(Verdict::Allow);
            }
            let host = url.strip_prefix("https://").and_then(|r| r.split(['/', '?', '#', ':']).next()).filter(|h| !h.is_empty());
            let Some(host) = host else { return Err(refuse(403, "scope_denied", "Plugins fetch over HTTPS only")) };
            let hosts: Vec<String> = permissions.iter().filter_map(|p| match p {
                Permission::Network { hosts } => Some(hosts.clone()),
                _ => None,
            }).flatten().collect();
            if !host_allowed(&hosts, host) {
                return Err(refuse(403, "scope_denied", format!("{host} is not among the hosts {plugin_id} declares")));
            }
            Ok(Verdict::Allow)
        })()
        .unwrap_or_else(|v| v);
        let subject = format!("net.fetch {}", origin(url).unwrap_or_default());
        self.audited(plugin_id, &subject, verdict)
    }

    /// A page capability for a plugin on a page: declared in its manifest for the site, then
    /// allowed by the person for that site (the first use asks in Key).
    pub fn decide_page(&mut self, plugin_id: &str, capability: PageCapability, url: &str, confirmed: bool) -> Verdict {
        let cap = serde_json::to_value(capability).ok().and_then(|v| v.as_str().map(str::to_string)).unwrap_or_default();
        let verdict = (|| {
            self.plugin_on(plugin_id)?;
            let site = origin(url).ok_or_else(|| refuse(400, "invalid_params", "Page capabilities apply to web pages only"))?;
            let manifest = self.registry.manifest(plugin_id).cloned().expect("checked");
            let declared = manifest.permissions.iter().any(|r| matches!(&r.permission, Permission::BrowserPage { capabilities, sites } if capabilities.contains(&capability) && sites.iter().any(|s| url_matches(s, url))));
            if !declared {
                return Err(refuse(403, "scope_denied", format!("{} does not declare {cap} on {site}", manifest.name)));
            }
            let mut grants = self.site_grants();
            if grants.get(plugin_id).is_some_and(|s| s.contains(&site)) {
                return Ok(Verdict::Allow);
            }
            if confirmed {
                grants.entry(plugin_id.to_string()).or_default().insert(site);
                self.save_site_grants(grants);
                return Ok(Verdict::Allow);
            }
            Err(Verdict::Confirm { by: Asker::Key, reason: format!("{} wants to read and act on {site}", manifest.name) })
        })()
        .unwrap_or_else(|v| v);
        self.audited(plugin_id, &format!("browser.{cap} {}", origin(url).unwrap_or_default()), verdict)
    }

    /// The sites the person allowed for each plugin.
    pub fn site_grant_list(&self) -> Value {
        json!(self.site_grants())
    }

    /// Withdraws a site (or every site with `None`) from a plugin.
    pub fn revoke_site(&mut self, plugin_id: &str, site: Option<&str>) {
        let mut grants = self.site_grants();
        match site {
            Some(site) => {
                if let Some(sites) = grants.get_mut(plugin_id) {
                    sites.remove(site);
                }
            }
            None => {
                grants.remove(plugin_id);
            }
        }
        grants.retain(|_, s| !s.is_empty());
        self.save_site_grants(grants);
        self.audit.append("grant", "main", &format!("browser.site {plugin_id}"), None, "revoke", site.map(str::to_string));
    }

    /// A sandboxed call's cost, from the runtime: booked in the ledger and checked against
    /// the plugin's safety limits. Returns the overrun, if any.
    pub fn plugin_usage(&mut self, plugin_id: &str, wall_ms: u64, memory_bytes: u64, ok: bool) -> Value {
        let now = now_ms();
        let _ = self.scheduler.record_call(plugin_id, key_scheduler::Trigger::Action("plugin".into()), key_scheduler::Usage { cpu_ms: wall_ms, wall_ms, net_bytes: 0, tokens: 0 }, ok, now);
        let _ = self.scheduler.set_memory(plugin_id, memory_bytes);
        let overrun = self.scheduler.check_call(plugin_id, wall_ms, memory_bytes, now).ok().flatten();
        json!({"overrun": overrun})
    }

    /// A plugin's safety limits (K3's defaults unless the person raised them).
    pub fn plugin_limits(&self, plugin_id: &str) -> Option<key_scheduler::Limits> {
        self.scheduler.account(plugin_id).map(|a| a.limits)
    }

    pub fn set_plugin_limits(&mut self, plugin_id: &str, limits: key_scheduler::Limits) -> Result<(), String> {
        self.scheduler.set_limits(plugin_id, limits).map_err(|e| format!("{e:?}"))?;
        self.audit.append("grant", "main", &format!("scheduler.limits {plugin_id}"), None, "set", Some(format!("{} ms, {} MB", limits.call_ms, limits.memory_mb)));
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn origins_and_globs() {
        assert_eq!(origin("https://Link.Springer.com/book/x?y").as_deref(), Some("https://link.springer.com"));
        assert_eq!(origin("https://user@host.test:8443/x").as_deref(), Some("https://host.test:8443"));
        assert_eq!(origin("file:///etc/passwd"), None);
        assert!(url_matches("https://link.springer.com/*", "https://link.springer.com/book/1"));
        assert!(!url_matches("https://link.springer.com/*", "https://link.springer.com.evil.test/"));
        assert!(host_allowed(&["*.crossref.org".into()], "api.crossref.org"));
        assert!(!host_allowed(&["*.crossref.org".into()], "crossref.org.evil.test"));
    }
}
