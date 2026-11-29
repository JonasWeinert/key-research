import { describe, expect, it } from "vitest";
import { DEFAULT_TILE_BUDGET, setTileBudget, TileStore, type TileFetcher } from "./tiles";

/** A fetcher that never answers, recording what was asked and what was aborted. */
function pending() {
  const asked: { page: number; prio: string; signal: AbortSignal }[] = [];
  const fetch: TileFetcher = (req, signal) => {
    asked.push({ page: req.page, prio: req.prio, signal });
    return new Promise(() => {});
  };
  return { asked, fetch };
}

describe("TileStore", () => {
  it("sends the best requests first and cancels those a newer demand no longer wants", () => {
    const { asked, fetch } = pending();
    const cancelled: number[] = [];
    const store = new TileStore(fetch, () => {}, { maxInFlight: 2, cancel: (tiles) => cancelled.push(...tiles.map((t) => t.page)) });
    store.demand(
      [
        { page: 1, tx: 0, ty: 0, need: 0, prio: "caret" },
        { page: 2, tx: 0, ty: 0, need: 0, prio: "visible" },
        { page: 3, tx: 0, ty: 0, need: 0, prio: "prefetch" },
      ],
      2,
    );
    expect(asked.map((a) => [a.page, a.prio])).toEqual([
      [1, "caret"],
      [2, "visible"],
    ]);
    expect(store.waiting).toBe(3);
    // Scrolled on: page 2 stays wanted, page 1 is cancelled, page 3 left the queue.
    store.demand([{ page: 2, tx: 0, ty: 0, need: 0 }, { page: 9, tx: 0, ty: 0, need: 0 }], 2);
    expect(cancelled).toEqual([1]);
    expect(asked[0].signal.aborted).toBe(true);
    expect(asked[1].signal.aborted).toBe(false);
    expect(store.stats.cancelled).toBe(1);
    store.destroy();
  });

  it("shares one budget between the canvases that are not suspended", () => {
    setTileBudget(90 * 1024 * 1024);
    const a = new TileStore(pending().fetch, () => {});
    const b = new TileStore(pending().fetch, () => {});
    const c = new TileStore(pending().fetch, () => {});
    expect(a.budget).toBe(30 * 1024 * 1024);
    c.suspend();
    expect(a.budget).toBe(45 * 1024 * 1024);
    expect(b.budget).toBe(45 * 1024 * 1024);
    // A suspended store asks for nothing.
    const { asked, fetch } = pending();
    const d = new TileStore(fetch, () => {});
    d.suspend();
    d.demand([{ page: 1, tx: 0, ty: 0, need: 0 }], 2);
    expect(asked).toEqual([]);
    d.resume();
    d.demand([{ page: 1, tx: 0, ty: 0, need: 0 }], 2);
    expect(asked.length).toBe(1);
    for (const s of [a, b, c, d]) s.destroy();
    setTileBudget(DEFAULT_TILE_BUDGET);
  });
});
