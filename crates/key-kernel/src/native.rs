//! Native OS services as kernel services (plugins.md §2.11, Q12, Q15).
//!
//! Every `os.*` call is first an action the kernel decides and audits ([`crate::Kernel::decide`]).
//! What happens next depends on where the service can run:
//!
//! - **The kernel performs it** through a [`Platform`]: opening, revealing and open-with
//!   (`NSWorkspace`), mail compose (`NSSharingService`, in a one-shot helper with its own run
//!   loop, [`mac::helper_main`]) and system services (`NSPerformService`).
//! - **Main presents it** when only the process owning the window can: the open and save
//!   panels (sheets), the share sheet, drag sessions and notifications (posted under the app's
//!   bundle identity). For these the kernel turns an approved decision into an exact
//!   [`Instruction`] with a ticket ([`Native::prepare`]); main's presenter draws only that, and
//!   reports back ([`Native::finish`]), which the kernel validates and audits. The presenter
//!   holds no logic: filters, panel properties, which kind of item a share sheet offers, which
//!   files exist, and the copies made only to be shared are all decided here.
//!
//! `os.dialogs` and `os.dragOut` are sealed: no plugin can provide or intercept them
//! (`register::sealed_seam`), and only a decision can open a ticket. Tests and test mode use
//! [`FakePlatform`], which records instead of acting.
use crate::Kernel;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

/// How long a copy made for a share stays after its sheet closed (Mail, AirDrop and Messages
/// read the file after the sheet is gone).
pub const SHARE_COPY_TTL_MS: u64 = 10 * 60_000;
/// A copy whose share never reached a sheet goes after this long.
pub const ORPHAN_COPY_TTL_MS: u64 = 60 * 60_000;
const MAX_FILES: usize = 200;

/// The OS calls the kernel itself makes. [`MacPlatform`] acts; [`FakePlatform`] records.
pub trait Platform: Send {
    fn open(&mut self, path: &str) -> Result<(), String>;
    fn reveal(&mut self, path: &str) -> Result<(), String>;
    fn open_with(&mut self, path: &str, app: &str) -> Result<(), String>;
    fn apps(&mut self, path: &str) -> Result<Vec<crate::os::App>, String>;
    fn compose_mail(&mut self, mail: &Mail) -> Result<(), String>;
    /// Runs a Services menu service on text; its answer, if it returns one.
    fn perform_service(&mut self, service: &str, text: &str) -> Result<Option<String>, String>;
    /// What a fake recorded (empty for the real platform).
    fn recorded(&self) -> Vec<Value> {
        Vec::new()
    }
}

/// The Mac, through objc2.
pub struct MacPlatform;

impl Platform for MacPlatform {
    fn open(&mut self, path: &str) -> Result<(), String> {
        crate::os::open(path)
    }
    fn reveal(&mut self, path: &str) -> Result<(), String> {
        crate::os::reveal(path)
    }
    fn open_with(&mut self, path: &str, app: &str) -> Result<(), String> {
        crate::os::open_with(path, app)
    }
    fn apps(&mut self, path: &str) -> Result<Vec<crate::os::App>, String> {
        crate::os::apps(path)
    }
    fn compose_mail(&mut self, mail: &Mail) -> Result<(), String> {
        #[cfg(target_os = "macos")]
        return mac::compose_mail(mail);
        #[cfg(not(target_os = "macos"))]
        {
            let _ = mail;
            Err("Mail compose needs macOS".into())
        }
    }
    fn perform_service(&mut self, service: &str, text: &str) -> Result<Option<String>, String> {
        #[cfg(target_os = "macos")]
        return mac::perform_service(service, text);
        #[cfg(not(target_os = "macos"))]
        {
            let _ = (service, text);
            Err("System services need macOS".into())
        }
    }
}

/// Records every call and acts on nothing: headless tests and Key's test mode.
#[derive(Default)]
pub struct FakePlatform {
    pub calls: Vec<Value>,
    /// The apps `apps` lists for any file.
    pub apps: Vec<crate::os::App>,
}

impl FakePlatform {
    fn record(&mut self, call: Value) {
        self.calls.push(call);
        let excess = self.calls.len().saturating_sub(256);
        self.calls.drain(..excess);
    }
}

impl Platform for FakePlatform {
    fn open(&mut self, path: &str) -> Result<(), String> {
        exists(path)?;
        self.record(json!({"call": "open", "path": path}));
        Ok(())
    }
    fn reveal(&mut self, path: &str) -> Result<(), String> {
        exists(path)?;
        self.record(json!({"call": "reveal", "path": path}));
        Ok(())
    }
    fn open_with(&mut self, path: &str, app: &str) -> Result<(), String> {
        exists(path)?;
        self.record(json!({"call": "openWith", "path": path, "app": app}));
        Ok(())
    }
    fn apps(&mut self, path: &str) -> Result<Vec<crate::os::App>, String> {
        exists(path)?;
        Ok(self.apps.clone())
    }
    fn compose_mail(&mut self, mail: &Mail) -> Result<(), String> {
        self.record(json!({"call": "mail", "mail": mail}));
        Ok(())
    }
    fn perform_service(&mut self, service: &str, text: &str) -> Result<Option<String>, String> {
        self.record(json!({"call": "service", "service": service, "text": text}));
        Ok(Some(text.to_string()))
    }
    fn recorded(&self) -> Vec<Value> {
        self.calls.clone()
    }
}

fn exists(path: &str) -> Result<&Path, String> {
    if !path.starts_with('/') || path.contains('\0') {
        return Err("An absolute file path is required".into());
    }
    let p = Path::new(path);
    if !p.exists() {
        return Err("That file no longer exists".into());
    }
    Ok(p)
}

/// A file type filter, as the request names it.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileKind {
    #[serde(default)]
    pub name: Option<String>,
    pub extensions: Vec<String>,
}

/// `os.dialog.open`.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenRequest {
    /// Whether All files follows the kinds (the default).
    #[serde(default)]
    pub all_files: Option<bool>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub message: Option<String>,
    #[serde(default)]
    pub default_path: Option<String>,
    #[serde(default)]
    pub button_label: Option<String>,
    #[serde(default)]
    pub kinds: Vec<FileKind>,
    #[serde(default)]
    pub multiple: bool,
    /// `true`: files and folders; `"only"`: folders only (a new one may be made there).
    #[serde(default)]
    pub folders: Option<Value>,
}

/// `os.dialog.save`.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveRequest {
    /// Whether All files follows the kinds (the default).
    #[serde(default)]
    pub all_files: Option<bool>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub message: Option<String>,
    #[serde(default)]
    pub default_path: Option<String>,
    #[serde(default)]
    pub button_label: Option<String>,
    #[serde(default)]
    pub kinds: Vec<FileKind>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextFile {
    pub text: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub extension: Option<String>,
}

/// `os.share.show`: files, a text file the kernel writes for it, links or text.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareRequest {
    #[serde(default)]
    pub paths: Vec<String>,
    #[serde(default)]
    pub text_file: Option<TextFile>,
    #[serde(default)]
    pub urls: Vec<Value>,
    #[serde(default)]
    pub texts: Vec<Value>,
    #[serde(default)]
    pub x: Option<f64>,
    #[serde(default)]
    pub y: Option<f64>,
}

/// `os.mail.compose`.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Mail {
    #[serde(default)]
    pub to: Vec<String>,
    #[serde(default)]
    pub subject: String,
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub attachments: Vec<String>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct NotificationRequest {
    title: String,
    #[serde(default)]
    subtitle: Option<String>,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    silent: bool,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Filter {
    pub name: String,
    pub extensions: Vec<String>,
}

/// One kind of item per share sheet, as macOS asks: files, else links, else text.
#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum ShareItem {
    FilePaths(Vec<String>),
    Urls(Vec<String>),
    Texts(Vec<String>),
}

/// Exactly what main's presenter draws. Field names are Electron's, so the presenter passes
/// them through unchanged.
#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Instruction {
    OpenPanel {
        #[serde(skip_serializing_if = "Option::is_none")]
        title: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        message: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        default_path: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        button_label: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        filters: Option<Vec<Filter>>,
        properties: Vec<&'static str>,
    },
    SavePanel {
        #[serde(skip_serializing_if = "Option::is_none")]
        title: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        message: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        default_path: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        button_label: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        filters: Option<Vec<Filter>>,
        properties: Vec<&'static str>,
    },
    Share {
        item: ShareItem,
        #[serde(skip_serializing_if = "Option::is_none")]
        x: Option<i64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        y: Option<i64>,
    },
    Drag {
        files: Vec<String>,
    },
    Notification {
        id: String,
        title: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        subtitle: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        body: Option<String>,
        silent: bool,
    },
    Withdraw {
        id: String,
    },
}

/// An instruction handed to main, waiting for its result.
#[derive(Clone, Debug)]
struct Ticket {
    caller: String,
    action: String,
    workspace: Option<String>,
    /// The share's copies folder, released a while after the sheet closed.
    copies: Option<PathBuf>,
    /// For notifications: the id main posted it under.
    notification: Option<String>,
    /// For shares: the files the sheet offered (the caller's result).
    files: Vec<String>,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Prepared {
    pub ticket: u64,
    pub instruction: Instruction,
}

/// The native services' state in the kernel: open tickets, share copies and the platform.
pub struct Native {
    pub platform: Box<dyn Platform>,
    tickets: BTreeMap<u64, Ticket>,
    next_ticket: u64,
    /// Decisions that already opened a ticket or ran: each decision is used once.
    used: BTreeSet<u64>,
    /// Decisions' copies folders, before their share reached a sheet.
    copies: BTreeMap<u64, PathBuf>,
    share_root: PathBuf,
    /// Copies folders and when they go.
    releases: Vec<(PathBuf, u64)>,
    /// Posted notifications by id (for withdraw).
    posted: BTreeSet<String>,
}

fn clip(text: Option<String>, max: usize) -> Option<String> {
    text.map(|t| t.trim().chars().take(max).collect::<String>()).filter(|t| !t.is_empty())
}

/// A file name that is safe on macOS and not empty.
pub fn share_file_name(name: &str, extension: &str) -> String {
    let mut base = String::new();
    let mut gap = false;
    for c in name.chars() {
        if c == '/' || c == ':' || (c as u32) < 0x20 || c.is_whitespace() {
            gap = true;
        } else {
            if gap && !base.is_empty() {
                base.push(' ');
            }
            gap = false;
            base.push(c);
        }
    }
    let mut base: String = base.chars().take(120).collect::<String>().trim().to_string();
    if base.is_empty() {
        base = "Untitled".into();
    }
    let ext = extension.trim_start_matches('.');
    let clean_ext = !ext.is_empty() && ext.len() <= 16 && ext.chars().all(|c| c.is_ascii_alphanumeric());
    if clean_ext && !base.to_lowercase().ends_with(&format!(".{}", ext.to_lowercase())) { format!("{base}.{ext}") } else { base }
}

/// The sharable links: web, key:// and mailto addresses only, at most 50.
pub fn sharable_urls(urls: &[Value]) -> Vec<String> {
    urls.iter()
        .filter_map(Value::as_str)
        .filter(|u| {
            let lower = u.to_ascii_lowercase();
            ["http:", "https:", "key:", "mailto:"].iter().any(|s| lower.starts_with(s)) && !u.contains(['\n', '\r', '\0'])
        })
        .take(50)
        .map(str::to_string)
        .collect()
}

fn extensions(kind: &FileKind) -> Vec<String> {
    kind.extensions
        .iter()
        .map(|e| e.trim_start_matches('.').to_string())
        .filter(|e| e == "*" || (!e.is_empty() && e.len() <= 16 && e.chars().all(|c| c.is_ascii_alphanumeric())))
        .take(64)
        .collect()
}

/// Filters for a request's kinds: theirs, then All files unless `all` is false.
fn filters(kinds: &[FileKind], all: Option<bool>) -> Option<Vec<Filter>> {
    let mut out: Vec<Filter> = kinds
        .iter()
        .take(16)
        .map(|k| Filter { name: clip(k.name.clone(), 80).unwrap_or_else(|| "Files".into()), extensions: extensions(k) })
        .filter(|f| !f.extensions.is_empty())
        .collect();
    if out.is_empty() {
        return None;
    }
    if all != Some(false) {
        out.push(Filter { name: "All files".into(), extensions: vec!["*".into()] });
    }
    Some(out)
}

/// A starting folder or file: absolute, or a bare file name for a save panel.
fn default_path(path: Option<String>, allow_name: bool) -> Result<Option<String>, String> {
    match path.filter(|p| !p.is_empty()) {
        None => Ok(None),
        Some(p) if p.contains('\0') || p.len() > 4096 => Err("The panel's starting place is not a path".into()),
        Some(p) if p.starts_with('/') => Ok(Some(p)),
        Some(p) if allow_name && !p.contains('/') => Ok(Some(p)),
        Some(_) => Err("The panel's starting place must be an absolute path".into()),
    }
}

pub fn open_panel(r: OpenRequest) -> Result<Instruction, String> {
    let only = r.folders.as_ref().is_some_and(|f| f.as_str() == Some("only"));
    let folders = r.folders.as_ref().is_some_and(|f| f.as_bool() == Some(true));
    let properties = if only {
        vec!["openDirectory", "createDirectory"]
    } else {
        let mut p = vec!["openFile"];
        if folders {
            p.push("openDirectory");
        }
        if r.multiple {
            p.push("multiSelections");
        }
        p
    };
    Ok(Instruction::OpenPanel {
        title: clip(r.title, 200),
        message: clip(r.message, 400),
        default_path: default_path(r.default_path, false)?,
        button_label: clip(r.button_label, 40),
        filters: if only { None } else { filters(&r.kinds, r.all_files) },
        properties,
    })
}

pub fn save_panel(r: SaveRequest) -> Result<Instruction, String> {
    Ok(Instruction::SavePanel {
        title: clip(r.title, 200),
        message: clip(r.message, 400),
        default_path: default_path(r.default_path, true)?,
        button_label: clip(r.button_label, 40),
        filters: filters(&r.kinds, r.all_files),
        properties: vec!["createDirectory", "showOverwriteConfirmation"],
    })
}

/// Existing files among `paths` (absolute, at most 200). Asked-for files that are all gone are
/// an error, as the person expects to share something.
fn existing_files(paths: &[String], folders: bool) -> Result<Vec<String>, String> {
    let given: Vec<&String> = paths.iter().filter(|p| p.starts_with('/') && !p.contains('\0')).take(MAX_FILES).collect();
    let found: Vec<String> = given
        .iter()
        .filter(|p| std::fs::metadata(p).is_ok_and(|m| m.is_file() || (folders && m.is_dir())))
        .map(|p| p.to_string())
        .collect();
    if !given.is_empty() && found.is_empty() {
        return Err(if given.len() > 1 { "The files are not where Key last saw them".into() } else { "The file is not where Key last saw it".into() });
    }
    Ok(found)
}

fn valid_recipient(to: &str) -> bool {
    let to = to.trim();
    to.len() <= 254 && to.contains('@') && !to.starts_with('@') && !to.ends_with('@') && !to.chars().any(|c| c.is_whitespace() || c.is_control() || c == ',' || c == ';')
}

pub fn mail(m: Mail) -> Result<Mail, String> {
    let to: Vec<String> = m.to.iter().map(|t| t.trim().to_string()).filter(|t| !t.is_empty()).collect();
    if let Some(bad) = to.iter().find(|t| !valid_recipient(t)) {
        return Err(format!("{bad} is not an email address"));
    }
    if to.len() > 50 {
        return Err("A message can have at most 50 recipients here".into());
    }
    if m.attachments.len() > 20 {
        return Err("A message can carry at most 20 attachments here".into());
    }
    let attachments = existing_files(&m.attachments, false)?;
    Ok(Mail { to, subject: m.subject.replace(['\r', '\n'], " ").chars().take(400).collect(), body: m.body.chars().take(200_000).collect(), attachments })
}

impl Native {
    pub fn new(platform: Box<dyn Platform>, share_root: PathBuf) -> Self {
        Native { platform, tickets: BTreeMap::new(), next_ticket: 1, used: BTreeSet::new(), copies: BTreeMap::new(), share_root, releases: Vec::new(), posted: BTreeSet::new() }
    }

    /// The real Mac, or the recording fake when `KEY_KERNEL_OS=fake`.
    pub fn for_process() -> Self {
        let fake = std::env::var("KEY_KERNEL_OS").is_ok_and(|v| v == "fake") || cfg!(not(target_os = "macos"));
        let platform: Box<dyn Platform> = if fake { Box::new(FakePlatform::default()) } else { Box::new(MacPlatform) };
        Native::new(platform, std::env::temp_dir().join("key-share"))
    }

    pub fn share_root(&self) -> &Path {
        &self.share_root
    }

    /// The approved, unused decision for one of `actions`: (caller, action, workspace).
    fn take(&mut self, kernel: &Kernel, decision: u64, actions: &[&str]) -> Result<(String, String, Option<String>), String> {
        let (caller, action, workspace) = kernel.approved(decision).ok_or("Key's kernel did not approve this call")?;
        if !actions.contains(&action.as_str()) {
            return Err(format!("Decision {decision} was for {action}"));
        }
        if !self.used.insert(decision) {
            return Err(format!("Decision {decision} was already used"));
        }
        if self.used.len() > 4096
            && let Some(first) = self.used.iter().next().copied()
        {
            self.used.remove(&first);
        }
        Ok((caller, action, workspace))
    }

    fn ticket(&mut self, ticket: Ticket) -> u64 {
        let id = self.next_ticket;
        self.next_ticket += 1;
        self.tickets.insert(id, ticket);
        id
    }

    /// A folder for one share's copies (a document exported to share); its path for `name`.
    /// The folder goes once its sheet closed, or after an hour if it never showed.
    pub fn copy_path(&mut self, kernel: &mut Kernel, decision: u64, name: &str, extension: &str) -> Result<String, String> {
        let (caller, action, workspace) = kernel.approved(decision).ok_or("Key's kernel did not approve this call")?;
        if action != "os.share.show" {
            return Err(format!("Decision {decision} was for {action}"));
        }
        let dir = match self.copies.get(&decision) {
            Some(dir) => dir.clone(),
            None => {
                let dir = self.new_copies_folder()?;
                self.copies.insert(decision, dir.clone());
                self.releases.push((dir.clone(), crate::now_ms() + ORPHAN_COPY_TTL_MS));
                dir
            }
        };
        kernel.audit.append("os", &caller, "os.share.copy", workspace.as_deref(), "ok", None);
        Ok(dir.join(share_file_name(name, extension)).to_string_lossy().into_owned())
    }

    fn new_copies_folder(&self) -> Result<PathBuf, String> {
        std::fs::create_dir_all(&self.share_root).map_err(|e| format!("Key could not make a folder for shared copies: {e}"))?;
        for _ in 0..16 {
            let mut bytes = [0u8; 6];
            getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
            let name: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
            let dir = self.share_root.join(format!("share-{name}"));
            match std::fs::create_dir(&dir) {
                Ok(()) => return Ok(dir),
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(e) => return Err(format!("Key could not make a folder for shared copies: {e}")),
            }
        }
        Err("Key could not make a folder for shared copies".into())
    }

    /// Turns an approved decision into the presenter's instruction.
    pub fn prepare(&mut self, kernel: &mut Kernel, decision: u64, request: Value) -> Result<Prepared, String> {
        const PRESENTED: &[&str] = &["os.dialog.open", "os.dialog.save", "os.share.show", "os.drag.start", "os.notification.post", "os.notification.withdraw"];
        let (caller, action, workspace) = self.take(kernel, decision, PRESENTED)?;
        let mut copies = self.copies.remove(&decision);
        let mut notification = None;
        let built: Result<Instruction, String> = (|| {
            match action.as_str() {
                "os.dialog.open" => open_panel(serde_json::from_value(request).map_err(|e| format!("Invalid open panel: {e}"))?),
                "os.dialog.save" => save_panel(serde_json::from_value(request).map_err(|e| format!("Invalid save panel: {e}"))?),
                "os.share.show" => {
                    let r: ShareRequest = serde_json::from_value(request).map_err(|e| format!("Invalid share: {e}"))?;
                    let mut files = existing_files(&r.paths, false)?;
                    if let Some(t) = r.text_file {
                        let dir = match &copies {
                            Some(d) => d.clone(),
                            None => {
                                let d = self.new_copies_folder()?;
                                copies = Some(d.clone());
                                d
                            }
                        };
                        let path = dir.join(share_file_name(t.name.as_deref().unwrap_or("Untitled"), t.extension.as_deref().unwrap_or("txt")));
                        std::fs::write(&path, t.text).map_err(|e| format!("Key could not write the shared copy: {e}"))?;
                        files.push(path.to_string_lossy().into_owned());
                    }
                    let urls = sharable_urls(&r.urls);
                    let texts: Vec<String> = r.texts.iter().filter_map(Value::as_str).filter(|t| !t.is_empty()).take(50).map(|t| t.chars().take(100_000).collect()).collect();
                    let item = if !files.is_empty() {
                        ShareItem::FilePaths(files)
                    } else if !urls.is_empty() {
                        ShareItem::Urls(urls)
                    } else if !texts.is_empty() {
                        ShareItem::Texts(texts)
                    } else {
                        return Err("There is nothing to share".into());
                    };
                    let point = |v: Option<f64>| v.filter(|v| v.is_finite() && v.abs() < 1e6).map(|v| v.round() as i64);
                    let (x, y) = (point(r.x), point(r.y));
                    let (x, y) = if x.is_some() && y.is_some() { (x, y) } else { (None, None) };
                    Ok(Instruction::Share { item, x, y })
                }
                "os.drag.start" => {
                    let paths: Vec<String> = serde_json::from_value(request.get("paths").cloned().unwrap_or(Value::Null)).map_err(|_| "Name the files to drag".to_string())?;
                    let files = existing_files(&paths, true)?;
                    if files.is_empty() {
                        return Err("Name the files to drag".into());
                    }
                    Ok(Instruction::Drag { files })
                }
                "os.notification.post" => {
                    let r: NotificationRequest = serde_json::from_value(request).map_err(|e| format!("Invalid notification: {e}"))?;
                    let title = clip(Some(r.title), 120).ok_or("A notification needs a title")?;
                    let id = format!("n{}", self.next_ticket);
                    notification = Some(id.clone());
                    Ok(Instruction::Notification { id, title, subtitle: clip(r.subtitle, 120), body: clip(r.body, 400), silent: r.silent })
                }
                _ => {
                    let id = request.get("id").and_then(Value::as_str).unwrap_or_default().to_string();
                    if !self.posted.contains(&id) {
                        return Err("That notification is not showing".into());
                    }
                    Ok(Instruction::Withdraw { id })
                }
            }
        })();
        let instruction = match built {
            Ok(i) => i,
            Err(e) => {
                if let Some(dir) = copies {
                    let _ = std::fs::remove_dir_all(&dir);
                }
                kernel.audit.append("os", &caller, &action, workspace.as_deref(), "error", None);
                return Err(e);
            }
        };
        if let Some(id) = &notification {
            self.posted.insert(id.clone());
        }
        if let Instruction::Withdraw { id } = &instruction {
            self.posted.remove(id);
        }
        kernel.audit.append("os", &caller, &action, workspace.as_deref(), "presented", None);
        let files = match &instruction {
            Instruction::Share { item: ShareItem::FilePaths(f), .. } => f.clone(),
            _ => Vec::new(),
        };
        let ticket = self.ticket(Ticket { caller, action, workspace, copies, notification, files });
        Ok(Prepared { ticket, instruction })
    }

    /// The presenter's result for a ticket, validated and audited (never the paths themselves).
    /// Dialogs answer `{paths}` / `{path}`; a share `{shared, filePaths}`; a notification `{clicked}`.
    pub fn finish(&mut self, kernel: &mut Kernel, ticket: u64, result: Value) -> Result<Value, String> {
        let t = self.tickets.remove(&ticket).ok_or_else(|| format!("No open ticket {ticket}"))?;
        let path_ok = |p: &str| p.starts_with('/') && !p.contains('\0') && p.len() <= 4096;
        let (answer, outcome, detail) = match t.action.as_str() {
            "os.dialog.open" => {
                let paths: Vec<String> = result.get("paths").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).filter(|p| path_ok(p)).map(str::to_string).collect()).unwrap_or_default();
                let outcome = if paths.is_empty() { "canceled" } else { "chosen" };
                let detail = Some(format!("{} chosen", paths.len()));
                (json!({"paths": paths}), outcome, detail)
            }
            "os.dialog.save" => {
                let path = result.get("path").and_then(Value::as_str).filter(|p| path_ok(p)).map(str::to_string);
                let outcome = if path.is_some() { "chosen" } else { "canceled" };
                (json!({"path": path}), outcome, None)
            }
            "os.share.show" => {
                let shown = result.get("shown").and_then(Value::as_bool).unwrap_or(true);
                if let Some(dir) = &t.copies {
                    self.releases.retain(|(d, _)| d != dir);
                    self.releases.push((dir.clone(), crate::now_ms() + SHARE_COPY_TTL_MS));
                }
                // A sandboxed plugin passed handles: it gets no paths back.
                let files = if t.caller.starts_with("plugin:") { Vec::new() } else { t.files.clone() };
                (json!({"shared": shown, "filePaths": files}), if shown { "closed" } else { "unavailable" }, None)
            }
            "os.notification.post" => {
                let clicked = result.get("clicked").and_then(Value::as_bool).unwrap_or(false);
                if let Some(id) = &t.notification {
                    self.posted.remove(id);
                }
                (json!({"clicked": clicked}), if clicked { "clicked" } else { "closed" }, None)
            }
            _ => (json!({}), "ok", None),
        };
        kernel.audit.append("os", &t.caller, &t.action, t.workspace.as_deref(), outcome, detail);
        self.expire(crate::now_ms());
        Ok(answer)
    }

    /// `os.mail.compose`, performed by the kernel.
    pub fn compose_mail(&mut self, kernel: &mut Kernel, decision: u64, request: Value) -> Result<Value, String> {
        let (caller, action, workspace) = self.take(kernel, decision, &["os.mail.compose"])?;
        let result = serde_json::from_value::<Mail>(request).map_err(|e| format!("Invalid message: {e}")).and_then(mail).and_then(|m| self.platform.compose_mail(&m));
        kernel.audit.append("os", &caller, &action, workspace.as_deref(), if result.is_ok() { "ok" } else { "error" }, None);
        result.map(|_| json!({"composed": true}))
    }

    /// `os.services.invoke`: a Services menu service on text, performed by the kernel.
    pub fn invoke_service(&mut self, kernel: &mut Kernel, decision: u64, request: Value) -> Result<Value, String> {
        let (caller, action, workspace) = self.take(kernel, decision, &["os.services.invoke"])?;
        let service = request.get("service").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty() && s.len() <= 200 && !s.contains('\0')).map(str::to_string);
        let text = request.get("text").and_then(Value::as_str).unwrap_or_default().to_string();
        let result = match service {
            None => Err("Name a service".to_string()),
            Some(_) if text.len() > 1_000_000 => Err("The text is too long for a service".to_string()),
            Some(s) => self.platform.perform_service(&s, &text),
        };
        kernel.audit.append("os", &caller, &action, workspace.as_deref(), if result.is_ok() { "ok" } else { "error" }, None);
        result.map(|text| json!({"text": text}))
    }

    /// Copies folders whose time is up; called as the kernel works.
    pub fn expire(&mut self, now: u64) {
        let (due, keep): (Vec<_>, Vec<_>) = std::mem::take(&mut self.releases).into_iter().partition(|(_, at)| *at <= now);
        self.releases = keep;
        for (dir, _) in due {
            let _ = std::fs::remove_dir_all(dir);
        }
    }

    /// Start-up: what an earlier run left (it crashed, or quit before its timers).
    pub fn sweep(&mut self, older_than_ms: u64) -> usize {
        let Ok(entries) = std::fs::read_dir(&self.share_root) else { return 0 };
        let mut removed = 0;
        for entry in entries.flatten() {
            let path = entry.path();
            if self.releases.iter().any(|(d, _)| *d == path) {
                continue;
            }
            let age = entry.metadata().ok().and_then(|m| m.modified().ok()).and_then(|t| t.elapsed().ok()).map_or(u64::MAX, |d| d.as_millis() as u64);
            if age >= older_than_ms {
                let _ = std::fs::remove_dir_all(&path);
                removed += 1;
            }
        }
        removed
    }

    /// Quit: every copy goes now.
    pub fn clear(&mut self) {
        for (dir, _) in std::mem::take(&mut self.releases) {
            let _ = std::fs::remove_dir_all(dir);
        }
        for (_, dir) in std::mem::take(&mut self.copies) {
            let _ = std::fs::remove_dir_all(dir);
        }
        for t in std::mem::take(&mut self.tickets).into_values() {
            if let Some(dir) = t.copies {
                let _ = std::fs::remove_dir_all(dir);
            }
        }
    }

    pub fn open_tickets(&self) -> usize {
        self.tickets.len()
    }
}

#[cfg(target_os = "macos")]
pub mod mac {
    use super::Mail;
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2_app_kit::{NSPasteboard, NSPasteboardTypeString, NSPerformService, NSSharingService, NSSharingServiceNameComposeEmail};
    use objc2_foundation::{NSArray, NSDate, NSRunLoop, NSString, NSURL};
    use std::io::Write;

    /// Mail compose needs AppKit's sharing machinery and a run loop: it runs in a one-shot
    /// helper (this binary with `--os-helper mail`), so the kernel's own loop never blocks.
    pub fn compose_mail(mail: &Mail) -> Result<(), String> {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let mut child = std::process::Command::new(exe)
            .args(["--os-helper", "mail"])
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::piped())
            .spawn()
            .map_err(|e| format!("Mail could not be started: {e}"))?;
        let body = serde_json::to_vec(mail).map_err(|e| e.to_string())?;
        child.stdin.take().ok_or("Mail could not be started")?.write_all(&body).map_err(|e| e.to_string())?;
        std::thread::spawn(move || {
            let _ = child.wait();
        });
        Ok(())
    }

    /// The helper's body: an accessory app (no Dock icon) that hands the message to the
    /// person's mail app and keeps its run loop alive while that happens.
    pub fn helper_main(kind: &str) -> i32 {
        let mut input = String::new();
        if std::io::Read::read_to_string(&mut std::io::stdin(), &mut input).is_err() {
            return 2;
        }
        if kind != "mail" {
            return 2;
        }
        let Ok(mail) = serde_json::from_str::<Mail>(&input) else { return 2 };
        let Some(mtm) = objc2::MainThreadMarker::new() else { return 2 };
        let app = objc2_app_kit::NSApplication::sharedApplication(mtm);
        app.setActivationPolicy(objc2_app_kit::NSApplicationActivationPolicy::Accessory);
        // SAFETY: a static NSString constant.
        let Some(service) = NSSharingService::sharingServiceNamed(unsafe { NSSharingServiceNameComposeEmail }) else {
            eprintln!("No mail service");
            return 1;
        };
        let to: Vec<Retained<NSString>> = mail.to.iter().map(|t| NSString::from_str(t)).collect();
        service.setRecipients(Some(&NSArray::from_retained_slice(&to)));
        service.setSubject(Some(&NSString::from_str(&mail.subject)));
        let mut items: Vec<Retained<AnyObject>> = Vec::new();
        if !mail.body.is_empty() {
            items.push(Retained::into_super(Retained::into_super(NSString::from_str(&mail.body))));
        }
        for path in &mail.attachments {
            items.push(Retained::into_super(Retained::into_super(NSURL::fileURLWithPath(&NSString::from_str(path)))));
        }
        let items = NSArray::from_retained_slice(&items);
        // SAFETY: NSString and NSURL conform to NSPasteboardWriting.
        unsafe {
            if !service.canPerformWithItems(Some(&items)) {
                eprintln!("The mail app cannot compose this message");
                return 1;
            }
            service.performWithItems(&items);
        }
        NSRunLoop::currentRunLoop().runUntilDate(&NSDate::dateWithTimeIntervalSinceNow(8.0));
        0
    }

    /// Runs a Services menu service on text over a private pasteboard.
    pub fn perform_service(service: &str, text: &str) -> Result<Option<String>, String> {
        let board = NSPasteboard::pasteboardWithUniqueName();
        board.clearContents();
        // SAFETY: a static NSString constant.
        let kind = unsafe { NSPasteboardTypeString };
        board.setString_forType(&NSString::from_str(text), kind);
        let done = NSPerformService(&NSString::from_str(service), Some(&board));
        let answer = board.stringForType(kind).map(|s| s.to_string()).filter(|s| s != text);
        if done { Ok(answer) } else { Err(format!("The service “{service}” is not available")) }
    }
}
