//! The sealed audit log (`kernel.audit`, plugins.md §2.7): who called what, what the kernel
//! decided and how the call ended. Append-only JSON lines under the kernel's data folder,
//! rotated at a size limit (one previous file kept). Parameters are never written: they may
//! hold a person's text or a secret.
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::fs::{File, OpenOptions};
use std::io::{BufWriter, Write};
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

const RING: usize = 2048;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditEntry {
    pub seq: u64,
    /// Milliseconds since the Unix epoch.
    pub at: u64,
    /// `decision`, `result`, `lifecycle`, `seam`, `secret` or `os`.
    pub kind: String,
    pub caller: String,
    /// The action, plugin, seam or secret name the entry is about.
    pub subject: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workspace_id: Option<String>,
    /// `allow`, `confirm`, `refuse`, `ok`, `error`, `declined`, `enabled`, …
    pub outcome: String,
    /// The refusal or error code; for results, the decision they complete.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    /// How an external call arrived: `rest`, `mcp`, `events` or `agent`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub via: Option<String>,
}

/// One external call as Settings › Local API › Recent activity shows it: the decision joined
/// with its result. Parameters are never recorded, so there are none to show.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Activity {
    pub seq: u64,
    pub at: u64,
    pub caller: String,
    pub action: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub workspace_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub via: Option<String>,
    /// `ok`, `error`, `declined` (the person said no), `refused` (the grant), `asked`
    /// (waiting for, or not given, the person's approval) or `running`.
    pub outcome: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
}

pub struct Audit {
    path: Option<PathBuf>,
    writer: Option<BufWriter<File>>,
    written: u64,
    limit: u64,
    seq: u64,
    ring: VecDeque<AuditEntry>,
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

impl Audit {
    /// An in-memory log (tests, or when the data folder is unwritable).
    pub fn memory() -> Self {
        Audit { path: None, writer: None, written: 0, limit: 0, seq: 0, ring: VecDeque::new() }
    }

    /// The log at `path`, continuing its sequence.
    pub fn open(path: PathBuf, limit: u64) -> std::io::Result<Self> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let mut seq = 0;
        let mut ring = VecDeque::new();
        if let Ok(text) = std::fs::read_to_string(&path) {
            for line in text.lines() {
                if let Ok(entry) = serde_json::from_str::<AuditEntry>(line) {
                    seq = seq.max(entry.seq);
                    ring.push_back(entry);
                    if ring.len() > RING {
                        ring.pop_front();
                    }
                }
            }
        }
        let file = OpenOptions::new().create(true).append(true).open(&path)?;
        let written = file.metadata()?.len();
        Ok(Audit { path: Some(path), writer: Some(BufWriter::new(file)), written, limit, seq, ring })
    }

    pub fn append(&mut self, kind: &str, caller: &str, subject: &str, workspace_id: Option<&str>, outcome: &str, detail: Option<String>) -> u64 {
        self.append_via(kind, caller, subject, workspace_id, outcome, detail, None)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn append_via(&mut self, kind: &str, caller: &str, subject: &str, workspace_id: Option<&str>, outcome: &str, detail: Option<String>, via: Option<&str>) -> u64 {
        self.seq += 1;
        let entry = AuditEntry {
            seq: self.seq,
            at: now(),
            kind: kind.into(),
            caller: caller.into(),
            subject: subject.into(),
            workspace_id: workspace_id.map(Into::into),
            outcome: outcome.into(),
            detail,
            via: via.map(Into::into),
        };
        if let Some(writer) = self.writer.as_mut()
            && let Ok(line) = serde_json::to_string(&entry)
        {
            if writeln!(writer, "{line}").is_ok() {
                self.written += line.len() as u64 + 1;
            }
            if self.limit > 0 && self.written > self.limit {
                self.rotate();
            }
        }
        self.ring.push_back(entry);
        if self.ring.len() > RING {
            self.ring.pop_front();
        }
        self.seq
    }

    fn rotate(&mut self) {
        let Some(path) = self.path.clone() else { return };
        if let Some(mut w) = self.writer.take() {
            let _ = w.flush();
        }
        let _ = std::fs::rename(&path, path.with_extension("jsonl.1"));
        if let Ok(file) = OpenOptions::new().create(true).append(true).open(&path) {
            self.writer = Some(BufWriter::new(file));
            self.written = 0;
        }
    }

    /// Writes what is buffered (after every request the host serves).
    pub fn flush(&mut self) {
        if let Some(w) = self.writer.as_mut() {
            let _ = w.flush();
        }
    }

    /// The most recent entries, newest last, after `after` when given.
    pub fn recent(&self, after: Option<u64>, limit: usize) -> Vec<AuditEntry> {
        let list: Vec<_> = self.ring.iter().filter(|e| after.is_none_or(|a| e.seq > a)).cloned().collect();
        let skip = list.len().saturating_sub(limit);
        list.into_iter().skip(skip).collect()
    }

    /// The recent calls of these callers (their text forms), newest first: each decision with
    /// the result that completed it. From the log's last 2048 entries.
    pub fn activity(&self, callers: &[String], limit: usize) -> Vec<Activity> {
        let mut results = std::collections::BTreeMap::new();
        for e in &self.ring {
            if e.kind == "result"
                && let Some(rest) = e.detail.as_deref().and_then(|d| d.strip_prefix("decision "))
            {
                let (id, code) = rest.split_once(": ").map_or((rest, None), |(id, code)| (id, Some(code.to_string())));
                if let Ok(id) = id.parse::<u64>() {
                    results.insert(id, (e.outcome.clone(), code));
                }
            }
        }
        self.ring
            .iter()
            .rev()
            .filter(|e| e.kind == "decision" && callers.contains(&e.caller))
            .take(limit)
            .map(|e| {
                let (outcome, code) = match e.outcome.as_str() {
                    "refuse" => ("refused".to_string(), e.detail.clone()),
                    "confirm" => ("asked".to_string(), None),
                    _ => results.get(&e.seq).cloned().unwrap_or(("running".into(), None)),
                };
                Activity { seq: e.seq, at: e.at, caller: e.caller.clone(), action: e.subject.clone(), workspace_id: e.workspace_id.clone(), via: e.via.clone(), outcome, code }
            })
            .collect()
    }

    pub fn last_seq(&self) -> u64 {
        self.seq
    }
}
