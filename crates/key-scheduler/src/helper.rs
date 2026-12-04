//! Helper processes: work that might crash, hang or run away (a malformed PDF, a layout model)
//! runs in a child process the host supervises, so it can never take the host down. The
//! supervisor reaps the child on every outcome, ends it when it stalls, overruns its time or is
//! stopped (paused by the person, its plugin turned off), and freezes it while background work
//! must give way (the person reads): `SIGSTOP` until they pause, then `SIGCONT`, so no work is
//! lost and nothing is started again.
//!
//! Each child runs in its own process group. Were the host to end while a child is frozen (it
//! crashed, or was killed on quit), the frozen child would otherwise stay stopped for good,
//! holding its memory: the kernel sends `SIGHUP` and `SIGCONT` to a process group that is
//! orphaned with a stopped member, so it ends instead.
use std::io::Read;
use std::process::{Command, ExitStatus, Stdio};
use std::time::{Duration, Instant};

/// How the supervisor watches one child.
pub struct Watch<'a> {
    /// No progress for this long ends the child ("stalled").
    pub stall: Duration,
    /// Running time (frozen time not counted) after which the child is ended.
    pub limit: Option<Duration>,
    /// A marker of progress (pages written, a progress file's line): when it changes, the stall
    /// timer starts again. Called about every poll.
    pub progress: &'a mut dyn FnMut() -> Option<String>,
    /// `Some(reason)` ends the child now (paused, turned off, superseded).
    pub stop: &'a dyn Fn() -> Option<String>,
    /// While true, the child is frozen (background work giving way to the reader).
    pub freeze: &'a dyn Fn() -> bool,
    /// Called every poll while the child runs (renewing a lease, reading partial output).
    pub tick: &'a mut dyn FnMut(),
    /// How often the child is looked at.
    pub poll: Duration,
}

impl<'a> Watch<'a> {
    /// Only a stall timeout: no stop, no freezing, no progress marker (the child's own exit).
    pub fn plain(stall: Duration, progress: &'a mut dyn FnMut() -> Option<String>, tick: &'a mut dyn FnMut()) -> Self {
        Self { stall, limit: None, progress, stop: &|| None, freeze: &|| false, tick, poll: Duration::from_millis(100) }
    }
}

/// Why a helper did not finish.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum HelperError {
    /// It could not be started.
    Spawn(String),
    /// No progress for the stall time.
    Stalled,
    /// It ran past its limit.
    TimedOut,
    /// `stop` asked it to end, with the reason.
    Stopped(String),
    /// It exited unsuccessfully or crashed, with the end of what it wrote to stderr.
    Failed { status: String, detail: String },
}

impl std::fmt::Display for HelperError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            HelperError::Spawn(e) => write!(f, "the helper could not start: {e}"),
            HelperError::Stalled => f.write_str("the helper stalled"),
            HelperError::TimedOut => f.write_str("the helper took too long"),
            HelperError::Stopped(reason) => f.write_str(reason),
            HelperError::Failed { status, detail } if detail.is_empty() => write!(f, "the helper exited with {status}"),
            HelperError::Failed { status, detail } => write!(f, "the helper exited with {status}: {detail}"),
        }
    }
}

/// What a finished helper left: the end of its stderr (64 KiB at most).
#[derive(Debug, Default)]
pub struct Finished {
    pub stderr: String,
}

const STDERR_LIMIT: u64 = 64 * 1024;

/// Runs `command` as a supervised child (stdin and stdout closed, stderr kept in a temporary
/// file so a chatty child never blocks on a full pipe).
pub fn supervise(mut command: Command, watch: Watch<'_>) -> Result<Finished, HelperError> {
    let stderr = tempfile_in_temp().map_err(HelperError::Spawn)?;
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut command, 0);
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::from(stderr.try_clone().map_err(|e| HelperError::Spawn(e.to_string()))?))
        .spawn()
        .map_err(|e| HelperError::Spawn(e.to_string()))?;
    let pid = child.id();
    let Watch { stall, limit, progress, stop, freeze, tick, poll } = watch;
    let mut marker = progress();
    let mut changed = Instant::now();
    let mut running = Duration::ZERO;
    let mut last = Instant::now();
    let mut frozen = false;
    let outcome: Result<ExitStatus, HelperError> = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Ok(status),
            Ok(None) => {}
            Err(e) => break Err(HelperError::Failed { status: "an unknown status".into(), detail: e.to_string() }),
        }
        if let Some(reason) = stop() {
            break Err(HelperError::Stopped(reason));
        }
        let now = Instant::now();
        let freeze_now = freeze();
        if freeze_now != frozen {
            signal(pid, if freeze_now { Signal::Stop } else { Signal::Continue });
            frozen = freeze_now;
        }
        if frozen {
            // Frozen time counts neither as running nor as a stall.
            changed += now - last;
        } else {
            running += now - last;
            tick();
            let current = progress();
            if current != marker {
                marker = current;
                changed = now;
            }
            if now.duration_since(changed) >= stall {
                break Err(HelperError::Stalled);
            }
            if limit.is_some_and(|limit| running >= limit) {
                break Err(HelperError::TimedOut);
            }
        }
        last = now;
        std::thread::sleep(poll);
    };
    let status = match outcome {
        Ok(status) => status,
        Err(error) => {
            if frozen {
                signal(pid, Signal::Continue);
            }
            let _ = child.kill();
            let _ = child.wait();
            return Err(error);
        }
    };
    let mut detail = String::new();
    let mut file = stderr;
    let length = file.metadata().map(|m| m.len()).unwrap_or(0);
    if length > STDERR_LIMIT {
        use std::io::Seek;
        let _ = file.seek(std::io::SeekFrom::Start(length - STDERR_LIMIT));
    } else {
        use std::io::Seek;
        let _ = file.seek(std::io::SeekFrom::Start(0));
    }
    let _ = file.take(STDERR_LIMIT).read_to_string(&mut detail);
    if status.success() {
        Ok(Finished { stderr: detail })
    } else {
        Err(HelperError::Failed { status: status.to_string(), detail: detail.trim().to_string() })
    }
}

/// An unnamed temporary file (removed at once; the handle keeps it).
fn tempfile_in_temp() -> Result<std::fs::File, String> {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let path = std::env::temp_dir().join(format!("key-helper-{}-{n}.stderr", std::process::id()));
    let file = std::fs::OpenOptions::new().read(true).write(true).create_new(true).open(&path).map_err(|e| e.to_string())?;
    let _ = std::fs::remove_file(&path);
    Ok(file)
}

enum Signal {
    Stop,
    Continue,
}

fn signal(pid: u32, which: Signal) {
    #[cfg(unix)]
    {
        unsafe extern "C" {
            fn kill(pid: i32, sig: i32) -> i32;
        }
        // SIGSTOP and SIGCONT: 17 and 19 on macOS and the BSDs, 19 and 18 on Linux.
        #[cfg(any(target_os = "macos", target_os = "ios", target_os = "freebsd"))]
        let (stop, cont) = (17, 19);
        #[cfg(not(any(target_os = "macos", target_os = "ios", target_os = "freebsd")))]
        let (stop, cont) = (19, 18);
        let sig = match which {
            Signal::Stop => stop,
            Signal::Continue => cont,
        };
        // SAFETY: a plain signal to our own child, whose pid we hold until it is reaped.
        unsafe {
            kill(pid as i32, sig);
        }
    }
    #[cfg(not(unix))]
    {
        let _ = (pid, which);
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::cell::Cell;

    fn sh(script: &str) -> Command {
        let mut command = Command::new("/bin/sh");
        command.arg("-c").arg(script);
        command
    }

    #[test]
    fn a_stalled_helper_is_ended_and_reaped() {
        let started = Instant::now();
        let mut progress = || None;
        let mut tick = || {};
        let error = supervise(sh("sleep 30"), Watch::plain(Duration::from_millis(200), &mut progress, &mut tick)).unwrap_err();
        assert_eq!(error, HelperError::Stalled);
        assert!(started.elapsed() < Duration::from_secs(3));
    }

    #[test]
    fn a_crash_is_an_error_with_its_stderr_not_a_crash_of_the_host() {
        let mut progress = || None;
        let mut tick = || {};
        // A helper that dies of a signal (as a crashing PDF library would).
        let error = supervise(sh("echo 'bad page 3' >&2; kill -SEGV $$"), Watch::plain(Duration::from_secs(5), &mut progress, &mut tick)).unwrap_err();
        let HelperError::Failed { detail, status } = error else { panic!("{error:?}") };
        assert!(detail.contains("bad page 3"), "{detail}");
        assert!(status.contains("signal") || status.contains("11"), "{status}");
        let mut progress = || None;
        let mut tick = || {};
        let fine = supervise(sh("echo done >&2"), Watch::plain(Duration::from_secs(5), &mut progress, &mut tick)).unwrap();
        assert!(fine.stderr.contains("done"));
    }

    #[test]
    #[cfg(unix)]
    fn each_child_leads_its_own_process_group_so_a_frozen_orphan_ends() {
        let out = std::env::temp_dir().join(format!("key-helper-group-{}", std::process::id()));
        let mut progress = || None;
        let mut tick = || {};
        let script = format!("echo $$ $(ps -o pgid= -p $$) > '{}'", out.display());
        supervise(sh(&script), Watch::plain(Duration::from_secs(10), &mut progress, &mut tick)).unwrap();
        let ids: Vec<String> = std::fs::read_to_string(&out).unwrap().split_whitespace().map(String::from).collect();
        let _ = std::fs::remove_file(&out);
        assert_eq!(ids.len(), 2, "{ids:?}");
        assert_eq!(ids[0], ids[1], "the child is its group's leader");
    }

    #[test]
    fn stopping_ends_it_and_progress_keeps_it_alive() {
        let polls = Cell::new(0);
        let mut progress = || {
            polls.set(polls.get() + 1);
            Some(polls.get().to_string())
        };
        let mut tick = || {};
        let stop = || (polls.get() > 8).then(|| "Processing paused".to_string());
        let watch = Watch { stall: Duration::from_millis(50), limit: None, progress: &mut progress, stop: &stop, freeze: &|| false, tick: &mut tick, poll: Duration::from_millis(20) };
        // Progress changes every poll, so the short stall never fires; the stop does.
        assert_eq!(supervise(sh("sleep 30"), watch).unwrap_err(), HelperError::Stopped("Processing paused".into()));
    }

    #[test]
    fn a_frozen_helper_keeps_its_work_and_finishes_after_the_reader_pauses() {
        let dir = std::env::temp_dir().join(format!("key-helper-freeze-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let out = dir.join("count");
        // Counts in a file every 20 ms up to 15, then exits.
        let script = format!("i=0; while [ $i -lt 15 ]; do i=$((i+1)); echo $i > '{}'; sleep 0.02; done", out.display());
        let started = Instant::now();
        let reading = || started.elapsed() < Duration::from_millis(400);
        let mut progress = || std::fs::read_to_string(&out).ok();
        let mut tick = || {};
        let watch = Watch { stall: Duration::from_millis(250), limit: Some(Duration::from_secs(5)), progress: &mut progress, stop: &|| None, freeze: &reading, tick: &mut tick, poll: Duration::from_millis(20) };
        let reader = std::thread::spawn({
            let out = out.clone();
            move || {
                std::thread::sleep(Duration::from_millis(150));
                let a = std::fs::read_to_string(&out).ok();
                std::thread::sleep(Duration::from_millis(150));
                let b = std::fs::read_to_string(&out).ok();
                (a, b)
            }
        });
        // Frozen longer than the stall time, yet neither stalled nor restarted: it finishes.
        supervise(sh(&script), watch).unwrap();
        let (a, b) = reader.join().unwrap();
        assert_eq!(a, b, "no progress while the reader reads");
        assert_eq!(std::fs::read_to_string(&out).unwrap().trim(), "15");
        assert!(started.elapsed() >= Duration::from_millis(400));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
