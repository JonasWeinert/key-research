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

/// Review commands that only read: everything else changes a review and tells its tabs.
const REVIEW_READS: &[&str] = &[
    "review_list", "review_get", "review_conflicts", "review_history", "review_prisma", "review_analysis_input", "review_analysis_poll",
    "review_analysis_result", "review_runtime_detect", "review_grade", "review_rob_tools", "review_rob_tool", "review_rob_assessments",
    "review_rob_report", "review_output_render", "review_output_refresh", "review_output_snippet",
];
/// Library writes a review linked to a source must hear of (its file, a merge, the trash).
const LIBRARY_FILE_WRITES: &[&str] =
    &["store_attach_file", "store_full_text_add", "store_full_text_capture", "store_full_text_primary", "store_full_text_remove", "store_trash", "store_restore", "store_merge_sources", "store_merge_exact", "store_delete"];
/// Review commands that may change the library too: included records become sources, a
/// risk-of-bias tool's or a methods paper's reference is added for its citation token.
const REVIEW_LIBRARY_WRITES: &[&str] = &["review_extraction_include", "review_rob_setup", "review_output_render", "review_output_insert", "review_output_snippet"];
const ATTRIBUTE_WRITES: &[&str] = &["workspace_save_attribute", "workspace_delete_attribute", "workspace_rename_attribute"];
const LIBRARY_WRITES: &[&str] = &[
    "workspace_save_record", "store_database_create", "workspace_save_entry", "workspace_set_project_membership", "store_tag_apply", "store_tag_apply_many", "store_tag_restore",
    // Journaled too: ⌘Z can bring these back.
    "store_collection_create", "store_collection_update", "store_collection_reorder", "store_collection_delete", "store_note_delete",
    // The operations journal, merges and metadata updates (the host's hygiene.rs).
    "store_undo", "store_redo", "store_edit", "store_merge_sources", "store_merge_exact", "store_apply_metadata",
];
const METADATA_WRITES: &[&str] = &["store_update", "store_edit", "store_apply_metadata", "store_undo", "store_redo"];
const NOTE_WRITES: &[&str] = &["store_note_save", "store_note_meta", "store_note_delete"];
/// Backlinks are rewritten by these saves, and titles they show change with renames.
const LINK_WRITES: &[&str] = &[
    "store_note_save", "store_note_delete", "store_canvas_save", "store_canvas_create", "store_canvas_delete", "store_update", "store_edit", "store_delete", "store_undo", "store_redo",
    "store_merge_sources", "store_merge_exact", "library_apply_annotations", "library_save_annotations",
];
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

fn get<'a>(v: &'a Value, path: &[&str]) -> Option<&'a Value> {
    path.iter().try_fold(v, |v, k| v.get(*k))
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

/// The notices of a host command that succeeded in `workspace`, in delivery order.
pub fn command_notices(command: &str, args: &Value, result: &Value, workspace: &str) -> CommandNotices {
    let mut out = CommandNotices::default();
    let ws = Value::String(workspace.into());
    let w = Some(&ws);
    let mut emit = |channel: &str, payload: Value| out.notices.push(channel_notice(channel, Some(workspace), payload));
    let undo = command == "store_undo" || command == "store_redo";
    let is = |list: &[&str]| list.contains(&command);
    // A review changed: its open tabs (this window or another) read it again.
    if command.starts_with("review_") && !is(REVIEW_READS) {
        let review = first([args.get("reviewId"), args.get("id"), result.get("reviewId")]);
        emit("review-changed", payload(&[("workspaceId", w), ("reviewId", review)]));
    }
    // Screening and judgements as facts other plugins and automations can follow.
    let review = || first([args.get("reviewId")]);
    let fact = |extra: &[(&str, Option<&Value>)]| {
        let mut base = vec![("workspaceId", w), ("reviewId", review()), ("rowId", args.get("rowId")), ("person", args.get("person"))];
        base.extend_from_slice(extra);
        payload(&base)
    };
    match command {
        "review_decide" => {
            emit("review-decided", fact(&[("phase", args.get("phase")), ("decision", args.get("decision")), ("state", result.get("state")), ("stage", result.get("stage"))]));
            if result.get("state").and_then(Value::as_str) == Some("conflict") {
                emit("review-conflict", fact(&[("phase", args.get("phase"))]));
            }
        }
        "review_resolve" => emit("review-resolved", fact(&[("phase", args.get("phase")), ("decision", args.get("decision")), ("stage", result.get("stage"))])),
        "review_rob_judge" => emit("review-judged", fact(&[("toolId", args.get("toolId")), ("domain", args.get("domain")), ("level", args.get("level"))])),
        _ => {}
    }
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
    if is(REVIEW_LIBRARY_WRITES) {
        emit("library-changed", Value::Null);
    }
    if is(ATTRIBUTE_WRITES) {
        let new_name = if command == "workspace_rename_attribute" { args.get("newName") } else { None };
        emit("property-definitions-changed", payload(&[("workspaceId", w), ("name", args.get("name")), ("newName", new_name)]));
    }
    if is(LIBRARY_WRITES) {
        emit("library-changed", Value::Null);
    }
    // Tags turned into a property define (or undefine) it.
    if (command == "store_tag_apply" && truthy(get(args, &["operation", "property"]))) || (command == "store_tag_restore" && truthy(get(args, &["snapshot", "definition"]))) {
        let name = first([get(args, &["operation", "property", "name"]), get(args, &["snapshot", "definition"]).and_then(|d| d.get(0))]);
        emit("property-definitions-changed", payload(&[("workspaceId", w), ("name", name)]));
    }
    // Several operations at once, or an undo that may take a definition back.
    let some_property = args.get("operations").and_then(Value::as_array).is_some_and(|ops| ops.iter().any(|o| truthy(o.get("property"))));
    if (command == "store_tag_apply_many" && some_property) || undo {
        emit("property-definitions-changed", payload(&[("workspaceId", w)]));
    }
    // Every view showing a note or a PDF's highlights stays in step with edits made elsewhere.
    if is(NOTE_WRITES) {
        let note = first([result.get("id"), args.get("id")]);
        let source = first([result.get("sourceId"), args.get("sourceId")]);
        emit("note-changed", payload(&[("workspaceId", w), ("noteId", note), ("sourceId", source)]));
    }
    if is(LINK_WRITES) {
        let c = Value::String(command.into());
        emit("links-changed", payload(&[("workspaceId", w), ("command", Some(&c))]));
    }
    if is(ANNOTATION_WRITES) {
        emit("annotations-changed", payload(&[("workspaceId", w)]));
    }
    // Facts with no renderer channel of their own.
    if undo {
        out.notices.push(fact_only("history.changed", workspace, json!({"workspaceId": workspace, "direction": if command == "store_undo" { "undo" } else { "redo" }})));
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
            (Some(id), Some(revision)) => vec![channel_notice("database-changed", Some(workspace), json!({"workspaceId": workspace, "databaseId": id, "revision": revision}))],
            _ => Vec::new(),
        },
        // Background lookups filled sources in: open views refresh (the host throttles it).
        "library-changed" => vec![channel_notice("library-sources-changed", Some(workspace), json!({"workspaceId": workspace}))],
        other => vec![Notice { name: other.into(), workspace_id: Some(workspace.into()), renderer: None, payload: Value::Null, change: Some(other.into()) }],
    }
}
