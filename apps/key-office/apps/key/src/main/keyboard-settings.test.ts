import { expect, it, vi } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
vi.mock("electron", () => ({ app: { getPath: () => tmpdir() }, nativeTheme: {} }));
vi.mock("./app-notices", () => ({ isTestRun: () => true }));
import { AppSettingsStore } from "./app-settings";
it("round-trips command remaps, disabled bindings and Vim preferences on disk", async () => {
  const folder = await mkdtemp(join(tmpdir(), "a5-settings-")), path = join(folder, "settings.json");
  try {
    const store = new AppSettingsStore(path); await store.load();
    await store.update({ keyboard: { vim: true, keymap: { "source.copy": ["shift+mod+c"], off: [] } } });
    const loaded = await new AppSettingsStore(path).load();
    expect(loaded.keyboard).toEqual({ vim: true, keymap: { "source.copy": ["Mod+Shift+c"], off: [] } });
    expect(JSON.parse(await readFile(path, "utf8")).keyboard).toEqual(loaded.keyboard);
    await writeFile(path, JSON.stringify({ theme: "dark" }));
    expect((await new AppSettingsStore(path).load()).keyboard).toEqual({ keymap: {}, vim: false });
  } finally { await rm(folder, { recursive: true, force: true }); }
});
