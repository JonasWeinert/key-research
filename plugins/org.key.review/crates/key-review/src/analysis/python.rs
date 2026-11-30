//! The Python runner: the user's Python through `uv`, a virtual environment in
//! `Analysis/<review>/python/.venv` with NumPy, SciPy and statsmodels pinned in
//! `requirements.lock`, and the generated `analysis.py` (templates/analysis.py).
use super::process::{ProcessRequest, which};
use super::project::Project;
use super::runtime::{PackageState, Plan, Runtime};
use super::RunnerKind;
use std::path::PathBuf;
use std::process::Command;

pub const SCRIPT: &str = include_str!("../../templates/analysis.py");
/// What the script imports (all BSD-3-licensed).
pub const PACKAGES: &[&str] = &["numpy", "scipy", "statsmodels"];
pub const REQUIREMENTS: &str = "# What analysis.py needs; requirements.lock pins the exact versions.\nnumpy\nscipy\nstatsmodels\n";
const PROBE: &str = "import importlib.metadata as m\nfor p in ['numpy', 'scipy', 'statsmodels']:\n    try: print(p, m.version(p))\n    except Exception: print(p, '-')\n";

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
        steps.push("Download and install numpy, scipy and statsmodels from PyPI into that environment (not your Python)".into());
    } else {
        steps.push("Use the numpy, scipy and statsmodels your Python already has (no download)".into());
    }
    steps.push("Write requirements.lock with the exact versions".into());
    Plan { kind: RunnerKind::Python, network, install: missing, steps }
}

pub fn prepare_steps(project: &Project, runtime: &Runtime, plan: &Plan, log: PathBuf) -> Result<Vec<ProcessRequest>, String> {
    let dir = py_dir(project);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let python = runtime.program.clone().ok_or("Python is not installed")?;
    let uv = runtime.manager.clone().ok_or("uv is not installed: Key prepares Python projects with uv (https://docs.astral.sh/uv/)")?;
    let env = vec![("UV_CACHE_DIR".to_string(), dir.join(".uv-cache").display().to_string()), ("UV_PYTHON_DOWNLOADS".into(), "never".into())];
    let step = |argv: Vec<String>, network: bool| ProcessRequest { argv, cwd: dir.clone(), env: env.clone(), network, log: Some(log.clone()), ..Default::default() };
    let mut steps = Vec::new();
    let mut venv = vec![uv.clone(), "venv".into(), ".venv".into(), "--python".into(), python];
    if !plan.network {
        venv.push("--system-site-packages".into());
    }
    steps.push(step(venv, false));
    if plan.network {
        steps.push(step(vec![uv.clone(), "pip".into(), "install".into(), "--python".into(), ".venv/bin/python".into(), "-r".into(), "requirements.txt".into()], true));
    }
    let lock = "import importlib.metadata as m, pathlib\nnames = ['numpy', 'scipy', 'statsmodels', 'pandas', 'patsy', 'packaging']\nlines = []\nfor n in names:\n    try: lines.append(f'{n}=={m.version(n)}')\n    except Exception: pass\npathlib.Path('requirements.lock').write_text('\\n'.join(lines) + '\\n')\nprint('\\n'.join(lines))\n";
    steps.push(step(vec![".venv/bin/python".into(), "-c".into(), lock.into()], false));
    Ok(steps)
}

pub fn run_steps(project: &Project, _runtime: &Runtime, log: PathBuf) -> Result<Vec<ProcessRequest>, String> {
    if !prepared(project) {
        return Err("Prepare the Python project first (review.runtime.prepare)".into());
    }
    Ok(vec![ProcessRequest { argv: vec![".venv/bin/python".into(), "analysis.py".into(), "..".into()], cwd: py_dir(project), writable: vec![project.root.clone()], log: Some(log), ..Default::default() }])
}
