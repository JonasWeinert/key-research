// The discovery map's pure pieces (roadmap L10): the scatter's scales (year across, citations up
// on a log scale), the seeded force layout (it settles the same way every time, inside the
// frame), colour, size and filter by the library's properties and tags, and the names a screen
// reader hears.
import { expect, it } from "vitest";
import {
  applyFilter,
  categories,
  categoryOf,
  forceLayout,
  forceSimulation,
  logShare,
  nodeName,
  nodeRadius,
  scatterLayout,
  scatterTicks,
  seriesColour,
  sizeScale,
  summaryLine,
  watchIds,
  type Details,
  type Network,
  type NetworkNode,
} from "../ui/model";

const node = (id: string, more: Partial<NetworkNode> = {}): NetworkNode => ({ id, title: `Work ${id}`, authors: [], seed: false, depth: 1, links: 1, ...more });
const fixture: Network = {
  nodes: [
    node("W1", { seed: true, depth: 0, year: 2010, citedBy: 999, sourceId: "s1", links: 3 }),
    node("W2", { year: 2000, citedBy: 9, sourceId: "s2" }),
    node("W3", { year: 2020, citedBy: 0 }),
    node("W4", { year: null, citedBy: null }),
  ],
  edges: [
    { from: "W1", to: "W2" },
    { from: "W3", to: "W1" },
    { from: "W4", to: "W1" },
  ],
  unresolved: [],
  dropped: 2,
};
const details: Details = new Map([
  ["s1", { tags: ["method"], properties: { Status: "Core", Rating: 5 } }],
  ["s2", { tags: ["theory", "method"], properties: { Status: "Maybe", Rating: 2 } }],
]);

it("places works by year across and citations up, on a log scale", () => {
  expect(logShare(0, 999)).toBe(0);
  expect(logShare(999, 999)).toBe(1);
  expect(logShare(9, 999)).toBeCloseTo(1 / 3, 5);
  const frame = { width: 440, height: 340, pad: 40 };
  const at = scatterLayout(fixture.nodes, frame);
  // 2000 at the left edge, 2020 at the right, 2010 halfway.
  expect(at.get("W2")!.x).toBe(40);
  expect(at.get("W3")!.x).toBe(420);
  expect(at.get("W1")!.x).toBe(230);
  // The most cited at the top, none at the bottom, a third of the way up at 9 of 999.
  expect(at.get("W1")!.y).toBe(20);
  expect(at.get("W3")!.y).toBe(300);
  expect(at.get("W2")!.y).toBeCloseTo(300 - 280 / 3, 5);
  // No year: in the gutter left of the axis.
  expect(at.get("W4")!.x).toBe(20);
  const ticks = scatterTicks(fixture.nodes, frame, 4);
  expect(ticks.years.map((t) => t.value)).toEqual([2000, 2005, 2010, 2015, 2020]);
  expect(ticks.citations.map((t) => t.value)).toEqual([0, 1, 10, 100]);
});

it("settles the force layout the same way for the same seed, inside the frame", () => {
  const options = { width: 400, height: 300, seed: 3 };
  const a = forceLayout(fixture.nodes, fixture.edges, options);
  const b = forceLayout(fixture.nodes, fixture.edges, options);
  expect([...a]).toEqual([...b]);
  for (const p of a.values()) {
    expect(p.x).toBeGreaterThanOrEqual(12);
    expect(p.x).toBeLessThanOrEqual(388);
    expect(p.y).toBeGreaterThanOrEqual(12);
    expect(p.y).toBeLessThanOrEqual(288);
  }
  // Another seed starts elsewhere.
  expect([...forceLayout(fixture.nodes, fixture.edges, { ...options, seed: 4 })]).not.toEqual([...a]);
  // Step by step (as the view animates it) ends where settling at once does.
  const sim = forceSimulation(fixture.nodes, fixture.edges, options);
  let frames = 0;
  while (!sim.step(8)) frames++;
  expect(frames).toBeGreaterThan(10);
  expect(sim.done).toBe(true);
  expect([...sim.positions()]).toEqual([...a]);
  // Linked works end nearer each other than the unlinked pair.
  const d = (x: string, y: string) => Math.hypot(a.get(x)!.x - a.get(y)!.x, a.get(x)!.y - a.get(y)!.y);
  expect(d("W1", "W2")).toBeLessThan(d("W2", "W4"));
});

it("colours, sizes and filters by the library's own properties and tags", () => {
  const byStatus = { kind: "property", name: "Status" } as const;
  expect(categoryOf(fixture.nodes[0], details, byStatus)).toBe("Core");
  expect(categoryOf(fixture.nodes[2], details, byStatus)).toBeNull();
  expect(categories(fixture.nodes, details, byStatus)).toEqual(["Core", "Maybe"]);
  expect(categories(fixture.nodes, details, { kind: "library" })).toEqual(["In your library", "Not in your library"]);
  expect(categories(fixture.nodes, details, { kind: "tag", names: ["theory", "method", "unused"] })).toEqual(["theory", "method"]);
  expect(seriesColour(1)).toBe("var(--kx-series-1)");
  expect(seriesColour(7)).toBe("var(--kx-series-1)");

  const byRating = { kind: "property", name: "Rating" } as const;
  const scale = sizeScale(fixture.nodes, details, byRating);
  expect(nodeRadius(fixture.nodes[0], details, byRating, scale)).toBe(14);
  expect(nodeRadius(fixture.nodes[2], details, byRating, scale)).toBe(4);
  const cited = sizeScale(fixture.nodes, details, { kind: "citations" });
  expect(nodeRadius(fixture.nodes[0], details, { kind: "citations" }, cited)).toBeGreaterThan(nodeRadius(fixture.nodes[1], details, { kind: "citations" }, cited));

  const ids = (f: Parameters<typeof applyFilter>[2]) => applyFilter(fixture.nodes, details, f).map((n) => n.id);
  expect(ids({ library: "out" })).toEqual(["W1", "W3", "W4"]); // the seed always stays
  expect(ids({ library: "in" })).toEqual(["W1", "W2"]);
  expect(ids({ library: "all", yearFrom: 2005 })).toEqual(["W1", "W3"]);
  expect(ids({ library: "all", tag: "theory" })).toEqual(["W1", "W2"]);
  expect(ids({ library: "all", property: { name: "Status", value: "Maybe" } })).toEqual(["W1", "W2"]);
});

it("names every work for a screen reader and says what the map holds", () => {
  expect(nodeName(fixture.nodes[0])).toBe("Work W1, 2010, 999 citations, in your library, a starting point");
  expect(nodeName(fixture.nodes[3])).toBe("Work W4, no year, citations unknown, not in your library");
  expect(nodeName(node("W5", { year: 2001, citedBy: 1 }))).toBe("Work W5, 2001, 1 citation, not in your library");
  expect(summaryLine(4, fixture)).toBe("4 works · 2 more left out by the limit");
  expect(summaryLine(2, { ...fixture, dropped: 0, unresolved: ["s9"] })).toBe("2 of 4 works shown · 1 source OpenAlex does not know");
  expect(watchIds(fixture)).toEqual(["W1"]);
  expect(watchIds({ ...fixture, nodes: [node("source:s1", { seed: true })] })).toEqual([]);
});
