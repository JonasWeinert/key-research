// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { DatabaseAutoAddSheet, DatabaseBoundSheet, ruleLabel } from "../ui/DatabaseBoundSheet";
import { DatabaseCell } from "../ui/DatabaseCell";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { withDatabaseActions, type ActionCall } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";
import { INBOX_ROUTES, typedHost } from "../../../apps/key-office/apps/key/src/renderer/test-action-host";

const notice = vi.hoisted(() => vi.fn());
vi.mock("../../../apps/key-office/apps/key/src/renderer/item-actions", async (original) => ({ ...(await original<typeof import("../../../apps/key-office/apps/key/src/renderer/item-actions")>()), toast: notice }));
vi.mock("../../../apps/key-office/apps/key/src/renderer/GlobalDrawer", () => ({ GlobalDrawer: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("../../../apps/key-office/apps/key/src/renderer/search-suggest", () => ({ default: () => <div className="filter-field" />, storeFilters: (filters: unknown[]) => filters }));
HTMLElement.prototype.scrollIntoView = () => {};
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
afterEach(async () => { await act(async () => root.render(null)); notice.mockReset(); });
const tick = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 80)); });
const button = (text: string) => [...document.querySelectorAll("button")].find(item => item.textContent?.trim() === text)!;
const find = (titles: { kind: string; id: string; title: string }[]) => ({ titles, text: [], meaning: [], pending: false, semantic: false, counts: {}, all: titles.length });
const choices = {
  kind: "source", kindLabel: "sources", present: false,
  all: { id: "all", label: "All sources", kind: "source", filters: [], count: 40 },
  subsets: [{ id: "venue", label: "From The Lancet", kind: "source", filters: [{ field: "venue", op: "is", value: "v1", label: "The Lancet", scope: "Journal" }], count: 6 }],
};

// Search everywhere runs through its typed action (legacy store_find is refused).
function host_(calls: Record<string, unknown>[]): Invoke {
  return typedHost(raw(calls), INBOX_ROUTES);
}
function raw(calls: Record<string, unknown>[]): Invoke {
  return async <T,>(command: string, args?: Record<string, unknown>) => {
    calls.push({ command, ...args });
    if (command === "store_find") return find([{ kind: "source", id: "s1", title: "Malaria dynamics" }, { kind: "source", id: "s2", title: "Bed nets" }]) as T;
    if (command === "store_database_resolve") return [{ kind: "source", id: "s1", title: "Malaria dynamics", exists: true }] as T;
    if (command === "store_database_add_choices") return choices as T;
    if (command === "store_database_add_matching") return { matched: 6, added: ["a", "b"], revision: 3, entry: null, rule: args?.keepAdding ? { id: "r1" } : null } as T;
    if (command === "store_database_auto_add_rules") return (calls.some(call => call.command === "store_database_remove_auto_add") ? [] : [{ id: "r1", databaseId: "db", kind: "source", filters: [], label: "New sources: Journal The Lancet", createdAt: 0 }]) as T;
    if (command === "store_database_remove_auto_add") return true as T;
    throw Error(command);
  };
}

it("one picked item offers all of its kind or a subset, and keeps adding new matches", async () => {
  const calls: Record<string, unknown>[] = [], actions: ActionCall[] = [];
  const save = vi.fn(async () => {}), added = vi.fn(), close = vi.fn();
  await act(async () => root.render(<DatabaseBoundSheet invoke={withDatabaseActions(host_(calls), actions)} workspaceId="w" databaseId="db" onSave={save} onAdded={added} onClose={close} />));
  await tick();
  await act(async () => [...document.querySelectorAll<HTMLElement>(".key-link-picker-row")].find(row => row.textContent?.includes("Malaria dynamics"))!.click());
  await act(async () => button("Add").click());
  await tick();
  expect(document.querySelector("h2")?.textContent).toBe("Add “Malaria dynamics”");
  expect(document.body.textContent).toContain("From The Lancet");
  await act(async () => (document.querySelector('input[value="venue:1"]') as HTMLInputElement).click());
  await act(async () => (document.querySelector('.key-db-add-keep input') as HTMLInputElement).click());
  expect(button("Add 6 rows")).toBeDefined();
  await act(async () => button("Add 6 rows").click());
  await tick();
  const call = actions.find(item => item.name === "database.addMatching")!;
  expect(call.params).toMatchObject({ databaseId: "db", kind: "source", filters: [{ field: "venue", op: "is", value: "v1" }], keepAdding: "New sources: Journal The Lancet" });
  expect(added).toHaveBeenCalledWith(2);
  expect(save).not.toHaveBeenCalled();
  expect(notice).toHaveBeenCalledWith("Added 2 rows. New matches will be added too.");
});

it("adds only the one item as a row when asked, and several picked items as they are", async () => {
  const calls: Record<string, unknown>[] = [];
  const save = vi.fn(async () => {}), close = vi.fn();
  await act(async () => root.render(<DatabaseBoundSheet invoke={withDatabaseActions(host_(calls))} workspaceId="w" databaseId="db" onSave={save} onClose={close} />));
  await tick();
  await act(async () => document.querySelector<HTMLElement>(".key-link-picker-row")!.click());
  await act(async () => button("Add").click());
  await tick();
  await act(async () => button("Add 1 row").click());
  expect(save).toHaveBeenCalledWith([{ kind: "source", id: "s1" }]);
  save.mockClear();
  await act(async () => root.render(null));
  await act(async () => root.render(<DatabaseBoundSheet invoke={withDatabaseActions(host_(calls))} workspaceId="w" databaseId="db" onSave={save} onClose={close} />));
  await tick();
  for (const row of [...document.querySelectorAll<HTMLElement>(".key-link-picker-row")]) await act(async () => row.click());
  await act(async () => button("Add").click());
  await tick();
  expect(save).toHaveBeenCalledWith([{ kind: "source", id: "s1" }, { kind: "source", id: "s2" }]);
});

it("lists auto-add rules and removes one", async () => {
  const calls: Record<string, unknown>[] = [];
  await act(async () => root.render(<DatabaseAutoAddSheet workspaceId="w" databaseId="db" onClose={() => {}} />));
  withDatabaseActions(host_(calls));
  await act(async () => root.render(null));
  await act(async () => root.render(<DatabaseAutoAddSheet workspaceId="w" databaseId="db" onClose={() => {}} />));
  await tick();
  expect(document.body.textContent).toContain("New sources: Journal The Lancet");
  await act(async () => (document.querySelector('[aria-label="Remove New sources: Journal The Lancet"]') as HTMLButtonElement).click());
  await tick();
  expect(calls.some(call => call.command === "store_database_remove_auto_add" && call.ruleId === "r1")).toBe(true);
  expect(document.body.textContent).toContain("No rules yet");
  expect(ruleLabel({ label: "All sources", filters: [] }, "sources", [])).toBe("New sources");
});

it("attaches links to any cell with ⌘K and shows them as chips after the value", async () => {
  const calls: Record<string, unknown>[] = [];
  const links = vi.fn(async () => ({}));
  const row = { id: "r", rank: "A", subject: null, cells: { notes: "Compare", $links: { notes: [{ kind: "source", id: "s1" }] } }, revision: 1, createdAt: 0, updatedAt: 0 };
  const props = { column: { id: "notes", name: "Notes", type: "text", config: {} }, row, position: { row: 0, column: 0 }, onSelect: () => {}, onMove: () => {}, onReturn: () => {}, onCommit: async () => ({}), invoke: withDatabaseActions(host_(calls)), workspaceId: "w", refs: [{ kind: "source", id: "s1", title: "Malaria dynamics", exists: true }], onLinks: links };
  await act(async () => root.render(<DatabaseCell {...props} />));
  expect(host.querySelector(".key-db-linked-cell")?.textContent).toContain("Compare");
  expect(host.querySelector(".key-db-link-chips")?.textContent).toContain("Malaria dynamics");
  const cell = host.querySelector<HTMLElement>(".key-db-cell-button")!;
  await act(async () => { cell.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true })); });
  await tick();
  expect(document.querySelector(".key-link-picker")).not.toBeNull();
  await act(async () => [...document.querySelectorAll<HTMLElement>(".key-link-picker-row")].find(r => r.textContent?.includes("Bed nets"))!.click());
  await act(async () => button("Done").click());
  expect(links).toHaveBeenCalledWith([{ kind: "source", id: "s1" }, { kind: "source", id: "s2" }]);
  // A relation column keeps its links as its value: no second set of links.
  await act(async () => root.render(<DatabaseCell {...props} column={{ id: "rel", name: "Related", type: "relation", config: {} }} onLinks={undefined} />));
  expect(host.querySelector(".key-db-link-add")).toBeNull();
});
