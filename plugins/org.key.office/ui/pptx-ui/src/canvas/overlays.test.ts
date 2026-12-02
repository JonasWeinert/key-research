import { describe, expect, it } from "vitest";
import { gridSteps, quadStrip, slideOverlays } from "./overlays";

describe("slide overlays", () => {
  it("draws a turned quad as a strip through its middle, as tall as it", () => {
    const d = quadStrip(0, [[0, 0], [10, 0], [10, 4], [0, 4]], "q");
    expect(d.line).toEqual([[0, 2], [10, 2]]);
    expect(d.rect.h).toBe(4);
  });
  it("keeps gridlines to a few hundred", () => {
    expect(gridSteps(6, 30)).toEqual([6, 12, 18, 24]);
    expect(gridSteps(0.5, 960).length).toBeLessThanOrEqual(160);
    expect(gridSteps(0, 960)).toEqual([]);
  });
  it("turns host feedback, grid and guides into decorations", () => {
    const size = { w: 960, h: 540, extent: { x: -36, y: 0, w: 1032, h: 540 } };
    const out = slideOverlays({
      page: 2,
      scale: 1,
      composition: [{ from: [0, 10], to: [20, 10], thick: true }],
      feedback: { preview: { rect: { page: 2, x: 1, y: 2, w: 3, h: 4 }, preset: "ellipse" }, path: [[0, 0], [1, 1], [2, 0]] },
      grid: { spacing: 240, size },
      guides: [{ vertical: true, pos: 480 }],
      size,
    });
    expect(out["pptx.composition"][0]).toMatchObject({ className: "kpx-ime is-thick", rect: { h: 2 } });
    expect(out["pptx.feedback"].map((d) => d.className)).toEqual(["kpx-draw-box is-ellipse", "kpx-draw-line", "kpx-draw-line"]);
    expect(out["pptx.grid"].length).toBe(3 + 2);
    expect(out["pptx.guides"][0].rect).toMatchObject({ x: 480, y: 0, h: 540 });
  });
});
