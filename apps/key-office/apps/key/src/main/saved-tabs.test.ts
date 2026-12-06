// A window restores a saved tab through its item's typed read: kept when the item is there,
// dropped when it is gone, and kept (as a "turned off" tab) while its plugin is off.
import { describe, expect, it, vi } from "vitest";
import { ActionRunError } from "../shared/actions";
import { SAVED_TAB_READS, savedTabItem } from "./saved-tabs";

const refused = (action: string) => Promise.reject(new ActionRunError({ action, code: "plugin_disabled", message: "Canvas is turned off in Settings › Plugins" }));

describe("savedTabItem", () => {
  it("asks each item's typed read, never a raw host command", async () => {
    const run = vi.fn(async () => ({ id: "x" }));
    expect(await savedTabItem(run, { section: "canvas", workspaceId: "w1", canvasId: "c1" })).toBe("there");
    expect(await savedTabItem(run, { section: "note", workspaceId: "w1", noteId: "n1" })).toBe("there");
    expect(await savedTabItem(run, { section: "webpage", workspaceId: "w1", sourceId: "s1" })).toBe("there");
    expect(run.mock.calls).toEqual([
      ["library.canvas.get", { workspaceId: "w1", id: "c1" }],
      ["note.get", { workspaceId: "w1", id: "n1" }],
      ["library.source.get", { workspaceId: "w1", id: "s1" }],
    ]);
    expect(Object.values(SAVED_TAB_READS).every(([action]) => !action.startsWith("store_"))).toBe(true);
  });

  it("keeps a turned-off plugin's tab and drops one whose item is gone", async () => {
    expect(await savedTabItem((name) => refused(name), { section: "canvas", workspaceId: "w1", canvasId: "c1" })).toBe("off");
    expect(await savedTabItem(async () => null, { section: "canvas", workspaceId: "w1", canvasId: "c1" })).toBe("gone");
    expect(await savedTabItem(() => Promise.reject(new Error("no such canvas")), { section: "canvas", workspaceId: "w1", canvasId: "c1" })).toBe("gone");
    expect(await savedTabItem(async () => ({}), { section: "canvas", workspaceId: "w1" })).toBe("gone");
  });

  it("keeps a linked file's and a terminal's tab while Files and terminal is off", async () => {
    const run = vi.fn((name: string) => refused(name));
    expect(await savedTabItem(run, { section: "file", workspaceId: "w1", fileId: "f1" })).toBe("off");
    expect(run.mock.calls).toEqual([["library.file.get", { workspaceId: "w1", id: "f1" }]]);
    expect(await savedTabItem(run, { section: "terminal", workspaceId: "w1" })).toBe("unchecked");
    expect(await savedTabItem(async () => null, { section: "file", workspaceId: "w1", fileId: "f1" })).toBe("gone");
  });

  it("leaves sections without an item to their own checks (a database search, the inbox)", async () => {
    const run = vi.fn();
    expect(await savedTabItem(run, { section: "inbox", workspaceId: "w1" })).toBe("unchecked");
    expect(await savedTabItem(run, { section: "databases", workspaceId: "w1" })).toBe("unchecked");
    expect(run).not.toHaveBeenCalled();
  });
});
