//! Events and hooks, after Cordis's dispatch modes (cordis-primer.md) and DeepSeek Harness's
//! split between durable session events and live interception points (architecture.md
//! "Events").
//!
//! - **Durable events** are facts already committed to the store journal (`item.created`).
//!   They are delivered after commit, at least once, in journal order, with a cursor. A
//!   plugin declares filters so the kernel wakes it only for matching facts.
//! - **Hooks** run inside an operation, before it commits. `waterfall` hooks receive the
//!   value and a `next`; they may rewrite it or answer without calling `next`. `serial` hooks
//!   run in order and may veto. Hooks are permissioned, time-boxed and never sealed.
use crate::{When, scheduler::Class};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum HookMode {
    Waterfall,
    Serial,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HookRegistration {
    /// A hook id from the kernel's hook table, e.g. `share.prepare`.
    pub hook: String,
    /// Must equal the hook's own mode; stated so a manifest reader knows the contract.
    pub mode: HookMode,
    /// Higher runs first; ties run in install order. -100..=100.
    #[serde(default)]
    pub priority: i32,
    /// Evaluated against the hook payload's context keys; the plugin is not woken otherwise.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub when: Option<When>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EventSubscription {
    /// A durable event id, e.g. `item.created`. A trailing `.*` subscribes to a family.
    pub event: String,
    /// Evaluated by the kernel against the event's context keys before waking the plugin.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub when: Option<When>,
    /// The class the handler runs at. Event handlers are never interactive.
    #[serde(default = "background")]
    pub class: Class,
    /// Coalesce bursts: deliver at most one batch per this many milliseconds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub batch_ms: Option<u32>,
}

fn background() -> Class {
    Class::Background
}

/// A hook the kernel or a core plugin dispatches.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct HookDefinition {
    pub id: &'static str,
    pub mode: HookMode,
    /// The wall-clock budget per listener; a listener that overruns is skipped for this call
    /// and reported in the activity monitor.
    pub budget_ms: u32,
    /// Fail-closed hooks treat a listener error as a veto; fail-open hooks skip the listener.
    pub fail_closed: bool,
}

const fn hook(
    id: &'static str,
    mode: HookMode,
    budget_ms: u32,
    fail_closed: bool,
) -> HookDefinition {
    HookDefinition {
        id,
        mode,
        budget_ms,
        fail_closed,
    }
}

use HookMode::{Serial, Waterfall};

pub const HOOKS: &[HookDefinition] = &[
    // Any catalogue action: rewrite params, or answer instead (never on sealed seams' actions).
    hook("action.run", Waterfall, 50, false),
    hook("item.create", Waterfall, 50, false),
    hook("item.update", Waterfall, 50, false),
    hook("item.delete", Serial, 50, true),
    hook("import.parse", Waterfall, 500, false),
    hook("export.write", Waterfall, 500, false),
    hook("metadata.merge", Waterfall, 100, false),
    hook("cite.insert", Waterfall, 50, false),
    hook("search.rank", Waterfall, 30, false),
    hook("share.prepare", Waterfall, 200, false),
    hook("note.save", Waterfall, 50, false),
    hook("pdf.open", Serial, 100, false),
    hook("ai.request", Waterfall, 100, false),
];

pub fn hook_definition(id: &str) -> Option<&'static HookDefinition> {
    HOOKS.iter().find(|h| h.id == id)
}

/// Durable event families the journal produces. Plugin events are `<pluginId>.<name>`.
pub const EVENTS: &[&str] = &[
    "item.created",
    "item.updated",
    "item.deleted",
    "item.trashed",
    "file.attached",
    "file.detached",
    "note.saved",
    "annotation.changed",
    "collection.changed",
    "tag.changed",
    "database.changed",
    "reading.event",
    "import.finished",
    "history.changed",
    "plugin.installed",
    "plugin.enabled",
    "plugin.disabled",
    "workspace.opened",
    "workspace.closed",
];
