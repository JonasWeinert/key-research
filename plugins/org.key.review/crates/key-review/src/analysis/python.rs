//! The Python runner: the user's Python through `uv`, a virtual environment in
//! `Analysis/<review>/python/.venv` with NumPy, SciPy and PyMARE (MIT) pinned in
//! `requirements.lock`, and the generated `analysis.py` (templates/analysis.py).
use super::process::{ProcessRequest, which};
use super::project::Project;
use super::runtime::{PackageState, Plan, Runtime};
use super::RunnerKind;
use std::path::PathBuf;
use std::process::Command;

pub const SCRIPT: &str = include_str!("../../templates/analysis.py");
/// What the script imports: NumPy and SciPy (BSD-3), PyMARE (MIT).
pub const PACKAGES: &[&str] = &["numpy", "scipy", "pymare"];
pub const REQUIREMENTS: &str = "# What analysis.py needs; requirements.lock pins the exact versions.\nnumpy\nscipy\npymare\n";
const PROBE: &str = "import importlib.metadata as m\nfor p in ['numpy', 'scipy', 'pymare']:\n    try: print(p, m.version(p))\n    except Exception: print(p, '-')\n";

fn candidates() -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = ["python3", "python"].iter().filter_map(|p| which(p)).collect();
    if let Some(home) = std::env::var_os("HOME") {
        for rel in ["miniforge3/bin/python3", "miniconda3/bin/python3", "anaconda3/bin/python3", ".pyenv/shims/python3"] {
            let p = PathBuf::from(&home).join(rel);
            if p.is_file() {
                out.push(p);
            }
        }
    }
    for p in ["/opt/homebrew/bin/python3", "/usr/local/bin/python3"] {
        let p = PathBuf::from(p);
        if p.is_file() {
            out.push(p);
        }
    }
    out.dedup();
    out
}

fn probe(python: &PathBuf) -> Option<(String, Vec<PackageState>)> {
    let version = Command::new(python).args(["-c", "import sys; print(sys.version.split()[0])"]).output().ok().filter(|o| o.status.success())?;
    let packages = Command::new(python).args(["-c", PROBE]).output().ok().map(|o| super::runtime::parse_packages(&String::from_utf8_lossy(&o.stdout))).unwrap_or_default();
    Some((String::from_utf8_lossy(&version.stdout).trim().to_string(), packages))
}

/// The user's Python: the first one that already has the packages, else the first one found.
pub fn detect() -> Runtime {
    let uv = which("uv");
    let mut first: Option<Runtime> = None;
    for python in candidates() {
        let Some((version, packages)) = probe(&python) else { continue };
        let runtime = Runtime { kind: RunnerKind::Python, found: true, program: Some(python.display().to_string()), version: Some(version), packages, manager: uv.as_ref().map(|u| u.display().to_string()), ..Default::default() };
        if PACKAGES.iter().all(|p| runtime.has(p)) {
            return runtime;
        }
        first.get_or_insert(runtime);
    }
    first.unwrap_or(Runtime { kind: RunnerKind::Python, found: false, manager: uv.map(|u| u.display().to_string()), ..Default::default() })
}

fn py_dir(project: &Project) -> PathBuf {
    project.runner_dir(RunnerKind::Python)
}

pub fn prepared(project: &Project) -> bool {
    let dir = py_dir(project);
    dir.join("requirements.lock").is_file() && dir.join(".venv/bin/python").is_file()
}

pub fn plan(runtime: &Runtime) -> Plan {
    let missing: Vec<String> = PACKAGES.iter().filter(|p| !runtime.has(p)).map(|p| p.to_string()).collect();
    let network = !missing.is_empty();
    let mut steps = vec![format!("Create a virtual environment in Analysis/<review>/python/.venv with {}", runtime.program.as_deref().unwrap_or("your Python"))];
    if network {
        steps.push(format!("Download and install {} from PyPI into that environment (not your Python)", missing.join(", ")).into());
    } else {
        steps.push("Use the numpy, scipy and pymare your Python already has (no download)".into());
    }
    steps.push("Write requirements.lock with the exact versions".into());
    Plan { kind: RunnerKind::Python, network, install: missing, steps }
}

pub fn prepare_steps(project: &Project, runtime: &Runtime, plan: &Plan, log: PathBuf) -> Result<Vec<ProcessRequest>, String> {
    let dir = py_dir(project);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let python = runtime.program.clone().ok_or("Python is not installed")?;
    let uv = runtime.manager.clone().ok_or("uv is not installed: Key prepares Python projects with uv (https://docs.astral.sh/uv/)")?;
    // uv's cache stays in the project unless KEY_REVIEW_UV_CACHE names a shared one (tests).
    let cache = std::env::var_os("KEY_REVIEW_UV_CACHE").map(PathBuf::from).unwrap_or_else(|| dir.join(".uv-cache"));
    let env = vec![("UV_CACHE_DIR".to_string(), cache.display().to_string()), ("UV_PYTHON_DOWNLOADS".into(), "never".into())];
    let step = |argv: Vec<String>, network: bool| ProcessRequest { argv, cwd: dir.clone(), env: env.clone(), writable: vec![cache.clone()], network, log: Some(log.clone()), ..Default::default() };
    let mut steps = Vec::new();
    let mut venv = vec![uv.clone(), "venv".into(), ".venv".into(), "--python".into(), python];
    if !plan.network {
        venv.push("--system-site-packages".into());
    }
    steps.push(step(venv, false));
    if plan.network {
        steps.push(step(vec![uv.clone(), "pip".into(), "install".into(), "--python".into(), ".venv/bin/python".into(), "-r".into(), "requirements.txt".into()], true));
    }
    // Every package in the environment, exactly: the lockfile.
    steps.push(step(vec!["/bin/sh".into(), "-c".into(), format!("'{uv}' pip freeze --python .venv/bin/python > requirements.lock && cat requirements.lock")], false));
    Ok(steps)
}

pub fn run_steps(project: &Project, _runtime: &Runtime, log: PathBuf) -> Result<Vec<ProcessRequest>, String> {
    if !prepared(project) {
        return Err("Prepare the Python project first (review.runtime.prepare)".into());
    }
    Ok(vec![ProcessRequest { argv: vec![".venv/bin/python".into(), "analysis.py".into(), "..".into()], cwd: py_dir(project), writable: vec![project.root.clone()], log: Some(log), ..Default::default() }])
}
