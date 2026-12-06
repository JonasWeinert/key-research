// @vitest-environment jsdom
// The discovery map (roadmap L10) in the renderer: the works of a fixture network drawn and
// listed, the list as the keyboard's way through the map (every work named, the focused one's
// details beside it), colour and filter by a property, the node actions (Open, Add to library,
// Add to review, Add to reading list) calling the right actions, Watch this map following the
// map's citations and related works onto a reading list, and the ways in (item menu, palette).
// The actions are faked at the bridge (window.key.action), as the kernel would route them.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { forceLayout, type Network } from "../ui/model";

const shown = vi.hoisted(() => ({ menus: [] as { entries: ({ label: string; run: () => unknown } | "-")[] }[] }));
vi.mock("../../../apps/key-office/apps/key/src/renderer/item-ui", async (original) => ({
  ...(await original<object>()),
  showMenu: (request: { entries: ({ label: string; run: () => unknown } | "-")[] }) => shown.menus.push(request),
}));

import { DiscoveryMap } from "../ui/DiscoveryMap";
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { contributedMenu, runEntry, type PaletteContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import { itemWhenContext, type ItemMenuContext } from "../../../apps/key-office/apps/key/src/renderer/item-menu";
import "../ui/index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const workspaceId = "w1";
const network: Network = {
  nodes: [
    { id: "W1", sourceId: "s1", title: "Seed paper", year: 2010, citedBy: 500, authors: ["Ada Lovelace"], seed: true, depth: 0, links: 3 },
    { id: "W2", sourceId: "s2", title: "Kept reference", year: 2001, citedBy: 40, authors: ["Alan Turing"], seed: false, depth: 1, links: 1 },
    { id: "W3", title: "New citing work", year: 2021, citedBy: 3, authors: ["Grace Hopper", "Edsger Dijkstra", "Barbara Liskov"], journal: "Journal of Maps", doi: "10.1/w3", seed: false, depth: 1, links: 1 },
  ],
  edges: [
    { from: "W1", to: "W2" },
    { from: "W3", to: "W1" },
  ],
  unresolved: [],
  dropped: 0,
};
const sources = [
  { id: "s1", title: "Seed paper", tags: ["method"], properties: { Status: "Core" } },
  { id: "s2", title: "Kept reference", tags: [], properties: { Status: "Maybe" } },
];
let calls: { name: string; params: Record<string, unknown> }[];
let subscriptions: Record<string, unknown>[];
const moved: unknown[] = [];
const listed: { ids: string[] }[] = [];
provideSeam("org.key.library", "org.key.library.sourceMove", {
  moveSource: async (_w: string, candidate: unknown, origin: unknown) => (moved.push({ candidate, origin }), { sourceId: "s3", source: null, state: "library", created: true }),
});
provideSeam("org.key.reading", "org.key.reading.status", { addToListMenu: async (_w: string, ids: string[]) => void listed.push({ ids }) });

let root: Root, container: HTMLDivElement;
beforeEach(() => {
  calls = [];
  subscriptions = [];
  moved.length = 0;
  listed.length = 0;
  shown.menus.length = 0;
  (window as unknown as { key: unknown }).key = {
    on: () => () => {},
    actionWindowId: () => 1,
    action: async (name: string, params: Record<string, unknown>) => {
      calls.push(structuredClone({ name, params }));
      switch (name) {
        case "library.source.network":
          return structuredClone(network);
        case "library.source.list":
          return { items: sources.filter((s) => (params.ids as string[] | undefined)?.includes(s.id) ?? true), total: 2, nextOffset: null };
        case "library.property.list":
          return [{ name: "Status", type: "select", options: ["Core", "Maybe"] }];
        case "review.list":
          return [{ id: "r1", title: "Scoping review" }];
        case "reading.list.list":
          return { lists: [{ id: "l1", name: "Thesis", count: 2 }] };
        case "feeds.subscription.find":
          return subscriptions.find((s) => s.kind === params.kind) ?? null;
        case "feeds.subscribe": {
          const subscription = { id: `f${subscriptions.length + 1}`, kind: params.kind, title: params.title, config: params.config };
          subscriptions.push(subscription);
          return { subscription, added: 0, existed: false };
        }
        default:
          return null;
      }
    },
  };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});
const settle = async () => {
  for (let i = 0; i < 4; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
};
const options = () => [...container.querySelectorAll<HTMLElement>('[role="option"]')];
const list = () => container.querySelector<HTMLElement>('[role="listbox"]')!;
const key = (el: Element, k: string) => act(async () => void el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })));
const button = (name: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name)!;
const click = (el: Element) => act(async () => void el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));
const choose = async (label: string, value: string) => {
  const select = [...container.querySelectorAll("label")].find((l) => l.querySelector("span")?.textContent === label)!.querySelector("select")!;
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
};
const render = async () => {
  await act(async () => root.render(<DiscoveryMap workspaceId={workspaceId} viewId="v1" seeds={["s1"]} />));
  await settle();
};

it("draws and lists the network's works, each named, the library's apart from the rest", async () => {
  await render();
  expect(calls.find((c) => c.name === "library.source.network")?.params).toEqual({ workspaceId, seeds: ["s1"], depth: 1, direction: "both", limit: 100 });
  expect(calls.find((c) => c.name === "library.source.list")?.params).toMatchObject({ workspaceId, ids: ["s1", "s2"] });
  const circles = [...container.querySelectorAll("circle[data-node]")];
  expect(circles.map((c) => c.getAttribute("data-node"))).toEqual(["W1", "W2", "W3"]);
  expect(circles.map((c) => c.hasAttribute("data-library"))).toEqual([true, true, false]);
  expect(container.querySelector("svg.kx-dm-svg")!.getAttribute("aria-label")).toBe("Citation map, by year and citations: 3 works");
  expect(options().map((o) => o.getAttribute("aria-label"))).toEqual([
    "Seed paper, 2010, 500 citations, in your library, a starting point",
    "Kept reference, 2001, 40 citations, in your library",
    "New citing work, 2021, 3 citations, not in your library",
  ]);
  // Another reach reads the network again.
  await choose("Direction", "forward");
  await settle();
  expect(calls.filter((c) => c.name === "library.source.network").at(-1)?.params).toMatchObject({ direction: "forward" });
  // The force layout settles too (at once without animation frames).
  await click(button("Links"));
  await settle();
  expect(container.querySelectorAll("circle[data-node]").length).toBe(3);
});

it("settles the force layout without animation under reduced motion", async () => {
  const media = (query: string) => ({ matches: query.includes("reduce"), media: query, addEventListener: () => {}, removeEventListener: () => {} });
  (window as unknown as { matchMedia: unknown }).matchMedia = media;
  const frames = vi.fn();
  const raf = window.requestAnimationFrame;
  window.requestAnimationFrame = ((cb: FrameRequestCallback) => (frames(), raf(cb))) as typeof raf;
  try {
    await render();
    await click(button("Links"));
    await settle();
    const settled = forceLayout(network.nodes, network.edges, { width: 720, height: 480, seed: 7 });
    const at = (id: string) => {
      const c = container.querySelector(`circle[data-node="${id}"]`)!;
      return { x: Number(c.getAttribute("cx")), y: Number(c.getAttribute("cy")) };
    };
    for (const id of ["W1", "W2", "W3"]) expect(at(id)).toEqual(settled.get(id));
    expect(frames).not.toHaveBeenCalled();
  } finally {
    delete (window as unknown as { matchMedia?: unknown }).matchMedia;
    window.requestAnimationFrame = raf;
  }
});

it("moves through the map from the keyboard, the focused work's details beside it", async () => {
  await render();
  const box = list();
  expect(box.getAttribute("aria-activedescendant")).toBe("kx-dm-works-0");
  expect(container.querySelector(".kx-dm-details h3")!.textContent).toBe("Seed paper");
  await key(box, "ArrowDown");
  expect(box.getAttribute("aria-activedescendant")).toBe("kx-dm-works-1");
  expect(container.querySelector(".kx-dm-details h3")!.textContent).toBe("Kept reference");
  expect(container.querySelector('circle[data-active]')!.getAttribute("data-node")).toBe("W2");
  await key(box, "End");
  expect(container.querySelector(".kx-dm-details h3")!.textContent).toBe("New citing work");
  expect(container.querySelector(".kx-dm-details")!.textContent).toContain("Grace Hopper, Edsger Dijkstra and 1 more");
  expect(container.querySelector(".kx-dm-details")!.textContent).toContain("Not in your library");
  // A click on a node focuses it in the list.
  await click(container.querySelector('circle[data-node="W1"]')!);
  expect(box.getAttribute("aria-activedescendant")).toBe("kx-dm-works-0");
});

it("colours by a property and filters to what the library has", async () => {
  await render();
  await choose("Colour", "property:Status");
  const colour = (id: string) => (container.querySelector(`circle[data-node="${id}"]`) as SVGElement).style.getPropertyValue("--kx-dm-node");
  expect([colour("W1"), colour("W2"), colour("W3")]).toEqual(["var(--kx-series-0)", "var(--kx-series-1)", ""]);
  expect([...container.querySelectorAll(".kx-dm-legend li")].map((l) => l.textContent)).toEqual(["Core", "Maybe"]);
  await choose("Show", "in");
  expect(options().length).toBe(2);
  expect(container.querySelector(".kx-dm-summary")!.textContent).toBe("2 of 3 works shown");
  await choose("Show", "all");
  await choose("Property", "Status");
  await choose("Value", "Maybe");
  expect(options().map((o) => o.querySelector(".kx-dm-row-title")!.textContent)).toEqual(["Seed paper", "Kept reference"]);
});

it("opens a work the library has, and adds one it lacks to the library, a review and a reading list", async () => {
  await render();
  await click(button("Open"));
  expect(calls.find((c) => c.name === "ui.tab.open")?.params).toMatchObject({ workspaceId, target: { section: "source", sourceId: "s1", title: "Seed paper" } });

  await key(list(), "End");
  await click(button("Add to review…"));
  await settle();
  const menu = shown.menus.at(-1)!;
  expect(menu.entries.map((e) => (e === "-" ? e : e.label))).toEqual(["Scoping review"]);
  await act(async () => void (await (menu.entries[0] as { run: () => unknown }).run()));
  await settle();
  expect(calls.find((c) => c.name === "review.records.add")?.params).toEqual({
    workspaceId,
    reviewId: "r1",
    label: "Discovery map",
    kind: "citations",
    records: [{ title: "New citing work", authors: ["Grace Hopper", "Edsger Dijkstra", "Barbara Liskov"], year: 2021, venue: "Journal of Maps", doi: "10.1/w3", ids: { openalex: "W3" } }],
  });

  await click(button("Add to library"));
  await settle();
  expect(moved[0]).toMatchObject({ candidate: { title: "New citing work", doi: "10.1/w3", openalexId: "W3", year: 2021 }, origin: { kind: "discovery" } });
  // Now in the library: the node is filled and the work opens.
  expect(container.querySelector('circle[data-node="W3"]')!.hasAttribute("data-library")).toBe(true);
  expect(button("Open")).toBeTruthy();

  await click(button("Add to reading list…"));
  await settle();
  expect(listed).toEqual([{ ids: ["s3"] }]);
  // A work in the library goes to a review as itself.
  await key(list(), "Home");
  await click(button("Add to review…"));
  await settle();
  await act(async () => void (await (shown.menus.at(-1)!.entries[0] as { run: () => unknown }).run()));
  await settle();
  expect(calls.find((c) => c.name === "review.records.addFromLibrary")?.params).toEqual({ workspaceId, reviewId: "r1", sourceIds: ["s1"], label: "Discovery map" });
});

it("watches the map: works citing it and related works, onto a reading list", async () => {
  await render();
  const watch = button("Watch this map");
  expect(watch.getAttribute("aria-expanded")).toBe("false");
  expect(calls.filter((c) => c.name === "feeds.subscription.find").map((c) => c.params)).toEqual([
    { workspaceId, kind: "citing", config: { openalexIds: ["W1"] } },
    { workspaceId, kind: "related", config: { openalexIds: ["W1"] } },
  ]);
  await click(watch);
  await settle();
  await choose("Also add them to", "l1");
  await click(button("Watch"));
  await settle();
  expect(calls.filter((c) => c.name === "feeds.subscribe").map((c) => c.params)).toEqual([
    { workspaceId, kind: "citing", title: "Citing the map of Seed paper", config: { openalexIds: ["W1"], readingListId: "l1" } },
    { workspaceId, kind: "related", title: "Related to the map of Seed paper", config: { openalexIds: ["W1"], readingListId: "l1" } },
  ]);
  expect(button("Watching this map")).toBeTruthy();
});

it("is opened from selected sources and from the palette", async () => {
  const cx: ItemMenuContext = { items: [{ item: { kind: "source", id: "s1" }, title: "A" }, { item: { kind: "source", id: "s2" }, title: "B" }], workspaceId, invoke: (async () => null) as never };
  const entry = contributedMenu("item/context", itemWhenContext(cx)).find((e) => e.data.action === "discovery-show");
  expect(entry?.data.title).toBe("Show on Discovery Map");
  expect(contributedMenu("item/context", itemWhenContext({ ...cx, items: [{ item: { kind: "note", id: "n" }, title: "N" }] })).some((e) => e.data.action === "discovery-show")).toBe(false);
  await act(async () => void (await runEntry(entry!, cx)));
  expect(calls.find((c) => c.name === "ui.tab.open")?.params).toMatchObject({ workspaceId, target: { section: "view", view: "discovery", key: "s1,s2" } });
  const palette = contributedMenu("palette", { "workspace.open": true }).find((e) => e.data.action === "discovery-open");
  expect(palette?.data.title).toBe("Open Discovery Map");
  await act(async () => void (await runEntry(palette!, { workspaceId } as PaletteContext)));
  expect(calls.filter((c) => c.name === "ui.tab.open").at(-1)?.params).toMatchObject({ target: { section: "view", view: "discovery", key: "new" } });
});
