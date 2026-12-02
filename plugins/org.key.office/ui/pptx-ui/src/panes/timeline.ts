// The Animation Pane's advanced timeline (egui animtimeline.rs): each effect's bar within its click
// step, the seconds ruler, and the drag-to-retime maths. Pure, so it is unit-tested.

/** One effect as `animation.get` / `slide.inspect` list them (the fields the pane reads). */
export interface Effect {
  shape: number;
  effect: string;
  class: string;
  start: "onClick" | "withPrevious" | "afterPrevious" | string;
  delayMs: number;
  durationMs: number;
  repeat: number;
  autoReverse?: boolean;
  rewind?: boolean;
  option?: string;
  textBuild?: string;
  trigger?: unknown;
  paragraph?: number | null;
}

export interface Bar {
  /** Index into the slide's effects. */
  anim: number;
  /** Click step in the main sequence (0 = the slide's own start), null for a triggered effect. */
  step: number | null;
  /** Shown click number (onClick effects), else null. */
  click: number | null;
  /** Start within the step, delay included (seconds). */
  start: number;
  /** Start to end, all repeats included (seconds). */
  span: number;
  /** Repeats until the next click or the slide's end. */
  loops: boolean;
}

/** Drags snap to this step (ms), like PowerPoint's 0.05 s. */
export const SNAP_MS = 50;
export const MIN_DURATION_MS = 50;
export const MAX_MS = 600_000;
const MIN_PPS = 8;
const MAX_PPS = 120;
/** Repeats this high mean "until next click" / "until end of slide". */
const LOOP = 10_000;

const secs = (ms: number) => (Number.isFinite(ms) ? Math.max(0, ms) / 1000 : 0);

/** One bar per effect: With Previous starts with the effect before it, After Previous when
 *  everything before it in the step has ended; On Click begins a new step. */
export function bars(effects: Effect[]): Bar[] {
  let step = -1;
  let click = 0;
  let groupStart = 0;
  let stepEnd = 0;
  return effects.map((e, anim) => {
    const loops = e.repeat >= LOOP;
    const iterations = loops || !(e.repeat > 0) ? 1 : e.repeat;
    const span = secs(e.durationMs) * iterations * (e.autoReverse ? 2 : 1);
    const delay = secs(e.delayMs);
    if (e.trigger != null) return { anim, step: null, click: null, start: delay, span, loops };
    let shown: number | null = null;
    if (e.start === "onClick" || step < 0) {
      step++;
      groupStart = 0;
      stepEnd = 0;
      if (e.start === "onClick") shown = ++click;
    }
    if (e.start === "afterPrevious") groupStart = stepEnd;
    else if (e.start === "onClick") groupStart = 0;
    const start = groupStart + delay;
    stepEnd = Math.max(stepEnd, start + span);
    return { anim, step, click: shown, start, span, loops };
  });
}

/** Seconds the ruler shows: the longest bar's end, at least one, rounded up. */
export function rulerSeconds(list: Bar[]): number {
  const end = list.reduce((m, b) => Math.max(m, b.start + b.span), 1);
  const s = Math.ceil(Math.min(end, MAX_MS / 1000));
  return Number.isFinite(s) && s >= 1 ? s : 1;
}

/** Pixels per second so `seconds` fit in `width`. */
export function pixelsPerSecond(width: number, seconds: number): number {
  const pps = Number.isFinite(width) ? width / Math.max(1, seconds) : MIN_PPS;
  return Math.min(MAX_PPS, Math.max(MIN_PPS, pps));
}

function snap(ms: number): number {
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  return Math.min(MAX_MS, Math.round(ms / SNAP_MS) * SNAP_MS);
}
const delta = (dx: number, pps: number) => (!Number.isFinite(dx) || !Number.isFinite(pps) || pps <= 0 ? 0 : (dx / pps) * 1000);

/** The delay after dragging a bar's body `dx` px. */
export function draggedDelay(delayMs: number, dx: number, pps: number): number {
  return snap(delayMs + delta(dx, pps));
}

/** The duration after dragging a bar's right edge `dx` px (the bar shows `factor` iterations). */
export function draggedDuration(durationMs: number, dx: number, pps: number, factor = 1): number {
  const f = Number.isFinite(factor) && factor >= 1 ? factor : 1;
  return Math.max(MIN_DURATION_MS, snap(durationMs + delta(dx, pps) / f));
}

/** `Start: 0.50s, End: 2.50s`. */
export const barLabel = (b: Bar) => `Start: ${b.start.toFixed(2)}s, End: ${(b.start + b.span).toFixed(2)}s`;

/** Seconds as the Timing popover shows them (`0.5`, `2`). */
export const seconds = (ms: number) => Math.round(ms / 10) / 100;
