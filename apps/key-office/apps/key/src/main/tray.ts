// S6: Key in the menu bar (macOS) or the notification area (Windows, Linux). With Settings ›
// General › "Show Key in the menu bar" on, an icon there offers Quick Capture, Search, the recent
// workspaces (the launcher's list) and the workspaces window; closing the last window keeps Key
// running, and on Windows and Linux minimising a window hides it there.
// The icon is the logo's mark (assets/logo/README.md, Caret K geometry), drawn here as a template
// image: one colour with alpha, so the system tints it for the menu bar's appearance.
import type { MenuItemConstructorOptions } from "electron";

export interface TrayHost {
  platform: NodeJS.Platform;
  quickCapture(): void;
  search(): void;
  /** Recent workspaces, as the launcher lists them for the Dock. */
  recent(): MenuItemConstructorOptions[];
  showWorkspaces(): void;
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
 *  chevron (M84 28 52 60 84 92, stroke 12, round caps and joins). */
function inMark(x: number, y: number): boolean {
  // The caret: a rounded rectangle whose radius is half its width, a capsule.
  const caret = Math.abs(x - 35.5) <= 5.5 && y >= 22 && y <= 98 && (y >= 27.5 && y <= 92.5 ? true : dist(x, y, 35.5, 27.5, 35.5, 92.5) <= 5.5);
  return caret || dist(x, y, 84, 28, 52, 60) <= 6 || dist(x, y, 52, 60, 84, 92) <= 6;
}

/** The mark as a `size`-pixel square bitmap (BGRA with coverage as alpha), the 120 grid's 16–104
 *  square filling it: black for a macOS template image, else one colour (`rgb`). */
export function trayBitmap(size: number, rgb: readonly [number, number, number] = [0, 0, 0]): Buffer {
  const out = Buffer.alloc(size * size * 4);
  const from = 16,
    span = 88,
    n = 4;
  for (let py = 0; py < size; py++)
    for (let px = 0; px < size; px++) {
      let hits = 0;
      for (let sy = 0; sy < n; sy++)
        for (let sx = 0; sx < n; sx++) if (inMark(from + ((px + (sx + 0.5) / n) / size) * span, from + ((py + (sy + 0.5) / n) / size) * span)) hits++;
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

type TrayLike = { setToolTip(text: string): void; setContextMenu(menu: unknown): void; destroy(): void; on(event: "click", listener: () => void): unknown };
export interface TrayDeps {
  createTray(image: unknown): TrayLike;
  image(): unknown;
  menu(template: MenuItemConstructorOptions[]): unknown;
}

/** The icon while the setting is on. */
export class KeyTray {
  private tray: TrayLike | undefined;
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
      // On Windows and Linux a click on the icon brings Key forward.
      if (this.host.platform !== "darwin") this.tray.on("click", () => this.host.show());
      this.refresh();
    } else if (!on && this.tray) {
      this.tray.destroy();
      this.tray = undefined;
    }
  }
  /** Rebuilds the menu (the recent workspaces changed). */
  refresh() {
    this.tray?.setContextMenu(this.deps.menu(trayMenu(this.host)));
  }
}
