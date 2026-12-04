// Library hygiene: batch edits, duplicates and merging, versions (key-store's journal.rs and
// duplicates.rs), and the formula editor's reads (key-store formula.rs). Undo, redo and the
// journal itself are the kernel's (`history.*`, the host's). "Update metadata…" and the
// retraction notices are org.key.metadata's.
//
// A low-priority background job runs only while indexing is idle: the duplicate count for
// the status bar, recomputed only when the library changed (the change log moved). It ends when the plugin is turned off.
use crate::{Library, arg, out};
use key_store::cleanup::CleanupPick;
use key_store::duplicates::{MergeRequest, Work};
use key_store::{BatchEdit, Store};
use serde_json::{Value as Json, json};
use std::{
    sync::{
        Arc, Condvar, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

#[derive(Clone, Default)]
pub struct Hygiene {
    duplicates: Arc<Mutex<Option<Json>>>,
    signal: Arc<(Mutex<bool>, Condvar)>,
    stopped: Arc<AtomicBool>,
}

impl Hygiene {
    pub fn start(store: Store, idle: impl Fn() -> bool + Send + Sync + 'static) -> Self {
        let hygiene = Self::default();
        let run = hygiene.clone();
        thread::Builder::new().name("key-duplicates".into()).spawn(move || run.count_duplicates(store, idle)).ok();
        hygiene
    }

    pub fn wake(&self) {
        let (lock, condvar) = &*self.signal;
        if let Ok(mut woken) = lock.lock() {
            *woken = true;
            condvar.notify_all();
        }
    }

    /// The plugin was turned off: the counter ends.
    pub fn stop(&self) {
        self.stopped.store(true, Ordering::SeqCst);
        self.wake();
    }

    fn count_duplicates(self, store: Store, idle: impl Fn() -> bool) {
        key_store::priority::set_thread_class(key_store::priority::Class::Idle);
        self.wait(Duration::from_secs(5));
        // The change log's position the last count saw: an unchanged library is not counted
        // again, and a changing one (background lookups filling sources in) once it settles.
        let mut counted: Option<i64> = None;
        let mut last_count = Instant::now();
        let mut seen: (Option<i64>, Instant) = (None, Instant::now());
        while !self.stopped.load(Ordering::SeqCst) {
            key_store::priority::yield_if_needed();
            let seq = store.input_change_seq().ok();
            if seq != seen.0 {
                seen = (seq, Instant::now());
            }
            if idle() && due(counted, seq, seen.1.elapsed(), last_count.elapsed()) {
                counted = seq;
                last_count = Instant::now();
                if let Ok(report) = store.duplicate_groups(false) {
                    let summary = json!({ "count": report.count, "exactGroups": report.exact_groups, "exactRemovable": report.exact_removable, "versions": report.groups.len() - report.count });
                    if let Ok(mut slot) = self.duplicates.lock() {
                        *slot = Some(summary);
                    }
                }
            }
            self.wait(Duration::from_secs(30));
        }
    }

    /// Until woken (or stopped), at most `timeout`.
    fn wait(&self, timeout: Duration) {
        let (lock, condvar) = &*self.signal;
        if let Ok(guard) = lock.lock() {
            if let Ok((mut guard, _)) = condvar.wait_timeout_while(guard, timeout, |woken| !*woken) {
                *guard = false;
            }
        }
    }

    fn summary(&self) -> Result<Json, String> {
        self.wake();
        Ok(self.duplicates.lock().map_err(|e| e.to_string())?.clone().unwrap_or(json!({ "count": 0, "pending": true })))
    }
}

/// The library settles once its change log has not moved for this long.
const SETTLED: Duration = Duration::from_secs(30);
/// A library that keeps changing is counted again after this long all the same.
const RECOUNT_ANYWAY: Duration = Duration::from_secs(600);

/// Whether the duplicates are counted now: never counted, the change log unreadable, or it
/// moved since the last count and has settled (or the last count is old).
fn due(counted: Option<i64>, seq: Option<i64>, unchanged_for: Duration, since_count: Duration) -> bool {
    counted.is_none() || seq.is_none() || (seq != counted && (unchanged_for >= SETTLED || since_count >= RECOUNT_ANYWAY))
}

pub fn dispatch(library: &Library, command: &str, args: &Json) -> Option<Result<Json, String>> {
    let store = &library.store;
    let changed = || {
        library.wake_indexer();
        library.hygiene.wake();
    };
    let result = match command {
        // The operations journal's batch edit (the user's, undoable).
        "store_edit" => (|| {
            let ids: Vec<String> = arg(args, "ids")?;
            let edit: BatchEdit = arg(args, "edit")?;
            let label: Option<String> = arg(args, "label")?;
            let op = store.edit_sources(&ids, &edit, label.as_deref())?;
            changed();
            out(op)
        })(),
        // A formula's value (the property editors' preview): over a source (`id`), or over
        // given values; `{value}` or `{error}`.
        "store_formula_evaluate" => (|| {
            let formula: String = arg(args, "formula")?;
            match arg::<Option<String>>(args, "id")? {
                Some(id) => out(store.formula_evaluate(&formula, &id)?),
                None => {
                    let context = arg::<Option<serde_json::Map<String, Json>>>(args, "properties")?.unwrap_or_default();
                    out(match key_store::formula::evaluate_in(&formula, &key_store::formula::MapScope(&context)) {
                        Ok(value) => json!({ "value": value.to_json(), "text": value.text(), "type": value.type_name() }),
                        Err(error) => json!({ "error": error.message, "hint": error.hint, "start": error.start, "end": error.end }),
                    })
                }
            }
        })(),
        // The formula editor: fields, functions, templates and blocks; a formula's
        // highlighting, type, errors and blocks; its values on real sources; blocks to text.
        "store_formula_catalog" => (|| out(store.formula_catalog()?))(),
        "store_formula_status" => (|| out(json!({ "updating": store.formula_pending()? })))(),
        "store_formula_analyze" => (|| {
            let name: Option<String> = arg(args, "name")?;
            out(store.formula_analyze(&arg::<String>(args, "formula")?, name.as_deref())?)
        })(),
        "store_formula_preview" => (|| {
            let ids: Option<Vec<String>> = arg(args, "ids")?;
            out(store.formula_preview(&arg::<String>(args, "formula")?, &ids.unwrap_or_default(), arg::<Option<usize>>(args, "limit")?.unwrap_or(5))?)
        })(),
        "store_formula_prompt" => (|| out(store.formula_prompt(&arg::<String>(args, "description")?)?))(),
        "store_formula_from_answer" => (|| out(store.formula_from_answer(&arg::<String>(args, "content")?)?))(),
        "store_formula_print" => (|| out(json!({ "formula": key_store::formula::print(&arg::<Json>(args, "blocks")?)? })))(),
        // Duplicates.
        "store_duplicates" => (|| out(store.duplicate_groups(arg::<Option<bool>>(args, "withSources")?.unwrap_or(true))?))(),
        "store_duplicates_summary" => library.hygiene.summary(),
        // The host's word that sources changed elsewhere (an undo, a lookup's edit): count again.
        "store_duplicates_recount" => {
            library.hygiene.wake();
            Ok(Json::Null)
        }
        "store_find_duplicates_for" => arg::<Vec<Work>>(args, "works").and_then(|works| out(store.find_duplicates_for(&works)?)),
        "store_merge_preview" => (|| {
            let keep: Option<String> = arg(args, "keep")?;
            out(store.merge_preview(&arg::<Vec<String>>(args, "ids")?, keep.as_deref())?)
        })(),
        "store_merge_sources" => arg::<MergeRequest>(args, "request").and_then(|request| {
            let op = store.merge_sources(&request)?;
            changed();
            out(op)
        }),
        "store_merge_exact" => (|| {
            let op = store.merge_exact_duplicates()?;
            changed();
            out(op)
        })(),
        "store_mark_distinct" => arg::<Vec<String>>(args, "ids").and_then(|ids| {
            let op = store.mark_distinct(&ids)?;
            changed();
            out(op)
        }),
        "store_link_versions" => (|| {
            let op = store.link_versions(&arg::<Vec<String>>(args, "ids")?, arg::<Option<bool>>(args, "linked")?.unwrap_or(true))?;
            changed();
            out(op)
        })(),
        // Field cleanup (key-store cleanup.rs): proposals, and the person's picks applied.
        "store_cleanup_proposals" => (|| {
            let ids: Option<Vec<String>> = arg(args, "ids")?;
            out(store.cleanup_proposals(ids.as_deref())?)
        })(),
        "store_cleanup_apply" => arg::<Vec<CleanupPick>>(args, "picks").and_then(|picks| {
            let op = store.apply_cleanup(&picks)?;
            changed();
            out(op)
        }),
        "store_versions" => arg::<String>(args, "id").and_then(|id| {
            let sources: Vec<_> = store.versions_of(&id)?.iter().filter_map(|v| store.source(v).ok().flatten()).collect();
            out(sources)
        }),
        _ => return None,
    };
    Some(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn duplicates_are_counted_again_once_a_change_settles() {
        let s = |secs| Duration::from_secs(secs);
        assert!(due(None, Some(1), s(0), s(0)), "first count");
        assert!(!due(Some(5), Some(5), s(100), s(100)), "unchanged");
        assert!(!due(Some(5), Some(9), s(3), s(40)), "still changing");
        assert!(due(Some(5), Some(9), s(31), s(40)), "settled");
        assert!(due(Some(5), Some(9), s(1), s(601)), "changing for long: counted anyway");
    }
}
