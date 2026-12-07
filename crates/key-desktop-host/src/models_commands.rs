// The kernel's on-device model store (key-models) as host commands, the kernel's `models.*`
// actions (key-actions `models.rs`): list with state and disk use, download (the person asking),
// remove, add from a file, and the automatic-download setting. Any workspace host answers for
// the whole machine: the models folder is shared. The store's automatic downloads run in a
// background slot of the kernel's ledger, booked to the plugin that needs the model.
//
// When a model arrives, the work that waited for it continues: PDFs read without the layout
// model are analysed again, and passages indexed before the search model get their vectors. Both are
// org.key.search's work, so they wait while it is off and its next start picks them up.
use crate::ipc::{Output, arg};
use super::search::SearchIndex as Indexer;
use key_store::Store;
use serde_json::{Value as Json, json};
use std::path::PathBuf;

use super::json_output;

/// The engine a PDF analysed with the layout model (V4) records; PDFs read by V3 count as
/// outdated and are re-read once V4 is in.
const LAYOUT_ENGINE: &str = "layout-v4";

pub fn models() -> key_models::Models {
    key_models::Models::from_env()
}

/// Sends the store's automatic downloads through the kernel's scheduler (once per process).
pub fn schedule_downloads() {
    key_models::set_scheduler(|plugin, step| super::scheduler_host::background(plugin, step));
}

/// What runs once a model is ready.
fn after_ready(store: &Store, indexer: &Indexer, id: &str) -> Option<Box<dyn FnOnce() + Send>> {
    let (store, indexer) = (store.clone(), indexer.clone());
    match id {
        key_models::LAYOUT => Some(Box::new(move || {
            // The V3 model an older Key downloaded is no longer needed.
            models().remove_retired_layout();
            if indexer.layout_model() {
                let _ = store.reanalyze_outdated(LAYOUT_ENGINE);
            }
            indexer.wake();
        })),
        key_models::EMBEDDINGS => Some(Box::new(move || indexer.model_ready(key_models::EMBEDDINGS))),
        _ => None,
    }
}

/// Asks for the layout model in the background (Search's indexing asks on first need).
pub fn layout_requester(store: Store, indexer: Indexer) -> std::sync::Arc<dyn Fn() + Send + Sync> {
    std::sync::Arc::new(move || {
        models().request(key_models::LAYOUT, false, after_ready(&store, &indexer, key_models::LAYOUT));
    })
}

/// At start: PDFs that were read without the layout model while it was missing ask for it
/// again (a download interrupted by quitting continues).
/// A Mac that has an older Key's V3 layout model fetches V4 in the background (V3 is used
/// meanwhile, then removed); once V4 is in, a leftover V3 folder goes.
pub fn resume(store: &Store, indexer: &Indexer) {
    let store_models = models();
    store_models.remove_retired_layout();
    if indexer.layout_model() && !store_models.ready(key_models::LAYOUT) && store_models.retired_layout_file(&["model_fp32.onnx", "model_fp16.onnx"]).is_some() {
        store_models.request(key_models::LAYOUT, false, after_ready(store, indexer, key_models::LAYOUT));
        return;
    }
    if !indexer.layout_model() || crate::layout_helper::model_path().is_some() {
        return;
    }
    if store.outdated_analyses(LAYOUT_ENGINE).unwrap_or(0) > 0 {
        models().request(key_models::LAYOUT, false, after_ready(store, indexer, key_models::LAYOUT));
    }
}

pub fn dispatch(store: &Store, indexer: &Indexer, command: &str, args: &Json) -> Option<Result<Output, String>> {
    let result = match command {
        "store_models" => json_output(models().list()),
        "store_model_download" => (|| {
            let id: String = arg(args, "id")?;
            let models = models();
            models.spec(&id)?;
            models.request(&id, true, after_ready(store, indexer, &id));
            json_output(models.status(&id)?)
        })(),
        "store_model_remove" => (|| {
            let id: String = arg(args, "id")?;
            let models = models();
            models.remove(&id)?;
            if id == key_models::EMBEDDINGS {
                indexer.model_removed(&id);
            }
            json_output(models.list())
        })(),
        // "Add model from file…": a file or folder the user downloaded by hand.
        "store_model_import" => (|| {
            let path: PathBuf = arg(args, "path")?;
            let models = models();
            let added = models.import(&path)?;
            for id in &added {
                if models.ready(id)
                    && let Some(then) = after_ready(store, indexer, id)
                {
                    then();
                }
            }
            json_output(json!({ "added": added, "models": models.list() }))
        })(),
        "store_models_options" => (|| {
            if let Some(auto) = arg::<Option<bool>>(args, "autoDownload")? {
                key_models::set_auto_download(auto);
            }
            if let Some(only) = arg::<Option<bool>>(args, "ownSourcesOnly")? {
                key_models::set_own_sources_only(only);
            }
            json_output(models().list())
        })(),
        _ => return None,
    };
    Some(result)
}
