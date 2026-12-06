//! Which facts a committed host command or a host event makes (formerly main's
//! `actions-events.ts` and the host-event branch of `index.ts`).
//!
//! Each notice is a fact for the journal plus how main delivers it today: the renderer channel
//! and payload its windows listen to, and the change name app plugins (B2's `/v1/events`
//! stream) hear when the payload names a workspace. Order is the order main delivers them.
use serde::Serialize;
use serde_json::{Map, Value, json};

/// One notice: a fact, and how main delivers it.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Notice {
    /// The fact's name in the journal (`library.changed`).
    pub name: String,
    /// The workspace the fact is about (always set for a command's facts).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub workspace_id: Option<String>,
    /// The renderer channel windows listen on (`library-changed`), if any.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub renderer: Option<String>,
    /// What the renderer receives (absent for a bare notification).
    #[serde(skip_serializing_if = "Value::is_null")]
    pub payload: Value,
    /// The change name app plugins hear (B2's SSE `change`), when the payload is scoped.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub change: Option<String>,
}

/// What a command's completion makes.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandNotices {
    pub notices: Vec<Notice>,
    /// Open readers of a linked pair's shared file follow (main's `followSharedFiles`).
    pub follow_shared_files: bool,
}

/// Renderer channels and the facts they carry.
pub const CHANNELS: &[(&str, &str)] = &[
    ("review-changed", "review.changed"),
    // org.key.review's own facts: screening decisions, conflicts, resolutions and judgements.
    ("review-decided", "org.key.review.decided"),
    ("review-conflict", "org.key.review.conflict"),
    ("review-resolved", "org.key.review.resolved"),
    ("review-judged", "org.key.review.judged"),
    // An analysis run finished (Key's engine, R or Python): `{reviewId, analysisId, runner, ok}`.
    ("review-analysis-finished", "org.key.review.analysisFinished"),
    ("library-changed", "library.changed"),
    ("library-sources-changed", "library.sources.changed"),
    ("source-metadata-changed", "source.metadataChanged"),
    ("property-definitions-changed", "property.definitionsChanged"),
    ("note-changed", "note.changed"),
    ("links-changed", "links.changed"),
    ("annotations-changed", "annotation.changed"),
    ("database-changed", "database.changed"),
];

pub fn fact_of_channel(channel: &str) -> Option<&'static str> {
    CHANNELS.iter().find(|(c, _)| *c == channel).map(|(_, f)| *f)
}

// The kernel's own commands' notices. A package's commands declare theirs in its manifest
// (`scheduling.commands[].notices`, read below); none of these lists names one (a test checks
// them against the packages' `register!` lists).

/// Library writes a review linked to a source must hear of (its file, the trash).
const LIBRARY_FILE_WRITES: &[&str] = &["store_attach_file", "store_full_text_add", "store_full_text_capture", "store_full_text_primary", "store_full_text_remove", "store_restore"];
const LIBRARY_WRITES: &[&str] = &[
    "workspace_save_record", "workspace_set_project_membership",
    // The operations journal.
    "store_undo", "store_redo", "store_undo_entry", "store_undo_actor", "store_history_revert", "store_history_rollback",
];
const METADATA_WRITES: &[&str] = &["store_undo", "store_redo", "store_undo_entry", "store_undo_actor", "store_history_revert", "store_history_rollback"];
/// Backlinks are rewritten by these saves, and titles they show change with renames.
const LINK_WRITES: &[&str] = &["store_undo", "store_redo", "store_undo_entry", "store_undo_actor", "store_history_revert", "store_history_rollback", "library_apply_annotations", "library_save_annotations"];
const ANNOTATION_WRITES: &[&str] = &["library_apply_annotations", "library_save_annotations", "library_import_annotations"];

/// JavaScript truthiness, as the notifications were written.
fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// `a ?? b ?? …`: the first present, non-null value.
fn first<'a>(values: impl IntoIterator<Item = Option<&'a Value>>) -> Option<&'a Value> {
    values.into_iter().flatten().find(|v| !v.is_null())
}

/// A payload object without absent fields (the renderer saw `undefined` for them).
fn payload(fields: &[(&str, Option<&Value>)]) -> Value {
    let mut map = Map::new();
    for (k, v) in fields {
        if let Some(v) = v.filter(|v| !v.is_null()) {
            map.insert((*k).into(), v.clone());
        }
    }
    Value::Object(map)
}

/// A notice on a renderer channel, scoped (app plugins hear it) when its payload names a
/// workspace, exactly as main's `emit` decided.
pub fn channel_notice(channel: &str, workspace: Option<&str>, payload: Value) -> Notice {
    let scoped = payload.get("workspaceId").and_then(Value::as_str).map(str::to_string);
    Notice {
        name: fact_of_channel(channel).map_or_else(|| channel.replace('-', "."), str::to_string),
        workspace_id: scoped.clone().or(workspace.map(Into::into)),
        renderer: Some(channel.into()),
        payload,
        change: scoped.map(|_| channel.into()),
    }
}

/// A fact with no renderer channel (journal and subscribers only).
fn fact_only(name: &str, workspace: &str, data: Value) -> Notice {
    Notice { name: name.into(), workspace_id: Some(workspace.into()), renderer: None, payload: data, change: None }
}

/// The values at a manifest path (`args.a.0.b`, `result.x`, `command`); a `*` segment takes
/// every item of a list.
fn at<'a>(path: &str, command: &'a Value, args: &'a Value, result: &'a Value) -> Vec<&'a Value> {
    let mut segments = path.split('.');
    let root = match segments.next() {
        Some("command") => command,
        Some("args") => args,
        Some("result") => result,
        _ => return Vec::new(),
    };
    segments.fold(vec![root], |values, segment| {
        values
            .into_iter()
            .flat_map(|v| match (segment, v) {
                ("*", Value::Array(items)) => items.iter().collect::<Vec<_>>(),
                (s, Value::Array(items)) => s.parse::<usize>().ok().and_then(|i| items.get(i)).into_iter().collect(),
                (s, Value::Object(map)) => map.get(s).into_iter().collect(),
                _ => Vec::new(),
            })
            .collect()
    })
}

/// A package command's notices, as its manifest declares them (`scheduling.commands`).
fn package_notices(command: &str, facts: &key_plugin_api::CommandScheduling, args: &Value, result: &Value, workspace: &str) -> CommandNotices {
    let name = Value::String(command.into());
    let ws = Value::String(workspace.into());
    let mut out = CommandNotices { notices: Vec::new(), follow_shared_files: facts.follow_shared_files };
    for notice in &facts.notices {
        if let Some(when) = &notice.when {
            let values = at(&when.path, &name, args, result);
            let holds = match &when.equals {
                Some(expected) => values.iter().any(|v| *v == expected),
                None => values.into_iter().any(|v| truthy(Some(v))),
            };
            if !holds {
                continue;
            }
        }
        let body = match &notice.payload {
            None => Value::Null,
            Some(fields) => {
                let values: Vec<(&str, Option<&Value>)> = std::iter::once(("workspaceId", Some(&ws)))
                    .chain(fields.0.iter().map(|(field, paths)| (field.as_str(), first(paths.iter().map(|p| at(p, &name, args, result).into_iter().next())))))
                    .collect();
                payload(&values)
            }
        };
        out.notices.push(channel_notice(&notice.channel, Some(workspace), body));
    }
    out
}

/// The notices of a host command that succeeded in `workspace`, in delivery order: a
/// package's command's from its manifest, the kernel's own from the lists above.
pub fn command_notices(command: &str, args: &Value, result: &Value, workspace: &str) -> CommandNotices {
    if let Some((_, facts)) = key_scheduler::first_party::command(command) {
        return package_notices(command, facts, args, result, workspace);
    }
    let mut out = CommandNotices::default();
    let ws = Value::String(workspace.into());
    let w = Some(&ws);
    let mut emit = |channel: &str, payload: Value| out.notices.push(channel_notice(channel, Some(workspace), payload));
    let undo = matches!(command, "store_undo" | "store_redo" | "store_undo_entry" | "store_undo_actor" | "store_history_revert" | "store_history_rollback");
    let is = |list: &[&str]| list.contains(&command);
    // Linked records share their full text with the library: its views follow.
    if is(LIBRARY_FILE_WRITES) {
        emit("library-changed", Value::Null);
    }
    // Files added as sources (library.import.files, the Add sheet and drops): every view follows.
    if command == "store_import_files" {
        emit("library-changed", Value::Null);
    }
    // The library's undo may take back a link change made on a source's page: reviews follow.
    if undo {
        emit("review-changed", payload(&[("workspaceId", w)]));
    }
    // A source's details edited: open reviews with records linked to it compare again.
    if is(METADATA_WRITES) {
        emit("source-metadata-changed", payload(&[("workspaceId", w)]));
    }
    // A linked pair's shared file replaced: open readers of it follow.
    let follow = is(LIBRARY_FILE_WRITES) || undo;
    if is(LIBRARY_WRITES) {
        emit("library-changed", Value::Null);
    }
    // An undo may take a property definition back.
    if undo {
        emit("property-definitions-changed", payload(&[("workspaceId", w)]));
    }
    // Every view showing a PDF's highlights stays in step with edits made elsewhere.
    if is(LINK_WRITES) {
        let c = Value::String(command.into());
        emit("links-changed", payload(&[("workspaceId", w), ("command", Some(&c))]));
    }
    if is(ANNOTATION_WRITES) {
        emit("annotations-changed", payload(&[("workspaceId", w)]));
    }
    // Facts with no renderer channel of their own.
    if undo {
        out.notices.push(fact_only("history.changed", workspace, json!({"workspaceId": workspace, "direction": if command == "store_redo" { "redo" } else { "undo" }})));
    }
    if command == "store_import_files" {
        out.notices.push(fact_only("library.source.added", workspace, json!({"workspaceId": workspace})));
    }
    out.follow_shared_files = follow;
    out
}

/// The notices of a desktop host's own event (background lookups, database commits).
/// Facts are those named in `CHANNELS`; anything else is a live change app plugins hear.
pub fn host_notices(workspace: &str, name: &str, result: &Value) -> Vec<Notice> {
    match name {
        "database-changed" => match (result.get("databaseId").and_then(Value::as_str), result.get("revision").filter(|r| r.is_number())) {
            (Some(id), Some(revision)) => {
                let mut body = json!({"workspaceId": workspace, "databaseId": id, "revision": revision});
                // The rows and columns it changed (automations' row triggers), when the host said.
                for key in ["rowIds", "createdRowIds", "deletedRowIds", "columns"] {
                    if let Some(list) = result.get(key).filter(|v| v.is_array()) {
                        body[key] = list.clone();
                    }
                }
                vec![channel_notice("database-changed", Some(workspace), body)]
            }
            _ => Vec::new(),
        },
        // Background lookups filled sources in: open views refresh (the host throttles it).
        "library-changed" => vec![channel_notice("library-sources-changed", Some(workspace), json!({"workspaceId": workspace}))],
        // The host's store committed item changes (crates/key-desktop-host/src/item_facts.rs):
        // journaled facts only, by the names key-plugin-api declares.
        "item-facts" => result
            .get("facts")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|f| {
                let name = f.get("name").and_then(Value::as_str).filter(|n| key_plugin_api::EVENTS.contains(n))?;
                let mut data = f.get("data").cloned().filter(Value::is_object).unwrap_or_else(|| json!({}));
                data["workspaceId"] = json!(workspace);
                Some(fact_only(name, workspace, data))
            })
            .collect(),
        // A package's own fact made in the background (a finished analysis run).
        channel if fact_of_channel(channel).is_some() && channel.starts_with("review-") => {
            let mut body = Map::new();
            body.insert("workspaceId".into(), json!(workspace));
            if let Some(data) = result.as_object() {
                body.extend(data.clone());
            }
            vec![channel_notice(channel, Some(workspace), Value::Object(body))]
        }
        other => vec![Notice { name: other.into(), workspace_id: Some(workspace.into()), renderer: None, payload: Value::Null, change: Some(other.into()) }],
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Each package crate's `register!` commands (exact names, or prefixes ending in `_`).
    fn registered() -> Vec<(String, Vec<String>)> {
        let plugins = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../plugins");
        let mut out = Vec::new();
        for package in std::fs::read_dir(&plugins).unwrap().filter_map(|e| e.ok()) {
            let Ok(crates) = std::fs::read_dir(package.path().join("crates")) else { continue };
            for krate in crates.filter_map(|e| e.ok()) {
                for file in ["lib.rs", "plugin.rs"] {
                    let Ok(text) = std::fs::read_to_string(krate.path().join("src").join(file)) else { continue };
                    let Some(block) = text.split("key_plugin::register!").nth(1) else { continue };
                    let Some(list) = block.split("commands:").nth(1).and_then(|l| l.split(']').next()) else { continue };
                    let names = list.lines().map(|l| l.split("//").next().unwrap_or("")).flat_map(|l| l.split('"').skip(1).step_by(2).map(String::from).collect::<Vec<_>>()).collect();
                    out.push((package.file_name().to_string_lossy().into_owned(), names));
                }
            }
        }
        out
    }

    #[test]
    fn the_kernel_names_none_of_the_packages_commands() {
        let packages = registered();
        assert!(packages.iter().any(|(p, c)| p == "org.key.review" && c.iter().any(|c| c == "review_")), "{packages:?}");
        let answers = |command: &str| packages.iter().find(|(_, list)| list.iter().any(|c| if c.ends_with('_') { command.starts_with(c.as_str()) } else { command == c })).map(|(p, _)| p.clone());
        for list in [LIBRARY_FILE_WRITES, LIBRARY_WRITES, METADATA_WRITES, LINK_WRITES, ANNOTATION_WRITES] {
            for command in list {
                assert_eq!(answers(command), None, "{command}: its package's manifest declares its notices");
            }
        }
        // Every package entry with notices is one its own crate answers.
        for (plugin, facts) in key_scheduler::first_party::commands().iter().filter(|(_, f)| !f.notices.is_empty() || f.follow_shared_files) {
            assert_eq!(answers(&facts.command).as_deref(), Some(plugin.as_str()), "{}", facts.command);
        }
    }

    #[test]
    fn manifest_paths_read_arguments_results_and_lists() {
        let (name, args, result) = (json!("c"), json!({"a": [{"p": 0}, {"p": "x"}], "s": {"d": ["D"]}}), json!({"id": 1}));
        assert_eq!(at("args.a.*.p", &name, &args, &result), [&json!(0), &json!("x")]);
        assert_eq!(at("args.s.d.0", &name, &args, &result), [&json!("D")]);
        assert_eq!(at("result.id", &name, &args, &result), [&json!(1)]);
        assert_eq!(at("command", &name, &args, &result), [&json!("c")]);
        assert!(at("args.missing.x", &name, &args, &result).is_empty() && at("env.HOME", &name, &args, &result).is_empty());
    }
}
