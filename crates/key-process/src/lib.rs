//! The kernel's `process.run` seam (sealed: only the kernel runs programs; key-plugin-api
//! `SEAMS`). Plugins' Rust crates run the user's programs (the review's R and Python) and Key's
//! on-demand engines (key-models `engines`: transcription, OCR) through it, never with
//! `std::process` themselves. Runs are confined: the working folder is the caller's (the
//! review's analysis project, a job's folder), the environment is minimal, and on macOS the
//! process runs under `sandbox-exec` with writes allowed only to that folder, the temp folders
//! and what the caller names (for installs the user confirmed, the package managers' caches),
//! and the network denied unless asked for. Output streams into a buffer the caller polls and
//! into the run's log file; a run can be cancelled.
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ProcessRequest {
    pub argv: Vec<String>,
    pub cwd: PathBuf,
    /// Folders the run may write to besides `cwd` and the temp folders.
    pub writable: Vec<PathBuf>,
    /// Extra environment (on top of PATH, HOME, LANG, TMPDIR).
    pub env: Vec<(String, String)>,
    /// Only for installs the user confirmed.
    pub network: bool,
    /// Appended with stdout and stderr.
    pub log: Option<PathBuf>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Poll {
    /// Output since the last poll.
    pub output: String,
    pub done: bool,
    pub exit_code: Option<i32>,
}

pub trait Process: Send + Sync {
    fn start(&self, request: &ProcessRequest) -> Result<String, String>;
    fn poll(&self, id: &str) -> Result<Poll, String>;
    fn cancel(&self, id: &str) -> Result<(), String>;

    /// Runs to the end (tests, short steps), answering the whole output.
    fn run(&self, request: &ProcessRequest) -> Result<(i32, String), String> {
        let id = self.start(request)?;
        let mut out = String::new();
        loop {
            let poll = self.poll(&id)?;
            out.push_str(&poll.output);
            if poll.done {
                return Ok((poll.exit_code.unwrap_or(-1), out));
            }
            std::thread::sleep(std::time::Duration::from_millis(40));
        }
    }
}

struct Running {
    child: Child,
    buffer: Arc<Mutex<String>>,
    readers: Vec<std::thread::JoinHandle<()>>,
    exit: Option<i32>,
}

/// The kernel's process runner (the review and the engines' providers each hold one).
#[derive(Default)]
pub struct LocalProcess {
    runs: Mutex<HashMap<String, Running>>,
    next: Mutex<u64>,
}

/// The macOS sandbox profile for a run.
pub fn sandbox_profile(writable: &[PathBuf], network: bool) -> String {
    let mut profile = String::from("(version 1)\n(allow default)\n(deny file-write*)\n");
    profile.push_str("(allow file-write* (literal \"/dev/null\") (literal \"/dev/tty\") (subpath \"/private/tmp\") (subpath \"/private/var/folders\")");
    for path in writable {
        let real = std::fs::canonicalize(path).unwrap_or_else(|_| path.clone());
        profile.push_str(&format!(" (subpath \"{}\")", real.display().to_string().replace('\\', "\\\\").replace('"', "\\\"")));
    }
    profile.push_str(")\n");
    if !network {
        profile.push_str("(deny network-outbound (remote ip))\n");
    }
    profile
}

fn base_env() -> Vec<(String, String)> {
    let mut env = Vec::new();
    for key in ["PATH", "HOME", "LANG", "TMPDIR", "USER", "R_HOME"] {
        if let Ok(v) = std::env::var(key) {
            env.push((key.to_string(), v));
        }
    }
    if !env.iter().any(|(k, _)| k == "LANG") {
        env.push(("LANG".into(), "en_US.UTF-8".into()));
    }
    env
}

impl LocalProcess {
    pub fn new() -> Self {
        Self::default()
    }

    fn command(request: &ProcessRequest) -> Result<Command, String> {
        let program = request.argv.first().ok_or("Name a program to run")?;
        let mut writable = vec![request.cwd.clone()];
        writable.extend(request.writable.iter().cloned());
        let mut command = if cfg!(target_os = "macos") && Path::new("/usr/bin/sandbox-exec").exists() {
            let mut c = Command::new("/usr/bin/sandbox-exec");
            c.arg("-p").arg(sandbox_profile(&writable, request.network)).arg(program);
            c
        } else {
            Command::new(program)
        };
        command.args(&request.argv[1..]).current_dir(&request.cwd).env_clear().stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
        for (k, v) in base_env().into_iter().chain(request.env.iter().cloned()) {
            command.env(k, v);
        }
        Ok(command)
    }
}

impl Process for LocalProcess {
    fn start(&self, request: &ProcessRequest) -> Result<String, String> {
        if !request.cwd.is_dir() {
            return Err(format!("{} is not a folder", request.cwd.display()));
        }
        let mut child = Self::command(request)?.spawn().map_err(|e| format!("Could not start {}: {e}", request.argv[0]))?;
        let buffer = Arc::new(Mutex::new(String::new()));
        let log = request.log.clone();
        let mut readers = Vec::new();
        for stream in [child.stdout.take().map(|s| Box::new(s) as Box<dyn Read + Send>), child.stderr.take().map(|s| Box::new(s) as Box<dyn Read + Send>)].into_iter().flatten() {
            let buffer = buffer.clone();
            let log = log.clone();
            readers.push(std::thread::spawn(move || {
                let mut stream = stream;
                let mut chunk = [0u8; 8192];
                while let Ok(n) = stream.read(&mut chunk) {
                    if n == 0 {
                        break;
                    }
                    let text = String::from_utf8_lossy(&chunk[..n]).to_string();
                    if let Some(path) = &log {
                        use std::io::Write;
                        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
                            let _ = f.write_all(text.as_bytes());
                        }
                    }
                    if let Ok(mut b) = buffer.lock() {
                        b.push_str(&text);
                    }
                }
            }));
        }
        let mut next = self.next.lock().map_err(|_| "process lock")?;
        *next += 1;
        let id = format!("p{}", *next);
        self.runs.lock().map_err(|_| "process lock")?.insert(id.clone(), Running { child, buffer, readers, exit: None });
        Ok(id)
    }

    fn poll(&self, id: &str) -> Result<Poll, String> {
        let mut runs = self.runs.lock().map_err(|_| "process lock")?;
        let run = runs.get_mut(id).ok_or_else(|| format!("No run {id}"))?;
        if run.exit.is_none()
            && let Some(status) = run.child.try_wait().map_err(|e| e.to_string())?
        {
            run.exit = Some(status.code().unwrap_or(-1));
            for reader in run.readers.drain(..) {
                let _ = reader.join();
            }
        }
        let output = std::mem::take(&mut *run.buffer.lock().map_err(|_| "buffer lock")?);
        let done = run.exit.is_some();
        let exit_code = run.exit;
        if done {
            runs.remove(id);
        }
        Ok(Poll { output, done, exit_code })
    }

    fn cancel(&self, id: &str) -> Result<(), String> {
        if let Some(mut run) = self.runs.lock().map_err(|_| "process lock")?.remove(id) {
            let _ = run.child.kill();
            let _ = run.child.wait();
        }
        Ok(())
    }
}

/// Finds a program on PATH and in the usual install places.
pub fn which(program: &str) -> Option<PathBuf> {
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default();
    for extra in ["/opt/homebrew/bin", "/usr/local/bin", "/Library/Frameworks/R.framework/Resources/bin", "/usr/bin"] {
        dirs.push(PathBuf::from(extra));
    }
    if let Some(home) = std::env::var_os("HOME") {
        for rel in [".local/bin", ".cargo/bin", "miniforge3/bin"] {
            dirs.push(PathBuf::from(&home).join(rel));
        }
    }
    dirs.into_iter().map(|d| d.join(program)).find(|p| p.is_file())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runs_stream_output_and_the_sandbox_denies_writes_outside_the_project() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir_in(std::env::var("HOME").unwrap()).unwrap();
        let process = LocalProcess::new();
        let log = dir.path().join("run.log");
        let target = outside.path().join("escaped.txt");
        let script = format!("echo inside > ok.txt && echo hello && (echo out > '{}' || echo denied)", target.display());
        let (code, out) = process.run(&ProcessRequest { argv: vec!["/bin/sh".into(), "-c".into(), script], cwd: dir.path().into(), log: Some(log.clone()), ..Default::default() }).unwrap();
        assert_eq!(code, 0, "{out}");
        assert!(out.contains("hello"));
        assert!(dir.path().join("ok.txt").is_file());
        assert!(std::fs::read_to_string(&log).unwrap().contains("hello"));
        if cfg!(target_os = "macos") {
            assert!(out.contains("denied"), "{out}");
            assert!(!target.exists());
        }
    }

    #[test]
    fn a_run_can_be_cancelled() {
        let dir = tempfile::tempdir().unwrap();
        let process = LocalProcess::new();
        let id = process.start(&ProcessRequest { argv: vec!["/bin/sleep".into(), "30".into()], cwd: dir.path().into(), ..Default::default() }).unwrap();
        process.cancel(&id).unwrap();
        assert!(process.poll(&id).is_err());
    }
}
