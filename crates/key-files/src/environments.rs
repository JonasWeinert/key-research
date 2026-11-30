//! Fast filesystem-only discovery; expensive manager queries run on refresh threads.
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::Read,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Environment {
    pub id: String,
    pub title: String,
    pub language: String,
    pub argv: Vec<String>,
    pub project: String,
}
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub environments: Vec<Environment>,
    pub markers: Vec<String>,
    pub refreshing: bool,
    pub error: Option<String>,
}

pub fn executable(path: &Path) -> bool {
    let Ok(meta) = fs::metadata(path) else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}
pub fn find(name: &str, search_path: &std::ffi::OsStr) -> Option<PathBuf> {
    std::env::split_paths(search_path)
        .filter(|p| p.is_absolute())
        .map(|p| p.join(name))
        .find(|p| executable(p))
}
fn small_text(path: &Path) -> Option<String> {
    let f = fs::File::open(path).ok()?;
    if f.metadata().ok()?.len() > 65536 {
        return None;
    }
    let mut text = String::new();
    f.take(65537).read_to_string(&mut text).ok()?;
    Some(text)
}
fn add(out: &mut Snapshot, language: &str, title: &str, argv: Vec<String>, project: &Path) {
    if argv.is_empty() || !executable(Path::new(&argv[0])) {
        return;
    }
    let id = format!("{language}:{}:{}", argv.join("\u{1f}"), project.display());
    if out.environments.iter().any(|e| e.id == id) {
        return;
    }
    out.environments.push(Environment {
        id,
        title: title.into(),
        language: language.into(),
        argv,
        project: project.to_string_lossy().into_owned(),
    });
}
fn path_string(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

pub fn detect(
    root: &Path,
    dir: &Path,
    home: &Path,
    search_path: &std::ffi::OsStr,
    conda_envs: &[PathBuf],
) -> Result<Snapshot, String> {
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    let dir = dir.canonicalize().map_err(|e| e.to_string())?;
    if !dir.starts_with(&root) {
        return Err("Environment directory is outside its connected folder".into());
    }
    let mut out = Snapshot::default();
    for project in dir.ancestors().take_while(|p| p.starts_with(&root)) {
        for marker in [
            "pyproject.toml",
            "uv.lock",
            "poetry.lock",
            "Pipfile",
            "Pipfile.lock",
            ".python-version",
            "environment.yml",
            "environment.yaml",
            "renv.lock",
            "renv/activate.R",
            "package.json",
        ] {
            if project.join(marker).is_file() {
                out.markers.push(path_string(&project.join(marker)));
            }
        }
        for name in [".venv", "venv"] {
            add(
                &mut out,
                "python",
                &format!("Python ({name})"),
                vec![path_string(&project.join(name).join("bin/python"))],
                project,
            );
        }
        if project.join("uv.lock").is_file() || project.join("pyproject.toml").is_file() {
            if let Some(bin) = find("uv", search_path) {
                add(
                    &mut out,
                    "python",
                    "Python (uv)",
                    vec![path_string(&bin), "run".into(), "python".into()],
                    project,
                );
            }
        }
        let poetry = project.join("poetry.lock").is_file()
            || small_text(&project.join("pyproject.toml"))
                .is_some_and(|t| t.contains("[tool.poetry]"));
        if poetry {
            if let Some(bin) = find("poetry", search_path) {
                add(
                    &mut out,
                    "python",
                    "Python (Poetry)",
                    vec![path_string(&bin), "run".into(), "python".into()],
                    project,
                );
            }
        }
        if project.join("Pipfile").is_file() {
            if let Some(bin) = find("pipenv", search_path) {
                add(
                    &mut out,
                    "python",
                    "Python (Pipenv)",
                    vec![path_string(&bin), "run".into(), "python".into()],
                    project,
                );
            }
        }
        if let Some(version) = small_text(&project.join(".python-version")) {
            let version = version.trim();
            if !version.is_empty()
                && !version.contains('/')
                && !version.contains('\\')
                && !version.contains("..")
            {
                add(
                    &mut out,
                    "python",
                    &format!("Python (pyenv {version})"),
                    vec![path_string(
                        &home
                            .join(".pyenv/versions")
                            .join(version)
                            .join("bin/python"),
                    )],
                    project,
                );
            }
        }
        if project.join("renv.lock").is_file() || project.join("renv/activate.R").is_file() {
            if let Some(bin) = find("Rscript", search_path) {
                add(
                    &mut out,
                    "r",
                    "Rscript (renv project)",
                    vec![path_string(&bin)],
                    project,
                );
            }
        }
        // Node's own package resolution uses the file's project; no package manager startup.
        if project.join("package.json").is_file() {
            if let Some(bin) = find("node", search_path) {
                add(
                    &mut out,
                    "javascript",
                    "Node (package.json project)",
                    vec![path_string(&bin)],
                    project,
                );
            }
        }
    }
    let mut conda = conda_envs.to_vec();
    if let Some(text) = small_text(&home.join(".conda/environments.txt")) {
        conda.extend(text.lines().map(PathBuf::from));
    }
    for env in conda {
        if !env.is_absolute() {
            continue;
        }
        let title = format!(
            "Python (conda/mamba: {})",
            env.file_name().unwrap_or_default().to_string_lossy()
        );
        add(
            &mut out,
            "python",
            &title,
            vec![path_string(&env.join("bin/python"))],
            &dir,
        );
    }
    for (language, program) in [
        ("python", "python3"),
        ("python", "python"),
        ("r", "Rscript"),
        ("julia", "julia"),
        ("javascript", "node"),
        ("shell", "bash"),
        ("shell", "zsh"),
        ("shell", "sh"),
        ("quarto", "quarto"),
    ] {
        if let Some(bin) = find(program, search_path) {
            add(
                &mut out,
                language,
                &format!("{program} (PATH)"),
                vec![path_string(&bin)],
                &dir,
            );
        }
    }
    Ok(out)
}

pub fn parse_conda_json(text: &str) -> Result<Vec<PathBuf>, String> {
    #[derive(Deserialize)]
    struct Envs {
        envs: Vec<PathBuf>,
    }
    let envs: Envs = serde_json::from_str(text).map_err(|e| e.to_string())?;
    Ok(envs
        .envs
        .into_iter()
        .filter(|p| p.is_absolute())
        .take(256)
        .collect())
}
fn query_conda(bin: &Path) -> Result<Vec<PathBuf>, String> {
    let output = tempfile::tempfile().map_err(|e| e.to_string())?;
    let mut child = std::process::Command::new(bin)
        .args(["env", "list", "--json"])
        .stdin(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .stdout(output.try_clone().map_err(|e| e.to_string())?)
        .spawn()
        .map_err(|e| e.to_string())?;
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            if !status.success() {
                return Err("Environment manager could not list environments".into());
            }
            break;
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Environment discovery timed out".into());
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    use std::io::{Seek, SeekFrom};
    let mut output = output;
    if output.metadata().map_err(|e| e.to_string())?.len() > 262144 {
        return Err("Environment list is too large".into());
    }
    output.seek(SeekFrom::Start(0)).map_err(|e| e.to_string())?;
    let mut text = String::new();
    output
        .read_to_string(&mut text)
        .map_err(|e| e.to_string())?;
    parse_conda_json(&text)
}
#[derive(Default)]
struct State {
    entries: HashMap<(PathBuf, PathBuf), (Instant, Snapshot)>,
    refreshing: HashSet<(PathBuf, PathBuf)>,
}
#[derive(Default, Clone)]
pub struct Cache(Arc<Mutex<State>>);
impl Cache {
    /// Cache reads never start a child. Initial misses inspect only bounded local markers.
    /// Every stale read schedules one background refresh; callers can force one explicitly.
    pub fn get(
        &self,
        root: &Path,
        dir: &Path,
        home: &Path,
        path: &std::ffi::OsStr,
        force: bool,
    ) -> Result<Snapshot, String> {
        let directory = dir.canonicalize().map_err(|e| e.to_string())?;
        let root = root.canonicalize().map_err(|e| e.to_string())?;
        if !directory.starts_with(&root) {
            return Err("Environment directory is outside its connected folder".into());
        }
        let key = (root.clone(), directory.clone());
        let mut state = self.0.lock().map_err(|_| "Environment cache unavailable")?;
        if !state.entries.contains_key(&key) {
            state.entries.insert(
                key.clone(),
                (
                    Instant::now() - Duration::from_secs(31),
                    detect(&root, &directory, home, path, &[])?,
                ),
            );
        }
        let stale = force || state.entries[&key].0.elapsed() > Duration::from_secs(30);
        if stale && state.refreshing.insert(key.clone()) {
            let cache = self.clone();
            let cache_key = key.clone();
            let dir = directory;
            let home = home.to_path_buf();
            let path = path.to_os_string();
            std::thread::spawn(move || {
                let mut envs = Vec::new();
                let mut error = None;
                for program in ["conda", "mamba"] {
                    if let Some(bin) = find(program, &path) {
                        match query_conda(&bin) {
                            Ok(found) => envs.extend(found),
                            Err(e) => error = Some(e),
                        }
                    }
                }
                let result = detect(&root, &dir, &home, &path, &envs);
                if let Ok(mut state) = cache.0.lock() {
                    if let Ok(mut snapshot) = result {
                        snapshot.error = error;
                        if state.entries.len() >= 64 {
                            state
                                .entries
                                .retain(|_, (at, _)| at.elapsed() < Duration::from_secs(60));
                        }
                        state
                            .entries
                            .insert(cache_key.clone(), (Instant::now(), snapshot));
                    }
                    state.refreshing.remove(&cache_key);
                }
            });
        }
        let mut snapshot = state.entries[&key].1.clone();
        snapshot.refreshing = state.refreshing.contains(&key);
        Ok(snapshot)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn exe(path: &Path) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, "#!/bin/sh\nexit 99\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
        }
    }
    #[test]
    fn environments_detect_project_managers_without_starting_interpreters() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("project");
        let bin = dir.path().join("bin");
        let home = dir.path().join("home");
        fs::create_dir_all(root.join("sub")).unwrap();
        for program in [
            "uv", "poetry", "pipenv", "Rscript", "node", "python3", "julia", "sh", "quarto",
        ] {
            exe(&bin.join(program));
        }
        exe(&root.join(".venv/bin/python"));
        exe(&root.join("venv/bin/python"));
        exe(&home.join(".pyenv/versions/3.12/bin/python"));
        exe(&home.join("conda/envs/data/bin/python"));
        for (name, text) in [
            ("pyproject.toml", "[tool.poetry]"),
            ("Pipfile", ""),
            (".python-version", "3.12"),
            ("renv.lock", "{}"),
            ("package.json", "{}"),
            ("environment.yml", "name: data"),
        ] {
            fs::write(root.join(name), text).unwrap();
        }
        let conda = parse_conda_json(
            &serde_json::json!({"envs":[home.join("conda/envs/data"),PathBuf::from("relative")]})
                .to_string(),
        )
        .unwrap();
        let snapshot = detect(&root, &root.join("sub"), &home, bin.as_os_str(), &conda).unwrap();
        for label in [
            ".venv",
            "venv",
            "uv",
            "Poetry",
            "Pipenv",
            "pyenv 3.12",
            "renv",
            "package.json",
            "conda/mamba: data",
            "julia",
            "quarto",
        ] {
            assert!(
                snapshot
                    .environments
                    .iter()
                    .any(|e| e.title.contains(label)),
                "missing {label}: {snapshot:?}"
            );
        }
        assert!(
            snapshot
                .markers
                .iter()
                .any(|p| p.ends_with("environment.yml"))
        );
        assert!(detect(&root, dir.path(), &home, bin.as_os_str(), &[]).is_err());
    }
    #[test]
    fn environments_cache_initial_read_is_fast_while_manager_refresh_runs() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("project");
        let bin = dir.path().join("bin");
        fs::create_dir_all(&root).unwrap();
        exe(&bin.join("conda"));
        fs::write(
            bin.join("conda"),
            "#!/bin/sh\nsleep 0.3\nprintf '{\"envs\":[]}'\n",
        )
        .unwrap();
        let cache = Cache::default();
        let first = cache
            .get(&root, &root, dir.path(), bin.as_os_str(), false)
            .unwrap();
        assert!(first.refreshing);
        let second = cache
            .get(&root, &root, dir.path(), bin.as_os_str(), false)
            .unwrap();
        assert!(second.refreshing);
        let deadline = Instant::now() + Duration::from_secs(3);
        while cache
            .get(&root, &root, dir.path(), bin.as_os_str(), false)
            .unwrap()
            .refreshing
        {
            assert!(Instant::now() < deadline);
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(parse_conda_json("not json").is_err());
    }
}
