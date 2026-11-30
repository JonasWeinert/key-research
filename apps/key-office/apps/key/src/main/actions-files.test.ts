import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
vi.mock("electron", () => ({ dialog: { showOpenDialog: vi.fn() } }));
import { ActionCatalogueService } from "./actions";
import { LinkedFolders } from "./linked-folders";

// Item 13: a typed folder action keeps main's watcher follow-up, like the legacy IPC path.
const desktop = JSON.parse(readFileSync(new URL("../../../../../../crates/key-actions/fixtures/desktop.json", import.meta.url), "utf8"));
let folders: LinkedFolders | undefined;
afterEach(() => { folders?.close(); folders = undefined; });

function fixture() {
  const host = vi.fn(async (command: string, args: Record<string, unknown>) => {
    if (command === "store_linked_folders") return [{ id: "d", path: "/nowhere/linked-folder", tracked: false, missing: true }];
    return { id: (args as { id?: string }).id ?? "new", tracked: false };
  });
  const changed = vi.fn();
  folders = new LinkedFolders((command, args, workspaceId) => host(command, args).then(value => { calls.push([command, workspaceId]); return value as never; }), () => [], changed);
  const calls: [string, string][] = [];
  return { host, changed, calls };
}

it("follows a folder change after the typed action completes, before it answers", async () => {
  const legacy = fixture();
  await folders!.handle("store_linked_set", { id: "d", tracked: false }, "one");
  const legacyCalls = [...legacy.calls], legacyChanged = legacy.changed.mock.calls;
  folders!.close();

  const typed = fixture();
  const order: string[] = [];
  const service = new ActionCatalogueService({
    desktop: async (command, args, workspaceId) => {
      if (command === "actions_list") return desktop;
      const params = (args as { params: Record<string, unknown> }).params;
      const { workspaceId: _ws, ...rest } = params;
      const result = await typed.host("store_linked_set", rest); typed.calls.push(["store_linked_set", workspaceId]);
      return { ok: true, result, dispatch: { command: "store_linked_set", args: rest } } as never;
    },
    office: { list: vi.fn(), run: vi.fn() },
    completed: async (dispatch, workspaceId, result) => { await folders!.afterCommand(dispatch.command, dispatch.args, result, workspaceId); order.push("followed"); },
  });
  const answer = service.run("library.folder.set", { workspaceId: "one", id: "d", tracked: false }).then(value => { order.push("answered"); return value; });
  expect(await answer).toEqual({ id: "d", tracked: false });
  expect(order).toEqual(["followed", "answered"]);
  expect(typed.calls).toEqual(legacyCalls);
  expect(typed.changed.mock.calls).toEqual(legacyChanged);
  expect(legacyChanged).toEqual([[{ workspaceId: "one", folderId: "d" }]]);
});

it("leaves other commands to the ordinary notifications", async () => {
  const typed = fixture();
  await folders!.afterCommand("store_linked_entries", { folderId: "d" }, {}, "one");
  await folders!.afterCommand("store_linked_priority", { id: "f" }, true, "one");
  expect(typed.host).not.toHaveBeenCalled(); expect(typed.changed).not.toHaveBeenCalled();
});
