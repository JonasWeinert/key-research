//! Command states: `enabled`/`reason` from each DeckCraft spec's `enabled` (the registry every
//! front end shares), `checked` and `value` from the state the egui ribbon reads (`format.state`,
//! the current slide, the view, the painters).

use std::collections::BTreeMap;

use deckcraft_engine::{Session, Target};
use serde_json::{Value, json};

use crate::protocol::{CommandState, FormatState};

/// Commands the host runs itself through `cmd.run`.
pub const HOST_COMMANDS: &[&str] = &["picture.cropMode", "slide.setTitle", "tool.select", "view.prefs"];

/// What the host keeps beside the session that commands' states depend on.
#[derive(Clone, Copy, Default)]
pub struct HostView {
    /// Crop mode is on.
    pub crop: bool,
    /// The comment Previous / Next Comment last went to (`(slide, index)`).
    pub comment_at: Option<(usize, usize)>,
    /// Check Spelling as You Type (`proof.check`).
    pub proof_on: bool,
    /// The command whose pointer mode is on ([`crate::modes`]).
    pub mode: Option<&'static str>,
}

/// The comment Previous / Next Comment step from: the one they last went to while its slide is
/// still the current one and it is still there.
pub fn comment_focus(s: &Session, at: Option<(usize, usize)>) -> Option<(usize, usize)> {
    let st = s.active()?;
    let (slide, index) = at?;
    (st.selection.target == Target::Slides && st.selection.slide == slide && st.doc.slides.get(slide).is_some_and(|sl| index < sl.comments.len()))
        .then_some((slide, index))
}

/// Previous / Next Comment from the comment they last went to: whether there is one to go to.
fn comment_step(s: &Session, (slide, index): (usize, usize), forward: bool) -> Option<String> {
    let st = s.active()?;
    let found = st.doc.slides.iter().enumerate().any(|(i, sl)| {
        if forward {
            (i == slide && index + 1 < sl.comments.len()) || (i > slide && !sl.comments.is_empty())
        } else {
            (i == slide && index > 0) || (i < slide && !sl.comments.is_empty())
        }
    });
    (!found).then(|| if forward { deckcraft_engine::cmd::NO_NEXT_COMMENT } else { deckcraft_engine::cmd::NO_PREVIOUS_COMMENT }.to_string())
}

/// What Key does itself: each tab is one presentation, opened, saved and recovered by Key.
pub const KEY_OWNS_FILES: &str = "Key opens, saves and recovers presentations itself";

/// Engine commands Key doesn't offer in a tab (they'd open, close or switch the session's document).
pub fn declined(id: &str) -> bool {
    matches!(
        id,
        "file.new"
            | "file.open"
            | "file.openBytes"
            | "file.adopt"
            | "file.close"
            | "file.revert"
            | "window.next"
            | "file.recovery.save"
            | "file.recovery.list"
            | "file.recovery.open"
            | "file.recovery.discard"
    )
}

fn derived(s: &Session, f: &FormatState, v: HostView) -> Vec<(&'static str, Option<bool>, Option<Value>)> {
    let Some(st) = s.active() else { return vec![] };
    let align = f.align.as_deref();
    let list = f.list.as_ref().map(|l| l.kind.as_str());
    let slide = st.current_slide();
    let target = st.selection.target;
    let first = st.selection.shapes.first().and_then(|id| st.shape(*id));
    let on = |b: Option<bool>| Some(b.unwrap_or(false));
    vec![
        ("format.bold", on(f.bold), None),
        ("format.italic", on(f.italic), None),
        ("format.underline", Some(f.underline.as_deref().is_some_and(|u| u != "none")), None),
        ("format.strikethrough", on(f.strike), None),
        ("format.superscript", on(f.superscript), None),
        ("format.subscript", on(f.subscript), None),
        ("format.alignLeft", Some(align == Some("left")), None),
        ("format.alignCenter", Some(align == Some("center")), None),
        ("format.alignRight", Some(align == Some("right")), None),
        ("format.justify", Some(align == Some("justify")), None),
        ("format.bullets", Some(list == Some("bullet")), None),
        ("format.numbering", Some(list == Some("number")), None),
        ("format.font", None, f.font.clone().map(Value::from)),
        ("format.size", None, f.size.map(Value::from)),
        ("format.painter", Some(s.painter.is_some()), None),
        ("animation.painter", Some(s.anim_painter.is_some()), None),
        ("slide.hide", Some(slide.is_some_and(|sl| sl.hidden)), None),
        ("slide.layout", None, slide.and_then(|sl| st.doc.masters.iter().find_map(|m| m.layout(sl.layout)).map(|l| json!(l.name)))),
        ("view.slideMaster", Some(matches!(target, Target::Master { .. } | Target::Layout { .. })), None),
        ("view.handoutMaster", Some(target == Target::Handout), None),
        ("view.notesMaster", Some(target == Target::NotesMaster), None),
        ("shape.lock", Some(first.is_some_and(|sh| sh.locked)), None),
        ("shape.editPoints", Some(first.is_some_and(|sh| s.tool.editing_points(st) == Some(sh.id))), None),
        ("design.hideBackgroundGraphics", Some(slide.is_some_and(|sl| !sl.show_master_shapes)), None),
        ("picture.cropMode", Some(v.crop), None),
        ("proof.check", Some(v.proof_on), None),
        ("picture.transparentColor", Some(v.mode == Some("picture.transparentColor")), None),
        ("table.drawLine", Some(v.mode == Some("table.drawLine")), None),
        ("table.eraseLine", Some(v.mode == Some("table.eraseLine")), None),
        ("tool.select", None, Some(serde_json::to_value(&s.tool.kind).unwrap_or(Value::Null))),
    ]
}

fn host_state(s: &Session, id: &str) -> Option<CommandState> {
    if id == "proof.check" {
        return Some(CommandState { enabled: s.active().is_some(), ..Default::default() });
    }
    if !HOST_COMMANDS.contains(&id) {
        return None;
    }
    let reason = match id {
        "picture.cropMode" => crate::crop::CropMode::start(s).err(),
        "slide.setTitle" => s.active().filter(|d| !d.doc.slides.is_empty()).is_none().then(|| "no slides".to_string()),
        _ => None,
    };
    Some(CommandState { enabled: reason.is_none(), reason, ..Default::default() })
}

fn engine_state(s: &Session, id: &str, v: HostView) -> Option<CommandState> {
    let spec = deckcraft_engine::find_command(id)?;
    if declined(id) {
        return Some(CommandState { enabled: false, reason: Some(KEY_OWNS_FILES.into()), ..Default::default() });
    }
    // The ribbon's Previous / Next step from the comment they last went to (`cmd.run` passes it).
    if let ("comment.next" | "comment.prev", Some(at)) = (id, comment_focus(s, v.comment_at)) {
        let reason = comment_step(s, at, id == "comment.next");
        return Some(CommandState { enabled: reason.is_none(), reason, ..Default::default() });
    }
    let reason = (spec.enabled)(s).err();
    Some(CommandState { enabled: reason.is_none(), reason, ..Default::default() })
}

/// Every command's state now (engine and host commands).
pub fn all(s: &Session, f: &FormatState, v: HostView) -> BTreeMap<String, CommandState> {
    let mut out: BTreeMap<String, CommandState> = deckcraft_engine::command_specs()
        .iter()
        .filter_map(|spec| engine_state(s, spec.id, v).map(|st| (spec.id.to_string(), st)))
        .chain(HOST_COMMANDS.iter().chain(&["proof.check"]).filter_map(|id| host_state(s, id).map(|st| (id.to_string(), st))))
        .collect();
    for (id, checked, value) in derived(s, f, v) {
        if let Some(st) = out.get_mut(id) {
            st.checked = checked;
            st.value = value;
        }
    }
    out
}

/// States for these ids (unknown ids come back disabled; `ui.*` ones, the UI's own, enabled).
pub fn some(s: &Session, f: &FormatState, v: HostView, ids: &[String]) -> BTreeMap<String, CommandState> {
    let derived = derived(s, f, v);
    ids.iter()
        .map(|id| {
            let mut st =
                engine_state(s, id, v).or_else(|| host_state(s, id)).unwrap_or(CommandState { enabled: id.starts_with("ui."), ..Default::default() });
            if let Some((_, checked, value)) = derived.iter().find(|(k, _, _)| *k == id) {
                st.checked = *checked;
                st.value = value.clone();
            }
            (id.clone(), st)
        })
        .collect()
}
