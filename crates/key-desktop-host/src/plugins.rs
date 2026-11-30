// Written by apps/key-office/tools/plugin-packages.mjs from the plugin packages' manifests
// (plugins/org.key.*/manifest.json, `runtime.kind: "rust"`). Do not edit; run the tool.
//
// The one registration entry for compiled-in plugin packages (docs/architecture/plugin-packages.md):
// the host starts each from this list (key_plugin::Plugins) and dispatches to it by command and
// action, so nothing else in the host names a package.

/// Every first-party Rust plugin package this host links.
pub fn first_party() -> Vec<key_plugin::NativePlugin> {
    vec![key_canvas::plugin(), key_feeds::plugin(), key_review::plugin()]
}

/// org.key.canvas over this host's real seams.
#[cfg(test)]
#[path = "../../../plugins/org.key.canvas/tests/host.rs"]
mod org_key_canvas_host_tests;

/// org.key.feeds over this host's real seams.
#[cfg(test)]
#[path = "../../../plugins/org.key.feeds/tests/host.rs"]
mod org_key_feeds_host_tests;

/// org.key.review over this host's real seams.
#[cfg(test)]
#[path = "../../../plugins/org.key.review/tests/host.rs"]
mod org_key_review_host_tests;
