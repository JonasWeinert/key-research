// The caret: glides and fades like Word's (ported from crates/ui-egui/src/caret_glide.rs).
// - A key or typing moves it: it glides from where it was heading to its new place in 100 ms on
//   Word's curve, cubic-bezier(0, 0, 0, 1), and fades in from however visible it was.
// - A click moves it: no glide, it fades in at its new place.
// - The view changed (zoom, layout): it is simply there, no glide, no fade.
// - The blink is a fade: on 530 ms, then 100 ms to off, off 530 ms, 100 ms to on, …
// Runs on the compositor (Web Animations), so typing never waits on a JS animation frame.

/** Glide and fade duration, ms. */
export const GLIDE_MS = 100;
/** On (and off) time of the blink, ms. */
export const BLINK_MS = 530;
const EASE = "cubic-bezier(0, 0, 0, 1)";
const OFFSCREEN_SLACK = 48;

export type CaretCause = "keys" | "pointer" | "command" | "view";

export interface CaretTarget {
  /** Content px of the caret's top. */
  x: number;
  y: number;
  h: number;
  w: number;
  /** Italic slant, radians. */
  slant: number;
  /** Turned text: the caret turns this much about its foot (radians, clockwise; 0 upright). */
  turn?: number;
}

/** A resting caret's opacity `since` ms after its blink restarted (egui `blink`). */
export function blinkOpacity(since: number, fade: number): number {
  if (!Number.isFinite(since) || since < BLINK_MS) return 1;
  const phase = since % (2 * BLINK_MS);
  const on = phase < BLINK_MS;
  const into = on ? phase : phase - BLINK_MS;
  const done = fade > 0 ? Math.min(1, Math.max(0, into / fade)) : 1;
  return on ? done : 1 - done;
}

const transformOf = (t: CaretTarget) => `translate(${t.x}px, ${t.y}px)${t.turn ? ` rotate(${t.turn}rad)` : ""}${t.slant ? ` skewX(${-t.slant}rad)` : ""}`;

export class CaretView {
  readonly el: HTMLDivElement;
  private target: CaretTarget | null = null;
  private shown = false;
  private glide: Animation | null = null;
  private blink: Animation | null = null;
  private fade: Animation | null = null;
  private blinkStart = 0;
  /** File › Options › Animation (ui.caretAnimation) and reduced motion. */
  animations = true;

  constructor(parent: HTMLElement) {
    this.el = document.createElement("div");
    this.el.className = "kdx-caret";
    this.el.setAttribute("aria-hidden", "true");
    this.el.style.display = "none";
    parent.appendChild(this.el);
    const motion = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
    if (motion?.matches) this.animations = false;
  }

  /** Moves (or hides, with null) the caret. `viewport` is the visible content-px rect. */
  set(next: CaretTarget | null, cause: CaretCause, viewport: { left: number; top: number; width: number; height: number }): void {
    if (!next) {
      if (this.shown) {
        this.el.style.display = "none";
        this.stop();
      }
      this.shown = false;
      this.target = null;
      return;
    }
    const was = this.shown ? this.target : null;
    const moved = !was || Math.abs(was.x - next.x) > 0.25 || Math.abs(was.y - next.y) > 0.25 || Math.abs(was.h - next.h) > 0.25 || (was.turn ?? 0) !== (next.turn ?? 0);
    const resized = !was || was.w !== next.w || was.h !== next.h;
    this.target = next;
    if (resized) {
      this.el.style.width = `${next.w}px`;
      this.el.style.height = `${next.h}px`;
    }
    const to = transformOf(next);
    if (!this.shown) {
      this.el.style.display = "";
      this.shown = true;
    }
    if (!moved && cause !== "keys" && cause !== "pointer") {
      this.el.style.transform = to;
      return;
    }
    const now = performance.now();
    if (cause === "view") {
      this.glide?.cancel();
      this.glide = null;
      this.el.style.transform = to;
      if (!was) this.restartBlink(now, 1);
      return;
    }
    // A key or a click turns the caret on, from however visible it was.
    const visible = was ? this.opacityAt(now) : 0;
    const glide =
      this.animations && cause === "keys" && was && moved && onScreen(was, viewport) && onScreen(next, viewport);
    this.glide?.cancel();
    this.glide = null;
    this.el.style.transform = to;
    if (glide && was) {
      this.glide = this.el.animate([{ transform: transformOf(was) }, { transform: to }], { duration: GLIDE_MS, easing: EASE });
      this.glide.onfinish = () => (this.glide = null);
    }
    this.restartBlink(now, cause === "command" ? 1 : visible);
  }

  /** The caret was active (a key was pressed): keep it lit without moving it. */
  poke(): void {
    if (!this.shown) return;
    const now = performance.now();
    this.restartBlink(now, this.opacityAt(now));
  }

  destroy(): void {
    this.stop();
    this.el.remove();
  }

  private opacityAt(now: number): number {
    if (this.fade && this.fade.playState === "running") return 1;
    return blinkOpacity(now - this.blinkStart, this.animations ? GLIDE_MS : 0);
  }

  private restartBlink(now: number, from: number): void {
    this.blink?.cancel();
    this.fade?.cancel();
    this.blinkStart = now;
    const period = 2 * BLINK_MS;
    const keyframes: Keyframe[] = this.animations
      ? [
          { opacity: 1, offset: 0 },
          { opacity: 0, offset: GLIDE_MS / period },
          { opacity: 0, offset: 0.5 },
          { opacity: 1, offset: 0.5 + GLIDE_MS / period },
          { opacity: 1, offset: 1 },
        ]
      : [
          { opacity: 0, offset: 0 },
          { opacity: 0, offset: 0.5 },
          { opacity: 1, offset: 0.5 },
          { opacity: 1, offset: 1 },
        ];
    this.blink = this.el.animate(keyframes, { duration: period, delay: BLINK_MS, iterations: Infinity });
    if (this.animations && from < 0.99) {
      this.fade = this.el.animate([{ opacity: from }, { opacity: 1 }], { duration: GLIDE_MS });
      this.fade.onfinish = () => (this.fade = null);
    } else this.fade = null;
  }

  private stop(): void {
    this.glide?.cancel();
    this.blink?.cancel();
    this.fade?.cancel();
    this.glide = this.blink = this.fade = null;
  }
}

function onScreen(t: CaretTarget, v: { left: number; top: number; width: number; height: number }): boolean {
  return t.x >= v.left - OFFSCREEN_SLACK && t.x <= v.left + v.width + OFFSCREEN_SLACK && t.y + t.h >= v.top - OFFSCREEN_SLACK && t.y <= v.top + v.height + OFFSCREEN_SLACK;
}
