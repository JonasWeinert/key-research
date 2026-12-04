// Import and sync share one pass: Zotero now, Key now and what Key last took from Zotero
// (the base, in zotero-sync.sqlite) are compared value by value. A value changed only in
// Zotero is applied, one changed only in Key is kept, and one changed in both keeps Key's
// version and is reported. Items deleted in Zotero go to Key's trash; notes are deleted
// only when they were not edited in Key; nothing deleted in Key is brought back.
use crate::{
    Conflict, ImportOptions, ImportReport, ORIGIN, Progress, Result, html,
    snapshot::{Snapshot, ZItem},
    state::{State, Tracked},
};
use key_store::{Source, SourceInput, Store};
use serde_json::{Map, Value as Json, json};
use std::collections::{BTreeMap, HashMap, HashSet};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    /// A one-time import: adds and updates, never trashes or deletes.
    Import,
    /// Also follows deletions in Zotero.
    Sync,
}

const FILE_FIELDS: [&str; 3] = ["f:filePath", "f:mime", "f:fileSize"];
const MAX_REPORTED_CONFLICTS: usize = 200;

/// What changed in Key alone on one synced item since the last run, for Zotero to take.
#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct Push {
    /// The Zotero item.
    pub key: String,
    /// The sync's names ("f:title", "p:Call number") with Key's values.
    pub values: Vec<(String, Json)>,
    /// The whole list, when it changed.
    pub creators: Option<Vec<key_store::Creator>>,
    pub add_tags: Vec<String>,
    pub remove_tags: Vec<String>,
    /// Zotero collection keys.
    pub add_collections: Vec<String>,
    pub remove_collections: Vec<String>,
}

impl Push {
    fn is_empty(&self) -> bool {
        self.values.is_empty() && self.creators.is_none() && self.add_tags.is_empty() && self.remove_tags.is_empty() && self.add_collections.is_empty() && self.remove_collections.is_empty()
    }

    /// The names of the sync's view this push covers.
    fn names(&self) -> Vec<String> {
        let mut names: Vec<String> = self.values.iter().map(|(name, _)| name.clone()).collect();
        if self.creators.is_some() {
            names.push("creators".into());
        }
        if !self.add_tags.is_empty() || !self.remove_tags.is_empty() {
            names.push("tags".into());
        }
        if !self.add_collections.is_empty() || !self.remove_collections.is_empty() {
            names.push("collections".into());
        }
        names
    }
}

/// How Zotero took a push.
pub(crate) enum Pushed {
    /// Saved; `skipped` names values Zotero has no place for on this item.
    Done { skipped: Vec<String> },
    /// Not now (Zotero stopped answering, or the item changed there meanwhile): the next
    /// run tries again.
    Retry,
    /// Zotero will not take it (a read-only library, an item in its trash).
    Rejected(String),
}

/// Writes to Zotero; only a sync through the plugin has one.
pub(crate) trait Pusher {
    /// When writing back was turned on. Only a base written since then is trusted to tell
    /// a change made in Key: what was edited before stays as it is on both sides.
    fn since(&self) -> i64;
    fn push(&self, push: &Push) -> Pushed;
}

/// What became of an item's push: the names Zotero now has Key's value for, and those
/// still to send.
#[derive(Default)]
struct Sent {
    applied: Vec<String>,
    pending: Vec<String>,
}

pub fn run(store: &Store, options: &ImportOptions, mode: Mode, progress: &dyn Fn(Progress)) -> Result<ImportReport> {
    let data_dir = options.data_dir.clone().or_else(crate::default_data_dir).ok_or("No Zotero library found. Choose its data folder (it contains zotero.sqlite).")?;
    progress(Progress::new("reading", 0, 0));
    let snapshot = Snapshot::load(&data_dir)?;
    let mut saved = options.clone();
    saved.data_dir = Some(data_dir);
    let report = run_snapshot(store, &saved, mode, &snapshot, None, progress)?;
    let state = State::open(store.root())?;
    state.set_meta("options", &serde_json::to_string(&saved).map_err(|e| e.to_string())?)?;
    state.set_meta("stamp", &serde_json::to_string(&snapshot.stamp).map_err(|e| e.to_string())?)?;
    drop(snapshot);
    // The copy is only needed while the import dialog or a run is open.
    Snapshot::forget();
    Ok(report)
}

/// One pass over a library read either from zotero.sqlite or from the Key Sync plugin.
/// With a `pusher`, values changed in Key alone are written to Zotero as well.
pub(crate) fn run_snapshot(store: &Store, options: &ImportOptions, mode: Mode, snapshot: &Snapshot, pusher: Option<&dyn Pusher>, progress: &dyn Fn(Progress)) -> Result<ImportReport> {
    let data_dir = snapshot.data_dir.clone();
    let mut state = State::open(store.root())?;
    let mut run = Run {
        store,
        options,
        mode,
        snapshot,
        report: ImportReport { data_dir, ..Default::default() },
        collection_ids: HashMap::new(),
        collection_keys: HashMap::new(),
        source_of: HashMap::new(),
        fill_only: false,
        pusher: pusher.filter(|_| mode == Mode::Sync),
        item_changes: HashMap::new(),
        note_changes: HashMap::new(),
        collection_changes: HashMap::new(),
        resolutions: resolutions(&state),
        resolved: Vec::new(),
    };
    let tracked_items = state.all("item")?;
    let tracked_notes = state.all("note")?;
    let tracked_collections = state.all("collection")?;
    let scope = run.scope();
    run.known_collections(&tracked_collections)?;
    if options.mirror_collections {
        run.collections(&scope, &tracked_collections)?;
    }
    run.items(&scope, &tracked_items, &state, progress)?;
    if options.notes {
        run.notes(&scope, &tracked_notes, progress)?;
    }
    if options.annotations {
        run.annotations(&tracked_notes)?;
    }
    if mode == Mode::Sync {
        run.deleted_notes(&tracked_notes)?;
        if options.mirror_collections {
            run.deleted_collections(&tracked_collections)?;
        }
    }
    progress(Progress::new("saving", 0, 0));
    state.save("item", &run.item_changes)?;
    state.save("note", &run.note_changes)?;
    state.save("collection", &run.collection_changes)?;
    state.set_meta("lastRun", &key_store::now_ms().to_string())?;
    if !run.resolved.is_empty() {
        let mut left = run.resolutions.clone();
        for (key, name) in &run.resolved {
            if let Some(names) = left.get_mut(key) {
                names.remove(name);
            }
        }
        left.retain(|_, names| !names.is_empty());
        state.set_meta("resolutions", &serde_json::to_string(&left).map_err(|e| e.to_string())?)?;
    }
    run.report.conflict_count = run.report.conflict_count.max(run.report.conflicts.len());
    let report = run.report;
    state.set_meta("report", &serde_json::to_string(&report).map_err(|e| e.to_string())?)?;
    Ok(report)
}

/// How the person settled conflicts (through the kernel's `kernel.sync.conflicts`): item key →
/// value name ("f:title", "creators", …) → "zotero" (take Zotero's value) or "key" (keep
/// Key's and, while writing back, send it). The next sync applies and forgets each one.
pub type Resolutions = std::collections::BTreeMap<String, std::collections::BTreeMap<String, String>>;

fn resolutions(state: &State) -> Resolutions {
    state.meta("resolutions").and_then(|r| serde_json::from_str(&r).ok()).unwrap_or_default()
}

/// Records how conflicts were settled; the next sync applies them.
pub fn resolve(store: &Store, choices: &[(String, String, String)]) -> Result<usize> {
    let state = State::open(store.root())?;
    let mut all = resolutions(&state);
    let mut count = 0;
    for (key, name, choice) in choices {
        if choice != "zotero" && choice != "key" {
            return Err(format!("Unknown choice “{choice}”: use zotero or key."));
        }
        all.entry(key.clone()).or_default().insert(name.clone(), choice.clone());
        count += 1;
    }
    state.set_meta("resolutions", &serde_json::to_string(&all).map_err(|e| e.to_string())?)?;
    Ok(count)
}

/// The options of the last import or sync, and the file stamp it read.
pub fn last_run(store: &Store) -> Result<crate::LastRun> {
    let state = State::open(store.root())?;
    Ok(crate::LastRun {
        options: state.meta("options").and_then(|o| serde_json::from_str(&o).ok()),
        stamp: state.meta("stamp").and_then(|s| serde_json::from_str(&s).ok()),
        at: state.meta("lastRun").and_then(|t| t.parse().ok()),
        report: state.meta("report").and_then(|r| serde_json::from_str(&r).ok()),
    })
}

/// Which Zotero items and collections an import covers.
struct Scope {
    /// None for the whole library (unless items are chosen).
    collections: Option<HashSet<i64>>,
    /// Items chosen one by one, by key.
    items: Option<HashSet<String>>,
    /// Collections recreated in Key: the chosen ones, and those holding chosen items (with
    /// the collections around them). None for all.
    mirrored: Option<HashSet<i64>>,
}

impl Scope {
    fn covers(&self, snapshot: &Snapshot, item: i64) -> bool {
        if self.collections.is_none() && self.items.is_none() {
            return true;
        }
        let in_collection = self.collections.as_ref().is_some_and(|allowed| snapshot.collections_of.get(&item).is_some_and(|c| c.iter().any(|c| allowed.contains(c))));
        in_collection || self.items.as_ref().is_some_and(|keys| snapshot.key_of.get(&item).is_some_and(|k| keys.contains(k)))
    }
    fn mirrors(&self, collection: i64) -> bool {
        self.mirrored.as_ref().is_none_or(|c| c.contains(&collection))
    }
}

struct Run<'a> {
    store: &'a Store,
    options: &'a ImportOptions,
    mode: Mode,
    snapshot: &'a Snapshot,
    report: ImportReport,
    /// Zotero collection id → Key collection id, for mirrored collections.
    collection_ids: HashMap<i64, String>,
    /// Key collection id → Zotero collection key, for every collection that came from
    /// Zotero (this run or before), so items keep their filing outside the chosen scope.
    collection_keys: HashMap<String, String>,
    /// Zotero item id → Key source id, for every item that is in Key after this run.
    source_of: HashMap<i64, String>,
    /// While merging an item into a source the workspace had before: fill gaps only.
    fill_only: bool,
    /// Sends what changed in Key alone to Zotero.
    pusher: Option<&'a dyn Pusher>,
    item_changes: HashMap<String, Option<Tracked>>,
    note_changes: HashMap<String, Option<Tracked>>,
    collection_changes: HashMap<String, Option<Tracked>>,
    /// Conflicts the person settled, and those applied this run.
    resolutions: Resolutions,
    resolved: Vec<(String, String)>,
}

impl Run<'_> {
    fn scope(&self) -> Scope {
        let snapshot = self.snapshot;
        let collections = if let Some(keys) = &self.options.collection_keys {
            Some(snapshot.collections.iter().filter(|c| keys.contains(&c.key)).map(|c| c.id).collect())
        } else {
            self.options.collections.as_ref().map(|names| {
                let roots: Vec<i64> = snapshot.collections.iter().filter(|c| names.contains(&c.name)).map(|c| c.id).collect();
                snapshot.with_descendants(&roots).into_iter().collect()
            })
        };
        let items: Option<HashSet<String>> = self.options.item_keys.as_ref().map(|keys| keys.iter().cloned().collect());
        let mirrored = items.as_ref().map(|keys| {
            let mut ids: HashSet<i64> = collections.clone().unwrap_or_default();
            for (item, key) in &snapshot.key_of {
                if keys.contains(key) {
                    for mut current in snapshot.collections_of.get(item).into_iter().flatten().copied() {
                        // The collection and those it sits in.
                        while ids.insert(current) {
                            match snapshot.collection(current).and_then(|c| c.parent) {
                                Some(parent) => current = parent,
                                None => break,
                            }
                        }
                    }
                }
            }
            ids
        });
        let mirrored = mirrored.or_else(|| collections.clone());
        Scope { collections, items, mirrored }
    }

    fn conflict(&mut self, title: &str, what: &str, detail: String) {
        self.report.conflict_count += 1;
        if self.report.conflicts.len() < MAX_REPORTED_CONFLICTS {
            self.report.conflicts.push(Conflict { title: title.to_string(), what: what.to_string(), detail, ..Default::default() });
        }
    }

    /// A value changed on both sides: the person may settle it later (`resolve`).
    fn value_conflict(&mut self, title: &str, what: &str, detail: String, key: &str, name: &str) {
        self.report.conflict_count += 1;
        if self.report.conflicts.len() < MAX_REPORTED_CONFLICTS {
            self.report.conflicts.push(Conflict { title: title.to_string(), what: what.to_string(), detail, key: Some(key.to_string()), name: Some(name.to_string()) });
        }
    }

    // ── Collections ─────────────────────────────────────

    fn known_collections(&mut self, tracked: &HashMap<String, Tracked>) -> Result<()> {
        for collection in self.store.collections()? {
            let key = tracked
                .iter()
                .find(|(_, t)| t.id.as_deref() == Some(collection.id.as_str()))
                .map(|(key, _)| key.clone())
                .or_else(|| collection.origin_key.as_deref().and_then(|o| o.strip_prefix("zotero:")).map(String::from));
            if let Some(key) = key {
                self.collection_keys.insert(collection.id, key);
            }
        }
        Ok(())
    }

    fn collection_id(&self, key: &str) -> Option<String> {
        self.collection_keys.iter().find(|(_, k)| *k == key).map(|(id, _)| id.clone())
    }

    fn collections(&mut self, scope: &Scope, tracked: &HashMap<String, Tracked>) -> Result<()> {
        let existing: HashMap<String, key_store::Collection> = self.store.collections()?.into_iter().map(|c| (c.id.clone(), c)).collect();
        let by_origin: HashMap<String, String> = existing.values().filter_map(|c| Some((c.origin_key.clone()?, c.id.clone()))).collect();
        for zc in &self.snapshot.collections {
            if !scope.mirrors(zc.id) {
                continue;
            }
            let parent_key = zc.parent.filter(|p| scope.mirrors(*p)).and_then(|p| self.snapshot.collection(p)).map(|p| p.key.clone());
            let parent_id = zc.parent.and_then(|p| self.collection_ids.get(&p).cloned());
            let z = json!({"name": zc.name, "parent": parent_key});
            let origin = format!("zotero:{}", zc.key);
            let known = tracked.get(&zc.key);
            if known.is_some_and(|t| t.id.is_none()) {
                continue;
            }
            let id = known.and_then(|t| t.id.clone()).or_else(|| by_origin.get(&origin).cloned());
            let Some(id) = id else {
                let created = self.store.create_collection(&zc.name, parent_id.as_deref(), Some(&origin))?;
                self.report.collections += 1;
                self.track_collection(zc.id, &zc.key, created.id, z);
                continue;
            };
            let Some(current) = existing.get(&id) else {
                // Deleted in Key: it stays deleted.
                self.collection_changes.insert(zc.key.clone(), Some(Tracked { id: None, base: z, ..Default::default() }));
                continue;
            };
            let base = known.map(|t| &t.base);
            let current_parent = current.parent_id.as_ref().and_then(|p| self.collection_keys.get(p).cloned().or_else(|| Some(format!("key:{p}"))));
            let name = decide(base.map(|b| &b["name"]), &z["name"], &json!(current.name), base.is_none());
            let parent = decide(base.map(|b| &b["parent"]), &z["parent"], &json!(current_parent), base.is_none());
            if name == Decision::Take {
                self.store.update_collection(&id, Some(&zc.name), None)?;
            } else if name == Decision::Conflict {
                self.conflict(&current.name, "collection name", format!("Kept the name in Key; Zotero calls it “{}”.", zc.name));
            }
            if parent == Decision::Take {
                self.store.update_collection(&id, None, Some(parent_id.as_deref()))?;
            } else if parent == Decision::Conflict {
                self.conflict(&current.name, "collection place", "Kept where it is in Key; it moved in Zotero.".into());
            }
            self.track_collection(zc.id, &zc.key, id, z);
        }
        Ok(())
    }

    fn track_collection(&mut self, zotero_id: i64, key: &str, id: String, base: Json) {
        self.collection_ids.insert(zotero_id, id.clone());
        self.collection_keys.insert(id.clone(), key.to_string());
        self.collection_changes.insert(key.to_string(), Some(Tracked { id: Some(id), base, ..Default::default() }));
    }

    fn deleted_collections(&mut self, tracked: &HashMap<String, Tracked>) -> Result<()> {
        let alive: HashSet<&str> = self.snapshot.collections.iter().map(|c| c.key.as_str()).collect();
        let mut gone: Vec<(String, String)> =
            tracked.iter().filter(|(key, t)| t.id.is_some() && !alive.contains(key.as_str())).map(|(k, t)| (k.clone(), t.id.clone().unwrap())).collect();
        // Children first: a collection is removed only once it is empty.
        loop {
            let collections = self.store.collections()?;
            let mut progressed = false;
            gone.retain(|(key, id)| {
                let Some(current) = collections.iter().find(|c| &c.id == id) else {
                    self.collection_changes.insert(key.clone(), None);
                    progressed = true;
                    return false;
                };
                let has_children = collections.iter().any(|c| c.parent_id.as_deref() == Some(id));
                if current.source_count == 0 && !has_children {
                    if self.store.delete_collection(id).is_ok() {
                        self.report.collections_deleted += 1;
                        self.collection_changes.insert(key.clone(), None);
                        progressed = true;
                        return false;
                    }
                }
                true
            });
            if !progressed || gone.is_empty() {
                break;
            }
        }
        for (key, id) in gone {
            let name = self.store.collections()?.into_iter().find(|c| c.id == id).map(|c| c.name).unwrap_or_default();
            self.conflict(&name, "collection", "Deleted in Zotero; kept in Key because it holds sources added in Key.".into());
            self.collection_changes.insert(key, Some(Tracked { id: None, base: Json::Null, ..Default::default() }));
        }
        Ok(())
    }

    // ── Items ───────────────────────────────────────────

    fn items(&mut self, scope: &Scope, tracked: &HashMap<String, Tracked>, state: &State, progress: &dyn Fn(Progress)) -> Result<()> {
        let snapshot = self.snapshot;
        let index = self.store.origin_index(ORIGIN)?;
        // Sources from the first importer have no base. It wrote every source in one
        // transaction with the same timestamp; a different one means it was edited in Key.
        let legacy_time = if tracked.is_empty() && state.meta("lastRun").is_none() { most_common(index.values().map(|(_, t)| *t)) } else { None };
        // Standalone files (a PDF dropped into Zotero without a parent item) are items too.
        let standalone: Vec<ZItem> = snapshot
            .attachments
            .iter()
            .filter(|a| a.parent.is_none() && a.path.is_some())
            .filter_map(|a| Some(ZItem { id: a.id, key: snapshot.key_of.get(&a.id)?.clone(), type_name: "document".into(), added: snapshot.added_of.get(&a.id).cloned().unwrap_or_default() }))
            .collect();
        let files = self.files();
        // For writing back: when each source last changed in Key, and where it is filed.
        let changed_at: HashMap<&str, i64> = index.values().map(|(id, at)| (id.as_str(), *at)).collect();
        let filed = if self.pusher.is_some() { self.store.origin_collections(ORIGIN)? } else { HashMap::new() };
        let since = self.pusher.map(|p| p.since());
        let unlink = self.options.unlink_outside_scope;
        let is_unlinked = |t: &Tracked| t.base.get("unlinked").and_then(Json::as_bool) == Some(true);
        let candidates: Vec<&ZItem> = snapshot
            .items
            .iter()
            .chain(&standalone)
            .filter(|item| {
                if scope.covers(snapshot, item.id) {
                    return true;
                }
                let Some(t) = tracked.get(&item.key).filter(|t| t.id.is_some()) else { return false };
                if !unlink {
                    return true;
                }
                // Out of the sync's scope now: the source stays in Key, no longer followed.
                if !is_unlinked(t) {
                    let mut base = t.base.clone();
                    if let Some(object) = base.as_object_mut() {
                        object.insert("unlinked".into(), Json::Bool(true));
                    }
                    self.report.unlinked += 1;
                    self.item_changes.insert(item.key.clone(), Some(Tracked { base, ..t.clone() }));
                }
                false
            })
            .collect();
        let total = candidates.len();
        let mut new: Vec<(SourceInput, &ZItem, Map<String, Json>)> = Vec::new();
        for (done, item) in candidates.into_iter().enumerate() {
            if done % 250 == 0 {
                progress(Progress::new("items", done, total));
            }
            let known = tracked.get(&item.key);
            if known.is_some_and(|t| t.id.is_none()) {
                self.report.kept_deleted += 1;
                continue;
            }
            let input = self.input(item, files.get(&item.id).cloned());
            let mut z = view_of_input(&input, &self.zotero_collections(item.id));
            let base = known.map(|t| &t.base);
            if !self.options.attachments {
                // Leaving files out of this import keeps the ones Key already has.
                for name in FILE_FIELDS.iter().chain(&["kind"]) {
                    match base.and_then(|b| b["z"].get(*name)) {
                        Some(value) => z.insert(name.to_string(), value.clone()),
                        None => z.remove(*name),
                    };
                }
            }
            let id = known.and_then(|t| t.id.clone()).or_else(|| index.get(&item.key).map(|(id, _)| id.clone()));
            // A source merged into another in Key: the item now updates the one it became.
            let id = match id {
                Some(id) => Some(self.store.resolve_source_id(&id)?),
                None => None,
            };
            // Not from Zotero yet, but the workspace has the work already (an identifier or
            // the file says so): the item joins that source and only fills what it lacks.
            let adopted = if id.is_none() && known.is_none() { self.same_work(&input)? } else { None };
            let fill_only = adopted.is_some();
            if let Some(id) = &adopted {
                self.store.adopt_origin(id, ORIGIN, &item.key)?;
            }
            let Some(id) = id.or(adopted) else {
                new.push((input, item, z));
                continue;
            };
            let restore = known.is_some_and(|t| t.trashed_by_sync);
            // Unchanged in Zotero since the last run, and (when changes go back) in Key:
            // nothing to do.
            let quiet_in_key = self.pusher.is_none()
                || base.is_some_and(|b| {
                    let mut keys: Vec<&str> = filed.get(&id).into_iter().flatten().filter_map(|c| self.collection_keys.get(c).map(String::as_str)).collect();
                    keys.sort_unstable();
                    let mut before: Vec<&str> = b["k"]["collections"].as_array().into_iter().flatten().filter_map(Json::as_str).collect();
                    before.sort_unstable();
                    b["w"].as_i64() == since && b["u"].as_i64().is_some_and(|at| changed_at.get(id.as_str()) == Some(&at)) && keys == before
                });
            let settled = self.resolutions.contains_key(&item.key);
            if !restore && !settled && quiet_in_key && !known.is_some_and(is_unlinked) && base.is_some_and(|b| b["z"] == Json::Object(z.clone())) {
                self.report.unchanged += 1;
                self.source_of.insert(item.id, id);
                continue;
            }
            let Some(current) = self.store.source(&id)? else {
                self.report.kept_deleted += 1;
                self.item_changes.insert(item.key.clone(), Some(Tracked { id: None, base: Json::Null, ..Default::default() }));
                continue;
            };
            let legacy_edited = base.is_none() && legacy_time.is_some_and(|t| current.updated_at != t);
            self.fill_only = fill_only;
            let merged = self.merge(&item.key, &current, &z, base, legacy_edited);
            self.fill_only = false;
            let (updated, sent) = merged?;
            if restore && updated.trashed_at.is_some() {
                self.store.trash(std::slice::from_ref(&id), false)?;
                self.report.restored += 1;
            }
            self.count_file(&input);
            let mut k = view_of_source(&updated, &z, base, &self.collection_keys);
            // What Zotero took is now its value too; what could not be sent keeps its old
            // base, so the next run still sees it as changed in Key.
            for name in &sent.applied {
                if let Some(value) = k.get(name) {
                    z.insert(name.clone(), value.clone());
                }
            }
            for name in &sent.pending {
                k.insert(name.clone(), base.and_then(|b| b["k"].get(name)).cloned().unwrap_or(Json::Null));
            }
            let seen_at = if sent.pending.is_empty() { json!(updated.updated_at) } else { Json::Null };
            self.source_of.insert(item.id, id.clone());
            self.item_changes.insert(item.key.clone(), Some(Tracked { id: Some(id), base: json!({"z": z, "k": k, "u": seen_at, "w": since}), trashed_by_sync: false }));
        }
        progress(Progress::new("items", total, total));
        if !new.is_empty() {
            for (input, _, _) in &new {
                self.count_file(input);
            }
            let ids = self.store.insert_sources(new.iter().map(|(input, _, _)| input.clone()).collect())?;
            self.report.added += ids.len();
            for (id, (_, item, z)) in ids.into_iter().zip(new) {
                let current = self.store.source(&id)?.ok_or("Imported source is missing")?;
                let k = view_of_source(&current, &z, None, &self.collection_keys);
                self.source_of.insert(item.id, id.clone());
                self.item_changes.insert(item.key.clone(), Some(Tracked { id: Some(id), base: json!({"z": z, "k": k, "u": current.updated_at, "w": since}), trashed_by_sync: false }));
            }
        }
        self.report.items = self.report.added + self.report.updated + self.report.unchanged;
        self.report.skipped = snapshot.items.len() + standalone.len() - total;

        if self.mode == Mode::Sync {
            // Tracked items that are no longer in Zotero (deleted, or in Zotero's trash).
            let alive: HashSet<&str> = snapshot.items.iter().chain(&standalone).map(|i| i.key.as_str()).collect();
            for (key, t) in tracked {
                let Some(id) = t.id.as_ref().filter(|_| !alive.contains(key.as_str()) && !t.trashed_by_sync && !is_unlinked(t)) else { continue };
                if let Some(current) = self.store.source(id)? {
                    if current.trashed_at.is_none() {
                        self.store.trash(std::slice::from_ref(id), true)?;
                        self.report.trashed += 1;
                        self.item_changes.insert(key.clone(), Some(Tracked { trashed_by_sync: true, ..t.clone() }));
                    }
                }
            }
        }
        Ok(())
    }

    /// The best file of each item: a PDF, then a web snapshot or media, then anything.
    fn files(&self) -> HashMap<i64, (std::path::PathBuf, String)> {
        let mut best: HashMap<i64, (std::path::PathBuf, String, i32)> = HashMap::new();
        for attachment in &self.snapshot.attachments {
            let Some(path) = attachment.path.clone() else { continue };
            let rank = match attachment.content_type.as_str() {
                "application/pdf" => 3,
                "text/html" => 2,
                t if t.starts_with("video/") || t.starts_with("audio/") || t.starts_with("image/") => 2,
                _ => 1,
            };
            let owner = attachment.parent.unwrap_or(attachment.id);
            if best.get(&owner).is_none_or(|(_, _, r)| rank > *r) {
                best.insert(owner, (path, attachment.content_type.clone(), rank));
            }
        }
        best.into_iter().map(|(k, (p, t, _))| (k, (p, t))).collect()
    }

    fn input(&self, item: &ZItem, file: Option<(std::path::PathBuf, String)>) -> SourceInput {
        let snapshot = self.snapshot;
        let mut input = crate::map_item(&item.type_name, snapshot.fields.get(&item.id));
        input.creators = snapshot.creators.get(&item.id).cloned().unwrap_or_default();
        input.tags = snapshot.tags.get(&item.id).cloned().unwrap_or_default();
        input.collections = self.zotero_collections(item.id).iter().filter_map(|key| self.collection_id(key)).collect();
        input.origin = Some(ORIGIN.into());
        input.origin_key = Some(item.key.clone());
        input.added_at = crate::parse_zotero_date(&item.added);
        if self.options.attachments {
            crate::attach(&mut input, file);
            if input.fields.get("title").is_none_or(|t| t.as_str().unwrap_or("").is_empty()) {
                if let Some(name) = input.fields.get("filePath").and_then(Json::as_str).and_then(|p| std::path::Path::new(p).file_stem()) {
                    input.fields.insert("title".into(), Json::from(name.to_string_lossy().to_string()));
                }
            }
        } else {
            crate::attach(&mut input, None);
        }
        input
    }

    fn count_file(&mut self, input: &SourceInput) {
        if let Some(path) = input.fields.get("filePath").and_then(Json::as_str) {
            if std::path::Path::new(path).is_file() {
                self.report.linked_files += 1;
            } else {
                self.report.missing_files += 1;
            }
        }
    }

    fn zotero_collections(&self, item: i64) -> Vec<String> {
        let mut keys: Vec<String> = self
            .snapshot
            .collections_of
            .get(&item)
            .into_iter()
            .flatten()
            .filter_map(|c| self.snapshot.collection(*c).map(|c| c.key.clone()))
            .filter(|key| self.collection_keys.values().any(|k| k == key))
            .collect();
        keys.sort();
        keys.dedup();
        keys
    }

    /// The workspace's own source (not one from Zotero) that is surely this item: the same
    /// DOI, PMID, PMCID, arXiv id, ISBN or file (key_store's duplicate engine decides).
    fn same_work(&self, input: &SourceInput) -> Result<Option<String>> {
        let text = |name: &str| input.fields.get(name).and_then(Json::as_str).map(String::from).filter(|v| !v.trim().is_empty());
        let work = key_store::duplicates::Work {
            title: text("title"),
            year: input.fields.get("year").and_then(|y| y.as_i64().or_else(|| y.as_str().and_then(|s| s.get(..4)?.parse().ok()))),
            item_type: text("itemType"),
            doi: text("doi"),
            isbn: text("isbn"),
            pmid: text("pmid"),
            pmcid: text("pmcid"),
            arxiv_id: text("arxivId"),
            file_hash: text("fileHash"),
            edition: text("edition"),
            creators: input.creators.clone(),
            ..Default::default()
        };
        if work.doi.is_none() && work.isbn.is_none() && work.pmid.is_none() && work.pmcid.is_none() && work.arxiv_id.is_none() && work.file_hash.is_none() {
            return Ok(None);
        }
        let found = self.store.find_duplicates_for(std::slice::from_ref(&work))?.into_iter().next().unwrap_or_default();
        for candidate in found.into_iter().filter(|m| m.kind == key_store::duplicates::MatchKind::Exact) {
            if self.source_of.values().any(|id| *id == candidate.source_id) {
                continue;
            }
            if let Some(source) = self.store.source(&candidate.source_id)? {
                if source.origin.as_deref() != Some("zotero") && source.trashed_at.is_none() {
                    return Ok(Some(source.id));
                }
            }
        }
        Ok(None)
    }

    /// Applies Zotero's changes to a source, keeping Key's own edits; with a pusher, sends
    /// those edits to Zotero.
    fn merge(&mut self, item_key: &str, current: &Source, z: &Map<String, Json>, base: Option<&Json>, legacy_edited: bool) -> Result<(Source, Sent)> {
        let k = view_of_source(current, z, base, &self.collection_keys);
        let bz = base.and_then(|b| b.get("z")).and_then(Json::as_object);
        let bk = base.and_then(|b| b.get("k")).and_then(Json::as_object);
        let mut patch = Map::new();
        let mut properties = Map::new();
        // Only a value with a base on both sides can be told apart as changed in Key alone.
        let written_since = self.pusher.is_some_and(|p| base.is_some_and(|b| b["w"].as_i64() == Some(p.since())));
        let pushing = written_since && !self.fill_only && bz.is_some() && bk.is_some() && current.trashed_at.is_none();
        let mut push = Push { key: item_key.to_string(), ..Default::default() };
        // Unless everything goes back, a field does only once the user edited it by hand
        // (Key keeps that list, and its own writers leave such a field alone). Tags, filing
        // and properties are the user's own in any case.
        let by_hand: HashSet<&str> = current.fields.get("editedFields").and_then(Json::as_array).into_iter().flatten().filter_map(Json::as_str).collect();
        let wanted = |name: &str| {
            self.options.write_back_all
                || match name.strip_prefix("f:") {
                    // The year is typed as such or as part of the date.
                    Some("year") => by_hand.contains("year") || by_hand.contains("date"),
                    Some(field) => by_hand.contains(field),
                    None => name.starts_with("p:") || by_hand.contains(name),
                }
        };
        let tracked: Vec<String> = if pushing { crate::write::tracked().collect() } else { Vec::new() };
        let names: std::collections::BTreeSet<&String> = z.keys().chain(bz.into_iter().flat_map(|b| b.keys())).chain(&tracked).collect();
        let title = current.title().to_string();
        for name in names {
            let zv = z.get(name).unwrap_or(&Json::Null);
            let kv = k.get(name).unwrap_or(&Json::Null);
            if name == "tags" || name == "collections" {
                let merged = merge_sets(bz.and_then(|b| b.get(name)), zv, kv);
                if pushing {
                    let (add, remove) = set_changes(bk.and_then(|b| b.get(name)), &merged, zv);
                    if name == "tags" {
                        (push.add_tags, push.remove_tags) = (add, remove);
                    } else {
                        (push.add_collections, push.remove_collections) = (add, remove);
                    }
                }
                if !same(&merged, kv) {
                    if name == "tags" {
                        patch.insert("tags".into(), merged);
                    } else {
                        self.apply_membership(&current.id, kv, &merged)?;
                    }
                }
                continue;
            }
            // Changed in Key alone since the last run: Zotero gets Key's value. A value the
            // base never held (an older base) has no history to tell.
            if let (true, Some(bz), Some(before)) = (pushing, bz, bk.and_then(|b| b.get(name))) {
                let zotero_changed = !same(bz.get(name).unwrap_or(&Json::Null), zv);
                if zotero_changed {
                } else if name == "creators" {
                    if wanted(name) && !same_creators(before, kv) && !same_creators(zv, kv) {
                        push.creators = Some(current.creators.clone());
                    }
                } else if crate::write::pushable(name) && wanted(name) && !same(before, kv) && !same(zv, kv) {
                    push.values.push((name.clone(), kv.clone()));
                }
            }
            // The person settled a conflict on this value: Zotero's value comes in, or Key's
            // stays (and goes to Zotero while writing back).
            let settled = self.resolutions.get(item_key).and_then(|names| names.get(name.as_str())).cloned();
            if let Some(choice) = settled {
                self.resolved.push((item_key.to_string(), name.clone()));
                if choice == "zotero" {
                    if !same(zv, kv) {
                        if let Some(field) = name.strip_prefix("f:") {
                            patch.insert(field.to_string(), zv.clone());
                        } else if let Some(property) = name.strip_prefix("p:") {
                            properties.insert(property.to_string(), zv.clone());
                        } else {
                            patch.insert(name.clone(), zv.clone());
                        }
                    }
                } else if self.pusher.is_some() && !same(zv, kv) && current.trashed_at.is_none() {
                    if name == "creators" {
                        push.creators = Some(current.creators.clone());
                    } else if crate::write::pushable(name) && !push.values.iter().any(|(n, _)| n == name) {
                        push.values.push((name.clone(), kv.clone()));
                    }
                }
                continue;
            }
            // Did Zotero change it since the last run, and did Key?
            let decision = match (bz, bk) {
                (Some(bz), Some(bk)) => {
                    let zotero_changed = !same(bz.get(name).unwrap_or(&Json::Null), zv);
                    let key_changed = !same(bk.get(name).unwrap_or(&Json::Null), kv);
                    match (zotero_changed, key_changed) {
                        _ if same(zv, kv) => Decision::Keep,
                        (false, _) => Decision::Keep,
                        (true, false) => Decision::Take,
                        (true, true) => Decision::Conflict,
                    }
                }
                _ if same(zv, kv) => Decision::Keep,
                // A source the workspace had before Zotero's item joined it: Key's values stay.
                _ if self.fill_only => {
                    if kv.is_null() || kv.as_str().is_some_and(|s| s.trim().is_empty()) || kv.as_array().is_some_and(Vec::is_empty) { Decision::Take } else { Decision::Keep }
                }
                _ if legacy_edited => Decision::Conflict,
                _ => Decision::Take,
            };
            match decision {
                Decision::Keep => {}
                Decision::Take => {
                    if let Some(field) = name.strip_prefix("f:") {
                        patch.insert(field.to_string(), zv.clone());
                    } else if let Some(property) = name.strip_prefix("p:") {
                        properties.insert(property.to_string(), zv.clone());
                    } else {
                        patch.insert(name.clone(), zv.clone());
                    }
                }
                Decision::Conflict => {
                    let label = name.trim_start_matches("f:").trim_start_matches("p:");
                    let label = label.to_string();
                    self.value_conflict(&title, &label, format!("Kept Key’s value; Zotero now has {}.", short(zv)), item_key, name);
                }
            }
        }
        if !properties.is_empty() {
            patch.insert("properties".into(), Json::Object(properties));
        }
        let updated = if patch.is_empty() {
            self.report.unchanged += 1;
            self.store.source(&current.id)?.unwrap_or_else(|| current.clone())
        } else {
            self.report.updated += 1;
            self.store.update_source(&current.id, &patch)?
        };
        // Zotero keeps the year in the date: a new date carries it.
        if push.values.iter().any(|(name, _)| name == "f:date") {
            push.values.retain(|(name, _)| name != "f:year");
        }
        let mut sent = Sent::default();
        if let (false, Some(pusher)) = (push.is_empty(), self.pusher) {
            let names = push.names();
            match pusher.push(&push) {
                Pushed::Done { skipped } => {
                    self.report.pushed += 1;
                    for name in &skipped {
                        let label = name.trim_start_matches("f:").trim_start_matches("p:");
                        self.conflict(&title, label, "Changed in Key; Zotero has no such field for this kind of item, so it keeps its own.".into());
                    }
                    sent.applied = names.into_iter().filter(|n| !skipped.contains(n)).collect();
                }
                Pushed::Retry => {
                    self.report.push_failed += 1;
                    sent.pending = names;
                }
                Pushed::Rejected(why) => self.conflict(&title, "Zotero", format!("Changed in Key, but Zotero did not take it: {why}")),
            }
        }
        Ok((updated, sent))
    }

    fn apply_membership(&mut self, id: &str, current: &Json, merged: &Json) -> Result<()> {
        let as_set = |v: &Json| -> HashSet<String> { v.as_array().into_iter().flatten().filter_map(|s| s.as_str().map(String::from)).collect() };
        let (before, after) = (as_set(current), as_set(merged));
        for key in after.difference(&before) {
            if let Some(collection) = self.collection_id(key) {
                self.store.set_membership(&collection, &[id.to_string()], true)?;
            }
        }
        for key in before.difference(&after) {
            if let Some(collection) = self.collection_id(key) {
                self.store.set_membership(&collection, &[id.to_string()], false)?;
            }
        }
        Ok(())
    }

    // ── Notes and annotations ───────────────────────────

    fn resolver(&self) -> impl Fn(Option<&str>, Option<&str>) -> Option<String> + '_ {
        let id_of: HashMap<&str, i64> = self.snapshot.key_of.iter().map(|(id, key)| (key.as_str(), *id)).collect();
        let parent_of: HashMap<i64, i64> = self.snapshot.attachments.iter().filter_map(|a| Some((a.id, a.parent?))).collect();
        move |attachment: Option<&str>, item: Option<&str>| {
            let via_attachment = attachment.and_then(|k| id_of.get(k)).map(|id| parent_of.get(id).copied().unwrap_or(*id));
            via_attachment
                .and_then(|id| self.source_of.get(&id))
                .or_else(|| item.and_then(|k| id_of.get(k)).and_then(|id| self.source_of.get(id)))
                .cloned()
        }
    }

    fn notes(&mut self, scope: &Scope, tracked: &HashMap<String, Tracked>, progress: &dyn Fn(Progress)) -> Result<()> {
        let snapshot = self.snapshot;
        let total = snapshot.notes.len();
        let mut converted = Vec::new();
        {
            let resolve = self.resolver();
            for (done, note) in snapshot.notes.iter().enumerate() {
                if done % 250 == 0 {
                    progress(Progress::new("notes", done, total));
                }
                let source = match note.parent {
                    Some(parent) => match self.source_of.get(&parent) {
                        Some(source) => Some(source.clone()),
                        None => continue,
                    },
                    // A standalone note follows the import's collections.
                    None if scope.covers(snapshot, note.id) || tracked.get(&note.key).is_some_and(|t| t.id.is_some()) => None,
                    None => continue,
                };
                let body = html::html_to_markdown(&note.html, &resolve);
                converted.push((note.key.clone(), source, note.title.clone(), body, html::html_to_text(&note.html)));
            }
        }
        progress(Progress::new("notes", total, total));
        for (key, source, title, body, legacy) in converted {
            self.note(&key, &format!("zotero:{key}"), source.as_deref(), &title, &body, Some(&legacy), tracked)?;
        }
        Ok(())
    }

    /// Each PDF's Zotero annotations, in page order, as one note of quote blocks on its source.
    fn annotations(&mut self, tracked: &HashMap<String, Tracked>) -> Result<()> {
        let snapshot = self.snapshot;
        let mut groups: BTreeMap<i64, Vec<&crate::snapshot::ZAnnotation>> = BTreeMap::new();
        for annotation in &snapshot.annotations {
            groups.entry(annotation.attachment).or_default().push(annotation);
        }
        let parent_of: HashMap<i64, Option<i64>> = snapshot.attachments.iter().map(|a| (a.id, a.parent)).collect();
        for (attachment, annotations) in groups {
            let Some(owner) = parent_of.get(&attachment).map(|p| p.unwrap_or(attachment)) else { continue };
            let Some(source) = self.source_of.get(&owner).cloned() else { continue };
            let Some(key) = snapshot.key_of.get(&attachment) else { continue };
            let body = annotations_markdown(&source, &annotations);
            self.report.annotations += annotations.len();
            self.note(&format!("annotations:{key}"), &format!("zotero:annotations:{key}"), Some(&source), "Zotero annotations", &body, None, tracked)?;
        }
        Ok(())
    }

    /// Brings one Zotero note into Key, keeping edits made to it in Key.
    #[allow(clippy::too_many_arguments)]
    fn note(&mut self, key: &str, origin: &str, source: Option<&str>, title: &str, body: &str, legacy: Option<&str>, tracked: &HashMap<String, Tracked>) -> Result<()> {
        let known = tracked.get(key);
        if known.is_some_and(|t| t.id.is_none()) {
            self.note_changes.insert(key.to_string(), known.cloned());
            return Ok(());
        }
        let base_body = known.and_then(|t| t.base.get("body")).and_then(Json::as_str);
        let base = json!({"body": body});
        let current = match known.and_then(|t| t.id.as_deref()) {
            Some(id) => match self.store.note(id)? {
                Some(note) => Some(note),
                None => {
                    // Deleted in Key: it stays deleted.
                    self.note_changes.insert(key.to_string(), Some(Tracked { id: None, base, ..Default::default() }));
                    return Ok(());
                }
            },
            None => self.store.note_by_origin(origin)?,
        };
        let Some(current) = current else {
            if body.trim().is_empty() {
                return Ok(());
            }
            let note = self.store.save_note(None, source, title, body, Some(origin))?;
            self.report.notes += 1;
            self.note_changes.insert(key.to_string(), Some(Tracked { id: Some(note.id), base, ..Default::default() }));
            return Ok(());
        };
        if current.source_id.as_deref() != source {
            self.store.set_note_source(&current.id, source)?;
        }
        let edited_in_key = match base_body {
            Some(b) => current.body != b,
            // Imported before bases were kept: unedited if it still reads as the importer wrote it.
            None => current.body != body && legacy.is_none_or(|l| current.body != l),
        };
        if current.body == body {
        } else if !edited_in_key {
            self.store.save_note(Some(&current.id), source, title, body, Some(origin))?;
            self.report.notes_updated += 1;
        } else if base_body != Some(body) {
            // Changed in both: Key's text stays, Zotero's arrives beside it.
            let label = if title.is_empty() { "Zotero note".to_string() } else { title.to_string() };
            self.store.save_note(None, source, &format!("{label} (Zotero version)"), body, Some(&format!("{origin}:zotero-version")))?;
            self.conflict(&label, "note", "Edited in Key and in Zotero; Zotero’s version was saved as a separate note.".into());
        }
        self.note_changes.insert(key.to_string(), Some(Tracked { id: Some(current.id), base, ..Default::default() }));
        Ok(())
    }

    /// Notes deleted in Zotero go in Key too, unless they were edited in Key.
    fn deleted_notes(&mut self, tracked: &HashMap<String, Tracked>) -> Result<()> {
        let snapshot = self.snapshot;
        let mut alive: HashSet<String> = snapshot.notes.iter().map(|n| n.key.clone()).collect();
        if self.options.annotations {
            for annotation in &snapshot.annotations {
                if let Some(key) = snapshot.key_of.get(&annotation.attachment) {
                    alive.insert(format!("annotations:{key}"));
                }
            }
        } else {
            alive.extend(tracked.keys().filter(|k| k.starts_with("annotations:")).cloned());
        }
        for (key, t) in tracked {
            let Some(id) = t.id.as_deref().filter(|_| !alive.contains(key)) else { continue };
            let Some(current) = self.store.note(id)? else {
                self.note_changes.insert(key.clone(), None);
                continue;
            };
            if t.base.get("body").and_then(Json::as_str) == Some(current.body.as_str()) {
                self.store.delete_note(id)?;
                self.report.notes_deleted += 1;
                self.note_changes.insert(key.clone(), None);
            } else {
                let title = if current.title.is_empty() { "Note".to_string() } else { current.title.clone() };
                self.conflict(&title, "note", "Deleted in Zotero; kept in Key because it was edited here.".into());
                self.note_changes.insert(key.clone(), Some(Tracked { id: None, base: Json::Null, ..Default::default() }));
            }
        }
        Ok(())
    }
}

fn annotations_markdown(source: &str, annotations: &[&crate::snapshot::ZAnnotation]) -> String {
    let mut blocks = Vec::new();
    for a in annotations {
        let page = a.page_index.map(|p| format!("p. {}", p + 1));
        match a.kind {
            1 | 5 if !a.text.trim().is_empty() => {
                blocks.push(html::quote_block(Some(source), a.page_index, html::color_name(&a.color), &html::paragraph(a.text.trim())));
            }
            3 | 4 => blocks.push(format!("*{} annotation{}*", if a.kind == 3 { "Image" } else { "Drawing" }, page.as_ref().map(|p| format!(" on {p}")).unwrap_or_default())),
            _ => {}
        }
        if !a.comment.trim().is_empty() {
            let comment = html::paragraph(a.comment.trim());
            // A note or text annotation has only its comment; say where it is.
            blocks.push(match (a.kind, &page) {
                (2 | 6, Some(page)) => format!("**{page}:** {comment}"),
                _ => comment,
            });
        }
    }
    blocks.join("\n\n")
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Decision {
    Keep,
    Take,
    Conflict,
}

/// A three-way decision for one value; without a base, Zotero's value is taken unless
/// Key's differs and was edited.
fn decide(base: Option<&Json>, zotero: &Json, key: &Json, legacy: bool) -> Decision {
    if same(zotero, key) {
        return Decision::Keep;
    }
    match base {
        Some(base) if same(base, key) => Decision::Take,
        Some(base) if same(base, zotero) => Decision::Keep,
        Some(_) => Decision::Conflict,
        None if legacy => Decision::Conflict,
        None => Decision::Take,
    }
}

/// Zotero's additions and removals since the base, applied to Key's set.
fn merge_sets(base: Option<&Json>, zotero: &Json, key: &Json) -> Json {
    let list = |v: Option<&Json>| -> Vec<String> { v.and_then(Json::as_array).into_iter().flatten().filter_map(|s| s.as_str().map(String::from)).collect() };
    let (base, zotero, mut merged) = (list(base), list(Some(zotero)), list(Some(key)));
    let lower = |s: &String| s.to_lowercase();
    for added in zotero.iter().filter(|z| !base.iter().any(|b| lower(b) == lower(z))) {
        if !merged.iter().any(|m| lower(m) == lower(added)) {
            merged.push(added.clone());
        }
    }
    for removed in base.iter().filter(|b| !zotero.iter().any(|z| lower(z) == lower(b))) {
        merged.retain(|m| lower(m) != lower(removed));
    }
    Json::from(merged)
}

/// What Key added to and took from a set since the base, as far as Zotero does not have
/// it yet: `merged` is Key's set after Zotero's own changes were applied.
fn set_changes(base: Option<&Json>, merged: &Json, zotero: &Json) -> (Vec<String>, Vec<String>) {
    let Some(base) = base else { return (Vec::new(), Vec::new()) };
    let list = |v: &Json| -> Vec<String> { v.as_array().into_iter().flatten().filter_map(|s| s.as_str().map(String::from)).collect() };
    let (base, merged, zotero) = (list(base), list(merged), list(zotero));
    let has = |set: &[String], value: &String| set.iter().any(|s| s.to_lowercase() == value.to_lowercase());
    let add = merged.iter().filter(|m| !has(&zotero, m) && !has(&base, m)).cloned().collect();
    // In Zotero's own spelling.
    let remove = zotero.iter().filter(|z| has(&base, z) && !has(&merged, z)).cloned().collect();
    (add, remove)
}

/// Creators compared by name and role (Key adds the person each one is when it reads them).
fn same_creators(a: &Json, b: &Json) -> bool {
    let plain = |v: &Json| -> Vec<Vec<String>> {
        v.as_array()
            .into_iter()
            .flatten()
            .map(|c| ["family", "given", "literal", "role"].iter().map(|part| c[*part].as_str().unwrap_or("").trim().to_string()).collect())
            .collect()
    };
    plain(a) == plain(b)
}

/// Equal as stored values: missing, null and empty text are the same; numbers by value.
fn same(a: &Json, b: &Json) -> bool {
    let empty = |v: &Json| v.is_null() || v.as_str().is_some_and(|s| s.trim().is_empty()) || v.as_array().is_some_and(Vec::is_empty);
    match (a, b) {
        _ if empty(a) && empty(b) => true,
        (Json::Number(x), Json::Number(y)) => x.as_f64() == y.as_f64(),
        (Json::String(x), Json::String(y)) => x.trim() == y.trim(),
        (Json::Array(x), Json::Array(y)) if x.iter().all(Json::is_string) && y.iter().all(Json::is_string) => {
            // Tags and collection keys are sets.
            let mut x: Vec<String> = x.iter().filter_map(|v| v.as_str().map(str::to_lowercase)).collect();
            let mut y: Vec<String> = y.iter().filter_map(|v| v.as_str().map(str::to_lowercase)).collect();
            x.sort();
            y.sort();
            x == y
        }
        _ => a == b,
    }
}

fn short(value: &Json) -> String {
    let text = match value {
        Json::String(s) => s.clone(),
        Json::Null => return "no value".into(),
        other => other.to_string(),
    };
    let clipped: String = text.chars().take(80).collect();
    format!("“{}{}”", clipped, if clipped.len() < text.len() { "…" } else { "" })
}

fn most_common(values: impl Iterator<Item = i64>) -> Option<i64> {
    let mut counts: HashMap<i64, usize> = HashMap::new();
    for v in values {
        *counts.entry(v).or_default() += 1;
    }
    counts.into_iter().max_by_key(|(v, c)| (*c, *v)).map(|(v, _)| v)
}

/// The values Zotero gives a source, flattened: "kind", "creators", "tags", "collections"
/// (Zotero collection keys), "f:<field>" and "p:<property>".
fn view_of_input(input: &SourceInput, collections: &[String]) -> Map<String, Json> {
    let mut view = Map::new();
    view.insert("kind".into(), Json::from(input.kind.clone()));
    view.insert("creators".into(), serde_json::to_value(&input.creators).unwrap_or_default());
    view.insert("tags".into(), Json::from(input.tags.clone()));
    view.insert("collections".into(), Json::from(collections.to_vec()));
    for (name, value) in &input.fields {
        view.insert(format!("f:{name}"), value.clone());
    }
    for (name, value) in &input.properties {
        view.insert(format!("p:{name}"), value.clone());
    }
    view
}

/// The same values as Key has them now, for the names Zotero gives (or gave).
fn view_of_source(source: &Source, z: &Map<String, Json>, base: Option<&Json>, collection_keys: &HashMap<String, String>) -> Map<String, Json> {
    let mut view = Map::new();
    // Also the values a change in Key is sent back for, which Zotero may not have yet.
    let tracked: Vec<String> = crate::write::tracked().collect();
    let names = z.keys().chain(base.and_then(|b| b.get("z")).and_then(Json::as_object).into_iter().flat_map(|b| b.keys())).chain(&tracked);
    for name in names {
        let value = match name.as_str() {
            "kind" => Json::from(source.kind.clone()),
            "creators" => serde_json::to_value(&source.creators).unwrap_or_default(),
            "tags" => Json::from(source.tags.clone()),
            "collections" => {
                let mut keys: Vec<String> = source.collections.iter().filter_map(|c| collection_keys.get(c).cloned()).collect();
                keys.sort();
                Json::from(keys)
            }
            other => match (other.strip_prefix("f:"), other.strip_prefix("p:")) {
                (Some(field), _) => source.fields.get(field).cloned().unwrap_or(Json::Null),
                (_, Some(property)) => source.properties.get(property).cloned().unwrap_or(Json::Null),
                _ => Json::Null,
            },
        };
        view.insert(name.clone(), value);
    }
    view
}
