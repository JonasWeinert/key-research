// Running a linked file in a terminal: its plan (which environment runs it) and the run.
use crate::{Files, arg, to_json};
use serde_json::{Value, json};
use std::path::PathBuf;
pub fn dispatch(files: &Files, command: &str, args: &Value) -> Option<Result<Value, String>> {
    if !matches!(command, "file_run_plan" | "file_run") {
        return None;
    }
    Some((|| {
        let id: String = arg(args, "id")?;
        let (root, relative) = crate::text::resolve(files, &id)?;
        let path = key_files::commands::confined(&root, &relative)?;
        let cwd = path.parent().ok_or("File has no directory")?;
        let home = std::env::var_os("HOME")
            .map(PathBuf::from)
            .ok_or("Home directory unavailable")?;
        let snapshot = files.environments.get(
            &root,
            cwd,
            &home,
            &std::env::var_os("PATH").unwrap_or_default(),
            arg::<Option<bool>>(args, "refresh")?.unwrap_or(false),
        )?;
        let settings = files.store.root().join("file-environments.json");
        let Some(language) = key_files::run::language(&path.to_string_lossy()) else {
            if command == "file_run_plan" {
                return to_json(
                    json!({"supported":false,"plan":null,"environments":[],"refreshing":false}),
                );
            }
            return Err("This file has no supported runner".into());
        };
        let choice: Option<String> = arg(args, "environmentId")?;
        let choice = choice.or(key_files::run::preferred(&settings, &root, language)?);
        let plan = key_files::run::plan(&path, &snapshot, choice.as_deref());
        if command == "file_run_plan" {
            return to_json(
                json!({"supported":true,"plan":plan.as_ref().ok(),"error":plan.as_ref().err(),"environments":snapshot.environments.into_iter().filter(|e|e.language==language).collect::<Vec<_>>(),"refreshing":snapshot.refreshing}),
            );
        }
        let plan = plan?;
        let owner = files.owner();
        let session = files
            .terminals
            .open(&owner, &plan.cwd, &plan.argv, 80, 24)?;
        if let Err(error) = key_files::run::remember(&settings, &root, &plan.environment) {
            let _ = files.terminals.close(&owner, session);
            return Err(error);
        }
        to_json(json!({"session":session,"plan":plan}))
    })())
}
