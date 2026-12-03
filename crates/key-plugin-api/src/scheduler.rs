//! What a plugin asks of the sealed `kernel.scheduler`. Scheduling is dynamic: shares rather
//! than hard caps, foreground first, idle capacity borrowed; plugins activate on demand and
//! unload when idle; a resident slot needs the user's grant (user decision, 2026-11-30). The
//! classes are key-store's `priority::Class`, which already orders the store's work.
use crate::When;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// key-store's priority classes (crates/key-store/src/priority.rs), best first.
#[derive(
    Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, JsonSchema,
)]
#[serde(rename_all = "lowercase")]
pub enum Class {
    Interactive,
    Foreground,
    Visible,
    Background,
    Idle,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SchedulerRequest {
    /// Relative weight among plugins with work in the same class, 1..=100 (default 10).
    /// A share is a floor under contention, not a cap: idle capacity is lent out.
    #[serde(default = "default_share")]
    pub share: u8,
    /// Unload after this many seconds without work (default 60). Ignored while resident.
    #[serde(default = "default_idle")]
    pub idle_unload_secs: u32,
    /// Ask for a resident slot; granted only by the user (`resident` permission).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resident: Option<Resident>,
    /// Soft memory expectation per instance; the monitor flags plugins far above it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub memory_mb: Option<u32>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub jobs: Vec<ScheduledJob>,
    /// First party only: how the desktop host schedules the host commands its crate answers
    /// (`key_plugin::register!`'s `commands`), so the host's tables need not name them.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub commands: Vec<CommandScheduling>,
}

/// One host command of a first-party package's crate, as the desktop host's scheduling sees it
/// (its priority table, the Electron bridge's slow lane and the ledger's booking) and the
/// kernel's notices after it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CommandScheduling {
    /// The command's exact name, or a prefix ending in `_` for the crate's commands of that
    /// family no entry names (as `register!`'s `commands`): an exact entry wins, then the
    /// longest prefix.
    pub command: String,
    /// The class it runs at unless its caller asks for another (default foreground).
    #[serde(default = "foreground")]
    pub class: Class,
    /// Waits on the network or runs long: never interactive, and bounded in flight by the bridge.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub slow: bool,
    /// Changes sources' details: open views of them refresh after it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub changes_sources: bool,
    /// Leaves the host's change generation as it is: it changes nothing views read, or it
    /// announces its own changes (`database-changed`). Commands without it count as writes.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub keeps_generation: bool,
    /// Answered at once, ahead of the queue (a cancel): the host dispatches it to the package
    /// as soon as it arrives, so the work it stops does not run on while it waits.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub immediate: bool,
    /// What the kernel tells windows and plugins once it succeeded, in order (key-kernel's
    /// `facts`). None: it changes nothing anyone follows.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub notices: Vec<CommandNotice>,
    /// It may replace a linked pair's shared file: open readers of that file follow.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub follow_shared_files: bool,
}

impl CommandScheduling {
    /// Whether this entry is a family prefix rather than one command.
    pub fn is_prefix(&self) -> bool {
        self.command.ends_with('_')
    }
    /// Whether this entry covers `command` (exactly, or as its prefix).
    pub fn covers(&self, command: &str) -> bool {
        if self.is_prefix() { command.starts_with(&self.command) } else { command == self.command }
    }
}

/// The entry that schedules `command` among `entries`: its exact entry, else the longest
/// prefix entry that covers it.
pub fn command_entry<'a, T>(entries: &'a [T], command: &str, facts: impl Fn(&T) -> &CommandScheduling) -> Option<&'a T> {
    entries.iter().find(|e| facts(e).command == command).or_else(|| {
        entries.iter().filter(|e| facts(e).is_prefix() && facts(e).covers(command)).max_by_key(|e| facts(e).command.len())
    })
}

/// One notice a command makes: a renderer channel windows listen on (the fact it records is
/// the kernel's name for that channel), with its payload.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CommandNotice {
    /// The channel (`review-changed`).
    pub channel: String,
    /// The payload's fields, each the first present, non-null value of its paths (`args.id`,
    /// `result.sourceId`, `args.snapshot.definition.0`, or `command` for the command's name),
    /// after `workspaceId`, which every payload carries; a field with no value is left out.
    /// Absent: a bare notice with no payload.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub payload: Option<NoticePayload>,
    /// Only when this holds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub when: Option<NoticeWhen>,
}

/// A notice's payload fields in order, each with the paths it takes its value from.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct NoticePayload(pub Vec<(String, Vec<String>)>);

impl Serialize for NoticePayload {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeMap;
        let mut map = serializer.serialize_map(Some(self.0.len()))?;
        for (field, paths) in &self.0 {
            map.serialize_entry(field, paths)?;
        }
        map.end()
    }
}

impl<'de> Deserialize<'de> for NoticePayload {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct Fields;
        impl<'de> serde::de::Visitor<'de> for Fields {
            type Value = NoticePayload;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("an object of payload fields, each a list of paths")
            }
            fn visit_map<A: serde::de::MapAccess<'de>>(self, mut map: A) -> Result<NoticePayload, A::Error> {
                let mut fields: Vec<(String, Vec<String>)> = Vec::new();
                while let Some((field, paths)) = map.next_entry::<String, Vec<String>>()? {
                    if fields.iter().any(|(f, _)| *f == field) {
                        return Err(serde::de::Error::custom(format!("payload field {field} is given twice")));
                    }
                    fields.push((field, paths));
                }
                Ok(NoticePayload(fields))
            }
        }
        deserializer.deserialize_map(Fields)
    }
}

impl JsonSchema for NoticePayload {
    fn schema_name() -> std::borrow::Cow<'static, str> {
        "NoticePayload".into()
    }
    fn inline_schema() -> bool {
        true
    }
    fn json_schema(generator: &mut schemars::SchemaGenerator) -> schemars::Schema {
        <std::collections::BTreeMap<String, Vec<String>>>::json_schema(generator)
    }
}

/// A notice's condition: the value at `path` (a `*` segment: any item of a list) is truthy as
/// JavaScript sees it, or, with `equals`, equals it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NoticeWhen {
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub equals: Option<serde_json::Value>,
}

fn foreground() -> Class {
    Class::Foreground
}

fn default_share() -> u8 {
    10
}
fn default_idle() -> u32 {
    60
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Resident {
    /// Shown in the grant sheet.
    pub reason: String,
}

/// The kernel wakes the plugin to run `action` on this cadence, at `class` or lower.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ScheduledJob {
    pub id: String,
    /// One of the plugin's own actions.
    pub action: String,
    /// Minimum seconds between runs; the kernel may delay (battery, load), never run early.
    pub every_secs: u32,
    #[serde(default = "idle")]
    pub class: Class,
    /// Extra conditions, e.g. `power.onBattery == false && network.online`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub when: Option<When>,
    /// How long a due job waits for the person to step away before it runs anyway.
    #[serde(default, skip_serializing_if = "JobGrace::is_default")]
    pub grace: JobGrace,
    /// Where it runs: in each running workspace (default), or once for the app (main-side
    /// actions that look after every workspace themselves).
    #[serde(default, skip_serializing_if = "JobScope::is_default")]
    pub scope: JobScope,
}

/// A due job's wait while the person is using the Mac.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum JobGrace {
    /// Half its period, at least a minute, at most six hours (four times as long on battery).
    #[default]
    Default,
    /// One period (four on battery), for a job that runs more often than once a minute and
    /// should keep near its pace.
    Period,
    /// None: it runs as soon as it is due, like a timer, whatever the person or the Mac is
    /// doing (only a pause the person sets holds it). For quick syncs that ran on timers.
    None,
}

impl JobGrace {
    fn is_default(&self) -> bool {
        *self == JobGrace::Default
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum JobScope {
    #[default]
    Workspace,
    App,
}

impl JobScope {
    fn is_default(&self) -> bool {
        *self == JobScope::Workspace
    }
}

fn idle() -> Class {
    Class::Idle
}
