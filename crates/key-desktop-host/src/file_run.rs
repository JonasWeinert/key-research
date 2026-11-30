use super::{json_output, library_store::Library};
use crate::ipc::{Output, arg};
use serde_json::{Value, json};
use std::path::PathBuf;
pub fn dispatch(library: &Library, command: &str, args: &Value) -> Option<Result<Output, String>> {
    if !matches!(command, "file_run_plan" | "file_run") {
        return None;
    }
    Some((|| {
        let id: String = arg(args, "id")?;
        let (root, relative) = super::file_commands::resolve(library, &id)?;
        let path = key_files::commands::confined(&root, &relative)?;
        let cwd = path.parent().ok_or("File has no directory")?;
        let home = std::env::var_os("HOME")
            .map(PathBuf::from)
            .ok_or("Home directory unavailable")?;
        let snapshot = library.file_environments.get(
            &root,
            cwd,
            &home,
            &std::env::var_os("PATH").unwrap_or_default(),
            arg::<Option<bool>>(args, "refresh")?.unwrap_or(false),
        )?;
        let settings = library.store.root().join("file-environments.json");
        let Some(language) = key_files::run::language(&path.to_string_lossy()) else {
            if command == "file_run_plan" {
                return json_output(
                    json!({"supported":false,"plan":null,"environments":[],"refreshing":false}),
                );
            }
            return Err("This file has no supported runner".into());
        };
        let choice: Option<String> = arg(args, "environmentId")?;
        let choice = choice.or(key_files::run::preferred(&settings, &root, language)?);
        let plan = key_files::run::plan(&path, &snapshot, choice.as_deref());
        if command == "file_run_plan" {
            return json_output(
                json!({"supported":true,"plan":plan.as_ref().ok(),"error":plan.as_ref().err(),"environments":snapshot.environments.into_iter().filter(|e|e.language==language).collect::<Vec<_>>(),"refreshing":snapshot.refreshing}),
            );
        }
        let plan = plan?;
        let owner = library.store.root().to_string_lossy();
        let session = library
            .file_terminals
            .open(&owner, &plan.cwd, &plan.argv, 80, 24)?;
        if let Err(error) = key_files::run::remember(&settings, &root, &plan.environment) {
            let _ = library.file_terminals.close(&owner, session);
            return Err(error);
        }
        json_output(json!({"session":session,"plan":plan}))
    })())
}
