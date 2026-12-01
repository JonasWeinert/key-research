use portable_pty::{Child, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::{
    collections::{HashMap, VecDeque},
    io::Write,
    path::Path,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc::{self, SyncSender},
    },
};
const BUFFER: usize = 1024 * 1024;
#[derive(Default)]
struct Output {
    bytes: VecDeque<u8>,
    dropped: usize,
}
struct Session {
    owner: String,
    master: Box<dyn MasterPty + Send>,
    input: SyncSender<Vec<u8>>,
    child: Box<dyn Child + Send + Sync>,
    output: Arc<Mutex<Output>>,
    eof: Arc<AtomicBool>,
}
impl Drop for Session {
    fn drop(&mut self) {
        #[cfg(unix)]
        {
            // PTY jobs belong to the session we spawned. Close its foreground job and
            // shell group so a running child cannot outlive its terminal tab.
            let foreground = self.master.process_group_leader();
            let shell = self.child.process_id().map(|p| p as i32);
            for pid in [foreground, shell].into_iter().flatten().filter(|p| *p > 1) {
                unsafe {
                    libc::kill(-pid, libc::SIGKILL);
                }
            }
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
#[derive(Default)]
pub struct Terminals {
    next: AtomicU64,
    sessions: Mutex<HashMap<u64, Session>>,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Poll {
    pub data: Vec<u8>,
    pub dropped: usize,
    pub exit_code: Option<u32>,
    pub eof: bool,
}
fn size(cols: u16, rows: u16) -> Result<PtySize, String> {
    if cols == 0 || rows == 0 || cols > 1000 || rows > 1000 {
        return Err("Terminal size must be 1–1000 columns and rows".into());
    }
    Ok(PtySize {
        cols,
        rows,
        pixel_width: 0,
        pixel_height: 0,
    })
}
impl Terminals {
    pub fn is_empty(&self) -> bool {
        self.sessions
            .lock()
            .is_ok_and(|sessions| sessions.is_empty())
    }
    pub fn open(
        &self,
        owner: &str,
        cwd: &Path,
        argv: &[String],
        cols: u16,
        rows: u16,
    ) -> Result<u64, String> {
        if argv.is_empty() || argv.iter().any(|a| a.contains('\0')) {
            return Err("A terminal command is required".into());
        }
        if !cwd.is_dir() {
            return Err("Terminal folder is unavailable".into());
        }
        let mut sessions = self
            .sessions
            .lock()
            .map_err(|_| "Terminal registry unavailable")?;
        if sessions.len() >= 32 || sessions.values().filter(|s| s.owner == owner).count() >= 16 {
            return Err("Too many open terminals; close a terminal first".into());
        }
        let pair = portable_pty::native_pty_system()
            .openpty(size(cols, rows)?)
            .map_err(|e| e.to_string())?;
        let mut command = CommandBuilder::new(&argv[0]);
        command.args(&argv[1..]);
        command.cwd(cwd);
        command.env("TERM", "xterm-256color");
        let mut child = pair
            .slave
            .spawn_command(command)
            .map_err(|e| e.to_string())?;
        drop(pair.slave);
        let setup = (|| {
            Ok::<_, String>((
                pair.master.try_clone_reader().map_err(|e| e.to_string())?,
                pair.master.take_writer().map_err(|e| e.to_string())?,
            ))
        })();
        let (mut reader, mut writer) = match setup {
            Ok(handles) => handles,
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(e);
            }
        };
        let output = Arc::new(Mutex::new(Output::default()));
        let eof = Arc::new(AtomicBool::new(false));
        let (out, done) = (output.clone(), eof.clone());
        std::thread::Builder::new()
            .name("key-terminal-output".into())
            .spawn(move || {
                let mut bytes = [0; 8192];
                loop {
                    match std::io::Read::read(&mut reader, &mut bytes) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => {
                            let Ok(mut out) = out.lock() else { break };
                            for byte in &bytes[..n] {
                                if out.bytes.len() == BUFFER {
                                    out.bytes.pop_front();
                                    out.dropped += 1;
                                }
                                out.bytes.push_back(*byte);
                            }
                        }
                    }
                }
                done.store(true, Ordering::Release);
            })
            .map_err(|e| {
                let _ = child.kill();
                let _ = child.wait();
                e.to_string()
            })?;
        let (input, receiver) = mpsc::sync_channel::<Vec<u8>>(16);
        std::thread::Builder::new()
            .name("key-terminal-input".into())
            .spawn(move || {
                while let Ok(bytes) = receiver.recv() {
                    if writer
                        .write_all(&bytes)
                        .and_then(|_| writer.flush())
                        .is_err()
                    {
                        break;
                    }
                }
            })
            .map_err(|e| {
                let _ = child.kill();
                let _ = child.wait();
                e.to_string()
            })?;
        let id = self.next.fetch_add(1, Ordering::Relaxed) + 1;
        sessions.insert(
            id,
            Session {
                owner: owner.into(),
                master: pair.master,
                input,
                child,
                output,
                eof,
            },
        );
        Ok(id)
    }
    fn with<T>(
        &self,
        owner: &str,
        id: u64,
        run: impl FnOnce(&mut Session) -> Result<T, String>,
    ) -> Result<T, String> {
        let mut sessions = self
            .sessions
            .lock()
            .map_err(|_| "Terminal registry unavailable")?;
        let session = sessions
            .get_mut(&id)
            .filter(|s| s.owner == owner)
            .ok_or("Terminal not found in this workspace")?;
        run(session)
    }
    pub fn input(&self, owner: &str, id: u64, text: &str) -> Result<(), String> {
        if text.len() > 16384 {
            return Err("Terminal input exceeds 16 KB; paste in smaller pieces".into());
        }
        self.with(owner, id, |s| {
            s.input
                .try_send(text.as_bytes().to_vec())
                .map_err(|e| format!("Terminal input unavailable: {e}"))
        })
    }
    pub fn resize(&self, owner: &str, id: u64, cols: u16, rows: u16) -> Result<(), String> {
        self.with(owner, id, |s| {
            s.master
                .resize(size(cols, rows)?)
                .map_err(|e| e.to_string())
        })
    }
    pub fn poll(&self, owner: &str, id: u64) -> Result<Poll, String> {
        self.with(owner, id, |s| {
            let exit_code = s
                .child
                .try_wait()
                .map_err(|e| e.to_string())?
                .map(|status| status.exit_code());
            let mut out = s.output.lock().map_err(|_| "Terminal output unavailable")?;
            let count = out.bytes.len().min(65536);
            let data = out.bytes.drain(..count).collect();
            let dropped = std::mem::take(&mut out.dropped);
            Ok(Poll {
                data,
                dropped,
                exit_code,
                eof: s.eof.load(Ordering::Acquire) && out.bytes.is_empty(),
            })
        })
    }
    pub fn close(&self, owner: &str, id: u64) -> Result<(), String> {
        self.with(owner, id, |_| Ok(()))?;
        let session = self
            .sessions
            .lock()
            .map_err(|_| "Terminal registry unavailable")?
            .remove(&id);
        drop(session);
        Ok(())
    }
    /// Ends every session (their owner went away): each child and its jobs are killed.
    pub fn close_all(&self) {
        let sessions = self.sessions.lock().map(|mut s| std::mem::take(&mut *s)).unwrap_or_default();
        drop(sessions);
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn terminal_shell_io_resize_exit_close_and_workspace_isolation() {
        let terminals = Terminals::default();
        let dir = tempfile::tempdir().unwrap();
        let id = terminals
            .open(
                "one",
                dir.path(),
                &[
                    "/bin/sh".into(),
                    "-c".into(),
                    "read value; printf 'answer:%s\\n' \"$value\"; exit 7".into(),
                ],
                80,
                24,
            )
            .unwrap();
        assert!(terminals.input("two", id, "wrong\n").is_err());
        assert!(terminals.close("two", id).is_err());
        terminals.resize("one", id, 100, 30).unwrap();
        assert!(terminals.resize("one", id, 0, 30).is_err());
        terminals.input("one", id, "hello\n").unwrap();
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        let mut output = Vec::new();
        loop {
            let poll = terminals.poll("one", id).unwrap();
            output.extend(poll.data);
            if poll.eof && poll.exit_code.is_some() {
                assert_eq!(poll.exit_code, Some(7));
                break;
            }
            assert!(
                std::time::Instant::now() < deadline,
                "terminal did not exit"
            );
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        assert!(String::from_utf8_lossy(&output).contains("answer:hello"));
        terminals.close("one", id).unwrap();
        assert!(terminals.poll("one", id).is_err());
    }
    #[test]
    fn terminal_rejects_invalid_sizes_and_bounds_output() {
        let terminals = Terminals::default();
        let dir = tempfile::tempdir().unwrap();
        assert!(
            terminals
                .open("one", dir.path(), &["/bin/sh".into()], 0, 24)
                .is_err()
        );
        let id = terminals
            .open(
                "one",
                dir.path(),
                &[
                    "/bin/sh".into(),
                    "-c".into(),
                    "yes x | head -c 1500000".into(),
                ],
                80,
                24,
            )
            .unwrap();
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        loop {
            if terminals
                .with("one", id, |s| Ok(s.eof.load(Ordering::Acquire)))
                .unwrap()
            {
                break;
            }
            assert!(std::time::Instant::now() < deadline);
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        let poll = terminals.poll("one", id).unwrap();
        assert!(poll.data.len() <= 65536);
        assert!(poll.dropped > 0);
        terminals.close("one", id).unwrap();
    }
    #[test]
    #[cfg(unix)]
    fn terminal_input_stays_responsive_and_close_reaps_a_running_job() {
        let terminals = Terminals::default();
        let dir = tempfile::tempdir().unwrap();
        assert!(terminals.is_empty());
        let id = terminals
            .open(
                "owner",
                dir.path(),
                &["/bin/sh".into(), "-c".into(), "/bin/sleep 60".into()],
                80,
                24,
            )
            .unwrap();
        assert!(!terminals.is_empty());
        let pid = terminals
            .with("owner", id, |session| {
                Ok(session.child.process_id().unwrap())
            })
            .unwrap();
        let start = std::time::Instant::now();
        for _ in 0..64 {
            let _ = terminals.input("owner", id, &"x".repeat(16384));
        }
        assert!(start.elapsed() < std::time::Duration::from_secs(2));
        terminals.close("owner", id).unwrap();
        assert!(terminals.is_empty());
        assert_eq!(unsafe { libc::kill(pid as i32, 0) }, -1);
        assert_eq!(
            std::io::Error::last_os_error().raw_os_error(),
            Some(libc::ESRCH)
        );
    }
}
