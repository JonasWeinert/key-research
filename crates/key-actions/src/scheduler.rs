//! The sealed `kernel.scheduler` (plugins.md §2.9, §2.10): the activity monitor's rows and the
//! user's controls over a plugin's background work. Owned by the kernel; plugins may call the
//! read, never provide any of these. Granting a resident slot and raising limits ask first.
//! `plugin.uninstall` runs in the kernel too: the plugin lifecycle's last step; and
//! `plugin.install` its first (M2's sideloading, the person's act only).
use crate::desktop::{Definition, input, spec};
use serde_json::{Value, json};

input!(List, list, "scheduler_activity", {});
input!(Pause, pause, "scheduler_pause", { pub plugin: String, });
input!(Resume, resume, "scheduler_resume", { pub plugin: String, });
input!(Unload, unload, "scheduler_unload", { pub plugin: String, });
input!(LimitsSet, limits, "scheduler_limits", { pub plugin: String, pub call_ms: u32, pub memory_mb: u32, });
input!(JobRun, job_run, "scheduler_job_run", { pub job: String, });
input!(Uninstall, uninstall, "kernel_plugin_uninstall", { pub plugin: String, pub data: DataChoice, });
input!(Install, install, "kernel_plugin_install", { pub path: String, pub dry_run: Option<bool>, });
input!(ResidentSet, resident, "scheduler_resident", { pub plugin: String, pub granted: bool, pub budget: Option<Budget>, });

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[allow(dead_code)]
pub struct Budget {
    pub cpu_ms_per_hour: u64,
    pub memory_mb: u32,
    pub wakeups_per_hour: u32,
}

/// What an uninstall does with the plugin's data in each workspace.
#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DataChoice {
    Keep,
    ExportThenDelete,
    Delete,
}

fn plugin() -> Value {
    json!({"type":"string","pattern":"\\S","description":"The plugin id, for example org.key.feeds"})
}

fn row() -> Value {
    json!({"type":"object","properties":{
        "plugin":{"type":"string"},"name":{"type":"string"},"layer":{"type":"string"},
        "state":{"type":"string","enum":["active","idle","resident","paused","unloaded"]},
        "pausedBy":{"type":["string","null"]},"lastActivation":{"type":["object","null"]},"lastUsed":{"type":"integer"},"share":{"type":"integer"},
        "cpuMsMinute":{"type":"integer"},"cpuMsHour":{"type":"integer"},"cpuMsTotal":{"type":"integer"},"wallMsTotal":{"type":"integer"},
        "memoryBytes":{"type":"integer"},"peakMemoryBytes":{"type":"integer"},"netBytes":{"type":"integer"},"netBytesHour":{"type":"integer"},
        "tokens":{"type":"integer"},"tokensHour":{"type":"integer"},"wakeups":{"type":"integer"},"wakeupsHour":{"type":"integer"},"residentMs":{"type":"integer"},
        "calls":{"type":"integer"},"errors":{"type":"integer"},"overruns":{"type":"integer"},"queued":{"type":"integer"},"running":{"type":"integer"},"views":{"type":"integer"},
        "residentRequested":{"type":["string","null"]},"residentGrant":{"type":["object","null"]},
        "limits":{"type":"object"},"defaultLimits":{"type":"object"},"sandboxed":{"type":"boolean"},
        "jobs":{"type":"array","items":{"type":"object"}},"overBudget":{"type":["string","null"]}
    },"required":["plugin","name","layer","state","share","cpuMsMinute","cpuMsHour","memoryBytes","netBytes","tokens","wakeups","residentMs","limits","overBudget"]})
}

pub(crate) fn definitions() -> Vec<Definition> {
    let activity = json!({"type":"object","properties":{
        "now":{"type":"integer"},"signals":{"type":"object"},"borrowing":{"type":"boolean"},"pressure":{"type":"string","enum":["none","shed","critical"]},
        "summary":{"type":"string"},"slots":{"type":"integer"},"backgroundLimit":{"type":"integer"},"rows":{"type":"array","items":row()}
    },"required":["now","signals","borrowing","pressure","summary","rows"]});
    let budget = json!({"type":["object","null"],"properties":{"cpuMsPerHour":{"type":"integer","minimum":0},"memoryMb":{"type":"integer","minimum":1},"wakeupsPerHour":{"type":"integer","minimum":0}},"required":["cpuMsPerHour","memoryMb","wakeupsPerHour"],"additionalProperties":false});
    vec![
        Definition {
            spec: spec(
                "scheduler.activity.list",
                "List plugin activity",
                "The activity monitor's rows for an explicit workspace's host: each plugin's state, CPU over the last minute and hour, memory, network bytes, AI tokens, wake-ups, resident time, calls, limits and why it is over budget; with the Mac's idle, power, thermal and memory signals.",
                false,
                json!({}),
                &[],
                activity.clone(),
            ),
            command: "scheduler_activity",
            prepare: list,
        },
        Definition {
            spec: spec(
                "scheduler.plugin.pause",
                "Pause a plugin's background work",
                "Pause an explicit plugin's background and idle work and its scheduled jobs; running background work yields. What the user asks of the plugin still runs. Returns the activity.",
                true,
                json!({"plugin":plugin()}),
                &["plugin"],
                activity.clone(),
            ),
            command: "scheduler_pause",
            prepare: pause,
        },
        Definition {
            spec: spec(
                "scheduler.plugin.resume",
                "Resume a plugin's background work",
                "Resume an explicit plugin's paused background work and jobs. Returns the activity.",
                true,
                json!({"plugin":plugin()}),
                &["plugin"],
                activity.clone(),
            ),
            command: "scheduler_resume",
            prepare: resume,
        },
        Definition {
            spec: spec(
                "scheduler.plugin.unload",
                "Unload a plugin now",
                "Unload an explicit plugin that has no work queued or running; its state stays in its storage and it loads again when next used. Returns the activity.",
                true,
                json!({"plugin":plugin()}),
                &["plugin"],
                activity.clone(),
            ),
            command: "scheduler_unload",
            prepare: unload,
        },
        Definition {
            spec: spec(
                "scheduler.limits.set",
                "Raise a plugin's safety limits",
                "Set an explicit plugin's per-call time limit and per-instance memory limit. These are safety limits that stop runaways, not resource caps: they can be raised, or reset to Key's defaults (5000 ms, 32 MB), never set below them. Returns the activity.",
                true,
                json!({"plugin":plugin(),"callMs":{"type":"integer","minimum":5000},"memoryMb":{"type":"integer","minimum":32}}),
                &["plugin", "callMs", "memoryMb"],
                activity.clone(),
            ),
            command: "scheduler_limits",
            prepare: limits,
        },
        Definition {
            spec: spec(
                "scheduler.resident.set",
                "Grant or revoke a resident slot",
                "Grant an explicit plugin the resident slot it asked for in its manifest, with its own hourly CPU, memory and wake-up budget, or revoke it. A resident plugin stays loaded and is still paused under memory or thermal pressure. Returns the activity.",
                true,
                json!({"plugin":plugin(),"granted":{"type":"boolean"},"budget":budget}),
                &["plugin", "granted"],
                activity,
            ),
            command: "scheduler_resident",
            prepare: resident,
        },
        Definition {
            spec: spec(
                "scheduler.job.run",
                "Run one of your scheduled jobs now",
                "A plugin asks the scheduler to run one of its own manifest jobs (by its id) at the next tick, whatever its grace, for example when a window gets focus. Not while the job runs already or while the person paused the plugin. Only a plugin may ask, and only for its own jobs. Returns whether it was queued.",
                true,
                json!({"job":{"type":"string","pattern":"\\S"}}),
                &["job"],
                json!({"type":"object","properties":{"queued":{"type":"boolean"}},"required":["queued"]}),
            ),
            command: "scheduler_job_run",
            prepare: job_run,
        },
        Definition {
            spec: spec(
                "plugin.uninstall",
                "Uninstall a plugin",
                "Uninstall an explicit installed (third-party) plugin: the kernel turns it off with the plugins that need it, unloads it and forgets its package pin, settings, workspace grants, site grants, permissions and secrets. Its data in every workspace follows data: keep (dormant, still exported and synced, reattached on reinstall), exportThenDelete (a JSON file in the library's Plugin data folder, then deleted, undoably) or delete (undoable from history). Key's own plugins are switched off instead. Returns what was done.",
                true,
                json!({"plugin":plugin(),"data":{"type":"string","enum":["keep","exportThenDelete","delete"]}}),
                &["plugin", "data"],
                json!({"type":"object","properties":{
                    "plugin":{"type":"string"},"name":{"type":"string"},
                    "turnedOff":{"type":"array","items":{"type":"string"}},
                    "data":{"type":"object","properties":{"action":{"type":"string"},"params":{"type":"object"}}},
                    "workspaces":{"type":"array","items":{"type":"object","properties":{"workspaceId":{"type":"string"},"ok":{"type":"boolean"},"error":{"type":"string"}}}}
                },"required":["plugin","name","turnedOff","data"]}),
            ),
            command: "kernel_plugin_uninstall",
            prepare: uninstall,
        },
        Definition {
            spec: spec(
                "plugin.install",
                "Install a plugin",
                "Install a third-party plugin from the package folder the person chose (its manifest.json and built code): the kernel checks the manifest and the files, copies the package into Key and adds it turned off, so the person turns it on after reading what it asks for. With dryRun the package is only checked and its permissions, with their reasons, are returned. Only the person installs plugins, in Settings › Plugins; other callers are refused.",
                true,
                json!({"path":{"type":"string","pattern":"\\S","description":"The absolute path of the plugin's package folder"},"dryRun":{"type":["boolean","null"],"description":"Check and list what it asks for, without installing"}}),
                &["path"],
                json!({"type":"object","properties":{
                    "plugin":{"type":"string"},"name":{"type":"string"},"version":{"type":"string"},"publisher":{"type":"string"},"description":{"type":"string"},
                    "runtime":{"type":"string"},"permissions":{"type":"array","items":{"type":"object"}},
                    "consumes":{"type":"array","items":{"type":"string"}},"provides":{"type":"array","items":{"type":"string"}},
                    "installed":{"type":"boolean"},"root":{"type":"string"},"files":{"type":"integer"},"bytes":{"type":"integer"}
                },"required":["plugin","name","version","permissions","installed"]}),
            ),
            command: "kernel_plugin_install",
            prepare: install,
        },
    ]
}
