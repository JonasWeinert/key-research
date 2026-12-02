// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { ItemViewDrawer, LinkChips, ItemPeek } from "../ui/DatabaseItemView";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { withDatabaseActions } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";
import { popupPosition } from "../ui/database-cell-model";

const open = vi.hoisted(() => vi.fn());
vi.mock("../../../apps/key-office/apps/key/src/renderer/item-actions", async (original) => ({ ...(await original<typeof import("../../../apps/key-office/apps/key/src/renderer/item-actions")>()), openItemAt: open }));
vi.mock("../../../apps/key-office/apps/key/src/renderer/GlobalDrawer", () => ({ GlobalDrawer: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
HTMLElement.prototype.scrollIntoView = () => {};
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
afterEach(async () => { await act(async () => root.render(null)); open.mockReset(); });
const tick = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
const button = (text: string) => [...host.querySelectorAll("button")].find(item => item.textContent?.includes(text))!;

const views: Record<string, unknown> = {
  "source:s1": { item: { kind: "source", id: "s1", title: "Malaria dynamics", exists: true, detail: "pdf" }, facts: [{ label: "Year", text: "2021" }, { label: "Tags", refs: [{ kind: "tag", id: "malaria" }] }, { label: "Authors", refs: [{ kind: "person", id: "p1" }] }], resolvedRefs: [{ kind: "tag", id: "malaria", title: "malaria", exists: true }, { kind: "person", id: "p1", title: "Ada Okafor", exists: true }], outgoing: [], backlinks: [{ id: 1, from: { kind: "note", id: "n1", title: "Reading notes", exists: true }, to: { kind: "source", id: "s1", title: "Malaria dynamics", exists: true }, label: null, broken: false }] },
  "note:n1": { item: { kind: "note", id: "n1", title: "Reading notes", exists: true }, facts: [], resolvedRefs: [], outgoing: [{ id: 2, from: { kind: "note", id: "n1", title: "Reading notes", exists: true }, to: { kind: "source", id: "s1", title: "Malaria dynamics", exists: true }, label: null, broken: false }], backlinks: [] },
};
const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
  if (command === "store_item_view") { const item = args!.item as { kind: string; id: string }; return views[`${item.kind}:${item.id}`] as T; }
  if (command === "store_database_resolve") return (args!.refs as { kind: string; id: string }[]).map(ref => ({ ...ref, title: ref.id === "s1" ? "Malaria dynamics" : "Reading notes", exists: true })) as T;
  throw Error(command);
};

it("shows facts, links and backlinks, drills down with a trail and opens in a new tab", async () => {
  const run = withDatabaseActions(invoke);
  await act(async () => root.render(<ItemViewDrawer root={{ kind: "source", id: "s1" }} invoke={run} workspaceId="w" onClose={() => {}} />));
  await tick();
  expect(host.querySelector("h2")?.textContent).toBe("Malaria dynamics");
  expect(host.querySelector(".key-item-view-facts")?.textContent).toContain("2021");
  expect(host.querySelector('[aria-label="Linked from"]')?.textContent).toContain("Reading notes");
  // A document drills down; the trail leads back.
  await act(async () => button("Reading notes").click());
  await tick();
  expect(host.querySelector("h2")?.textContent).toBe("Reading notes");
  expect(host.querySelector('nav[aria-label="Item trail"]')?.textContent).toContain("Malaria dynamics");
  await act(async () => (host.querySelector('nav[aria-label="Item trail"] ol button') as HTMLButtonElement).click());
  await tick();
  expect(host.querySelector("h2")?.textContent).toBe("Malaria dynamics");
  // Entities open their own page in a new tab, as does "Open in new tab".
  await act(async () => button("malaria").click());
  expect(open).toHaveBeenCalledWith({ kind: "tag", id: "malaria" }, "tab", "malaria", "w", run);
  await act(async () => button("Open in new tab").click());
  expect(open).toHaveBeenLastCalledWith({ kind: "source", id: "s1" }, "tab", "Malaria dynamics", "w", run);
});

it("link chips drill into documents in place, open entities and ⌘-clicks in a new tab, and open collections in the library", async () => {
  const peek = vi.fn();
  const run = withDatabaseActions(invoke);
  // Shell verbs go through typed UI actions on this window.
  const key = (window as unknown as { key: Record<string, unknown> }).key, inner = key.action as (...args: unknown[]) => Promise<unknown>;
  const ui = vi.fn(async (..._args: unknown[]) => null);
  key.actionWindowId = () => 7;
  key.action = (name: string, ...rest: unknown[]) => name.startsWith("ui.") ? ui(name, ...rest) : inner(name, ...rest);
  const refs = [{ kind: "source", id: "s1" }, { kind: "person", id: "p1" }, { kind: "collection", id: "c1" }];
  const ends = [{ kind: "source", id: "s1", title: "Malaria dynamics", exists: true }, { kind: "person", id: "p1", title: "Ada Okafor", exists: true }, { kind: "collection", id: "c1", title: "Thesis", exists: true }];
  await act(async () => root.render(<ItemPeek.Provider value={peek}><LinkChips refs={refs} ends={ends} invoke={run} workspaceId="w" /></ItemPeek.Provider>));
  await act(async () => button("Malaria dynamics").click());
  expect(peek).toHaveBeenCalledWith({ kind: "source", id: "s1" });
  expect(open).not.toHaveBeenCalled();
  await act(async () => button("Malaria dynamics").dispatchEvent(new MouseEvent("click", { bubbles: true, metaKey: true })));
  expect(open).toHaveBeenCalledWith({ kind: "source", id: "s1" }, "tab", "Malaria dynamics", "w", run);
  await act(async () => button("Ada Okafor").click());
  expect(open).toHaveBeenLastCalledWith({ kind: "person", id: "p1" }, "tab", "Ada Okafor", "w", run);
  await act(async () => button("Thesis").click());
  expect(ui).toHaveBeenCalledWith("ui.tab.open", { windowId: 7, workspaceId: "w", target: { section: "sources" } });
  expect(peek).toHaveBeenCalledTimes(1);
});

// Bug: cell popups opened at the cell's bottom-left corner, so a picker for a cell near the
// window's right or bottom edge was cut off (and the relation editor's menu with it).
it("keeps cell popups inside the window", () => {
  const viewport = { width: 800, height: 600 };
  expect(popupPosition({ left: 100, top: 100, bottom: 134 }, { width: 480, height: 440 }, viewport)).toEqual({ left: 100, top: 138, maxHeight: 440 });
  expect(popupPosition({ left: 700, top: 100, bottom: 134 }, { width: 480, height: 440 }, viewport)).toEqual({ left: 312, top: 138, maxHeight: 440 });
  // Near the bottom it opens above the cell, never over it.
  expect(popupPosition({ left: 20, top: 500, bottom: 534 }, { width: 480, height: 440 }, viewport)).toEqual({ left: 20, top: 56, maxHeight: 440 });
  // Too tall for either side: the roomier side, shortened to fit.
  expect(popupPosition({ left: 0, top: 300, bottom: 334 }, { width: 480, height: 560 }, viewport)).toEqual({ left: 8, top: 8, maxHeight: 288 });
  expect(popupPosition({ left: 0, top: 200, bottom: 234 }, { width: 480, height: 560 }, viewport)).toEqual({ left: 8, top: 238, maxHeight: 354 });
});
