// The user-database engine (was the host's user_database.rs): the snapshot cache, view windows,
// formulas, rollups, auto-add and the orphan sweep. Workspace records (a database's identity in
// the library) come through `Records`; change events through `crate::events`.
use crate::{Records, WorkspaceRecord};
use key_store::{
    ItemRef, LinkEnd, Store,
    databases::{
        Column, DatabaseApplyResult, DatabaseOp, RowFormulaCache, RowFormulaPlan, RowFormulaPreview, Schema, SnapshotRow,
        SubjectFormulaFields, TableSnapshot, ViewSpec, ViewWindow,
    },
    find::PageRecord,
};
use std::{
    collections::HashMap,
    sync::{Arc, Condvar, Mutex},
    time::{Duration, Instant},
};

/// At most this many items join a relation cell through one "add all that match".
pub const LINK_MATCH_LIMIT: usize = 200;
/// What a relation without its own kinds links to (the link picker's `LINK_KINDS`).
const LINK_KINDS: [&str; 10] = ["source", "note", "record", "canvas", "file", "person", "venue", "topic", "tag", "collection"];
const SNAPSHOT_BUDGET: usize = 256 * 1024 * 1024;
const SNAPSHOT_IDLE: Duration = Duration::from_secs(5 * 60);
const SNAPSHOT_CHUNK: usize = 256;
struct CacheEntry {
    snapshot: TableSnapshot,
    last_used: Instant,
    order: u64,
    shown: bool,
    total: usize,
    loading: bool,
    failure: Option<String>,
    resolved_generation: Option<u64>,
    resolved_ready: bool,
    token: u64,
}
#[derive(Clone, Copy, Debug, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Residency {
    Shown,
    Warm,
    PutAway,
}
struct Cache {
    entries: HashMap<String, CacheEntry>,
    residency: HashMap<String, Residency>,
    discard_versions: HashMap<String, u64>,
    pending: std::collections::HashSet<String>,
    temporary_users: HashMap<String, usize>,
    evaluating_bytes: HashMap<String, usize>,
    budget: usize,
    sequence: u64,
    epoch: u64,
    active_sweeps: usize,
    repair_started: std::collections::HashSet<String>,
    #[cfg(test)]
    pause_loading: bool,
    #[cfg(test)]
    pause_initial: Option<String>,
    #[cfg(test)]
    pause_after_read: Option<String>,
    #[cfg(test)]
    read_paused: bool,
    #[cfg(test)]
    pause_evaluation: bool,
    #[cfg(test)]
    evaluation_paused: bool,
}
impl Cache {
    fn expire(&mut self, now: Instant) {
        self.entries.retain(|_, entry| {
            entry.shown || now.saturating_duration_since(entry.last_used) < SNAPSHOT_IDLE
        });
    }
    fn enforce_budget(&mut self, protected: Option<&str>) {
        let mut total: usize = self
            .entries
            .values()
            .map(|entry| entry.snapshot.estimated_size())
            .sum::<usize>()
            + self.evaluating_bytes.values().sum::<usize>();
        while total > self.budget {
            let candidate = self
                .entries
                .iter()
                .filter(|(id, entry)| !entry.shown && Some(id.as_str()) != protected)
                .min_by_key(|(_, entry)| entry.order)
                .map(|(id, _)| id.clone());
            let Some(id) = candidate else { break };
            if let Some(entry) = self.entries.remove(&id) {
                total = total.saturating_sub(entry.snapshot.estimated_size());
            }
        }
        if let Some(id) = protected {
            if let Some(entry) = self.entries.get(id) {
                if entry.snapshot.estimated_size() > self.budget {
                    eprintln!(
                        "Key database {id}: snapshot exceeds the {} byte budget",
                        self.budget
                    );
                }
            }
        }
    }
}
/// Serializes the two-file lifecycle operations and owns the host snapshot cache.
struct SharedCache {
    cache: Mutex<Cache>,
    lifecycle: Mutex<()>,
    changed: Condvar,
}
#[derive(Clone)]
pub struct Lifecycle(Arc<SharedCache>);
fn spawn_idle(f: impl FnOnce() + Send + 'static) -> std::io::Result<std::thread::JoinHandle<()>> {
    std::thread::Builder::new()
        .name("database-orphan-sweep".into())
        .spawn(move || {
            key_store::priority::set_thread_class(key_store::priority::Class::Idle);
            let _active = key_store::priority::begin(key_store::priority::Class::Idle);
            f();
        })
}
impl Default for Lifecycle {
    fn default() -> Self {
        let cache = Arc::new(SharedCache {
            cache: Mutex::new(Cache {
                entries: HashMap::new(),
                residency: HashMap::new(),
                discard_versions: HashMap::new(),
                pending: Default::default(),
                temporary_users: Default::default(),
                evaluating_bytes: Default::default(),
                budget: SNAPSHOT_BUDGET,
                sequence: 0,
                epoch: 0,
                active_sweeps: 0,
                repair_started: Default::default(),
                #[cfg(test)]
                pause_loading: false,
                #[cfg(test)]
                pause_initial: None,
                #[cfg(test)]
                pause_after_read: None,
                #[cfg(test)]
                read_paused: false,
                #[cfg(test)]
                pause_evaluation: false,
                #[cfg(test)]
                evaluation_paused: false,
            }),
            lifecycle: Mutex::new(()),
            changed: Condvar::new(),
        });
        let weak = Arc::downgrade(&cache);
        std::thread::Builder::new()
            .name("database-cache-expiry".into())
            .spawn(move || {
                loop {
                    std::thread::sleep(Duration::from_secs(30));
                    let Some(cache) = weak.upgrade() else { break };
                    if let Ok(mut entries) = cache.cache.lock() {
                        entries.expire(Instant::now());
                        cache.changed.notify_all();
                    }
                }
            })
            .expect("start database cache expiry");
        Self(cache)
    }
}
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Opened {
    pub schema: Schema,
    pub revision: i64,
    pub row_count: usize,
}

fn default_schema() -> Schema {
    Schema {
        columns: vec![Column {
            id: "title".into(),
            name: "Title".into(),
            kind: "title".into(),
            config: serde_json::json!({}),
        }],
        title_column: "title".into(),
        done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None,
        views: vec![
            serde_json::json!({"id":"all","name":"All","layout":"table","filter":null,"sorts":[],"group":null,"columns":[{"id":"title","width":240,"hidden":false,"pinned":false}]}),
        ],
    }
}

impl Lifecycle {
    pub fn cell_refs(&self, store: &Store, library: &dyn Records, database: &str, row: &str, column: &str, offset: usize, limit: usize) -> Result<serde_json::Value, String> {
        let _guard = self.0.lifecycle.lock().map_err(|_| "Database lifecycle lock poisoned")?;
        Self::ensure_schema(store, library, database)?;
        let page = store.database_cell_refs(database, row, column, offset, limit)?;
        let ends = resolve(store, library, &page.refs)?;
        Ok(serde_json::json!({"refs":page.refs,"resolvedRefs":ends,"total":page.total}))
    }
    /// Query another table for a picker without keeping its snapshot after the last
    /// temporary request, unless a pane has made that table shown or warm meanwhile.
    pub fn suggestions(
        &self, store: &Store, library: &dyn Records, id: &str, search: &str,
    ) -> Result<serde_json::Value, String> {
        let (title_column, window) = self.temporary_window(store, library, id, search, 30)?;
        Ok(serde_json::json!({"titleColumn":title_column,"window":window}))
    }

    /// One search over a table's rows; its snapshot is let go after the last such request
    /// unless a pane made the table shown or warm meanwhile.
    fn temporary_window(
        &self, store: &Store, library: &dyn Records, id: &str, search: &str, limit: usize,
    ) -> Result<(String, ViewWindow), String> {
        struct Lease<'a> { lifecycle: &'a Lifecycle, id: &'a str }
        impl Drop for Lease<'_> {
            fn drop(&mut self) {
                if let Ok(mut cache) = self.lifecycle.0.cache.lock() {
                    if let Some(count) = cache.temporary_users.get_mut(self.id) {
                        *count -= 1;
                        if *count == 0 {
                            cache.temporary_users.remove(self.id);
                            if !cache.residency.contains_key(self.id) {
                                cache.entries.remove(self.id);
                            }
                        }
                    }
                    self.lifecycle.0.changed.notify_all();
                }
            }
        }
        {
            let mut cache = self.0.cache.lock().map_err(|_| "Database cache lock poisoned")?;
            *cache.temporary_users.entry(id.to_string()).or_default() += 1;
            self.0.changed.notify_all();
        }
        let _lease = Lease { lifecycle: self, id };
        let view = ViewSpec { search: search.to_string(), ..Default::default() };
        loop {
            let opened = self.open(store, library, id)?;
            let window = self.window(store, library, id, &view, 0, limit)?;
            if opened.revision == window.revision {
                return Ok((opened.schema.title_column, window));
            }
        }
    }

    pub fn rollup_fields(
        &self,
        store: &Store,
        library: &dyn Records,
        id: &str,
        relation: &str,
    ) -> Result<serde_json::Value, String> {
        let schema = self.open(store, library, id)?.schema;
        let target = if matches!(relation, "$subitems" | "$parent") {
            Some(schema.clone())
        } else {
            let column = schema.columns.iter().find(|column| column.id == relation && column.kind == "relation")
                .ok_or("Unknown relation column")?;
            match column.config.get("targetDatabase").and_then(serde_json::Value::as_str) {
                Some(target) => {
                    // Field discovery needs only the schema; opening the target would
                    // retain its rows even if its tab has already been put away.
                    let _guard = self.0.lifecycle.lock().map_err(|_| "Database lifecycle lock poisoned")?;
                    Self::ensure_schema(store, library, target)?;
                    Some(store.database(target)?.ok_or("Unknown database")?.schema)
                },
                None => None,
            }
        };
        let fields = match target {
            Some(schema) => schema.columns.iter().map(|column| serde_json::json!({
                "id":column.id, "name":column.name, "type":column.kind, "of":"database"
            })).collect::<Vec<_>>(),
            None => store.database_source_rollup_fields()?,
        };
        Ok(serde_json::json!({"fields":fields}))
    }
    /// Preview a draft with the same row scope used by database formula columns.
    pub fn formula_preview(
        &self,
        store: &Store,
        library: &dyn Records,
        id: &str,
        expression: &str,
        row_ids: &[String],
        limit: usize,
    ) -> Result<serde_json::Value, String> {
        loop {
            let generation = crate::events::generation();
            let opened = self.open(store, library, id)?;
            let schema = opened.schema;
            let mut rows: Vec<SnapshotRow> = if row_ids.is_empty() {
                let window = self.window(store, library, id, &ViewSpec::default(), 0, limit.clamp(1, 20))?;
                // Preview evaluation needs complete stored inputs, not the display's
                // relation previews. At most twenty rows are read for a draft.
                let refs: Vec<_> = window.rows.iter().map(|row|
                    ItemRef::new("record", id, Some(&format!("row:{}", row.id)))).collect();
                store.database_rollup_rows(&refs)?.into_iter().flatten().collect()
            } else {
                let refs: Vec<_> = row_ids.iter().take(20)
                    .map(|row| ItemRef::new("record", id, Some(&format!("row:{row}"))))
                    .collect();
                store.database_rollup_rows(&refs)?.into_iter().flatten().collect()
            };
            let draft = RowFormulaPreview::new(&schema, expression);
            let subjects = hydrate_formula_inputs(store, library, draft.plan(), &schema, &mut rows)?;
            let refs: Vec<_> = rows.iter().filter_map(|row| row.subject.clone()).collect();
            let resolved: HashMap<_, _> = resolve(store, library, &refs)?.into_iter()
                .map(|end| ((end.kind.clone(), end.id.clone()), end)).collect();
            if crate::events::generation() != generation
                || store.database(id)?.is_none_or(|database| database.revision != opened.revision) {
                continue;
            }
            let previews: Vec<_> = rows.iter().zip(subjects).map(|(row, subject)| {
                let title = row.subject.as_ref()
                    .and_then(|item| resolved.get(&(item.kind.clone(), item.id.clone())))
                    .filter(|end| end.exists).map(|end| end.title.as_str())
                    .or_else(|| row.cells.get(&schema.title_column).and_then(serde_json::Value::as_str).filter(|s| !s.trim().is_empty()))
                    .unwrap_or("Untitled row");
                match draft.evaluate(row, &subject) {
                    Ok(value) => serde_json::json!({"id":row.id, "title":title, "value":value.to_json(), "text":value.text(), "type":value.type_name()}),
                    Err(error) => serde_json::json!({"id":row.id, "title":title, "error":error.message, "hint":error.hint}),
                }
            }).collect();
            return Ok(serde_json::json!({"rows":previews}));
        }
    }
    /// Window within one group while keeping offsets in the group's coordinate space.
    pub fn group_window(
        &self,
        store: &Store,
        library: &dyn Records,
        id: &str,
        view: &ViewSpec,
        group: &str,
        offset: usize,
        limit: usize,
    ) -> Result<ViewWindow, String> {
        loop {
            let generation = crate::events::generation();
            let mut metadata = self.window(store, library, id, view, 0, 0)?;
            if crate::events::generation() != generation { continue; }
            let Some(selected) = metadata.groups.iter().find(|candidate| candidate.key == group) else {
                metadata.total = 0;
                return Ok(metadata);
            };
            let count = selected.count;
            let start = selected.offset.saturating_add(offset.min(count));
            let length = limit.min(count.saturating_sub(offset));
            if length == 0 {
                metadata.total = count;
                return Ok(metadata);
            }
            let mut page = self.window(store, library, id, view, start, length)?;
            if page.revision != metadata.revision || page.groups != metadata.groups
                || crate::events::generation() != generation { continue; }
            page.total = count;
            return Ok(page);
        }
    }
    pub fn schedule_sweep(
        &self,
        store: Store,
        library: Arc<dyn Records>,
    ) -> Result<(), String> {
        self.0
            .cache
            .lock()
            .map_err(|_| "Database cache lock poisoned")?
            .active_sweeps += 1;
        let lifecycle = self.clone();
        if let Err(error) = spawn_idle(move || {
            if let Err(error) = lifecycle.sweep(&store, &*library) {
                eprintln!("Key database orphan sweep: {error}");
            }
            if let Ok(mut cache) = lifecycle.0.cache.lock() {
                cache.active_sweeps -= 1;
                lifecycle.0.changed.notify_all();
            }
        }) {
            let mut cache = self
                .0
                .cache
                .lock()
                .map_err(|_| "Database cache lock poisoned")?;
            cache.active_sweeps -= 1;
            self.0.changed.notify_all();
            return Err(error.to_string());
        }
        Ok(())
    }
    fn schedule_repair_locked(
        &self,
        cache: &mut Cache,
        store: Store,
        id: String,
    ) -> Result<(), String> {
        cache.active_sweeps += 1;
        let lifecycle = self.clone();
        let repair_id = id.clone();
        if let Err(error) = spawn_idle(move || {
            if let Err(error) = store.repair_database_links(&repair_id) {
                eprintln!("Key database link repair: {error}");
                if let Ok(mut cache) = lifecycle.0.cache.lock() {
                    cache.repair_started.remove(&repair_id);
                }
            }
            if let Ok(mut cache) = lifecycle.0.cache.lock() {
                cache.active_sweeps -= 1;
                lifecycle.0.changed.notify_all();
            }
        }) {
            cache.active_sweeps -= 1;
            cache.repair_started.remove(&id);
            self.0.changed.notify_all();
            return Err(error.to_string());
        }
        Ok(())
    }
    #[cfg(test)]
    fn wait_for_sweeps(&self) {
        let mut cache = self.0.cache.lock().unwrap();
        while cache.active_sweeps != 0 {
            let (next, timeout) = self
                .0
                .changed
                .wait_timeout(cache, Duration::from_secs(30))
                .unwrap();
            assert!(!timeout.timed_out(), "orphan sweep did not finish");
            cache = next;
        }
    }
    pub fn sweep(&self, store: &Store, library: &dyn Records) -> Result<(), String> {
        for id in store.database_ids()? {
            key_store::priority::yield_if_needed();
            let lifecycle = self
                .0
                .lifecycle
                .lock()
                .map_err(|_| "Database lifecycle lock poisoned")?;
            // Raw records include trash; only an absent identity makes this schema an orphan.
            let present = library.workspace_record(&id)?.is_some();
            if !present {
                store.delete_database(&id)?;
                let mut cache = self
                    .0
                    .cache
                    .lock()
                    .map_err(|_| "Database cache lock poisoned")?;
                cache.entries.remove(&id);
                cache.residency.remove(&id);
                cache.discard_versions.remove(&id);
                cache.repair_started.remove(&id);
                self.0.changed.notify_all();
            }
            drop(lifecycle);
        }
        self.repair_containers(store, library)
    }
    pub fn create(
        &self,
        store: &Store,
        library: &dyn Records,
        title: &str,
    ) -> Result<WorkspaceRecord, String> {
        let _guard = self
            .0
            .lifecycle
            .lock()
            .map_err(|_| "Database lifecycle lock poisoned")?;
        let record = library.save_record(
            None,
            "database",
            title,
            &serde_json::json!({"table":true}),
            "",
            None,
        )?;
        store.create_database(&record.id, &default_schema())?;
        Ok(record)
    }
    fn start_locked(
        &self,
        cache: &mut Cache,
        store: &Store,
        id: &str,
        snapshot: TableSnapshot,
        total: usize,
    ) -> Result<(), String> {
        let loading = snapshot.len() < total;
        cache.sequence = cache.sequence.wrapping_add(1);
        let token = cache.sequence;
        cache.entries.insert(
            id.into(),
            CacheEntry {
                snapshot,
                last_used: Instant::now(),
                order: token,
                shown: cache.residency.get(id) == Some(&Residency::Shown),
                total,
                loading,
                failure: None,
                resolved_generation: None,
                resolved_ready: false,
                token,
            },
        );
        if loading {
            let shared = Arc::downgrade(&self.0);
            let store = store.clone();
            let worker_id = id.to_string();
            let class = key_store::priority::current();
            let result = std::thread::Builder::new()
                .name("database-snapshot-load".into())
                .spawn(move || {
                    let id = worker_id;
                    key_store::priority::set_thread_class(class);
                    loop {
                        if class != key_store::priority::Class::Interactive {
                            key_store::priority::yield_if_needed();
                        }
                        let Some(shared) = shared.upgrade() else {
                            break;
                        };
                        let mut cache = match shared.cache.lock() {
                            Ok(cache) => cache,
                            Err(_) => break,
                        };
                        #[cfg(test)]
                        while cache.pause_loading {
                            cache = match shared.changed.wait(cache) {
                                Ok(cache) => cache,
                                Err(_) => return,
                            };
                        }
                        while !cache.entries.contains_key(&id) && cache.pending.contains(&id) {
                            cache = match shared.changed.wait(cache) {
                                Ok(cache) => cache,
                                Err(_) => return,
                            };
                        }
                        let Some(entry) = cache
                            .entries
                            .get(&id)
                            .filter(|entry| entry.token == token && entry.loading)
                        else {
                            break;
                        };
                        let Some(cursor) = entry.snapshot.last_cursor() else {
                            break;
                        };
                        let revision = entry.snapshot.database.revision;
                        drop(cache);
                        let chunk = store.database_snapshot_next(
                            &id,
                            (&cursor.0, &cursor.1),
                            SNAPSHOT_CHUNK,
                            revision,
                        );
                        let mut cache = match shared.cache.lock() {
                            Ok(cache) => cache,
                            Err(_) => break,
                        };
                        while !cache.entries.contains_key(&id) && cache.pending.contains(&id) {
                            cache = match shared.changed.wait(cache) {
                                Ok(cache) => cache,
                                Err(_) => return,
                            };
                        }
                        let Some(entry) = cache
                            .entries
                            .get_mut(&id)
                            .filter(|entry| entry.token == token && entry.loading)
                        else {
                            break;
                        };
                        match chunk.and_then(|chunk| entry.snapshot.append_chunk(chunk)) {
                            Ok(0) => {
                                entry.failure = Some("Snapshot ended before its row count".into());
                                entry.loading = false;
                            }
                            Ok(_) if entry.snapshot.len() >= entry.total => {
                                entry.loading = false;
                            }
                            Ok(_) => {}
                            Err(error) => {
                                entry.failure = Some(error);
                                entry.loading = false;
                            }
                        }
                        cache.enforce_budget(Some(&id));
                        shared.changed.notify_all();
                    }
                })
                .map_err(|error| error.to_string());
            if let Err(error) = result {
                cache.entries.remove(id);
                return Err(error);
            }
        }
        Ok(())
    }
    fn ensure_started<'a>(
        &'a self,
        store: &Store,
        library: &dyn Records,
        id: &str,
    ) -> Result<std::sync::MutexGuard<'a, Cache>, String> {
        let mut cache = self
            .0
            .cache
            .lock()
            .map_err(|_| "Database cache lock poisoned")?;
        let version = *cache.discard_versions.get(id).unwrap_or(&0);
        loop {
            if *cache.discard_versions.get(id).unwrap_or(&0) != version {
                return Err("Database was put away".into());
            }
            cache.expire(Instant::now());
            if cache.entries.contains_key(id) {
                if cache.repair_started.insert(id.to_string()) {
                    if let Err(error) =
                        self.schedule_repair_locked(&mut cache, store.clone(), id.to_string())
                    {
                        eprintln!("Key database link repair: {error}");
                    }
                }
                return Ok(cache);
            }
            if cache.pending.contains(id) {
                cache = self
                    .0
                    .changed
                    .wait(cache)
                    .map_err(|_| "Database cache lock poisoned")?;
                continue;
            }
            cache.pending.insert(id.to_string());
            #[cfg(test)]
            while cache.pause_initial.as_deref() == Some(id) {
                self.0.changed.notify_all();
                cache = self
                    .0
                    .changed
                    .wait(cache)
                    .map_err(|_| "Database cache lock poisoned")?;
            }
            if *cache.discard_versions.get(id).unwrap_or(&0) != version {
                cache.pending.remove(id);
                self.0.changed.notify_all();
                return Err("Database was put away".into());
            }
            let epoch = cache.epoch;
            drop(cache);
            let loaded = (|| {
                {
                    let _lifecycle = self
                        .0
                        .lifecycle
                        .lock()
                        .map_err(|_| "Database lifecycle lock poisoned")?;
                    Self::ensure_schema(store, library, id)?;
                }
                store.database_snapshot_start(id, SNAPSHOT_CHUNK)
            })();
            #[cfg(test)]
            {
                let mut paused = self
                    .0
                    .cache
                    .lock()
                    .map_err(|_| "Database cache lock poisoned")?;
                while paused.pause_after_read.as_deref() == Some(id) {
                    paused.read_paused = true;
                    self.0.changed.notify_all();
                    paused = self
                        .0
                        .changed
                        .wait(paused)
                        .map_err(|_| "Database cache lock poisoned")?;
                }
            }
            let lifecycle = self
                .0
                .lifecycle
                .lock()
                .map_err(|_| "Database lifecycle lock poisoned")?;
            let loaded = loaded.and_then(|value| {
                let record = library
                    .workspace_record(id)?
                    .ok_or("Unknown workspace record")?;
                if record.kind != "database"
                    || record.properties.get("table") != Some(&serde_json::json!(true))
                {
                    return Err("Not a table database".into());
                }
                Ok(value)
            });
            cache = self
                .0
                .cache
                .lock()
                .map_err(|_| "Database cache lock poisoned")?;
            cache.pending.remove(id);
            if *cache.discard_versions.get(id).unwrap_or(&0) != version {
                self.0.changed.notify_all();
                drop(lifecycle);
                return Err("Database was put away".into());
            }
            if cache.epoch != epoch {
                self.0.changed.notify_all();
                drop(lifecycle);
                continue;
            }
            let result = loaded.and_then(|(snapshot, total)| {
                self.start_locked(&mut cache, store, id, snapshot, total)
            });
            self.0.changed.notify_all();
            drop(lifecycle);
            result?;
        }
    }
    fn touch(cache: &mut Cache, id: &str) {
        cache.sequence = cache.sequence.wrapping_add(1);
        let order = cache.sequence;
        if let Some(entry) = cache.entries.get_mut(id) {
            entry.order = order;
            entry.last_used = Instant::now();
        }
    }
    pub fn with_snapshot<T>(
        &self,
        store: &Store,
        library: &dyn Records,
        id: &str,
        f: impl FnOnce(&mut TableSnapshot) -> Result<T, String>,
    ) -> Result<T, String> {
        let mut cache = self.ensure_started(store, library, id)?;
        let version = *cache.discard_versions.get(id).unwrap_or(&0);
        loop {
            if *cache.discard_versions.get(id).unwrap_or(&0) != version {
                return Err("Database was put away".into());
            }
            if !cache.entries.contains_key(id) {
                drop(cache);
                cache = self.ensure_started(store, library, id)?;
            }
            Self::touch(&mut cache, id);
            let entry = cache.entries.get_mut(id).unwrap();
            if let Some(error) = entry.failure.take() {
                cache.entries.remove(id);
                if error == "Database changed while loading snapshot" {
                    drop(cache);
                    cache = self.ensure_started(store, library, id)?;
                    continue;
                }
                return Err(error);
            }
            if entry.loading {
                cache = self
                    .0
                    .changed
                    .wait(cache)
                    .map_err(|_| "Database lifecycle lock poisoned")?;
                continue;
            }
            let result = f(&mut entry.snapshot);
            entry.last_used = Instant::now();
            cache.enforce_budget(Some(id));
            return result;
        }
    }
    fn refs_in_steps(
        &self,
        id: &str,
        token: u64,
        generation: u64,
        include_tree: bool,
    ) -> Result<Option<Vec<ItemRef>>, String> {
        let mut offset = 0;
        let mut refs = std::collections::HashSet::new();
        loop {
            if key_store::priority::current() != key_store::priority::Class::Interactive {
                key_store::priority::yield_if_needed();
            }
            let cache = self
                .0
                .cache
                .lock()
                .map_err(|_| "Database cache lock poisoned")?;
            if crate::events::generation() != generation {
                return Ok(None);
            }
            let Some(entry) = cache
                .entries
                .get(id)
                .filter(|entry| entry.token == token && !entry.loading)
            else {
                return Ok(None);
            };
            let length = entry.snapshot.len();
            refs.extend(entry.snapshot.refs_range(offset, SNAPSHOT_CHUNK, include_tree));
            drop(cache);
            offset = offset.saturating_add(SNAPSHOT_CHUNK);
            if offset >= length {
                return Ok(Some(refs.into_iter().collect()));
            }
        }
    }
    /// Unsorted windows can use the rows already read; ordered views wait for all rows.
    pub fn window(
        &self,
        store: &Store,
        library: &dyn Records,
        id: &str,
        view: &ViewSpec,
        offset: usize,
        limit: usize,
    ) -> Result<ViewWindow, String> {
        // Keep large stored arrays in the snapshot: copy only the outgoing preview.
        let bounded = ViewSpec { bounded_relations: true, ..view.clone() };
        let view = &bounded;
        let simple = !view.nested && view.filter.is_none()
            && view.sorts.is_empty()
            && view.group.is_none()
            && view.search.trim().is_empty();
        let mut cache = self.ensure_started(store, library, id)?;
        let version = *cache.discard_versions.get(id).unwrap_or(&0);
        loop {
            if *cache.discard_versions.get(id).unwrap_or(&0) != version {
                return Err("Database was put away".into());
            }
            if !cache.entries.contains_key(id) {
                drop(cache);
                cache = self.ensure_started(store, library, id)?;
            }
            Self::touch(&mut cache, id);
            let entry = cache.entries.get_mut(id).unwrap();
            if let Some(error) = entry.failure.take() {
                cache.entries.remove(id);
                if error == "Database changed while loading snapshot" {
                    drop(cache);
                    cache = self.ensure_started(store, library, id)?;
                    continue;
                }
                return Err(error);
            }
            if entry.loading && (!simple || offset.saturating_add(limit) > entry.snapshot.len()) {
                cache = self
                    .0
                    .changed
                    .wait(cache)
                    .map_err(|_| "Database lifecycle lock poisoned")?;
                continue;
            }
            let needs_lookups = entry.snapshot.view_uses_lookups(view);
            let needs_titles = entry.snapshot.view_uses_relation_titles(view);
            let generation = crate::events::generation();
            if (needs_titles || needs_lookups) && entry.resolved_generation != Some(generation) {
                entry.snapshot.invalidate_resolved_views();
                entry.resolved_generation = Some(generation);
                entry.resolved_ready = false;
            }
            if needs_titles && !entry.resolved_ready && !entry.snapshot.has_cached_view(view)? {
                let token = entry.token;
                drop(cache);
                let include_tree = view.sorts.iter().any(|sort| matches!(sort.column.as_str(), "$parent" | "$subitems"));
                let Some(refs) = self.refs_in_steps(id, token, generation, include_tree)? else {
                    cache = self
                        .0
                        .cache
                        .lock()
                        .map_err(|_| "Database cache lock poisoned")?;
                    continue;
                };
                let ends = resolve(store, library, &refs)?;
                cache = self
                    .0
                    .cache
                    .lock()
                    .map_err(|_| "Database cache lock poisoned")?;
                if crate::events::generation() != generation {
                    continue;
                }
                let Some(entry) = cache
                    .entries
                    .get_mut(id)
                    .filter(|entry| entry.token == token)
                else {
                    continue;
                };
                let invalidate = entry.resolved_generation != Some(generation);
                entry
                    .snapshot
                    .install_resolved_refs(&refs, ends, invalidate)?;
                entry.resolved_generation = Some(generation);
                entry.resolved_ready = true;
                continue;
            }
            let schema = entry.snapshot.database.schema.clone();
            if entry.snapshot.has_formulas() {
                // Resolve subjects without holding the shared cache lock. The loader waits
                // for the pending entry, so an unsorted first window remains available.
                let mut entry = cache.entries.remove(id).unwrap();
                let epoch = cache.epoch;
                cache.pending.insert(id.to_string());
                cache
                    .evaluating_bytes
                    .insert(id.to_string(), entry.snapshot.estimated_size());
                cache.enforce_budget(None);
                drop(cache);
                let plan = RowFormulaPlan::new(&schema);
                let raw = if needs_lookups {
                    entry.snapshot.window_with_lookups_and_formulas(
                        view,
                        offset,
                        limit,
                        generation,
                        |schema, rows| hydrate_lookups(store, library, schema, rows),
                        |schema, rows| hydrate_formula_inputs(store, library, &plan, schema, rows),
                    )
                } else {
                    entry.snapshot.window_with_formulas(
                        view,
                        offset,
                        limit,
                        generation,
                        |schema, rows| hydrate_formula_inputs(store, library, &plan, schema, rows),
                    )
                };
                entry.snapshot.clear_resolved_refs();
                entry.resolved_ready = false;
                let total = entry.total;
                cache = self
                    .0
                    .cache
                    .lock()
                    .map_err(|_| "Database cache lock poisoned")?;
                cache.pending.remove(id);
                cache.evaluating_bytes.remove(id);
                let valid = cache.epoch == epoch
                    && *cache.discard_versions.get(id).unwrap_or(&0) == version
                    && crate::events::generation() == generation;
                if valid {
                    entry.shown = cache.residency.get(id) == Some(&Residency::Shown);
                    entry.last_used = Instant::now();
                    cache.entries.insert(id.to_string(), entry);
                    cache.enforce_budget(Some(id));
                }
                self.0.changed.notify_all();
                if !valid {
                    continue;
                }
                let mut window = raw?;
                drop(cache);
                if simple {
                    window.total = total;
                }
                hydrate_lookups(store, library, &schema, &mut window.rows)?;
                store.project_database_window(&schema, view, &mut window.rows)?;
                let refs = window.refs(&schema);
                window.resolved_refs = resolve(store, library, &refs)?;
                if crate::events::generation() != generation {
                    cache = self.0.cache.lock().map_err(|_| "Database cache lock poisoned")?;
                    continue;
                }
                return Ok(window);
            }
            if needs_lookups && !entry.snapshot.has_cached_view(view)? {
                // Keep slow batch lookups off the shared cache lock. A pending marker
                // serializes other readers of this snapshot while writes remain free.
                let mut entry = cache.entries.remove(id).unwrap();
                let epoch = cache.epoch;
                cache.pending.insert(id.to_string());
                cache
                    .evaluating_bytes
                    .insert(id.to_string(), entry.snapshot.estimated_size());
                cache.enforce_budget(None);
                drop(cache);
                #[cfg(test)]
                {
                    let mut paused = self.0.cache.lock().unwrap();
                    while paused.pause_evaluation {
                        paused.evaluation_paused = true;
                        self.0.changed.notify_all();
                        paused = self.0.changed.wait(paused).unwrap();
                    }
                }
                let raw =
                    entry
                        .snapshot
                        .window_with_lookups(view, offset, limit, |schema, rows| {
                            hydrate_lookups(store, library, schema, rows)
                        });
                entry.snapshot.clear_resolved_refs();
                entry.resolved_ready = false;
                cache = self
                    .0
                    .cache
                    .lock()
                    .map_err(|_| "Database cache lock poisoned")?;
                cache.pending.remove(id);
                cache.evaluating_bytes.remove(id);
                let valid = cache.epoch == epoch
                    && *cache.discard_versions.get(id).unwrap_or(&0) == version
                    && crate::events::generation() == generation;
                if valid {
                    entry.shown = cache.residency.get(id) == Some(&Residency::Shown);
                    entry.last_used = Instant::now();
                    cache.entries.insert(id.to_string(), entry);
                    cache.enforce_budget(Some(id));
                }
                self.0.changed.notify_all();
                if !valid {
                    continue;
                }
                let mut window = raw?;
                drop(cache);
                hydrate_lookups(store, library, &schema, &mut window.rows)?;
                store.project_database_window(&schema, view, &mut window.rows)?;
                let refs = window.refs(&schema);
                window.resolved_refs = resolve(store, library, &refs)?;
                if crate::events::generation() != generation {
                    cache = self.0.cache.lock().map_err(|_| "Database cache lock poisoned")?;
                    continue;
                }
                return Ok(window);
            }
            let raw = entry.snapshot.window(view, offset, limit);
            entry.snapshot.clear_resolved_refs();
            entry.resolved_ready = false;
            let mut window = raw?;
            if (needs_titles || needs_lookups) && crate::events::generation() != generation {
                entry.snapshot.invalidate_resolved_views();
                continue;
            }
            let total = entry.total;
            entry.last_used = Instant::now();
            cache.enforce_budget(Some(id));
            drop(cache);
            if simple {
                window.total = total;
            }
            hydrate_lookups(store, library, &schema, &mut window.rows)?;
            store.project_database_window(&schema, view, &mut window.rows)?;
            let refs = window.refs(&schema);
            window.resolved_refs = resolve(store, library, &refs)?;
            if crate::events::generation() != generation {
                cache = self.0.cache.lock().map_err(|_| "Database cache lock poisoned")?;
                continue;
            }
            return Ok(window);
        }
    }
    /// Locate a row in the host's evaluated index, including sorted and grouped views.
    pub fn row_position(
        &self,
        store: &Store,
        library: &dyn Records,
        id: &str,
        view: &ViewSpec,
        row_id: &str,
    ) -> Result<Option<usize>, String> {
        loop {
            // This offset waits for the full snapshot, including for the simple manual view.
            self.window(store, library, id, view, usize::MAX, 0)?;
            let cache = self
                .0
                .cache
                .lock()
                .map_err(|_| "Database lifecycle lock poisoned")?;
            let Some(entry) = cache.entries.get(id).filter(|entry| !entry.loading) else {
                continue;
            };
            if (entry.snapshot.view_uses_lookups(view)
                || entry.snapshot.view_uses_relation_titles(view))
                && entry.resolved_generation != Some(crate::events::generation())
            {
                continue;
            }
            if !entry.snapshot.formulas_current(crate::events::generation()) { continue; }
            if let Some(position) = entry.snapshot.cached_row_position(view, row_id)? {
                return Ok(position);
            }
        }
    }
    /// Select identities from the host's complete evaluated view, including unloaded rows.
    pub fn row_ids(
        &self,
        store: &Store,
        library: &dyn Records,
        id: &str,
        view: &ViewSpec,
        offset: usize,
        limit: usize,
    ) -> Result<(i64, Vec<String>), String> {
        loop {
            self.window(store, library, id, view, usize::MAX, 0)?;
            let cache = self
                .0
                .cache
                .lock()
                .map_err(|_| "Database lifecycle lock poisoned")?;
            let Some(entry) = cache.entries.get(id).filter(|entry| !entry.loading) else {
                continue;
            };
            if (entry.snapshot.view_uses_lookups(view)
                || entry.snapshot.view_uses_relation_titles(view))
                && entry.resolved_generation != Some(crate::events::generation())
            {
                continue;
            }
            if !entry.snapshot.formulas_current(crate::events::generation()) { continue; }
            if let Some(ids) = entry.snapshot.cached_row_ids(view, offset, limit)? {
                return Ok((entry.snapshot.database.revision, ids));
            }
        }
    }
    pub fn open(
        &self,
        store: &Store,
        library: &dyn Records,
        id: &str,
    ) -> Result<Opened, String> {
        let mut cache = self.ensure_started(store, library, id)?;
        loop {
            Self::touch(&mut cache, id);
            let entry = cache.entries.get_mut(id).unwrap();
            if let Some(error) = entry.failure.take() {
                cache.entries.remove(id);
                if error == "Database changed while loading snapshot" {
                    drop(cache);
                    cache = self.ensure_started(store, library, id)?;
                    continue;
                }
                return Err(error);
            }
            let result = Opened {
                schema: entry.snapshot.database.schema.clone(),
                revision: entry.snapshot.database.revision,
                row_count: entry.total,
            };
            cache.enforce_budget(Some(id));
            return Ok(result);
        }
    }
    fn ensure_schema(
        store: &Store,
        library: &dyn Records,
        id: &str,
    ) -> Result<(), String> {
        let record = library
            .workspace_record(id)?
            .ok_or("Unknown workspace record")?;
        if record.kind != "database"
            || record.properties.get("table") != Some(&serde_json::json!(true))
        {
            return Err("Not a table database".into());
        }
        if store.database(id)?.is_none() {
            store.create_database(id, &default_schema())?;
        }
        Ok(())
    }
    pub fn apply(
        &self,
        store: &Store,
        library: &dyn Records,
        id: &str,
        base_revision: i64,
        ops: &[DatabaseOp],
    ) -> Result<DatabaseApplyResult, String> {
        self.apply_by(store, library, id, base_revision, ops, None)
    }

    /// `apply`, naming who made the change for audited columns' history.
    pub fn apply_by(
        &self,
        store: &Store,
        library: &dyn Records,
        id: &str,
        base_revision: i64,
        ops: &[DatabaseOp],
        actor: Option<&str>,
    ) -> Result<DatabaseApplyResult, String> {
        let lifecycle = self
            .0
            .lifecycle
            .lock()
            .map_err(|_| "Database lifecycle lock poisoned")?;
        Self::ensure_schema(store, library, id)?;
        let result = store.apply_database_ops_by(id, base_revision, ops, actor)?;
        {
            let mut cache = self
                .0
                .cache
                .lock()
                .map_err(|_| "Database cache lock poisoned")?;
            cache.epoch = cache.epoch.wrapping_add(1);
            cache.entries.remove(id);
            self.0.changed.notify_all();
        }
        drop(lifecycle);
        crate::events::database_changed(id, result.revision, Some(key_store::databases::change_summary(ops, &result)));
        for (other, revision) in &result.also_changed {
            self.invalidate(other)?;
            crate::events::database_changed(other, *revision, None);
        }
        if result.needs_link_repair {
            let mut cache = self
                .0
                .cache
                .lock()
                .map_err(|_| "Database cache lock poisoned")?;
            cache.repair_started.insert(id.to_string());
            if let Err(error) =
                self.schedule_repair_locked(&mut cache, store.clone(), id.to_string())
            {
                eprintln!("Key database link repair: {error}");
            }
        }
        Ok(result)
    }

    /// Drop a database's cached snapshot after a write outside `apply`.
    fn invalidate(&self, id: &str) -> Result<(), String> {
        let mut cache = self.0.cache.lock().map_err(|_| "Database cache lock poisoned")?;
        cache.epoch = cache.epoch.wrapping_add(1);
        cache.entries.remove(id);
        self.0.changed.notify_all();
        Ok(())
    }

    /// What adding one item can mean: it alone, all of its kind, or a filtered subset.
    pub fn add_choices(&self, store: &Store, library: &dyn Records, id: &str, item: &ItemRef) -> Result<key_store::databases::AddChoices, String> {
        Self::ensure_schema(store, library, id)?;
        store.database_add_choices(id, item)
    }

    /// Add every matching item as a bound row (one undoable step); optionally keep adding.
    pub fn add_matching(&self, store: &Store, library: &dyn Records, id: &str, kind: &str, filters: &[key_store::Filter], keep_adding: Option<&str>) -> Result<key_store::databases::AddMatchingResult, String> {
        let lifecycle = self.0.lifecycle.lock().map_err(|_| "Database lifecycle lock poisoned")?;
        Self::ensure_schema(store, library, id)?;
        let result = store.database_add_matching(id, kind, filters, keep_adding)?;
        self.invalidate(id)?;
        drop(lifecycle);
        crate::events::database_changed(id, result.revision, Some(added(&result.added)));
        Ok(result)
    }

    /// "Add all that match" for one relation cell: the items the cell's column can link to whose
    /// title matches `search` (a target database's rows, or Key's title search over the
    /// column's kinds, as its link picker searches), at most `LINK_MATCH_LIMIT`. With `apply`,
    /// they join the cell after its links as one undoable step (`addCellRefs`, two-way
    /// partners mirrored); without, the caller gets them to show and save itself.
    #[allow(clippy::too_many_arguments)]
    pub fn link_matching(
        &self, store: &Store, library: &dyn Records, id: &str, row_id: &str, column_id: &str, search: &str, apply: bool,
    ) -> Result<serde_json::Value, String> {
        let text = search.trim();
        if text.is_empty() { return Err("Type what the items should match first".into()); }
        let schema = self.open(store, library, id)?.schema;
        let column = schema.columns.iter().find(|c| c.id == column_id).ok_or("Unknown column")?;
        if column.kind != "relation" { return Err(format!("{} is not a relation", column.name)); }
        let kinds: Vec<String> = column.config.get("kinds").and_then(serde_json::Value::as_array)
            .map(|k| k.iter().filter_map(|k| k.as_str().map(str::to_owned)).collect())
            .filter(|k: &Vec<String>| !k.is_empty())
            .unwrap_or_else(|| LINK_KINDS.iter().map(|k| k.to_string()).collect());
        let mut refs: Vec<ItemRef> = Vec::new();
        let mut capped = false;
        if let Some(target) = column.config.get("targetDatabase").and_then(serde_json::Value::as_str) {
            if kinds.iter().any(|k| k == "record") {
                let (_, window) = self.temporary_window(store, library, target, text, LINK_MATCH_LIMIT)?;
                capped = window.total > window.rows.len();
                refs.extend(window.rows.iter().map(|row| ItemRef::new("record", target, Some(&format!("row:{}", row.id)))));
            }
        } else {
            let ids: Vec<String> = library.record_titles(text, LINK_MATCH_LIMIT, 0)?.into_iter().map(|(id, _)| id).collect();
            let records: Vec<PageRecord> = library.records_by_id(&ids)?.into_iter().map(|r| PageRecord { id: r.id, kind: r.kind, title: r.title }).collect();
            let rows = if kinds.iter().any(|k| k == "record") { store.find_database_rows(text, LINK_MATCH_LIMIT)? } else { Vec::new() };
            let query = key_store::find::FindQuery { text: text.to_string(), kinds: Some(kinds.clone()), titles_only: true, limit: Some(LINK_MATCH_LIMIT), phase: Some("titles".into()), ..Default::default() };
            let found = store.find_with_database_rows(&query, &records, &rows, None)?;
            capped = found.titles.len() >= LINK_MATCH_LIMIT;
            for f in found.titles {
                let highlight = f.anchor.as_deref().is_some_and(|a| a.starts_with("highlight:"));
                let kind = if highlight { "highlight" } else { f.kind.as_str() };
                if !(kinds.iter().any(|k| k == kind) || (highlight && kinds.iter().any(|k| k == "source"))) { continue; }
                refs.push(ItemRef::new(&f.kind, &f.id, f.anchor.as_deref()));
            }
        }
        let mut unique: Vec<ItemRef> = Vec::new();
        for r in refs { if !unique.contains(&r) { unique.push(r); } }
        let row = store.database_row(id, row_id)?.ok_or("Unknown database row")?;
        let current: Vec<ItemRef> = row.cells.get(column_id).and_then(serde_json::Value::as_array)
            .map(|refs| refs.iter().filter_map(|v| serde_json::from_value(v.clone()).ok()).collect()).unwrap_or_default();
        let added = unique.iter().filter(|r| !current.contains(r)).count();
        let result = if apply && added > 0 {
            let revision = store.database(id)?.ok_or("Unknown database")?.revision;
            let op = DatabaseOp::AddCellRefs { row_id: row_id.into(), column_id: column_id.into(), refs: unique.clone() };
            Some(self.apply(store, library, id, revision, &[op])?)
        } else { None };
        let ends = resolve(store, library, &unique)?;
        Ok(serde_json::json!({ "refs": unique, "resolvedRefs": ends, "added": added, "capped": capped, "applied": result }))
    }

    pub fn auto_add_rules(&self, store: &Store, id: &str) -> Result<Vec<key_store::databases::AutoAddRule>, String> {
        store.database_auto_add_rules(id)
    }

    pub fn remove_auto_add_rule(&self, store: &Store, id: &str, rule: &str) -> Result<bool, String> {
        store.database_remove_auto_add_rule(id, rule)
    }

    /// Saves a container (F11): one workspace record, kind `container`, that keeps table
    /// databases together, in order (`properties.databases`). Members must be table databases;
    /// a database appears once and is in one container: one taken from another leaves it. Each
    /// member's schema points back at the container (B1), and tables it no longer lists stop.
    pub fn save_container(&self, store: &Store, library: &dyn Records, id: Option<&str>, title: &str, members: &[String], expected_revision: Option<i64>) -> Result<WorkspaceRecord, String> {
        let mut seen = std::collections::HashSet::new();
        if members.iter().any(|m| !seen.insert(m)) {
            return Err("A database is in a container once".into());
        }
        for member in members {
            let record = library.workspace_record(member)?.ok_or_else(|| format!("No such database: {member}"))?;
            if record.kind != "database" || record.properties.get("table").and_then(serde_json::Value::as_bool) != Some(true) {
                return Err(format!("{} is not a table database", record.title));
            }
        }
        let before: Vec<String> = match id {
            Some(id) => match library.workspace_record(id)? {
                Some(old) if old.kind != CONTAINER => return Err("That record is not a container".into()),
                Some(old) => members_of(&old),
                None => Vec::new(),
            },
            None => Vec::new(),
        };
        let saved = library.save_record(id, CONTAINER, title, &serde_json::json!({ "databases": members }), "", expected_revision)?;
        for member in members {
            let other = store.database(member)?.and_then(|d| d.schema.container).filter(|c| *c != saved.id);
            if let Some(other) = other
                && let Some(old) = library.workspace_record(&other)?.filter(|r| r.kind == CONTAINER)
            {
                let rest: Vec<String> = members_of(&old).into_iter().filter(|m| m != member).collect();
                library.save_record(Some(&old.id), CONTAINER, &old.title, &serde_json::json!({ "databases": rest }), "", Some(old.revision))?;
            }
            self.point(store, member, Some(&saved.id))?;
        }
        for gone in before.iter().filter(|m| !members.contains(m)) {
            if store.database(gone)?.and_then(|d| d.schema.container).as_deref() == Some(saved.id.as_str()) {
                self.point(store, gone, None)?;
            }
        }
        Ok(saved)
    }

    /// A new table database at the end of a container (the switcher's "New table").
    pub fn add_table(&self, store: &Store, library: &dyn Records, id: &str, title: &str) -> Result<serde_json::Value, String> {
        let container = library.workspace_record(id)?.filter(|r| r.kind == CONTAINER).ok_or("No such container")?;
        let table = self.create(store, library, title)?;
        let mut members = members_of(&container);
        members.push(table.id.clone());
        let saved = self.save_container(store, library, Some(id), &container.title, &members, Some(container.revision))?;
        Ok(serde_json::json!({ "container": saved, "database": table }))
    }

    /// A table's pointer at its container, set or cleared; open tabs hear of it.
    fn point(&self, store: &Store, table: &str, container: Option<&str>) -> Result<(), String> {
        if let Some(revision) = store.set_database_container(table, container)? {
            self.invalidate(table)?;
            crate::events::database_changed(table, revision, None);
        }
        Ok(())
    }

    /// The idle sweep's repair of containers (B1): a table pointing at a container that is gone
    /// or no longer lists it stops pointing; a container's member that is gone leaves its list;
    /// a member that does not point back is pointed.
    pub fn repair_containers(&self, store: &Store, library: &dyn Records) -> Result<(), String> {
        let mut containers = std::collections::BTreeSet::new();
        for id in store.database_ids()? {
            key_store::priority::yield_if_needed();
            let Some(container) = store.database(&id)?.and_then(|d| d.schema.container) else { continue };
            match library.workspace_record(&container)?.filter(|r| r.kind == CONTAINER) {
                Some(record) if members_of(&record).contains(&id) => { containers.insert(container); }
                _ => self.point(store, &id, None)?,
            }
        }
        for container in containers {
            let Some(record) = library.workspace_record(&container)? else { continue };
            let members = members_of(&record);
            let present: Vec<String> = members.iter().filter(|m| store.database(m).ok().flatten().is_some()).cloned().collect();
            if present.len() != members.len() {
                library.save_record(Some(&record.id), CONTAINER, &record.title, &serde_json::json!({ "databases": present }), "", Some(record.revision))?;
            }
            for member in &present {
                self.point(store, member, Some(&container))?;
            }
        }
        Ok(())
    }

    /// A container and its member databases still there (their records, in order).
    pub fn container(&self, library: &dyn Records, id: &str) -> Result<serde_json::Value, String> {
        let record = library.workspace_record(id)?.filter(|r| r.kind == CONTAINER).ok_or("No such container")?;
        let members = members_of(&record);
        let found = library.full_records_by_id(&members, false)?;
        let databases: Vec<&WorkspaceRecord> = members.iter().filter_map(|m| found.iter().find(|r| &r.id == m && r.kind == "database")).collect();
        Ok(serde_json::json!({ "container": record, "databases": databases }))
    }

    /// The global task index (B2): every task-role database's rows, each with its
    /// database's title, and those databases' records (to open one). Rows of databases that are
    /// gone or in the bin are left out.
    pub fn tasks(&self, store: &Store, library: &dyn Records, filter: &key_store::databases::TaskFilter) -> Result<serde_json::Value, String> {
        let tasks = key_store::databases::Tasks(store).list(filter)?;
        let mut ids: Vec<String> = tasks.iter().map(|t| t.database_id.clone()).collect();
        ids.sort();
        ids.dedup();
        let found = library.full_records_by_id(&ids, false)?;
        // Each database's done column and revision, so a task can be ticked off with `database.apply`.
        let mut schemas = std::collections::HashMap::new();
        for id in &ids {
            if let Some(database) = store.database(id)? {
                schemas.insert(id.clone(), (database.schema.roles.done.clone(), database.revision));
            }
        }
        let listed: Vec<serde_json::Value> = tasks
            .into_iter()
            .filter_map(|task| {
                let record = found.iter().find(|r| r.id == task.database_id && r.kind == "database")?;
                let (done_column, revision) = schemas.get(&task.database_id)?;
                let mut value = serde_json::to_value(&task).ok()?;
                value["databaseTitle"] = serde_json::Value::String(record.title.clone());
                value["doneColumn"] = serde_json::json!(done_column);
                value["databaseRevision"] = serde_json::json!(revision);
                Some(value)
            })
            .collect();
        let databases: Vec<&WorkspaceRecord> = found.iter().filter(|r| r.kind == "database" && schemas.contains_key(&r.id)).collect();
        Ok(serde_json::json!({ "tasks": listed, "databases": databases }))
    }

    /// Saves a shared type (B3); adopting databases whose mapped fields went are written too.
    pub fn save_type(&self, store: &Store, shared: &key_store::databases::SharedType, expected_revision: Option<u64>) -> Result<key_store::databases::SharedType, String> {
        let types = key_store::databases::Types(store);
        let saved = types.save(shared, expected_revision)?;
        for id in types.adopters(&saved.id)? {
            self.invalidate(&id)?;
        }
        Ok(saved)
    }

    /// Creates or updates a view of a shared type: a workspace record of kind `view` naming
    /// the type and the view's spec (filter, sorts, hidden fields).
    pub fn save_type_view(&self, store: &Store, library: &dyn Records, id: Option<&str>, title: &str, type_id: &str, spec: &ViewSpec, expected_revision: Option<i64>) -> Result<WorkspaceRecord, String> {
        if key_store::databases::Types(store).get(type_id)?.is_none() {
            return Err("No such type".into());
        }
        if let Some(id) = id && library.workspace_record(id)?.is_some_and(|r| r.kind != TYPE_VIEW) {
            return Err("Not a view of a type".into());
        }
        let properties = serde_json::json!({ "type": type_id, "view": spec });
        library.save_record(id, TYPE_VIEW, title.trim(), &properties, "", expected_revision)
    }

    /// A window of a view of a shared type: the rows of every database that adopts it, through
    /// the same view code as one database's (`view` overrides the stored spec), each with its
    /// database.
    pub fn type_view(&self, store: &Store, library: &dyn Records, id: &str, view: Option<&ViewSpec>, offset: usize, limit: usize) -> Result<serde_json::Value, String> {
        let record = library.workspace_record(id)?.filter(|r| r.kind == TYPE_VIEW).ok_or("No such view")?;
        let type_id = record.properties.get("type").and_then(serde_json::Value::as_str).ok_or("The view names no type")?.to_string();
        let stored: ViewSpec = record.properties.get("view").cloned().map(serde_json::from_value).transpose().map_err(|e| e.to_string())?.unwrap_or_default();
        let spec = ViewSpec { bounded_relations: true, ..view.cloned().unwrap_or(stored) };
        let types = key_store::databases::Types(store);
        let shared = types.get(&type_id)?.ok_or("The view's type was deleted")?;
        let (mut snapshot, owners) = types.snapshot(&type_id)?;
        let window = snapshot.window(&spec, offset, limit)?;
        let databases: serde_json::Map<String, serde_json::Value> = window.rows.iter().filter_map(|r| owners.get(&r.id).map(|d| (r.id.clone(), serde_json::Value::String(d.clone())))).collect();
        let mut ids: Vec<String> = owners.values().cloned().collect();
        ids.sort();
        ids.dedup();
        let titles: serde_json::Map<String, serde_json::Value> = library.full_records_by_id(&ids, false)?.into_iter().map(|r| (r.id, serde_json::Value::String(r.title))).collect();
        Ok(serde_json::json!({ "view": record, "type": shared, "window": window, "databases": databases, "databaseTitles": titles }))
    }

    /// Writes one field of a row shown in a view of a type, in the row's own database.
    pub fn type_view_set_cell(&self, store: &Store, library: &dyn Records, row_id: &str, field: &str, value: serde_json::Value) -> Result<DatabaseApplyResult, String> {
        let (database, revision, op) = key_store::databases::Types(store).cell_op(row_id, field, value)?;
        self.apply(store, library, &database, revision, &[op])
    }

    /// Run one auto-add rule (its automation's step); returns the database when it changed.
    pub fn run_auto_add_rule(&self, store: &Store, library: &dyn Records, id: &str, rule: &str) -> Result<Vec<String>, String> {
        let lifecycle = self.0.lifecycle.lock().map_err(|_| "Database lifecycle lock poisoned")?;
        if library.workspace_record(id)?.is_none() {
            return Ok(Vec::new());
        }
        let Some(result) = store.database_run_auto_add_rule(id, rule)? else { return Ok(Vec::new()) };
        self.invalidate(id)?;
        drop(lifecycle);
        crate::events::database_changed(id, result.revision, Some(added(&result.added)));
        Ok(vec![id.to_string()])
    }

    /// Run every database's auto-add rules once, at idle priority; returns the databases changed.
    pub fn run_auto_add(&self, store: &Store, library: &dyn Records) -> Result<Vec<String>, String> {
        let mut changed = Vec::new();
        for id in store.databases_with_auto_add()? {
            key_store::priority::yield_if_needed();
            let lifecycle = self.0.lifecycle.lock().map_err(|_| "Database lifecycle lock poisoned")?;
            if library.workspace_record(&id)?.is_none() {
                continue;
            }
            let result = store.database_run_auto_add(&id)?;
            if let Some(result) = result {
                self.invalidate(&id)?;
                drop(lifecycle);
                crate::events::database_changed(&id, result.revision, Some(added(&result.added)));
                changed.push(id);
            }
        }
        Ok(changed)
    }

    /// Track the tab's residency without loading rows. Putting it away also cancels
    /// pending loads so an old request cannot immediately recreate the snapshot.
    pub fn set_residency(
        &self,
        library: &dyn Records,
        id: &str,
        residency: Residency,
    ) -> Result<(), String> {
        let _lifecycle = self
            .0
            .lifecycle
            .lock()
            .map_err(|_| "Database lifecycle lock poisoned")?;
        let record = library
            .workspace_record(id)?
            .ok_or("Unknown workspace record")?;
        if record.kind != "database"
            || record.properties.get("table") != Some(&serde_json::json!(true))
        {
            return Err("Not a table database".into());
        }
        let mut cache = self
            .0
            .cache
            .lock()
            .map_err(|_| "Database cache lock poisoned")?;
        match residency {
            Residency::PutAway => {
                cache.residency.remove(id);
                let version = cache.discard_versions.entry(id.to_string()).or_default();
                *version = version.wrapping_add(1);
                cache.entries.remove(id);
            }
            Residency::Shown | Residency::Warm => {
                cache.residency.insert(id.to_string(), residency);
                if let Some(entry) = cache.entries.get_mut(id) {
                    entry.shown = residency == Residency::Shown;
                    entry.last_used = Instant::now();
                }
                cache.enforce_budget(None);
            }
        }
        self.0.changed.notify_all();
        Ok(())
    }

    /// Journal replay may restore rows in any database; discard snapshots after
    /// replay even on error, since a multi-part replay may already have changed data.
    pub fn journal_step<T>(
        &self,
        operation: impl FnOnce() -> Result<T, String>,
    ) -> Result<T, String> {
        let result = operation();
        let mut cache = self
            .0
            .cache
            .lock()
            .map_err(|_| "Database cache lock poisoned")?;
        cache.epoch = cache.epoch.wrapping_add(1);
        cache.entries.clear();
        cache.repair_started.clear();
        self.0.changed.notify_all();
        result
    }
    pub fn row(
        &self,
        store: &Store,
        library: &dyn Records,
        database_id: &str,
        row_id: &str,
        viewer: Option<&str>,
    ) -> Result<Option<key_store::databases::DatabaseRow>, String> {
        let _guard = self
            .0
            .lifecycle
            .lock()
            .map_err(|_| "Database lifecycle lock poisoned")?;
        Self::ensure_schema(store, library, database_id)?;
        let Some(mut row) = store.database_row(database_id, row_id)? else {
            return Ok(None);
        };
        let schema = store
            .database(database_id)?
            .ok_or("Unknown database")?
            .schema;
        let mut public = SnapshotRow {
            id: row.id.clone(),
            parent_id: row.parent_id.clone(),
            child_count: 0,
            child_done: 0,
            depth: 0,
            context: false,
            rank: row.rank.clone(),
            subject: row.subject.clone(),
            cells: row.cells.clone(),
            revision: row.revision,
            created_at: row.created_at,
            updated_at: row.updated_at,
        };
        if schema.columns.iter().any(|column| column.kind == "formula") {
            let plan = RowFormulaPlan::new(&schema);
            let subjects = hydrate_formula_inputs(store, library, &plan, &schema, std::slice::from_mut(&mut public))?;
            let mut cache = RowFormulaCache::new(plan);
            let ids = cache.column_ids().map(str::to_string).collect::<Vec<_>>();
            let values = cache.values(&public, &subjects[0], crate::events::generation(), 0).to_vec();
            for (id, value) in ids.into_iter().zip(values) { public.cells.insert(id, value); }
        } else {
            hydrate_lookups(store, library, &schema, std::slice::from_mut(&mut public))?;
        }
        // A row opened on its own shows blind person cells as a window does: the viewer's own
        // entry (everyone's to those the column reveals to), the others counted, never read.
        key_store::databases::mask_person_cells(&schema, &mut public.cells, viewer.unwrap_or(""));
        row.cells = public.cells;
        Ok(Some(row))
    }
    pub fn delete(
        &self,
        store: &Store,
        library: &dyn Records,
        id: &str,
    ) -> Result<bool, String> {
        let lifecycle = self
            .0
            .lifecycle
            .lock()
            .map_err(|_| "Database lifecycle lock poisoned")?;
        let deleted = library.delete_table_record(id)?;
        let cleanup = if deleted {
            store.delete_database(id).map(|_| ())
        } else {
            Ok(())
        };
        if deleted {
            let mut cache = self
                .0
                .cache
                .lock()
                .map_err(|_| "Database cache lock poisoned")?;
            cache.entries.remove(id);
            cache.residency.remove(id);
            cache.repair_started.remove(id);
            let version = cache.discard_versions.entry(id.to_string()).or_default();
            *version = version.wrapping_add(1);
            self.0.changed.notify_all();
        }
        drop(lifecycle);
        if deleted {
            self.schedule_sweep(store.clone(), library.to_arc())?;
        }
        cleanup?;
        Ok(deleted)
    }
}

// Discard deleted or non-database records before applying the result limit.
fn append_find_rows(
    library: &dyn Records,
    rows: &mut Vec<key_store::find::Found>,
    seen: &mut std::collections::HashSet<(String, Option<String>)>,
    batch: Vec<key_store::find::Found>,
    limit: usize,
) -> Result<(), String> {
    let ids = batch.iter().map(|row| row.id.clone()).collect::<Vec<_>>();
    let titles = library.records_by_id(&ids)?.into_iter()
        .filter(|record| record.kind == "database")
        .map(|record| (record.id, record.title))
        .collect::<HashMap<_, _>>();
    for mut row in batch {
        if let Some(title) = titles.get(&row.id) {
            if seen.insert((row.id.clone(), row.anchor.clone())) {
                row.detail = Some(title.clone());
                rows.push(row);
                if rows.len() == limit { break; }
            }
        }
    }
    Ok(())
}

pub fn find_rows(
    store: &Store,
    library: &dyn Records,
    text: &str,
    limit: usize,
) -> Result<Vec<key_store::find::Found>, String> {
    let limit = limit.min(200);
    if limit == 0 { return Ok(Vec::new()); }
    let mut rows = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let mut offset = 0;
    loop {
        let batch = store.find_database_rows_by_subject_title_page(text, 200, offset)?;
        let count = batch.len();
        append_find_rows(library, &mut rows, &mut seen, batch, limit)?;
        if rows.len() >= limit || count < 200 { break; }
        offset = offset.saturating_add(count);
        if key_store::priority::current() != key_store::priority::Class::Interactive {
            key_store::priority::yield_if_needed();
        }
    }
    let mut record_offset = 0;
    while rows.len() < limit && !text.trim().is_empty() {
        let records = library.record_titles(text, 500, record_offset)?;
        let count = records.len();
        let records: Vec<_> = records.into_iter().map(|(id, title)| PageRecord { id, kind:String::new(), title }).collect();
        let mut row_offset = 0;
        loop {
            let batch = store.find_database_rows_for_record_subjects_page(&records, 200, row_offset)?;
            let row_count = batch.len();
            append_find_rows(library, &mut rows, &mut seen, batch, limit)?;
            if rows.len() >= limit || row_count < 200 { break; }
            row_offset = row_offset.saturating_add(row_count);
            if key_store::priority::current() != key_store::priority::Class::Interactive {
                key_store::priority::yield_if_needed();
            }
        }
        if count < 500 { break; }
        record_offset = record_offset.saturating_add(count);
        if key_store::priority::current() != key_store::priority::Class::Interactive {
            key_store::priority::yield_if_needed();
        }
    }
    let mut offset = 0;
    while rows.len() < limit {
        let batch = store.find_database_rows_page(text, 200, offset)?;
        let count = batch.len();
        append_find_rows(library, &mut rows, &mut seen, batch, limit)?;
        if rows.len() >= limit || count < 200 { break; }
        offset = offset.saturating_add(count);
        if key_store::priority::current() != key_store::priority::Class::Interactive {
            key_store::priority::yield_if_needed();
        }
    }
    let row_ids = rows.iter().filter_map(|row| row.anchor.as_deref()?.strip_prefix("row:").map(str::to_owned)).collect::<Vec<_>>();
    let subjects = store.database_row_search_subjects(&row_ids)?;
    let refs = row_ids.iter().filter_map(|id| subjects.get(id).cloned()).collect::<Vec<_>>();
    let resolved = resolve(store, library, &refs)?.into_iter().map(|end| ((end.kind, end.id), (end.title, end.exists))).collect::<HashMap<_, _>>();
    for row in &mut rows {
        if let Some(subject) = row.anchor.as_deref().and_then(|anchor| anchor.strip_prefix("row:")).and_then(|id| subjects.get(id)) {
            if let Some((title, true)) = resolved.get(&(subject.kind.clone(), subject.id.clone())) {
                row.title = title.clone();
            }
        }
    }
    Ok(rows)
}

pub fn link_targets_with_rows(
    store: &Store,
    library: &dyn Records,
    text: &str,
    kinds: &[String],
    limit: usize,
) -> Result<Vec<key_store::LinkTarget>, String> {
    let mut targets = store.link_targets(text, kinds, limit)?;
    if kinds.is_empty() || kinds.iter().any(|kind| kind == "record") {
        targets.extend(find_rows(store, library, text, limit)?.into_iter().map(|row| {
            key_store::LinkTarget {
                item: ItemRef::new(&row.kind, &row.id, row.anchor.as_deref()),
                title: row.title,
                detail: row.detail,
                context: None,
                color: None,
                page: None,
                updated_at: 0,
            }
        }));
    }
    Ok(targets)
}

/// Resolve database-row endpoints, including bound row titles, for link listings.
pub fn item_links(
    store: &Store,
    library: &dyn Records,
    kind: &str,
    id: &str,
) -> Result<key_store::ItemLinks, String> {
    let mut links = store.item_links(kind, id)?;
    let refs: Vec<_> = links.outgoing.iter().chain(&links.backlinks)
        .flat_map(|link| [&link.from, &link.to].into_iter().chain(link.via.iter()))
        .filter(|end| end.kind == "record" && end.anchor.as_deref().is_some_and(|anchor| anchor.starts_with("row:")))
        .map(|end| ItemRef::new(&end.kind, &end.id, end.anchor.as_deref()))
        .collect::<std::collections::HashSet<_>>().into_iter().collect();
    let resolved: HashMap<_, _> = refs.iter().cloned().zip(resolve(store, library, &refs)?).collect();
    for link in links.outgoing.iter_mut().chain(&mut links.backlinks) {
        for end in [&mut link.from, &mut link.to].into_iter().chain(link.via.iter_mut()) {
            if let Some(found) = resolved.get(&ItemRef::new(&end.kind, &end.id, end.anchor.as_deref())) {
                *end = found.clone();
            }
        }
        link.broken |= !link.to.exists;
    }
    Ok(links)
}

/// An item as the item view shows it: its resolved end, key facts (with the items they
/// name resolved), and its own links and backlinks. A database row's links are its own.
pub fn item_view(store: &Store, library: &dyn Records, item: &ItemRef) -> Result<serde_json::Value, String> {
    let facts = store.item_facts(item)?;
    let links = item_links(store, library, &item.kind, &item.id)?;
    let anchor = item.anchor.clone();
    let mine = |end: &LinkEnd| anchor.is_none() || end.anchor == anchor;
    let outgoing: Vec<_> = links.outgoing.into_iter().filter(|l| mine(&l.from) && !l.broken).collect();
    let backlinks: Vec<_> = links.backlinks.into_iter().filter(|l| mine(&l.to) && !l.broken).collect();
    let mut refs: Vec<ItemRef> = vec![item.clone()];
    for fact in &facts {
        for r in &fact.refs {
            if !refs.contains(r) {
                refs.push(r.clone());
            }
        }
    }
    let resolved = resolve(store, library, &refs)?;
    Ok(serde_json::json!({
        "item": resolved.first(),
        "facts": facts,
        "resolvedRefs": &resolved[1.min(resolved.len())..],
        "outgoing": outgoing,
        "backlinks": backlinks,
    }))
}

fn hydrate_lookups(
    store: &Store,
    library: &dyn Records,
    schema: &Schema,
    rows: &mut [SnapshotRow],
) -> Result<(), String> {
    store.hydrate_database_rollups_with(schema, rows, |schema, plan, targets| {
        hydrate_formula_inputs_inner(store, library, plan, schema, targets, false)
    })?;
    hydrate_subject_lookups(store, library, schema, rows)
}

fn hydrate_subject_lookups(
    store: &Store,
    library: &dyn Records,
    schema: &Schema,
    rows: &mut [SnapshotRow],
) -> Result<(), String> {
    // Lookups and plugin field columns are read from the row's subject.
    if !schema.columns.iter().any(|column| key_store::databases::subject_derived(&column.kind)) {
        return Ok(());
    }
    store.hydrate_database_lookups(schema, rows)?;
    let ids = rows
        .iter()
        .filter_map(|row| row.subject.as_ref())
        .filter(|subject| subject.kind == "record")
        .map(|subject| subject.id.clone())
        .collect::<std::collections::HashSet<_>>()
        .into_iter()
        .collect::<Vec<_>>();
    let include_body = schema.columns.iter().any(|column| {
        column.kind == "lookup"
            && column
                .config
                .get("field")
                .and_then(serde_json::Value::as_str)
                == Some("body")
    });
    let records = library
        .full_records_by_id(&ids, include_body)?
        .into_iter()
        .map(|record| {
            serde_json::to_value(&record)
                .map(|value| (record.id, value))
                .map_err(|error| error.to_string())
        })
        .collect::<Result<HashMap<_, _>, _>>()?;
    for row in rows {
        let Some(subject) = row
            .subject
            .as_ref()
            .filter(|subject| subject.kind == "record")
        else {
            continue;
        };
        let Some(record) = records.get(&subject.id) else {
            continue;
        };
        for column in schema
            .columns
            .iter()
            .filter(|column| column.kind == "lookup")
        {
            let value = if let Some(property) = column
                .config
                .get("property")
                .and_then(serde_json::Value::as_str)
            {
                record
                    .get("properties")
                    .and_then(|properties| properties.get(property))
            } else {
                column
                    .config
                    .get("field")
                    .and_then(serde_json::Value::as_str)
                    .and_then(|field| record.get(field))
            };
            if let Some(value) = value {
                row.cells.insert(column.id.clone(), value.clone());
            }
        }
    }
    Ok(())
}

fn hydrate_formula_inputs(
    store: &Store,
    library: &dyn Records,
    plan: &RowFormulaPlan,
    schema: &Schema,
    rows: &mut [SnapshotRow],
) -> Result<Vec<SubjectFormulaFields>, String> {
    hydrate_formula_inputs_inner(store, library, plan, schema, rows, true)
}

fn hydrate_formula_inputs_inner(
    store: &Store,
    library: &dyn Records,
    plan: &RowFormulaPlan,
    schema: &Schema,
    rows: &mut [SnapshotRow],
    include_rollups: bool,
) -> Result<Vec<SubjectFormulaFields>, String> {
    let fields = plan.subject_fields();
    let mut lookup_schema = schema.clone();
    for (index, field) in fields.iter().enumerate() {
        let key = key_store::formula_catalog::field(field).map_or(field.as_str(), |item| item.id);
        for (part, config) in [
            ("field", serde_json::json!({"field": key})),
            ("property", serde_json::json!({"property": field})),
        ] {
            lookup_schema.columns.push(Column {
                id: format!("$formula:{index}:{part}"),
                name: field.clone(),
                kind: "lookup".into(),
                config,
            });
        }
    }
    if include_rollups {
        hydrate_lookups(store, library, &lookup_schema, rows)?;
    } else {
        hydrate_subject_lookups(store, library, &lookup_schema, rows)?;
    }
    let sources = store.database_formula_source_fields(plan, rows)?;
    let mut result = Vec::with_capacity(rows.len());
    for row in rows {
        let mut subject = row
            .subject
            .as_ref()
            .filter(|item| item.kind == "source")
            .and_then(|item| sources.get(&item.id).cloned())
            .unwrap_or_default();
        if row
            .subject
            .as_ref()
            .is_some_and(|item| item.kind != "source")
        {
            for (index, field) in fields.iter().enumerate() {
                let value = row
                    .cells
                    .remove(&format!("$formula:{index}:field"))
                    .filter(|value| !value.is_null())
                    .or_else(|| row.cells.remove(&format!("$formula:{index}:property")));
                if let Some(value) = value {
                    subject.insert(field.clone(), RowFormulaPlan::subject_value(&value));
                }
            }
        }
        for index in 0..fields.len() {
            row.cells.remove(&format!("$formula:{index}:field"));
            row.cells.remove(&format!("$formula:{index}:property"));
        }
        result.push(subject);
    }
    Ok(result)
}

pub fn resolve(
    store: &Store,
    library: &dyn Records,
    refs: &[ItemRef],
) -> Result<Vec<LinkEnd>, String> {
    if refs.is_empty() {
        return Ok(Vec::new());
    }
    let ids: Vec<String> = refs
        .iter()
        .filter(|item| item.kind == "record")
        .map(|item| item.id.clone())
        .collect::<std::collections::HashSet<_>>()
        .into_iter()
        .collect();
    let records = library
        .records_by_id(&ids)?
        .into_iter()
        .map(|record| PageRecord {
            id: record.id,
            kind: record.kind,
            title: record.title,
        })
        .collect::<Vec<_>>();
    let mut ends = store.resolve_item_refs_with_records(refs, &records)?;
    let row_ids: Vec<_> = ends.iter().filter(|end| end.kind == "record" && end.exists)
        .filter_map(|end| end.anchor.as_deref()?.strip_prefix("row:").map(str::to_owned))
        .collect();
    if !row_ids.is_empty() {
        let subjects = store.database_row_search_subjects(&row_ids)?;
        let refs: Vec<_> = subjects.values().cloned().collect();
        let resolved: HashMap<_, _> = resolve(store, library, &refs)?.into_iter()
            .map(|end| ((end.kind.clone(), end.id.clone()), end)).collect();
        for end in &mut ends {
            let subject = end.anchor.as_deref().and_then(|anchor| anchor.strip_prefix("row:"))
                .and_then(|id| subjects.get(id));
            if let Some(subject) = subject {
                if let Some(target) = resolved.get(&(subject.kind.clone(), subject.id.clone())).filter(|target| target.exists) {
                    end.anchor_label = Some(target.title.clone());
                }
            }
        }
    }
    Ok(ends)
}

#[cfg(test)]
mod tests {
    include!("database_fanout_test.rs");
    include!("database_paging_test.rs");
    use super::*;
    use serde_json::json;

    #[test]
    fn backlinks_resolve_database_names_and_bound_row_titles() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Tasks").unwrap();
        let subject = store.insert_source(serde_json::from_value(json!({"kind":"reference", "title":"Original subject"})).unwrap()).unwrap();
        let target = store.insert_source(serde_json::from_value(json!({"kind":"reference", "title":"Target"})).unwrap()).unwrap();
        let mut schema = default_schema();
        schema.columns.push(Column { id:"related".into(), name:"Related".into(), kind:"relation".into(), config:json!({}) });
        store.save_database_schema(&table.id, &schema).unwrap();
        store.save_database_row(&table.id, Some("row"), "A", Some(&ItemRef::new("source", &subject.id, None)),
            json!({"related":[{"kind":"source", "id":target.id}]}).as_object().unwrap(), "").unwrap();
        let links = item_links(&store, &library, "source", &target.id).unwrap();
        let from = &links.backlinks[0].from;
        assert_eq!((&from.title, from.anchor_label.as_deref(), from.exists), (&"Tasks".to_string(), Some("Original subject"), true));
        store.update_source(&subject.id, json!({"title":"Renamed subject"}).as_object().unwrap()).unwrap();
        let renamed = library.save_record(Some(&table.id), "database", "Projects", &table.properties, "", Some(table.revision)).unwrap();
        let links = item_links(&store, &library, "source", &target.id).unwrap();
        let from = &links.backlinks[0].from;
        assert_eq!((&from.title, from.anchor_label.as_deref()), (&renamed.title, Some("Renamed subject")));
    }

    #[test]
    fn formula_windows_resolve_bound_sources_and_refresh_after_generation_changes() {
        use key_store::databases::ViewSort;
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Table").unwrap();
        let a = store.insert_source(serde_json::from_value(json!({"kind":"reference","title":"Alpha","year":2020})).unwrap()).unwrap();
        let b = store.insert_source(serde_json::from_value(json!({"kind":"reference","title":"Beta","year":2021})).unwrap()).unwrap();
        let mut schema = default_schema();
        schema.columns.push(Column { id: "score".into(), name: "Score".into(), kind: "number".into(), config: json!({}) });
        schema.columns.push(Column { id: "formula".into(), name: "Total".into(), kind: "formula".into(), config: json!({"formula":"{Score} + {Year}"}) });
        store.save_database_schema(&table.id, &schema).unwrap();
        for (id, rank, source, score) in [("a", "A", &a, 4), ("b", "B", &b, 1)] {
            store.save_database_row(&table.id, Some(id), rank, Some(&ItemRef::new("source", &source.id, None)), json!({"score":score}).as_object().unwrap(), "body").unwrap();
        }
        let sort = ViewSpec { sorts: vec![ViewSort { column: "formula".into(), descending: false }], ..Default::default() };
        let first = lifecycle.window(&store, &library, &table.id, &sort, 0, 2).unwrap();
        assert_eq!(first.rows.iter().map(|row| (row.id.as_str(), row.cells["formula"].clone())).collect::<Vec<_>>(), vec![("b", json!(2022)), ("a", json!(2024))]);
        assert_eq!(lifecycle.row(&store, &library, &table.id, "a", None).unwrap().unwrap().cells["formula"], json!(2024));
        store.update_source(&a.id, json!({"year":2010}).as_object().unwrap()).unwrap();
        crate::events::library_changed();
        let updated = lifecycle.window(&store, &library, &table.id, &sort, 0, 2).unwrap();
        assert_eq!(updated.rows.iter().map(|row| row.id.as_str()).collect::<Vec<_>>(), vec!["a", "b"]);
        assert_eq!(updated.rows[0].cells["formula"], json!(2014));
        assert!(!store.database_row(&table.id, "a").unwrap().unwrap().cells.contains_key("formula"));
    }

    #[test]
    fn nested_windows_order_filter_collapse_and_group_roots() {
        use key_store::databases::{DatabaseOp, ViewSort};
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Tree").unwrap();
        let mut schema = default_schema();
        schema.columns.push(Column { id: "group".into(), name: "Group".into(), kind: "text".into(), config: json!({}) });
        store.save_database_schema(&table.id, &schema).unwrap();
        let title = schema.title_column.clone();
        let revision = store.database(&table.id).unwrap().unwrap().revision;
        let ops: Vec<DatabaseOp> = serde_json::from_value(json!([
            {"type":"addRow","rowId":"root-a","rank":"A","cells":{(title.clone()):"Root A", "group":"B"}},
            {"type":"addRow","rowId":"root-b","rank":"B","cells":{(title.clone()):"Root B", "group":"A"}},
            {"type":"addRow","rowId":"child-z","rank":"C","parentId":"root-a","cells":{(title.clone()):"Zebra", "group":"A"}},
            {"type":"addRow","rowId":"child-a","rank":"D","parentId":"root-a","cells":{(title.clone()):"Apple", "group":"A"}},
            {"type":"addRow","rowId":"grand","rank":"E","parentId":"child-z","cells":{(title.clone()):"Needle", "group":"A"}}
        ])).unwrap();
        store.apply_database_ops(&table.id, revision, &ops).unwrap();
        let view = ViewSpec { nested: true, group: Some("group".into()),
            sorts: vec![ViewSort { column: title, descending: false }], ..Default::default() };
        let window = lifecycle.window(&store, &library, &table.id, &view, 0, 10).unwrap();
        assert_eq!(window.rows.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), ["root-b", "root-a", "child-a", "child-z", "grand"]);
        assert_eq!(window.rows.iter().map(|r| r.depth).collect::<Vec<_>>(), [0, 0, 1, 1, 2]);
        assert_eq!(window.groups.iter().map(|g| (g.value.clone(), g.count, g.offset)).collect::<Vec<_>>(), [(json!("A"), 1, 0), (json!("B"), 4, 1)]);
        assert_eq!(window.rows[1].child_count, 2);
        let page = lifecycle.window(&store, &library, &table.id, &view, 2, 2).unwrap();
        assert_eq!(page.total, 5);
        assert_eq!(page.rows.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), ["child-a", "child-z"]);
        let filtered = ViewSpec { search: "Needle".into(), group: None, ..view.clone() };
        let window = lifecycle.window(&store, &library, &table.id, &filtered, 0, 10).unwrap();
        assert_eq!(window.rows.iter().map(|r| (r.id.as_str(), r.context)).collect::<Vec<_>>(), [("root-a", true), ("child-z", true), ("grand", false)]);
        assert_eq!(window.rows[0].child_count, 2);
        let collapsed = ViewSpec { collapsed_rows: vec!["child-z".into()], ..filtered };
        let window = lifecycle.window(&store, &library, &table.id, &collapsed, 0, 10).unwrap();
        assert_eq!(window.total, 2);
        assert_eq!(window.rows.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), ["root-a", "child-z"]);
        let revision = store.database(&table.id).unwrap().unwrap().revision;
        lifecycle.apply(&store, &library, &table.id, revision, &[DatabaseOp::SetParent {
            row_id: "child-z".into(), parent_id: Some("root-b".into()), after: None,
        }]).unwrap();
        let window = lifecycle.window(&store, &library, &table.id, &view, 0, 10).unwrap();
        assert_eq!(window.rows.iter().map(|r| (r.id.as_str(), r.depth)).collect::<Vec<_>>(), [("root-b", 0), ("child-z", 1), ("grand", 2), ("root-a", 0), ("child-a", 1)]);
        assert_eq!(window.rows[0].child_count, 1);
    }

    #[test]
    fn window_counts_direct_children_outside_the_window_and_after_edits() {
        use key_store::databases::DatabaseOp;
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Tree").unwrap();
        let revision = store.database(&table.id).unwrap().unwrap().revision;
        let ops: Vec<DatabaseOp> = serde_json::from_value(json!([
            {"type":"addRow","rowId":"parent","rank":"A"},
            {"type":"addRow","rowId":"child","rank":"B","parentId":"parent"},
            {"type":"addRow","rowId":"grandchild","rank":"C","parentId":"child"},
            {"type":"addRow","rowId":"other","rank":"D"}
        ])).unwrap();
        store.apply_database_ops(&table.id, revision, &ops).unwrap();
        let first = lifecycle.window(&store, &library, &table.id, &ViewSpec::default(), 0, 1).unwrap();
        assert_eq!(first.rows[0].id, "parent");
        assert_eq!(first.rows[0].child_count, 1);
        let serialized = serde_json::to_value(&first.rows[0]).unwrap();
        assert_eq!(serialized["childCount"], 1);
        assert_eq!(serialized["depth"], 0);
        assert_eq!(serialized["context"], false);
        let revision = store.database(&table.id).unwrap().unwrap().revision;
        lifecycle.apply(&store, &library, &table.id, revision, &[DatabaseOp::SetParent {
            row_id: "child".into(), parent_id: None, after: None,
        }]).unwrap();
        let next = lifecycle.window(&store, &library, &table.id, &ViewSpec::default(), 0, 4).unwrap();
        let parent = next.rows.iter().find(|row| row.id == "parent").unwrap();
        let child = next.rows.iter().find(|row| row.id == "child").unwrap();
        assert_eq!(parent.child_count, 0);
        assert_eq!(child.child_count, 1);
    }

    #[test]
    fn parent_filter_windows_follow_parent_edits() {
        use key_store::databases::{DatabaseOp, ViewFilter};
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Tree").unwrap();
        let revision = store.database(&table.id).unwrap().unwrap().revision;
        let ops: Vec<DatabaseOp> = serde_json::from_value(json!([
            {"type":"addRow","rowId":"parent","rank":"A"},
            {"type":"addRow","rowId":"child","rank":"B","parentId":"parent"},
            {"type":"addRow","rowId":"other","rank":"C"}
        ])).unwrap();
        store.apply_database_ops(&table.id, revision, &ops).unwrap();
        let view = ViewSpec {
            filter: Some(ViewFilter::Condition {
                column: "$parent".into(), op: "is".into(), value: json!("parent"),
            }),
            ..Default::default()
        };
        let first = lifecycle.window(&store, &library, &table.id, &view, 0, 1).unwrap();
        assert_eq!(first.total, 1);
        assert_eq!(first.rows[0].id, "child");
        let revision = store.database(&table.id).unwrap().unwrap().revision;
        lifecycle.apply(&store, &library, &table.id, revision, &[DatabaseOp::SetParent {
            row_id: "child".into(), parent_id: None, after: None,
        }]).unwrap();
        let next = lifecycle.window(&store, &library, &table.id, &view, 0, 1).unwrap();
        assert_eq!(next.total, 0);
    }

    #[test]
    fn database_find_pages_past_missing_databases_and_duplicate_hits() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Visible").unwrap();
        let mut schema = default_schema();
        schema.columns.push(Column { id:"text".into(), name:"Text".into(), kind:"text".into(), config:json!({}) });
        store.save_database_schema(&table.id, &schema).unwrap();
        store.create_database("missing", &schema).unwrap();
        let note = store.save_note(None, None, "Juniper", "", None).unwrap();
        let page = library.save_record(None, "page", "Tamarind", &json!({}), "", None).unwrap();
        for (id, reference) in [("z-note", ItemRef::new("note", &note.id, None)), ("z-page", ItemRef::new("record", &page.id, None))] {
            store.save_database_row(&table.id, Some(id), "A", Some(&reference), &Default::default(), "").unwrap();
        }
        for i in 0..201 {
            let ghost_note = store.save_note(None, None, "Juniper ghost", "", None).unwrap();
            let ghost_page = library.save_record(None, "page", "Tamarind ghost", &json!({}), "", None).unwrap();
            for (prefix, reference) in [("note", ItemRef::new("note", &ghost_note.id, None)), ("page", ItemRef::new("record", &ghost_page.id, None))] {
                store.save_database_row("missing", Some(&format!("a-{prefix}-{i:03}")), "A", Some(&reference), &Default::default(), "").unwrap();
            }
        }
        assert_eq!(find_rows(&store, &library, "juniper", 1).unwrap()[0].anchor.as_deref(), Some("row:z-note"));
        assert_eq!(find_rows(&store, &library, "tamarind", 1).unwrap()[0].anchor.as_deref(), Some("row:z-page"));

        store.save_database_row(&table.id, Some("z-cell-only"), "A", None, json!({"text":"sequoia"}).as_object().unwrap(), "").unwrap();
        for i in 0..199 {
            let duplicate = store.save_note(None, None, "Sequoia", "", None).unwrap();
            store.save_database_row(&table.id, Some(&format!("a-duplicate-{i:03}")), "A", Some(&ItemRef::new("note", &duplicate.id, None)), json!({"text":"sequoia"}).as_object().unwrap(), "").unwrap();
        }
        for i in 0..201 {
            store.save_database_row("missing", Some(&format!("b-missing-{i:03}")), "A", None, json!({"text":"sequoia"}).as_object().unwrap(), "").unwrap();
        }
        let results = find_rows(&store, &library, "sequoia", 200).unwrap();
        assert_eq!(results.len(), 200);
        assert!(results.iter().any(|row| row.anchor.as_deref() == Some("row:z-cell-only")));
    }

    #[test]
    fn database_find_resolves_row_details_and_honors_record_filters() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Birds").unwrap();
        let schema = default_schema();
        store.save_database_row(&table.id, Some("row"), "A", None,
            json!({schema.title_column.clone(): "Sparrow"}).as_object().unwrap(), "").unwrap();
        let rows = find_rows(&store, &library, "spar", 10).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].detail.as_deref(), Some("Birds"));
        let query = key_store::find::FindQuery { text: "spar".into(), titles_only: true, kinds: Some(vec!["record".into()]), ..Default::default() };
        let result = store.find_with_database_rows(&query, &[], &rows, None).unwrap();
        assert_eq!(result.titles.len(), 1);
        assert_eq!(result.titles[0].id, table.id);
        assert_eq!(result.titles[0].anchor.as_deref(), Some("row:row"));
        let targets = link_targets_with_rows(&store, &library, "spar", &[], 10).unwrap();
        let target = targets.iter().find(|target| target.item.anchor.as_deref() == Some("row:row")).unwrap();
        assert_eq!(target.title, "Sparrow");
        assert_eq!(target.detail.as_deref(), Some("Birds"));
        assert!(link_targets_with_rows(&store, &library, "spar", &["note".into()], 10).unwrap().is_empty());
        let note = store.save_note(None, None, "Subject name", "", None).unwrap();
        let mut schema = schema;
        schema.columns.push(Column { id: "text".into(), name: "Text".into(), kind: "text".into(), config: json!({}) });
        store.save_database_schema(&table.id, &schema).unwrap();
        store.save_database_row(&table.id, Some("bound"), "B", Some(&ItemRef::new("note", &note.id, None)), json!({"text":"subject oak canopy"}).as_object().unwrap(), "").unwrap();
        let bound = find_rows(&store, &library, "oak", 10).unwrap();
        assert_eq!(bound.len(), 1);
        assert_eq!(bound[0].title, "Subject name");
        let by_subject = find_rows(&store, &library, "subj", 10).unwrap();
        assert_eq!(by_subject.len(), 1);
        assert_eq!(by_subject[0].anchor.as_deref(), Some("row:bound"));
        assert_eq!(by_subject[0].detail.as_deref(), Some("Birds"));
        let target = link_targets_with_rows(&store, &library, "subj", &[], 10).unwrap();
        assert!(target.iter().any(|item| item.item.anchor.as_deref() == Some("row:bound") && item.detail.as_deref() == Some("Birds")));
        let page = library.save_record(None, "page", "Amber archive", &json!({}), "hidden orchid", None).unwrap();
        store.save_database_row(&table.id, Some("bound-record"), "C", Some(&ItemRef::new("record", &page.id, None)), &Default::default(), "").unwrap();
        let record_rows = find_rows(&store, &library, "amb arch", 10).unwrap();
        assert!(record_rows.iter().any(|row| row.anchor.as_deref() == Some("row:bound-record") && row.title == "Amber archive"));
        assert!(find_rows(&store, &library, "orchid", 10).unwrap().is_empty());
        library.save_record(Some(&page.id), "page", "Copper archive", &json!({}), "", Some(page.revision)).unwrap();
        assert!(find_rows(&store, &library, "amber", 10).unwrap().is_empty());
        assert!(find_rows(&store, &library, "copp arch", 10).unwrap().iter().any(|row| row.anchor.as_deref() == Some("row:bound-record")));
        let other = key_store::find::FindQuery { kinds: Some(vec!["note".into()]), ..query };
        assert!(store.find_with_database_rows(&other, &[], &rows, None).unwrap().titles.is_empty());
        library.delete_table_record(&table.id).unwrap();
        assert!(find_rows(&store, &library, "spar", 10).unwrap().is_empty());
    }

    #[test]
    fn builtin_parent_sort_and_row_labels_follow_bound_subject_renames() {
        use key_store::databases::{DatabaseOp, ViewSort};
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Tree").unwrap();
        let source = store.insert_source(serde_json::from_value(json!({"kind":"reference", "title":"Alpha"})).unwrap()).unwrap();
        let revision = store.database(&table.id).unwrap().unwrap().revision;
        let ops: Vec<DatabaseOp> = serde_json::from_value(json!([
            {"type":"addRow","rowId":"bound","rank":"A","subject":{"kind":"source","id":source.id}},
            {"type":"addRow","rowId":"ordinary","rank":"B","cells":{"title":"Middle"}},
            {"type":"addRow","rowId":"child-bound","rank":"C","parentId":"bound"},
            {"type":"addRow","rowId":"child-ordinary","rank":"D","parentId":"ordinary"}
        ])).unwrap();
        lifecycle.apply(&store, &library, &table.id, revision, &ops).unwrap();
        let item = ItemRef::new("record", &table.id, Some("row:bound"));
        assert_eq!(resolve(&store, &library, &[item.clone()]).unwrap()[0].anchor_label.as_deref(), Some("Alpha"));
        let view = ViewSpec { sorts:vec![ViewSort { column:"$parent".into(), descending:false }], ..Default::default() };
        let first = lifecycle.window(&store, &library, &table.id, &view, 0, 2).unwrap();
        assert_eq!(first.rows.iter().map(|row| row.id.as_str()).collect::<Vec<_>>(), ["child-bound", "child-ordinary"]);
        store.update_source(&source.id, json!({"title":"Zulu"}).as_object().unwrap()).unwrap();
        crate::events::library_changed();
        assert_eq!(resolve(&store, &library, &[item]).unwrap()[0].anchor_label.as_deref(), Some("Zulu"));
        let next = lifecycle.window(&store, &library, &table.id, &view, 0, 2).unwrap();
        assert_eq!(next.rows.iter().map(|row| row.id.as_str()).collect::<Vec<_>>(), ["child-ordinary", "child-bound"]);
    }

    #[test]
    fn builtin_tree_relations_sort_by_resolved_row_titles() {
        use key_store::databases::{DatabaseOp, ViewSort};
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Tree").unwrap();
        let revision = store.database(&table.id).unwrap().unwrap().revision;
        let ops: Vec<DatabaseOp> = serde_json::from_value(json!([
            {"type":"addRow","rowId":"root-z","rank":"A","cells":{"title":"Zulu"}},
            {"type":"addRow","rowId":"root-a","rank":"B","cells":{"title":"Alpha"}},
            {"type":"addRow","rowId":"child-z","rank":"C","parentId":"root-z","cells":{"title":"Beta"}},
            {"type":"addRow","rowId":"child-a","rank":"D","parentId":"root-a","cells":{"title":"Zebra"}}
        ])).unwrap();
        lifecycle.apply(&store, &library, &table.id, revision, &ops).unwrap();
        let sort = |column: &str| ViewSpec { sorts:vec![ViewSort { column:column.into(), descending:false }], ..Default::default() };
        let parent = lifecycle.window(&store, &library, &table.id, &sort("$parent"), 0, 4).unwrap();
        assert_eq!(parent.rows.iter().map(|row| row.id.as_str()).collect::<Vec<_>>(), ["child-a", "child-z", "root-z", "root-a"]);
        let descending = ViewSpec { sorts:vec![ViewSort { column:"$parent".into(), descending:true }], ..Default::default() };
        let parent = lifecycle.window(&store, &library, &table.id, &descending, 0, 4).unwrap();
        assert_eq!(parent.rows.iter().map(|row| row.id.as_str()).collect::<Vec<_>>(), ["child-z", "child-a", "root-z", "root-a"]);
        let children = lifecycle.window(&store, &library, &table.id, &sort("$subitems"), 0, 4).unwrap();
        assert_eq!(children.rows.iter().map(|row| row.id.as_str()).collect::<Vec<_>>(), ["root-z", "root-a", "child-z", "child-a"]);
        let parent_group = ViewSpec { group:Some("$parent".into()), ..Default::default() };
        let key = format!("record:{}#row:root-a", table.id);
        let group = lifecycle.group_window(&store, &library, &table.id, &parent_group, &key, 0, 2).unwrap();
        assert_eq!(group.total, 1);
        assert_eq!(group.rows[0].id, "child-a");
        let child_group = ViewSpec { group:Some("$subitems".into()), ..Default::default() };
        let key = format!("record:{}#row:child-z", table.id);
        let group = lifecycle.group_window(&store, &library, &table.id, &child_group, &key, 0, 2).unwrap();
        assert_eq!(group.total, 1);
        assert_eq!(group.rows[0].id, "root-z");
        let revision = store.database(&table.id).unwrap().unwrap().revision;
        lifecycle.apply(&store, &library, &table.id, revision, &[DatabaseOp::SetCell { row_id:"root-z".into(), column_id:"title".into(), value:json!("Aardvark") }]).unwrap();
        let parent = lifecycle.window(&store, &library, &table.id, &sort("$parent"), 0, 4).unwrap();
        assert_eq!(parent.rows.iter().take(2).map(|row| row.id.as_str()).collect::<Vec<_>>(), ["child-z", "child-a"]);
    }

    #[test]
    fn rollup_fields_follow_relation_targets_and_source_properties() {
        use key_store::databases::DatabaseOp;
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let source = lifecycle.create(&store, &library, "Source").unwrap();
        let target = lifecycle.create(&store, &library, "Target").unwrap();
        store.save_property_definition("Score", &json!({"type":"number"})).unwrap();
        let revision = store.database(&target.id).unwrap().unwrap().revision;
        let target_ops: Vec<DatabaseOp> = serde_json::from_value(json!([
            {"type":"addColumn","column":{"id":"target-score","name":"Target score","type":"number","config":{}}}
        ])).unwrap();
        lifecycle.apply(&store, &library, &target.id, revision, &target_ops).unwrap();
        let revision = store.database(&source.id).unwrap().unwrap().revision;
        let source_ops: Vec<DatabaseOp> = serde_json::from_value(json!([
            {"type":"addColumn","column":{"id":"target","name":"Target","type":"relation","config":{"targetDatabase":target.id}}},
            {"type":"addColumn","column":{"id":"items","name":"Items","type":"relation","config":{}}}
        ])).unwrap();
        lifecycle.apply(&store, &library, &source.id, revision, &source_ops).unwrap();
        let fields = lifecycle.rollup_fields(&store, &library, &source.id, "target").unwrap();
        assert!(fields["fields"].as_array().unwrap().iter().any(|field| field == &json!({"id":"target-score","name":"Target score","type":"number","of":"database"})));
        let own = lifecycle.rollup_fields(&store, &library, &source.id, "$subitems").unwrap();
        assert!(own["fields"].as_array().unwrap().iter().any(|field| field["id"] == "items" && field["of"] == "database"));
        let parent = lifecycle.rollup_fields(&store, &library, &source.id, "$parent").unwrap();
        assert_eq!(parent, own);
        let sources = lifecycle.rollup_fields(&store, &library, &source.id, "items").unwrap();
        assert!(sources["fields"].as_array().unwrap().iter().any(|field| field["id"] == "$property:Score" && field["of"] == "source"));
        assert!(lifecycle.rollup_fields(&store, &library, &source.id, "missing").is_err());
    }

    #[test]
    fn rollup_field_discovery_does_not_reload_a_put_away_target() {
        use key_store::databases::DatabaseOp;
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let source = lifecycle.create(&store, &library, "Source").unwrap();
        let target = lifecycle.create(&store, &library, "Target").unwrap();
        let revision = store.database(&target.id).unwrap().unwrap().revision;
        lifecycle.apply(&store, &library, &target.id, revision, &[DatabaseOp::AddColumn {
            column: Column { id: "score".into(), name: "Score".into(), kind: "number".into(), config: json!({}) }, index: None,
        }]).unwrap();
        lifecycle.open(&store, &library, &target.id).unwrap();
        lifecycle.set_residency(&library, &target.id, Residency::PutAway).unwrap();
        let revision = store.database(&source.id).unwrap().unwrap().revision;
        lifecycle.apply(&store, &library, &source.id, revision, &[DatabaseOp::AddColumn {
            column: Column { id: "refs".into(), name: "Refs".into(), kind: "relation".into(), config: json!({"targetDatabase":target.id}) }, index: None,
        }]).unwrap();
        let fields = lifecycle.rollup_fields(&store, &library, &source.id, "refs").unwrap();
        assert!(fields["fields"].as_array().unwrap().iter().any(|field| field["id"] == "score"));
        assert!(!lifecycle.0.cache.lock().unwrap().entries.contains_key(&target.id));
    }

    #[test]
    fn suggestions_release_unresident_targets_but_preserve_resident_ones() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Target").unwrap();
        store.save_database_row(&table.id, Some("row"), "A", None, json!({"title":"Sparrow"}).as_object().unwrap(), "").unwrap();
        lifecycle.set_residency(&library, &table.id, Residency::PutAway).unwrap();
        let result = lifecycle.suggestions(&store, &library, &table.id, "Spar").unwrap();
        assert_eq!(result["titleColumn"], "title");
        assert_eq!(result["window"]["rows"][0]["id"], "row");
        assert!(!lifecycle.0.cache.lock().unwrap().entries.contains_key(&table.id));
        for residency in [Residency::Shown, Residency::Warm] {
            lifecycle.set_residency(&library, &table.id, residency).unwrap();
            lifecycle.suggestions(&store, &library, &table.id, "").unwrap();
            assert!(lifecycle.0.cache.lock().unwrap().entries.contains_key(&table.id));
        }
        assert!(lifecycle.suggestions(&store, &library, "missing", "").is_err());
        assert!(!lifecycle.0.cache.lock().unwrap().temporary_users.contains_key("missing"));
    }

    #[test]
    fn add_all_that_match_fills_one_relation_cell_in_one_undo_step() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let birds = lifecycle.create(&store, &library, "Birds").unwrap();
        for (id, title) in [("a", "Sparrow"), ("b", "Sparrowhawk"), ("c", "Robin")] {
            store.save_database_row(&birds.id, Some(id), id, None, json!({"title":title}).as_object().unwrap(), "").unwrap();
        }
        let notes = lifecycle.create(&store, &library, "Notes").unwrap();
        let revision = store.database(&notes.id).unwrap().unwrap().revision;
        let column = json!({"id":"seen","name":"Seen","type":"relation","config":{"targetDatabase":birds.id,"kinds":["record"]}});
        let ops: Vec<DatabaseOp> = serde_json::from_value(json!([{"type":"addColumn","column":column},{"type":"addRow","rowId":"n","rank":"A","cells":{"title":"Walk","seen":[{"kind":"record","id":birds.id,"anchor":"row:c"}]}}])).unwrap();
        lifecycle.apply(&store, &library, &notes.id, revision, &ops).unwrap();
        // Without apply: the matches, for the picker to show and save itself.
        let preview = lifecycle.link_matching(&store, &library, &notes.id, "n", "seen", "sparrow", false).unwrap();
        assert_eq!((preview["refs"].as_array().unwrap().len(), preview["added"].as_u64()), (2, Some(2)));
        assert!(preview["applied"].is_null());
        assert_eq!(preview["resolvedRefs"].as_array().unwrap().len(), 2);
        let cell = || store.database_row(&notes.id, "n").unwrap().unwrap().cells["seen"].as_array().unwrap().iter().map(|r| r["anchor"].as_str().unwrap().to_string()).collect::<Vec<_>>();
        assert_eq!(cell(), vec!["row:c"]);
        // Applied: after the cell's own link, as one undo step.
        let applied = lifecycle.link_matching(&store, &library, &notes.id, "n", "seen", "sparrow", true).unwrap();
        assert!(applied["applied"]["entry"].is_object());
        assert_eq!(cell(), vec!["row:c", "row:a", "row:b"]);
        // Again: nothing new to add, nothing written.
        let again = lifecycle.link_matching(&store, &library, &notes.id, "n", "seen", "sparrow", true).unwrap();
        assert_eq!((again["added"].as_u64(), again["applied"].is_null()), (Some(0), true));
        store.undo().unwrap();
        assert_eq!(cell(), vec!["row:c"]);
        // An empty search would add everything: refused; so is a column that is not a relation.
        assert!(lifecycle.link_matching(&store, &library, &notes.id, "n", "seen", "  ", true).is_err());
        assert!(lifecycle.link_matching(&store, &library, &notes.id, "n", "title", "sparrow", true).is_err());
    }

    #[test]
    fn add_all_that_match_searches_the_library_for_an_open_relation() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        for title in ["Malaria in Kenya", "Malaria vaccines", "Sleep spindles"] {
            store.insert_source(serde_json::from_value(json!({"kind":"reference","title":title})).unwrap()).unwrap();
        }
        let table = lifecycle.create(&store, &library, "Reading").unwrap();
        let revision = store.database(&table.id).unwrap().unwrap().revision;
        let ops: Vec<DatabaseOp> = serde_json::from_value(json!([{"type":"addColumn","column":{"id":"refs","name":"Sources","type":"relation","config":{"kinds":["source"]}}},{"type":"addRow","rowId":"r","rank":"A","cells":{"title":"Row"}}])).unwrap();
        lifecycle.apply(&store, &library, &table.id, revision, &ops).unwrap();
        let result = lifecycle.link_matching(&store, &library, &table.id, "r", "refs", "malaria", true).unwrap();
        assert_eq!(result["added"].as_u64(), Some(2));
        let cell = store.database_row(&table.id, "r").unwrap().unwrap().cells["refs"].as_array().unwrap().len();
        assert_eq!(cell, 2);
    }

    #[test]
    fn overlapping_suggestions_release_after_both_requests_finish() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Target").unwrap();
        lifecycle.0.cache.lock().unwrap().pause_after_read = Some(table.id.clone());
        std::thread::scope(|scope| {
            let first = scope.spawn(|| lifecycle.suggestions(&store, &library, &table.id, ""));
            {
                let mut cache = lifecycle.0.cache.lock().unwrap();
                while !cache.read_paused { cache = lifecycle.0.changed.wait(cache).unwrap(); }
            }
            let second = scope.spawn(|| lifecycle.suggestions(&store, &library, &table.id, ""));
            {
                let mut cache = lifecycle.0.cache.lock().unwrap();
                while cache.temporary_users.get(&table.id) != Some(&2) {
                    let (next, timeout) = lifecycle.0.changed.wait_timeout(cache, Duration::from_secs(5)).unwrap();
                    assert!(!timeout.timed_out(), "second suggestion did not start");
                    cache = next;
                }
                cache.pause_after_read = None;
                lifecycle.0.changed.notify_all();
            }
            first.join().unwrap().unwrap();
            second.join().unwrap().unwrap();
        });
        let cache = lifecycle.0.cache.lock().unwrap();
        assert!(!cache.entries.contains_key(&table.id));
        assert!(!cache.temporary_users.contains_key(&table.id));
    }

    #[test]
    fn suggestions_keep_a_target_shown_while_loading() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Target").unwrap();
        lifecycle.0.cache.lock().unwrap().pause_after_read = Some(table.id.clone());
        std::thread::scope(|scope| {
            let request = scope.spawn(|| lifecycle.suggestions(&store, &library, &table.id, ""));
            {
                let mut cache = lifecycle.0.cache.lock().unwrap();
                while !cache.read_paused { cache = lifecycle.0.changed.wait(cache).unwrap(); }
            }
            lifecycle.set_residency(&library, &table.id, Residency::Shown).unwrap();
            {
                let mut cache = lifecycle.0.cache.lock().unwrap();
                cache.pause_after_read = None;
                lifecycle.0.changed.notify_all();
            }
            request.join().unwrap().unwrap();
        });
        assert!(lifecycle.0.cache.lock().unwrap().entries[&table.id].shown);
    }

    #[test]
    fn formula_preview_uses_row_dependencies_subjects_and_requested_order() {
        use key_store::databases::DatabaseOp;
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Preview").unwrap();
        let source = store.insert_source(serde_json::from_value(json!({"kind":"reference", "title":"Bound source", "year":2020})).unwrap()).unwrap();
        let revision = store.database(&table.id).unwrap().unwrap().revision;
        let ops: Vec<DatabaseOp> = serde_json::from_value(json!([
            {"type":"addColumn","column":{"id":"score","name":"Score","type":"number","config":{}}},
            {"type":"addColumn","column":{"id":"double","name":"Double","type":"formula","config":{"formula":"{Score} * 2"}}},
            {"type":"addRow","rowId":"free","rank":"A","cells":{"title":"Free","score":3}},
            {"type":"addRow","rowId":"bound","rank":"B","subject":{"kind":"source","id":source.id},"cells":{"score":4}}
        ])).unwrap();
        lifecycle.apply(&store, &library, &table.id, revision, &ops).unwrap();
        let ids = vec!["bound".into(), "missing".into(), "free".into()];
        let preview = lifecycle.formula_preview(&store, &library, &table.id, "{Double} + 1", &ids, 1).unwrap();
        assert_eq!(preview["rows"], json!([
            {"id":"bound","title":"Bound source","value":9,"text":"9","type":"number"},
            {"id":"free","title":"Free","value":7,"text":"7","type":"number"}
        ]));
        let year = lifecycle.formula_preview(&store, &library, &table.id, "{Year} + {Score}", &["bound".into()], 5).unwrap();
        assert_eq!(year["rows"][0]["value"], 2024);
        let first = lifecycle.formula_preview(&store, &library, &table.id, "list(1, 2)", &[], 1).unwrap();
        assert_eq!(first["rows"].as_array().unwrap().len(), 1);
        assert_eq!(first["rows"][0]["id"], "free");
        assert_eq!(first["rows"][0]["type"], "list");
        let invalid = lifecycle.formula_preview(&store, &library, &table.id, "1 +", &["free".into()], 5).unwrap();
        assert!(invalid["rows"][0]["error"].is_string());
        assert!(invalid["rows"][0].get("hint").is_some());
        assert_eq!(store.database(&table.id).unwrap().unwrap().schema.columns.len(), 3);
    }

    #[test]
    fn child_done_counts_direct_children_and_tracks_done_column() {
        use key_store::databases::{DatabaseOp, ViewFilter};
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Tasks").unwrap();
        let revision = store.database(&table.id).unwrap().unwrap().revision;
        let ops: Vec<DatabaseOp> = serde_json::from_value(json!([
            {"type":"addColumn","column":{"id":"done-a","name":"Done A","type":"checkbox","config":{}}},
            {"type":"addColumn","column":{"id":"done-b","name":"Done B","type":"checkbox","config":{}}},
            {"type":"addRow","rowId":"parent","rank":"A"},
            {"type":"addRow","rowId":"child-a","rank":"B","parentId":"parent","cells":{"done-a":true,"done-b":false}},
            {"type":"addRow","rowId":"child-b","rank":"C","parentId":"parent","cells":{"done-a":false,"done-b":true}},
            {"type":"addRow","rowId":"grandchild","rank":"D","parentId":"child-a","cells":{"done-a":true,"done-b":true}}
        ])).unwrap();
        lifecycle.apply(&store, &library, &table.id, revision, &ops).unwrap();
        assert_eq!(store.database(&table.id).unwrap().unwrap().schema.done_column.as_deref(), Some("done-a"));
        let roots = ViewSpec { filter:Some(ViewFilter::Condition { column:"$parent".into(), op:"empty".into(), value:json!(null) }), ..Default::default() };
        let window = lifecycle.window(&store, &library, &table.id, &roots, 0, 1).unwrap();
        assert_eq!((window.rows[0].child_count, window.rows[0].child_done), (2, 1));
        assert_eq!(serde_json::to_value(&window.rows[0]).unwrap()["childDone"], 1);
        let revision = store.database(&table.id).unwrap().unwrap().revision;
        lifecycle.apply(&store, &library, &table.id, revision, &[DatabaseOp::SetDoneColumn { column_id:Some("done-b".into()) }]).unwrap();
        let revision = store.database(&table.id).unwrap().unwrap().revision;
        lifecycle.apply(&store, &library, &table.id, revision, &[DatabaseOp::SetCell { row_id:"child-a".into(), column_id:"done-b".into(), value:json!(true) }]).unwrap();
        let window = lifecycle.window(&store, &library, &table.id, &roots, 0, 1).unwrap();
        assert_eq!((window.rows[0].child_count, window.rows[0].child_done), (2, 2));
        let revision = store.database(&table.id).unwrap().unwrap().revision;
        lifecycle.apply(&store, &library, &table.id, revision, &[DatabaseOp::SetParent { row_id:"child-a".into(), parent_id:None, after:None }]).unwrap();
        let all = lifecycle.window(&store, &library, &table.id, &roots, 0, 10).unwrap();
        let parent = all.rows.iter().find(|row| row.id == "parent").unwrap();
        let child = all.rows.iter().find(|row| row.id == "child-a").unwrap();
        assert_eq!((parent.child_count, parent.child_done), (1, 1));
        assert_eq!((child.child_count, child.child_done), (1, 1));
        let revision = store.database(&table.id).unwrap().unwrap().revision;
        lifecycle.apply(&store, &library, &table.id, revision, &[DatabaseOp::SetDoneColumn { column_id:None }]).unwrap();
        let window = lifecycle.window(&store, &library, &table.id, &roots, 0, 10).unwrap();
        assert!(window.rows.iter().all(|row| row.child_done == 0));
    }

    #[test]
    fn layout_views_round_trip_and_request_bounded_windows() {
        use key_store::databases::{DatabaseOp, ViewFilter, ViewSort};
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Layouts").unwrap();
        let mut schema = default_schema();
        schema.columns.extend([
            Column { id:"status".into(), name:"Status".into(), kind:"select".into(), config:json!({"options":[{"id":"red","name":"Red"},{"id":"blue","name":"Blue"}]}) },
            Column { id:"start".into(), name:"Start".into(), kind:"date".into(), config:json!({}) },
            Column { id:"end".into(), name:"End".into(), kind:"date".into(), config:json!({}) },
        ]);
        store.save_database_schema(&table.id, &schema).unwrap();
        let views = vec![
            json!({"id":"table", "name":"Table", "layout":"table"}),
            json!({"id":"board", "name":"Board", "layout":"board", "options":{"board":{"groupColumn":"status", "subGroupColumn":"end", "hiddenGroups":[], "collapsedGroups":[], "properties":["title"]}}}),
            json!({"id":"list", "name":"List", "layout":"list", "options":{"list":{"properties":["title"]}}}),
            json!({"id":"gallery", "name":"Gallery", "layout":"gallery", "options":{"gallery":{"properties":["title"], "size":"medium"}}}),
            json!({"id":"calendar", "name":"Calendar", "layout":"calendar", "options":{"calendar":{"dateColumn":"start", "mode":"week"}}}),
            json!({"id":"timeline", "name":"Timeline", "layout":"timeline", "options":{"timeline":{"startColumn":"start", "endColumn":"end", "zoom":"month", "properties":["title"]}}}),
        ];
        let revision = store.database(&table.id).unwrap().unwrap().revision;
        let mut ops = views.iter().cloned().map(|view| DatabaseOp::AddView { view }).collect::<Vec<_>>();
        ops.extend(serde_json::from_value::<Vec<DatabaseOp>>(json!([
            {"type":"addRow","rowId":"a","rank":"A","cells":{"title":"Alpha","status":"red","start":"2026-11-29","end":"2026-12-01"}},
            {"type":"addRow","rowId":"b","rank":"B","cells":{"title":"Beta","status":"blue","start":"2026-12-02","end":"2026-12-05"}},
            {"type":"addRow","rowId":"c","rank":"C","cells":{"title":"Gamma","status":"red","start":"2026-12-07","end":"2026-12-10"}},
            {"type":"addRow","rowId":"d","rank":"D","cells":{"title":"Delta"}}
        ])).unwrap());
        lifecycle.apply(&store, &library, &table.id, revision, &ops).unwrap();
        let saved = store.database(&table.id).unwrap().unwrap().schema.views;
        for view in &views { assert!(saved.contains(view)); }
        let plain = ViewSpec::default();
        let table_page = lifecycle.window(&store, &library, &table.id, &plain, 1, 1).unwrap();
        assert_eq!((table_page.total, table_page.rows[0].id.as_str()), (4, "b"));
        let list_page = lifecycle.window(&store, &library, &table.id, &plain, 2, 1).unwrap();
        assert_eq!((list_page.total, list_page.rows[0].id.as_str()), (4, "c"));
        let gallery = ViewSpec { sorts:vec![ViewSort { column:"title".into(), descending:true }], ..Default::default() };
        let gallery_page = lifecycle.window(&store, &library, &table.id, &gallery, 0, 1).unwrap();
        assert_eq!((gallery_page.total, gallery_page.rows[0].id.as_str()), (4, "c"));
        let board = ViewSpec { group:Some("status".into()), ..Default::default() };
        let board_page = lifecycle.group_window(&store, &library, &table.id, &board, "red", 1, 1).unwrap();
        assert_eq!((board_page.total, board_page.rows[0].id.as_str()), (2, "c"));
        let condition = |column: &str, op: &str, value| ViewFilter::Condition { column:column.into(), op:op.into(), value };
        let subgroup = ViewSpec { group:Some("status".into()), filter:Some(condition("end", "onOrAfter", json!("2026-12-05"))), ..Default::default() };
        let subgroup_page = lifecycle.group_window(&store, &library, &table.id, &subgroup, "red", 0, 1).unwrap();
        assert_eq!((subgroup_page.total, subgroup_page.rows[0].id.as_str()), (1, "c"));
        let calendar = ViewSpec { filter:Some(condition("start", "between", json!({"start":"2026-12-01", "end":"2026-12-03"}))), ..Default::default() };
        let calendar_page = lifecycle.window(&store, &library, &table.id, &calendar, 0, 1).unwrap();
        assert_eq!((calendar_page.total, calendar_page.rows[0].id.as_str()), (1, "b"));
        let timeline = ViewSpec { filter:Some(ViewFilter::All { filters:vec![
            condition("start", "onOrBefore", json!("2026-12-03")),
            condition("end", "onOrAfter", json!("2026-12-01")),
        ] }), ..Default::default() };
        let timeline_page = lifecycle.window(&store, &library, &table.id, &timeline, 1, 1).unwrap();
        assert_eq!((timeline_page.total, timeline_page.rows[0].id.as_str()), (2, "b"));
    }

    #[test]
    fn date_range_windows_use_requested_local_day_bounds() {
        use key_store::databases::{DatabaseOp, ViewFilter};
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Calendar").unwrap();
        let mut schema = default_schema();
        schema.columns.push(Column { id: "date".into(), name: "Date".into(), kind: "date".into(), config: json!({}) });
        store.save_database_schema(&table.id, &schema).unwrap();
        let revision = store.database(&table.id).unwrap().unwrap().revision;
        let ops: Vec<DatabaseOp> = serde_json::from_value(json!([
            {"type":"addRow","rowId":"civil","rank":"A","cells":{"date":"2026-11-30"}},
            {"type":"addRow","rowId":"inside","rank":"B","cells":{"date":"2026-11-29T23:30:00Z"}},
            {"type":"addRow","rowId":"outside","rank":"C","cells":{"date":"2026-11-30T23:30:00Z"}}
        ])).unwrap();
        lifecycle.apply(&store, &library, &table.id, revision, &ops).unwrap();
        let view = ViewSpec { filter: Some(ViewFilter::Condition { column:"date".into(), op:"between".into(),
            value:json!({"start":"2026-11-30T00:00:00+01:00","end":"2026-11-30T23:59:59+01:00"}) }),
            utc_offset_minutes:Some(60), ..Default::default() };
        let window = lifecycle.window(&store, &library, &table.id, &view, 0, 1).unwrap();
        assert_eq!(window.total, 2);
        assert_eq!(window.rows[0].id, "civil");
        let next = lifecycle.window(&store, &library, &table.id, &view, 1, 1).unwrap();
        assert_eq!(next.total, 2);
        assert_eq!(next.rows[0].id, "inside");
        let seconds = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs() as i64;
        let day = (seconds + 3600).div_euclid(86_400);
        let revision = store.database(&table.id).unwrap().unwrap().revision;
        let today = key_store::formula::Value::Date(day).to_json();
        let tomorrow = key_store::formula::Value::Date(day + 1).to_json();
        let ops: Vec<DatabaseOp> = serde_json::from_value(json!([
            {"type":"addRow","rowId":"today","rank":"D","cells":{"date":today}},
            {"type":"addRow","rowId":"tomorrow","rank":"E","cells":{"date":tomorrow}}
        ])).unwrap();
        lifecycle.apply(&store, &library, &table.id, revision, &ops).unwrap();
        let relative = ViewSpec { filter: Some(ViewFilter::Condition { column:"date".into(), op:"relative".into(), value:json!("today") }),
            utc_offset_minutes:Some(60), ..Default::default() };
        let window = lifecycle.window(&store, &library, &table.id, &relative, 0, 10).unwrap();
        assert!(window.rows.iter().any(|row| row.id == "today"));
        assert!(!window.rows.iter().any(|row| row.id == "tomorrow"));
    }

    #[test]
    fn group_windows_use_group_local_offsets_and_resolve_group_refs() {
        use key_store::databases::DatabaseOp;
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Board").unwrap();
        let source = store.insert_source(serde_json::from_value(json!({"kind":"reference", "title":"Target"})).unwrap()).unwrap();
        let mut schema = default_schema();
        schema.columns.push(Column { id: "status".into(), name: "Status".into(), kind: "select".into(), config: json!({"options":[{"id":"red","name":"Red"},{"id":"blue","name":"Blue"}]}) });
        schema.columns.push(Column { id: "refs".into(), name: "Refs".into(), kind: "relation".into(), config: json!({}) });
        store.save_database_schema(&table.id, &schema).unwrap();
        let revision = store.database(&table.id).unwrap().unwrap().revision;
        let ops: Vec<DatabaseOp> = serde_json::from_value(json!([
            {"type":"addRow","rowId":"one","rank":"A","cells":{"status":"red", "refs":[{"kind":"source","id":source.id}]}},
            {"type":"addRow","rowId":"two","rank":"B","cells":{"status":"blue"}},
            {"type":"addRow","rowId":"three","rank":"C","cells":{"status":"red"}},
            {"type":"addRow","rowId":"four","rank":"D","cells":{"status":"red"}},
            {"type":"addRow","rowId":"empty","rank":"E"}
        ])).unwrap();
        lifecycle.apply(&store, &library, &table.id, revision, &ops).unwrap();
        let view = ViewSpec { group: Some("status".into()), ..Default::default() };
        let window = lifecycle.group_window(&store, &library, &table.id, &view, "red", 1, 8).unwrap();
        assert_eq!(window.total, 3);
        assert_eq!(window.rows.iter().map(|row| row.id.as_str()).collect::<Vec<_>>(), ["three", "four"]);
        assert_eq!(window.groups.iter().map(|group| group.key.as_str()).collect::<Vec<_>>(), ["red", "blue", ""]);
        let blue = lifecycle.group_window(&store, &library, &table.id, &view, "blue", 0, 1).unwrap();
        assert_eq!(blue.total, 1);
        assert_eq!(blue.rows[0].id, "two");
        let empty = lifecycle.group_window(&store, &library, &table.id, &view, "", 0, 2).unwrap();
        assert_eq!(empty.total, 1);
        assert_eq!(empty.rows[0].id, "empty");
        let beyond = lifecycle.group_window(&store, &library, &table.id, &view, "red", usize::MAX, 5).unwrap();
        assert_eq!(beyond.total, 3);
        assert!(beyond.rows.is_empty());
        let missing = lifecycle.group_window(&store, &library, &table.id, &view, "unknown", 0, 1).unwrap();
        assert_eq!(missing.total, 0);
        assert!(missing.rows.is_empty());
        let refs_view = ViewSpec { group: Some("refs".into()), ..Default::default() };
        let grouped = lifecycle.group_window(&store, &library, &table.id, &refs_view, &format!("source:{}", source.id), 0, 0).unwrap();
        assert_eq!(grouped.total, 1);
        assert!(grouped.resolved_refs.iter().any(|end| end.kind == "source" && end.id == source.id && end.exists));
    }

    #[test]
    fn parent_rollup_window_refreshes_after_parent_edit_and_reparenting() {
        use key_store::databases::DatabaseOp;
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Tree").unwrap();
        let mut schema = default_schema();
        schema.columns.push(Column { id: "score".into(), name: "Score".into(), kind: "number".into(), config: json!({}) });
        schema.columns.push(Column { id: "parent_score".into(), name: "Parent score".into(), kind: "rollup".into(), config: json!({"relation":"$parent", "field":"score", "fn":"sum"}) });
        store.save_database_schema(&table.id, &schema).unwrap();
        let revision = store.database(&table.id).unwrap().unwrap().revision;
        let ops: Vec<DatabaseOp> = serde_json::from_value(json!([
            {"type":"addRow","rowId":"parent-a","rank":"A","cells":{"score":3}},
            {"type":"addRow","rowId":"parent-b","rank":"B","cells":{"score":8}},
            {"type":"addRow","rowId":"child","rank":"C","parentId":"parent-a"}
        ])).unwrap();
        store.apply_database_ops(&table.id, revision, &ops).unwrap();
        let view = ViewSpec { filter: Some(key_store::databases::ViewFilter::Condition {
            column: "$parent".into(), op: "notEmpty".into(), value: json!(null),
        }), ..Default::default() };
        let window = lifecycle.window(&store, &library, &table.id, &view, 0, 1).unwrap();
        assert_eq!(window.rows[0].cells["parent_score"], json!(3.0));
        assert_eq!(window.rows[0].cells["$parent"]["refs"], json!([
            {"kind":"record","id":table.id,"anchor":"row:parent-a"}
        ]));
        assert!(window.resolved_refs.iter().any(|r| r.anchor.as_deref() == Some("row:parent-a") && r.exists));
        let revision = store.database(&table.id).unwrap().unwrap().revision;
        lifecycle.apply(&store, &library, &table.id, revision, &[DatabaseOp::SetCell {
            row_id: "parent-a".into(), column_id: "score".into(), value: json!(5),
        }]).unwrap();
        let window = lifecycle.window(&store, &library, &table.id, &view, 0, 1).unwrap();
        assert_eq!(window.rows[0].cells["parent_score"], json!(5.0));
        let revision = store.database(&table.id).unwrap().unwrap().revision;
        lifecycle.apply(&store, &library, &table.id, revision, &[DatabaseOp::SetParent {
            row_id: "child".into(), parent_id: Some("parent-b".into()), after: None,
        }]).unwrap();
        let window = lifecycle.window(&store, &library, &table.id, &view, 0, 1).unwrap();
        assert_eq!(window.rows[0].cells["parent_score"], json!(8.0));
        assert_eq!(window.rows[0].cells["$parent"]["refs"][0]["anchor"], "row:parent-b");
        let parents = ViewSpec { filter: Some(key_store::databases::ViewFilter::Condition {
            column: "$subitems".into(), op: "notEmpty".into(), value: json!(null),
        }), ..Default::default() };
        let window = lifecycle.window(&store, &library, &table.id, &parents, 0, 10).unwrap();
        assert_eq!(window.rows.iter().map(|row| row.id.as_str()).collect::<Vec<_>>(), ["parent-b"]);
        assert_eq!(window.rows[0].cells["$subitems"]["refs"][0]["anchor"], "row:child");
        assert!(window.resolved_refs.iter().any(|r| r.anchor.as_deref() == Some("row:child") && r.exists));
    }

    #[test]
    fn subitem_rollup_windows_refresh_after_child_edit() {
        use key_store::databases::DatabaseOp;
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Tasks").unwrap();
        let mut schema = default_schema();
        schema.columns.push(Column { id: "done".into(), name: "Done".into(), kind: "checkbox".into(), config: json!({}) });
        schema.columns.push(Column { id: "progress".into(), name: "Progress".into(), kind: "rollup".into(), config: json!({"relation":"$subitems", "field":"done", "fn":"percentChecked"}) });
        store.save_database_schema(&table.id, &schema).unwrap();
        let revision = store.database(&table.id).unwrap().unwrap().revision;
        let ops: Vec<DatabaseOp> = serde_json::from_value(json!([
            {"type":"addRow","rowId":"parent","rank":"A"},
            {"type":"addRow","rowId":"child","rank":"B","parentId":"parent","cells":{"done":false}}
        ])).unwrap();
        lifecycle.apply(&store, &library, &table.id, revision, &ops).unwrap();
        let view = ViewSpec::default();
        let first = lifecycle.window(&store, &library, &table.id, &view, 0, 1).unwrap();
        assert_eq!(first.rows[0].cells["progress"], json!({"done":0,"total":1}));
        let revision = store.database(&table.id).unwrap().unwrap().revision;
        lifecycle.apply(&store, &library, &table.id, revision, &[DatabaseOp::SetCell {
            row_id: "child".into(), column_id: "done".into(), value: json!(true),
        }]).unwrap();
        let next = lifecycle.window(&store, &library, &table.id, &view, 0, 1).unwrap();
        assert_eq!(next.rows[0].cells["progress"], json!({"done":1,"total":1}));
    }

    #[test]
    fn rollup_windows_sort_filter_and_refresh_after_target_changes() {
        use key_store::databases::{ViewFilter, ViewSort};
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Table").unwrap();
        let a = store.insert_source(serde_json::from_value(json!({"kind":"reference","title":"A","year":2020})).unwrap()).unwrap();
        let b = store.insert_source(serde_json::from_value(json!({"kind":"reference","title":"B","year":2022})).unwrap()).unwrap();
        let mut schema = default_schema();
        schema.columns.push(Column { id: "refs".into(), name: "Refs".into(), kind: "relation".into(), config: json!({}) });
        schema.columns.push(Column { id: "avg".into(), name: "Average".into(), kind: "rollup".into(), config: json!({"relation":"refs", "field":"year", "fn":"average"}) });
        schema.columns.push(Column { id: "formula".into(), name: "Double".into(), kind: "formula".into(), config: json!({"formula":"{Average} * 2"}) });
        store.save_database_schema(&table.id, &schema).unwrap();
        for (id, rank, source) in [("a", "A", &a), ("b", "B", &b)] {
            store.save_database_row(&table.id, Some(id), rank, None, json!({"refs":[{"kind":"source", "id":source.id}]}).as_object().unwrap(), "").unwrap();
        }
        assert!(store.save_database_row(&table.id, Some("invalid"), "C", None, json!({"avg":1}).as_object().unwrap(), "").is_err());
        let sort = ViewSpec { sorts: vec![ViewSort { column: "avg".into(), descending: false }], ..Default::default() };
        let first = lifecycle.window(&store, &library, &table.id, &sort, 0, 2).unwrap();
        assert_eq!(first.rows.iter().map(|row| row.id.as_str()).collect::<Vec<_>>(), vec!["a", "b"]);
        assert_eq!(first.rows[0].cells["avg"], json!(2020.0));
        assert_eq!(first.rows[0].cells["formula"], json!(4040));
        let filtered = ViewSpec { filter: Some(ViewFilter::Condition { column: "avg".into(), op: "greater".into(), value: json!(2021) }), ..Default::default() };
        assert_eq!(lifecycle.window(&store, &library, &table.id, &filtered, 0, 5).unwrap().rows[0].id, "b");
        store.update_source(&a.id, json!({"year":2030}).as_object().unwrap()).unwrap();
        crate::events::library_changed();
        let updated = lifecycle.window(&store, &library, &table.id, &sort, 0, 2).unwrap();
        assert_eq!(updated.rows.iter().map(|row| row.id.as_str()).collect::<Vec<_>>(), vec!["b", "a"]);
        assert_eq!(updated.rows[1].cells["avg"], json!(2030.0));
        assert_eq!(updated.rows[1].cells["formula"], json!(4060));
        assert_eq!(lifecycle.window(&store, &library, &table.id, &filtered, 0, 5).unwrap().total, 2);
        assert!(!store.database_row(&table.id, "a").unwrap().unwrap().cells.contains_key("avg"));
    }

    #[test]
    fn rollup_windows_without_formulas_use_refreshed_view_indexes() {
        use key_store::databases::ViewSort;
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Table").unwrap();
        let source = store.insert_source(serde_json::from_value(json!({"kind":"reference","title":"Source","year":2020})).unwrap()).unwrap();
        let mut schema = default_schema();
        schema.columns.push(Column { id:"refs".into(), name:"Refs".into(), kind:"relation".into(), config:json!({}) });
        schema.columns.push(Column { id:"year".into(), name:"Year".into(), kind:"rollup".into(), config:json!({"relation":"refs", "field":"year", "fn":"max"}) });
        store.save_database_schema(&table.id, &schema).unwrap();
        store.save_database_row(&table.id, Some("a"), "A", None, json!({"refs":[{"kind":"source", "id":source.id}]}).as_object().unwrap(), "").unwrap();
        store.save_database_row(&table.id, Some("b"), "B", None, &Default::default(), "").unwrap();
        let sort = ViewSpec { sorts:vec![ViewSort { column:"year".into(), descending:false }], ..Default::default() };
        let initial = lifecycle.window(&store, &library, &table.id, &sort, 0, 2).unwrap();
        assert_eq!(initial.rows[0].cells["year"], json!(2020.0));
        let simple = lifecycle.window(&store, &library, &table.id, &ViewSpec::default(), 0, 1).unwrap();
        assert_eq!(simple.rows[0].cells["year"], json!(2020.0));
        store.update_source(&source.id, json!({"year":2030}).as_object().unwrap()).unwrap();
        crate::events::library_changed();
        assert_eq!(lifecycle.window(&store, &library, &table.id, &sort, 0, 1).unwrap().rows[0].cells["year"], json!(2030.0));
    }

    #[test]
    fn rollups_resolve_target_row_workspace_lookups_and_formulas() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let target = lifecycle.create(&store, &library, "Targets").unwrap();
        let page = library.save_record(None, "page", "Page", &json!({"score":7}), "", None).unwrap();
        let mut target_schema = default_schema();
        target_schema.columns.push(Column { id:"score".into(), name:"Score".into(), kind:"lookup".into(), config:json!({"property":"score"}) });
        target_schema.columns.push(Column { id:"double".into(), name:"Double".into(), kind:"formula".into(), config:json!({"formula":"{Score} * 2"}) });
        store.save_database_schema(&target.id, &target_schema).unwrap();
        store.save_database_row(&target.id, Some("target"), "A", Some(&ItemRef::new("record", &page.id, None)), &Default::default(), "").unwrap();
        let table = lifecycle.create(&store, &library, "Rollups").unwrap();
        let mut schema = default_schema();
        schema.columns.push(Column { id:"refs".into(), name:"Refs".into(), kind:"relation".into(), config:json!({}) });
        for (id, field) in [("score_rollup", "score"), ("double_rollup", "double")] {
            schema.columns.push(Column { id:id.into(), name:id.into(), kind:"rollup".into(), config:json!({"relation":"refs", "field":field, "fn":"sum"}) });
        }
        store.save_database_schema(&table.id, &schema).unwrap();
        store.save_database_row(&table.id, Some("row"), "A", None, json!({"refs":[{"kind":"record", "id":target.id, "anchor":"row:target"}]}).as_object().unwrap(), "").unwrap();
        let window = lifecycle.window(&store, &library, &table.id, &ViewSpec::default(), 0, 1).unwrap();
        assert_eq!(window.rows[0].cells["score_rollup"], json!(7.0));
        assert_eq!(window.rows[0].cells["double_rollup"], json!(14.0));
    }

    #[test]
    fn rollup_targets_recheck_formulas_after_target_schema_changes() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let target = lifecycle.create(&store, &library, "Target").unwrap();
        let mut schema = default_schema();
        schema.columns.push(Column { id:"score".into(), name:"Score".into(), kind:"number".into(), config:json!({}) });
        schema.columns.push(Column { id:"total".into(), name:"Total".into(), kind:"rollup".into(), config:json!({"relation":"$subitems","field":null,"fn":"count"}) });
        schema.columns.push(Column { id:"result".into(), name:"Result".into(), kind:"formula".into(), config:json!({"formula":"{Score} * 2"}) });
        store.save_database_schema(&target.id, &schema).unwrap();
        store.save_database_row(&target.id, Some("target-row"), "A", None, json!({"score":5}).as_object().unwrap(), "").unwrap();
        let table = lifecycle.create(&store, &library, "Source").unwrap();
        let mut source = default_schema();
        source.columns.push(Column { id:"refs".into(), name:"Refs".into(), kind:"relation".into(), config:json!({"targetDatabase":target.id}) });
        source.columns.push(Column { id:"sum".into(), name:"Sum".into(), kind:"rollup".into(), config:json!({"relation":"refs","field":"result","fn":"sum"}) });
        store.save_database_schema(&table.id, &source).unwrap();
        store.save_database_row(&table.id, Some("source-row"), "A", None, json!({"refs":[{"kind":"record","id":target.id,"anchor":"row:target-row"}]}).as_object().unwrap(), "").unwrap();
        assert_eq!(lifecycle.window(&store, &library, &table.id, &ViewSpec::default(), 0, 1).unwrap().rows[0].cells["sum"], json!(10.0));
        schema.columns.iter_mut().find(|column| column.id == "result").unwrap().config = json!({"formula":"{Total} + 1"});
        store.save_database_schema(&target.id, &schema).unwrap();
        crate::events::library_changed();
        assert_eq!(lifecycle.window(&store, &library, &table.id, &ViewSpec::default(), 0, 1).unwrap().rows[0].cells["sum"], json!({"error":"This field reads another rollup"}));
    }

    #[test]
    fn rollup_first_window_does_not_wait_for_full_snapshot() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Table").unwrap();
        let source = store.insert_source(serde_json::from_value(json!({"kind":"reference","title":"Source","year":2020})).unwrap()).unwrap();
        let mut schema = default_schema();
        schema.columns.push(Column { id:"refs".into(), name:"Refs".into(), kind:"relation".into(), config:json!({}) });
        schema.columns.push(Column { id:"year".into(), name:"Year".into(), kind:"rollup".into(), config:json!({"relation":"refs", "field":"year", "fn":"max"}) });
        store.save_database_schema(&table.id, &schema).unwrap();
        let mut rank = key_store::databases::rank_between(None, None).unwrap();
        for n in 0..300 {
            store.save_database_row(&table.id, Some(&format!("r{n}")), &rank, None, json!({"refs":[{"kind":"source", "id":source.id}]}).as_object().unwrap(), "").unwrap();
            rank = key_store::databases::rank_between(Some(&rank), None).unwrap();
        }
        lifecycle.0.cache.lock().unwrap().pause_loading = true;
        let first = lifecycle.window(&store, &library, &table.id, &ViewSpec::default(), 0, 1).unwrap();
        assert_eq!(first.total, 300);
        assert_eq!(first.rows[0].cells["year"], json!(2020.0));
        {
            let mut cache = lifecycle.0.cache.lock().unwrap();
            assert!(cache.entries[&table.id].loading);
            cache.pause_loading = false;
            lifecycle.0.changed.notify_all();
        }
        assert_eq!(lifecycle.window(&store, &library, &table.id, &ViewSpec::default(), 299, 1).unwrap().rows[0].cells["year"], json!(2020.0));
    }

    #[test]
    fn formula_first_window_does_not_stop_the_chunk_loader() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Table").unwrap();
        let mut schema = default_schema();
        schema.columns.push(Column { id: "formula".into(), name: "Formula".into(), kind: "formula".into(), config: json!({"formula":"1 + 1"}) });
        store.save_database_schema(&table.id, &schema).unwrap();
        let mut rank = key_store::databases::rank_between(None, None).unwrap();
        for n in 0..300 {
            store.save_database_row(&table.id, Some(&format!("r{n}")), &rank, None, &Default::default(), "").unwrap();
            rank = key_store::databases::rank_between(Some(&rank), None).unwrap();
        }
        lifecycle.0.cache.lock().unwrap().pause_loading = true;
        let first = lifecycle.window(&store, &library, &table.id, &ViewSpec::default(), 0, 1).unwrap();
        assert_eq!(first.total, 300);
        assert_eq!(first.rows[0].cells["formula"], json!(2));
        {
            let mut cache = lifecycle.0.cache.lock().unwrap();
            assert!(cache.entries[&table.id].loading);
            cache.pause_loading = false;
            lifecycle.0.changed.notify_all();
        }
        let last = lifecycle.window(&store, &library, &table.id, &ViewSpec::default(), 299, 1).unwrap();
        assert_eq!(last.rows[0].id, "r299");
        assert_eq!(last.rows[0].cells["formula"], json!(2));
    }

    #[test]
    fn orphan_sweep_worker_runs_at_idle_priority() {
        let (send, receive) = std::sync::mpsc::channel();
        let worker =
            spawn_idle(move || send.send(key_store::priority::current()).unwrap()).unwrap();
        assert_eq!(receive.recv().unwrap(), key_store::priority::Class::Idle);
        worker.join().unwrap();
    }

    #[test]
    fn row_position_uses_complete_sorted_and_filtered_host_views() {
        use key_store::databases::ViewSort;
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Table").unwrap();
        for (id, rank, title) in [("a", "A", "Zulu"), ("b", "B", "Alpha"), ("c", "C", "Beta")] {
            store
                .save_database_row(
                    &table.id,
                    Some(id),
                    rank,
                    None,
                    json!({"title": title}).as_object().unwrap(),
                    "",
                )
                .unwrap();
        }
        let sorted = ViewSpec {
            sorts: vec![ViewSort {
                column: "title".into(),
                descending: false,
            }],
            ..Default::default()
        };
        assert_eq!(
            lifecycle
                .row_position(&store, &library, &table.id, &sorted, "a")
                .unwrap(),
            Some(2)
        );
        assert_eq!(
            lifecycle
                .row_position(&store, &library, &table.id, &ViewSpec::default(), "a")
                .unwrap(),
            Some(0)
        );
        let filtered = ViewSpec {
            search: "Beta".into(),
            ..Default::default()
        };
        assert_eq!(
            lifecycle
                .row_position(&store, &library, &table.id, &filtered, "c")
                .unwrap(),
            Some(0)
        );
        assert_eq!(
            lifecycle
                .row_position(&store, &library, &table.id, &filtered, "a")
                .unwrap(),
            None
        );
        assert_eq!(
            lifecycle
                .row_position(&store, &library, &table.id, &sorted, "missing")
                .unwrap(),
            None
        );
        assert_eq!(
            lifecycle
                .row_ids(&store, &library, &table.id, &sorted, 0, usize::MAX)
                .unwrap()
                .1,
            vec!["b", "c", "a"]
        );
        assert_eq!(
            lifecycle
                .row_ids(&store, &library, &table.id, &sorted, 1, 2)
                .unwrap()
                .1,
            vec!["c", "a"]
        );
        assert_eq!(
            lifecycle
                .row_ids(&store, &library, &table.id, &filtered, 0, usize::MAX)
                .unwrap()
                .1,
            vec!["c"]
        );
    }

    #[test]
    fn first_open_repairs_legacy_relation_links_at_idle() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Table").unwrap();
        let note = store.save_note(None, None, "Note", "", None).unwrap();
        let mut schema = default_schema();
        schema.columns.push(Column {
            id: "rel".into(),
            name: "Current name".into(),
            kind: "relation".into(),
            config: json!({}),
        });
        store.save_database_schema(&table.id, &schema).unwrap();
        let subject = ItemRef::new("note", &note.id, None);
        store
            .save_database_row(
                &table.id,
                Some("row"),
                "A",
                Some(&subject),
                json!({"title":"Row", "rel":[{"kind":"note","id":note.id}]})
                    .as_object()
                    .unwrap(),
                "",
            )
            .unwrap();
        let db = rusqlite::Connection::open(root.path().join("key.db")).unwrap();
        db.execute("UPDATE links SET owner_part=NULL, label='Old name' WHERE owner_kind='row' AND owner_part IS NOT NULL", []).unwrap();
        lifecycle.open(&store, &library, &table.id).unwrap();
        lifecycle.wait_for_sweeps();
        let links: Vec<(Option<String>, Option<String>)> = db
            .prepare("SELECT owner_part,label FROM links WHERE owner_kind='row' ORDER BY seq")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<std::result::Result<_, _>>()
            .unwrap();
        assert_eq!(
            links,
            vec![
                (None, Some("Subject".into())),
                (Some(format!("{}/rel", table.id)), None)
            ]
        );
        assert!(
            store
                .item_links("note", &note.id)
                .unwrap()
                .backlinks
                .iter()
                .any(|link| link.label.as_deref() == Some("Current name"))
        );
    }

    #[test]
    fn scheduled_sweep_removes_an_orphan() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        store.create_database("orphan", &default_schema()).unwrap();
        let lifecycle = Lifecycle::default();
        lifecycle
            .schedule_sweep(store.clone(), Arc::new(library.clone()))
            .unwrap();
        lifecycle.wait_for_sweeps();
        assert!(store.database("orphan").unwrap().is_none());
    }

    #[test]
    fn resolves_store_and_workspace_refs_together() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let record = library
            .save_record(None, "page", "Workspace page", &json!({}), "", None)
            .unwrap();
        let note = store.save_note(None, None, "Store note", "", None).unwrap();
        let refs = vec![
            ItemRef::new("record", &record.id, None),
            ItemRef::new("note", &note.id, None),
            ItemRef::new("record", "missing", None),
        ];
        let ends = resolve(&store, &library, &refs).unwrap();
        assert_eq!(ends.len(), 3);
        assert_eq!(ends[0].title, "Workspace page");
        assert_eq!(ends[0].detail.as_deref(), Some("page"));
        assert!(ends[0].exists);
        assert_eq!(ends[1].title, "Store note");
        assert!(ends[1].exists);
        assert!(!ends[2].exists);
    }

    #[test]
    fn lifecycle_heals_and_sweeps_only_missing_records() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        // Simulate a crash after creating the identity, before creating the schema.
        let marked = library
            .save_record(None, "database", "Table", &json!({"table":true}), "", None)
            .unwrap();
        assert!(store.database(&marked.id).unwrap().is_none());
        let snapshot = lifecycle.open(&store, &library, &marked.id).unwrap();
        assert_eq!(snapshot.schema, default_schema());
        assert_eq!(snapshot.row_count, 0);
        assert_eq!(
            lifecycle
                .open(&store, &library, &marked.id)
                .unwrap()
                .revision,
            1
        );

        // A record of any kind still protects its schema, even if not visible in listings.
        let other = library
            .save_record(None, "page", "Other", &json!({}), "", None)
            .unwrap();
        store.create_database(&other.id, &default_schema()).unwrap();
        store.create_database("orphan", &default_schema()).unwrap();
        lifecycle.sweep(&store, &library).unwrap();
        assert!(store.database("orphan").unwrap().is_none());
        assert!(store.database(&other.id).unwrap().is_some());
        assert!(store.database(&marked.id).unwrap().is_some());

        let legacy = library
            .save_record(None, "database", "Legacy", &json!({}), "", None)
            .unwrap();
        assert!(lifecycle.open(&store, &library, &legacy.id).is_err());
        assert!(!lifecycle.delete(&store, &library, &legacy.id).unwrap());
        assert!(library.workspace_record(&legacy.id).unwrap().is_some());
        assert!(lifecycle.delete(&store, &library, &marked.id).unwrap());
        assert!(library.workspace_record(&marked.id).unwrap().is_none());
        assert!(store.database(&marked.id).unwrap().is_none());
        lifecycle.wait_for_sweeps();
    }

    #[test]
    fn create_row_and_interrupted_delete() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let record = lifecycle.create(&store, &library, "Table").unwrap();
        assert_eq!(record.properties["table"], true);
        let note = store.save_note(None, None, "Subject", "", None).unwrap();
        let subject = ItemRef::new("note", &note.id, None);
        let row = store
            .save_database_row(
                &record.id,
                None,
                "A",
                Some(&subject),
                json!({"title":"Row"}).as_object().unwrap(),
                "Body",
            )
            .unwrap();
        assert_eq!(
            lifecycle
                .row(&store, &library, &record.id, &row.id, None)
                .unwrap()
                .unwrap()
                .body,
            "Body"
        );
        assert_eq!(
            store.item_links("note", &note.id).unwrap().backlinks.len(),
            1
        );
        // Simulate a crash after the record deletion, before the store deletion.
        assert!(library.delete_table_record(&record.id).unwrap());
        assert!(store.database(&record.id).unwrap().is_some());
        lifecycle.sweep(&store, &library).unwrap();
        assert!(store.database(&record.id).unwrap().is_none());
        assert!(
            store
                .item_links("note", &note.id)
                .unwrap()
                .backlinks
                .is_empty()
        );
    }

    #[test]
    fn snapshot_cache_evicts_and_reloads_the_same_window() {
        use key_store::databases::ViewSpec;
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let first = lifecycle.create(&store, &library, "First").unwrap();
        let second = lifecycle.create(&store, &library, "Second").unwrap();
        let third = lifecycle.create(&store, &library, "Third").unwrap();
        for (record, title) in [(&first, "One"), (&second, "Two"), (&third, "Three")] {
            store
                .save_database_row(
                    &record.id,
                    None,
                    "A",
                    None,
                    json!({"title":title}).as_object().unwrap(),
                    "body",
                )
                .unwrap();
        }
        let window = |id: &str| {
            lifecycle
                .with_snapshot(&store, &library, id, |snapshot| {
                    snapshot.window(&ViewSpec::default(), 0, 10)
                })
                .unwrap()
        };
        let original = serde_json::to_value(window(&first.id)).unwrap();
        window(&second.id);
        window(&third.id);
        {
            let mut cache = lifecycle.0.cache.lock().unwrap();
            let sizes: Vec<_> = cache
                .entries
                .values()
                .map(|entry| entry.snapshot.estimated_size())
                .collect();
            cache.budget = sizes.iter().sum::<usize>() - sizes.iter().min().unwrap() / 2;
            cache.entries.clear();
        }
        window(&first.id);
        window(&second.id);
        window(&third.id);
        {
            let cache = lifecycle.0.cache.lock().unwrap();
            assert!(!cache.entries.contains_key(&first.id));
            assert!(cache.entries.contains_key(&second.id));
            assert!(cache.entries.contains_key(&third.id));
        }
        assert_eq!(serde_json::to_value(window(&first.id)).unwrap(), original);
        let cache = lifecycle.0.cache.lock().unwrap();
        assert!(!cache.entries.contains_key(&second.id));
        assert!(cache.entries.contains_key(&first.id));
        assert!(cache.entries.contains_key(&third.id));
    }

    #[test]
    fn apply_merges_stale_edits_and_every_operation_round_trips() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Table").unwrap();
        let note = store.save_note(None, None, "Note", "", None).unwrap();
        let base = lifecycle
            .open(&store, &library, &table.id)
            .unwrap()
            .revision;
        let apply = |base, value: serde_json::Value| {
            let ops: Vec<DatabaseOp> = serde_json::from_value(value).unwrap();
            lifecycle
                .apply(&store, &library, &table.id, base, &ops)
                .unwrap()
        };
        let added = apply(
            base,
            json!([
                {"type":"addColumn","column":{"id":"extra","name":"Extra","type":"text","config":{}}},
                {"type":"addColumn","column":{"id":"relation","name":"Relation","type":"relation","config":{}}},
                {"type":"addView","view":{"id":"new","name":"New"}},
                {"type":"addRow","rowId":"r","rank":"A","subject":{"kind":"note","id":note.id},"cells":{"title":"Old","extra":"old","relation":[{"kind":"note","id":note.id}]},"body":"Body"}
            ]),
        );
        let first = lifecycle
            .window(&store, &library, &table.id, &ViewSpec::default(), 0, 10)
            .unwrap();
        assert_eq!(first.rows[0].cells["title"], "Old");
        assert_eq!(
            store.item_links("note", &note.id).unwrap().backlinks.len(),
            2
        );
        let stale = added.revision;
        apply(
            stale,
            json!([{"type":"setCell","rowId":"r","columnId":"title","value":"First"}]),
        );
        apply(
            stale,
            json!([{"type":"setCell","rowId":"r","columnId":"extra","value":"Other"}]),
        );
        let merged = lifecycle
            .window(&store, &library, &table.id, &ViewSpec::default(), 0, 10)
            .unwrap();
        assert_eq!(merged.rows[0].cells["title"], "First");
        assert_eq!(merged.rows[0].cells["extra"], "Other");
        let last = apply(
            stale,
            json!([{"type":"setCell","rowId":"r","columnId":"title","value":"Last"}]),
        );
        assert_eq!(
            lifecycle
                .window(&store, &library, &table.id, &ViewSpec::default(), 0, 10)
                .unwrap()
                .rows[0]
                .cells["title"],
            "Last"
        );
        let updated = apply(
            last.revision,
            json!([
                {"type":"moveRow","rowId":"r","rank":"B"}, {"type":"setBody","rowId":"r","body":"Changed"},
                {"type":"updateColumn","column":{"id":"extra","name":"Renamed","type":"text","config":{}}},
                {"type":"reorderColumns","columnIds":["title","relation","extra"]},
                {"type":"updateView","view":{"id":"new","name":"Renamed view"}}
            ]),
        );
        let open = lifecycle.open(&store, &library, &table.id).unwrap();
        assert_eq!(
            open.schema
                .columns
                .iter()
                .map(|c| c.id.as_str())
                .collect::<Vec<_>>(),
            vec!["title", "relation", "extra"]
        );
        assert_eq!(open.schema.columns[2].name, "Renamed");
        assert!(
            open.schema
                .views
                .iter()
                .any(|view| view["name"] == "Renamed view")
        );
        assert_eq!(
            lifecycle
                .window(&store, &library, &table.id, &ViewSpec::default(), 0, 10)
                .unwrap()
                .rows[0]
                .rank,
            "B"
        );
        assert_eq!(
            lifecycle
                .row(&store, &library, &table.id, "r", None)
                .unwrap()
                .unwrap()
                .body,
            "Changed"
        );
        let removed = apply(
            updated.revision,
            json!([
                {"type":"deleteView","viewId":"new"}, {"type":"deleteColumn","columnId":"extra"}, {"type":"deleteRow","rowId":"r"}
            ]),
        );
        assert_eq!(removed.deleted_row_ids, vec!["r"]);
        let open = lifecycle.open(&store, &library, &table.id).unwrap();
        assert!(!open.schema.columns.iter().any(|c| c.id == "extra"));
        assert!(!open.schema.views.iter().any(|view| view["id"] == "new"));
        assert_eq!(
            lifecycle
                .window(&store, &library, &table.id, &ViewSpec::default(), 0, 10)
                .unwrap()
                .total,
            0
        );
        lifecycle.journal_step(|| store.undo()).unwrap();
        assert_eq!(
            lifecycle
                .window(&store, &library, &table.id, &ViewSpec::default(), 0, 10)
                .unwrap()
                .total,
            1
        );
        assert_eq!(
            store.item_links("note", &note.id).unwrap().backlinks.len(),
            2
        );
        lifecycle.wait_for_sweeps();
    }

    #[test]
    fn journal_undo_and_redo_reload_rows_and_their_links() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Table").unwrap();
        let note = store.save_note(None, None, "Subject", "", None).unwrap();
        let subject = ItemRef::new("note", &note.id, None);
        let row = store
            .save_database_row(
                &table.id,
                None,
                "A",
                Some(&subject),
                json!({"title":"Row"}).as_object().unwrap(),
                "",
            )
            .unwrap();
        let view = || {
            lifecycle
                .window(&store, &library, &table.id, &ViewSpec::default(), 0, 10)
                .unwrap()
        };
        assert_eq!(view().total, 1);
        store.delete_database_row(&table.id, &row.id).unwrap();
        // The future apply command drops its snapshot after the deletion.
        lifecycle.journal_step(|| Ok(())).unwrap();
        assert_eq!(view().total, 0);
        assert!(
            store
                .item_links("note", &note.id)
                .unwrap()
                .backlinks
                .is_empty()
        );
        lifecycle.journal_step(|| store.undo()).unwrap();
        let restored = view();
        assert_eq!(restored.total, 1);
        assert_eq!(restored.rows[0].id, row.id);
        assert_eq!(
            store.item_links("note", &note.id).unwrap().backlinks.len(),
            1
        );
        lifecycle.journal_step(|| store.redo()).unwrap();
        assert_eq!(view().total, 0);
        assert!(
            store
                .item_links("note", &note.id)
                .unwrap()
                .backlinks
                .is_empty()
        );
    }

    #[test]
    fn journal_replay_discards_an_in_flight_initial_snapshot() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Table").unwrap();
        let row = store
            .save_database_row(
                &table.id,
                None,
                "A",
                None,
                json!({"title":"Row"}).as_object().unwrap(),
                "",
            )
            .unwrap();
        store.delete_database_row(&table.id, &row.id).unwrap();
        lifecycle.0.cache.lock().unwrap().pause_after_read = Some(table.id.clone());
        std::thread::scope(|scope| {
            let opening = scope.spawn(|| lifecycle.open(&store, &library, &table.id));
            {
                let mut cache = lifecycle.0.cache.lock().unwrap();
                while !cache.read_paused {
                    cache = lifecycle.0.changed.wait(cache).unwrap();
                }
            }
            lifecycle.journal_step(|| store.undo()).unwrap();
            {
                let mut cache = lifecycle.0.cache.lock().unwrap();
                cache.pause_after_read = None;
                lifecycle.0.changed.notify_all();
            }
            assert_eq!(opening.join().unwrap().unwrap().row_count, 1);
        });
        assert_eq!(
            lifecycle
                .window(&store, &library, &table.id, &ViewSpec::default(), 0, 10)
                .unwrap()
                .total,
            1
        );
    }

    #[test]
    fn generation_refreshes_relation_sort_and_broken_sources() {
        use key_store::databases::ViewSort;
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Table").unwrap();
        let a = store
            .insert_source(serde_json::from_value(json!({"kind":"pdf","title":"Alpha"})).unwrap())
            .unwrap();
        let b = store
            .insert_source(serde_json::from_value(json!({"kind":"pdf","title":"Beta"})).unwrap())
            .unwrap();
        let mut schema = store.database(&table.id).unwrap().unwrap().schema;
        schema.columns.push(Column {
            id: "relation".into(),
            name: "Relation".into(),
            kind: "relation".into(),
            config: json!({}),
        });
        store.save_database_schema(&table.id, &schema).unwrap();
        for (rank, row, source) in [("A", "a", &a), ("B", "b", &b)] {
            store
                .save_database_row(
                    &table.id,
                    Some(row),
                    rank,
                    None,
                    json!({"title":row,"relation":[{"kind":"source","id":source.id}]})
                        .as_object()
                        .unwrap(),
                    "",
                )
                .unwrap();
        }
        let sort = ViewSpec {
            sorts: vec![ViewSort {
                column: "relation".into(),
                descending: false,
            }],
            ..Default::default()
        };
        let first = lifecycle
            .window(&store, &library, &table.id, &sort, 0, 10)
            .unwrap();
        assert_eq!(
            first
                .rows
                .iter()
                .map(|row| row.id.as_str())
                .collect::<Vec<_>>(),
            vec!["a", "b"]
        );
        store
            .update_source(&a.id, json!({"title":"Zulu"}).as_object().unwrap())
            .unwrap();
        crate::events::library_changed();
        let renamed = lifecycle
            .window(&store, &library, &table.id, &sort, 0, 10)
            .unwrap();
        assert_eq!(
            renamed
                .rows
                .iter()
                .map(|row| row.id.as_str())
                .collect::<Vec<_>>(),
            vec!["b", "a"]
        );
        assert!(
            renamed
                .resolved_refs
                .iter()
                .any(|end| end.id == a.id && end.title == "Zulu" && end.exists)
        );
        let search = ViewSpec {
            search: "Zulu".into(),
            ..Default::default()
        };
        let found = lifecycle
            .window(&store, &library, &table.id, &search, 0, 10)
            .unwrap();
        assert_eq!(found.total, 1);
        assert_eq!(found.rows[0].id, "a");
        {
            let mut cache = lifecycle.0.cache.lock().unwrap();
            let entry = cache.entries.get_mut(&table.id).unwrap();
            assert!(!entry.resolved_ready);
            assert!(entry.snapshot.has_cached_view(&sort).unwrap());
            assert!(entry.snapshot.has_cached_view(&search).unwrap());
            assert!(
                entry
                    .snapshot
                    .window(&sort, 0, 10)
                    .unwrap()
                    .resolved_refs
                    .is_empty()
            );
        }
        store.delete(&[a.id.clone()]).unwrap();
        crate::events::library_changed();
        let deleted = lifecycle
            .window(&store, &library, &table.id, &ViewSpec::default(), 0, 10)
            .unwrap();
        assert!(
            deleted
                .resolved_refs
                .iter()
                .any(|end| end.id == a.id && !end.exists)
        );
    }

    #[test]
    fn windows_resolve_only_their_rows_and_hydrate_workspace_and_store_lookups() {
        use key_store::databases::{ViewFilter, ViewSort};
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Table").unwrap();
        let first = library
            .save_record(None, "page", "Zulu", &json!({"status":"ready"}), "", None)
            .unwrap();
        let second = library
            .save_record(
                None,
                "page",
                "Alpha",
                &json!({"status":"waiting"}),
                "workspace body",
                None,
            )
            .unwrap();
        let note = store.save_note(None, None, "Note title", "", None).unwrap();
        let mut schema = store.database(&table.id).unwrap().unwrap().schema;
        for (id, kind, config) in [
            ("relation", "relation", json!({})),
            ("name", "lookup", json!({"field":"title"})),
            ("status", "lookup", json!({"property":"status"})),
            ("body", "lookup", json!({"field":"body"})),
        ] {
            schema.columns.push(Column {
                id: id.into(),
                name: id.into(),
                kind: kind.into(),
                config,
            });
        }
        store.save_database_schema(&table.id, &schema).unwrap();
        let subjects = [
            ItemRef::new("record", &first.id, None),
            ItemRef::new("record", &second.id, None),
            ItemRef::new("note", &note.id, None),
        ];
        for (i, subject) in subjects.iter().enumerate() {
            let relation = if i == 0 {
                json!([{"kind":"note","id":note.id}])
            } else {
                json!([{"kind":"record","id":first.id}, {"kind":"record","id":"missing"}])
            };
            store
                .save_database_row(
                    &table.id,
                    None,
                    &["A", "B", "C"][i],
                    Some(subject),
                    json!({"title":format!("Row {i}"),"relation":relation})
                        .as_object()
                        .unwrap(),
                    "",
                )
                .unwrap();
        }
        let result = lifecycle
            .window(&store, &library, &table.id, &ViewSpec::default(), 1, 1)
            .unwrap();
        assert_eq!(result.total, 3);
        assert_eq!(
            result.revision,
            store.database(&table.id).unwrap().unwrap().revision
        );
        assert_eq!(result.rows[0].cells["name"], "Alpha");
        assert_eq!(result.rows[0].cells["status"], "waiting");
        assert_eq!(result.rows[0].cells["body"], "workspace body");
        let full = lifecycle
            .row(&store, &library, &table.id, &result.rows[0].id, None)
            .unwrap()
            .unwrap();
        assert_eq!(full.cells["name"], "Alpha");
        assert_eq!(full.cells["status"], "waiting");
        assert_eq!(full.cells["body"], "workspace body");
        assert_eq!(result.resolved_refs.len(), 3);
        assert!(
            result
                .resolved_refs
                .iter()
                .any(|end| end.id == "missing" && !end.exists)
        );
        assert!(
            result
                .resolved_refs
                .iter()
                .any(|end| end.id == second.id && end.title == "Alpha" && end.exists)
        );
        assert!(
            result
                .resolved_refs
                .iter()
                .any(|end| end.id == first.id && end.title == "Zulu" && end.exists)
        );
        assert!(!result.resolved_refs.iter().any(|end| end.id == note.id));
        let note_row = lifecycle
            .window(&store, &library, &table.id, &ViewSpec::default(), 2, 1)
            .unwrap();
        assert_eq!(note_row.rows[0].cells["name"], "Note title");
        let sorted = ViewSpec {
            sorts: vec![ViewSort {
                column: "name".into(),
                descending: false,
            }],
            ..Default::default()
        };
        let sorted_window = lifecycle
            .window(&store, &library, &table.id, &sorted, 0, 3)
            .unwrap();
        assert_eq!(
            sorted_window
                .rows
                .iter()
                .map(|row| row.cells["name"].as_str().unwrap())
                .collect::<Vec<_>>(),
            vec!["Alpha", "Note title", "Zulu"]
        );
        let filtered = ViewSpec {
            filter: Some(ViewFilter::Condition {
                column: "status".into(),
                op: "is".into(),
                value: json!("ready"),
            }),
            ..Default::default()
        };
        assert_eq!(
            lifecycle
                .window(&store, &library, &table.id, &filtered, 0, 10)
                .unwrap()
                .total,
            1
        );
        library
            .save_record(
                Some(&second.id),
                "page",
                "Renamed",
                &json!({"status":"done"}),
                "workspace body",
                Some(second.revision),
            )
            .unwrap();
        crate::events::library_changed();
        let resorted = lifecycle
            .window(&store, &library, &table.id, &sorted, 0, 3)
            .unwrap();
        assert_eq!(
            resorted
                .rows
                .iter()
                .map(|row| row.cells["name"].as_str().unwrap())
                .collect::<Vec<_>>(),
            vec!["Note title", "Renamed", "Zulu"]
        );
        {
            let cache = lifecycle.0.cache.lock().unwrap();
            let snapshot = &cache.entries[&table.id].snapshot;
            assert!(snapshot.has_cached_view(&sorted).unwrap());
        }
        let refreshed = lifecycle
            .window(&store, &library, &table.id, &ViewSpec::default(), 1, 1)
            .unwrap();
        assert_eq!(refreshed.rows[0].cells["name"], "Renamed");
        assert_eq!(refreshed.rows[0].cells["status"], "done");
    }

    #[test]
    fn lookup_evaluation_does_not_block_apply_and_retries_after_write() {
        use key_store::databases::ViewSort;
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Table").unwrap();
        let mut schema = store.database(&table.id).unwrap().unwrap().schema;
        schema.columns.push(Column {
            id: "name".into(),
            name: "Name".into(),
            kind: "lookup".into(),
            config: json!({"field":"title"}),
        });
        store.save_database_schema(&table.id, &schema).unwrap();
        let row = store
            .save_database_row(
                &table.id,
                None,
                "A",
                None,
                json!({"title":"Before"}).as_object().unwrap(),
                "",
            )
            .unwrap();
        let revision = store.database(&table.id).unwrap().unwrap().revision;
        let view = ViewSpec {
            sorts: vec![ViewSort {
                column: "name".into(),
                descending: false,
            }],
            ..Default::default()
        };
        lifecycle.0.cache.lock().unwrap().pause_evaluation = true;
        std::thread::scope(|scope| {
            let reader =
                scope.spawn(|| lifecycle.window(&store, &library, &table.id, &view, 0, 10));
            {
                let mut cache = lifecycle.0.cache.lock().unwrap();
                while !cache.evaluation_paused {
                    cache = lifecycle.0.changed.wait(cache).unwrap();
                }
                assert!(cache.evaluating_bytes[&table.id] > 0);
            }
            let (tx, rx) = std::sync::mpsc::channel();
            let (lifecycle, store, library, table, row) =
                (&lifecycle, &store, &library, &table, &row);
            scope.spawn(move || {
                let ops = [DatabaseOp::SetCell {
                    row_id: row.id.clone(),
                    column_id: "title".into(),
                    value: json!("After"),
                }];
                tx.send(lifecycle.apply(&store, library, &table.id, revision, &ops))
                    .unwrap();
            });
            let applied = rx.recv_timeout(Duration::from_secs(5));
            {
                let mut cache = lifecycle.0.cache.lock().unwrap();
                cache.pause_evaluation = false;
                lifecycle.0.changed.notify_all();
            }
            applied
                .expect("apply waited for lookup evaluation")
                .unwrap();
            assert_eq!(
                reader.join().unwrap().unwrap().rows[0].cells["title"],
                "After"
            );
        });
    }

    #[test]
    fn nested_window_waits_for_children_in_later_snapshot_chunks() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Tree").unwrap();
        for i in 0..300 {
            store.save_database_row(&table.id, Some(&format!("r{i:03}")), &format!("A{i:03}A"), None,
                json!({"title":format!("Row {i}")}).as_object().unwrap(), "").unwrap();
        }
        let revision = store.database(&table.id).unwrap().unwrap().revision;
        store.apply_database_ops(&table.id, revision, &[key_store::databases::DatabaseOp::SetParent {
            row_id: "r299".into(), parent_id: Some("r000".into()), after: None,
        }]).unwrap();
        lifecycle.0.cache.lock().unwrap().pause_loading = true;
        lifecycle.open(&store, &library, &table.id).unwrap();
        std::thread::scope(|scope| {
            let (tx, rx) = std::sync::mpsc::channel();
            let (lifecycle, store, library, id) = (&lifecycle, &store, &library, &table.id);
            scope.spawn(move || {
                let view = ViewSpec { nested: true, ..Default::default() };
                tx.send(lifecycle.window(store, library, id, &view, 0, 2)).unwrap();
            });
            let early = rx.recv_timeout(Duration::from_millis(100));
            {
                let mut cache = lifecycle.0.cache.lock().unwrap();
                cache.pause_loading = false;
                lifecycle.0.changed.notify_all();
            }
            assert!(matches!(early, Err(std::sync::mpsc::RecvTimeoutError::Timeout)));
            let window = rx.recv_timeout(Duration::from_secs(5)).unwrap().unwrap();
            assert_eq!(window.rows.iter().map(|r| (r.id.as_str(), r.depth)).collect::<Vec<_>>(), [("r000", 0), ("r299", 1)]);
            assert_eq!(window.rows[0].child_count, 1);
        });
    }

    #[test]
    fn first_window_arrives_before_fifty_thousand_rows_finish_loading() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let record = lifecycle.create(&store, &library, "Large").unwrap();
        let cells = json!({"title":"row"}).as_object().unwrap().clone();
        for i in 0..50_000 {
            store
                .save_database_row(
                    &record.id,
                    Some(&format!("r{i:05}")),
                    &format!("A{i:05}A"),
                    None,
                    &cells,
                    "",
                )
                .unwrap();
        }
        lifecycle.0.cache.lock().unwrap().pause_loading = true;
        let opened = lifecycle.open(&store, &library, &record.id).unwrap();
        assert_eq!(opened.row_count, 50_000);
        let window = lifecycle
            .window(&store, &library, &record.id, &ViewSpec::default(), 0, 200)
            .unwrap();
        assert_eq!(window.rows.len(), 200);
        assert_eq!(window.total, 50_000);
        assert_eq!(window.rows[0].id, "r00000");
        {
            let mut cache = lifecycle.0.cache.lock().unwrap();
            let entry = cache.entries.get(&record.id).unwrap();
            assert!(entry.loading);
            assert_eq!(entry.snapshot.len(), SNAPSHOT_CHUNK);
            cache.pause_loading = false;
            lifecycle.0.changed.notify_all();
        }
        let count = lifecycle
            .with_snapshot(&store, &library, &record.id, |snapshot| Ok(snapshot.len()))
            .unwrap();
        assert_eq!(count, 50_000);
    }

    #[test]
    fn loading_restarts_if_a_row_changes_between_chunks() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let record = lifecycle.create(&store, &library, "Changing").unwrap();
        for i in 0..300 {
            store
                .save_database_row(
                    &record.id,
                    Some(&format!("r{i:03}")),
                    &format!("A{i:03}A"),
                    None,
                    json!({"title":"old"}).as_object().unwrap(),
                    "",
                )
                .unwrap();
        }
        lifecycle.0.cache.lock().unwrap().pause_loading = true;
        lifecycle.open(&store, &library, &record.id).unwrap();
        store
            .save_database_row(
                &record.id,
                Some("r000"),
                "A000A",
                None,
                json!({"title":"new"}).as_object().unwrap(),
                "",
            )
            .unwrap();
        {
            let mut cache = lifecycle.0.cache.lock().unwrap();
            cache.pause_loading = false;
            lifecycle.0.changed.notify_all();
        }
        let title = lifecycle
            .with_snapshot(&store, &library, &record.id, |snapshot| {
                Ok(snapshot.window(&ViewSpec::default(), 0, 1)?.rows[0].cells["title"].clone())
            })
            .unwrap();
        assert_eq!(title, json!("new"));
    }

    #[test]
    fn an_initial_load_does_not_lock_the_other_database_cache() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let slow = lifecycle.create(&store, &library, "Slow").unwrap();
        let other = lifecycle.create(&store, &library, "Other").unwrap();
        lifecycle.0.cache.lock().unwrap().pause_initial = Some(slow.id.clone());
        std::thread::scope(|scope| {
            let slow_open = scope.spawn(|| lifecycle.open(&store, &library, &slow.id));
            {
                let mut cache = lifecycle.0.cache.lock().unwrap();
                while !cache.pending.contains(&slow.id) {
                    cache = lifecycle.0.changed.wait(cache).unwrap();
                }
            }
            assert_eq!(
                lifecycle
                    .open(&store, &library, &other.id)
                    .unwrap()
                    .row_count,
                0
            );
            {
                let mut cache = lifecycle.0.cache.lock().unwrap();
                cache.pause_initial = None;
                lifecycle.0.changed.notify_all();
            }
            assert_eq!(slow_open.join().unwrap().unwrap().row_count, 0);
        });
    }

    #[test]
    fn residency_marks_shown_and_warm_and_put_away_releases_snapshot() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Table").unwrap();
        store
            .save_database_row(
                &table.id,
                None,
                "A",
                None,
                json!({"title":"Row"}).as_object().unwrap(),
                "",
            )
            .unwrap();
        lifecycle
            .set_residency(&library, &table.id, Residency::Shown)
            .unwrap();
        lifecycle.open(&store, &library, &table.id).unwrap();
        assert!(lifecycle.0.cache.lock().unwrap().entries[&table.id].shown);
        lifecycle.journal_step(|| Ok(())).unwrap();
        lifecycle.open(&store, &library, &table.id).unwrap();
        assert!(lifecycle.0.cache.lock().unwrap().entries[&table.id].shown);
        lifecycle
            .set_residency(&library, &table.id, Residency::Warm)
            .unwrap();
        assert!(!lifecycle.0.cache.lock().unwrap().entries[&table.id].shown);
        lifecycle
            .set_residency(&library, &table.id, Residency::PutAway)
            .unwrap();
        assert!(
            !lifecycle
                .0
                .cache
                .lock()
                .unwrap()
                .entries
                .contains_key(&table.id)
        );
        assert_eq!(
            lifecycle
                .window(&store, &library, &table.id, &ViewSpec::default(), 0, 10)
                .unwrap()
                .total,
            1
        );
        assert!(!lifecycle.0.cache.lock().unwrap().entries[&table.id].shown);
        assert!(
            lifecycle
                .set_residency(&library, "missing", Residency::Shown)
                .is_err()
        );
        assert_eq!(
            serde_json::from_value::<Residency>(json!("putAway")).unwrap(),
            Residency::PutAway
        );
    }

    #[test]
    fn putting_away_cancels_an_initial_load() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let table = lifecycle.create(&store, &library, "Table").unwrap();
        lifecycle.0.cache.lock().unwrap().pause_after_read = Some(table.id.clone());
        std::thread::scope(|scope| {
            let opening = scope.spawn(|| lifecycle.open(&store, &library, &table.id));
            {
                let mut cache = lifecycle.0.cache.lock().unwrap();
                while !cache.read_paused {
                    cache = lifecycle.0.changed.wait(cache).unwrap();
                }
            }
            lifecycle
                .set_residency(&library, &table.id, Residency::PutAway)
                .unwrap();
            {
                let mut cache = lifecycle.0.cache.lock().unwrap();
                cache.pause_after_read = None;
                lifecycle.0.changed.notify_all();
            }
            assert!(opening.join().unwrap().is_err());
        });
        assert!(
            !lifecycle
                .0
                .cache
                .lock()
                .unwrap()
                .entries
                .contains_key(&table.id)
        );
        assert_eq!(
            lifecycle
                .open(&store, &library, &table.id)
                .unwrap()
                .row_count,
            0
        );
    }

    #[test]
    fn idle_expiry_and_budget_preserve_shown_snapshots() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let shown = lifecycle.create(&store, &library, "Shown").unwrap();
        let hidden = lifecycle.create(&store, &library, "Hidden").unwrap();
        lifecycle.open(&store, &library, &shown.id).unwrap();
        lifecycle.open(&store, &library, &hidden.id).unwrap();
        let mut cache = lifecycle.0.cache.lock().unwrap();
        cache.entries.get_mut(&shown.id).unwrap().shown = true;
        let expiry = Instant::now() + SNAPSHOT_IDLE + Duration::from_secs(1);
        cache.expire(expiry);
        assert!(cache.entries.contains_key(&shown.id));
        assert!(!cache.entries.contains_key(&hidden.id));
        cache.budget = 0;
        cache.enforce_budget(None);
        assert!(cache.entries.contains_key(&shown.id));
    }

    #[test]
    fn sweep_keeps_a_trashed_document_record() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let imports = key_library::Imports::default();
        let bytes = b"test document";
        let upload = imports
            .begin(&library, "Document".into(), bytes.len() as u64)
            .unwrap();
        imports.append(&upload, 0, bytes).unwrap();
        let document = imports.finish(&library, &upload).unwrap();
        let record_id = format!("source:{}", document.hash);
        store
            .create_database(&record_id, &default_schema())
            .unwrap();
        library.set_removed(&document.hash, true).unwrap();
        assert!(
            library
                .records_by_id(std::slice::from_ref(&record_id))
                .unwrap()
                .is_empty()
        );
        Lifecycle::default().sweep(&store, &library).unwrap();
        assert!(store.database(&record_id).unwrap().is_some());
        library.set_removed(&document.hash, false).unwrap();
        assert!(library.records_by_id(&[record_id]).unwrap().len() == 1);
    }
}

/// `database.changed`'s rows for rows added by matching or auto-add.
fn added(rows: &[String]) -> serde_json::Value {
    serde_json::json!({ "rowIds": rows, "createdRowIds": rows, "deletedRowIds": [], "columns": [] })
}

/// The workspace record kind of a database container (F11).
/// A workspace record that shows a shared type's rows across databases (B3).
pub const TYPE_VIEW: &str = "view";
pub const CONTAINER: &str = "container";

/// A container record's member databases, in order.
fn members_of(record: &WorkspaceRecord) -> Vec<String> {
    record.properties.get("databases").and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or_default()
}
