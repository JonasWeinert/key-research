import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { FileOpenIn } from "./file-open-in";
it("discovers editors without launching and remembers successful choices per type", async () => {
  const dir = await mkdtemp(join(tmpdir(), "key-open-in-"));
  try {
    const launch = vi.fn(async () => {}), openDefault = vi.fn(async () => {}), reveal = vi.fn();
    const options = { settings: join(dir, "choices.json"), roots: ["/Applications"], platform: "darwin", list: async () => ["Cursor.app", "TextEdit.app", "Unknown.app", "PyCharm CE.app"], launch, openDefault, reveal };
    const service = new FileOpenIn(options);
    const menu = await service.menu("/project/file.PY");
    expect(menu.apps.map((a) => a.title)).toEqual(["Default app", "Show in Finder", "Cursor", "TextEdit", "PyCharm CE"]);
    expect(launch).not.toHaveBeenCalled();
    const path = "/project/a 'quoted';$(touch bad).py";
    await service.open(path, "/Applications/Cursor.app");
    expect(launch).toHaveBeenCalledWith("/Applications/Cursor.app", path);
    expect((await new FileOpenIn(options).menu("/project/other.PY")).preferred).toBe("/Applications/Cursor.app");
    expect((await service.menu("/project/other.txt")).preferred).toBe("default");
    await expect(service.open(path, "/arbitrary/evil.app")).rejects.toThrow("no longer installed");
    await service.open(path, "finder"); expect(reveal).toHaveBeenCalledWith(path);
    expect((await service.menu(path)).preferred).toBe("/Applications/Cursor.app");
  } finally { await rm(dir, { recursive: true, force: true }); }
});
