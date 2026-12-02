// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { noteHeadingRefs, noteSources } from "./note-sources";
import { provideSeam } from "./contributions/seams";
// The search is org.key.search's seam: here, a title search that finds the named note.
provideSeam("org.key.search", "org.key.search.find", { searchTitles: vi.fn(async () => [{ kind: "note", id: "n" }]) });
import { refreshStatus, subscribeStatus } from "./status-poll";
import { specimenSources } from "./action-specimen-model";
import type { Invoke } from "./library-api";

let subscriptions: (() => void)[], visibility: string;
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; }
function host() {
  const calls: { command: string; args: Record<string, unknown>; workspace?: string }[] = [];
  const replies: Record<string, unknown | (() => unknown)> = {
    store_source: specimenSources[0], store_sources: { items: [specimenSources[0]], total: 1 }, store_trash: 1,
    store_note: { id: "n", title: "Research", body: "# Methods\n\nText\n\n## Results\n\nMore" },
    store_status: { busy: false, counts: { indexing: 0 }, model: { state: "ready" } },
  };
  const dispatch: Invoke = async <T,>(command: string, args: Record<string, unknown> = {}, workspace?: string): Promise<T> => {
    calls.push({ command, args: structuredClone(args), workspace }); if (!(command in replies)) throw Error(`Unexpected adapter call ${command}`);
    const reply = replies[command]; return (typeof reply === "function" ? await reply() : structuredClone(reply)) as T;
  };
  const invoke: Invoke = <T,>(command: string, args?: Record<string, unknown>, workspace?: string): Promise<T> => {
    throw Error(`Legacy adapter call ${command}`);
  };
  const actions: { name: string; params: Record<string, unknown> }[] = [];
  (window as unknown as { key: unknown }).key = { invoke, action: <T,>(name: string, params: Record<string, unknown>): Promise<T> => {
    actions.push(structuredClone({ name, params })); expect(["one", "two"]).toContain(params.workspaceId);
    const routes: Record<string, string> = { "library.source.get": "store_source", "library.source.list": "store_sources", "library.source.trash": "store_trash", "note.get": "store_note", "search.index.status": "store_status", "library.status.get": "store_status" };
    if (!routes[name]) throw Error(`Unexpected adapter action ${name}`);
    const { workspaceId, ...args } = params; return dispatch<T>(routes[name], args, workspaceId as string);
  } };
  return { invoke, calls, replies, actions };
}
beforeEach(() => { vi.useFakeTimers(); subscriptions = []; visibility = "visible"; Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility }); });
afterEach(() => { subscriptions.forEach(fn => fn()); vi.useRealTimers(); });
async function flush(ms = 0) { await vi.advanceTimersByTimeAsync(ms); }
it("caches note source descriptions and invalidates them after explicit restore", async () => {
  const fixture = host(), sources = noteSources(fixture.invoke, "one");
  const [a, b] = await Promise.all([sources.resolveSource("s"), sources.resolveSource("s")]); expect(a).toEqual(b); expect(fixture.calls).toHaveLength(1);
  await sources.restoreSource("s"); expect(fixture.calls.at(-1)).toEqual({ command: "store_trash", args: { ids: ["s"], trashed: false }, workspace: "one" });
  fixture.replies.store_source = { ...specimenSources[0], title: "Restored title" };
  expect((await sources.resolveSource("s"))?.title).toBe("Restored title"); expect(fixture.calls.filter(c => c.command === "store_source")).toHaveLength(2);
  fixture.replies.store_source = null; expect(await sources.resolveSource("missing")).toBeUndefined(); expect(fixture.calls.every(c => c.workspace === "one")).toBe(true);
});
it("preserves note picker query defaults and reads headings from the named note", async () => {
  const fixture = host(), sources = noteSources(fixture.invoke, "one");
  await sources.searchSources("  Methods  "); expect(fixture.calls.at(-1)?.args).toEqual({ text: "Methods", limit: 8, offset: 0, sort: "title", descending: false });
  await sources.searchSources(" "); expect(fixture.calls.at(-1)?.args).toEqual({ text: null, limit: 8, offset: 0, sort: "added", descending: true });
  expect(await noteHeadingRefs("one", { title: "Research", heading: "res" })).toEqual([{ id: "n", title: "Results", detail: "Heading in Research", itemKind: "note", anchor: "heading:results" }]);
  expect(fixture.calls.at(-1)).toEqual({ command: "store_note", args: { id: "n" }, workspace: "one" });
});
it("shares one status request per workspace and preserves change suppression and queue cadence", async () => {
  const fixture = host(), a = vi.fn(), b = vi.fn(), other = vi.fn();
  subscriptions.push(subscribeStatus(fixture.invoke, "one", a), subscribeStatus(fixture.invoke, "one", b), subscribeStatus(fixture.invoke, "two", other)); await flush();
  expect(fixture.calls.map(c => c.workspace)).toEqual(["one", "two"]); expect(a).toHaveBeenCalledOnce(); expect(b).toHaveBeenCalledOnce(); expect(other).toHaveBeenCalledOnce();
  refreshStatus("one"); await flush(); expect(a).toHaveBeenCalledOnce();
  fixture.replies.store_status = { busy: true, model: { state: "ready" } }; refreshStatus("one"); await flush(); expect(a).toHaveBeenCalledTimes(2);
  const count = fixture.calls.length; await flush(899); expect(fixture.calls).toHaveLength(count); await flush(1); expect(fixture.calls).toHaveLength(count + 1);
});
it("suspends status timers while hidden and discards replies from removed subscriptions", async () => {
  const fixture = host(), listener = vi.fn(), slow = deferred<unknown>(); fixture.replies.store_status = () => slow.promise;
  const stop = subscribeStatus(fixture.invoke, "one", listener); subscriptions.push(stop); stop();
  fixture.replies.store_status = { busy: false, model: { state: "ready" } }; subscriptions.push(subscribeStatus(fixture.invoke, "one", listener)); await flush();
  slow.resolve({ busy: true }); await flush(); expect(listener).toHaveBeenCalledOnce();
  visibility = "hidden"; document.dispatchEvent(new Event("visibilitychange")); const count = fixture.calls.length; await flush(5000); expect(fixture.calls).toHaveLength(count);
  visibility = "visible"; document.dispatchEvent(new Event("visibilitychange")); await flush(); expect(fixture.calls).toHaveLength(count + 1);
});
it("keeps status failures retryable without overlapping requests", async () => {
  const fixture = host(), listener = vi.fn(); fixture.replies.store_status = () => { throw Error("Not ready"); };
  subscriptions.push(subscribeStatus(fixture.invoke, "one", listener)); await flush(); expect(listener).not.toHaveBeenCalled();
  const slow = deferred<unknown>(); fixture.replies.store_status = () => slow.promise; refreshStatus("one"); refreshStatus("one"); await flush(); expect(fixture.calls).toHaveLength(2);
  slow.resolve({ busy: false }); await flush(); expect(listener).toHaveBeenCalledWith({ busy: false });
});
