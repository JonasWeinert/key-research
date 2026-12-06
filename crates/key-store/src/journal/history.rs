// History v2 (the journal's retention and identity): every entry has a stable id, a hybrid
// logical clock and the device that made it; `journal_sources` finds a source's entries;
// the history settings keep entries a year (at most 1 GB) and compact them after 30 days;
// pinned checkpoints are never compacted or dropped; undone entries stay after a new
// operation and can be re-applied, and any entry can be reverted as a new one.
use super::{
    AGENT_KEEP_ENTRIES, Change, ENTRY_COLUMNS, FileRename, JournalEntry, JournalState, MAX_ENTRIES, Move, PairChange, Payload, RowChange, apply_entry, capture, diff,
    field_label, move_files, read_entry, record, restore, trash_created,
};
use crate::{Result, Store, e, now_ms};
use rusqlite::{Connection, OptionalExtension, params, types::Value};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json};
use std::collections::{BTreeSet, HashMap, HashSet};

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
                    .filter(|p| {
                        !p.changes.is_empty()
                            && p.moves.is_empty()
                            && p.pairs.is_empty()
                            && p.rows.is_empty()
                            && p.created.is_empty()
                            && p.files.is_empty()
                            && p.external.is_empty()
                            && p.undoes.is_empty()
                            && p.redoes.is_empty()
                    });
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
            Payload {
                rows: payload.rows.clone(),
                moves: payload.moves.clone(),
                pairs: payload.pairs.clone(),
                undoes: payload.undoes.clone(),
                redoes: payload.redoes.clone(),
                ..Default::default()
            }
        } else {
            let mut inverse = inverse(&payload);
            inverse.changes.clear();
            inverse.files.clear();
            inverse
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
            recorder.undoes.extend(inner.undoes.iter().copied());
            recorder.redoes.extend(inner.redoes.iter().copied());
            Ok(())
        })?;
        Ok(Reverted { entry: written, conflicts })
    }
}

/// The kind of a roll back's entry.
pub(super) const ROLLBACK: &str = "rollback";
/// The most changes one listed entry carries (`more_changes` counts the rest).
pub const MAX_CHANGES: usize = 30;
/// Values longer than this (as JSON) are shortened in a listed entry's changes.
const MAX_VALUE: usize = 200;
/// Bookkeeping columns of other tables' rows that a listed change leaves out.
const QUIET_COLUMNS: &[&str] = &["created_at", "updated_at", "modified_at", "indexed_at", "revision"];

/// One value an entry changed, as history lists show it: a source's field (`source_id`) or a
/// column of another table's row (`table`). Long values are shortened (`truncated`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FieldChange {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub table: Option<String>,
    /// The field: a source field's key (`properties.<name>` for a property), or a column.
    pub field: String,
    /// Its name as the inspector shows it.
    pub label: String,
    pub before: Json,
    pub after: Json,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub truncated: bool,
}

/// Which entries a history list reads: newest first, `limit` of them (capped as below), only
/// one source's (`source`) or else only one actor's (`actor`), and only those older than
/// `before` (the previous page's `next`).
#[derive(Clone, Debug, Default)]
pub struct HistoryQuery<'a> {
    pub limit: usize,
    pub actor: Option<&'a str>,
    pub source: Option<&'a str>,
    pub before: Option<i64>,
}

/// A page of the history: the next undo and redo, the entries with their changes, and the
/// cursor of the page after it (`None` at the end).
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryPage {
    #[serde(flatten)]
    pub state: JournalState,
    pub next: Option<i64>,
}

/// What `rollback` did: the one entry it wrote, or (without `force`) only the conflicts.
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RolledBack {
    pub entry: Option<JournalEntry>,
    pub conflicts: Vec<Conflict>,
    /// The entries rolled back, newest first.
    pub undone: Vec<i64>,
    /// Of those, the ones that also changed data outside the library (a linked review's
    /// events): that part stays, as with undoing such an entry on its own.
    pub outside: Vec<i64>,
}

/// The reverse of a payload: what undoing it writes, as an entry of its own.
pub(super) fn inverse(p: &Payload) -> Payload {
    Payload {
        changes: p.changes.iter().rev().map(|c| Change { id: c.id.clone(), before: c.after.clone(), after: c.before.clone() }).collect(),
        rows: p.rows.iter().rev().map(|r| RowChange { before: r.after.clone(), after: r.before.clone(), ..r.clone() }).collect(),
        moves: p.moves.iter().rev().map(|m| Move { from: m.to.clone(), to: m.from.clone(), ..m.clone() }).collect(),
        pairs: p.pairs.iter().rev().map(|x| PairChange { added: !x.added, ..x.clone() }).collect(),
        files: p.files.iter().rev().map(|f| FileRename { from: f.to.clone(), to: f.from.clone(), ..f.clone() }).collect(),
        undoes: p.redoes.clone(),
        redoes: p.undoes.clone(),
        ..Default::default()
    }
}

/// `value`, shortened to about `MAX_VALUE` characters of JSON, and whether it was.
fn shorten(value: &Json) -> (Json, bool) {
    if value.to_string().len() <= MAX_VALUE {
        return (value.clone(), false);
    }
    match value {
        Json::String(text) => (Json::String(text.chars().take(MAX_VALUE).collect()), true),
        Json::Array(items) => {
            let (mut out, mut size) = (Vec::new(), 2);
            for item in items {
                let (item, _) = shorten(item);
                let n = item.to_string().len() + 1;
                if size + n > MAX_VALUE && !out.is_empty() {
                    break;
                }
                size += n;
                out.push(item);
            }
            (Json::Array(out), true)
        }
        Json::Object(map) => {
            let (mut out, mut size) = (Map::new(), 2);
            for (key, item) in map {
                let (item, _) = shorten(item);
                let n = key.len() + item.to_string().len() + 4;
                if size + n > MAX_VALUE && !out.is_empty() {
                    break;
                }
                size += n;
                out.insert(key.clone(), item);
            }
            (Json::Object(out), true)
        }
        other => (other.clone(), false),
    }
}

fn field_change(source_id: Option<&str>, table: Option<&str>, field: String, label: String, before: &Json, after: &Json) -> FieldChange {
    let ((before, cut_before), (after, cut_after)) = (shorten(before), shorten(after));
    FieldChange { source_id: source_id.map(String::from), table: table.map(String::from), field, label, before, after, truncated: cut_before || cut_after }
}

/// Collection ids as their names (the id when the collection is gone).
fn collection_names(db: &Connection, ids: &Json) -> Result<Json> {
    let Some(ids) = ids.as_array() else { return Ok(ids.clone()) };
    let mut statement = db.prepare_cached("SELECT name FROM collections WHERE id = ?1").map_err(e)?;
    let mut names = Vec::new();
    for id in ids {
        let name: Option<String> = match id.as_str() {
            Some(id) => statement.query_row([id], |r| r.get(0)).optional().map_err(e)?,
            None => None,
        };
        names.push(name.map_or_else(|| id.clone(), Json::String));
    }
    Ok(Json::Array(names))
}

/// The values an entry changed, at most `MAX_CHANGES` of them, and how many more there are.
/// Sources' fields (each property on its own, collections by name, the Trash as yes or no;
/// the edited-by-hand marks left out) and the columns of other tables' rows it updated (added
/// and removed rows are said by the entry's label).
pub(super) fn entry_changes(db: &Connection, payload: &Payload) -> Result<(Vec<FieldChange>, usize)> {
    const NULL: Json = Json::Null;
    let mut out = Vec::new();
    for change in &payload.changes {
        let id = Some(change.id.as_str());
        let keys: BTreeSet<&String> = change.before.keys().chain(change.after.keys()).collect();
        for key in keys {
            let (before, after) = (change.before.get(key).unwrap_or(&NULL), change.after.get(key).unwrap_or(&NULL));
            match key.as_str() {
                "editedFields" => {}
                "properties" => {
                    let empty = Map::new();
                    let (b, a) = (before.as_object().unwrap_or(&empty), after.as_object().unwrap_or(&empty));
                    for name in b.keys().chain(a.keys()).collect::<BTreeSet<_>>() {
                        let (x, y) = (b.get(name).unwrap_or(&NULL), a.get(name).unwrap_or(&NULL));
                        if x != y {
                            out.push(field_change(id, None, format!("properties.{name}"), name.clone(), x, y));
                        }
                    }
                }
                "trashedAt" => out.push(field_change(id, None, key.clone(), "in the Trash".into(), &Json::Bool(!before.is_null()), &Json::Bool(!after.is_null()))),
                "collections" => out.push(field_change(id, None, key.clone(), "collections".into(), &collection_names(db, before)?, &collection_names(db, after)?)),
                _ => out.push(field_change(id, None, key.clone(), field_label(key), before, after)),
            }
        }
    }
    for row in &payload.rows {
        let (Some(before), Some(after)) = (&row.before, &row.after) else { continue };
        for column in before.keys().chain(after.keys()).collect::<BTreeSet<_>>() {
            let (x, y) = (before.get(column).unwrap_or(&NULL), after.get(column).unwrap_or(&NULL));
            if x != y && !QUIET_COLUMNS.contains(&column.as_str()) && !row.key.contains_key(column) {
                out.push(field_change(None, Some(&row.table), column.clone(), column.replace('_', " "), x, y));
            }
        }
    }
    let more = out.len().saturating_sub(MAX_CHANGES);
    out.truncate(MAX_CHANGES);
    Ok((out, more))
}

impl Store {
    /// A page of the history, newest first, each entry with the values it changed. At most
    /// `MAX_ENTRIES` a page (an actor's: `AGENT_KEEP_ENTRIES`); `next` reads the page after.
    pub fn history_page(&self, query: &HistoryQuery) -> Result<HistoryPage> {
        let mut state = self.journal_state(0)?;
        let cap = if query.source.is_none() && query.actor.is_some() { AGENT_KEEP_ENTRIES } else { MAX_ENTRIES };
        let limit = query.limit.min(cap as usize);
        let mut sql = format!("SELECT {ENTRY_COLUMNS} FROM journal WHERE seq < ?1");
        let mut values = vec![Value::Integer(query.before.unwrap_or(i64::MAX))];
        if let Some(source) = query.source {
            sql.push_str(" AND seq IN (SELECT seq FROM journal_sources WHERE source_id = ?2)");
            values.push(Value::Text(source.into()));
        } else if let Some(actor) = query.actor {
            sql.push_str(" AND actor = ?2");
            values.push(Value::Text(actor.into()));
        }
        sql.push_str(&format!(" ORDER BY seq DESC LIMIT {}", limit + 1));
        let db = self.read()?;
        let mut statement = db.prepare(&sql).map_err(e)?;
        let rows: Vec<(JournalEntry, String)> =
            statement.query_map(rusqlite::params_from_iter(values.iter()), read_entry).map_err(e)?.collect::<std::result::Result<_, _>>().map_err(e)?;
        let more = rows.len() > limit;
        let mut entries = Vec::with_capacity(rows.len().min(limit));
        for (mut entry, payload) in rows.into_iter().take(limit) {
            if let Ok(payload) = serde_json::from_str::<Payload>(&payload) {
                (entry.changes, entry.more_changes) = entry_changes(&db, &payload)?;
            }
            entries.push(entry);
        }
        let next = if more && limit > 0 { entries.last().map(|e| e.seq) } else { None };
        state.entries = entries;
        Ok(HistoryPage { state, next })
    }

    /// Rolls back to entry `seq`: every later entry still in effect (checkpoints aside) is
    /// undone as a whole, newest first; with `source`, only the later entries that changed
    /// that source (all their changes, other items' too). One transaction, journaled as one
    /// entry, so one Undo puts it all back, and the rolled-back entries show as undone until
    /// then. Values changed since the entries wrote them are conflicts: without `force`
    /// nothing is written and they come back to warn about.
    pub fn rollback(&self, seq: i64, source: Option<&str>, force: bool) -> Result<RolledBack> {
        let db = self.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let target: Option<String> = tx.query_row("SELECT label FROM journal WHERE seq = ?1", [seq], |r| r.get(0)).optional().map_err(e)?;
        let Some(target) = target else { return Err("That history entry is gone".into()) };
        let mut sql = format!("SELECT {ENTRY_COLUMNS} FROM journal WHERE seq > ?1 AND undone = 0 AND kind != '{CHECKPOINT}'");
        let mut values = vec![Value::Integer(seq)];
        if let Some(source) = source {
            sql.push_str(" AND seq IN (SELECT seq FROM journal_sources WHERE source_id = ?2)");
            values.push(Value::Text(source.into()));
        }
        sql.push_str(" ORDER BY seq DESC");
        let later: Vec<(JournalEntry, Payload)> = {
            let mut statement = tx.prepare(&sql).map_err(e)?;
            let rows = statement.query_map(rusqlite::params_from_iter(values.iter()), read_entry).map_err(e)?;
            let mut later = Vec::new();
            for row in rows {
                let (entry, payload) = row.map_err(e)?;
                later.push((entry, serde_json::from_str::<Payload>(&payload).map_err(e)?));
            }
            later
        };
        if later.is_empty() {
            return Err("No later changes to roll back".into());
        }
        // The value each field should have now: what the newest of the entries left there.
        let mut conflicts = Vec::new();
        let mut current: HashMap<String, Map<String, Json>> = HashMap::new();
        let mut seen = HashSet::new();
        for change in later.iter().flat_map(|(_, p)| &p.changes) {
            for (field, expected) in change.after.iter().filter(|(k, _)| *k != "editedFields") {
                if !seen.insert((change.id.clone(), field.clone())) {
                    continue;
                }
                if !current.contains_key(&change.id) {
                    current.insert(change.id.clone(), capture(&tx, &change.id)?.unwrap_or_default());
                }
                let now = current[&change.id].get(field).cloned().unwrap_or(Json::Null);
                if &now != expected {
                    conflicts.push(Conflict { id: change.id.clone(), field: field.clone(), expected: expected.clone(), current: now });
                }
            }
        }
        if !conflicts.is_empty() && !force {
            return Ok(RolledBack { conflicts, ..Default::default() });
        }
        // The sources it changes, as they are now.
        let mut order: Vec<String> = Vec::new();
        let mut before: HashMap<String, Map<String, Json>> = HashMap::new();
        for id in later.iter().flat_map(|(_, p)| p.changes.iter().map(|c| &c.id).chain(&p.created)) {
            if before.contains_key(id) {
                continue;
            }
            if let Some(state) = capture(&tx, id)? {
                order.push(id.clone());
                before.insert(id.clone(), state);
            }
        }
        let mut payload = Payload::default();
        let (mut undone, mut outside) = (Vec::new(), Vec::new());
        for (entry, p) in &later {
            apply_entry(&tx, p, true)?;
            tx.execute("UPDATE journal SET undone = 1, dropped = 1 WHERE seq = ?1", [entry.seq]).map_err(e)?;
            let reverse = inverse(p);
            // One row changed by several entries: from how it is now to how it was.
            for row in reverse.rows {
                match payload.rows.iter_mut().find(|r| r.table == row.table && r.key == row.key) {
                    Some(found) => found.after = row.after,
                    None => payload.rows.push(row),
                }
            }
            payload.moves.extend(reverse.moves);
            payload.pairs.extend(reverse.pairs);
            payload.files.extend(reverse.files);
            undone.push(entry.seq);
            if !p.external.is_empty() {
                outside.push(entry.seq);
            }
        }
        payload.rows.retain(|r| r.before != r.after);
        for id in &order {
            let after = capture(&tx, id)?.unwrap_or_default();
            let (b, a) = diff(&before[id], &after);
            if !b.is_empty() {
                payload.changes.push(Change { id: id.clone(), before: b, after: a });
            }
        }
        payload.undoes = undone.clone();
        // Files on disk last, put back if the transaction does not commit.
        let renames: Vec<(String, String)> = payload.files.iter().map(|f| (f.from.clone(), f.to.clone())).collect();
        move_files(&renames)?;
        let back = || {
            let back: Vec<(String, String)> = renames.iter().rev().map(|(f, t)| (t.clone(), f.clone())).collect();
            let _ = move_files(&back);
        };
        let entry = match record(&tx, ROLLBACK, &format!("Roll back to: {target}"), payload).and_then(|entry| tx.commit().map_err(e).map(|()| entry)) {
            Ok(entry) => entry,
            Err(error) => {
                back();
                return Err(error);
            }
        };
        Ok(RolledBack { entry: Some(entry), conflicts, undone, outside })
    }
}
