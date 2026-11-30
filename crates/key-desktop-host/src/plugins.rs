// Written by apps/key-office/tools/plugin-packages.mjs from the plugin packages' manifests
// (plugins/org.key.*/manifest.json, `runtime.kind: "rust"`). Do not edit; run the tool.
//
// The one registration entry for compiled-in plugin packages (docs/architecture/plugin-packages.md):
// the host starts each from this list (key_plugin::Plugins) and dispatches to it by command and
// action, so nothing else in the host names a package.

/// Every first-party Rust plugin package this host links.
pub fn first_party() -> Vec<key_plugin::NativePlugin> {
    vec![key_feeds::plugin(), key_fill::plugin(), key_connectors::plugin()]
}

/// org.key.feeds over this host's real seams.
#[cfg(test)]
#[path = "../../../plugins/org.key.feeds/tests/host.rs"]
mod org_key_feeds_host_tests;

/// org.key.literature over this host's real seams.
#[cfg(test)]
#[path = "../../../plugins/org.key.literature/tests/host.rs"]
mod org_key_literature_host_tests;
