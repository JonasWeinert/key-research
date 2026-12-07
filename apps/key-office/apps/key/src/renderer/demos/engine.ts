// The mini-demo player (help, the launcher's guidance, in-context cards): a drawn HTML scene in a
// 560×350 stage, scaled in CSS alone, and a script of cursor moves, camera zooms, typing, key
// presses and state classes. Ported from docs/design/help-options (approved 2026-12-05): a missing
// target skips its step, reduced motion shows each step's end state, and `checkDemos()` checks every
// script against its scene. Scenes are in scenes.ts; their styles in demos.css.
import { glyphs, type GlyphName } from "@key-reader/ui/glyphs";
import "./demos.css";

/** One script step: an op and its arguments (["move", ".sel", "c", 700], ["step", 2] …). */
export type Step = readonly [string, ...(string | number | null)[]];
export interface Scene {
  html: string;
  /** One caption per ["step", n]. */
  caps: string[];
  steps: Step[];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const CSS_SCALE = typeof CSS !== "undefined" && CSS.supports("transform", "scale(tan(atan2(100cqw, 560px)))");

/** An icon of Key's set as markup, for scenes (ink in the text colour, the caret in the accent). */
export function ic(name: string, cls = "") {
  const g = (glyphs as Record<string, { ink?: string; caret?: string; fill?: string; magic?: string }>)[name as GlyphName];
  if (!g) return "";
  return `<svg class="i ${cls}" viewBox="0 0 16 16" aria-hidden="true">${g.ink ? `<path d="${g.ink}"/>` : ""}${g.caret ? `<path class="ca" d="${g.caret}"/>` : ""}${g.fill ? `<path class="fl" d="${g.fill}"/>` : ""}${g.magic ? `<path class="mg" d="${g.magic}"/>` : ""}</svg>`;
}
/** The Caret K mark (assets/logo/README.md). */
export const mark = (cls = "") =>
  `<svg class="mark ${cls}" viewBox="0 0 120 120" aria-hidden="true"><rect class="mk-c" x="30" y="22" width="11" height="76" rx="5.5"/><path class="mk-k" d="M84 28 52 60 84 92"/></svg>`;

/** Other apps' marks as they appear inside a scene (the scene is a picture of that app). */
const BRAND: Record<string, string> = {
  word: `<svg viewBox="0 0 32 32"><rect x="9" y="4" width="20" height="24" rx="2.5" fill="#41a5ee"/><rect x="9" y="12" width="20" height="8" fill="#2b7cd3"/><rect x="9" y="20" width="20" height="8" fill="#185abd"/><rect x="3" y="9" width="15" height="14" rx="2" fill="#103f91"/><path d="m6.2 12.5 1.7 7 1.9-6.2h1.5l1.9 6.2 1.7-7" fill="none" stroke="#fff" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/></svg>`,
  overleaf: `<svg viewBox="0 0 32 32"><path d="M27 4C15.5 5 6 10.5 6 19a8.5 8.5 0 0 0 17 0c0-3.6-1.9-6.2-4.2-7.7C20.7 8.4 23.7 6 27 4z" fill="#47a141"/><circle cx="14.5" cy="19" r="3.3" fill="#fff"/></svg>`,
  zotero: `<svg viewBox="0 0 32 32"><rect x="3" y="3" width="26" height="26" rx="6" fill="#cc2936"/><path d="M10 9.5h12.5v2L13.3 21.5h9.2v2.5H9.5v-2L18.7 12H10z" fill="#fff"/></svg>`,
  endnote: `<svg viewBox="0 0 32 32"><rect x="3" y="3" width="26" height="26" rx="6" fill="#3c3c41"/><path d="M8 11h5.5M8 16h4.5M8 21h5.5M8 11v10" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M17.5 21V11l6.5 10V11" fill="none" stroke="#e5352d" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  chrome: `<svg viewBox="0 0 32 32"><circle cx="16" cy="16" r="13" fill="#fff"/><path d="M16 16 4.74 9.5A13 13 0 0 1 27.26 9.5z" fill="#e33b2e"/><path d="M16 16 27.26 9.5A13 13 0 0 1 16 29z" fill="#fcc934"/><path d="M16 16 16 29A13 13 0 0 1 4.74 9.5z" fill="#1e8e3e"/><circle cx="16" cy="16" r="6.2" fill="#fff"/><circle cx="16" cy="16" r="4.8" fill="#1a73e8"/></svg>`,
};
export const brand = (name: string, cls = "") => `<span class="brand ${cls}" aria-hidden="true">${BRAND[name] ?? ""}</span>`;

const CURSOR = `<svg class="cur" viewBox="0 0 13 18"><path d="M1 1v13.2l3.4-3 2.2 5 2.1-.9-2.2-4.9h4.6z" fill="#111" stroke="#fff" stroke-width="1" stroke-linejoin="round"/></svg>`;

/** Plays one scene in `host` (which gets the stage); `onStep` hears each captioned step. */
export class Player {
  private tok = 0;
  private stage: HTMLElement;
  private cam: HTMLElement;
  private cur: SVGElement;
  private kc: HTMLElement;
  private ro?: ResizeObserver;
  constructor(
    private host: HTMLElement,
    private scene: Scene,
    private onStep?: (n: number) => void,
  ) {
    host.innerHTML = `<div class="stage"><div class="cam">${scene.html}${CURSOR}<div class="kcap"></div></div></div>`;
    this.stage = host.querySelector(".stage")!;
    this.cam = host.querySelector(".cam")!;
    this.cur = host.querySelector(".cur")!;
    this.kc = host.querySelector(".kcap")!;
    if (!CSS_SCALE) {
      this.ro = new ResizeObserver(() => this.stage.style.setProperty("--s", String(host.clientWidth / 560)));
      this.ro.observe(host);
    }
  }
  private reset() {
    this.cam.className = "cam";
    this.cam.style.transform = "";
    this.cur.setAttribute("class", "cur");
    this.kc.className = "kcap";
    this.cam.querySelectorAll<HTMLElement>("[data-type]").forEach((e) => {
      e.textContent = "";
      e.classList.remove("typing");
    });
    this.cur.style.left = "300px";
    this.cur.style.top = "330px";
  }
  private pt(sel: string, where: unknown): [number, number] | null {
    const el = this.cam.querySelector(sel);
    if (!el) return null;
    const c = this.cam.getBoundingClientRect(),
      k = c.width / 560 || 1,
      rs = [...el.getClientRects()];
    if (!rs.length) return null;
    const at = (x: number, y: number): [number, number] => [(x - c.left) / k, (y - c.top) / k];
    if (where === "s") return at(rs[0].left + 1, rs[0].top + rs[0].height / 2);
    const last = rs[rs.length - 1];
    if (where === "e") return at(last.right - 1, last.top + last.height / 2);
    const b = el.getBoundingClientRect();
    return at(b.left + b.width / 2, b.top + b.height / 2);
  }
  private async step([op, a, b, c]: Step, fast: boolean, t: number) {
    const w = (ms: number) => (fast ? null : sleep(ms));
    if (op === "wait") await w(Number(a));
    else if (op === "on") this.cam.classList.add(String(a));
    else if (op === "off") this.cam.classList.remove(String(a));
    else if (op === "clear") {
      const el = this.cam.querySelector(String(a));
      if (el) el.textContent = "";
    } else if (op === "zoom") {
      let tr = "";
      const at = a ? this.pt(String(a), "c") : null;
      if (a && !at) return;
      if (at) {
        const [x, y] = at,
          s = Number(b),
          cl = (v: number, lo: number) => Math.min(0, Math.max(lo, v));
        tr = `translate(${cl(280 - x * s, 560 - 560 * s)}px, ${cl(175 - y * s, 350 - 350 * s)}px) scale(${s})`;
      }
      this.cam.style.transform = tr;
      await w(850);
    } else if (op === "move") {
      const at = this.pt(String(a), b);
      if (!at) return;
      const ms = Number(c) || 700;
      this.cur.classList.add("show");
      this.cur.style.setProperty("--md", `${ms}ms`);
      this.cur.style.left = `${at[0]}px`;
      this.cur.style.top = `${at[1]}px`;
      await w(ms + 80);
    } else if (op === "down") {
      this.cur.classList.add("down");
      await w(120);
    } else if (op === "up") this.cur.classList.remove("down");
    else if (op === "click") {
      if (fast) return;
      this.cur.classList.add("down");
      const r = document.createElement("i");
      r.className = "clk";
      r.style.left = this.cur.style.left;
      r.style.top = this.cur.style.top;
      this.cam.append(r);
      setTimeout(() => r.remove(), 500);
      await sleep(150);
      this.cur.classList.remove("down");
      await sleep(200);
    } else if (op === "keys") {
      if (fast) return;
      this.kc.textContent = String(a);
      this.kc.classList.add("show");
      await sleep(750);
      this.kc.classList.remove("show");
    } else if (op === "type") {
      const el = this.cam.querySelector(String(a));
      if (!el) return;
      if (fast) return void (el.textContent = String(b));
      el.classList.add("typing");
      for (const ch of String(b)) {
        if (t !== this.tok) return;
        el.textContent += ch;
        await sleep(Number(c) || 40);
      }
      el.classList.remove("typing");
    }
  }
  /** Plays from step `from` (earlier steps jump to their end state); `all` draws the finished scene. */
  async play(from = 0, { all = false, loop = true } = {}): Promise<void> {
    const t = ++this.tok;
    const still = reduced();
    this.stage.classList.add("fast");
    this.reset();
    let fast = true;
    for (const st of this.scene.steps) {
      if (t !== this.tok) return;
      if (st[0] === "step") {
        const n = Number(st[1]);
        if (!all && still && n > from) break;
        if (!all && n >= from && fast) {
          fast = false;
          this.cam.getBoundingClientRect();
          this.stage.classList.remove("fast");
          if (still) {
            fast = true;
            this.stage.classList.add("fast");
          }
        }
        if (!all) this.onStep?.(n);
        continue;
      }
      if (all && (st[0] === "zoom" || st[0] === "move")) continue;
      await this.step(st, fast, t);
    }
    if (t !== this.tok || all || still) return;
    await sleep(1400);
    if (t === this.tok && loop) void this.play(0);
  }
  poster() {
    return this.play(0, { all: true });
  }
  stop() {
    ++this.tok;
    this.ro?.disconnect();
  }
}

/** Checks every scene's script against its scene: targets exist, typed targets take typing, steps
 *  are in order and match the captions. Returns what is wrong (empty when all is well). */
export function checkDemos(scenes: Record<string, Scene>): string[] {
  const bad: string[] = [];
  for (const [id, d] of Object.entries(scenes)) {
    const t = document.createElement("template");
    t.innerHTML = d.html;
    let next = 0;
    for (const [op, a] of d.steps) {
      if (["move", "zoom", "type", "clear"].includes(op) && a && !t.content.querySelector(String(a))) bad.push(`${id}: "${op}" has no target ${a}`);
      if (op === "type" && a && !t.content.querySelector(String(a))?.hasAttribute("data-type")) bad.push(`${id}: ${a} is typed into but lacks data-type`);
      if (op === "step" && a !== next++) bad.push(`${id}: step ${a} is out of order`);
    }
    if (next !== d.caps.length) bad.push(`${id}: ${next} steps but ${d.caps.length} captions`);
  }
  return bad;
}
