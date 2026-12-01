// A linked folder's terminals and what can run there (`file_environments`, `file_terminal_*`).
// Each session belongs to the workspace that opened it (its store's root).
use crate::{Files, arg, to_json};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};

pub fn folder(files: &Files, id: &str, dir: &str) -> Result<PathBuf, String> {
    let folder = files
        .store
        .linked_folder(id)?
        .ok_or("Connected folder not found in this workspace")?;
    let path = if dir.is_empty() {
        PathBuf::from(folder.path)
            .canonicalize()
            .map_err(|e| e.to_string())?
    } else {
        key_files::commands::confined(Path::new(&folder.path), Path::new(dir))?
    };
    if !path.is_dir() {
        return Err("Not a connected directory".into());
    }
    Ok(path)
}
pub fn dispatch(files: &Files, command: &str, args: &Value) -> Option<Result<Value, String>> {
    if !matches!(
        command,
        "file_environments"
            | "file_terminal_open"
            | "file_terminal_input"
            | "file_terminal_resize"
            | "file_terminal_poll"
            | "file_terminal_close"
    ) {
        return None;
    }
    let run = || -> Result<Value, String> {
        let owner = files.owner();
        let terminals = &files.terminals;
        match command {
            "file_environments" => {
                let id: String = arg(args, "folderId")?;
                let dir = arg::<Option<String>>(args, "dir")?.unwrap_or_default();
                let cwd = folder(files, &id, &dir)?;
                let root = folder(files, &id, "")?;
                let home = std::env::var_os("HOME")
                    .map(PathBuf::from)
                    .ok_or("Home directory unavailable")?;
                to_json(files.environments.get(
                    &root,
                    &cwd,
                    &home,
                    &std::env::var_os("PATH").unwrap_or_default(),
                    arg::<Option<bool>>(args, "refresh")?.unwrap_or(false),
                )?)
            }
            "file_terminal_open" => {
                let dir = arg::<Option<String>>(args, "dir")?.unwrap_or_default();
                let cwd = folder(files, &arg::<String>(args, "folderId")?, &dir)?;
                let shell = std::env::var("SHELL")
                    .ok()
                    .filter(|p| Path::new(p).is_absolute() && Path::new(p).is_file())
                    .unwrap_or_else(|| "/bin/sh".into());
                to_json(
                    json!({"session":terminals.open(&owner,&cwd,&[shell],arg::<Option<u16>>(args,"cols")?.unwrap_or(80),arg::<Option<u16>>(args,"rows")?.unwrap_or(24))?}),
                )
            }
            "file_terminal_input" => to_json(terminals.input(
                &owner,
                arg(args, "session")?,
                &arg::<String>(args, "text")?,
            )?),
            "file_terminal_resize" => to_json(terminals.resize(
                &owner,
                arg(args, "session")?,
                arg(args, "cols")?,
                arg(args, "rows")?,
            )?),
            "file_terminal_poll" => to_json(terminals.poll(&owner, arg(args, "session")?)?),
            "file_terminal_close" => to_json(terminals.close(&owner, arg(args, "session")?)?),
            _ => unreachable!(),
        }
    };
    Some(run())
}
