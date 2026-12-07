// S6: Key's icon in the menu bar or notification area: its menu, the icon going with the setting,
// and the mark drawn as a template bitmap.
import { describe, expect, it, vi } from "vitest";
import { KeyTray, trayBitmap, trayMenu, type TrayHost } from "./tray";

const host = (platform: NodeJS.Platform = "darwin"): TrayHost => ({
  platform,
  quickCapture: vi.fn(),
  search: vi.fn(),
  recent: () => [{ label: "Thesis" }, { label: "Reading group" }],
  showWorkspaces: vi.fn(),
  settings: vi.fn(),
  show: vi.fn(),
  quit: vi.fn(),
});

describe("the menu bar extra", () => {
  it("offers Quick Capture, Search, the recent workspaces and the workspaces window", () => {
    const h = host();
    const menu = trayMenu(h);
    expect(menu.filter((i) => i.label).map((i) => i.label)).toEqual(["Quick Capture", "Search Everything…", "Thesis", "Reading group", "Workspaces…", "Settings…", "Quit Key"]);
    menu.find((i) => i.label === "Search Everything…")!.click!({} as never, undefined, {} as never);
    expect(h.search).toHaveBeenCalled();
    expect(trayMenu(host("win32")).at(-1)?.label).toBe("Exit Key");
  });

  it("shows the icon while the setting is on and removes it when it goes off", () => {
    const tray = { setToolTip: vi.fn(), setContextMenu: vi.fn(), destroy: vi.fn(), on: vi.fn() };
    const createTray = vi.fn(() => tray);
    const t = new KeyTray(host("linux"), { createTray, image: () => "icon", menu: (template) => template });
    t.sync(true);
    t.sync(true);
    expect(createTray).toHaveBeenCalledTimes(1);
    expect(t.shown).toBe(true);
    expect(tray.on).toHaveBeenCalledWith("click", expect.any(Function));
    t.refresh();
    expect(tray.setContextMenu).toHaveBeenCalledTimes(2);
    t.sync(false);
    expect(tray.destroy).toHaveBeenCalled();
    expect(t.shown).toBe(false);
  });

  it("draws the mark: the caret and chevron covered, the corners clear", () => {
    const size = 32;
    const bmp = trayBitmap(size);
    const alpha = (x: number, y: number) => bmp[(y * size + x) * 4 + 3];
    // The 120 grid's 16–104 square fills the bitmap: grid x 35.5 (the caret) is pixel 7, y 60 is 16.
    expect(alpha(7, 16)).toBe(255);
    // The chevron's point, grid (52, 60): pixel 13, 16.
    expect(alpha(13, 16)).toBeGreaterThan(200);
    expect(alpha(0, 0) + alpha(31, 31) + alpha(31, 0)).toBe(0);
    // Black for a template image; another colour premultiplied.
    expect(bmp[(16 * size + 7) * 4]).toBe(0);
    expect(trayBitmap(size, [0x17, 0x78, 0x78])[(16 * size + 7) * 4]).toBe(0x78);
  });
});
