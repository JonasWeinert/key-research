//! Native OS services the kernel performs itself (plugins.md §2.11, Q12): opening a file in
//! its default app or a chosen one, revealing it in Finder, and the apps that can open it
//! (`os.files`, through `NSWorkspace`). The kernel has already decided and audited the call;
//! these only act. Window-bound services (sheets, the share picker, drag sessions) are drawn by
//! main's presenter, because only the process owning the window can.
use std::path::Path;

#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct App {
    /// The application bundle's path.
    pub id: String,
    pub title: String,
}

fn checked(path: &str) -> Result<&Path, String> {
    if !path.starts_with('/') || path.contains('\0') {
        return Err("An absolute file path is required".into());
    }
    let p = Path::new(path);
    if !p.exists() {
        return Err("That file no longer exists".into());
    }
    Ok(p)
}

#[cfg(target_os = "macos")]
mod mac {
    use objc2_app_kit::NSWorkspace;
    use objc2_foundation::{NSArray, NSString, NSURL};

    fn url(path: &str) -> objc2::rc::Retained<NSURL> {
        NSURL::fileURLWithPath(&NSString::from_str(path))
    }
    pub fn open(path: &str) -> bool {
        NSWorkspace::sharedWorkspace().openURL(&url(path))
    }
    pub fn reveal(path: &str) {
        NSWorkspace::sharedWorkspace().activateFileViewerSelectingURLs(&NSArray::from_retained_slice(&[url(path)]));
    }
    #[allow(deprecated)]
    pub fn open_with(path: &str, app: &str) -> bool {
        NSWorkspace::sharedWorkspace().openFile_withApplication(&NSString::from_str(path), Some(&NSString::from_str(app)))
    }
    pub fn apps(path: &str) -> Vec<String> {
        NSWorkspace::sharedWorkspace()
            .URLsForApplicationsToOpenURL(&url(path))
            .iter()
            .filter_map(|u| u.path().map(|p| p.to_string()))
            .collect()
    }
}

/// Opens a file or folder in its default application.
pub fn open(path: &str) -> Result<(), String> {
    let _ = checked(path)?;
    #[cfg(target_os = "macos")]
    if mac::open(path) {
        return Ok(());
    }
    Err("The file could not be opened".into())
}

/// Shows a file or folder selected in Finder.
pub fn reveal(path: &str) -> Result<(), String> {
    let _ = checked(path)?;
    #[cfg(target_os = "macos")]
    {
        mac::reveal(path);
        return Ok(());
    }
    #[allow(unreachable_code)]
    Err("Finder is not available".into())
}

/// Opens a file with an application bundle (an absolute `.app` path).
pub fn open_with(path: &str, app: &str) -> Result<(), String> {
    let _ = checked(path)?;
    if !app.starts_with('/') || !app.ends_with(".app") || !Path::new(app).is_dir() {
        return Err("That application is no longer installed".into());
    }
    #[cfg(target_os = "macos")]
    if mac::open_with(path, app) {
        return Ok(());
    }
    Err("The file could not be opened with that application".into())
}

/// The applications that can open a file, as Launch Services knows them.
pub fn apps(path: &str) -> Result<Vec<App>, String> {
    let _ = checked(path)?;
    #[cfg(target_os = "macos")]
    let list = mac::apps(path);
    #[cfg(not(target_os = "macos"))]
    let list: Vec<String> = Vec::new();
    let mut out: Vec<App> = list
        .into_iter()
        .map(|p| App { title: Path::new(&p).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default(), id: p })
        .collect();
    out.dedup_by(|a, b| a.id == b.id);
    Ok(out)
}
