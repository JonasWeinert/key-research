// @vitest-environment jsdom
// Item 13b: the source move on its real calls. Linked folders and a linked file's page are
// org.key.files' (plugins/org.key.files/tests/linked-folders.test.tsx).
// One fake host answers the legacy commands and their typed actions; unless B1_LEGACY is set,
// the migrated legacy commands are refused (see test-action-host.ts).
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const menus = vi.hoisted(() => [] as { label: string; run?: () => void }[][]);
vi.mock("../../../apps/key-office/apps/key/src/renderer/item-ui", async original => ({ ...(await original<typeof import("../../../apps/key-office/apps/key/src/renderer/item-ui")>()), showMenu: (request: { entries: ({ label: string; run?: () => void } | "-")[] }) => { menus.push(request.entries.filter(e => e !== "-") as never); } }));
import { moveSource, resolveConflicts, sourceConflicts } from "../ui/source-move";
import { actionHost, FOLDER_ROUTES } from "../../../apps/key-office/apps/key/src/renderer/test-action-host";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const ws = "folders-workspace";
const folder = { id: "d1", name: "Research data", path: "/data/research", tracked: true, indexed: false, missing: false, files: 2, pendingFiles: 0 };
const file = { id: "f1", folderId: "d1", path: "notes/plan.md", name: "plan.md", absPath: "/data/research/notes/plan.md", kind: "markdown", size: 120, mtime: 5, missing: false };
let root: Root, container: HTMLDivElement;
function host(extra: Record<string, unknown> = {}) {
  const calls: { command: string; args: Record<string, unknown>; workspace?: string }[] = [];
  const answer = vi.fn(async (command: string, args: Record<string, unknown> = {}, workspace?: string) => {
    calls.push({ command, args: structuredClone(args), workspace });
    if (command in extra) { const reply = extra[command]; return typeof reply === "function" ? reply(args) : structuredClone(reply); }
    switch (command) {
      case "store_linked_folders": return [structuredClone(folder)];
      case "store_linked_entries": return { dirs: [{ path: "notes", name: "notes" }], files: [{ ...file, path: "readme.md", name: "readme.md", id: "" }], truncated: false };
      case "store_linked_file": return args.id === file.id ? structuredClone(file) : null;
      case "store_linked_priority": return true;
      case "store_linked_set": return { ...folder, ...args };
      case "store_linked_unlink": return null;
      case "store_linked_file_at": return { ...file, id: "f2", path: args.path, name: String(args.path) };
      case "source_ingest": return { state: "library", source: { id: "s1" }, sourceId: "s1", created: true, existed: false, matched: null, changed: [], conflicts: [] };
      case "source_conflicts": return { id: args.id, title: "Work", via: null, changes: [] };
      case "source_conflicts_resolve": return { affected: 1, entry: { label: "Kept" } };
    }
    return null;
  });
  const fake = actionHost(answer as unknown as Invoke, FOLDER_ROUTES);
  fake.install({ tabAction: vi.fn(async () => null), revealPath: vi.fn(), thumbnail: vi.fn(async () => null), fileOpenIn: vi.fn(async () => null) });
  return { invoke: fake.invoke, calls, of: (command: string) => calls.filter(c => c.command === command) };
}
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
beforeEach(() => {
  menus.length = 0; localStorage.clear();
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

it("moves a work, reads a source's conflicts and resolves them in the named workspace", async () => {
  const fixture = host();
  const moved = await moveSource(ws as never, { title: "A work", doi: "" } as never, { kind: "test" } as never, { collectionId: "c1" } as never);
  expect(moved.sourceId).toBe("s1");
  expect(fixture.of("source_ingest")[0]).toEqual({ command: "source_ingest", args: { candidate: { title: "A work" }, origin: { kind: "test" }, target: { to: "library", collectionId: "c1", collections: [] }, match: "auto" }, workspace: ws });
  expect((await sourceConflicts(ws as never, "s1" as never)).id).toBe("s1");
  expect((await resolveConflicts(ws as never, "s1" as never, { title: "New" } as never, ["year"] as never)).affected).toBe(1);
  expect(fixture.of("source_conflicts_resolve")[0].args).toEqual({ id: "s1", apply: { title: "New" }, dismiss: ["year"] });
});
