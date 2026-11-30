// @vitest-environment jsdom
// Item 13b: linked folders, a linked file's page and the source move on their real controls.
// One fake host answers the legacy commands and their typed actions; unless B1_LEGACY is set,
// the migrated legacy commands are refused (see test-action-host.ts).
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const menus = vi.hoisted(() => [] as { label: string; run?: () => void }[][]);
vi.mock("./item-ui", async original => ({ ...(await original<typeof import("./item-ui")>()), showMenu: (request: { entries: ({ label: string; run?: () => void } | "-")[] }) => { menus.push(request.entries.filter(e => e !== "-") as never); } }));
vi.mock("./files/ConnectedTextFile", () => ({ default: ({ id }: { id: string }) => <div data-connected={id} /> }));
vi.mock("./LinkedFrom", () => ({ default: () => null }));
import LinkedFolders from "./LinkedFolders";
import LinkedFileView from "./LinkedFileView";
import { moveSource, resolveConflicts, sourceConflicts } from "./source-move";
import { actionHost, FOLDER_ROUTES } from "./test-action-host";
import type { Invoke } from "./library-api";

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

it("lists linked folders, opens a level and tracks, indexes and unlinks from the folder menu", async () => {
  const fixture = host();
  await act(async () => root.render(<LinkedFolders invoke={fixture.invoke} workspaceId={ws} />)); await flush();
  expect(fixture.of("store_linked_folders")[0]).toEqual({ command: "store_linked_folders", args: {}, workspace: ws });
  expect(container.textContent).toContain("Research data");
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Expand Research data"]')!.click()); await flush();
  expect(fixture.of("store_linked_entries")[0]).toEqual({ command: "store_linked_entries", args: { folderId: "d1", dir: "" }, workspace: ws });
  expect(container.textContent).toContain("readme.md");
  const menu = async (label: string) => {
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="More for Research data"]')!.click());
    await act(async () => menus.at(-1)!.find(e => e.label.startsWith(label))!.run!()); await flush();
  };
  await menu("Tracked");
  await menu("Index for search");
  vi.stubGlobal("confirm", () => true);
  await menu("Unlink folder");
  expect(fixture.of("store_linked_set").map(c => c.args)).toEqual([{ id: "d1", tracked: false }, { id: "d1", indexed: true }]);
  expect(fixture.of("store_linked_unlink")).toEqual([{ command: "store_linked_unlink", args: { id: "d1" }, workspace: ws }]);
  expect(fixture.of("store_linked_folders").length).toBeGreaterThanOrEqual(4);
});

it("shows a linked file with its folder, asks for it to be indexed first and hands it to the editor", async () => {
  const fixture = host();
  await act(async () => root.render(<LinkedFileView invoke={fixture.invoke} workspaceId={ws} fileId="f1" />)); await flush();
  expect(fixture.of("store_linked_file")[0]).toEqual({ command: "store_linked_file", args: { id: "f1" }, workspace: ws });
  expect(fixture.of("store_linked_priority")).toEqual([{ command: "store_linked_priority", args: { id: "f1" }, workspace: ws }]);
  expect(fixture.of("store_linked_folders")).toHaveLength(1);
  expect(container.querySelector("[data-connected]")?.getAttribute("data-connected")).toBe("f1");
  expect(container.textContent).toContain("Research data");
});

it("moves a work, reads a source's conflicts and resolves them in the named workspace", async () => {
  const fixture = host();
  const moved = await moveSource(...(process.env.B1_LEGACY ? [fixture.invoke] : []) as [], ws as never, { title: "A work", doi: "" } as never, { kind: "test" } as never, { collectionId: "c1" } as never);
  expect(moved.sourceId).toBe("s1");
  expect(fixture.of("source_ingest")[0]).toEqual({ command: "source_ingest", args: { candidate: { title: "A work" }, origin: { kind: "test" }, target: { to: "library", collectionId: "c1", collections: [] }, match: "auto" }, workspace: ws });
  expect((await sourceConflicts(...(process.env.B1_LEGACY ? [fixture.invoke] : []) as [], ws as never, "s1" as never)).id).toBe("s1");
  expect((await resolveConflicts(...(process.env.B1_LEGACY ? [fixture.invoke] : []) as [], ws as never, "s1" as never, { title: "New" } as never, ["year"] as never)).affected).toBe(1);
  expect(fixture.of("source_conflicts_resolve")[0].args).toEqual({ id: "s1", apply: { title: "New" }, dismiss: ["year"] });
});
