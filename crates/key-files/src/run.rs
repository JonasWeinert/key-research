use crate::environments::{self, Environment, Snapshot};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
};

pub fn language(name: &str) -> Option<&'static str> {
    match name.rsplit_once('.')?.1.to_ascii_lowercase().as_str() {
        "py" => Some("python"),
        "r" | "rmd" => Some("r"),
        "jl" => Some("julia"),
        "js" | "mjs" | "cjs" | "ts" | "mts" | "cts" => Some("javascript"),
        "sh" | "bash" | "zsh" => Some("shell"),
        "qmd" => Some("quarto"),
        _ => None,
    }
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub environment: Environment,
    pub argv: Vec<String>,
    pub cwd: PathBuf,
}
pub fn plan(file: &Path, snapshot: &Snapshot, choice: Option<&str>) -> Result<Plan, String> {
    let file = file.canonicalize().map_err(|e| e.to_string())?;
    if !file.is_file() {
        return Err("Runnable file not found".into());
    }
    let name = file.file_name().unwrap_or_default().to_string_lossy();
    let lang = language(&name).ok_or("This file has no supported runner")?;
    let candidates: Vec<_> = snapshot
        .environments
        .iter()
        .filter(|e| e.language == lang)
        .collect();
    let environment = if let Some(id) = choice {
        candidates
            .iter()
            .find(|e| e.id == id)
            .copied()
            .ok_or("The selected environment is unavailable; choose an environment again")?
    } else {
        candidates
            .iter()
            .find(|e| {
                !name.ends_with(".zsh")
                    || e.argv
                        .first()
                        .is_some_and(|p| Path::new(p).file_name().is_some_and(|n| n == "zsh"))
            })
            .copied()
            .ok_or("No interpreter is installed for this file")?
    };
    if !environment
        .argv
        .first()
        .is_some_and(|p| environments::executable(Path::new(p)))
    {
        return Err("The selected interpreter is no longer available".into());
    }
    let mut argv = environment.argv.clone();
    let ext = file
        .extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase();
    match ext.as_str() {
        "qmd" => argv.push("render".into()),
        "rmd" => argv.extend([
            "-e".into(),
            "rmarkdown::render(commandArgs(TRUE)[1])".into(),
        ]),
        "ts" | "mts" | "cts" => argv.extend(["--experimental-strip-types".into(), "--".into()]),
        "r" => {}
        _ => argv.push("--".into()),
    }
    argv.push(file.to_string_lossy().into_owned());
    let cwd = PathBuf::from(&environment.project)
        .canonicalize()
        .map_err(|e| e.to_string())?;
    if !file.starts_with(&cwd) || !cwd.is_dir() {
        return Err("The environment does not belong to this project".into());
    }
    Ok(Plan {
        environment: environment.clone(),
        argv,
        cwd,
    })
}
#[derive(Default, Serialize, Deserialize)]
struct Choices {
    folders: HashMap<String, HashMap<String, String>>,
}
static CHOICES: Mutex<()> = Mutex::new(());
fn read_choices(path: &Path) -> Result<Choices, String> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map_err(|e| format!("Cannot read environment choices: {e}")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Choices::default()),
        Err(e) => Err(e.to_string()),
    }
}
pub fn preferred(settings: &Path, folder: &Path, language: &str) -> Result<Option<String>, String> {
    let _lock = CHOICES
        .lock()
        .map_err(|_| "Environment choices unavailable")?;
    Ok(read_choices(settings)?
        .folders
        .get(&folder.to_string_lossy().to_string())
        .and_then(|m| m.get(language))
        .cloned())
}
pub fn remember(settings: &Path, folder: &Path, environment: &Environment) -> Result<(), String> {
    let _lock = CHOICES
        .lock()
        .map_err(|_| "Environment choices unavailable")?;
    let mut choices = read_choices(settings)?;
    choices
        .folders
        .entry(folder.to_string_lossy().into_owned())
        .or_default()
        .insert(environment.language.clone(), environment.id.clone());
    let parent = settings.parent().ok_or("Settings have no folder")?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let mut staged = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    staged
        .write_all(&serde_json::to_vec(&choices).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    staged.as_file().sync_all().map_err(|e| e.to_string())?;
    staged.persist(settings).map_err(|e| e.to_string())?;
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn run_constructs_argv_without_shell_expansion_and_remembers_by_folder() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a 'quoted';$(touch owned).sh");
        fs::write(&file, "printf 'RUN_OK\\n'\nexit 3\n").unwrap();
        let environment = Environment {
            id: "shell".into(),
            title: "sh".into(),
            language: "shell".into(),
            argv: vec!["/bin/sh".into()],
            project: dir.path().to_string_lossy().into_owned(),
        };
        let snapshot = Snapshot {
            environments: vec![environment.clone()],
            ..Default::default()
        };
        let plan = plan(&file, &snapshot, None).unwrap();
        assert_eq!(
            plan.argv,
            vec![
                "/bin/sh".to_string(),
                "--".into(),
                file.canonicalize().unwrap().to_string_lossy().into_owned()
            ]
        );
        let output = std::process::Command::new(&plan.argv[0])
            .args(&plan.argv[1..])
            .current_dir(&plan.cwd)
            .output()
            .unwrap();
        assert_eq!(output.status.code(), Some(3));
        assert_eq!(output.stdout, b"RUN_OK\n");
        assert!(!dir.path().join("owned").exists());
        let settings = dir.path().join("settings.json");
        remember(&settings, dir.path(), &environment).unwrap();
        assert_eq!(
            preferred(&settings, dir.path(), "shell").unwrap(),
            Some("shell".into())
        );
        assert_eq!(preferred(&settings, dir.path(), "python").unwrap(), None);
        assert!(super::plan(&file, &snapshot, Some("missing")).is_err());
    }
    #[test]
    fn run_builds_language_specific_invocations() {
        let dir = tempfile::tempdir().unwrap();
        for (name, lang, expected) in [
            ("a.py", "python", vec!["--"]),
            ("a.R", "r", vec![]),
            ("a.qmd", "quarto", vec!["render"]),
            (
                "a.ts",
                "javascript",
                vec!["--experimental-strip-types", "--"],
            ),
            (
                "a.Rmd",
                "r",
                vec!["-e", "rmarkdown::render(commandArgs(TRUE)[1])"],
            ),
        ] {
            let file = dir.path().join(name);
            fs::write(&file, "").unwrap();
            let environment = Environment {
                id: name.into(),
                title: name.into(),
                language: lang.into(),
                argv: vec!["/bin/sh".into()],
                project: dir.path().to_string_lossy().into_owned(),
            };
            let plan = plan(
                &file,
                &Snapshot {
                    environments: vec![environment],
                    ..Default::default()
                },
                None,
            )
            .unwrap();
            assert_eq!(&plan.argv[1..plan.argv.len() - 1], expected.as_slice());
        }
        let file = dir.path().join("readme.md");
        fs::write(&file, "").unwrap();
        assert!(plan(&file, &Snapshot::default(), None).is_err());
    }
    #[test]
    fn run_rscript_receives_filename_as_first_trailing_argument() {
        let Some(rscript) =
            environments::find("Rscript", &std::env::var_os("PATH").unwrap_or_default())
        else {
            return;
        };
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a 'quoted'.Rmd");
        fs::write(&file, "").unwrap();
        let environment = Environment {
            id: "r".into(),
            title: "Rscript".into(),
            language: "r".into(),
            argv: vec![rscript.to_string_lossy().into_owned()],
            project: dir.path().to_string_lossy().into_owned(),
        };
        let mut plan = plan(
            &file,
            &Snapshot {
                environments: vec![environment],
                ..Default::default()
            },
            None,
        )
        .unwrap();
        // Inspect R's actual argument handling without profiles, rendering or UI packages.
        plan.argv[2] = "cat(commandArgs(TRUE)[1])".into();
        plan.argv.insert(1, "--vanilla".into());
        let output = std::process::Command::new(&plan.argv[0])
            .args(&plan.argv[1..])
            .current_dir(&plan.cwd)
            .output()
            .unwrap();
        assert!(output.status.success());
        assert_eq!(
            String::from_utf8(output.stdout).unwrap(),
            file.canonicalize().unwrap().to_string_lossy()
        );
    }
}
