//! The manifest: everything the kernel needs to know about a plugin without running it.
//! Contributions, event filters and activation are declared here, so the kernel can show
//! menus, route actions and wake the plugin on demand (VS Code's contribution points and
//! activation events; Raycast's package manifest).
use crate::{
    Contributions, DataDeclaration, EventSubscription, HookRegistration, PermissionRequest,
    SchedulerRequest, SeamProvision, SeamUse,
};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub const MANIFEST_VERSION: u32 = 1;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Manifest {
    /// Always 1 for this sketch.
    pub manifest_version: u32,
    /// Reverse-DNS, lower case: `org.key.pdf`, `com.example.attach-email`. It is also the
    /// namespace of the plugin's actions, settings, context keys and data.
    #[schemars(regex(pattern = r"^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*){2,}$"))]
    pub id: String,
    pub name: String,
    /// Semver of the plugin itself.
    pub version: String,
    pub publisher: Publisher,
    pub description: String,
    /// SPDX expression.
    pub license: String,
    pub layer: Layer,
    /// Semver requirement on the plugin API, e.g. `^0.1`.
    pub key_api: String,
    pub runtime: Runtime,
    /// Other plugins this one needs, by id, with semver requirements. Prefer `consumes`:
    /// depend on a seam, not on whoever provides it today.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub dependencies: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub provides: Vec<SeamProvision>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub consumes: Vec<SeamUse>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub permissions: Vec<PermissionRequest>,
    #[serde(default)]
    pub contributes: Contributions,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub hooks: Vec<HookRegistration>,
    /// Durable events the plugin wants, with filters the kernel applies before waking it.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub events: Vec<EventSubscription>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data: Option<DataDeclaration>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scheduling: Option<SchedulerRequest>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub distribution: Option<Distribution>,
    /// First-party only: the actions, commands, source files and crates this plugin owns in
    /// Key's code today (B1 item 19). Every one is owned by exactly one first-party manifest;
    /// the layer lint reads `paths` and `crates` to place each file in its layer.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub owns: Option<Ownership>,
}

/// What a first-party manifest owns. Names are exact, or a prefix ending in `.*`
/// (`library.review.*`); paths are repository-relative globs (`*` within a segment, `**` across).
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Ownership {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub actions: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub commands: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub paths: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub crates: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Publisher {
    /// Reverse-DNS publisher id; `org.key` is first-party.
    pub id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
}

/// Kernel and shell are not plugins: they are always on. Everything here can be switched off.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum Layer {
    /// First-party, replaceable through its seams (PDF, citations, databases, …).
    Core,
    /// First-party features built on core seams (library, RSS, review, key-agent, …).
    App,
    /// Anything a user installs.
    User,
    /// The always-on kernel (`org.key.kernel`). Not a plugin: it has a manifest so ownership
    /// and the layer lint cover it, and it cannot be switched off.
    Kernel,
    /// The always-on shell (`org.key.shell`): frames, contribution points, the component kit.
    Shell,
}

/// How the plugin's code runs. Declarative plugins (themes, CSL styles, keymaps) run nothing.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Runtime {
    /// Data only.
    Declarative,
    /// First-party code compiled into Key; registers through the kernel at start. Never
    /// loaded from a package.
    Rust {
        /// The crate that registers it, e.g. `key-pdf-core`.
        #[serde(rename = "crate")]
        crate_name: String,
    },
    /// A WebAssembly component targeting one of Key's WIT worlds.
    Wasm {
        component: String,
        /// `key:plugin/extractor@0.1.0`, `key:plugin/plugin@0.1.0`, …
        world: String,
    },
    /// An ES module run in a sandboxed worker; may render UI through the React kit.
    JsWorker { entry: String },
}

/// Directory and update metadata. Public submission, review and signing are parked; the
/// fields exist so packages built now carry what a future directory needs.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Distribution {
    /// Lowest Key version the package runs on (semver).
    pub min_key_version: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub homepage: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repository: Option<String>,
    /// Package-relative path to a 128px PNG.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub categories: Vec<String>,
    pub channel: Channel,
    /// Filled by the packer: SHA-256 over the canonical package contents (key-extension-package).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub content_digest: Option<String>,
    /// Filled by the signer; verified by the sealed `kernel.updates` seam. Parked.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub signature: Option<Signature>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum Channel {
    /// Loaded from a folder by a user who turned on developer mode.
    Development,
    /// Installed from a file the user chose.
    Sideloaded,
    /// From the Key directory (parked).
    Directory,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Signature {
    pub algorithm: String,
    pub key_id: String,
    pub value: String,
}
