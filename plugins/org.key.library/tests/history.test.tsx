// @vitest-environment jsdom
// The change history (history v2): a source page's History section lists the item's changes with
// the values they wrote and undoes one on its own or rolls back (one history.rollback) after a
// sheet asks; the workspace's History view filters and pages by history.list's cursor; Workspace
// Settings › History reads and saves how long changes are kept.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GlobalDrawerHost } from "../../../apps/key-office/apps/key/src/renderer/GlobalDrawer";
import { SourceHistory } from "../ui/source-history";
import HistoryPage from "../ui/HistoryPage";
import { HistorySettingsPage } from "../ui/history-settings";
import { NO_FILTER, filterHistory, forgetOptional, type JournalEntry } from "../ui/history-model";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const NOW = Date.now();
type Call = { name: string; params: Record<string, unknown> };
let calls: Call[] = [];
let journal: JournalEntry[] = [];
let offered: string[] = [];
let rollbackConflicts = 0;
let settings: Record<string, unknown> = {};
const entry = (seq: number, patch: Partial<JournalEntry> = {}): JournalEntry => ({ seq, kind: "edit", label: `Change ${seq}`, count: 1, createdAt: NOW - (100 - seq) * 60_000, ids: ["s1"], undone: false, actor: null, pinned: false, ...patch });

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  calls = [];
  offered = [];
  rollbackConflicts = 0;
  settings = { keepDays: 365, maxBytes: 1 << 30, compactAfterDays: 30 };
  forgetOptional();
  (globalThis as { window: { key?: object } }).window.key = {
    on: () => () => {},
    actionWindowId: () => 1,
    actions: async () => ({ version: 1, actions: offered.map((name) => ({ name })) }),
    action: vi.fn(async (name: string, params: Record<string, unknown>) => {
      calls.push({ name, params });
      if (name.startsWith("ui.")) return name === "ui.overlay.open" ? { frames: [] } : null;
      if (name === "history.list") {
        const found = journal.filter((e) => (!params.sourceId || e.ids.includes(params.sourceId as string)) && (params.before == null || e.seq < Number(params.before)));
        const entries = found.slice(0, Number(params.limit ?? 20));
        return { undo: null, redo: null, entries, next: found.length > entries.length && entries.length ? entries.at(-1)!.seq : null };
      }
      if (name === "history.rollback") {
        if (rollbackConflicts && !params.force)
          return { entry: null, conflicts: Array.from({ length: rollbackConflicts }, () => ({ id: "s1", field: "title", expected: "A", current: "B" })), undone: [], outside: [], state: {} };
        const later = journal.filter((e) => e.seq > Number(params.seq) && !e.undone && (!params.sourceId || e.ids.includes(params.sourceId as string)));
        later.forEach((e) => (e.undone = true));
        return { entry: entry(999, { kind: "rollback" }), conflicts: [], undone: later.map((e) => e.seq), outside: [], state: {} };
      }
      if (name === "history.undoEntry") {
        const e = journal.find((x) => x.seq === params.seq);
        if (e) e.undone = true;
        return { entry: e ?? null, state: {} };
      }
      if (name === "history.pin") {
        const e = journal.find((x) => x.seq === params.seq);
        if (e) e.pinned = params.pinned as boolean;
        return true;
      }
      if (name === "library.source.list") return { items: (params.ids as string[]).map((id) => ({ id, title: id === "s2" ? "Peer effects" : `Work ${id}` })), total: 0, nextOffset: null, counts: {} };
      if (name === "agent.threads") return [];
      if (name === "history.settings.get") return settings;
      if (name === "history.settings.set") {
        const { workspaceId: _w, ...next } = params;
        settings = next;
        return settings;
      }
      if (name === "history.stats") return { entries: 1234, pinned: 2, bytes: 5 * 1024 * 1024, oldest: Date.parse("2026-03-04T12:00:00Z") };
      return null;
    }),
  };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 30))));
const rows = () => [...document.querySelectorAll<HTMLLIElement>(".kx-history-row")];
const button = (scope: ParentNode, label: string) => [...scope.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === label || b.textContent === label);
const click = (el: HTMLElement | undefined) => act(async () => el!.click());
const choose = (select: HTMLSelectElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, value);
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });

it("lists an item's changes newest first, undoes one on its own and rolls back after asking", async () => {
  journal = [entry(12, { actor: "agent:t1", label: "Set the DOI" }), entry(11, { ids: ["s1", "s2"], count: 2, label: "Tag 2 sources" }), entry(10, { label: "Edit title" }), entry(9, { ids: ["s2"] })];
  await act(async () =>
    root.render(
      <>
        <SourceHistory workspaceId="w1" sourceId="s1" open onOpen={() => {}} />
        <GlobalDrawerHost />
      </>,
    ),
  );
  await settle();
  expect(calls.find((c) => c.name === "history.list")?.params).toMatchObject({ workspaceId: "w1", sourceId: "s1" });
  expect(rows().map((r) => r.querySelector(".kx-history-label")?.textContent)).toEqual(["Set the DOI", "Tag 2 sources", "Edit title"]);
  expect(rows()[0].querySelector(".kx-history-meta")?.textContent).toMatch(/^The agent · Edit · /);
  expect(rows()[2].querySelector(".kx-history-meta")?.textContent).toMatch(/^You · Edit · /);
  // One tab stop, positions for assistive tech.
  expect(rows().map((r) => r.tabIndex)).toEqual([0, -1, -1]);
  expect(rows()[1].getAttribute("aria-posinset")).toBe("2");
  // No pin without history.pin.
  expect(document.querySelector(".kx-history-pin")).toBeNull();

  calls = [];
  await click(button(rows()[2], "Undo “Edit title”"));
  await settle();
  expect(calls.filter((c) => c.name.startsWith("history.") && c.name !== "history.list").map((c) => [c.name, c.params.seq])).toEqual([["history.undoEntry", 10]]);
  expect(rows()[2].dataset.undone).toBe("true");
  expect(button(rows()[2], "Apply “Edit title” again")).toBeTruthy();

  // Roll back to the oldest live change: a sheet first, nothing undone until it is confirmed.
  journal[2].undone = false;
  await settle();
  calls = [];
  await click(button(rows()[2], "Roll back to “Edit title”"));
  await settle();
  const sheet = document.querySelector<HTMLFormElement>(".kx-history-sheet")!;
  expect(sheet).toBeTruthy();
  expect(sheet.textContent).toContain("This undoes 2 changes made after it");
  expect(sheet.textContent).toContain("One of them also changed other items");
  expect(calls.some((c) => c.name === "history.undoEntry" || c.name === "history.rollback")).toBe(false);
  await click(button(sheet, "Roll Back"));
  await settle();
  // One step, scoped to the item: no loop of single undos.
  expect(calls.filter((c) => c.name === "history.rollback").map((c) => c.params)).toEqual([{ workspaceId: "w1", seq: 10, sourceId: "s1", force: false }]);
  expect(calls.some((c) => c.name === "history.undoEntry")).toBe(false);
  expect(rows().slice(0, 2).every((r) => r.dataset.undone === "true")).toBe(true);
});

it("asks again when rolling back would replace values changed since, and forces only when confirmed", async () => {
  journal = [entry(3), entry(2), entry(1)];
  rollbackConflicts = 2;
  await act(async () =>
    root.render(
      <>
        <SourceHistory workspaceId="w1" sourceId="s1" open onOpen={() => {}} />
        <GlobalDrawerHost />
      </>,
    ),
  );
  await settle();
  await click(button(rows()[2], "Roll back to “Change 1”"));
  await settle();
  await click(button(document.querySelector<HTMLFormElement>(".kx-history-sheet")!, "Roll Back"));
  await settle();
  const sheet = document.querySelector<HTMLFormElement>(".kx-history-sheet")!;
  expect(sheet.textContent).toContain("2 values have changed since. Rolling back replaces them.");
  expect(journal.some((e) => e.undone)).toBe(false);
  await click(button(sheet, "Roll Back"));
  await settle();
  expect(calls.filter((c) => c.name === "history.rollback").map((c) => c.params.force)).toEqual([false, true]);
  expect(journal.filter((e) => e.undone).map((e) => e.seq)).toEqual([3, 2]);
});

it("shows the values each change wrote, before and after", async () => {
  journal = [
    entry(4, {
      label: "Edit 2 sources",
      ids: ["s1", "s2"],
      changes: [
        { sourceId: "s1", field: "title", label: "title", before: "Old title", after: "New title" },
        { sourceId: "s2", field: "creators", label: "authors", before: [], after: [{ firstName: "Ada", lastName: "Lovelace" }, { literal: "WHO" }] },
        { sourceId: "s1", field: "trashedAt", label: "in the Trash", before: false, after: true },
        { table: "collections", field: "name", label: "name", before: "Reading", after: "To read" },
        { sourceId: "s1", field: "abstract", label: "abstract", before: null, after: "x".repeat(200), truncated: true },
      ],
      moreChanges: 3,
    }),
  ];
  await act(async () => root.render(<HistoryPage workspaceId="w1" />));
  await settle();
  const values = [...rows()[0].querySelectorAll(".kx-history-change")].map((li) => [
    li.querySelector(".kx-history-field")?.textContent,
    li.querySelector(".kx-history-before")?.textContent,
    li.querySelector(".kx-history-after")?.textContent,
  ]);
  expect(values).toEqual([
    ["Work s1: Title", "Old title", "New title"],
    ["Peer effects: Authors", "empty", "Ada Lovelace, WHO"],
    ["Work s1: In the Trash", "no", "yes"],
    ["Collection name", "Reading", "To read"],
  ]);
  // Read out as "from … to …"; the rest are counted.
  expect(rows()[0].querySelector(".kx-history-change")?.textContent).toBe("Work s1: Title Old title →  to New title");
  expect(rows()[0].querySelector(".kx-history-changes .kx-history-more")?.textContent).toBe("and 4 more values");
});

it("pins a change where the window offers history.pin", async () => {
  offered = ["history.pin"];
  journal = [entry(5)];
  await act(async () => root.render(<SourceHistory workspaceId="w1" sourceId="s1" open onOpen={() => {}} />));
  await settle();
  await click(button(rows()[0], "Pin “Change 5”"));
  await settle();
  expect(calls.find((c) => c.name === "history.pin")?.params).toEqual({ workspaceId: "w1", seq: 5, pinned: true });
  expect(button(rows()[0], "Unpin “Change 5”")?.getAttribute("aria-pressed")).toBe("true");
});

it("asks for nothing while the section is folded", async () => {
  journal = [entry(5)];
  await act(async () => root.render(<SourceHistory workspaceId="w1" sourceId="s1" open={false} onOpen={() => {}} />));
  await settle();
  expect(calls.some((c) => c.name === "history.list")).toBe(false);
  expect(rows()).toHaveLength(0);
});

it("filters the workspace's history and pages through it", async () => {
  journal = Array.from({ length: 120 }, (_, i) => entry(120 - i, { ids: [i % 2 ? "s2" : "s3"], kind: i % 3 ? "edit" : "trash", actor: i % 4 ? null : "agent:t1" }));
  await act(async () => root.render(<HistoryPage workspaceId="w1" />));
  await settle();
  expect(calls.find((c) => c.name === "history.list")?.params).toMatchObject({ workspaceId: "w1", limit: 50 });
  expect(rows()).toHaveLength(50);
  // More may come: the set size is not known yet.
  expect(rows()[0].getAttribute("aria-setsize")).toBe("-1");

  await click(button(document, "Show Older Changes"));
  await settle();
  // The next page from the cursor: older than the last row read, no row twice.
  expect(calls.filter((c) => c.name === "history.list").at(-1)?.params).toMatchObject({ limit: 50, before: 71 });
  expect(rows()).toHaveLength(100);
  expect(new Set(rows().map((r) => r.querySelector(".kx-history-label")?.textContent)).size).toBe(100);

  const select = (label: string) => document.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
  await choose(select("Made by"), "agent");
  expect(rows()).toHaveLength(25);
  expect(rows().every((r) => r.querySelector(".kx-history-meta")?.textContent?.startsWith("The agent"))).toBe(true);
  await choose(select("Kind of change"), "trash");
  expect(rows().every((r) => /· Trash ·/.test(r.querySelector(".kx-history-meta")?.textContent ?? ""))).toBe(true);
  expect(document.querySelector(".kx-history-count")?.textContent).toBe(`${rows().length} of 100 changes`);

  await click(button(document, "Clear"));
  const item = document.querySelector<HTMLInputElement>('input[aria-label="Item"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(item, "peer");
    item.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(rows().length).toBeGreaterThan(0);
  expect(rows().every((r) => r.querySelector(".kx-history-items")?.textContent === "Peer effects")).toBe(true);
  expect(filterHistory([entry(1, { createdAt: NOW - 10 * 86_400_000 }), entry(2)], { ...NO_FILTER, date: "week" }, new Map(), NOW).map((e) => e.seq)).toEqual([2]);

  // Clearing the filter shows the first page again; rows already read show without a new read.
  await click(button(document, "Clear"));
  const reads = calls.filter((c) => c.name === "history.list").length;
  await click(button(document, "Show Older Changes"));
  await settle();
  expect(calls.filter((c) => c.name === "history.list")).toHaveLength(reads);
  await click(button(document, "Show Older Changes"));
  await settle();
  expect(calls.filter((c) => c.name === "history.list").at(-1)?.params).toMatchObject({ limit: 50, before: 21 });
  expect(rows()).toHaveLength(120);
  // The end: no button, the set size known, and no "latest 200" note.
  expect(button(document, "Show Older Changes")).toBeUndefined();
  expect(rows()[0].getAttribute("aria-setsize")).toBe("120");
  expect(document.body.textContent).not.toContain("changes are listed here");
});

it("reads and saves how long changes are kept, with the history's size", async () => {
  offered = ["history.settings.get", "history.settings.set", "history.stats"];
  await act(async () => root.render(<HistorySettingsPage workspaceId="w1" />));
  await settle();
  const keep = document.querySelector<HTMLSelectElement>('select[aria-label="Keep changes for"]')!;
  expect(keep.value).toBe("365");
  expect(document.body.textContent).toMatch(/1,234 changes · 5 MB · 2 pinned · since .*2026/);
  await choose(keep, "90");
  await settle();
  expect(calls.find((c) => c.name === "history.settings.set")?.params).toEqual({ workspaceId: "w1", keepDays: 90, maxBytes: 1 << 30, compactAfterDays: 30 });
  expect(keep.value).toBe("90");
  await choose(document.querySelector<HTMLSelectElement>('select[aria-label="Most space for the history"]')!, "");
  await settle();
  expect(calls.filter((c) => c.name === "history.settings.set").at(-1)?.params).toMatchObject({ keepDays: 90, maxBytes: null });
});

it("says what is kept where the window cannot change it", async () => {
  await act(async () => root.render(<HistorySettingsPage workspaceId="w1" />));
  await settle();
  expect(document.querySelector('select[aria-label="Keep changes for"]')).toBeNull();
  expect(document.body.textContent).toContain("A year");
  expect(document.body.textContent).toContain("This version of Key keeps these as shown.");
  expect(calls.some((c) => c.name.startsWith("history.settings"))).toBe(false);
});
