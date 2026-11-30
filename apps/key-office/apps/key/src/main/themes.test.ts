// Themes through the real kernel (K10): choosing, refusing, fonts served only from inside the
// package, live broadcast to every Key window, and the colours the add-on's panel gets.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { WebContents } from "electron";
import { KernelClient } from "./kernel/client";
import { EventBus } from "./kernel/bus";
import { kernelTestExecutable, repository } from "./kernel/test-paths";
import { KEY_THEME, ThemeService, keyPages, themeChoice } from "./themes";

vi.mock("electron", () => ({}));

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

function setup() {
  const dataDir = mkdtempSync(join(tmpdir(), "key-themes-"));
  dirs.push(dataDir);
  const client = new KernelClient({ executable: kernelTestExecutable(), dataDir, plugins: join(repository, "plugins/first-party") });
  const sent: [string, unknown][] = [];
  const window = { isDestroyed: () => false, send: (channel: string, value: unknown) => sent.push([channel, value]) } as unknown as WebContents;
  // As in index.ts: the theme travels as the live event `theme.changed` on main's bus.
  const bus = new EventBus(() => client);
  const live: string[] = [];
  const service: ThemeService = new ThemeService({ kernel: () => client, targets: () => [window], publish: (theme) => bus.live("theme.changed", theme) });
  bus.on((event) => { live.push(event.name); service.send(event.payload as never); }, (event) => event.name === "theme.changed");
  client.onEvent((name) => service.kernelEvent(name));
  return { client, service, sent, live };
}

describe("themes through the kernel", () => {
  it("lists, chooses, serves package fonts only, and falls back when the plugin turns off", async () => {
    const { client, service, sent, live } = setup();
    try {
      const list = await service.list();
      expect(list.themes.map((t) => t.title)).toEqual(["High contrast", "Paper"]);
      expect(list.active).toBeNull();

      const paper = await service.choose({ theme: "org.key.theme-paper/paper" });
      expect(paper.id).toBe("org.key.theme-paper/paper");
      expect(paper.css).toContain("--kx-font-serif: \"Source Serif 4\"");
      expect(paper.fonts).toHaveLength(4);
      for (const f of paper.fonts) {
        expect(f.url).toMatch(/^key-media:\/\/theme-fonts\/[0-9a-f]{32}\.ttf$/);
        const file = service.font(f.url.split("/").pop()!);
        expect(file?.path.startsWith(join(repository, "plugins/first-party/org.key.theme-paper/"))).toBe(true);
        expect(file?.type).toBe("font/ttf");
      }
      expect(service.font("0".repeat(32) + ".ttf")).toBeUndefined();
      expect(service.font("../../etc/passwd")).toBeUndefined();
      // Every Key window hears about it at once.
      expect(sent.at(-1)).toEqual(["theme-changed", expect.objectContaining({ id: "org.key.theme-paper/paper" })]);
      expect(live).toContain("theme.changed");
      // A live event, never a journaled fact: the kernel accepts the name for live delivery.
      await expect(client.invoke("events.live", { name: "theme.changed" })).resolves.toBeDefined();
      expect(await service.extensionTheme()).toMatchObject({ id: "org.key.theme-paper/paper", colors: { light: { "kx-bg": "#f7f2e8" }, dark: { "kx-bg": "#1f1b16" } } });

      await expect(service.choose({ theme: "org.key.theme-paper/missing" })).rejects.toThrow(/No theme/);

      // Turning Paper off reaches every window as Key's own theme, without a reload.
      sent.length = 0;
      await client.disable("org.key.theme-paper");
      await vi.waitFor(() => expect(sent.some(([, t]) => (t as { id: string | null }).id === null)).toBe(true));
      const fallback = await service.active();
      expect(fallback).toMatchObject({ id: null, css: "", fonts: [] });
      expect(fallback.problem).toMatch(/plugin is off/);

      const contrast = await service.choose({ theme: "org.key.theme-contrast/high-contrast", density: "comfortable" });
      expect(contrast).toMatchObject({ id: "org.key.theme-contrast/high-contrast", density: "comfortable", fonts: [] });
    } finally {
      await client.shutdown();
    }
  });

  it("keeps Key's theme while the kernel is not running", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "key-themes-"));
    dirs.push(dataDir);
    const dead = new KernelClient({ executable: join(dataDir, "missing"), dataDir, plugins: join(repository, "plugins/first-party") });
    const service = new ThemeService({ kernel: () => dead, targets: () => [] });
    expect(await service.active()).toEqual(KEY_THEME);
  });

  it("checks requests before they reach the kernel", () => {
    expect(themeChoice({ theme: null })).toEqual({ theme: null });
    expect(themeChoice({ theme: "org.key.theme-paper/paper", density: "compact" })).toEqual({ theme: "org.key.theme-paper/paper", density: "compact" });
    expect(() => themeChoice({ theme: "https://evil.example/theme.json" })).toThrow();
    expect(() => themeChoice({ density: "tiny" })).toThrow();
    expect(() => themeChoice("paper")).toThrow();
  });

  it("sends themes only to Key's own pages", () => {
    const page = (url: string) => ({ getURL: () => url }) as WebContents;
    const pages = [page("file:///App/out/renderer/index.html#w"), page("file:///App/out/renderer/pdf.html"), page("https://example.com/"), page("file:///Users/me/Key/.key/snapshots/a.html")];
    expect(keyPages(pages, "/App/out/renderer", undefined).map((p) => p.getURL())).toEqual(["file:///App/out/renderer/index.html#w", "file:///App/out/renderer/pdf.html"]);
    expect(keyPages([page("http://localhost:5173/#w"), page("http://localhost:51730/")], "/App/out/renderer", "http://localhost:5173")).toHaveLength(1);
  });
});
