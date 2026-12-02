import { describe, expect, it } from "vitest";
import { bars, draggedDelay, draggedDuration, MAX_MS, MIN_DURATION_MS, pixelsPerSecond, rulerSeconds, type Effect } from "./timeline";

const fx = (start: string, durationMs = 500, delayMs = 0, extra: Partial<Effect> = {}): Effect => ({ shape: 1, effect: "fade", class: "entrance", start, delayMs, durationMs, repeat: 1, ...extra });

describe("animation timeline", () => {
  it("lays out click steps, with- and after-previous effects", () => {
    const b = bars([fx("onClick", 500), fx("withPrevious", 1000, 250), fx("afterPrevious", 500, 100), fx("onClick", 500, 0, { repeat: 2, autoReverse: true }), fx("afterPrevious", 500, 0, { trigger: 5 })]);
    expect(b.map((x) => [x.step, x.click, x.start, x.span])).toEqual([
      [0, 1, 0, 0.5],
      [0, null, 0.25, 1],
      [0, null, 1.35, 0.5],
      [1, 2, 0, 2],
      [null, null, 0, 0.5],
    ]);
  });
  it("starts a slide's own step for a first effect that isn't on click", () => {
    expect(bars([fx("afterPrevious", 1000, 500), fx("withPrevious")]).map((x) => [x.step, x.click, x.start])).toEqual([
      [0, null, 0.5],
      [0, null, 0],
    ]);
  });
  it("marks looping effects", () => {
    expect(bars([fx("onClick", 500, 0, { repeat: 4294967295 })])[0]).toMatchObject({ loops: true, span: 0.5 });
  });
  it("sizes the ruler and snaps drags", () => {
    expect(rulerSeconds([])).toBe(1);
    expect(rulerSeconds(bars([fx("onClick", 2000, 1200)]))).toBe(4);
    expect(pixelsPerSecond(200, 4)).toBe(50);
    expect(pixelsPerSecond(10_000, 1)).toBe(120);
    expect(draggedDelay(0, 25, 50)).toBe(500);
    expect(draggedDelay(500, -100, 50)).toBe(0);
    expect(draggedDelay(0, 13, 50)).toBe(250);
    expect(draggedDelay(MAX_MS, 1e9, 1)).toBe(MAX_MS);
    expect(draggedDuration(500, 50, 50)).toBe(1500);
    expect(draggedDuration(500, 50, 50, 2)).toBe(1000);
    expect(draggedDuration(500, -1000, 50)).toBe(MIN_DURATION_MS);
  });
});
