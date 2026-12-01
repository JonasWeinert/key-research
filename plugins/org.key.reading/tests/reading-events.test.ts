import { afterEach, expect, it, vi } from "vitest";
import { forgetReading, reportReading } from "../main/reading-events";

const view = { id: "pdf:proof", workspaceId: "named", source: { hash: "hash" } };
afterEach(() => { forgetReading(view.id); forgetReading("pdf:other"); });
function host() {
  const invoke = vi.fn(async (_command: string, _args: Record<string, unknown>) => ({ status: "reading" }));
  return invoke;
}
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
it("reports explicit opening and zero-based page changes and deduplicates repeated pages", async () => {
  const invoke = host(), changed = vi.fn();
  reportReading(invoke, view, { pageIndex: 0, pageCount: 3 }, changed); await flush();
  expect(invoke).toHaveBeenLastCalledWith("library.reading.event", { workspaceId: "named", id: "hash", kind: "open", page: 0, pageCount: 3 });
  reportReading(invoke, view, { pageIndex: 0, pageCount: 3 }, changed);
  expect(invoke).toHaveBeenCalledTimes(1);
  reportReading(invoke, view, { pageIndex: 1, pageCount: 0 }, changed); await flush();
  expect(invoke).toHaveBeenLastCalledWith("library.reading.event", { workspaceId: "named", id: "hash", kind: "page", page: 1, pageCount: null });
  expect(changed).toHaveBeenCalledTimes(1);
});
it("keeps independent reader lifetimes and reopens after closure", async () => {
  const invoke = host();
  reportReading(invoke, view, { pageIndex: 0 }, () => {});
  reportReading(invoke, { ...view, id: "pdf:other", source: undefined }, { pageIndex: 0 }, () => {});
  expect(invoke.mock.calls[1][1]).toMatchObject({ id: "other", kind: "open" });
  forgetReading(view.id);
  reportReading(invoke, view, { pageIndex: 0 }, () => {});
  expect(invoke.mock.calls[2][1]).toMatchObject({ id: "hash", kind: "open" });
  await flush();
});
it("ignores temporary, unnamed, non-PDF and invalid page targets", () => {
  const invoke = host();
  for (const target of [{ ...view, temp: {} }, { ...view, workspaceId: undefined }, { ...view, id: "source:proof" }]) reportReading(invoke, target, { pageIndex: 0 }, () => {});
  for (const state of [undefined, { pageIndex: NaN }, { pageIndex: Infinity }, { pageIndex: "invalid" }]) reportReading(invoke, view, state, () => {});
  expect(invoke).not.toHaveBeenCalled();
});
it("emits only distinct status changes and ignores a rejected report", async () => {
  const invoke = host(), changed = vi.fn();
  reportReading(invoke, view, { pageIndex: 0 }, changed); await flush();
  invoke.mockResolvedValueOnce({ status: "read" });
  reportReading(invoke, view, { pageIndex: 2 }, changed); await flush();
  expect(changed).toHaveBeenCalledTimes(2);
  invoke.mockRejectedValueOnce(Error("Host unavailable"));
  reportReading(invoke, view, { pageIndex: 1 }, changed); await flush();
  expect(changed).toHaveBeenCalledTimes(2);
});
