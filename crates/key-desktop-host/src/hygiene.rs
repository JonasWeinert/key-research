// Library hygiene commands: the operations journal (undo/redo and batch edits), duplicates
// and merging (see key-store's journal.rs and duplicates.rs). "Update metadata…" and the
// retraction notices are org.key.metadata's (plugins/org.key.metadata).
//
// A low-priority background job runs only while indexing is idle: the duplicate count for
// the status bar (recomputed when the library changed).
use super::{json_output, library_store::Library};
use crate::ipc::{Output, arg};
use key_store::duplicates::{MergeRequest, Work};
use key_store::{BatchEdit, Store};
use serde_json::{Value as Json, json};
use std::{
    sync::{Arc, Condvar, Mutex},
    thread,
    time::Duration,
};

#[derive(Clone, Default)]
pub struct Hygiene {
    duplicates: Arc<Mutex<Option<Json>>>,
    signal: Arc<(Mutex<bool>, Condvar)>,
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

    fn count_duplicates(self, store: Store, idle: impl Fn() -> bool) {
        key_store::priority::set_thread_class(key_store::priority::Class::Idle);
        thread::sleep(Duration::from_secs(5));
        loop {
            key_store::priority::yield_if_needed();
            if idle() {
                if let Ok(report) = store.duplicate_groups(false) {
                    let summary = json!({ "count": report.count, "exactGroups": report.exact_groups, "exactRemovable": report.exact_removable, "versions": report.groups.len() - report.count });
                    if let Ok(mut slot) = self.duplicates.lock() {
                        *slot = Some(summary);
                    }
                }
            }
            let (lock, condvar) = &*self.signal;
            if let Ok(guard) = lock.lock() {
                if let Ok((mut guard, _)) = condvar.wait_timeout_while(guard, Duration::from_secs(60), |woken| !*woken) {
                    *guard = false;
                }
            }
        }
    }
}

pub fn dispatch(library: &Library, command: &str, args: &Json) -> Option<Result<Output, String>> {
    let store = &library.store;
    let changed = || {
        library.indexer.wake();
        library.hygiene.wake();
    };
    let result = match command {
        // The operations journal.
        "store_edit" => (|| {
            let ids: Vec<String> = arg(args, "ids")?;
            let edit: BatchEdit = arg(args, "edit")?;
            let label: Option<String> = arg(args, "label")?;
            let op = store.edit_sources(&ids, &edit, label.as_deref())?;
            changed();
            json_output(op)
        })(),
        "store_undo" | "store_redo" => (|| {
            let entry = if command == "store_undo" { store.undo()? } else { store.redo()? };
            changed();
            json_output(json!({ "entry": entry, "state": store.journal_state(1)? }))
        })(),
        // A formula's value (the property editors' preview): over a source (`id`), or over
        // given values; `{value}` or `{error}`.
        "store_formula_evaluate" => (|| {
            let formula: String = arg(args, "formula")?;
            match arg::<Option<String>>(args, "id")? {
                Some(id) => json_output(store.formula_evaluate(&formula, &id)?),
                None => {
                    let context = arg::<Option<serde_json::Map<String, serde_json::Value>>>(args, "properties")?.unwrap_or_default();
                    json_output(match key_store::formula::evaluate_in(&formula, &key_store::formula::MapScope(&context)) {
                        Ok(value) => json!({ "value": value.to_json(), "text": value.text(), "type": value.type_name() }),
                        Err(error) => json!({ "error": error.message, "hint": error.hint, "start": error.start, "end": error.end }),
                    })
                }
            }
        })(),
        // The formula editor: fields, functions, templates and blocks; a formula's
        // highlighting, type, errors and blocks; its values on real sources; blocks to text.
        "store_formula_catalog" => (|| json_output(store.formula_catalog()?))(),
        "store_formula_status" => (|| json_output(json!({ "updating": store.formula_pending()? })))(),
        "store_formula_analyze" => (|| {
            let name: Option<String> = arg(args, "name")?;
            json_output(store.formula_analyze(&arg::<String>(args, "formula")?, name.as_deref())?)
        })(),
        "store_formula_preview" => (|| {
            let ids: Option<Vec<String>> = arg(args, "ids")?;
            json_output(store.formula_preview(&arg::<String>(args, "formula")?, &ids.unwrap_or_default(), arg::<Option<usize>>(args, "limit")?.unwrap_or(5))?)
        })(),
        "store_formula_prompt" => (|| json_output(store.formula_prompt(&arg::<String>(args, "description")?)?))(),
        "store_formula_from_answer" => (|| json_output(store.formula_from_answer(&arg::<String>(args, "content")?)?))(),
        "store_formula_print" => (|| json_output(json!({ "formula": key_store::formula::print(&arg::<serde_json::Value>(args, "blocks")?)? })))(),
        "store_journal" => (||json_output(store.journal_state(arg::<Option<usize>>(args, "limit")?.unwrap_or(20))?))(),
        // Duplicates.
        "store_duplicates" => (|| json_output(store.duplicate_groups(arg::<Option<bool>>(args, "withSources")?.unwrap_or(true))?))(),
        "store_duplicates_summary" => (|| {
            library.hygiene.wake();
            json_output(library.hygiene.duplicates.lock().map_err(|e| e.to_string())?.clone().unwrap_or(json!({ "count": 0, "pending": true })))
        })(),
        "store_find_duplicates_for" => arg::<Vec<Work>>(args, "works").and_then(|works| json_output(store.find_duplicates_for(&works)?)),
        "store_merge_preview" => (|| {
            let keep: Option<String> = arg(args, "keep")?;
            json_output(store.merge_preview(&arg::<Vec<String>>(args, "ids")?, keep.as_deref())?)
        })(),
        "store_merge_sources" => arg::<MergeRequest>(args, "request").and_then(|request| {
            let op = store.merge_sources(&request)?;
            changed();
            json_output(op)
        }),
        "store_merge_exact" => (|| {
            let op = store.merge_exact_duplicates()?;
            changed();
            json_output(op)
        })(),
        "store_mark_distinct" => arg::<Vec<String>>(args, "ids").and_then(|ids| {
            let op = store.mark_distinct(&ids)?;
            changed();
            json_output(op)
        }),
        "store_link_versions" => (|| {
            let op = store.link_versions(&arg::<Vec<String>>(args, "ids")?, arg::<Option<bool>>(args, "linked")?.unwrap_or(true))?;
            changed();
            json_output(op)
        })(),
        "store_versions" => arg::<String>(args, "id").and_then(|id| {
            let sources: Vec<_> = store.versions_of(&id)?.iter().filter_map(|v| store.source(v).ok().flatten()).collect();
            json_output(sources)
        }),
        _ => return None,
    };
    Some(result)
}
