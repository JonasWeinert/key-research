// org.key.files' watcher in main (main/watcher.ts, main/plugin.ts): a typed folder action's step
// (or the library's Documents folder) has the watcher follow, the windows hear what changed, other
// commands are left to the ordinary notifications, and the plugin's main half follows commands
// only while it runs.
import { afterEach, expect, it, vi } from "vitest";
import { LinkedFolders } from "../main/watcher";
import plugin from "../main/plugin";
import type { MainPluginContext } from "../../../apps/key-office/apps/key/src/main/app-plugins";

let folders: LinkedFolders | undefined;
afterEach(() => { folders?.close(); folders = undefined; });

function fixture() {
  const calls: [string, string][] = [];
  const host = vi.fn(async (command: string, args: Record<string, unknown>) => {
    if (command === "store_linked_folders") return [{ id: "d", path: "/nowhere/linked-folder", tracked: false, missing: true }];
    return { id: (args as { id?: string }).id ?? "new", tracked: false };
  });
  const changed = vi.fn();
  folders = new LinkedFolders((command, args, workspaceId) => host(command, args).then((value) => { calls.push([command, workspaceId]); return value as never; }), () => [], changed);
  return { host, changed, calls };
}

it("follows a folder change after a typed action's step", async () => {
  const typed = fixture();
  await folders!.afterCommand("store_linked_set", { id: "d", tracked: false }, { id: "d", tracked: false }, "one");
  expect(typed.calls).toEqual([["store_linked_folders", "one"]]);
  expect(typed.changed.mock.calls).toEqual([[{ workspaceId: "one", folderId: "d" }]]);
  // The library's Documents folder, made the first time, is watched too.
  await folders!.afterCommand("store_documents_folder", {}, { id: "docs" }, "one");
  expect(typed.changed.mock.calls.at(-1)).toEqual([{ workspaceId: "one", folderId: "docs" }]);
});

it("leaves other commands to the ordinary notifications", async () => {
  const typed = fixture();
  await folders!.afterCommand("store_linked_entries", { folderId: "d" }, {}, "one");
  await folders!.afterCommand("store_linked_priority", { id: "f" }, true, "one");
  expect(typed.host).not.toHaveBeenCalled();
  expect(typed.changed).not.toHaveBeenCalled();
});

it("follows commands only while the plugin's main half runs", async () => {
  vi.useFakeTimers();
  try {
    const listeners = new Set<(command: string, args: Record<string, unknown>, result: unknown, workspaceId: string) => void>();
    const invoke = vi.fn(async (_workspaceId: string, command: string) => (command === "store_linked_folders" ? [] : null));
    const emit = vi.fn();
    const context = {
      invoke, shownWorkspaces: () => [],
      events: { emit, on: () => () => {}, live: () => {}, fact: () => {} },
      onCommand: (listener: never) => { listeners.add(listener); return () => listeners.delete(listener); },
    } as unknown as MainPluginContext;
    const handle = await plugin.activate(context);
    for (const listener of listeners) listener("store_linked_link", { path: "/data" }, { id: "n" }, "one");
    await vi.waitFor(() => expect(emit).toHaveBeenCalledWith("linked-folders-changed", { workspaceId: "one", folderId: "n" }));
    await handle.stop();
    // The kernel's MainPlugins removes the listener with the plugin (app-plugins.ts); nothing
    // the stopped watcher held keeps a timer running.
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
