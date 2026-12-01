//! The raw pseudo-terminal: a command started in a PTY in a folder, its input written on a thread
//! of its own (a slow child never blocks the caller), its output kept in a bounded buffer (the
//! oldest bytes go first), and the child and its jobs killed when the PTY is dropped. This is the
//! kernel's native primitive; which terminals a workspace has, who owns them and what runs in them
//! are org.key.files' (plugins/org.key.files/crates/key-linked-files).
use portable_pty::{Child, CommandBuilder, MasterPty, PtySize};
use std::{
    collections::VecDeque,
    io::Write,
    path::Path,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
        mpsc::{self, SyncSender},
    },
};

/// Output kept for a reader that has not read yet; older bytes are dropped (and counted).
pub const BUFFER: usize = 1024 * 1024;

#[derive(Default)]
struct Output {
    bytes: VecDeque<u8>,
    dropped: usize,
}

/// What a read took from the output.
#[derive(Debug, Default)]
pub struct Read {
    pub data: Vec<u8>,
    /// Bytes dropped since the last read because the buffer was full.
    pub dropped: usize,
    /// Bytes still waiting after this read.
    pub remaining: usize,
}

pub struct Pty {
    master: Box<dyn MasterPty + Send>,
    input: SyncSender<Vec<u8>>,
    child: Box<dyn Child + Send + Sync>,
    output: Arc<Mutex<Output>>,
    eof: Arc<AtomicBool>,
}

/// A terminal size: 1–1000 columns and rows.
pub fn size(cols: u16, rows: u16) -> Result<PtySize, String> {
    if cols == 0 || rows == 0 || cols > 1000 || rows > 1000 {
        return Err("Terminal size must be 1–1000 columns and rows".into());
    }
    Ok(PtySize { cols, rows, pixel_width: 0, pixel_height: 0 })
}

impl Pty {
    /// Starts `argv` in a new PTY in `cwd` (TERM=xterm-256color).
    pub fn spawn(cwd: &Path, argv: &[String], cols: u16, rows: u16) -> Result<Self, String> {
        if argv.is_empty() || argv.iter().any(|a| a.contains('\0')) {
            return Err("A terminal command is required".into());
        }
        if !cwd.is_dir() {
            return Err("Terminal folder is unavailable".into());
        }
        let pair = portable_pty::native_pty_system().openpty(size(cols, rows)?).map_err(|e| e.to_string())?;
        let mut command = CommandBuilder::new(&argv[0]);
        command.args(&argv[1..]);
        command.cwd(cwd);
        command.env("TERM", "xterm-256color");
        let mut child = pair.slave.spawn_command(command).map_err(|e| e.to_string())?;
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
        if let Err(e) = std::thread::Builder::new().name("key-terminal-output".into()).spawn(move || {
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
        }) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(e.to_string());
        }
        let (input, receiver) = mpsc::sync_channel::<Vec<u8>>(16);
        if let Err(e) = std::thread::Builder::new().name("key-terminal-input".into()).spawn(move || {
            while let Ok(bytes) = receiver.recv() {
                if writer.write_all(&bytes).and_then(|_| writer.flush()).is_err() {
                    break;
                }
            }
        }) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(e.to_string());
        }
        Ok(Self { master: pair.master, input, child, output, eof })
    }

    /// Queues bytes for the child's input; refused (not blocking) while the queue is full.
    pub fn write(&self, bytes: Vec<u8>) -> Result<(), String> {
        self.input.try_send(bytes).map_err(|e| format!("Terminal input unavailable: {e}"))
    }

    pub fn resize(&self, cols: u16, rows: u16) -> Result<(), String> {
        self.master.resize(size(cols, rows)?).map_err(|e| e.to_string())
    }

    /// Takes at most `max` bytes of output.
    pub fn read(&self, max: usize) -> Result<Read, String> {
        let mut out = self.output.lock().map_err(|_| "Terminal output unavailable")?;
        let count = out.bytes.len().min(max);
        let data = out.bytes.drain(..count).collect();
        Ok(Read { data, dropped: std::mem::take(&mut out.dropped), remaining: out.bytes.len() })
    }

    /// The child's exit code once it has exited.
    pub fn exit_code(&mut self) -> Result<Option<u32>, String> {
        Ok(self.child.try_wait().map_err(|e| e.to_string())?.map(|status| status.exit_code()))
    }

    /// Whether the PTY's output has ended (the child and its jobs closed it).
    pub fn eof(&self) -> bool {
        self.eof.load(Ordering::Acquire)
    }

    pub fn process_id(&self) -> Option<u32> {
        self.child.process_id()
    }
}

impl Drop for Pty {
    fn drop(&mut self) {
        #[cfg(unix)]
        {
            // PTY jobs belong to the session we spawned. Close its foreground job and
            // shell group so a running child cannot outlive its terminal.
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

#[cfg(test)]
mod tests {
    use super::*;

    fn wait_eof(pty: &Pty) {
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while !pty.eof() {
            assert!(std::time::Instant::now() < deadline, "the PTY did not end");
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
    }

    #[test]
    fn a_pty_runs_a_command_takes_input_resizes_and_reports_its_exit() {
        let dir = tempfile::tempdir().unwrap();
        assert!(Pty::spawn(dir.path(), &[], 80, 24).is_err());
        assert!(Pty::spawn(dir.path(), &["/bin/sh".into()], 0, 24).is_err());
        let mut pty = Pty::spawn(dir.path(), &["/bin/sh".into(), "-c".into(), "read v; printf 'got:%s\\n' \"$v\"; exit 3".into()], 80, 24).unwrap();
        pty.resize(100, 30).unwrap();
        assert!(pty.resize(0, 30).is_err());
        pty.write(b"hi\n".to_vec()).unwrap();
        wait_eof(&pty);
        let mut output = Vec::new();
        loop {
            let read = pty.read(65536).unwrap();
            output.extend(read.data);
            if read.remaining == 0 {
                break;
            }
        }
        assert!(String::from_utf8_lossy(&output).contains("got:hi"));
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        let code = loop {
            if let Some(code) = pty.exit_code().unwrap() {
                break code;
            }
            assert!(std::time::Instant::now() < deadline);
            std::thread::sleep(std::time::Duration::from_millis(10));
        };
        assert_eq!(code, 3);
    }

    #[test]
    fn a_pty_keeps_at_most_its_buffer_and_counts_what_it_dropped() {
        let dir = tempfile::tempdir().unwrap();
        let pty = Pty::spawn(dir.path(), &["/bin/sh".into(), "-c".into(), "yes x | head -c 1500000".into()], 80, 24).unwrap();
        wait_eof(&pty);
        let read = pty.read(65536).unwrap();
        assert!(read.data.len() <= 65536);
        assert!(read.dropped > 0);
        assert!(read.remaining <= BUFFER);
    }

    #[test]
    #[cfg(unix)]
    fn dropping_a_pty_reaps_its_running_job() {
        let dir = tempfile::tempdir().unwrap();
        let pty = Pty::spawn(dir.path(), &["/bin/sh".into(), "-c".into(), "/bin/sleep 60".into()], 80, 24).unwrap();
        let pid = pty.process_id().unwrap();
        drop(pty);
        assert_eq!(unsafe { libc::kill(pid as i32, 0) }, -1);
        assert_eq!(std::io::Error::last_os_error().raw_os_error(), Some(libc::ESRCH));
    }
}
