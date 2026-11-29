// Animation Pane (egui panels/animation.rs, animtimeline.rs): the slide's effects in order with
// their click numbers, kinds, objects and timeline bars (drag a bar to change its delay, its right
// edge for its duration). Click a row to select its object; reorder by dragging or with ▲▼;
// each row's menu sets how it starts, its Effect Options and Timing, or removes it.
//
// Play From / Play All need the host's `animation.preview` (a preview player); until the slide
// show window has it they are off with the reason in their tooltip.
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Choice, NumField, Row, type Option } from "@key/office-kit/dialogs/form";
import { Glyph, IconButton, Notice, PaneButton, Placeholder, read, useLive } from "@key/office-kit/panes/kit";
import { useEditorState, type EditorController } from "@key/office-kit/state/editor";
import { useDeck, type PptxController } from "../state/controller";
import { errorOf, pane, runIn, selectionKey } from "./common";
import { displayName, type ShapeSummary } from "./layers";
import { barLabel, bars, draggedDelay, draggedDuration, pixelsPerSecond, rulerSeconds, seconds, type Bar, type Effect } from "./timeline";

interface Loaded {
  effects: Effect[];
  names: Map<number, string>;
  catalog: Map<string, { label: string; options: string[] }>;
}

let catalogCache: Map<string, { label: string; options: string[] }> | null = null;

async function load(editor: EditorController): Promise<Loaded> {
  const [slide, list] = await Promise.all([
    read<{ shapes?: ShapeSummary[]; animations?: Effect[] }>(editor, "slide.inspect"),
    catalogCache ? Promise.resolve(null) : read<{ id: string; label: string; class: string; options: string[] }[]>(editor, "animation.list").catch(() => []),
  ]);
  if (list) {
    const m = new Map<string, { label: string; options: string[] }>();
    for (const a of list) {
      const v = { label: a.label, options: a.options ?? [] };
      m.set(`${a.class}:${a.id}`, v);
      if (!m.has(a.id)) m.set(a.id, v);
    }
    catalogCache = m;
  }
  const names = new Map<number, string>();
  const walk = (s: ShapeSummary[]) => s.forEach((x) => (names.set(x.id, displayName(x)), x.children && walk(x.children)));
  walk(slide?.shapes ?? []);
  return { effects: slide?.animations ?? [], names, catalog: catalogCache ?? new Map() };
}

const CLASS_CODE: Record<string, string> = { entrance: "entr", emphasis: "emph", exit: "exit", path: "path" };
const CLASS_LABEL: Record<string, string> = { entrance: "Entrance", emphasis: "Emphasis", exit: "Exit", path: "Motion path" };
const STARTS: Option<string>[] = [
  { value: "onClick", label: "On Click" },
  { value: "withPrevious", label: "With Previous" },
  { value: "afterPrevious", label: "After Previous" },
];
const BUILDS: Option<string>[] = [
  { value: "asOne", label: "As One Object" },
  { value: "byParagraph", label: "By Paragraph" },
  { value: "byWord", label: "By Word" },
  { value: "byLetter", label: "By Letter" },
];
const REPEATS: Option<number>[] = [1, 2, 3, 4, 5, 10].map((n) => ({ value: n, label: n === 1 ? "(none)" : String(n) }));
const OPTION_NAMES: Record<string, string> = { b: "From Bottom", t: "From Top", l: "From Left", r: "From Right", lb: "From Bottom-Left", lt: "From Top-Left", rb: "From Bottom-Right", rt: "From Top-Right", u: "Up", d: "Down", horzIn: "Horizontal In", horzOut: "Horizontal Out", vertIn: "Vertical In", vertOut: "Vertical Out", in: "In", out: "Out", horz: "Horizontal", vert: "Vertical", clockwise: "Clockwise", counterClockwise: "Counterclockwise" };
const optionLabel = (o: string) => OPTION_NAMES[o] ?? (/^\d+$/.test(o) ? `${o} Spoke${o === "1" ? "" : "s"}` : o.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase()));

function AnimationPane({ editor }: { editor: EditorController }) {
  const slide = useDeck((d) => d.current, editor as PptxController);
  const { data, error, reload } = useLive(editor, () => load(editor), [slide]);
  const key = useEditorState((s) => selectionKey(s.selection));
  const selected = useMemo(() => (key ? key.split(",").map(Number) : []), [key]);
  const [picked, setPicked] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ index: number; view: "menu" | "timing" | "options" } | null>(null);
  const [drag, setDrag] = useState<{ from: number; over: number | null } | null>(null);
  const track = useRef<HTMLDivElement>(null);
  const [trackWidth, setTrackWidth] = useState(110);
  useEffect(() => {
    const el = track.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setTrackWidth(Math.max(60, el.clientWidth)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [data?.effects.length]);
  useEffect(() => setPicked(null), [slide]);

  const effects = data?.effects ?? [];
  const list = useMemo(() => bars(effects), [effects]);
  const secs = rulerSeconds(list);
  const pps = pixelsPerSecond(trackWidth, secs);
  const canPreview = !!editor.info("animation.preview");
  // Play From starts at the effect last clicked here, else the selected object's first effect.
  const eligible = (i: number) => effects[i] && selected.includes(effects[i]!.shape) && effects[i]!.trigger == null;
  const from = picked != null && eligible(picked) ? picked : effects.findIndex((_, i) => eligible(i));
  const current = picked ?? (from >= 0 ? from : null);

  const act = async (id: string, params: unknown) => {
    try {
      setProblem(null);
      await runIn(editor, id, params);
    } catch (e) {
      setProblem(errorOf(e));
    }
    reload();
  };
  const move = (index: number, to: number) => {
    if (to < 0 || to >= effects.length || to === index) return;
    setPicked(to);
    void act("animation.move", { index, to });
  };
  const remove = (index: number) => {
    setPicked(null);
    void act("animation.remove", { index });
  };
  const label = (e: Effect) => data?.catalog.get(`${CLASS_CODE[e.class] ?? e.class}:${e.effect}`)?.label ?? data?.catalog.get(e.effect)?.label ?? optionLabel(e.effect);

  if (error) return <Notice tone="bad">{error}</Notice>;
  const playTip = canPreview ? undefined : "Previewing animations comes with the slide show window. Use Slide Show › From Current Slide to see them.";
  return (
    <div className="kpxp-anim">
      <div className="kdxp-actions kpxp-toolbar">
        <PaneButton variant="primary" disabled={!canPreview || !effects.length} title={playTip} onClick={() => void act("animation.preview", from >= 0 ? { on: true, from } : { on: true })}>
          <Glyph name="play" size={10} /> {from >= 0 ? "Play From" : "Play All"}
        </PaneButton>
        <span className="kpxp-grow" />
        <IconButton label="Move Earlier" disabled={current == null || current <= 0} onClick={() => current != null && move(current, current - 1)}>
          <Glyph name="up" />
        </IconButton>
        <IconButton label="Move Later" disabled={current == null || current >= effects.length - 1} onClick={() => current != null && move(current, current + 1)}>
          <Glyph name="down" />
        </IconButton>
        <IconButton label="Remove" disabled={current == null} onClick={() => current != null && remove(current)}>
          <Glyph name="trash" />
        </IconButton>
      </div>
      {problem && <Notice tone="bad">{problem}</Notice>}
      {data && !effects.length && <Placeholder>Select an object on the slide and add an animation from the Animations tab.</Placeholder>}
      <div className="kpxp-anim-list" role="listbox" aria-label="Animations on this slide">
        {effects.map((e, i) => {
          const b = list[i];
          const name = data?.names.get(e.shape) ?? `Shape ${e.shape}`;
          return (
            <div
              key={i}
              className="kdxp-row kpxp-anim-row"
              role="option"
              aria-selected={current === i}
              data-from={from === i || undefined}
              data-drop={drag?.over === i ? (drag.from > i ? "before" : "after") : undefined}
              draggable
              title={`${CLASS_LABEL[e.class] ?? e.class}: ${label(e)} — ${name}`}
              onClick={() => {
                setPicked(i);
                void act("selection.select", { id: e.shape });
              }}
              onContextMenu={(ev) => {
                ev.preventDefault();
                setMenu({ index: i, view: "menu" });
              }}
              onDragStart={(ev) => {
                ev.dataTransfer.effectAllowed = "move";
                ev.dataTransfer.setData("text/plain", String(i));
                setDrag({ from: i, over: null });
              }}
              onDragOver={(ev) => {
                if (!drag) return;
                ev.preventDefault();
                if (drag.over !== i) setDrag({ ...drag, over: i });
              }}
              onDrop={(ev) => {
                ev.preventDefault();
                if (drag) move(drag.from, i);
                setDrag(null);
              }}
              onDragEnd={() => setDrag(null)}
            >
              <span className="kpxp-anim-step">{b?.click ?? ""}</span>
              <span className="kpxp-anim-kind" data-class={e.class} aria-label={CLASS_LABEL[e.class] ?? e.class} />
              <span className="kdxp-grow kpxp-anim-name">
                <span>{name}</span>
                <small>{label(e)}</small>
              </span>
              <span className="kpxp-anim-track" ref={i === 0 ? track : undefined}>
                {b && <TimeBar bar={b} effect={e} pps={pps} width={trackWidth} onTiming={(p) => void act("animation.timing", { index: i, ...p })} />}
              </span>
              <span className="kpxp-anim-more">
                <IconButton
                  label="Animation options"
                  aria-haspopup="menu"
                  aria-expanded={menu?.index === i}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    setMenu(menu?.index === i ? null : { index: i, view: "menu" });
                  }}
                >
                  <Glyph name="down" size={10} />
                </IconButton>
                {menu?.index === i && (
                  <RowMenu
                    effect={e}
                    index={i}
                    count={effects.length}
                    view={menu.view}
                    options={data?.catalog.get(`${CLASS_CODE[e.class] ?? e.class}:${e.effect}`)?.options ?? data?.catalog.get(e.effect)?.options ?? []}
                    onView={(view) => setMenu({ index: i, view })}
                    onClose={() => setMenu(null)}
                    act={act}
                    move={move}
                    remove={remove}
                  />
                )}
              </span>
            </div>
          );
        })}
      </div>
      {effects.length > 0 && (
        <div className="kpxp-ruler" aria-hidden="true">
          <span style={{ width: trackWidth }}>
            {Array.from({ length: secs + 1 }, (_, s) => s)
              .filter((s) => s % Math.max(1, Math.floor(secs / 6)) === 0 && s * pps <= trackWidth + 0.5)
              .map((s) => (
                <i key={s} style={{ left: s * pps }}>
                  {s}s
                </i>
              ))}
          </span>
        </div>
      )}
    </div>
  );
}

/** A timeline bar: drag the body for the delay, the right edge for the duration (applied on release). */
function TimeBar({ bar, effect, pps, width, onTiming }: { bar: Bar; effect: Effect; pps: number; width: number; onTiming: (p: { delay?: number; duration?: number }) => void }) {
  const [live, setLive] = useState<{ part: "body" | "edge"; x: number; dx: number } | null>(null);
  const iteration = effect.durationMs / 1000;
  const factor = iteration > 0 && bar.span > 0 ? bar.span / iteration : 1;
  let start = bar.start;
  let span = bar.span;
  if (live?.part === "body") start = Math.max(0, start + (draggedDelay(effect.delayMs, live.dx, pps) - effect.delayMs) / 1000);
  if (live?.part === "edge") span = (draggedDuration(effect.durationMs, live.dx, pps, factor) / 1000) * factor;
  const left = Math.min(width - 4, start * pps);
  const w = Math.max(4, Math.min(width - left, span * pps));
  const down = (part: "body" | "edge") => (e: React.PointerEvent) => {
    e.stopPropagation();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    setLive({ part, x: e.clientX, dx: 0 });
  };
  const up = () => {
    if (!live) return;
    if (live.part === "body") {
      const d = draggedDelay(effect.delayMs, live.dx, pps);
      if (d !== effect.delayMs) onTiming({ delay: d });
    } else {
      const d = draggedDuration(effect.durationMs, live.dx, pps, factor);
      if (d !== effect.durationMs) onTiming({ duration: d });
    }
    setLive(null);
  };
  return (
    <span
      className="kpxp-bar"
      data-class={effect.class}
      data-live={live ? live.part : undefined}
      style={{ left, width: w }}
      title={barLabel({ ...bar, start, span })}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={down("body")}
      onPointerMove={(e) => live && setLive({ ...live, dx: e.clientX - live.x })}
      onPointerUp={up}
      onPointerCancel={() => setLive(null)}
    >
      <span className="kpxp-bar-edge" onPointerDown={down("edge")} onPointerMove={(e) => live && setLive({ ...live, dx: e.clientX - live.x })} onPointerUp={up} />
      {bar.loops && <span className="kpxp-bar-loop">⟳</span>}
    </span>
  );
}

function RowMenu({ effect, index, count, view, options, onView, onClose, act, move, remove }: { effect: Effect; index: number; count: number; view: "menu" | "timing" | "options"; options: string[]; onView: (v: "menu" | "timing" | "options") => void; onClose: () => void; act: (id: string, p: unknown) => Promise<void>; move: (from: number, to: number) => void; remove: (i: number) => void }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: PointerEvent) => !root.current?.contains(e.target as Node) && onClose();
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [onClose]);
  const item = (label: string, run: () => void, checked?: boolean, disabled?: boolean) => (
    <button
      key={label}
      type="button"
      role={checked === undefined ? "menuitem" : "menuitemradio"}
      aria-checked={checked}
      disabled={disabled}
      className="kpxp-menu-item"
      onClick={() => {
        run();
      }}
    >
      <span className="kpxp-menu-check">{checked && <Glyph name="check" size={10} />}</span>
      {label}
    </button>
  );
  return (
    <div ref={root} className="kpxp-popover" role={view === "menu" ? "menu" : "dialog"} aria-label={view === "timing" ? "Timing" : view === "options" ? "Effect Options" : "Animation"} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), onClose())}>
      {view === "menu" && (
        <>
          {STARTS.map((s) => item(`Start ${s.label}`, () => (onClose(), void act("animation.timing", { index, start: s.value })), effect.start === s.value))}
          <hr key="sep1" />
          {item("Effect Options…", () => onView("options"))}
          {item("Timing…", () => onView("timing"))}
          <hr key="sep2" />
          {item("Move Earlier", () => (onClose(), move(index, index - 1)), undefined, index <= 0)}
          {item("Move Later", () => (onClose(), move(index, index + 1)), undefined, index >= count - 1)}
          {item("Remove", () => (onClose(), remove(index)))}
        </>
      )}
      {view === "timing" && <TimingForm effect={effect} onCancel={onClose} onApply={(p) => (onClose(), void act("animation.timing", { index, ...p }))} />}
      {view === "options" && <OptionsForm effect={effect} options={options} onCancel={onClose} onApply={(p) => (onClose(), void act("animation.options", { index, ...p }))} />}
    </div>
  );
}

function TimingForm({ effect, onApply, onCancel }: { effect: Effect; onApply: (p: Record<string, unknown>) => void; onCancel: () => void }) {
  const [start, setStart] = useState(effect.start);
  const [delay, setDelay] = useState(seconds(effect.delayMs));
  const [duration, setDuration] = useState(seconds(effect.durationMs));
  const [repeat, setRepeat] = useState(effect.repeat >= 10_000 ? 1 : effect.repeat || 1);
  const [rewind, setRewind] = useState(!!effect.rewind);
  const apply = () => {
    const p: Record<string, unknown> = {};
    if (start !== effect.start) p.start = start;
    if (Math.round(delay * 1000) !== effect.delayMs) p.delay = Math.round(delay * 1000);
    if (Math.round(duration * 1000) !== effect.durationMs) p.duration = Math.round(duration * 1000);
    if (repeat !== effect.repeat) p.repeat = repeat;
    if (rewind !== !!effect.rewind) p.rewind = rewind;
    if (Object.keys(p).length) onApply(p);
    else onCancel();
  };
  return (
    <form
      className="kpxp-form"
      onSubmit={(e) => {
        e.preventDefault();
        apply();
      }}
    >
      <b>Timing</b>
      <Row label="Start">
        <Choice value={start} options={STARTS} onChange={setStart} />
      </Row>
      <Row label="Delay">
        <NumField value={delay} onChange={setDelay} min={0} max={600} step={0.25} unit="s" digits={2} width={56} />
      </Row>
      <Row label="Duration">
        <NumField value={duration} onChange={setDuration} min={0.05} max={600} step={0.25} unit="s" digits={2} width={56} />
      </Row>
      <Row label="Repeat">
        <Choice value={REPEATS.some((r) => r.value === repeat) ? repeat : 1} options={REPEATS} onChange={setRepeat} />
      </Row>
      <Row>
        <Check checked={rewind} onChange={setRewind} label="Rewind when done playing" />
      </Row>
      <div className="kdxp-actions">
        <PaneButton onClick={onCancel}>Cancel</PaneButton>
        <PaneButton variant="primary" type="submit">
          OK
        </PaneButton>
      </div>
    </form>
  );
}

function OptionsForm({ effect, options, onApply, onCancel }: { effect: Effect; options: string[]; onApply: (p: Record<string, unknown>) => void; onCancel: () => void }) {
  const [option, setOption] = useState(effect.option ?? "");
  const [build, setBuild] = useState(effect.textBuild ?? "asOne");
  const choices: Option<string>[] = (option && !options.includes(option) ? [option, ...options] : options).map((o) => ({ value: o, label: optionLabel(o) }));
  const apply = () => {
    const p: Record<string, unknown> = {};
    if (option !== (effect.option ?? "") && option) p.option = option;
    if (build !== (effect.textBuild ?? "asOne")) p.textBuild = build;
    if (Object.keys(p).length) onApply(p);
    else onCancel();
  };
  return (
    <form
      className="kpxp-form"
      onSubmit={(e) => {
        e.preventDefault();
        apply();
      }}
    >
      <b>Effect Options</b>
      {choices.length > 0 ? (
        <Row label="Direction">
          <Choice value={option} options={choices} onChange={setOption} />
        </Row>
      ) : (
        <p className="kpxp-hint">This effect has no options.</p>
      )}
      <Row label="Animate text">
        <Choice value={build} options={BUILDS} onChange={setBuild} />
      </Row>
      <div className="kdxp-actions">
        <PaneButton onClick={onCancel}>Cancel</PaneButton>
        <PaneButton variant="primary" type="submit">
          OK
        </PaneButton>
      </div>
    </form>
  );
}

pane({ id: "animation", title: "Animation Pane", side: "right", width: 320, component: AnimationPane });
