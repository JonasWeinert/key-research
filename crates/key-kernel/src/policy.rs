//! The decision for one call (plugins.md §2.4 change 4, §2.7, §8): which action it is, who
//! owns it and where it runs, and whether this caller may run it now, must ask first, or is
//! refused. Main executes only what this approves.
use crate::caller::{Caller, Grant};
use crate::register::{Facts, Route, SpecFacts};
use key_plugin_api::OsService;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Component, Path, PathBuf};

/// What main found out about the call's context that the kernel cannot see itself.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CallFacts {
    /// The window a `ui.*`/`os.*` call names, as the shell reports it; absent when the
    /// window is closed or unknown (the executor gives its own error).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub window: Option<WindowFacts>,
    /// The Office document a call names (`params.doc`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub document: Option<DocumentFacts>,
    /// For the `ui` caller: whether the call came from the window's workspace shell (where
    /// Settings live) or from a view inside it. Main stamps it from the IPC sender.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin: Option<Origin>,
}

/// Which part of a Key window called (`CallFacts::origin`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Origin {
    /// The workspace shell: its chrome, sidebar, sheets and Settings.
    Shell,
    /// A view in one of its tabs (a reader, a note, a plugin's view).
    View,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowFacts {
    pub window_id: u64,
    pub workspace_id: String,
    /// The workspace of every view in the window's tabs; `None` for a view of no workspace.
    #[serde(default)]
    pub view_workspace_ids: Vec<Option<String>>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentFacts {
    /// The workspace whose view shows it, or that opened it through this caller.
    #[serde(default)]
    pub owner: Option<String>,
    /// Its file, when saved.
    #[serde(default)]
    pub path: Option<String>,
    /// The Office host no longer has it.
    #[serde(default)]
    pub unavailable: bool,
}

/// One call, stamped by main.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Call {
    pub caller: Caller,
    /// For API and CLI clients: the grant record of the client main authenticated. Agent
    /// sessions and plugins take the grant the kernel holds; the person needs none.
    #[serde(default)]
    pub grant: Option<Grant>,
    pub action: String,
    #[serde(default = "empty_object")]
    pub params: Value,
    /// The workspace the request is made in (the API's `workspaceId` query, a session's).
    #[serde(default)]
    pub workspace_id: Option<String>,
    /// Catalogue facts for actions the TypeScript owners define (UI, Office).
    #[serde(default)]
    pub spec: Option<SpecFacts>,
    #[serde(default)]
    pub facts: CallFacts,
    /// The person approved this call after an earlier `confirm` verdict.
    #[serde(default)]
    pub confirmed: bool,
    /// For a `workspace` confirmation: `"all"` when the person chose All workspaces.
    #[serde(default)]
    pub grant_scope: Option<String>,
    /// How an external call arrived (`rest`, `mcp`, `events`, `agent`), for the audit trail.
    #[serde(default)]
    pub via: Option<String>,
}

fn empty_object() -> Value {
    Value::Object(Default::default())
}

/// Who asks the person before a call may run.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Asker {
    /// Key's own sheet (sealed OS services, and every confirmation for API clients).
    Key,
    /// Whoever runs the caller's process (an agent session's approval row).
    Owner,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "verdict", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Verdict {
    Allow,
    /// Ask the person, then call again with `confirmed`.
    Confirm { by: Asker, reason: String },
    /// `status` is the HTTP status external callers see.
    Refuse { status: u16, code: String, message: String },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Decision {
    /// The audit entry recording it; send it back with the result.
    pub id: u64,
    /// The current name (aliases resolved).
    pub action: String,
    /// Parameters with an alias's mapping applied.
    pub params: Value,
    pub owner: Option<String>,
    pub route: Option<Route>,
    /// Whether the register knows the action's facts (unknown names reach the executor,
    /// which gives its own error).
    pub known: bool,
    #[serde(default)]
    pub mutates: bool,
    #[serde(flatten)]
    pub verdict: Verdict,
    /// Plugins intercepting `action.run` for this call, in order (approved calls only); main
    /// runs them through `hooks.begin`/`hooks.step` before executing.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub interceptors: Vec<String>,
    /// The operation hooks this call runs (`operation_hooks.rs`), those a plugin listens to.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub hooks: Vec<crate::operation_hooks::OperationHook>,
    /// M2: the seam action the caller named when the call runs as the chosen provider's own
    /// action (`action`), e.g. `media.transcribe` for `com.example.local-transcriber.transcribe`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seam_action: Option<String>,
    /// M2: why the seam's default provider answers instead of the one the person picked.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notice: Option<String>,
}

pub(crate) fn refuse(status: u16, code: &str, message: impl Into<String>) -> Verdict {
    Verdict::Refuse { status, code: code.into(), message: message.into() }
}

/// The OS service an `os.*` action uses; links (`os.url.*`) are `openExternalUrl`, not one.
pub fn os_service(name: &str) -> Option<OsService> {
    let mut parts = name.split('.');
    if parts.next() != Some("os") || name.starts_with("os.url.") {
        return None;
    }
    Some(match parts.next() {
        Some("dialog") => OsService::Dialogs,
        Some("drag") => OsService::DragOut,
        Some("share") => OsService::Share,
        Some("mail") => OsService::Mail,
        Some("notification") => OsService::Notifications,
        Some("file") => OsService::OpenWith,
        _ => OsService::SystemServices,
    })
}

pub fn is_sealed_os(service: OsService) -> bool {
    matches!(service, OsService::Dialogs | OsService::DragOut)
}

fn os_label(service: OsService) -> &'static str {
    match service {
        OsService::Dialogs => "dialogs",
        OsService::DragOut => "dragOut",
        OsService::Share => "share",
        OsService::Mail => "mail",
        OsService::Notifications => "notifications",
        OsService::OpenWith => "openWith",
        OsService::SystemServices => "systemServices",
    }
}

/// Why the grant refuses an action, or `None` when it allows it.
pub fn grant_refusal(grant: &Grant, name: &str, facts: &Facts) -> Option<String> {
    if !grant.action_allowed(name) {
        return Some("Action is outside this client's grant".into());
    }
    if grant.read_only && facts.mutates {
        return Some("This API client is read-only".into());
    }
    if let Some(service) = os_service(name)
        && !grant.os.contains(&service)
    {
        return Some(format!("This action needs the os [{}] permission", os_label(service)));
    }
    if name.starts_with("os.url.") && !grant.open_external_url {
        return Some("This action needs the openExternalUrl permission".into());
    }
    None
}

/// Whether a window and every view in it lie inside the grant's workspaces. A view of no
/// workspace (Home, a web page) holds no workspace's data, so it does not hide its window.
pub fn window_allowed(grant: &Grant, window: &WindowFacts) -> bool {
    grant.workspace_allowed(&window.workspace_id)
        && window.view_workspace_ids.iter().all(|v| grant.workspace_ids.is_none() || v.as_deref().is_none_or(|w| grant.workspace_allowed(w)))
}

/// Lexical normalisation of an absolute path (`.` and `..` resolved without the disk).
fn lexical(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in path.components() {
        match c {
            Component::ParentDir => {
                out.pop();
            }
            Component::CurDir => {}
            other => out.push(other.as_os_str()),
        }
    }
    out
}

/// A file named by its item, as sandboxed plugins pass files to native services.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FileHandle {
    pub workspace_id: String,
    pub item_id: String,
    /// One of the item's files, when it has several (an attachment's name or hash).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
}

/// The handles in a native service's parameters: `files` (share, drag, mail) and `file`
/// (`os.file.*`). Malformed ones are an error.
pub fn file_handles(p: &serde_json::Map<String, Value>) -> Result<Vec<FileHandle>, String> {
    let mut out = Vec::new();
    let bad = |e: serde_json::Error| format!("A file handle is {{workspaceId, itemId, file?}}: {e}");
    if let Some(list) = p.get("files") {
        let list: Vec<FileHandle> = serde_json::from_value(list.clone()).map_err(bad)?;
        if list.len() > 200 {
            return Err("At most 200 files".into());
        }
        out.extend(list);
    }
    if let Some(one) = p.get("file") {
        out.push(serde_json::from_value(one.clone()).map_err(bad)?);
    }
    if out.iter().any(|h| h.workspace_id.is_empty() || h.item_id.is_empty() || h.item_id.len() > 200 || h.item_id.contains(['/', '\0'])) {
        return Err("A file handle names a workspace and an item".into());
    }
    Ok(out)
}

/// Why handles or paths in a native service's parameters are refused for this caller.
fn handle_refusal(call: &Call, grant: &Grant, p: &serde_json::Map<String, Value>) -> Option<Verdict> {
    let handles = match file_handles(p) {
        Ok(h) => h,
        Err(e) => return Some(refuse(400, "invalid_params", e)),
    };
    if matches!(call.caller, Caller::Plugin { .. }) {
        let paths = ["path", "paths", "attachments"].iter().any(|k| p.get(*k).is_some_and(|v| !v.is_null() && v.as_array().is_none_or(|a| !a.is_empty())));
        if paths {
            return Some(refuse(403, "scope_denied", "A plugin passes files as handles ({workspaceId, itemId, file}), never as paths"));
        }
    }
    for h in &handles {
        if !grant.workspace_allowed(&h.workspace_id) || call.workspace_id.as_deref().is_some_and(|ws| ws != h.workspace_id) {
            return Some(refuse(403, "scope_denied", "A file handle names a workspace outside this caller's grant"));
        }
    }
    None
}

/// Confines a file to the grant's folders, following links on disk. `output`: the file may
/// not exist yet, but its folder must, and a dangling link is never a new file.
pub fn confine(path: &str, roots: &[String], output: bool) -> Result<(), String> {
    let p = Path::new(path);
    if !p.is_absolute() || path.contains('\0') {
        return Err("Office files require an absolute allowed path".into());
    }
    let canonical = match std::fs::canonicalize(p) {
        Ok(c) => c,
        Err(e) if output && e.kind() == std::io::ErrorKind::NotFound => {
            if std::fs::symlink_metadata(p).is_ok() {
                return Err("Office output is a dangling link".into());
            }
            let (Some(parent), Some(name)) = (p.parent(), p.file_name()) else {
                return Err("Office output parent must already exist".into());
            };
            match std::fs::canonicalize(parent) {
                Ok(dir) => dir.join(name),
                Err(_) => return Err("Office output parent must already exist".into()),
            }
        }
        Err(_) => return Err("Office file is not accessible within the allowed roots".into()),
    };
    for root in roots {
        let Ok(allowed) = std::fs::canonicalize(root) else { continue };
        // A root given through a link is not a grant of where the link points.
        if allowed != lexical(Path::new(root)) {
            continue;
        }
        if canonical.starts_with(&allowed) {
            return Ok(());
        }
    }
    Err("Office file is outside this client's allowed roots".into())
}

const GENERIC_OFFICE: &[&str] = &["office.engine.command", "office.engine.query", "office.batch.run"];

/// Office's file and document rules for an external caller. `agent`: an agent session in Key
/// may work on a document open in its own workspace's windows wherever its file is (the person
/// opened it there); other files still have to be inside the grant's folders.
pub fn office_refusal(grant: &Grant, workspace_id: &str, name: &str, params: &serde_json::Map<String, Value>, document: Option<&DocumentFacts>, agent: bool) -> Option<Verdict> {
    let roots = &grant.file_roots;
    if GENERIC_OFFICE.contains(&name) && (grant.workspace_ids.is_some() || grant.action_names.is_some() || !roots.iter().any(|r| r == "/")) {
        return Some(refuse(403, "scope_denied", "Generic Office operations require all workspaces, all actions and the filesystem root"));
    }
    if params.get("doc").is_some_and(Value::is_number) {
        let owner = document.and_then(|d| d.owner.as_deref());
        if owner.is_some_and(|o| o != workspace_id) || owner.is_none() && grant.workspace_ids.is_some() {
            return Some(refuse(403, "scope_denied", "Document is outside this client's workspace grant"));
        }
        if document.is_none_or(|d| d.unavailable) {
            return Some(refuse(409, "target_unavailable", "The Office document is unavailable"));
        }
        let open_here = agent && owner == Some(workspace_id) && !workspace_id.is_empty();
        if let Some(path) = document.and_then(|d| d.path.as_deref()).filter(|p| !p.is_empty() && !open_here)
            && let Err(e) = confine(path, roots, false)
        {
            return Some(refuse(403, "scope_denied", e));
        }
    }
    if let Some(path) = params.get("path").and_then(Value::as_str)
        && let Err(e) = confine(path, roots, name != "office.document.open")
    {
        return Some(refuse(403, "scope_denied", e));
    }
    if name == "office.document.new"
        && let Some(template) = params.get("template").and_then(Value::as_str)
        && template.contains(['/', '\\'])
        && let Err(e) = confine(template, roots, false)
    {
        return Some(refuse(403, "scope_denied", e));
    }
    None
}

/// The grant-dependent part of a decision for a caller with a grant (external or plugin).
pub(crate) fn decide_granted(call: &Call, grant: &Grant, name: &str, params: &Value, facts: Option<&Facts>, route: Option<Route>) -> Verdict {
    // An app-scoped action (`scope: "app"`) is about no workspace: the request's workspace, if
    // any, is not checked against the grant nor held against the parameters.
    let app = facts.is_some_and(|f| f.app_scope);
    let workspace = call.workspace_id.as_deref().filter(|_| !app);
    if let Some(ws) = workspace
        && !grant.workspace_allowed(ws)
    {
        return refuse(403, "scope_denied", "Workspace is outside this client's grant");
    }
    let Value::Object(p) = params else {
        return refuse(400, "invalid_params", "Parameters must be an object");
    };
    let unknown = Facts::default();
    let facts = facts.unwrap_or(&unknown);
    if let Some(reason) = grant_refusal(grant, name, facts) {
        return refuse(403, "scope_denied", reason);
    }
    if name == "pdf.readAloud.start" && p.get("command").is_some_and(|v| !v.is_null()) {
        return refuse(403, "scope_denied", "External callers cannot supply a read-aloud command");
    }
    if let (Some(ws), Some(Value::String(own))) = (workspace, p.get("workspaceId"))
        && own != ws
    {
        return refuse(403, "scope_denied", "Action workspace differs from the request workspace");
    }
    if route == Some(Route::Ui)
        && p.contains_key("windowId")
        && let Some(window) = &call.facts.window
        && (workspace.is_some_and(|ws| window.workspace_id != ws) || !window_allowed(grant, window))
    {
        return refuse(403, "scope_denied", "Window is outside this client's workspace grant");
    }
    // Files cross native services as handles (plugins.md §2.11): a sandboxed plugin names
    // `{workspaceId, itemId, file?}`, never a path; trusted callers may pass either.
    if (name.starts_with("os.file.") || matches!(os_service(name), Some(OsService::Share | OsService::DragOut | OsService::Mail)))
        && let Some(v) = handle_refusal(call, grant, p)
    {
        return v;
    }
    if name.starts_with("os.file.")
        && let Some(path) = p.get("path").and_then(Value::as_str)
        && let Err(e) = confine(path, &grant.file_roots, false)
    {
        return refuse(403, "scope_denied", e);
    }
    // Files handed to the share sheet, a drag or a message stay inside the grant's folders.
    if matches!(os_service(name), Some(OsService::Share | OsService::DragOut | OsService::Mail)) {
        for key in ["paths", "attachments"] {
            for path in p.get(key).and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str) {
                if let Err(e) = confine(path, &grant.file_roots, false) {
                    return refuse(403, "scope_denied", e);
                }
            }
        }
    }
    if route == Some(Route::Office)
        && let Some(v) = office_refusal(grant, workspace.unwrap_or(""), name, p, call.facts.document.as_ref(), matches!(call.caller, Caller::Agent { .. }))
    {
        return v;
    }
    if let Some(v) = host_path_refusal(call, grant, name, p) {
        return v;
    }
    if call.confirmed {
        return Verdict::Allow;
    }
    if let Some(service) = os_service(name)
        && is_sealed_os(service)
    {
        return Verdict::Confirm { by: Asker::Key, reason: "sealed".into() };
    }
    // The person's own acts (`personOnly`: tokens, keys, pairings, proxies) and changes made
    // through a sealed seam (history, scheduler, secrets, plugins, audit) ask the person in
    // Key's sheet; a plugin asking to run its own job now does not.
    if facts.person_only {
        return Verdict::Confirm { by: Asker::Key, reason: "person".into() };
    }
    if facts.mutates && crate::register::sealed_seam(name).is_some() && !(matches!(call.caller, Caller::Plugin { .. }) && name == "scheduler.job.run") {
        return Verdict::Confirm { by: Asker::Key, reason: "sealed".into() };
    }
    if facts.destructive && !grant.preapproved_destructive {
        let by = if matches!(call.caller, Caller::Agent { .. }) { Asker::Owner } else { Asker::Key };
        return Verdict::Confirm { by, reason: "destructive".into() };
    }
    Verdict::Allow
}

/// Own-data actions that only read.
const OWN_READS: &[&str] = &["plugin.data.field.get", "plugin.data.field.list", "plugin.data.record.get", "plugin.data.record.list", "plugin.data.query"];

/// A client's own-data call names a plugin (`plugin`): its grant must cover that plugin's
/// namespace (`<pluginId>.*`, `plugin.data.<pluginId>.*` as Settings › Local API writes it, or every action). Plugin data shapes are each plugin's JSON.
pub fn plugin_namespace_refusal(grant: &Grant, name: &str, params: &Value) -> Option<Verdict> {
    if !key_actions::plugin_data::needs_plugin_caller(name) {
        return None;
    }
    let plugin = params.get("plugin").and_then(Value::as_str)?;
    let covered = grant.action_names.as_ref().is_none_or(|names| names.iter().any(|p| crate::caller::pattern_matches(p, &format!("{plugin}.data")) || *p == format!("plugin.data.{plugin}.*")));
    (!covered).then(|| refuse(403, "scope_denied", format!("This client's grant does not cover {plugin}'s data")))
}

/// Plugin data (plugins.md §2.8, K2): a plugin's own `plugin.data.*` calls run as itself and
/// need no permission (its data is its namespace); naming another plugin (`plugin`) or
/// calling the target actions needs the `pluginData {plugin, write}` permission for every
/// other plugin named. API, MCP, CLI and agent clients call the own-data actions too, naming
/// the plugin; their grant must cover its namespace ([`plugin_namespace_refusal`]). The
/// kernel's jobs (`upgrade.step`, `sweep`) are main's for plugins. `None`: not a plugin data
/// call, or not this policy's to decide (the person, clients' grants).
pub fn plugin_data_verdict(call: &Call, name: &str, params: &Value, manifest: Option<&key_plugin_api::Manifest>) -> Option<Verdict> {
    if !name.starts_with("plugin.data.") {
        return None;
    }
    let own = key_actions::plugin_data::needs_plugin_caller(name);
    let Caller::Plugin { plugin_id } = &call.caller else { return None };
    let may = |other: &str, write: bool| {
        other == plugin_id
            || manifest.is_some_and(|m| {
                m.permissions.iter().any(|r| matches!(&r.permission, key_plugin_api::Permission::PluginData { plugin, write: w } if plugin == other && (*w || !write)))
            })
    };
    if own {
        return match params.get("plugin").and_then(Value::as_str) {
            Some(other) if !may(other, !OWN_READS.contains(&name)) => Some(refuse(403, "scope_denied", format!("This needs the pluginData permission for {other}'s data"))),
            _ => Some(Verdict::Allow),
        };
    }
    let named = |key: &str| params.get(key).and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).map(String::from).collect::<Vec<_>>());
    let (plugins, write): (Vec<String>, bool) = match name {
        "plugin.data.list" | "plugin.data.columns" => return Some(Verdict::Allow),
        "plugin.data.export" => match named("plugins") {
            Some(p) => (p, false),
            None => return Some(refuse(403, "scope_denied", "Name the plugins whose data to export")),
        },
        "plugin.data.columnValues" => (named("keys").unwrap_or_default().iter().filter_map(|k| k.split_once('#').map(|(p, _)| p.to_string())).collect(), false),
        "plugin.data.import" => (
            params.pointer("/bundle/plugins").and_then(Value::as_array).into_iter().flatten().filter_map(|p| p.get("plugin").and_then(Value::as_str).map(String::from)).collect(),
            true,
        ),
        "plugin.data.uninstall" | "plugin.data.delete" => (params.get("plugin").and_then(Value::as_str).map(String::from).into_iter().collect(), true),
        _ => return Some(refuse(403, "scope_denied", "Only Key runs plugin data maintenance")),
    };
    if let Some(other) = plugins.iter().find(|p| !may(p, write)) {
        let kind = if write { "write" } else { "read" };
        return Some(refuse(403, "scope_denied", format!("This needs the pluginData permission to {kind} {other}'s data")));
    }
    if name == "plugin.data.delete" && !call.confirmed {
        return Some(Verdict::Confirm { by: Asker::Key, reason: "destructive".into() });
    }
    Some(Verdict::Allow)
}

/// Confines host filesystem path arguments on library and PDF actions to `grant.file_roots`,
/// and blocks sandboxed plugins from passing host paths at all.
fn host_path_refusal(call: &Call, grant: &Grant, name: &str, p: &serde_json::Map<String, Value>) -> Option<Verdict> {
    let (keys, output): (&[&str], bool) = match name {
        "library.import.files" => (&["paths"], false),
        "library.source.attachFile" => (&["path", "carryFrom"], false),
        "library.source.addFullText" | "library.folder.link" | "library.bibFile.link" => (&["path"], false),
        "library.web.clipImport" | "library.web.preview" | "library.web.save" | "library.web.metadata" | "library.web.applyMetadata" => (&["htmlPath"], false),
        "library.web.attachFullText" => (&["path", "htmlPath"], false),
        "library.export.markdown.render" | "pdf.export.annotated" => (&["path"], true),
        _ => return None,
    };
    let mut paths = Vec::new();
    for key in keys {
        match p.get(*key) {
            None | Some(Value::Null) => {}
            Some(Value::String(s)) => paths.push(s.as_str()),
            Some(Value::Array(items)) => {
                for item in items {
                    let Some(s) = item.as_str() else {
                        return Some(refuse(400, "invalid_params", format!("{key} must contain file path strings")));
                    };
                    paths.push(s);
                }
            }
            Some(_) => return Some(refuse(400, "invalid_params", format!("{key} must be a file path"))),
        }
    }
    if paths.is_empty() {
        return None;
    }
    if matches!(call.caller, Caller::Plugin { .. }) {
        return Some(refuse(403, "scope_denied", "A plugin cannot pass host filesystem paths"));
    }
    for path in paths {
        if let Err(e) = confine(path, &grant.file_roots, output) {
            return Some(refuse(403, "scope_denied", e));
        }
    }
    None
}

#[cfg(test)]
mod plugin_data_grant_tests {
    use super::*;

    #[test]
    fn a_clients_plugin_data_rule_covers_that_plugin_only() {
        let grant = |rule: &str| Grant { action_names: Some(vec![rule.into()]), ..Grant::person() };
        let params = serde_json::json!({ "plugin": "org.example.notes", "key": "k" });
        for rule in ["plugin.data.org.example.notes.*", "org.example.notes.*", "*"] {
            assert!(plugin_namespace_refusal(&grant(rule), "plugin.data.record.get", &params).is_none(), "{rule}");
        }
        assert!(plugin_namespace_refusal(&grant("plugin.data.org.other.*"), "plugin.data.record.get", &params).is_some());
    }

    #[test]
    fn non_object_params_and_external_read_aloud_command_are_refused() {
        let call = Call {
            caller: Caller::Api { client_id: "c1".into() },
            grant: None,
            action: "library.summary.get".into(),
            params: Value::Null,
            workspace_id: Some("w1".into()),
            spec: None,
            facts: CallFacts::default(),
            confirmed: false,
            grant_scope: None,
            via: None,
        };
        let grant = Grant::person();
        assert!(matches!(
            decide_granted(&call, &grant, "library.summary.get", &Value::Null, None, None),
            Verdict::Refuse { status: 400, .. }
        ));
        let cmd_params = serde_json::json!({ "workspaceId": "w1", "reader": "r", "items": [], "command": "id" });
        assert!(matches!(
            decide_granted(&call, &grant, "pdf.readAloud.start", &cmd_params, None, None),
            Verdict::Refuse { status: 403, .. }
        ));
    }

    #[test]
    fn library_and_pdf_host_paths_are_confined_to_file_roots() {
        let allowed = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let allowed_root = std::fs::canonicalize(allowed.path()).unwrap();
        let ok_file = allowed_root.join("page.html");
        let bad_file = outside.path().join("secret.html");
        std::fs::write(&ok_file, "<html/>").unwrap();
        std::fs::write(&bad_file, "secret").unwrap();

        let api_call = Call {
            caller: Caller::Api { client_id: "c1".into() },
            grant: None,
            action: "library.web.metadata".into(),
            params: Value::Null,
            workspace_id: Some("w1".into()),
            spec: None,
            facts: CallFacts::default(),
            confirmed: false,
            grant_scope: None,
            via: None,
        };
        let grant = Grant { file_roots: vec![allowed_root.to_string_lossy().into()], ..Grant::person() };
        let ok_params = serde_json::json!({ "workspaceId": "w1", "url": "https://example.org", "htmlPath": ok_file });
        let bad_params = serde_json::json!({ "workspaceId": "w1", "url": "https://example.org", "htmlPath": bad_file });
        assert_eq!(decide_granted(&api_call, &grant, "library.web.metadata", &ok_params, None, None), Verdict::Allow);
        assert!(matches!(
            decide_granted(&api_call, &grant, "library.web.metadata", &bad_params, None, None),
            Verdict::Refuse { status: 403, .. }
        ));

        let export_bad = serde_json::json!({ "workspaceId": "w1", "path": outside.path().join("out.pdf") });
        assert!(matches!(
            decide_granted(&api_call, &grant, "pdf.export.annotated", &export_bad, None, None),
            Verdict::Refuse { status: 403, .. }
        ));

        let plugin_call = Call { caller: Caller::Plugin { plugin_id: "org.example.p".into() }, ..api_call };
        assert!(matches!(
            decide_granted(&plugin_call, &Grant::person(), "library.web.metadata", &ok_params, None, None),
            Verdict::Refuse { status: 403, .. }
        ));
    }
}
