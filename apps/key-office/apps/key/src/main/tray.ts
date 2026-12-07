// S6: Key in the menu bar (macOS) or the notification area (Windows, Linux). With Settings ›
// General › "Show Key in the menu bar" on, an icon there offers Quick Capture, Search, the recent
// workspaces (the launcher's list) and the workspaces window; closing the last window keeps Key
// running, and on Windows and Linux minimising a window hides it there.
// The icon is the logo's mark (assets/logo/README.md, Caret K geometry), drawn here as a template
// image: one colour with alpha, so the system tints it for the menu bar's appearance.
// On macOS a click opens the menu bar panel (main/tray-panel.ts) and a right-click this menu. The
// icon has three states: steady; working (the caret beats while background work runs); waiting
// for you (a small dot, until the panel has been opened).
import type { MenuItemConstructorOptions } from "electron";

export interface TrayHost {
  platform: NodeJS.Platform;
  quickCapture(): void;
  search(): void;
  /** Recent workspaces, as the launcher lists them for the Dock. */
  recent(): MenuItemConstructorOptions[];
  showWorkspaces(): void;
  /** Settings, in the front window (else the workspaces window's). */
  settings(): void;
  /** macOS: the panel under the icon, opened or closed by a click. Without it a click shows the menu. */
  panel?(bounds: { x: number; y: number; width: number; height: number }): void;
  /** Brings Key forward: its front window (shown again if minimised there), else the workspaces window. */
  show(): void;
  quit(): void;
}

/** The icon's menu. */
export function trayMenu(host: TrayHost): MenuItemConstructorOptions[] {
  const recent = host.recent();
  return [
    { label: "Quick Capture", accelerator: "Control+Alt+Space", registerAccelerator: false, click: () => host.quickCapture() },
    { label: "Search Everything…", click: () => host.search() },
    { type: "separator" },
    ...(recent.length ? [...recent, { type: "separator" as const }] : []),
    { label: "Workspaces…", click: () => host.showWorkspaces() },
    { type: "separator" },
    { label: "Settings…", click: () => host.settings() },
    { label: host.platform === "darwin" ? "Quit Key" : "Exit Key", click: () => host.quit() },
  ];
}

/** The label of the setting, as each system calls the place. */
export const trayPlace = (platform: NodeJS.Platform) => (platform === "darwin" ? "menu bar" : "notification area");

const dist = (px: number, py: number, ax: number, ay: number, bx: number, by: number) => {
  const dx = bx - ax,
    dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
};
/** Whether a point of the 120 grid is inside the mark: the caret (x30 y22 w11 h76 rx5.5) or the
 *  chevron (M84 28 52 60 84 92, stroke 12, round caps and joins). `caret` scales the caret's
 *  height about its middle (the working state's beat). */
function inMark(x: number, y: number, caret = 1): boolean {
  // The caret: a rounded rectangle whose radius is half its width, a capsule.
  const half = Math.max(0, 32.5 * caret);
  const inCaret = dist(x, y, 35.5, 60 - half, 35.5, 60 + half) <= 5.5;
  return inCaret || dist(x, y, 84, 28, 52, 60) <= 6 || dist(x, y, 52, 60, 84, 92) <= 6;
}
/** The waiting-for-you dot, top right, with a clear ring between it and the mark. */
const DOT = { x: 101, y: 19, r: 10, gap: 4 };
function coverage(x: number, y: number, frame: TrayFrame): boolean {
  if (frame.dot) {
    const d = Math.hypot(x - DOT.x, y - DOT.y);
    if (d <= DOT.r) return true;
    if (d <= DOT.r + DOT.gap) return false;
  }
  return inMark(x, y, frame.caret);
}
/** One drawing of the icon: the caret's height (1 at rest) and whether the dot shows. */
export interface TrayFrame {
  caret?: number;
  dot?: boolean;
}
/** The working state's beat: the caret's heights, one per frame, as the prototype's caretbeat. */
export const TRAY_BEAT = [1, 0.86, 0.7, 0.58, 0.5, 0.58, 0.7, 0.86];
export const TRAY_BEAT_MS = 150;

/** The mark as a `size`-pixel square bitmap (BGRA with coverage as alpha), the 120 grid's 16–104
 *  square filling it: black for a macOS template image, else one colour (`rgb`). */
export function trayBitmap(size: number, rgb: readonly [number, number, number] = [0, 0, 0], frame: TrayFrame = {}): Buffer {
  const out = Buffer.alloc(size * size * 4);
  const from = 16,
    span = 88,
    n = 4;
  for (let py = 0; py < size; py++)
    for (let px = 0; px < size; px++) {
      let hits = 0;
      for (let sy = 0; sy < n; sy++)
        for (let sx = 0; sx < n; sx++) if (coverage(from + ((px + (sx + 0.5) / n) / size) * span, from + ((py + (sy + 0.5) / n) / size) * span, frame)) hits++;
      const at = (py * size + px) * 4;
      const alpha = hits / (n * n);
      // Premultiplied, as the system's bitmaps are.
      out[at] = Math.round(rgb[2] * alpha);
      out[at + 1] = Math.round(rgb[1] * alpha);
      out[at + 2] = Math.round(rgb[0] * alpha);
      out[at + 3] = Math.round(alpha * 255);
    }
  return out;
}

type Bounds = { x: number; y: number; width: number; height: number };
type TrayLike = {
  setToolTip(text: string): void;
  setContextMenu(menu: unknown): void;
  destroy(): void;
  on(event: "click" | "right-click", listener: () => void): unknown;
  setImage?(image: unknown): void;
  popUpContextMenu?(menu?: unknown): void;
  getBounds?(): Bounds;
};
export interface TrayDeps {
  createTray(image: unknown): TrayLike;
  image(frame?: TrayFrame): unknown;
  menu(template: MenuItemConstructorOptions[]): unknown;
}
/** What the icon shows: background work running, and something waiting for the person. */
export interface TrayState {
  working: boolean;
  waiting: boolean;
}

/** The icon while the setting is on. */
export class KeyTray {
  private tray: TrayLike | undefined;
  private state: TrayState = { working: false, waiting: false };
  private beat: ReturnType<typeof setInterval> | undefined;
  private at = 0;
  private readonly images = new Map<string, unknown>();
  constructor(
    private readonly host: TrayHost,
    private readonly deps: TrayDeps,
  ) {}
  get shown() {
    return !!this.tray;
  }
  /** Shows or removes the icon to match the setting. */
  sync(on: boolean) {
    if (on && !this.tray) {
      this.tray = this.deps.createTray(this.deps.image());
      this.tray.setToolTip("Key");
      if (this.panelled) {
        // macOS: a click opens the panel under the icon, a right-click the menu.
        const tray = this.tray;
        tray.on("click", () => this.host.panel!(tray.getBounds!()));
        tray.on("right-click", () => tray.popUpContextMenu!(this.deps.menu(trayMenu(this.host))));
      } else if (this.host.platform !== "darwin") this.tray.on("click", () => this.host.show());
      this.refresh();
      this.draw();
    } else if (!on && this.tray) {
      this.stopBeat();
      this.tray.destroy();
      this.tray = undefined;
    }
  }
  /** Whether the icon opens the panel: on macOS, when the host offers one. */
  private get panelled() {
    return this.host.platform === "darwin" && !!this.host.panel && !!this.tray?.getBounds && !!this.tray.popUpContextMenu;
  }
  /** Rebuilds the menu (the recent workspaces changed). With the panel the menu is built when
   *  the right-click asks for it. */
  refresh() {
    if (this.tray && !this.panelled) this.tray.setContextMenu(this.deps.menu(trayMenu(this.host)));
  }
  /** The icon's state: the caret beats only while work runs, and the timer stops when it ends. */
  setState(next: TrayState) {
    if (next.working === this.state.working && next.waiting === this.state.waiting) return;
    this.state = { ...next };
    if (next.working && !this.beat && this.tray?.setImage) {
      this.beat = setInterval(() => {
        this.at = (this.at + 1) % TRAY_BEAT.length;
        this.draw();
      }, TRAY_BEAT_MS);
    } else if (!next.working) this.stopBeat();
    this.draw();
    this.tray?.setToolTip(next.waiting ? "Key: something needs you" : next.working ? "Key: working in the background" : "Key");
  }
  private stopBeat() {
    if (this.beat) clearInterval(this.beat);
    this.beat = undefined;
    this.at = 0;
  }
  private draw() {
    if (!this.tray?.setImage) return;
    const caret = this.state.working ? TRAY_BEAT[this.at] : 1;
    const key = `${caret}:${this.state.waiting}`;
    let image = this.images.get(key);
    if (!image) this.images.set(key, (image = this.deps.image({ caret, dot: this.state.waiting })));
    this.tray.setImage(image);
  }
}
