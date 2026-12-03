// Import and sync share one pass: EndNote now, Key now and what Key last took from EndNote
// (the base, in endnote-sync.sqlite) are compared value by value. A value changed only in
// EndNote is applied, one changed only in Key is kept, and one changed in both keeps Key's
// version and is reported. Records deleted in EndNote go to Key's trash; notes are deleted
// only when they were not edited in Key; nothing deleted in Key is brought back.
use crate::{
    Conflict, ImportOptions, ImportReport, ORIGIN, Progress, Result,
    library::{Group, Library, Record, Snapshot},
    state::{State, Tracked},
};
use key_store::{Source, SourceInput, Store};
use serde_json::{Map, Value as Json, json};
use std::{
    collections::{BTreeSet, HashMap, HashSet},
    path::{Path, PathBuf},
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    /// A one-time import: adds and updates, never trashes or deletes.
    Import,
    /// Also follows deletions in EndNote.
    Sync,
}

const FILE_FIELDS: [&str; 3] = ["f:filePath", "f:mime", "f:fileSize"];
const MAX_REPORTED_CONFLICTS: usize = 200;

pub fn run(store: &Store, path: &Path, options: &ImportOptions, mode: Mode, progress: &dyn Fn(Progress)) -> Result<ImportReport> {
    progress(Progress::new("reading", 0, 0));
    let library = Library::resolve(path)?;
    let snapshot = Snapshot::load(&library)?;
    let mut state = State::open(store.root())?;
    let index = store.origin_index(ORIGIN)?;
    let lib = library_id(&state, &snapshot, &index)?;
    let own = |all: HashMap<String, Tracked>| -> HashMap<String, Tracked> { all.into_iter().filter(|(key, _)| key.split_once(':').is_some_and(|(l, _)| l == lib)).collect() };
    let tracked_items = own(state.all("item")?);
    let tracked_notes = own(state.all("note")?);
    let tracked_collections = own(state.all("collection")?);
    let chosen = snapshot.chosen_groups(options.groups.as_ref());
    let mut run = Run {
        store,
        options,
        mode,
        snapshot: &snapshot,
        lib,
        chosen,
        report: ImportReport { path: library.path.clone(), name: library.name.clone(), ..Default::default() },
        collection_ids: HashMap::new(),
        collection_groups: HashMap::new(),
        source_of: HashMap::new(),
        notes: Vec::new(),
        item_changes: HashMap::new(),
        note_changes: HashMap::new(),
        collection_changes: HashMap::new(),
    };
    run.known_collections(&tracked_collections)?;
    if options.mirror_groups {
        run.collections(&tracked_collections)?;
    }
    run.items(&tracked_items, &index, progress)?;
    if options.notes {
        run.notes(&tracked_notes, progress)?;
    }
    if mode == Mode::Sync {
        if options.notes {
            run.deleted_notes(&tracked_notes)?;
        }
        if options.mirror_groups {
            run.deleted_collections(&tracked_collections)?;
        }
    }
    progress(Progress::new("saving", 0, 0));
    state.save("item", &run.item_changes)?;
    state.save("note", &run.note_changes)?;
    state.save("collection", &run.collection_changes)?;
    run.report.conflict_count = run.report.conflict_count.max(run.report.conflicts.len());
    let report = run.report;
    crate::remember(&state, &library.path, options)?;
    state.set_json("stamp", &snapshot.stamp)?;
    state.set_meta("lastRun", &key_store::now_ms().to_string())?;
    state.set_json("report", &report)?;
    drop(snapshot);
    // The copy is only needed while the import dialog or a run is open.
    Snapshot::forget();
    Ok(report)
}

/// A library Key has imported from. EndNote numbers records per library, so each library
/// gets an id of Key's own that prefixes everything tracked from it.
#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
struct Known {
    id: String,
    path: PathBuf,
}

/// The id of the library being read: a known one when it is the same library (also after
/// it was moved or renamed), a new one when another library took its place.
fn library_id(state: &State, snapshot: &Snapshot, index: &HashMap<String, (String, i64)>) -> Result<String> {
    let mut known: Vec<Known> = state.json("libraries").unwrap_or_default();
    let tracked = state.all("item")?;
    let path = &snapshot.library.path;
    // Record numbers Key took from a library, with the times they were added, checked
    // against the library now.
    let overlap = |id: &str| -> (usize, usize) {
        let (mut compared, mut same) = (0, 0);
        for (key, t) in &tracked {
            let Some(number) = key.strip_prefix(id).and_then(|k| k.strip_prefix(':')).and_then(|n| n.parse::<i64>().ok()) else { continue };
            if let Some(added) = snapshot.added_of.get(&number) {
                compared += 1;
                same += usize::from(t.base.get("added").and_then(Json::as_i64) == *added);
            }
        }
        (compared, same)
    };
    let found = known.iter().position(|k| match overlap(&k.id) {
        (0, _) => k.path == *path,
        (compared, same) => same * 2 >= compared,
    });
    let id = match found {
        Some(at) => {
            known[at].path = path.clone();
            known[at].id.clone()
        }
        None => {
            // The state is new but the workspace holds sources from an earlier import of
            // this library: keep their id, so they are updated instead of added again.
            let mut counts: HashMap<&str, (usize, usize)> = HashMap::new();
            for key in index.keys() {
                if let Some((lib, number)) = key.split_once(':') {
                    let count = counts.entry(lib).or_default();
                    count.0 += 1;
                    count.1 += usize::from(number.parse::<i64>().is_ok_and(|n| snapshot.added_of.contains_key(&n)));
                }
            }
            let earlier = counts.into_iter().filter(|(lib, (all, here))| here * 2 >= *all && !known.iter().any(|k| k.id == *lib)).max_by_key(|(_, (_, here))| *here).map(|(lib, _)| lib.to_string());
            let id = earlier.filter(|_| known.is_empty()).unwrap_or_else(new_id);
            known.push(Known { id: id.clone(), path: path.clone() });
            id
        }
    };
    state.set_json("libraries", &known)?;
    Ok(id)
}

fn new_id() -> String {
    use std::hash::{BuildHasher, Hasher};
    let mut hasher = std::collections::hash_map::RandomState::new().build_hasher();
    hasher.write_i64(key_store::now_ms());
    format!("{:08x}", hasher.finish() as u32)
}

struct Run<'a> {
    store: &'a Store,
    options: &'a ImportOptions,
    mode: Mode,
    snapshot: &'a Snapshot,
    /// Key's id for the library, the prefix of every tracked key and origin key.
    lib: String,
    /// The groups the import covers; None for the whole library.
    chosen: Option<HashSet<&'a str>>,
    report: ImportReport,
    /// EndNote group id → Key collection id, for mirrored groups.
    collection_ids: HashMap<String, String>,
    /// Key collection id → EndNote group id, for every collection that came from this
    /// library (this run or before), so references keep their filing outside the chosen scope.
    collection_groups: HashMap<String, String>,
    /// Record number → Key source id, for every record that is in Key after this run.
    source_of: HashMap<i64, String>,
    /// (record number, note field, title, text) of the records this run covers.
    notes: Vec<(i64, &'static str, &'static str, String)>,
    item_changes: HashMap<String, Option<Tracked>>,
    note_changes: HashMap<String, Option<Tracked>>,
    collection_changes: HashMap<String, Option<Tracked>>,
}

impl Run<'_> {
    fn key(&self, local: impl std::fmt::Display) -> String {
        format!("{}:{local}", self.lib)
    }

    fn covers(&self, groups: Option<&Vec<&str>>) -> bool {
        self.chosen.as_ref().is_none_or(|chosen| groups.is_some_and(|g| g.iter().any(|g| chosen.contains(*g))))
    }

    /// Chosen groups are recreated, with the group set around each.
    fn mirrors(&self, group: &Group) -> bool {
        let Some(chosen) = &self.chosen else { return true };
        chosen.contains(group.id.as_str()) || group.is_set && self.snapshot.groups.iter().any(|g| g.parent.as_deref() == Some(group.id.as_str()) && chosen.contains(g.id.as_str()))
    }

    fn conflict(&mut self, title: &str, what: &str, detail: String) {
        self.report.conflict_count += 1;
        if self.report.conflicts.len() < MAX_REPORTED_CONFLICTS {
            self.report.conflicts.push(Conflict { title: title.to_string(), what: what.to_string(), detail });
        }
    }

    // ── Collections ─────────────────────────────────────

    fn known_collections(&mut self, tracked: &HashMap<String, Tracked>) -> Result<()> {
        let prefix = format!("{ORIGIN}:{}:", self.lib);
        for collection in self.store.collections()? {
            let group = tracked
                .iter()
                .find(|(_, t)| t.id.as_deref() == Some(collection.id.as_str()))
                .and_then(|(key, _)| key.split_once(':').map(|(_, group)| group.to_string()))
                .or_else(|| collection.origin_key.as_deref().and_then(|o| o.strip_prefix(&prefix)).map(String::from));
            if let Some(group) = group {
                self.collection_groups.insert(collection.id, group);
            }
        }
        Ok(())
    }

    fn collection_id(&self, group: &str) -> Option<String> {
        self.collection_groups.iter().find(|(_, g)| *g == group).map(|(id, _)| id.clone())
    }

    fn collections(&mut self, tracked: &HashMap<String, Tracked>) -> Result<()> {
        let existing: HashMap<String, key_store::Collection> = self.store.collections()?.into_iter().map(|c| (c.id.clone(), c)).collect();
        let by_origin: HashMap<String, String> = existing.values().filter_map(|c| Some((c.origin_key.clone()?, c.id.clone()))).collect();
        let snapshot = self.snapshot;
        for group in &snapshot.groups {
            if !self.mirrors(group) {
                continue;
            }
            let key = self.key(&group.id);
            let parent_id = group.parent.as_ref().and_then(|p| self.collection_ids.get(p).cloned());
            let e = json!({"name": group.name, "parent": group.parent.as_ref().filter(|_| parent_id.is_some())});
            let origin = format!("{ORIGIN}:{key}");
            let known = tracked.get(&key);
            if known.is_some_and(|t| t.id.is_none()) {
                continue;
            }
            let id = known.and_then(|t| t.id.clone()).or_else(|| by_origin.get(&origin).cloned());
            let Some(id) = id else {
                let created = self.store.create_collection(&group.name, parent_id.as_deref(), Some(&origin))?;
                self.report.collections += 1;
                self.track_collection(&group.id, created.id, e);
                continue;
            };
            let Some(current) = existing.get(&id) else {
                // Deleted in Key: it stays deleted.
                self.collection_changes.insert(key, Some(Tracked { id: None, base: e, ..Default::default() }));
                continue;
            };
            let base = known.map(|t| &t.base);
            let current_parent = current.parent_id.as_ref().and_then(|p| self.collection_groups.get(p).cloned().or_else(|| Some(format!("key:{p}"))));
            let name = decide(base.map(|b| &b["name"]), &e["name"], &json!(current.name));
            let parent = decide(base.map(|b| &b["parent"]), &e["parent"], &json!(current_parent));
            if name == Decision::Take {
                self.store.update_collection(&id, Some(&group.name), None)?;
            } else if name == Decision::Conflict {
                self.conflict(&current.name, "collection name", format!("Kept the name in Key; EndNote calls it “{}”.", group.name));
            }
            if parent == Decision::Take {
                self.store.update_collection(&id, None, Some(parent_id.as_deref()))?;
            } else if parent == Decision::Conflict {
                self.conflict(&current.name, "collection place", "Kept where it is in Key; it moved in EndNote.".into());
            }
            self.track_collection(&group.id, id, e);
        }
        Ok(())
    }

    fn track_collection(&mut self, group: &str, id: String, base: Json) {
        self.collection_ids.insert(group.to_string(), id.clone());
        self.collection_groups.insert(id.clone(), group.to_string());
        self.collection_changes.insert(self.key(group), Some(Tracked { id: Some(id), base, ..Default::default() }));
    }

    fn deleted_collections(&mut self, tracked: &HashMap<String, Tracked>) -> Result<()> {
        let alive: HashSet<String> = self.snapshot.groups.iter().map(|g| self.key(&g.id)).collect();
        let mut gone: Vec<(String, String)> = tracked.iter().filter(|(key, t)| t.id.is_some() && !alive.contains(key.as_str())).map(|(k, t)| (k.clone(), t.id.clone().unwrap())).collect();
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
                if current.source_count == 0 && !has_children && self.store.delete_collection(id).is_ok() {
                    self.report.collections_deleted += 1;
                    self.collection_changes.insert(key.clone(), None);
                    progressed = true;
                    return false;
                }
                true
            });
            if !progressed || gone.is_empty() {
                break;
            }
        }
        for (key, id) in gone {
            let name = self.store.collections()?.into_iter().find(|c| c.id == id).map(|c| c.name).unwrap_or_default();
            self.conflict(&name, "collection", "Deleted in EndNote; kept in Key because it holds sources added in Key.".into());
            self.collection_changes.insert(key, Some(Tracked { id: None, base: Json::Null, ..Default::default() }));
        }
        Ok(())
    }

    // ── Records ─────────────────────────────────────────

    fn items(&mut self, tracked: &HashMap<String, Tracked>, index: &HashMap<String, (String, i64)>, progress: &dyn Fn(Progress)) -> Result<()> {
        let snapshot = self.snapshot;
        let groups_of = snapshot.groups_of();
        let candidates: Vec<&Record> = snapshot.records.iter().filter(|r| self.covers(groups_of.get(&r.id)) || tracked.get(&self.key(r.id)).is_some_and(|t| t.id.is_some())).collect();
        let total = candidates.len();
        let mut new: Vec<(SourceInput, &Record, Map<String, Json>)> = Vec::new();
        for (done, record) in candidates.into_iter().enumerate() {
            // Short writes, a record at a time: a user action goes first between them.
            if done % 50 == 0 && done > 0 {
                key_store::priority::yield_if_needed();
            }
            if done % 250 == 0 {
                progress(Progress::new("items", done, total));
            }
            let key = self.key(record.id);
            let known = tracked.get(&key);
            if known.is_some_and(|t| t.id.is_none()) {
                self.report.kept_deleted += 1;
                continue;
            }
            let groups = self.groups_in_key(groups_of.get(&record.id));
            let input = self.input(record, &key, &groups);
            let mut e = view_of_input(&input, &groups);
            let base = known.map(|t| &t.base);
            if !self.options.attachments {
                // Leaving files out of this import keeps the ones Key already has.
                for name in FILE_FIELDS.iter().chain(&["kind"]) {
                    match base.and_then(|b| b["e"].get(*name)) {
                        Some(value) => e.insert(name.to_string(), value.clone()),
                        None => e.remove(*name),
                    };
                }
            }
            let id = known.and_then(|t| t.id.clone()).or_else(|| index.get(&key).map(|(id, _)| id.clone()));
            // A source merged into another in Key: the record now updates the one it became.
            let id = match id {
                Some(id) => Some(self.store.resolve_source_id(&id)?),
                None => None,
            };
            // Not from EndNote yet, but the workspace has the work already (an identifier
            // says so): the record joins that source and only fills what it lacks.
            let adopted = if id.is_none() && known.is_none() { self.same_work(&input, &key)? } else { None };
            let Some(id) = id.or(adopted) else {
                new.push((input, record, e));
                continue;
            };
            let restore = known.is_some_and(|t| t.trashed_by_sync);
            if !restore && base.is_some_and(|b| b["e"] == Json::Object(e.clone())) {
                self.report.unchanged += 1;
                self.source_of.insert(record.id, id);
                continue;
            }
            let Some(current) = self.store.source(&id)? else {
                self.report.kept_deleted += 1;
                self.item_changes.insert(key, Some(Tracked { id: None, base: Json::Null, ..Default::default() }));
                continue;
            };
            let updated = self.merge(&current, &e, base)?;
            if restore && updated.trashed_at.is_some() {
                self.store.trash(std::slice::from_ref(&id), false)?;
                self.report.restored += 1;
            }
            self.count_file(&input);
            let k = view_of_source(&updated, &e, base, &self.collection_groups);
            self.source_of.insert(record.id, id.clone());
            self.item_changes.insert(key, Some(Tracked { id: Some(id), base: json!({"e": e, "k": k, "added": record.added}), trashed_by_sync: false }));
        }
        progress(Progress::new("items", total, total));
        if !new.is_empty() {
            for (input, _, _) in &new {
                self.count_file(input);
            }
            let ids = self.store.insert_sources(new.iter().map(|(input, _, _)| input.clone()).collect())?;
            self.report.added += ids.len();
            for (id, (_, record, e)) in ids.into_iter().zip(new) {
                let current = self.store.source(&id)?.ok_or("Imported source is missing")?;
                let k = view_of_source(&current, &e, None, &self.collection_groups);
                self.source_of.insert(record.id, id.clone());
                self.item_changes.insert(self.key(record.id), Some(Tracked { id: Some(id), base: json!({"e": e, "k": k, "added": record.added}), trashed_by_sync: false }));
            }
        }
        self.report.items = self.report.added + self.report.updated + self.report.unchanged;
        self.report.skipped = snapshot.records.len() - total;

        if self.mode == Mode::Sync {
            // Tracked records that are no longer in EndNote (deleted, or in its trash).
            let alive: HashSet<String> = snapshot.records.iter().map(|r| self.key(r.id)).collect();
            let gone: Vec<(&String, &Tracked)> = tracked.iter().filter(|(key, t)| t.id.is_some() && !t.trashed_by_sync && !alive.contains(key.as_str())).collect();
            if snapshot.records.is_empty() && !gone.is_empty() {
                // An empty library is more likely one Key could not read than one emptied on purpose.
                let name = snapshot.library.name.clone();
                self.conflict(&name, "library", "EndNote’s library reads as empty, so nothing was moved to the trash.".into());
                return Ok(());
            }
            for (key, t) in gone {
                let Some(id) = t.id.as_ref() else { continue };
                if self.store.source(id)?.is_some_and(|current| current.trashed_at.is_none()) {
                    self.store.trash(std::slice::from_ref(id), true)?;
                    self.report.trashed += 1;
                    self.item_changes.insert(key.clone(), Some(Tracked { trashed_by_sync: true, ..t.clone() }));
                }
            }
        }
        Ok(())
    }

    fn input(&mut self, record: &Record, key: &str, groups: &[String]) -> SourceInput {
        let snapshot = self.snapshot;
        let mapped = crate::map_record(snapshot.type_names.get(&record.type_id).map(String::as_str), &record.fields);
        let mut input = mapped.input;
        for tag in snapshot.tags.get(&record.id).into_iter().flatten() {
            if !input.tags.iter().any(|t| t.eq_ignore_ascii_case(tag)) {
                input.tags.push(tag.clone());
            }
        }
        input.collections = groups.iter().filter_map(|group| self.collection_id(group)).collect();
        input.origin = Some(ORIGIN.into());
        input.origin_key = Some(key.to_string());
        input.added_at = record.added.map(|seconds| seconds * 1000);
        let file = snapshot.files.get(&record.id).and_then(|files| crate::best_file(files)).filter(|_| self.options.attachments);
        crate::attach(&mut input, file);
        if input.fields.get("title").is_none_or(|t| t.as_str().unwrap_or("").is_empty()) {
            if let Some(name) = file.and_then(Path::file_stem) {
                input.fields.insert("title".into(), Json::from(name.to_string_lossy().to_string()));
            }
        }
        if self.options.notes {
            self.notes.extend(mapped.notes.into_iter().map(|(field, title, text)| (record.id, field, title, text)));
        }
        input
    }

    fn count_file(&mut self, input: &SourceInput) {
        if let Some(path) = input.fields.get("filePath").and_then(Json::as_str) {
            if Path::new(path).is_file() {
                self.report.linked_files += 1;
            } else {
                self.report.missing_files += 1;
            }
        }
    }

    /// The record's groups that have a collection in Key, sorted.
    fn groups_in_key(&self, groups: Option<&Vec<&str>>) -> Vec<String> {
        let mut ids: Vec<String> = groups.into_iter().flatten().filter(|g| self.collection_groups.values().any(|known| known == *g)).map(|g| g.to_string()).collect();
        ids.sort();
        ids.dedup();
        ids
    }

    /// The workspace's own source (from no importer) that is surely this record: the same
    /// DOI, PMID, PMCID or ISBN (key_store's duplicate engine decides). It becomes the
    /// record's source.
    fn same_work(&self, input: &SourceInput, key: &str) -> Result<Option<String>> {
        let text = |name: &str| input.fields.get(name).and_then(Json::as_str).map(String::from).filter(|v| !v.trim().is_empty());
        let work = key_store::duplicates::Work {
            title: text("title"),
            year: input.fields.get("year").and_then(Json::as_i64),
            item_type: text("itemType"),
            doi: text("doi"),
            isbn: text("isbn"),
            pmid: text("pmid"),
            pmcid: text("pmcid"),
            edition: text("edition"),
            creators: input.creators.clone(),
            ..Default::default()
        };
        if work.doi.is_none() && work.isbn.is_none() && work.pmid.is_none() && work.pmcid.is_none() {
            return Ok(None);
        }
        let found = self.store.find_duplicates_for(std::slice::from_ref(&work))?.into_iter().next().unwrap_or_default();
        for candidate in found.into_iter().filter(|m| m.kind == key_store::duplicates::MatchKind::Exact) {
            if self.source_of.values().any(|id| *id == candidate.source_id) {
                continue;
            }
            let Some(source) = self.store.source(&candidate.source_id)? else { continue };
            if source.origin.is_none() && source.trashed_at.is_none() && self.store.adopt_origin(&source.id, ORIGIN, key)? {
                return Ok(Some(source.id));
            }
        }
        Ok(None)
    }

    /// Applies EndNote's changes to a source, keeping Key's own edits.
    fn merge(&mut self, current: &Source, e: &Map<String, Json>, base: Option<&Json>) -> Result<Source> {
        let k = view_of_source(current, e, base, &self.collection_groups);
        let be = base.and_then(|b| b.get("e")).and_then(Json::as_object);
        let bk = base.and_then(|b| b.get("k")).and_then(Json::as_object);
        let mut patch = Map::new();
        let mut properties = Map::new();
        let names: BTreeSet<&String> = e.keys().chain(be.into_iter().flat_map(|b| b.keys())).collect();
        let title = current.title().to_string();
        for name in names {
            let ev = e.get(name).unwrap_or(&Json::Null);
            let kv = k.get(name).unwrap_or(&Json::Null);
            if name == "tags" || name == "collections" {
                let merged = merge_sets(be.and_then(|b| b.get(name)), ev, kv);
                if !same(&merged, kv) {
                    if name == "tags" {
                        patch.insert("tags".into(), merged);
                    } else {
                        self.apply_membership(&current.id, kv, &merged)?;
                    }
                }
                continue;
            }
            // Did EndNote change it since the last run, and did Key?
            let decision = match (be, bk) {
                _ if same(ev, kv) => Decision::Keep,
                (Some(be), Some(bk)) => {
                    let endnote_changed = !same(be.get(name).unwrap_or(&Json::Null), ev);
                    let key_changed = !same(bk.get(name).unwrap_or(&Json::Null), kv);
                    match (endnote_changed, key_changed) {
                        (false, _) => Decision::Keep,
                        (true, false) => Decision::Take,
                        (true, true) => Decision::Conflict,
                    }
                }
                // A source Key had before the record joined it (or whose base is lost):
                // Key's values stay, EndNote fills the gaps.
                _ if empty(kv) => Decision::Take,
                _ => Decision::Keep,
            };
            match decision {
                Decision::Keep => {}
                Decision::Take => {
                    if let Some(field) = name.strip_prefix("f:") {
                        patch.insert(field.to_string(), ev.clone());
                    } else if let Some(property) = name.strip_prefix("p:") {
                        properties.insert(property.to_string(), ev.clone());
                    } else {
                        patch.insert(name.clone(), ev.clone());
                    }
                }
                Decision::Conflict => {
                    let label = name.trim_start_matches("f:").trim_start_matches("p:");
                    self.conflict(&title, label, format!("Kept Key’s value; EndNote now has {}.", short(ev)));
                }
            }
        }
        if !properties.is_empty() {
            patch.insert("properties".into(), Json::Object(properties));
        }
        if patch.is_empty() {
            self.report.unchanged += 1;
            Ok(self.store.source(&current.id)?.unwrap_or_else(|| current.clone()))
        } else {
            self.report.updated += 1;
            self.store.update_source(&current.id, &patch)
        }
    }

    fn apply_membership(&mut self, id: &str, current: &Json, merged: &Json) -> Result<()> {
        let as_set = |v: &Json| -> HashSet<String> { v.as_array().into_iter().flatten().filter_map(|s| s.as_str().map(String::from)).collect() };
        let (before, after) = (as_set(current), as_set(merged));
        for (groups, present) in [(after.difference(&before), true), (before.difference(&after), false)] {
            for group in groups {
                if let Some(collection) = self.collection_id(group) {
                    self.store.set_membership(&collection, &[id.to_string()], present)?;
                }
            }
        }
        Ok(())
    }

    // ── Notes ───────────────────────────────────────────

    fn notes(&mut self, tracked: &HashMap<String, Tracked>, progress: &dyn Fn(Progress)) -> Result<()> {
        let notes = std::mem::take(&mut self.notes);
        let total = notes.len();
        for (done, (record, field, title, body)) in notes.iter().enumerate() {
            if done % 50 == 0 && done > 0 {
                key_store::priority::yield_if_needed();
            }
            if done % 250 == 0 {
                progress(Progress::new("notes", done, total));
            }
            let Some(source) = self.source_of.get(record).cloned() else { continue };
            self.note(&self.key(format!("{record}:{field}")), &source, title, body, tracked)?;
        }
        progress(Progress::new("notes", total, total));
        self.notes = notes;
        Ok(())
    }

    /// Brings one EndNote note field into Key, keeping edits made to the note in Key.
    fn note(&mut self, key: &str, source: &str, title: &str, body: &str, tracked: &HashMap<String, Tracked>) -> Result<()> {
        let origin = format!("{ORIGIN}:{key}");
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
            None => self.store.note_by_origin(&origin)?,
        };
        let Some(current) = current else {
            let note = self.store.save_note(None, Some(source), title, body, Some(&origin))?;
            self.report.notes += 1;
            self.note_changes.insert(key.to_string(), Some(Tracked { id: Some(note.id), base, ..Default::default() }));
            return Ok(());
        };
        if current.source_id.as_deref() != Some(source) {
            self.store.set_note_source(&current.id, Some(source))?;
        }
        // Without a base (the state was lost) a note that reads differently counts as edited.
        let edited_in_key = base_body.is_none_or(|b| current.body != b);
        if current.body == body {
        } else if !edited_in_key {
            self.store.save_note(Some(&current.id), Some(source), title, body, Some(&origin))?;
            self.report.notes_updated += 1;
        } else if base_body != Some(body) {
            // Changed in both: Key's text stays, EndNote's arrives beside it.
            self.store.save_note(None, Some(source), &format!("{title} (EndNote version)"), body, Some(&format!("{origin}:endnote-version")))?;
            self.conflict(title, "note", "Edited in Key and in EndNote; EndNote’s version was saved as a separate note.".into());
        }
        self.note_changes.insert(key.to_string(), Some(Tracked { id: Some(current.id), base, ..Default::default() }));
        Ok(())
    }

    /// Notes whose field was emptied in EndNote (or whose record is gone) go in Key too,
    /// unless they were edited in Key.
    fn deleted_notes(&mut self, tracked: &HashMap<String, Tracked>) -> Result<()> {
        let alive: HashSet<String> = self.notes.iter().map(|(record, field, _, _)| self.key(format!("{record}:{field}"))).collect();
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
                self.conflict(&title, "note", "Deleted in EndNote; kept in Key because it was edited here.".into());
                self.note_changes.insert(key.clone(), Some(Tracked { id: None, base: Json::Null, ..Default::default() }));
            }
        }
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Decision {
    Keep,
    Take,
    Conflict,
}

/// A three-way decision for one value; without a base, EndNote's value is taken.
fn decide(base: Option<&Json>, endnote: &Json, key: &Json) -> Decision {
    if same(endnote, key) {
        return Decision::Keep;
    }
    match base {
        Some(base) if same(base, key) => Decision::Take,
        Some(base) if same(base, endnote) => Decision::Keep,
        Some(_) => Decision::Conflict,
        None => Decision::Take,
    }
}

/// EndNote's additions and removals since the base, applied to Key's set.
fn merge_sets(base: Option<&Json>, endnote: &Json, key: &Json) -> Json {
    let list = |v: Option<&Json>| -> Vec<String> { v.and_then(Json::as_array).into_iter().flatten().filter_map(|s| s.as_str().map(String::from)).collect() };
    let (base, endnote, mut merged) = (list(base), list(Some(endnote)), list(Some(key)));
    let lower = |s: &String| s.to_lowercase();
    for added in endnote.iter().filter(|e| !base.iter().any(|b| lower(b) == lower(e))) {
        if !merged.iter().any(|m| lower(m) == lower(added)) {
            merged.push(added.clone());
        }
    }
    for removed in base.iter().filter(|b| !endnote.iter().any(|e| lower(e) == lower(b))) {
        merged.retain(|m| lower(m) != lower(removed));
    }
    Json::from(merged)
}

fn empty(value: &Json) -> bool {
    value.is_null() || value.as_str().is_some_and(|s| s.trim().is_empty()) || value.as_array().is_some_and(Vec::is_empty)
}

/// Equal as stored values: missing, null and empty text are the same; numbers by value.
/// Creators are compared by name and role (Key adds the person each one is when it reads them).
fn same(a: &Json, b: &Json) -> bool {
    match (a, b) {
        _ if empty(a) && empty(b) => true,
        (Json::Number(x), Json::Number(y)) => x.as_f64() == y.as_f64(),
        (Json::String(x), Json::String(y)) => x.trim() == y.trim(),
        (Json::Array(x), Json::Array(y)) if x.iter().all(Json::is_string) && y.iter().all(Json::is_string) => {
            // Tags and group ids are sets.
            let mut x: Vec<String> = x.iter().filter_map(|v| v.as_str().map(str::to_lowercase)).collect();
            let mut y: Vec<String> = y.iter().filter_map(|v| v.as_str().map(str::to_lowercase)).collect();
            x.sort();
            y.sort();
            x == y
        }
        (Json::Array(x), Json::Array(y)) if x.iter().chain(y).all(Json::is_object) => {
            let plain = |list: &Vec<Json>| -> Vec<Vec<String>> { list.iter().map(|c| ["family", "given", "literal", "role"].iter().map(|part| c[*part].as_str().unwrap_or("").trim().to_string()).collect()).collect() };
            plain(x) == plain(y)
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

/// The values EndNote gives a source, flattened: "kind", "creators", "tags", "collections"
/// (EndNote group ids), "f:<field>" and "p:<property>".
fn view_of_input(input: &SourceInput, groups: &[String]) -> Map<String, Json> {
    let mut view = Map::new();
    view.insert("kind".into(), Json::from(input.kind.clone()));
    view.insert("creators".into(), serde_json::to_value(&input.creators).unwrap_or_default());
    view.insert("tags".into(), Json::from(input.tags.clone()));
    view.insert("collections".into(), Json::from(groups.to_vec()));
    for (name, value) in &input.fields {
        view.insert(format!("f:{name}"), value.clone());
    }
    for (name, value) in &input.properties {
        view.insert(format!("p:{name}"), value.clone());
    }
    view
}

/// The same values as Key has them now, for the names EndNote gives (or gave).
fn view_of_source(source: &Source, e: &Map<String, Json>, base: Option<&Json>, collection_groups: &HashMap<String, String>) -> Map<String, Json> {
    let mut view = Map::new();
    let names = e.keys().chain(base.and_then(|b| b.get("e")).and_then(Json::as_object).into_iter().flat_map(|b| b.keys()));
    for name in names {
        let value = match name.as_str() {
            "kind" => Json::from(source.kind.clone()),
            "creators" => serde_json::to_value(&source.creators).unwrap_or_default(),
            "tags" => Json::from(source.tags.clone()),
            "collections" => {
                let mut groups: Vec<String> = source.collections.iter().filter_map(|c| collection_groups.get(c).cloned()).collect();
                groups.sort();
                Json::from(groups)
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
