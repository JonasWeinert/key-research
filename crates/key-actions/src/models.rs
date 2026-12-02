//! The on-device model store (kernel service `key-models`): the models search and PDF analysis
//! run on this Mac, their state, source, licence, download progress and disk use. Any workspace
//! host answers for the whole machine (the models folder is shared). Downloads Key starts itself
//! run in a background slot of the kernel's ledger, booked to the plugin that needs the model.
use crate::desktop::{Definition, input, spec};
use serde_json::json;

input!(List, list, "store_models", {});
input!(Download, download, "store_model_download", { id: String, });
input!(Remove, remove, "store_model_remove", { id: String, });
input!(Import, import, "store_model_import", { path: String, });

pub(crate) fn definitions() -> Vec<Definition> {
    let string = json!({"type":"string"});
    let listing = json!({"type":"object","properties":{"root":string,"autoDownload":{"type":"boolean"},"ownSourcesOnly":{"type":"boolean"},"diskBytes":{"type":"number"},"models":{"type":"array","items":{"type":"object"}}},"required":["root","models"]});
    vec![
        Definition {
            spec: spec(
                "models.list",
                "List on-device models",
                "Read Key's on-device models (the search, reader search and PDF layout models): each one's state, download progress, source, licence and disk use, and where they are kept.",
                false,
                json!({}),
                &[],
                listing.clone(),
            ),
            command: "store_models",
            prepare: list,
        },
        Definition {
            spec: spec(
                "models.download",
                "Download an on-device model",
                "Download an on-device model by id from Key's repository (or its original publisher, unless own sources only), checked against its published checksum. Answers its state; progress follows in models.list.",
                true,
                json!({"id":string}),
                &["id"],
                json!({"type":"object"}),
            ),
            command: "store_model_download",
            prepare: download,
        },
        Definition {
            spec: spec(
                "models.remove",
                "Remove an on-device model",
                "Delete an on-device model's files from this Mac; it is downloaded again when next needed.",
                true,
                json!({"id":string}),
                &["id"],
                listing.clone(),
            ),
            command: "store_model_remove",
            prepare: remove,
        },
        Definition {
            spec: spec(
                "models.import",
                "Add an on-device model from a file",
                "Add a model file or folder downloaded by hand (path), kept only when it matches a model's published checksums. Answers the models added.",
                true,
                json!({"path":string}),
                &["path"],
                json!({"type":"object","properties":{"added":{"type":"array","items":string},"models":listing},"required":["added","models"]}),
            ),
            command: "store_model_import",
            prepare: import,
        },
    ]
}
