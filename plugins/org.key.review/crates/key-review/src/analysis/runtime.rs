//! What the R and Python runners need from the user's machine, and the jobs that prepare
//! their projects and run them (steps run in order on a background thread; the caller polls).
use super::process::{Process, ProcessRequest};
use super::project::Project;
use super::{AnalysisInput, AnalysisResult, RunnerKind};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PackageState {
    pub name: String,
    pub version: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Runtime {
    pub kind: RunnerKind,
    pub found: bool,
    pub program: Option<String>,
    pub version: Option<String>,
    /// The package manager (uv for Python).
    pub manager: Option<String>,
    pub packages: Vec<PackageState>,
}

impl Runtime {
    pub fn has(&self, name: &str) -> bool {
        self.packages.iter().any(|p| p.name == name && p.version.is_some())
    }
}

/// Lines of `name version` (`-` when absent).
pub fn parse_packages(text: &str) -> Vec<PackageState> {
    text.lines()
        .filter_map(|l| {
            let mut parts = l.split_whitespace();
            let name = parts.next()?.to_string();
            let version = parts.next().filter(|v| *v != "-").map(str::to_string);
            Some(PackageState { name, version })
        })
        .collect()
}

/// What preparing a runner's project would do; installing needs the user's yes.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub kind: RunnerKind,
    /// Downloads packages (only after the user confirmed).
    pub network: bool,
    pub install: Vec<String>,
    pub steps: Vec<String>,
}

pub fn detect(kind: RunnerKind) -> Runtime {
    match kind {
        RunnerKind::R => super::r::detect(),
        RunnerKind::Python => super::python::detect(),
        RunnerKind::Key => Runtime { kind, found: true, version: Some(env!("CARGO_PKG_VERSION").into()), ..Default::default() },
    }
}

pub fn plan(runtime: &Runtime) -> Plan {
    match runtime.kind {
        RunnerKind::R => super::r::plan(runtime),
        RunnerKind::Python => super::python::plan(runtime),
        RunnerKind::Key => Plan { kind: RunnerKind::Key, ..Default::default() },
    }
}

pub fn prepared(project: &Project, kind: RunnerKind) -> bool {
    match kind {
        RunnerKind::R => super::r::prepared(project),
        RunnerKind::Python => super::python::prepared(project),
        RunnerKind::Key => true,
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct JobPoll {
    pub id: String,
    pub output: String,
    pub done: bool,
    pub ok: bool,
    pub error: Option<String>,
    pub result: Option<AnalysisResult>,
}

#[derive(Default)]
struct JobState {
    output: String,
    done: bool,
    ok: bool,
    error: Option<String>,
    result: Option<AnalysisResult>,
    current: Option<String>,
    cancelled: bool,
}

/// Prepare and run jobs, each a list of process steps run in order.
#[derive(Clone)]
pub struct Jobs {
    process: Arc<dyn Process>,
    jobs: Arc<Mutex<HashMap<String, Arc<Mutex<JobState>>>>>,
    next: Arc<Mutex<u64>>,
    /// The host's `scheduler.jobs` seam: each job holds a background slot of the kernel's
    /// ledger from start to finish (booked to org.key.review), waiting for it first.
    ledger: Option<key_plugin::Service>,
}

impl Jobs {
    pub fn new(process: Arc<dyn Process>) -> Self {
        Jobs { process, jobs: Default::default(), next: Default::default(), ledger: None }
    }

    pub fn with_ledger(mut self, ledger: Option<key_plugin::Service>) -> Self {
        self.ledger = ledger;
        self
    }

    /// Starts the steps; when they all succeed, `finish` reads the result (runs) or nothing.
    pub fn start(&self, steps: Vec<ProcessRequest>, finish: Box<dyn FnOnce() -> Result<Option<AnalysisResult>, String> + Send>) -> Result<String, String> {
        let id = {
            let mut next = self.next.lock().map_err(|_| "jobs lock")?;
            *next += 1;
            format!("job{}", *next)
        };
        let state = Arc::new(Mutex::new(JobState::default()));
        self.jobs.lock().map_err(|_| "jobs lock")?.insert(id.clone(), state.clone());
        let process = self.process.clone();
        let ledger = self.ledger.clone();
        std::thread::spawn(move || {
            // A slot of the ledger first (the job waits while better work runs).
            let ticket = ledger.as_ref().and_then(|l| l("begin", &serde_json::json!({ "plugin": "org.key.review" })).ok()).and_then(|t| t["ticket"].as_u64());
            let outcome = (|| -> Result<Option<AnalysisResult>, String> {
                for step in steps {
                    if state.lock().map(|s| s.cancelled).unwrap_or(true) {
                        return Err("Cancelled".into());
                    }
                    let pid = process.start(&step)?;
                    if let Ok(mut s) = state.lock() {
                        s.current = Some(pid.clone());
                    }
                    loop {
                        let poll = process.poll(&pid)?;
                        if let Ok(mut s) = state.lock() {
                            s.output.push_str(&poll.output);
                        }
                        if poll.done {
                            if poll.exit_code != Some(0) {
                                return Err(format!("{} stopped with exit code {}", step.argv.first().map(String::as_str).unwrap_or("The step"), poll.exit_code.unwrap_or(-1)));
                            }
                            break;
                        }
                        std::thread::sleep(std::time::Duration::from_millis(50));
                    }
                }
                finish()
            })();
            if let (Some(ledger), Some(ticket)) = (&ledger, ticket) {
                let _ = ledger("finish", &serde_json::json!({ "ticket": ticket, "ok": outcome.is_ok() }));
            }
            if let Ok(mut s) = state.lock() {
                s.done = true;
                s.current = None;
                match outcome {
                    Ok(result) => {
                        s.ok = true;
                        s.result = result;
                    }
                    Err(e) => s.error = Some(e),
                }
            }
        });
        Ok(id)
    }

    /// Output since the last poll; the finished job's outcome once done (then it is forgotten).
    pub fn poll(&self, id: &str) -> Result<JobPoll, String> {
        let state = self.jobs.lock().map_err(|_| "jobs lock")?.get(id).cloned().ok_or_else(|| format!("No job {id}"))?;
        let mut s = state.lock().map_err(|_| "job lock")?;
        let poll = JobPoll { id: id.into(), output: std::mem::take(&mut s.output), done: s.done, ok: s.ok, error: s.error.clone(), result: s.result.clone() };
        if s.done {
            drop(s);
            self.jobs.lock().map_err(|_| "jobs lock")?.remove(id);
        }
        Ok(poll)
    }

    pub fn cancel(&self, id: &str) -> Result<(), String> {
        let state = self.jobs.lock().map_err(|_| "jobs lock")?.get(id).cloned();
        if let Some(state) = state {
            let current = {
                let mut s = state.lock().map_err(|_| "job lock")?;
                s.cancelled = true;
                s.current.clone()
            };
            if let Some(pid) = current {
                self.process.cancel(&pid)?;
            }
        }
        Ok(())
    }

    pub fn busy(&self) -> bool {
        self.jobs.lock().map(|j| j.values().any(|s| s.lock().map(|s| !s.done).unwrap_or(false))).unwrap_or(false)
    }

    pub fn cancel_all(&self) {
        let ids: Vec<String> = self.jobs.lock().map(|j| j.keys().cloned().collect()).unwrap_or_default();
        for id in ids {
            let _ = self.cancel(&id);
        }
    }

    /// Polls until done (tests and the CLI).
    pub fn wait(&self, id: &str) -> Result<JobPoll, String> {
        let mut all = String::new();
        loop {
            let mut poll = self.poll(id)?;
            all.push_str(&poll.output);
            if poll.done {
                poll.output = all;
                return Ok(poll);
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
    }
}

/// Starts preparing a runner's project (export, then the plan's steps).
pub fn start_prepare(jobs: &Jobs, project: &Project, input: &AnalysisInput, runtime: &Runtime, plan: &Plan) -> Result<String, String> {
    project.export(input, runtime.kind, false)?;
    let log = project.new_log(runtime.kind);
    let steps = match runtime.kind {
        RunnerKind::R => super::r::prepare_steps(project, runtime, plan, log)?,
        RunnerKind::Python => super::python::prepare_steps(project, runtime, plan, log)?,
        RunnerKind::Key => Vec::new(),
    };
    jobs.start(steps, Box::new(|| Ok(None)))
}

/// Starts a run: exports the data (keeping an edited script), runs it, reads the result.
pub fn start_run(jobs: &Jobs, project: &Project, input: &AnalysisInput, runtime: &Runtime) -> Result<String, String> {
    let kind = runtime.kind;
    project.export(input, kind, false)?;
    let log = project.new_log(kind);
    let relative_log = log.strip_prefix(&project.root).map(|p| p.display().to_string()).ok();
    let _ = std::fs::remove_file(project.result_path(kind));
    let steps = match kind {
        RunnerKind::R => super::r::run_steps(project, runtime, log)?,
        RunnerKind::Python => super::python::run_steps(project, runtime, log)?,
        RunnerKind::Key => return Err("Key's engine runs in place (review.analysis.run with runner key)".into()),
    };
    let root = project.root.clone();
    jobs.start(
        steps,
        Box::new(move || {
            let mut result = Project { root }.read_result(kind)?;
            result.log = relative_log;
            Ok(Some(result))
        }),
    )
}

#[cfg(test)]
mod ledger_tests {
    use super::*;
    use crate::analysis::process::{Poll, Process, ProcessRequest};

    struct Done;
    impl Process for Done {
        fn start(&self, _: &ProcessRequest) -> Result<String, String> {
            Ok("p1".into())
        }
        fn poll(&self, _: &str) -> Result<Poll, String> {
            Ok(Poll { output: "ran\n".into(), done: true, exit_code: Some(0) })
        }
        fn cancel(&self, _: &str) -> Result<(), String> {
            Ok(())
        }
    }

    #[test]
    fn runs_hold_a_slot_of_the_ledger_from_start_to_finish() {
        let calls: Arc<Mutex<Vec<(String, serde_json::Value)>>> = Default::default();
        let seen = calls.clone();
        let ledger: key_plugin::Service = Arc::new(move |method: &str, args: &serde_json::Value| {
            seen.lock().unwrap().push((method.to_string(), args.clone()));
            Ok(if method == "begin" { serde_json::json!({ "ticket": 7 }) } else { serde_json::json!({ "finished": true }) })
        });
        let jobs = Jobs::new(Arc::new(Done)).with_ledger(Some(ledger));
        let step = ProcessRequest { argv: vec!["Rscript".into()], cwd: std::env::temp_dir(), writable: vec![], env: vec![], network: false, log: None };
        let id = jobs.start(vec![step], Box::new(|| Ok(None))).unwrap();
        assert!(jobs.wait(&id).unwrap().ok);
        let calls = calls.lock().unwrap().clone();
        assert_eq!(calls, vec![("begin".into(), serde_json::json!({ "plugin": "org.key.review" })), ("finish".into(), serde_json::json!({ "ticket": 7, "ok": true }))]);
    }
}
