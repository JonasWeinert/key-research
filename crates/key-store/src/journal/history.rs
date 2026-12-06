// History v2 (the journal's retention and identity): every entry has a stable id, a hybrid
// logical clock and the device that made it; `journal_sources` finds a source's entries;
// the history settings keep entries a year (at most 1 GB) and compact them after 30 days;
// pinned checkpoints are never compacted or dropped; undone entries stay after a new
// operation and can be re-applied, and any entry can be reverted as a new one.
use super::{
    Change, ENTRY_COLUMNS, JournalEntry, Move, PairChange, Payload, RowChange, apply_entry, capture, read_entry, record, restore, trash_created,
};
use crate::{Result, Store, e, now_ms};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json};

/// The kind of a checkpoint entry: changes nothing, pinned, skipped by undo and redo.
pub(super) const CHECKPOINT: &str = "checkpoint";
/// The settings are applied every this many entries (and when they change).
pub(super) const RETAIN_EVERY: i64 = 64;
const SETTINGS_KEY: &str = "historySettings";
const DEVICE_KEY: &str = "historyDevice";
const DAY_MS: i64 = 24 * 60 * 60 * 1000;

/// How long the history is kept.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct HistorySettings {
    /// Days an entry is kept; `None`: forever.
    pub keep_days: Option<u32>,
    /// The most the history may take, in bytes; `None`: no limit.
    pub max_bytes: Option<u64>,
    /// Entries older than this many days are compacted: one person's (or agent's) plain edits
    /// of a day become one entry, and undone entries off the redo stack go.
    pub compact_after_days: u32,
}

impl Default for HistorySettings {
    fn default() -> Self {
        HistorySettings { keep_days: Some(365), max_bytes: Some(1 << 30), compact_after_days: 30 }
    }
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryStats {
    pub entries: i64,
    pub pinned: i64,
    pub bytes: i64,
    pub oldest: Option<i64>,
}

/// A value that changed since the entry being reverted wrote it.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Conflict {
    pub id: String,
    pub field: String,
    pub expected: Json,
    pub current: Json,
}

/// What `revert_entry` did: the new entry, or (without `force`) only the conflicts.
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reverted {
    pub entry: Option<JournalEntry>,
    pub conflicts: Vec<Conflict>,
}

pub(super) struct Stamp {
    pub id: String,
    pub hlc: String,
    pub device: String,
}

fn settings(db: &Connection) -> Result<HistorySettings> {
    let stored: Option<String> = db.query_row("SELECT value FROM meta WHERE key = ?", [SETTINGS_KEY], |r| r.get(0)).optional().map_err(e)?;
    Ok(stored.and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default())
}

fn set_meta(db: &Connection, key: &str, value: &str) -> Result<()> {
    db.execute("INSERT INTO meta(key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value", params![key, value]).map_err(e)?;
    Ok(())
}

/// The id, clock and device of a new entry. The clock is the later of now and the latest
/// entry's, with a counter for entries in the same millisecond (or a clock set back).
pub(super) fn stamp(db: &Connection, now: i64) -> Result<Stamp> {
    let device = match db.query_row("SELECT value FROM meta WHERE key = ?", [DEVICE_KEY], |r| r.get::<_, String>(0)).optional().map_err(e)? {
        Some(device) => device,
        None => {
            let device = crate::new_id();
            set_meta(db, DEVICE_KEY, &device)?;
            device
        }
    };
    let last: Option<String> = db.query_row("SELECT max(hlc) FROM journal", [], |r| r.get(0)).map_err(e)?;
    let (ms, counter) = last.as_deref().and_then(parse_hlc).map_or((now, 0), |(ms, counter)| if now > ms { (now, 0) } else { (ms, counter + 1) });
    Ok(Stamp { id: crate::new_id(), hlc: format!("{ms:015}-{counter:05}"), device })
}

fn parse_hlc(hlc: &str) -> Option<(i64, i64)> {
    let (ms, counter) = hlc.split_once('-')?;
    Some((ms.parse().ok()?, counter.parse().ok()?))
}

pub(super) fn index_sources<'a>(db: &Connection, seq: i64, ids: impl Iterator<Item = &'a String>) -> Result<()> {
    let mut statement = db.prepare_cached("INSERT OR IGNORE INTO journal_sources(source_id, seq) VALUES (?1, ?2)").map_err(e)?;
    for id in ids {
        statement.execute(params![id, seq]).map_err(e)?;
    }
    Ok(())
}

/// Applies the history settings: drops entries past the keep time, compacts old ones, and
/// drops the oldest while the history is over its size. Pinned entries always stay.
pub(super) fn retain(db: &Connection, now: i64) -> Result<()> {
    let settings = settings(db)?;
    if let Some(days) = settings.keep_days {
        db.execute("DELETE FROM journal WHERE pinned = 0 AND created_at < ?1", [now - i64::from(days) * DAY_MS]).map_err(e)?;
    }
    compact(db, now - i64::from(settings.compact_after_days) * DAY_MS)?;
    if let Some(max) = settings.max_bytes {
        let total: i64 = db.query_row("SELECT coalesce(sum(length(payload)), 0) FROM journal", [], |r| r.get(0)).map_err(e)?;
        let mut excess = total - i64::try_from(max).unwrap_or(i64::MAX);
        if excess > 0 {
            let mut cutoff = None;
            let mut statement = db.prepare("SELECT seq, length(payload) FROM journal WHERE pinned = 0 ORDER BY seq").map_err(e)?;
            let mut rows = statement.query([]).map_err(e)?;
            while let Some(row) = rows.next().map_err(e)? {
                cutoff = Some(row.get::<_, i64>(0).map_err(e)?);
                excess -= row.get::<_, i64>(1).map_err(e)?;
                if excess <= 0 {
                    break;
                }
            }
            drop(rows);
            if let Some(cutoff) = cutoff {
                db.execute("DELETE FROM journal WHERE pinned = 0 AND seq <= ?1", [cutoff]).map_err(e)?;
            }
        }
    }
    Ok(())
}

/// Compacts the entries made before `before`: undone entries off the redo stack go; runs of
/// one actor's plain field edits on the same day become one entry (each field's earliest
/// "before" and latest "after", so undoing it puts the day back). Pinned entries, checkpoints
/// and entries that moved rows, linked pairs, added sources or renamed files stay as they are
/// and end a run.
fn compact(db: &Connection, before: i64) -> Result<()> {
    db.execute("DELETE FROM journal WHERE dropped = 1 AND pinned = 0 AND created_at < ?1", [before]).map_err(e)?;
    struct Old {
        seq: i64,
        kind: String,
        label: String,
        day: i64,
        actor: Option<String>,
        payload: Option<Payload>,
    }
    let old: Vec<Old> = {
        let mut statement = db.prepare("SELECT seq, kind, label, created_at, actor, payload, pinned, undone FROM journal WHERE created_at < ?1 ORDER BY seq").map_err(e)?;
        statement
            .query_map([before], |r| {
                let plain = !r.get::<_, bool>(6)? && !r.get::<_, bool>(7)?;
                let payload = plain
                    .then(|| serde_json::from_str::<Payload>(&r.get::<_, String>(5).unwrap_or_default()).ok())
                    .flatten()
                    .filter(|p| !p.changes.is_empty() && p.moves.is_empty() && p.pairs.is_empty() && p.rows.is_empty() && p.created.is_empty() && p.files.is_empty() && p.external.is_empty());
                Ok(Old { seq: r.get(0)?, kind: r.get(1)?, label: r.get(2)?, day: r.get::<_, i64>(3)? / DAY_MS, actor: r.get(4)?, payload })
            })
            .map_err(e)?
            .collect::<std::result::Result<_, _>>()
            .map_err(e)?
    };
    let mut run: Vec<&Old> = Vec::new();
    for entry in old.iter().chain(std::iter::once(&Old { seq: 0, kind: String::new(), label: String::new(), day: -1, actor: None, payload: None })) {
        let joins = entry.payload.is_some() && entry.kind != CHECKPOINT && run.first().is_none_or(|first| first.day == entry.day && first.actor == entry.actor);
        if joins {
            run.push(entry);
            continue;
        }
        fold(db, &run)?;
        run.clear();
        if entry.payload.is_some() && entry.kind != CHECKPOINT {
            run.push(entry);
        }
    }
    return Ok(());

    fn fold(db: &Connection, run: &[&Old]) -> Result<()> {
        if run.len() < 2 {
            return Ok(());
        }
        let mut changes: Vec<Change> = Vec::new();
        for change in run.iter().filter_map(|o| o.payload.as_ref()).flat_map(|p| &p.changes) {
            match changes.iter_mut().find(|c| c.id == change.id) {
                Some(merged) => {
                    for (key, value) in &change.before {
                        merged.before.entry(key.clone()).or_insert_with(|| value.clone());
                    }
                    merged.after.extend(change.after.clone());
                }
                None => changes.push(change.clone()),
            }
        }
        let first = run[0];
        let same = |f: fn(&Old) -> &str| run.iter().all(|o| f(o) == f(first));
        let label = if same(|o| o.label.as_str()) { first.label.clone() } else { format!("{} edits", run.len()) };
        let kind = if same(|o| o.kind.as_str()) { first.kind.clone() } else { "edit".to_string() };
        let ids: Vec<String> = changes.iter().map(|c| c.id.clone()).collect();
        let payload = Payload { changes, ..Default::default() };
        db.execute(
            "UPDATE journal SET kind = ?2, label = ?3, count = ?4, payload = ?5 WHERE seq = ?1",
            params![first.seq, kind, label, ids.len() as i64, serde_json::to_string(&payload).map_err(e)?],
        )
        .map_err(e)?;
        for other in &run[1..] {
            db.execute("DELETE FROM journal WHERE seq = ?1", [other.seq]).map_err(e)?;
        }
        index_sources(db, first.seq, ids.iter())
    }
}

/// `values` with only the keys `fields` names (all of them without `fields`).
fn only(values: &Map<String, Json>, fields: Option<&[String]>) -> Map<String, Json> {
    values.iter().filter(|(k, _)| fields.is_none_or(|f| f.iter().any(|x| x == *k))).map(|(k, v)| (k.clone(), v.clone())).collect()
}

impl Store {
    pub fn history_settings(&self) -> Result<HistorySettings> {
        settings(&*self.read()?)
    }

    /// Stores the settings and applies them at once.
    pub fn set_history_settings(&self, value: &HistorySettings) -> Result<HistorySettings> {
        let db = self.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        set_meta(&tx, SETTINGS_KEY, &serde_json::to_string(value).map_err(e)?)?;
        retain(&tx, now_ms())?;
        tx.commit().map_err(e)?;
        Ok(value.clone())
    }

    pub fn history_stats(&self) -> Result<HistoryStats> {
        self.read()?
            .query_row("SELECT count(*), count(*) FILTER (WHERE pinned = 1), coalesce(sum(length(payload)), 0), min(created_at) FROM journal", [], |r| {
                Ok(HistoryStats { entries: r.get(0)?, pinned: r.get(1)?, bytes: r.get(2)?, oldest: r.get(3)? })
            })
            .map_err(e)
    }

    /// Applies the history settings now (they are applied every few entries anyway).
    pub fn compact_history(&self) -> Result<()> {
        let db = self.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        retain(&tx, now_ms())?;
        tx.commit().map_err(e)
    }

    /// A pinned checkpoint: an entry that changes nothing and is never compacted or dropped
    /// (rules and automations make one before every bulk run).
    pub fn checkpoint(&self, label: &str) -> Result<JournalEntry> {
        let db = self.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let entry = record(&tx, CHECKPOINT, label, Payload::default())?;
        tx.commit().map_err(e)?;
        Ok(entry)
    }

    /// Pins an entry (kept through compaction and the settings) or unpins it.
    pub fn pin_entry(&self, seq: i64, pinned: bool) -> Result<bool> {
        Ok(self.db()?.execute("UPDATE journal SET pinned = ?2 WHERE seq = ?1", params![seq, pinned]).map_err(e)? > 0)
    }

    /// The entries that changed a source, newest first.
    pub fn source_history(&self, id: &str, limit: usize) -> Result<Vec<JournalEntry>> {
        let db = self.read()?;
        let mut statement = db
            .prepare(&format!("SELECT {ENTRY_COLUMNS} FROM journal WHERE seq IN (SELECT seq FROM journal_sources WHERE source_id = ?1) ORDER BY seq DESC LIMIT ?2"))
            .map_err(e)?;
        statement.query_map(params![id, limit as i64], read_entry).map_err(e)?.map(|r| r.map(|(e, _)| e)).collect::<std::result::Result<_, _>>().map_err(e)
    }

    /// Writes the reverse of an entry as a new one: a live entry's "before" values come back,
    /// an undone entry's "after" values are re-applied. With `fields`, only those fields of its
    /// sources. Values changed since the entry are conflicts: without `force` nothing is
    /// written and they come back to warn about.
    pub fn revert_entry(&self, seq: i64, fields: Option<&[String]>, force: bool) -> Result<Reverted> {
        let found = self.read()?.query_row(&format!("SELECT {ENTRY_COLUMNS} FROM journal WHERE seq = ?1"), [seq], read_entry).optional().map_err(e)?;
        let Some((entry, payload)) = found else { return Err("That history entry is gone".into()) };
        if entry.kind == CHECKPOINT {
            return Err("A checkpoint changed nothing to revert".into());
        }
        let payload: Payload = serde_json::from_str(&payload).map_err(e)?;
        let whole = fields.is_none();
        if whole && (!payload.external.is_empty() || !payload.files.is_empty()) {
            return Err("This entry renamed files or changed data outside the library: undo it instead".into());
        }
        let reapply = entry.undone;
        // Per source: the values to write and the values the entry left there.
        let changes: Vec<(String, Map<String, Json>, Map<String, Json>)> = payload
            .changes
            .iter()
            .map(|c| if reapply { (c.id.clone(), only(&c.after, fields), only(&c.before, fields)) } else { (c.id.clone(), only(&c.before, fields), only(&c.after, fields)) })
            .filter(|(_, target, _)| !target.is_empty())
            .collect();
        let mut conflicts = Vec::new();
        {
            let db = self.read()?;
            for (id, _, expected) in &changes {
                let current = capture(&db, id)?.unwrap_or_default();
                for (field, value) in expected.iter().filter(|(k, _)| *k != "editedFields") {
                    let now = current.get(field).cloned().unwrap_or(Json::Null);
                    if &now != value {
                        conflicts.push(Conflict { id: id.clone(), field: field.clone(), expected: value.clone(), current: now });
                    }
                }
            }
        }
        if !conflicts.is_empty() && !force {
            return Ok(Reverted { entry: None, conflicts });
        }
        let inner = if !whole {
            Payload::default()
        } else if reapply {
            Payload { rows: payload.rows.clone(), moves: payload.moves.clone(), pairs: payload.pairs.clone(), ..Default::default() }
        } else {
            Payload {
                rows: payload.rows.iter().rev().map(|r| RowChange { before: r.after.clone(), after: r.before.clone(), ..r.clone() }).collect(),
                moves: payload.moves.iter().rev().map(|m| Move { from: m.to.clone(), to: m.from.clone(), ..m.clone() }).collect(),
                pairs: payload.pairs.iter().rev().map(|p| PairChange { added: !p.added, ..p.clone() }).collect(),
                ..Default::default()
            }
        };
        let created: &[String] = if whole { &payload.created } else { &[] };
        let ids: Vec<String> = changes.iter().map(|(id, _, _)| id.clone()).chain(created.iter().cloned()).collect();
        if ids.is_empty() && inner.is_empty() {
            return Err("Nothing in that entry to revert".into());
        }
        let label = if reapply { format!("Re-apply: {}", entry.label) } else { format!("Revert: {}", entry.label) };
        let (_, written) = self.journaled("revert", &label, &ids, |tx, recorder| {
            apply_entry(tx, &inner, false)?;
            for (id, target, _) in &changes {
                restore(tx, id, target)?;
            }
            trash_created(tx, created, !reapply)?;
            recorder.rows.extend(inner.rows.iter().cloned());
            recorder.moves.extend(inner.moves.iter().cloned());
            recorder.pairs.extend(inner.pairs.iter().cloned());
            Ok(())
        })?;
        Ok(Reverted { entry: written, conflicts })
    }
}
