//! Presenting (`show.*`): DeckCraft's slide show state machine (`deckcraft_anim::ShowState`:
//! click steps, the show's slide order, hidden slides, custom shows, going back) and its frames,
//! drawn as the show draws them: no placeholder prompts or editing chrome, each shape as its
//! animations have it at a time into the step, transitions composited from the slide left and
//! the slide entered. Key's show and presenter windows step through it and play the frames; the
//! show logic stays here.
//!
//! The UI's clock drives it: after `next` answers `playStep` it asks for frames at `t` seconds
//! into the step until `stepMs`, then sends `show.stepDone` (which may start the next automatic
//! step); after `slide` it plays the transition (`show.frame {transition: 0..1}` over
//! `transition.durationMs`) and then the slide's first step when `playing` says it starts by
//! itself. The deck is read as it is at each call, so edits made during the show show.

use std::collections::HashMap;
use std::sync::Arc;

use deckcraft_anim::{ShowAction, ShowState, Timeline, transition_frame, uses_slide_parts};
use deckcraft_engine::model::{Presentation, ShapeId};
use deckcraft_engine::render::{Image, ParaState, RenderOpts, ShapeState, SlideParts, composite_transition, needs_filters, render_slide};
use key_office_kit::DocId;
use serde_json::{Value, json};

/// Largest frame side in pixels.
const MAX_SIDE: f64 = 8192.0;

/// One running show of a deck.
pub struct Show {
    pub doc: DocId,
    state: ShowState,
    /// The slide the show came from when it entered the current one (its transition's old side).
    from: Option<usize>,
    /// The current slide's timeline, by slide and deck.
    timeline: Option<(usize, usize, Arc<Timeline>)>,
}

/// The shows running, by id.
#[derive(Default)]
pub struct Shows {
    next: u64,
    shows: HashMap<u64, Show>,
}

fn action_name(a: ShowAction) -> &'static str {
    match a {
        ShowAction::None => "none",
        ShowAction::PlayStep(_) => "playStep",
        ShowAction::FinishStep(_) => "finishStep",
        ShowAction::StepBack(_) => "stepBack",
        ShowAction::Slide(_) => "slide",
        ShowAction::End => "end",
        ShowAction::Exit => "exit",
    }
}

/// The transition entering the current slide: the one the slide came in with, or (going back)
/// the one the slide left behind came in with, played in reverse. Morph is its own reverse.
fn transition_of(pres: &Presentation, show: &Show) -> Option<(String, String, u32, bool)> {
    let from = show.from?;
    let st = &show.state;
    let back = st.backward && from != st.slide;
    let t = pres.slides.get(if back { from } else { st.slide })?.transition.as_ref()?;
    if t.kind == "none" || t.duration_ms == 0 || pres.show.without_animation {
        return None;
    }
    Some((t.kind.clone(), t.option.clone(), t.duration_ms, back && t.kind != "morph"))
}

impl Show {
    fn timeline(&mut self, pres: &Arc<Presentation>) -> Arc<Timeline> {
        let key = (self.state.slide, Arc::as_ptr(pres) as usize);
        match &self.timeline {
            Some((s, p, tl)) if (*s, *p) == key => tl.clone(),
            _ => {
                let tl = Arc::new(ShowState::timeline(pres, self.state.slide));
                self.timeline = Some((key.0, key.1, tl.clone()));
                tl
            }
        }
    }

    /// Where the show is, after `action`.
    fn status(&mut self, id: u64, pres: &Arc<Presentation>, action: ShowAction) -> Value {
        let st = self.state.clone();
        let steps = ShowState::steps(pres, st.slide);
        let tl = self.timeline(pres);
        let mut v = json!({
            "show": id,
            "slide": st.slide,
            "slideId": pres.slides.get(st.slide).map(|s| s.id.0),
            "step": st.step,
            "steps": steps,
            "playing": st.playing,
            "ended": st.ended,
            "action": action_name(action),
            "next": st.peek_next(pres),
        });
        if st.playing {
            v["stepMs"] = json!((tl.step_duration(st.step) * 1000.0).round());
        }
        if matches!(action, ShowAction::Slide(_))
            && let Some((kind, option, ms, reverse)) = transition_of(pres, self)
        {
            v["transition"] = json!({"kind": kind, "option": option, "durationMs": ms, "from": self.from, "reverse": reverse});
        }
        if let Some(after) = st.advance_after(pres) {
            v["advanceAfterMs"] = json!((after * 1000.0).round());
        }
        v
    }

    /// What a navigation call did: the slide the show leaves becomes the transition's old side.
    fn moved(&mut self, before: usize, action: ShowAction) {
        if matches!(action, ShowAction::Slide(_)) {
            self.from = Some(before);
        }
    }
}

/// Each shape's state on `slide` at `step`, `t` seconds into it (the egui show's `state_for`).
fn shape_state(tl: &Timeline, id: ShapeId, step: usize, t: f64) -> ShapeState {
    let a = tl.state_ordered(id, None, step, t, &[], &[]);
    ShapeState {
        visible: a.visible,
        opacity: a.opacity,
        offset: deckcraft_engine::geom::Vec2::new(a.offset_x, a.offset_y),
        scale: (a.scale_x, a.scale_y),
        rotate: a.rotate,
        clip: a.clip,
        tint: a.tint,
        paras: tl
            .paragraph_targets(id)
            .into_iter()
            .map(|p| {
                let a = tl.state(id, Some(p), step, t);
                (p, ParaState { visible: a.visible, opacity: a.opacity, offset: deckcraft_engine::geom::Vec2::new(a.offset_x, a.offset_y) })
            })
            .collect(),
    }
}

fn threads() -> u16 {
    std::thread::available_parallelism().map(|n| n.get().min(4) as u16).unwrap_or(1)
}

/// Slide `i` as the show draws it at `step`, `t` seconds into it (`None`: built as far as `step`).
fn slide_frame(pres: &Presentation, i: usize, tl: &Timeline, step: usize, t: f64, scale: f64, size: (u32, u32)) -> Image {
    let state = |id: ShapeId| shape_state(tl, id, step, t);
    let animated = !tl.is_empty() && !pres.show.without_animation;
    let filters = pres.slides.get(i).is_some_and(|s| needs_filters(pres, s));
    let opts = RenderOpts {
        scale,
        size: Some(size),
        state: animated.then_some(&state as &dyn Fn(ShapeId) -> ShapeState),
        threads: if filters { threads() } else { 0 },
        ..Default::default()
    };
    render_slide(pres, i, &opts)
}

/// The frame's pixel size and scale for `width`×`height`: the slide fitted in it.
fn fit(pres: &Presentation, width: f64, height: f64) -> Result<(f64, (u32, u32)), String> {
    if !(width.is_finite() && height.is_finite() && width >= 1.0 && height >= 1.0) {
        return Err("`width` and `height` must be at least 1".into());
    }
    let (sw, sh) = (pres.slide_size.width.max(1.0), pres.slide_size.height.max(1.0));
    let scale = (width.min(MAX_SIDE) / sw).min(height.min(MAX_SIDE) / sh);
    Ok((scale, ((sw * scale).round().max(1.0) as u32, (sh * scale).round().max(1.0) as u32)))
}

/// A frame to draw (`show.frame`, `show.previewFrame`): what it needs taken on the command thread,
/// drawn wherever it runs (the render workers, in Key).
pub type Frame = Box<dyn Fn() -> Result<(Value, Vec<u8>), String> + Send + Sync>;

impl Show {
    /// `show.frame {width, height, t?, transition?, slide?}` at the show's current state.
    fn frame(&mut self, pres: &Arc<Presentation>, a: &Value) -> Result<Frame, String> {
        let (w, h) = (a.get("width").and_then(Value::as_f64).unwrap_or(0.0), a.get("height").and_then(Value::as_f64).unwrap_or(0.0));
        let (scale, size) = fit(pres, w, h)?;
        let t = a.get("t").and_then(Value::as_f64).filter(|t| t.is_finite()).unwrap_or(0.0).max(0.0);
        let progress = a.get("transition").and_then(Value::as_f64).filter(|p| p.is_finite()).map(|p| p.clamp(0.0, 1.0));
        let st = self.state.clone();
        let pres = pres.clone();
        if st.ended {
            // The end screen: black.
            return Ok(Box::new(move || {
                let n = size.0 as usize * size.1 as usize;
                Ok((json!({"w": size.0, "h": size.1, "slide": st.slide, "step": st.step, "ended": true}), [0u8, 0, 0, 255].repeat(n)))
            }));
        }
        // The presenter view's Next on this slide (`next: true`): as the next click leaves it.
        let steps = ShowState::steps(&pres, st.slide);
        if a.get("next").and_then(Value::as_bool) == Some(true)
            && a.get("slide").and_then(Value::as_u64).is_none_or(|i| i as usize == st.slide)
            && st.step < steps
        {
            let tl = self.timeline(&pres);
            return Ok(Box::new(move || {
                let img = slide_frame(&pres, st.slide, &tl, st.step + 1, 0.0, scale, size);
                Ok((json!({"w": img.width, "h": img.height, "slide": st.slide, "step": st.step + 1}), img.to_straight()))
            }));
        }
        // Another slide (the presenter view's Next): as it appears, before its first click.
        if let Some(i) = a.get("slide").and_then(Value::as_u64).map(|i| i as usize).filter(|i| *i != st.slide) {
            if i >= pres.slides.len() {
                return Err("no such slide".into());
            }
            return Ok(Box::new(move || {
                let tl = ShowState::timeline(&pres, i);
                let img = slide_frame(&pres, i, &tl, 0, 0.0, scale, size);
                Ok((json!({"w": img.width, "h": img.height, "slide": i, "step": 0}), img.to_straight()))
            }));
        }
        let tl = self.timeline(&pres);
        let entering = transition_of(&pres, self);
        let from = self.from;
        Ok(Box::new(move || {
            let img = match (progress, &entering) {
                (Some(p), Some((kind, option, _, reverse))) if p < 1.0 => {
                    transition(&pres, from, st.slide, (kind, option, *reverse), p, scale, size, &tl)
                }
                _ => slide_frame(&pres, st.slide, &tl, st.step, if st.playing { t } else { 0.0 }, scale, size),
            };
            Ok((json!({"w": img.width, "h": img.height, "slide": st.slide, "step": st.step}), img.to_straight()))
        }))
    }
}

impl Shows {
    /// `show.frame` or `show.previewFrame`, to draw later (off the command thread).
    pub fn frame(&mut self, command: &str, a: &Value, doc_of: &dyn Fn(DocId) -> Option<Arc<Presentation>>) -> Result<Frame, String> {
        if command == "show.previewFrame" {
            return preview_frame(a, doc_of);
        }
        let (_, show) = self.get(a)?;
        let pres = doc_of(show.doc).ok_or("the presentation closed")?;
        show.frame(&pres, a)
    }

    fn get(&mut self, a: &Value) -> Result<(u64, &mut Show), String> {
        let id = a.get("show").and_then(Value::as_u64).ok_or("`show` is required")?;
        self.shows.get_mut(&id).map(|s| (id, s)).ok_or_else(|| format!("no show {id}"))
    }

    /// The shows of a deck that closed end with it.
    pub fn forget(&mut self, doc: DocId) {
        self.shows.retain(|_, s| s.doc != doc);
    }

    /// A `show.*` request on deck `pres` (the deck of the request's `doc`, or of the show's).
    /// Frames come back as straight RGBA8 with `{w, h, slide, step}`.
    pub fn dispatch(&mut self, command: &str, a: &Value, doc_of: &dyn Fn(DocId) -> Option<Arc<Presentation>>) -> Result<(Value, Vec<u8>), String> {
        if command == "show.start" {
            let doc = a.get("doc").and_then(Value::as_u64).ok_or("`doc` is required")?;
            let pres = doc_of(doc).ok_or_else(|| format!("no open document {doc}"))?;
            if pres.slides.is_empty() {
                return Err("the presentation has no slides".into());
            }
            let state = match (a.get("custom").and_then(Value::as_str), a.get("from").and_then(Value::as_u64)) {
                (Some(name), _) => ShowState::play_custom(&pres, name).ok_or_else(|| format!("no custom show “{name}” with slides"))?,
                (None, Some(i)) => ShowState::start_at(&pres, (i as usize).min(pres.slides.len() - 1)),
                (None, None) => ShowState::new(&pres),
            };
            self.next += 1;
            let id = self.next;
            let mut show = Show { doc, state, from: None, timeline: None };
            let first = show.state.slide;
            let mut v = show.status(id, &pres, ShowAction::Slide(first));
            // The first slide's transition comes in from black.
            if let Some(t) = pres.slides.get(first).and_then(|s| s.transition.as_ref()).filter(|t| t.kind != "none" && t.duration_ms > 0) {
                v["transition"] = json!({"kind": t.kind, "option": t.option, "durationMs": t.duration_ms, "from": null, "reverse": false});
            }
            if show.state.custom_name().is_none() {
                v["order"] = json!(deckcraft_anim::show_order(&pres));
            }
            self.shows.insert(id, show);
            return Ok((v, Vec::new()));
        }
        if command == "show.preview" {
            return preview(a, doc_of);
        }
        if command == "show.previewFrame" {
            return preview_frame(a, doc_of)?();
        }
        if command == "show.end" {
            let id = a.get("show").and_then(Value::as_u64).ok_or("`show` is required")?;
            self.shows.remove(&id);
            return Ok((json!({}), Vec::new()));
        }
        let (id, show) = self.get(a)?;
        let pres = doc_of(show.doc).ok_or("the presentation closed")?;
        let before = show.state.slide;
        let act = |show: &mut Show, action: ShowAction| {
            show.moved(before, action);
            show.status(id, &pres, action)
        };
        match command {
            "show.next" => {
                let action = show.state.next(&pres);
                Ok((act(show, action), Vec::new()))
            }
            "show.prev" => {
                let action = show.state.prev(&pres);
                Ok((act(show, action), Vec::new()))
            }
            "show.goto" => {
                let i = a.get("slide").and_then(Value::as_u64).ok_or("`slide` is required")? as usize;
                if i >= pres.slides.len() {
                    return Err("no such slide".into());
                }
                let action = show.state.goto(&pres, i);
                Ok((act(show, action), Vec::new()))
            }
            "show.stepDone" => {
                let action = show.state.step_done(&pres);
                Ok((act(show, action), Vec::new()))
            }
            "show.status" => Ok((show.status(id, &pres, ShowAction::None), Vec::new())),
            "show.frame" => {
                let draw = show.frame(&pres, a)?;
                draw()
            }
            other => Err(format!("`{other}` is not a slide show command")),
        }
    }
}

/// Animation Pane ▸ Play From / Play All on the editing canvas: the slide's click sequence played
/// through on one clock ("play everything", no clicks), no show needed. `show.preview {doc, slide,
/// from?: effect index}` answers where the clock starts and how long it runs; `show.previewFrame
/// {doc, slide, time: s, width, height}` draws the slide at `time` on it (fully built once past the
/// end), as straight RGBA8.
fn preview(a: &Value, doc_of: &dyn Fn(DocId) -> Option<Arc<Presentation>>) -> Result<(Value, Vec<u8>), String> {
    let (pres, i) = preview_slide(a, doc_of)?;
    let tl = ShowState::timeline(&pres, i);
    if tl.is_empty() {
        return Err("this slide has no animations".into());
    }
    let from = match a.get("from").filter(|v| !v.is_null()) {
        None => 0.0,
        Some(v) => {
            let k = v.as_u64().ok_or("`from` must be an effect index")? as usize;
            tl.start_of(k).ok_or_else(|| format!("no effect {k} in this slide's click sequence"))?
        }
    };
    Ok((json!({"slide": i, "durationMs": (tl.total_duration() * 1000.0).round(), "fromMs": (from * 1000.0).round()}), Vec::new()))
}

fn preview_slide(a: &Value, doc_of: &dyn Fn(DocId) -> Option<Arc<Presentation>>) -> Result<(Arc<Presentation>, usize), String> {
    let doc = a.get("doc").and_then(Value::as_u64).ok_or("`doc` is required")?;
    let pres = doc_of(doc).ok_or_else(|| format!("no open document {doc}"))?;
    let i = a.get("slide").and_then(Value::as_u64).ok_or("`slide` is required")? as usize;
    if i >= pres.slides.len() {
        return Err("no such slide".into());
    }
    Ok((pres, i))
}

fn preview_frame(a: &Value, doc_of: &dyn Fn(DocId) -> Option<Arc<Presentation>>) -> Result<Frame, String> {
    let (pres, i) = preview_slide(a, doc_of)?;
    let (w, h) = (a.get("width").and_then(Value::as_f64).unwrap_or(0.0), a.get("height").and_then(Value::as_f64).unwrap_or(0.0));
    let (scale, size) = fit(&pres, w, h)?;
    let time = a.get("time").and_then(Value::as_f64).filter(|t| t.is_finite()).unwrap_or(0.0).max(0.0);
    Ok(Box::new(move || {
        let tl = ShowState::timeline(&pres, i);
        let (step, t) = tl.locate(time);
        let img = slide_frame(&pres, i, &tl, step, t, scale, size);
        Ok((json!({"w": img.width, "h": img.height, "slide": i, "step": step, "done": step >= tl.steps()}), img.to_straight()))
    }))
}

/// A transition frame at progress `p`: the slide left (fully built) going out, the slide entered
/// (as it appears, before its first click) coming in; in reverse the other way round.
#[allow(clippy::too_many_arguments)]
fn transition(
    pres: &Presentation,
    from: Option<usize>,
    to: usize,
    (kind, option, reverse): (&str, &str, bool),
    p: f64,
    scale: f64,
    size: (u32, u32),
    tl: &Timeline,
) -> Image {
    let opts = RenderOpts { scale, size: Some(size), threads: threads(), ..Default::default() };
    // Morph between the two slides shown, neighbours or not (a jump, a custom show, going back).
    if kind == "morph"
        && let Some(f) = from.filter(|f| *f != to)
        && let Some(img) = deckcraft_engine::render::render_morph(pres, f, to, p, &opts)
    {
        return img;
    }
    let built = |i: usize| {
        let tl = ShowState::timeline(pres, i);
        slide_frame(pres, i, &tl, ShowState::steps(pres, i), 0.0, scale, size)
    };
    let old = from.map(built);
    let new = slide_frame(pres, to, tl, 0, 0.0, scale, size);
    let aspect = pres.slide_size.width / pres.slide_size.height.max(1.0);
    let (old, new, from, to, p) = match (reverse, old) {
        (true, Some(o)) => (Some(new), o, Some(to), from.unwrap_or(to), 1.0 - p),
        (_, o) => (o, new, from, to, p),
    };
    let parts = uses_slide_parts(kind, option).then(|| SlideParts::render(pres, from, to, &opts));
    composite_transition(old.as_ref(), &new, parts.as_ref(), &transition_frame(kind, option, p, aspect))
}
