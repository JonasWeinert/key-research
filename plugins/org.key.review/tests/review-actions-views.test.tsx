// @vitest-environment jsdom
// Item 15: real review controls on the typed catalogue. The same fake host answers both
// paths; with B1_LEGACY unset every migrated review command is rejected on the legacy path.
import React, { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../../../apps/key-office/apps/key/src/renderer/GlobalDrawer", () => ({ GlobalDrawer: ({ children }: { children: React.ReactNode }) => children, GlobalDialog: ({ children }: { children: React.ReactNode }) => children }));
const toasts = vi.hoisted(() => [] as string[]);
vi.mock("../../../apps/key-office/apps/key/src/renderer/item-actions", async original => ({ ...(await original<typeof import("../../../apps/key-office/apps/key/src/renderer/item-actions")>()), toast: (message: string) => { toasts.push(message); } }));
import { ReviewSheetsHost, ReviewsRow, sendToReview } from "../ui/review-entry";
import { undoLink, useLinkChanges } from "../ui/review-link-sync";
import { openFullText } from "../ui/review-screen";
import { ReviewLinks } from "../ui/review-source-links";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { TEST_WINDOW_ID, viaTabAction } from "../../../apps/key-office/apps/key/src/renderer/test-action-host";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const strict = !process.env.B1_LEGACY;
const legacyOnly = new Set<string>();
// Test-only inverse of the Rust naming (library.review.linkConfirm ↔ review_link_confirm).
const command = (action: string) => `review_${action.slice("library.review.".length).replace(/[A-Z]/g, c => `_${c.toLowerCase()}`)}`;
const ws = "review-workspace";
const library: Record<string, string> = { "history.undo": "store_undo", "library.source.get": "store_source" };
let root: Root, container: HTMLDivElement;
type Call = { command: string; args: Record<string, unknown>; workspace?: string };
function host(replies: Record<string, unknown | ((args: Record<string, unknown>) => unknown)>) {
  const calls: Call[] = [];
  const answer = async <T,>(name: string, args: Record<string, unknown> = {}, workspace?: string): Promise<T> => {
    calls.push({ command: name, args: JSON.parse(JSON.stringify(args)), workspace });
    const reply = replies[name];
    return structuredClone(typeof reply === "function" ? await (reply as (a: Record<string, unknown>) => unknown)(args) : reply ?? null) as T;
  };
  const invoke: Invoke = (name, args, workspace) => {
    if (strict && ((name.startsWith("review_") && !legacyOnly.has(name)) || Object.values(library).includes(name))) throw Error(`Legacy review call ${name}`);
    return answer(name, args, workspace);
  };
  const action = vi.fn(<T,>(name: string, params: Record<string, unknown>) => {
    const { workspaceId, ...args } = params;
    if (library[name]) return answer<T>(library[name], args, workspaceId as string);
    if (!name.startsWith("library.review.")) throw Error(`Unexpected action ${name}`);
    return answer<T>(command(name), args, workspaceId as string);
  });
  const listeners = new Map<string, () => void>();
  const tabAction = vi.fn().mockResolvedValue(undefined);
  (window as unknown as { key: unknown }).key = { invoke, action: <T,>(name: string, params: Record<string, unknown>) => name.startsWith("ui.") ? viaTabAction<T>(tabAction, name, params) : (action(name, params) as Promise<T>), actionWindowId: () => TEST_WINDOW_ID, tabAction, on: (event: string, callback: () => void) => { listeners.set(event, callback); return () => listeners.delete(event); } };
  return { invoke, calls, listeners, of: (name: string) => calls.filter(call => call.command === name).map(({ args, workspace }) => ({ args, workspace })) };
}
const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); }); };
const button = (text: string) => [...container.querySelectorAll("button")].find(b => b.textContent?.includes(text)) as HTMLButtonElement;
beforeEach(() => {
  toasts.length = 0; localStorage.clear();
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.useRealTimers(); });

const review = (id: string, name: string, archived = false) => ({ id, name, createdAt: 1, updatedAt: 1, archived, records: 3, included: 1, taDone: 0, taEligible: 3, ftDone: 0, ftEligible: 0 });

it("Send to review lists the workspace's reviews and imports Inbox items as the owner", async () => {
  const fixture = host({
    review_list: [review("r1", "Sleep"), review("r2", "Old", true)],
    review_get: { team: [{ id: "owner-1", roles: ["owner"] }] },
    review_import_inbox: { report: { added: 2, duplicates: 1 } },
  });
  await act(async () => root.render(<ReviewSheetsHost invoke={fixture.invoke} />));
  await act(async () => sendToReview(ws, [], ["item-1", "item-2"])); await flush();
  expect(fixture.of("review_list")).toEqual([{ args: {}, workspace: ws }]);
  expect(container.textContent).toContain("Sleep");
  expect(container.textContent).not.toContain("Old");
  await act(async () => button("Sleep").click()); await flush();
  expect(fixture.of("review_get")).toEqual([{ args: { reviewId: "r1", viewer: "" }, workspace: ws }]);
  expect(fixture.of("review_import_inbox")).toEqual([{ args: { reviewId: "r1", ids: ["item-1", "item-2"], batch: { group: "other", name: "Other" }, actor: "owner-1" }, workspace: ws }]);
  expect(toasts).toEqual(["2 works sent to the review (1 already there)"]);
});

it("Send to review imports library sources through the bound review call", async () => {
  localStorage.setItem("key.review.viewer:r1", "me");
  const fixture = host({ review_list: [review("r1", "Sleep")], review_import_library: { report: { added: 1, duplicates: 0 } } });
  await act(async () => root.render(<ReviewSheetsHost invoke={fixture.invoke} />));
  await act(async () => sendToReview(ws, ["s1"])); await flush();
  await act(async () => button("Sleep").click()); await flush();
  expect(fixture.of("review_import_library")).toEqual([{ args: { reviewId: "r1", ids: ["s1"], batch: { group: "databases", name: "" }, actor: "me" }, workspace: ws }]);
});

it("the sidebar's Reviews row lists reviews by explicit workspace", async () => {
  const fixture = host({ review_list: [review("r1", "Sleep"), review("r2", "Archived", true)] });
  await act(async () => root.render(<ReviewsRow invoke={fixture.invoke} workspaceId={ws} />)); await flush();
  expect(fixture.of("review_list")).toEqual([{ args: {}, workspace: ws }]);
  expect(container.textContent).toContain("Sleep");
});

it("a source's review links load, and confirming a likely record links it", async () => {
  localStorage.setItem("key.review.viewer:r1", "me");
  const fixture = host({
    review_links_for_source: [{ reviewId: "r1", reviewName: "Sleep", recordId: "a", state: "linked" }],
    review_link_suggestions_for_source: [{ reviewId: "r1", reviewName: "Sleep", recordId: "b", kind: "doi", reason: "Same DOI", record: { title: "Naps", byline: "Rivera 2021" } }],
    review_link_confirm: { op: "confirm" },
  });
  await act(async () => root.render(<ReviewLinks invoke={fixture.invoke} workspaceId={ws} sourceId="s1" />)); await flush();
  expect(fixture.of("review_links_for_source")).toEqual([{ args: { sourceId: "s1" }, workspace: ws }]);
  expect(fixture.of("review_link_suggestions_for_source")).toEqual([{ args: { sourceId: "s1" }, workspace: ws }]);
  const confirm = [...container.querySelectorAll("button")].find(b => /^(Same work|Link|Yes|Confirm)/.test(b.textContent?.trim() ?? "") || b.getAttribute("aria-label")?.startsWith("Same")) as HTMLButtonElement;
  expect(confirm, container.innerHTML).toBeTruthy();
  await act(async () => confirm.click()); await flush();
  expect(fixture.of("review_link_confirm")).toEqual([{ args: { reviewId: "r1", recordId: "b", sourceId: "s1", origin: "library", actor: "me" }, workspace: ws }]);
  expect(container.textContent).toContain("Linked with the record in Sleep.");
});

it("a source's review link failure shows the host's message", async () => {
  const fixture = host({ review_links_for_source: [], review_link_suggestions_for_source: [{ reviewId: "r1", reviewName: "Sleep", recordId: "b", kind: "doi", reason: "Same DOI", record: { title: "Naps", byline: "" } }], review_link_reject: () => { throw Error("Choose who is screening"); } });
  await act(async () => root.render(<ReviewLinks invoke={fixture.invoke} workspaceId={ws} sourceId="s1" />)); await flush();
  const reject = [...container.querySelectorAll("button")].find(b => /^(Different|Not|No)/.test(b.textContent?.trim() ?? "")) as HTMLButtonElement;
  expect(reject, container.innerHTML).toBeTruthy();
  await act(async () => reject.click()); await flush();
  expect(fixture.of("review_link_reject")[0].args).toMatchObject({ reviewId: "r1", recordId: "b", origin: "library" });
  expect(container.textContent).toContain("Choose who is screening");
});

it("linked-record changes are asked for from the last stamp after library events", async () => {
  vi.useFakeTimers();
  let latest = 4;
  const fixture = host({ review_link_changes: () => ({ latest: latest++, records: { a: ["title"] }, all: false }) });
  const seen: unknown[] = [];
  function Probe() { const [, set] = useState(0); useLinkChanges(fixture.invoke, ws, "r1", records => { seen.push(records); set(n => n + 1); }); return null; }
  await act(async () => root.render(<Probe />)); await flush();
  expect(fixture.of("review_link_changes")).toEqual([{ args: { reviewId: "r1", since: -1 }, workspace: ws }]);
  expect(seen).toEqual([]);
  await act(async () => { fixture.listeners.get("source-metadata-changed")?.(); fixture.listeners.get("library-changed")?.(); });
  await act(async () => { vi.advanceTimersByTime(2000); }); await flush();
  expect(fixture.of("review_link_changes").slice(1)).toEqual([{ args: { reviewId: "r1", since: 4 }, workspace: ws }]);
  expect(seen).toEqual([{ a: ["title"] }]);
});

it("a link change is undone where it was made: the library's undo or the review's", async () => {
  const fixture = host({ store_undo: { entry: null, state: {} }, review_link_undo: { recordId: "a", label: "Link" } });
  await undoLink(fixture.invoke, ws, "r1", "library", "me");
  await undoLink(fixture.invoke, ws, "r1", "review", "me");
  expect(fixture.calls).toEqual([{ command: "store_undo", args: {}, workspace: ws }, { command: "review_link_undo", args: { reviewId: "r1", actor: "me", redo: false }, workspace: ws }]);
});

it("a record's library full text opens the source's reader beside the review", async () => {
  const fixture = host({ store_source: (args: Record<string, unknown>) => (args.id === "s1" ? { id: "s1", kind: "reference", title: "Naps", fileHash: "h1", pageCount: 9 } : null) });
  expect(await openFullText(fixture.invoke, ws, "s1")).toBe(true);
  await expect(openFullText(fixture.invoke, ws, "gone")).rejects.toThrow("The library source is gone");
  expect(fixture.of("store_source")).toEqual([{ args: { id: "s1" }, workspace: ws }, { args: { id: "gone" }, workspace: ws }]);
  const tab = (window as unknown as { key: { tabAction: ReturnType<typeof vi.fn> } }).key.tabAction;
  expect(tab.mock.calls.map(call => call[0])).toEqual(["open-source-page", "split"]);
});
