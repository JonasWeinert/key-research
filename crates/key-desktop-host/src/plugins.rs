// Written by apps/key-office/tools/plugin-packages.mjs from the plugin packages' manifests
// (plugins/org.key.*/manifest.json, `runtime.kind: "rust"`). Do not edit; run the tool.
//
// The one registration entry for compiled-in plugin packages (docs/architecture/plugin-packages.md):
// the host starts each from this list (key_plugin::Plugins) and dispatches to it by command and
// action, so nothing else in the host names a package.

/// Every first-party Rust plugin package this host links.
pub fn first_party() -> Vec<key_plugin::NativePlugin> {
    vec![key_access::plugin(), key_annotations::plugin(), key_automations::plugin(), key_bibsync::plugin(), key_canvas::plugin(), key_citations::plugin(), key_databases::plugin(), key_discovery::plugin(), key_endnote::plugin(), key_epub::plugin(), key_ereader::plugin(), key_feeds::plugin(), key_linked_files::plugin(), key_fill::plugin(), key_ideas::plugin(), key_library_app::plugin(), key_connectors::plugin(), key_media::plugin(), key_metadata::plugin(), key_notes::plugin(), key_ocr::plugin(), key_pdf::plugin(), key_reading::plugin(), key_review::plugin(), key_rules::plugin(), key_search::plugin(), key_tabs::plugin(), key_transcribe::plugin(), key_zotero::plugin()]
}

/// org.key.access over this host's real seams.
#[cfg(test)]
#[path = "../../../plugins/org.key.access/tests/host.rs"]
mod org_key_access_host_tests;

/// org.key.bibtex over this host's real seams.
#[cfg(test)]
#[path = "../../../plugins/org.key.bibtex/tests/host.rs"]
mod org_key_bibtex_host_tests;

/// org.key.canvas over this host's real seams.
#[cfg(test)]
#[path = "../../../plugins/org.key.canvas/tests/host.rs"]
mod org_key_canvas_host_tests;

/// org.key.citations over this host's real seams.
#[cfg(test)]
#[path = "../../../plugins/org.key.citations/tests/host.rs"]
mod org_key_citations_host_tests;

/// org.key.databases over this host's real seams.
#[cfg(test)]
#[path = "../../../plugins/org.key.databases/tests/host.rs"]
mod org_key_databases_host_tests;

/// org.key.endnote over this host's real seams.
#[cfg(test)]
#[path = "../../../plugins/org.key.endnote/tests/host.rs"]
mod org_key_endnote_host_tests;

/// org.key.feeds over this host's real seams.
#[cfg(test)]
#[path = "../../../plugins/org.key.feeds/tests/host.rs"]
mod org_key_feeds_host_tests;

/// org.key.files over this host's real seams.
#[cfg(test)]
#[path = "../../../plugins/org.key.files/tests/host.rs"]
mod org_key_files_host_tests;

/// org.key.literature over this host's real seams.
#[cfg(test)]
#[path = "../../../plugins/org.key.literature/tests/host.rs"]
mod org_key_literature_host_tests;

/// org.key.media over this host's real seams.
#[cfg(test)]
#[path = "../../../plugins/org.key.media/tests/host.rs"]
mod org_key_media_host_tests;

/// org.key.metadata over this host's real seams.
#[cfg(test)]
#[path = "../../../plugins/org.key.metadata/tests/host.rs"]
mod org_key_metadata_host_tests;

/// org.key.notes over this host's real seams.
#[cfg(test)]
#[path = "../../../plugins/org.key.notes/tests/host.rs"]
mod org_key_notes_host_tests;

/// org.key.office over this host's real seams.
#[cfg(test)]
#[path = "../../../plugins/org.key.office/tests/host.rs"]
mod org_key_office_host_tests;

/// org.key.pdf over this host's real seams.
#[cfg(test)]
#[path = "../../../plugins/org.key.pdf/tests/host.rs"]
mod org_key_pdf_host_tests;

/// org.key.review over this host's real seams.
#[cfg(test)]
#[path = "../../../plugins/org.key.review/tests/host.rs"]
mod org_key_review_host_tests;

/// org.key.search over this host's real seams.
#[cfg(test)]
#[path = "../../../plugins/org.key.search/tests/host.rs"]
mod org_key_search_host_tests;

/// org.key.zotero over this host's real seams.
#[cfg(test)]
#[path = "../../../plugins/org.key.zotero/tests/host.rs"]
mod org_key_zotero_host_tests;
