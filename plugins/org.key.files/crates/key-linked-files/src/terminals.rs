// A workspace's terminals: each one the kernel's PTY (`key_files::pty`) with an id, owned by the
// workspace that opened it (its store's root), at most 16 per workspace and 32 in all, input at
// most 16 KB at a time and output read 64 KB at a time.
use key_files::pty::Pty;
use serde::Serialize;
use std::{
    collections::HashMap,
    path::Path,
    sync::{
        Mutex,
        atomic::{AtomicU64, Ordering},
    },
};

struct Session {
    owner: String,
    pty: Pty,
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

impl Terminals {
    pub fn is_empty(&self) -> bool {
        self.sessions.lock().is_ok_and(|sessions| sessions.is_empty())
    }

    pub fn open(&self, owner: &str, cwd: &Path, argv: &[String], cols: u16, rows: u16) -> Result<u64, String> {
        let mut sessions = self.sessions.lock().map_err(|_| "Terminal registry unavailable")?;
        if sessions.len() >= 32 || sessions.values().filter(|s| s.owner == owner).count() >= 16 {
            return Err("Too many open terminals; close a terminal first".into());
        }
        let pty = Pty::spawn(cwd, argv, cols, rows)?;
        let id = self.next.fetch_add(1, Ordering::Relaxed) + 1;
        sessions.insert(id, Session { owner: owner.into(), pty });
        Ok(id)
    }

    fn with<T>(&self, owner: &str, id: u64, run: impl FnOnce(&mut Session) -> Result<T, String>) -> Result<T, String> {
        let mut sessions = self.sessions.lock().map_err(|_| "Terminal registry unavailable")?;
        let session = sessions.get_mut(&id).filter(|s| s.owner == owner).ok_or("Terminal not found in this workspace")?;
        run(session)
    }

    pub fn input(&self, owner: &str, id: u64, text: &str) -> Result<(), String> {
        if text.len() > 16384 {
            return Err("Terminal input exceeds 16 KB; paste in smaller pieces".into());
        }
        self.with(owner, id, |s| s.pty.write(text.as_bytes().to_vec()))
    }

    pub fn resize(&self, owner: &str, id: u64, cols: u16, rows: u16) -> Result<(), String> {
        self.with(owner, id, |s| s.pty.resize(cols, rows))
    }

    pub fn poll(&self, owner: &str, id: u64) -> Result<Poll, String> {
        self.with(owner, id, |s| {
            let exit_code = s.pty.exit_code()?;
            let eof = s.pty.eof();
            let read = s.pty.read(65536)?;
            Ok(Poll { data: read.data, dropped: read.dropped, exit_code, eof: eof && read.remaining == 0 })
        })
    }

    pub fn close(&self, owner: &str, id: u64) -> Result<(), String> {
        self.with(owner, id, |_| Ok(()))?;
        let session = self.sessions.lock().map_err(|_| "Terminal registry unavailable")?.remove(&id);
        drop(session);
        Ok(())
    }

    /// Ends every session (the plugin was turned off): each child and its jobs are killed.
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
            .open("one", dir.path(), &["/bin/sh".into(), "-c".into(), "read value; printf 'answer:%s\\n' \"$value\"; exit 7".into()], 80, 24)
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
            assert!(std::time::Instant::now() < deadline, "terminal did not exit");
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
        assert!(terminals.open("one", dir.path(), &["/bin/sh".into()], 0, 24).is_err());
        let id = terminals.open("one", dir.path(), &["/bin/sh".into(), "-c".into(), "yes x | head -c 1500000".into()], 80, 24).unwrap();
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while !terminals.with("one", id, |s| Ok(s.pty.eof())).unwrap() {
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
        let id = terminals.open("owner", dir.path(), &["/bin/sh".into(), "-c".into(), "/bin/sleep 60".into()], 80, 24).unwrap();
        assert!(!terminals.is_empty());
        let pid = terminals.with("owner", id, |session| Ok(session.pty.process_id().unwrap())).unwrap();
        let start = std::time::Instant::now();
        for _ in 0..64 {
            let _ = terminals.input("owner", id, &"x".repeat(16384));
        }
        assert!(start.elapsed() < std::time::Duration::from_secs(2));
        terminals.close("owner", id).unwrap();
        assert!(terminals.is_empty());
        assert_eq!(unsafe { libc::kill(pid as i32, 0) }, -1);
        assert_eq!(std::io::Error::last_os_error().raw_os_error(), Some(libc::ESRCH));
    }

    #[test]
    #[cfg(unix)]
    fn closing_every_terminal_reaps_their_jobs() {
        let terminals = Terminals::default();
        let dir = tempfile::tempdir().unwrap();
        let id = terminals.open("owner", dir.path(), &["/bin/sh".into(), "-c".into(), "/bin/sleep 60".into()], 80, 24).unwrap();
        let pid = terminals.with("owner", id, |session| Ok(session.pty.process_id().unwrap())).unwrap();
        terminals.close_all();
        assert!(terminals.is_empty());
        assert_eq!(unsafe { libc::kill(pid as i32, 0) }, -1);
    }
}
