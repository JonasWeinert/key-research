//! The review engine's store over review v2's storage. The ported features read a review as
//! `derive::State` and write it as events, as they always did; here the state is projected from
//! the review's spec, records database and journal (bridge.rs), and new events are applied back
//! to them (records and screening into the records database, review-level state into the spec,
//! the rest into the journal). An in-memory SQLite holds the projected events and records so
//! the features' queries (record metadata, search, the audit page) run unchanged.
use super::bridge;
use super::derive::State;
use super::events::{Event, random_u64, uuid7};
use super::journal;
use super::model::*;
use crate::dbs::{Databases, StoreDatabases};
use crate::spec::{ReviewSpec, Specs};
use rusqlite::{Connection, params};
use serde_json::{Value as Json, json};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

pub type Result<T> = std::result::Result<T, String>;
pub(crate) fn e(error: impl std::fmt::Display) -> String {
    error.to_string()
}

/// Records are carried in chunks of this many per `records.add` event.
pub const CHUNK: usize = 500;

thread_local! {
    /// Tests of the round trip: every write is projected back from storage on this thread.
    pub static REPROJECT: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

pub struct Reviews {
    inner: Mutex<Inner>,
}

pub struct Inner {
    pub conn: Connection,
    pub device: String,
    dbs: Arc<dyn Databases>,
    /// Review id → (what the state was projected from, the state).
    states: HashMap<String, (String, State)>,
    /// A store this instance made for itself (tests), removed with it.
    owned: Option<PathBuf>,
}

impl Drop for Inner {
    fn drop(&mut self) {
        if let Some(dir) = self.owned.take() {
            let _ = std::fs::remove_dir_all(dir);
        }
    }
}

pub fn ensure_schema(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS review_events (
             seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL, review_id TEXT NOT NULL, at INTEGER NOT NULL,
             actor TEXT NOT NULL, device TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL, version TEXT NOT NULL DEFAULT '',
             record_id TEXT, payload TEXT NOT NULL DEFAULT '{}');
         CREATE INDEX IF NOT EXISTS review_events_order ON review_events(review_id, at, id);
         CREATE TABLE IF NOT EXISTS review_records (
             review_id TEXT NOT NULL, id TEXT NOT NULL, pos INTEGER NOT NULL, batch_id TEXT NOT NULL,
             title TEXT NOT NULL DEFAULT '', abstract TEXT NOT NULL DEFAULT '', authors TEXT NOT NULL DEFAULT '',
             year INTEGER, journal TEXT NOT NULL DEFAULT '', doi TEXT NOT NULL DEFAULT '', meta TEXT NOT NULL,
             PRIMARY KEY (review_id, id));
         CREATE INDEX IF NOT EXISTS review_records_pos ON review_records(review_id, pos);",
    )
    .map_err(e)
}

impl Reviews {
    /// Over a workspace's databases (the review plugin's).
    pub fn over(dbs: Arc<dyn Databases>) -> Result<Self> {
        let conn = Connection::open_in_memory().map_err(e)?;
        ensure_schema(&conn)?;
        Ok(Reviews { inner: Mutex::new(Inner { conn, device: "key".into(), dbs, states: HashMap::new(), owned: None }) })
    }

    /// Over a store in a folder of its own (tests and tools).
    pub fn in_memory() -> Result<Self> {
        let dir = std::env::temp_dir().join(format!("key-review-{}", uuid7()));
        let reviews = Self::open(&dir)?;
        reviews.lock().owned = Some(dir);
        Ok(reviews)
    }

    pub fn open(dir: &Path) -> Result<Self> {
        std::fs::create_dir_all(dir).map_err(e)?;
        let store = key_store::Store::open(dir).map_err(e)?;
        Self::over(Arc::new(StoreDatabases(store)))
    }

    pub fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|p| p.into_inner())
    }

    pub fn device(&self) -> String {
        self.lock().device.clone()
    }

    pub fn databases(&self) -> Arc<dyn Databases> {
        self.lock().dbs.clone()
    }

    /// Every review, newest activity first.
    pub fn list_reviews(&self) -> Result<Vec<Json>> {
        let ids: Vec<String> = {
            let inner = self.lock();
            Specs(inner.dbs.store()).list()?.into_iter().map(|s| s.id).collect()
        };
        let mut out = Vec::new();
        for id in ids {
            out.push(self.read(&id, |state, _| {
                let ta = state.stage_counts(Stage::Ta, "");
                let ft = state.stage_counts(Stage::Ft, "");
                Ok(json!({
                    "id": id, "name": state.info.name, "createdAt": state.info.created_at, "updatedAt": state.info.updated_at, "archived": state.info.archived,
                    "records": state.records.iter().filter(|r| state.active(r)).count(), "included": state.included().len(),
                    "taDone": ta["done"], "taEligible": ta["eligible"], "ftDone": ft["done"], "ftEligible": ft["eligible"],
                }))
            })?);
        }
        out.sort_by_key(|r| std::cmp::Reverse(r["updatedAt"].as_i64().unwrap_or(0)));
        Ok(out)
    }

    /// A new review (a spec and its records database) with the given protocol and one owner.
    pub fn create(&self, name: &str, owner_name: &str, protocol: Option<Protocol>) -> Result<(String, String)> {
        let name = name.trim();
        let protocol = protocol.unwrap_or_default();
        protocol.validate()?;
        let owner = format!("m{:08x}", random_u64() & 0xffff_ffff);
        let owner_name = if owner_name.trim().is_empty() { "Me" } else { owner_name.trim() };
        let initials: String = owner_name.split_whitespace().filter_map(|w| w.chars().next()).take(2).collect::<String>().to_uppercase();
        let inner = self.lock();
        let now = super::events::now_ms();
        let mut spec = ReviewSpec { id: format!("rv_{}", key_store::new_id()), title: if name.is_empty() { "Untitled review".into() } else { name.into() }, created_at: now, ..Default::default() };
        spec.team = vec![bridge::person(&Member { id: owner.clone(), name: owner_name.into(), roles: vec!["owner".into(), "reviewer".into()], initials })];
        spec.protocol = bridge::v2_protocol(&protocol, "systematic");
        spec.extra.created_by = owner.clone();
        spec.extra.versions = vec![json!({ "id": uuid7(), "number": 1, "at": now, "actor": owner, "note": "Created", "protocol": protocol })];
        crate::records::create(inner.dbs.as_ref(), &mut spec)?;
        Specs(inner.dbs.store()).save(&spec)?;
        Ok((spec.id, owner))
    }

    pub fn delete(&self, id: &str) -> Result<()> {
        let mut inner = self.lock();
        Specs(inner.dbs.store()).delete(id)?;
        journal::delete(inner.dbs.store(), id)?;
        inner.states.remove(id);
        Ok(())
    }

    /// Reads the review's state (projected afresh when its storage changed).
    pub fn read<R>(&self, id: &str, f: impl FnOnce(&State, &Connection) -> Result<R>) -> Result<R> {
        let mut inner = self.lock();
        inner.state(id)?;
        let Inner { conn, states, .. } = &*inner;
        f(&states[id].1, conn)
    }

    /// Builds events with `make` from the current state, then applies them to the review's
    /// storage.
    pub fn write<R>(&self, id: &str, make: impl FnOnce(&State, &Connection, &Builder) -> Result<(Vec<Event>, R)>) -> Result<R> {
        let mut inner = self.lock();
        inner.state(id)?;
        let builder = Builder { review: id.to_string(), device: inner.device.clone(), version: inner.states[id].1.version.clone() };
        let (events, out) = {
            let Inner { conn, states, .. } = &*inner;
            make(&states[id].1, conn, &builder)?
        };
        inner.append(id, events)?;
        Ok(out)
    }

    /// The review as events, in replay order.
    pub fn events(&self, id: &str) -> Result<Vec<Event>> {
        let mut inner = self.lock();
        inner.state(id)?;
        load_events(&inner.conn, id)
    }

    /// Adds events from elsewhere (another device, an exported review file): those not yet
    /// here by id. A review not here yet is made.
    pub fn merge(&self, events: Vec<Event>) -> Result<usize> {
        let mut by_review: std::collections::BTreeMap<String, Vec<Event>> = Default::default();
        for ev in events {
            ev.validate()?;
            by_review.entry(ev.review_id.clone()).or_default().push(ev);
        }
        let mut added = 0;
        for (id, incoming) in by_review {
            let mut inner = self.lock();
            let exists = Specs(inner.dbs.store()).get(&id).is_ok();
            if !exists {
                let state = State::replay(&id, incoming.iter());
                let mut spec = ReviewSpec { id: id.clone(), title: state.info.name.clone(), created_at: state.info.created_at, ..Default::default() };
                spec.extra.created_by = state.info.created_by.clone();
                crate::records::create(inner.dbs.as_ref(), &mut spec)?;
                Specs(inner.dbs.store()).save(&spec)?;
                added += incoming.len();
                inner.apply_all(&id, &state, &incoming)?;
                journal::write(inner.dbs.store(), &id, &[], &incoming.iter().map(|e| e.id.clone()).collect::<Vec<_>>())?;
                inner.states.remove(&id);
                continue;
            }
            inner.state(&id)?;
            let mut have: std::collections::HashSet<String> = load_events(&inner.conn, &id)?.into_iter().map(|e| e.id).collect();
            have.extend(journal::absorbed(inner.dbs.store(), &id)?);
            let fresh: Vec<Event> = incoming.into_iter().filter(|e| !have.contains(&e.id)).collect();
            if fresh.is_empty() {
                continue;
            }
            added += fresh.len();
            let mut all = load_events(&inner.conn, &id)?;
            all.extend(fresh.iter().cloned());
            let state = State::replay(&id, all.iter());
            inner.apply_all(&id, &state, &fresh)?;
            journal::write(inner.dbs.store(), &id, &[], &fresh.iter().map(|e| e.id.clone()).collect::<Vec<_>>())?;
            inner.states.remove(&id);
        }
        Ok(added)
    }

    /// The metadata of some records.
    pub fn metas(&self, review: &str, ids: &[String]) -> Result<HashMap<String, RecordMeta>> {
        let mut inner = self.lock();
        inner.state(review)?;
        metas(&inner.conn, review, ids)
    }
}

/// Makes events for one review with its device and current protocol version.
pub struct Builder {
    pub review: String,
    pub device: String,
    pub version: String,
}

impl Builder {
    pub fn event(&self, kind: &str, actor: &str, record: Option<&str>, payload: Json) -> Event {
        Event::new(&self.review, kind, actor, &self.device, &self.version, record, payload)
    }
}

impl Inner {
    fn stamp(&self, id: &str) -> Result<(String, ReviewSpec)> {
        let store = self.dbs.store();
        let spec = Specs(store).get(id).map_err(|_| "This review no longer exists".to_string())?;
        let revision = |db: &str| store.database(db).ok().flatten().map(|d| d.revision).unwrap_or(-1);
        let (_, journal) = journal::read(store, id)?;
        let mut stamp = serde_json::to_string(&spec).map_err(e)?;
        stamp.push_str(&format!("|{}|{journal}", revision(&spec.databases.records)));
        for db in spec.databases.extraction.iter().chain(spec.databases.rob.values()).chain(std::iter::once(&spec.databases.grade)).filter(|d| !d.is_empty()) {
            stamp.push_str(&format!("|{}", revision(db)));
        }
        Ok((stamp, spec))
    }

    /// The review's state, projected when its storage changed since.
    pub fn state(&mut self, id: &str) -> Result<&State> {
        let (stamp, spec) = self.stamp(id)?;
        if self.states.get(id).is_none_or(|(s, _)| *s != stamp) {
            let store = self.dbs.store();
            let rows = self.dbs.rows(&spec.databases.records)?;
            let history = store.database_cell_history(&spec.databases.records, None, None)?;
            let (journal, _) = journal::read(store, id)?;
            let mut events = bridge::project(&spec, &rows, &history, &journal);
            if !spec.databases.grade.is_empty() {
                let version = events.iter().rev().find(|e| e.kind == "protocol.set").map(|e| e.version.clone()).unwrap_or_default();
                let grade_rows = self.dbs.rows(&spec.databases.grade)?;
                let grade_history = store.database_cell_history(&spec.databases.grade, None, None)?;
                events.extend(super::grade_db::project(id, &grade_rows, &grade_history, &version));
            }
            // Extraction answers and the assessor model's risk of bias (form_db.rs, rob_db.rs).
            events.extend(super::rob_db::project_spec(&spec));
            events.extend(super::rob_db::project_plans(id, &history));
            events.extend(bridge::project_record_logs(id, &history));
            let mut held = Vec::new();
            for (form, db) in &spec.databases.forms {
                let h = store.database_cell_history(db, None, None)?;
                events.extend(super::form_db::project(id, &h));
                held.push((true, form.clone(), db.clone(), h));
            }
            for (key, db) in &spec.databases.rob {
                let h = store.database_cell_history(db, None, None)?;
                let mine = super::rob_db::project(id, &h);
                if !mine.is_empty() || crate::rob::classic::classic(&spec, key).is_some() {
                    events.extend(mine);
                    held.push((false, key.clone(), db.clone(), h));
                }
            }
            let mut seen = std::collections::HashSet::new();
            events.retain(|e| seen.insert(e.id.clone()));
            let mut state = State::replay(id, events.iter());
            // Typed cells changed in the databases themselves read as agreed answers.
            let mut edits = Vec::new();
            for (form, key, db, h) in &held {
                let schema = self.dbs.schema(db)?;
                let rows = self.dbs.rows(db)?;
                edits.extend(if *form { super::form_db::edits(&state, key, &schema, &rows, h) } else { super::rob_db::edits(&state, key, &schema, &rows, h) });
            }
            edits.retain(|e| seen.insert(e.id.clone()));
            if !edits.is_empty() {
                events.extend(edits);
                state = State::replay(id, events.iter());
            }
            self.load_rows(id, &events)?;
            self.states.insert(id.to_string(), (stamp, state));
        }
        Ok(&self.states[id].1)
    }

    /// The projected events and records, for the features' queries.
    fn load_rows(&self, id: &str, events: &[Event]) -> Result<()> {
        let tx = self.conn.unchecked_transaction().map_err(e)?;
        tx.execute("DELETE FROM review_events WHERE review_id = ?1", [id]).map_err(e)?;
        tx.execute("DELETE FROM review_records WHERE review_id = ?1", [id]).map_err(e)?;
        let mut pos = 0;
        {
            let mut insert = tx.prepare_cached("INSERT INTO review_events (id, review_id, at, actor, device, kind, version, record_id, payload) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)").map_err(e)?;
            for ev in events {
                insert.execute(params![ev.id, ev.review_id, ev.at, ev.actor, ev.device, ev.kind, ev.version, ev.record_id, ev.payload.to_string()]).map_err(e)?;
                if ev.kind == "records.add" {
                    insert_records(&tx, id, ev, &mut pos)?;
                }
            }
        }
        tx.commit().map_err(e)
    }

    pub fn append(&mut self, id: &str, events: Vec<Event>) -> Result<()> {
        if events.is_empty() {
            return Ok(());
        }
        for ev in &events {
            ev.validate()?;
        }
        let mut state = self.states.get(id).map(|(_, s)| s.clone()).ok_or("This review no longer exists")?;
        for ev in &events {
            state.apply(ev);
        }
        self.apply_all(id, &state, &events)
    }

    /// Writes a state reached by `events` to the review's storage, and keeps that state (the
    /// next read projects afresh only when something else changed the storage). Set
    /// `KEY_REVIEW_REPROJECT=1` to project after every write (tests of the round trip).
    fn apply_all(&mut self, id: &str, state: &State, events: &[Event]) -> Result<()> {
        let store = self.dbs.store().clone();
        let mut spec = Specs(&store).get(id)?;
        let journal = bridge::apply(self.dbs.as_ref(), &mut spec, state, events)?;
        Specs(&store).save(&spec)?;
        journal::append(&store, id, &journal)?;
        if std::env::var("KEY_REVIEW_REPROJECT").is_ok_and(|v| v == "1") || REPROJECT.with(|r| r.get()) || !self.states.contains_key(id) {
            self.states.remove(id);
            return Ok(());
        }
        self.append_rows(id, events)?;
        let (stamp, _) = self.stamp(id)?;
        self.states.insert(id.to_string(), (stamp, state.clone()));
        Ok(())
    }

    /// New events in the features' query tables (records added and edited with them).
    fn append_rows(&self, id: &str, events: &[Event]) -> Result<()> {
        let tx = self.conn.unchecked_transaction().map_err(e)?;
        {
            let mut insert = tx.prepare_cached("INSERT INTO review_events (id, review_id, at, actor, device, kind, version, record_id, payload) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)").map_err(e)?;
            let mut pos: i64 = tx.query_row("SELECT coalesce(max(pos) + 1, 0) FROM review_records WHERE review_id = ?1", [id], |r| r.get(0)).map_err(e)?;
            for ev in events {
                insert.execute(params![ev.id, ev.review_id, ev.at, ev.actor, ev.device, ev.kind, ev.version, ev.record_id, ev.payload.to_string()]).map_err(e)?;
                match ev.kind.as_str() {
                    "records.add" => insert_records(&tx, id, ev, &mut pos)?,
                    "record.edit" | "record.enrich" => edit_row(&tx, id, ev)?,
                    _ => {}
                }
            }
        }
        tx.commit().map_err(e)
    }
}

/// A record's corrected or filled-in metadata, written to its row.
fn edit_row(tx: &Connection, review: &str, ev: &Event) -> Result<()> {
    let (Some(record), Some(Json::Object(fields))) = (ev.record_id.as_deref(), ev.payload.get("fields")) else { return Ok(()) };
    let Some(mut meta) = metas(tx, review, &[record.to_string()])?.remove(record) else { return Ok(()) };
    super::records::apply_fields(&mut meta, fields);
    let json = serde_json::to_string(&meta).map_err(e)?;
    tx.execute(
        "UPDATE review_records SET title = ?3, abstract = ?4, authors = ?5, year = ?6, journal = ?7, doi = ?8, meta = ?9 WHERE review_id = ?1 AND id = ?2",
        params![review, record, meta.title, meta.abstract_text, meta.authors.join("; "), meta.year, meta.journal, meta.doi, json],
    )
    .map_err(e)?;
    Ok(())
}

fn row_event(r: &rusqlite::Row) -> rusqlite::Result<Event> {
    let payload: String = r.get(8)?;
    Ok(Event { id: r.get(0)?, review_id: r.get(1)?, at: r.get(2)?, actor: r.get(3)?, device: r.get(4)?, kind: r.get(5)?, version: r.get(6)?, record_id: r.get(7)?, payload: serde_json::from_str(&payload).unwrap_or(Json::Null) })
}

pub fn load_events(conn: &Connection, id: &str) -> Result<Vec<Event>> {
    let mut st = conn.prepare("SELECT id, review_id, at, actor, device, kind, version, record_id, payload FROM review_events WHERE review_id = ?1 ORDER BY at, id").map_err(e)?;
    let rows = st.query_map([id], row_event).map_err(e)?;
    rows.collect::<std::result::Result<_, _>>().map_err(e)
}

/// One page of the review's events, newest first (the audit trail).
pub fn events_page(conn: &Connection, id: &str, offset: usize, limit: usize, kinds: Option<&[String]>) -> Result<(Vec<Event>, usize)> {
    let filter = kinds.map(|k| serde_json::to_string(k).unwrap_or_default());
    let clause = if filter.is_some() { "AND kind IN (SELECT value FROM json_each(?2))" } else { "AND ?2 IS NULL" };
    let total: usize = conn.query_row(&format!("SELECT count(*) FROM review_events WHERE review_id = ?1 {clause}"), params![id, filter], |r| r.get::<_, i64>(0)).map_err(e)? as usize;
    let mut st = conn
        .prepare(&format!("SELECT id, review_id, at, actor, device, kind, version, record_id, payload FROM review_events WHERE review_id = ?1 {clause} ORDER BY at DESC, id DESC LIMIT ?3 OFFSET ?4"))
        .map_err(e)?;
    let rows = st.query_map(params![id, filter, limit as i64, offset as i64], row_event).map_err(e)?;
    Ok((rows.collect::<std::result::Result<_, _>>().map_err(e)?, total))
}

pub fn metas(conn: &Connection, review: &str, ids: &[String]) -> Result<HashMap<String, RecordMeta>> {
    let mut out = HashMap::new();
    for chunk in ids.chunks(900) {
        let list = serde_json::to_string(chunk).map_err(e)?;
        let mut st = conn.prepare_cached("SELECT id, meta FROM review_records WHERE review_id = ?1 AND id IN (SELECT value FROM json_each(?2))").map_err(e)?;
        let rows = st.query_map(params![review, list], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).map_err(e)?;
        for row in rows {
            let (id, meta) = row.map_err(e)?;
            if let Ok(m) = serde_json::from_str::<RecordMeta>(&meta) {
                out.insert(id, m);
            }
        }
    }
    Ok(out)
}

/// Every record's metadata, in import order.
pub fn all_metas(conn: &Connection, review: &str) -> Result<Vec<RecordMeta>> {
    let mut st = conn.prepare("SELECT meta FROM review_records WHERE review_id = ?1 ORDER BY pos").map_err(e)?;
    let rows = st.query_map([review], |r| r.get::<_, String>(0)).map_err(e)?;
    let mut out = Vec::new();
    for row in rows {
        if let Ok(m) = serde_json::from_str::<RecordMeta>(&row.map_err(e)?) {
            out.push(m);
        }
    }
    Ok(out)
}

/// Ids of records whose title, abstract, authors, journal or DOI contain every word of `text`.
pub fn search_ids(conn: &Connection, review: &str, text: &str) -> Result<std::collections::HashSet<String>> {
    let words: Vec<String> = text.split_whitespace().take(8).map(|w| format!("%{}%", w.replace('%', "").replace('_', ""))).collect();
    if words.is_empty() {
        return Ok(Default::default());
    }
    let mut sql = String::from("SELECT id FROM review_records WHERE review_id = ?1");
    for i in 0..words.len() {
        sql.push_str(&format!(" AND (title LIKE ?{n} OR abstract LIKE ?{n} OR authors LIKE ?{n} OR journal LIKE ?{n} OR doi LIKE ?{n})", n = i + 2));
    }
    let mut st = conn.prepare(&sql).map_err(e)?;
    let mut values: Vec<rusqlite::types::Value> = vec![review.to_string().into()];
    values.extend(words.into_iter().map(Into::into));
    let rows = st.query_map(rusqlite::params_from_iter(values), |r| r.get::<_, String>(0)).map_err(e)?;
    rows.collect::<std::result::Result<_, _>>().map_err(e)
}

fn insert_records(tx: &Connection, review: &str, ev: &Event, pos: &mut i64) -> Result<()> {
    let batch = ev.payload.get("batchId").and_then(Json::as_str).unwrap_or("");
    let Some(Json::Array(items)) = ev.payload.get("records") else { return Ok(()) };
    let mut st = tx
        .prepare_cached("INSERT OR IGNORE INTO review_records (review_id, id, pos, batch_id, title, abstract, authors, year, journal, doi, meta) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)")
        .map_err(e)?;
    for item in items {
        let Ok(m) = serde_json::from_value::<RecordMeta>(item.clone()) else { continue };
        if m.id.is_empty() {
            continue;
        }
        let n = st.execute(params![review, m.id, *pos, batch, m.title, m.abstract_text, m.authors.join("; "), m.year, m.journal, m.doi, item.to_string()]).map_err(e)?;
        if n > 0 {
            *pos += 1;
        }
    }
    Ok(())
}

#[allow(dead_code)]
fn unused(_: &Path) {}
