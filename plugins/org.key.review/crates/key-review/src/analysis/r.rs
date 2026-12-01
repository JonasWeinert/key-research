//! The R runner: the user's R, a `renv` project in `Analysis/<review>/r/` pinning metafor and
//! jsonlite, and the generated `analysis.R` (templates/analysis.R).
use super::process::{ProcessRequest, which};
use super::project::Project;
use super::runtime::{Plan, Runtime};
use super::RunnerKind;
use std::path::PathBuf;
use std::process::Command;

pub const SCRIPT: &str = include_str!("../../templates/analysis.R");
pub const PACKAGES: &[&str] = &["metafor", "jsonlite"];
/// Keeps renv's library, cache and locks inside the project (the sandbox allows no other writes).
pub const RENVIRON: &str = "RENV_CONFIG_CACHE_ENABLED=FALSE\nRENV_CONFIG_SANDBOX_ENABLED=FALSE\nRENV_CONFIG_SYNCHRONIZED_CHECK=FALSE\nRENV_PATHS_ROOT=renv/.root\n";

pub fn detect() -> Runtime {
    let Some(program) = which("Rscript") else {
        return Runtime { kind: RunnerKind::R, found: false, ..Default::default() };
    };
    let version = Command::new(&program).arg("--version").output().ok().map(|o| {
        let text = format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr));
        text.split_whitespace().skip_while(|w| *w != "version").nth(1).unwrap_or("").to_string()
    });
    let probe = format!(
        "for (p in c({})) cat(p, tryCatch(as.character(packageVersion(p)), error = function(e) '-'), '\\n')",
        PACKAGES.iter().chain(["renv"].iter()).map(|p| format!("'{p}'")).collect::<Vec<_>>().join(",")
    );
    let packages = Command::new(&program).args(["-e", &probe]).output().ok().map(|o| super::runtime::parse_packages(&String::from_utf8_lossy(&o.stdout))).unwrap_or_default();
    Runtime { kind: RunnerKind::R, found: true, program: Some(program.display().to_string()), version, packages, ..Default::default() }
}

fn r_dir(project: &Project) -> PathBuf {
    project.runner_dir(RunnerKind::R)
}

pub fn prepared(project: &Project) -> bool {
    let dir = r_dir(project);
    dir.join("renv.lock").is_file() && dir.join("renv/library").is_dir()
}

/// What preparing the project takes: copying the packages the user already has from their
/// library (offline), or installing the missing ones from CRAN into the project only.
pub fn plan(runtime: &Runtime) -> Plan {
    let missing: Vec<String> = PACKAGES.iter().chain(["renv"].iter()).filter(|p| !runtime.has(p)).map(|p| p.to_string()).collect();
    let network = !missing.is_empty();
    let mut steps = vec!["Create a renv project in Analysis/<review>/r with its own package library".to_string()];
    if network {
        steps.push(format!("Download and install {} from CRAN into that project library (not your R library)", missing.join(", ")));
    }
    steps.push(format!("Copy {} from your R library into the project", PACKAGES.iter().filter(|p| runtime.has(p)).cloned().collect::<Vec<_>>().join(", ")));
    steps.push("Write renv.lock with the exact versions".into());
    Plan { kind: RunnerKind::R, network, install: missing, steps }
}

pub fn prepare_steps(project: &Project, runtime: &Runtime, plan: &Plan, log: PathBuf) -> Result<Vec<ProcessRequest>, String> {
    let dir = r_dir(project);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    std::fs::write(dir.join(".Renviron"), RENVIRON).map_err(|e| e.to_string())?;
    let program = runtime.program.clone().ok_or("R is not installed")?;
    let packages = PACKAGES.iter().map(|p| format!("'{p}'")).collect::<Vec<_>>().join(", ");
    let bootstrap = if plan.install.iter().any(|p| p == "renv") {
        "dir.create('renv/.bootstrap', recursive = TRUE, showWarnings = FALSE); install.packages('renv', lib = 'renv/.bootstrap', repos = 'https://cloud.r-project.org'); library(renv, lib.loc = 'renv/.bootstrap'); "
    } else {
        ""
    };
    let install = if plan.install.iter().any(|p| p != "renv") { format!("renv::install(c({}), prompt = FALSE); ", plan.install.iter().filter(|p| *p != "renv").map(|p| format!("'{p}'")).collect::<Vec<_>>().join(", ")) } else { String::new() };
    let code = format!(
        "options(renv.consent = TRUE, repos = c(CRAN = 'https://cloud.r-project.org')); {bootstrap}renv::init(bare = TRUE, restart = FALSE, load = FALSE); renv::load(); {install}renv::hydrate(packages = c({packages}), prompt = FALSE, report = FALSE); renv::snapshot(prompt = FALSE)"
    );
    Ok(vec![ProcessRequest { argv: vec![program, "-e".into(), code], cwd: dir, network: plan.network, log: Some(log), ..Default::default() }])
}

pub fn run_steps(project: &Project, runtime: &Runtime, log: PathBuf) -> Result<Vec<ProcessRequest>, String> {
    if !prepared(project) {
        return Err("Prepare the R project first (review.runtime.prepare)".into());
    }
    let program = runtime.program.clone().ok_or("R is not installed")?;
    Ok(vec![ProcessRequest { argv: vec![program, "analysis.R".into(), "..".into()], cwd: r_dir(project), writable: vec![project.root.clone()], log: Some(log), ..Default::default() }])
}
