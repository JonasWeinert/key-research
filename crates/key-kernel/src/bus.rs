//! The event bus (plugins.md §2.5, M6): durable facts and live events, kept apart.
//!
//! - **Facts** happened and were committed: a library source added, the history changed, a
//!   plugin turned off. The kernel journals each one with a cursor (`seq`) in
//!   `<data-dir>/events.jsonl`. Every consumer (a plugin, or a main-side reader such as the local
//!   API's stream) reads facts after its acknowledged cursor, so a restart replays what it had
//!   not acknowledged: delivery is exactly once per consumer while the process lives, and at
//!   least once across restarts, which idempotent handlers absorb.
//! - **Filters** come from manifests (`events: [{event, when}]`). The kernel evaluates them
//!   against a fact's context keys before waking a plugin, so a plugin is activated only for
//!   facts it asked for (on-demand activation, K3).
//! - **Live events** are transient UI and process signals (a window's context, a proxy list).
//!   They are never journaled and never wake a plugin; a live event may not use a fact's name.
use key_plugin_api::{EventSubscription, When};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::{BTreeMap, VecDeque};
use std::fs::{File, OpenOptions};
use std::io::{BufWriter, Write};
use std::path::PathBuf;

/// Facts kept in memory for replay; older ones are only on disk until rotation.
pub const RING: usize = 4096;
/// The most facts one read returns.
pub const MAX_READ: usize = 1024;

/// Fact families the kernel journals. A plugin's own facts are `<pluginId>.<name>`.
pub const FACTS: &[&str] = &[
    // The library and its parts (store journal, host commands).
    "library.changed",
    "library.sources.changed",
    "library.source.added",
    "source.metadataChanged",
    "property.definitionsChanged",
    "note.changed",
    "links.changed",
    "annotation.changed",
    "database.changed",
    "review.changed",
    "history.changed",
    "action.changed",
    // key-plugin-api's EVENTS (item.*, file.*, …) are facts too.
    "plugin.stateChanged",
];

/// Whether `name` is a fact: listed here, in key-plugin-api's `EVENTS`, or a plugin's own.
pub fn is_fact(name: &str, plugin_ids: &dyn Fn(&str) -> bool) -> bool {
    FACTS.contains(&name) || key_plugin_api::EVENTS.contains(&name) || plugin_ids(name)
}

/// `pattern` names an event, or a family with a trailing `.*`.
pub fn event_matches(pattern: &str, name: &str) -> bool {
    match pattern.strip_suffix(".*") {
        Some(family) => name.len() > family.len() && name.starts_with(family) && name.as_bytes()[family.len()] == b'.',
        None => pattern == name || pattern == "*",
    }
}

/// One committed fact.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Fact {
    /// The cursor: strictly increasing across restarts.
    pub seq: u64,
    /// Milliseconds since the Unix epoch.
    pub at: u64,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workspace_id: Option<String>,
    /// The keys filters see (`item.kind`, `noteId`, …), flat.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub context: BTreeMap<String, Value>,
    /// What the fact's readers receive (the renderer's payload for UI notifications).
    #[serde(default, skip_serializing_if = "Value::is_null")]
    pub data: Value,
    /// Who published it: `kernel`, `main`, `host`, or `plugin:<id>`.
    pub source: String,
}

/// A fact before the journal numbers it.
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    pub name: String,
    #[serde(default)]
    pub workspace_id: Option<String>,
    #[serde(default)]
    pub context: BTreeMap<String, Value>,
    #[serde(default)]
    pub data: Value,
}

impl Draft {
    pub fn new(name: &str, workspace_id: Option<&str>, data: Value) -> Self {
        Draft { name: name.into(), workspace_id: workspace_id.map(Into::into), context: BTreeMap::new(), data }
    }
}

/// The context a filter is evaluated against: the fact's own keys, its top-level data keys
/// that hold plain values, `event` and `workspaceId`.
pub fn filter_context(fact: &Fact) -> BTreeMap<String, Value> {
    let mut cx = BTreeMap::new();
    if let Value::Object(map) = &fact.data {
        for (k, v) in map {
            if !v.is_object() && !v.is_array() {
                cx.insert(k.clone(), v.clone());
            }
        }
    }
    cx.extend(fact.context.clone());
    cx.insert("event".into(), Value::String(fact.name.clone()));
    if let Some(w) = &fact.workspace_id {
        cx.insert("workspaceId".into(), Value::String(w.clone()));
    }
    cx
}

/// A consumer's declared interest: a manifest's subscriptions, or a main-side reader's.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Filter {
    pub event: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub when: Option<When>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub batch_ms: Option<u32>,
}

impl From<&EventSubscription> for Filter {
    fn from(s: &EventSubscription) -> Self {
        Filter { event: s.event.clone(), when: s.when.clone(), batch_ms: s.batch_ms }
    }
}

impl Filter {
    /// Whether this filter takes the fact. A when-condition that fails to parse never matches.
    pub fn matches(&self, fact: &Fact) -> bool {
        event_matches(&self.event, &fact.name) && self.when.as_ref().is_none_or(|w| w.eval(&filter_context(fact)).unwrap_or(false))
    }
}

#[derive(Clone, Debug, Default)]
struct Consumer {
    filters: Vec<Filter>,
    /// The last cursor the consumer acknowledged (persisted).
    acked: u64,
    /// The last cursor handed out in this process, not yet acknowledged.
    delivered: u64,
    /// When the consumer was last woken (batching).
    woken_at: u64,
    /// A plugin's subscriptions (woken by the kernel) rather than a reader that polls.
    plugin: bool,
}

/// One read: the matching facts and the cursor to acknowledge (the last fact scanned, so
/// facts the filters skipped are passed too).
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Batch {
    pub events: Vec<Fact>,
    pub cursor: u64,
    /// More facts wait after `cursor`.
    pub more: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplayExpired {
    pub oldest: u64,
}

/// The bus: the fact journal, consumers with their cursors, live-event validation.
pub struct Bus {
    path: Option<PathBuf>,
    cursors_path: Option<PathBuf>,
    writer: Option<BufWriter<File>>,
    written: u64,
    limit: u64,
    seq: u64,
    ring: VecDeque<Fact>,
    consumers: BTreeMap<String, Consumer>,
}

impl Bus {
    /// A bus without files (tests, or an unwritable data folder).
    pub fn memory() -> Self {
        Bus { path: None, cursors_path: None, writer: None, written: 0, limit: 0, seq: 0, ring: VecDeque::new(), consumers: BTreeMap::new() }
    }

    /// The journal under `dir` (`events.jsonl`, rotated at `limit` bytes with one previous
    /// file kept) and the consumers' cursors (`event-cursors.json`).
    pub fn open(dir: PathBuf, limit: u64) -> std::io::Result<Self> {
        std::fs::create_dir_all(&dir)?;
        let path = dir.join("events.jsonl");
        let mut bus = Bus::memory();
        for file in [path.with_extension("jsonl.1"), path.clone()] {
            if let Ok(text) = std::fs::read_to_string(&file) {
                for line in text.lines() {
                    if let Ok(fact) = serde_json::from_str::<Fact>(line)
                        && fact.seq > bus.seq
                    {
                        bus.seq = fact.seq;
                        bus.ring.push_back(fact);
                        if bus.ring.len() > RING {
                            bus.ring.pop_front();
                        }
                    }
                }
            }
        }
        let cursors_path = dir.join("event-cursors.json");
        let saved: BTreeMap<String, u64> = std::fs::read_to_string(&cursors_path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
        for (id, acked) in saved {
            let acked = acked.min(bus.seq);
            bus.consumers.insert(id, Consumer { acked, delivered: acked, ..Consumer::default() });
        }
        let file = OpenOptions::new().create(true).append(true).open(&path)?;
        bus.written = file.metadata()?.len();
        bus.writer = Some(BufWriter::new(file));
        bus.path = Some(path);
        bus.cursors_path = Some(cursors_path);
        bus.limit = limit;
        Ok(bus)
    }

    pub fn last_seq(&self) -> u64 {
        self.seq
    }

    /// The oldest cursor a reader can still resume after.
    pub fn oldest(&self) -> u64 {
        self.ring.front().map_or(self.seq, |f| f.seq - 1)
    }

    /// Journals a fact and returns it numbered, with the plugins whose filters take it (to wake).
    pub fn append(&mut self, draft: Draft, source: &str) -> (Fact, Vec<String>) {
        self.seq += 1;
        let fact = Fact {
            seq: self.seq,
            at: crate::now_ms(),
            name: draft.name,
            workspace_id: draft.workspace_id.filter(|w| !w.is_empty()),
            context: draft.context,
            data: draft.data,
            source: source.into(),
        };
        if let Some(writer) = self.writer.as_mut()
            && let Ok(line) = serde_json::to_string(&fact)
        {
            if writeln!(writer, "{line}").is_ok() {
                self.written += line.len() as u64 + 1;
            }
            if self.limit > 0 && self.written > self.limit {
                self.rotate();
            }
        }
        self.ring.push_back(fact.clone());
        if self.ring.len() > RING {
            self.ring.pop_front();
        }
        let wake = self.consumers.iter().filter(|(_, c)| c.plugin && c.filters.iter().any(|f| f.matches(&fact))).map(|(id, _)| id.clone()).collect();
        (fact, wake)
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

    /// Declares a consumer's filters (replacing earlier ones). A new consumer starts at the
    /// current end unless `from` names an earlier cursor; a known one keeps its cursor.
    pub fn subscribe(&mut self, consumer: &str, filters: Vec<Filter>, plugin: bool, from: Option<u64>) {
        let seq = self.seq;
        let entry = self.consumers.entry(consumer.into()).or_insert_with(|| {
            let start = from.unwrap_or(seq).min(seq);
            Consumer { acked: start, delivered: start, ..Consumer::default() }
        });
        entry.filters = filters;
        entry.plugin = plugin;
        self.save_cursors();
    }

    /// Removes a consumer's filters (a plugin turned off). Its cursor is kept, so turning it
    /// on again resumes where it stopped.
    pub fn unsubscribe(&mut self, consumer: &str) {
        if let Some(c) = self.consumers.get_mut(consumer) {
            c.filters.clear();
            c.plugin = false;
            c.delivered = c.acked;
        }
    }

    pub fn filters(&self, consumer: &str) -> Vec<Filter> {
        self.consumers.get(consumer).map(|c| c.filters.clone()).unwrap_or_default()
    }

    /// Every consumer with filters, and its filters.
    pub fn subscriptions(&self) -> Vec<(String, Vec<Filter>, u64)> {
        self.consumers.iter().filter(|(_, c)| !c.filters.is_empty()).map(|(id, c)| (id.clone(), c.filters.clone(), c.acked)).collect()
    }

    pub fn cursor(&self, consumer: &str) -> Option<u64> {
        self.consumers.get(consumer).map(|c| c.acked)
    }

    /// Whether a plugin may be woken now for its subscription's batch window.
    pub fn should_wake(&mut self, consumer: &str, now: u64) -> bool {
        let Some(c) = self.consumers.get_mut(consumer) else { return false };
        let window = c.filters.iter().filter_map(|f| f.batch_ms).min().unwrap_or(0) as u64;
        if window > 0 && c.woken_at > 0 && now < c.woken_at + window {
            return false;
        }
        c.woken_at = now;
        true
    }

    /// The next facts for a consumer after what it has been handed (or, with `redeliver`,
    /// after what it acknowledged), filtered by its filters. Each fact is handed out once per
    /// process unless redelivered.
    pub fn read(&mut self, consumer: &str, limit: usize, redeliver: bool) -> Result<Batch, ReplayExpired> {
        let oldest = self.oldest();
        let Some(c) = self.consumers.get_mut(consumer) else {
            return Ok(Batch { events: Vec::new(), cursor: self.seq, more: false });
        };
        if redeliver {
            c.delivered = c.acked;
        }
        let after = c.delivered;
        if after < oldest {
            return Err(ReplayExpired { oldest });
        }
        let limit = limit.clamp(1, MAX_READ);
        let mut events = Vec::new();
        let mut cursor = after;
        for fact in self.ring.iter().filter(|f| f.seq > after) {
            if events.len() == limit {
                break;
            }
            cursor = fact.seq;
            if c.filters.is_empty() || c.filters.iter().any(|f| f.matches(fact)) {
                events.push(fact.clone());
            }
        }
        c.delivered = cursor;
        Ok(Batch { events, cursor, more: cursor < self.seq })
    }

    /// Facts after `after` that `filters` take, without a consumer (a stream resuming from a
    /// cursor it holds itself).
    pub fn replay(&self, after: u64, filters: &[Filter], limit: usize) -> Result<Batch, ReplayExpired> {
        if after < self.oldest() {
            return Err(ReplayExpired { oldest: self.oldest() });
        }
        let limit = limit.clamp(1, MAX_READ);
        let mut events = Vec::new();
        let mut cursor = after;
        for fact in self.ring.iter().filter(|f| f.seq > after) {
            if events.len() == limit {
                break;
            }
            cursor = fact.seq;
            if filters.is_empty() || filters.iter().any(|f| f.matches(fact)) {
                events.push(fact.clone());
            }
        }
        Ok(Batch { events, cursor, more: cursor < self.seq })
    }

    /// Acknowledges everything up to `cursor`. Idempotent; a cursor never moves back.
    pub fn ack(&mut self, consumer: &str, cursor: u64) -> Result<u64, String> {
        let seq = self.seq;
        let c = self.consumers.get_mut(consumer).ok_or_else(|| format!("No event consumer {consumer}"))?;
        if cursor > seq {
            return Err(format!("Cursor {cursor} is past the last event {seq}"));
        }
        if cursor > c.acked {
            c.acked = cursor;
            c.delivered = c.delivered.max(cursor);
            self.save_cursors();
        }
        Ok(self.consumers[consumer].acked)
    }

    fn save_cursors(&self) {
        let Some(path) = &self.cursors_path else { return };
        let cursors: BTreeMap<&String, u64> = self.consumers.iter().map(|(id, c)| (id, c.acked)).collect();
        let tmp = path.with_extension("tmp");
        if let Ok(text) = serde_json::to_string(&cursors)
            && std::fs::write(&tmp, text).is_ok()
        {
            let _ = std::fs::rename(&tmp, path);
        }
    }
}

/// Checks a live event's name: dotted, and not a fact's name (facts are journaled, live
/// events never are).
pub fn check_live(name: &str, is_fact: bool) -> Result<(), String> {
    if name.is_empty() || name.len() > 128 || !name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_')) {
        return Err(format!("{name:?} is not an event name"));
    }
    if is_fact {
        return Err(format!("{name} is a fact; publish it to the journal"));
    }
    Ok(())
}

/// Flattens a JSON object's plain top-level values into a filter context.
pub fn context_of(data: &Value) -> BTreeMap<String, Value> {
    let mut cx = BTreeMap::new();
    if let Value::Object(map) = data {
        for (k, v) in map {
            if !v.is_object() && !v.is_array() && !v.is_null() {
                cx.insert(k.clone(), v.clone());
            }
        }
    }
    cx
}

/// An empty JSON object.
pub fn object() -> Value {
    Value::Object(Map::new())
}
