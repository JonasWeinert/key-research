// @vitest-environment jsdom
// The citation finder's keyboard flow: the document's works first, ↩ adds a search result with
// the page the query names, Space toggles, ⌥← reorders, ⌫ takes the last work out, ⌘↩ commits.
import { actionHost, ITEM13_ROUTES } from "../../../apps/key-office/apps/key/src/renderer/test-action-host";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { CiteFinderPanel } from "../ui/cite-finder/CiteFinder";
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { SearchPicker } from "../../../apps/key-office/apps/key/src/renderer/search-picker/SearchPicker";
// The finder's seams: the search picker (org.key.search's) and citations' own cite query and works.
import "../ui/index";
provideSeam("org.key.search", "org.key.search.picker", { SearchPicker });

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as { React?: typeof React }).React = React;

const SOURCES: Record<string, Record<string, unknown>> = {
  a: { id: "a", kind: "reference", itemType: "article-journal", title: "Measuring attention in reading", creators: [{ family: "Doe" }], year: 2020, containerTitle: "Cognition", retracted: 1 },
  b: { id: "b", kind: "reference", itemType: "book", title: "Reading speed in adults", creators: [{ family: "Lee" }, { family: "Kim" }], year: 2019 },
};
const finds: string[] = [];
const renders: any[] = [];
const invoke = vi.fn(async (command: string, args: any = {}) => {
  switch (command) {
    case "store_sources":
      return { items: (args.ids ?? Object.keys(SOURCES)).flatMap((id: string) => (SOURCES[id] ? [{ creators: [], ...SOURCES[id] }] : [])), total: 2, counts: {} };
    case "store_cite_check":
      return { issues: [] };
    case "store_cite_render":
      renders.push(args);
      return { citations: [{ text: `(${args.citations[0].items.map((i: any) => i.id + (i.locator ? ` p. ${i.locator}` : "")).join("; ")})`, html: "" }], missing: [], noteStyle: false };
    case "store_find":
      finds.push(args.text);
      return { titles: args.text ? [{ kind: "source", id: "b", title: "Reading speed in adults", group: "titles", byline: "Lee & Kim · 2019" }] : [], text: [], meaning: [], pending: false, semantic: false, counts: {}, all: 1 };
    default:
      return [];
  }
}) as any;

let root: Root | undefined;
let host: HTMLDivElement;
beforeEach(() => {
  (window as any).key = { on: () => () => {}, tabAction: async () => {}, tabs: async () => ({ tabs: [] }) };
  actionHost(invoke as never, ITEM13_ROUTES).install();
  (window as any).requestAnimationFrame = (fn: () => void) => setTimeout(fn, 0);
  Element.prototype.scrollIntoView = () => {};
  host = document.createElement("div");
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  host.remove();
});

const settle = (ms = 220) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const field = () => host.querySelector<HTMLTextAreaElement>("textarea")!;
function type(text: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  act(() => {
    setter.call(field(), text);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const press = (target: Element, key: string, init: KeyboardEventInit = {}) => act(() => void target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })));
const chips = () => Array.from(host.querySelectorAll("[data-chip]")).map((c) => c.textContent);

describe("CiteFinder", () => {
  it("gathers several works with locators, in order, and commits them", async () => {
    const onCommit = vi.fn();
    root = createRoot(host);
    act(() => root!.render(<CiteFinderPanel invoke={invoke} workspaceId="w" cited={[{ id: "a", count: 3 }]} context={{ before: "Attention shapes reading ", after: "." }} onCommit={onCommit} onCancel={() => {}} />));
    await settle();
    // The document's works come first, with their flags and how often they are cited.
    const cited = host.querySelector('[aria-label="Cited in this document"]')!;
    expect(cited.textContent).toContain("Measuring attention in reading");
    expect(cited.textContent).toContain("Retracted");
    expect(cited.textContent).toContain("Cited 3× in this document");

    // ↩ adds the result with the page the query names; the search clears.
    type("lee 2019 p. 4");
    await settle();
    expect(finds.at(-1)).toBe("lee");
    expect(host.textContent).toContain("Cites p. 4");
    press(field(), "Enter");
    await settle();
    expect(chips()).toEqual(["Lee & Kim 2019p. 4"]);
    expect(field().value).toBe("");

    // Space (empty field) toggles the highlighted row: the cited work joins.
    press(field(), " ");
    await settle();
    expect(chips()).toEqual(["Lee & Kim 2019p. 4", "Doe 2020"]);
    expect(host.querySelector(".kx-cf-preview output")?.textContent).toBe("(b p. 4; a)");

    // ⌥← moves it first.
    press(host.querySelectorAll("[data-chip]")[1], "ArrowLeft", { altKey: true });
    await settle(20);
    expect(chips()).toEqual(["Doe 2020", "Lee & Kim 2019p. 4"]);

    // A chip's details: omit the author.
    act(() => (host.querySelectorAll<HTMLButtonElement>("[data-chip]")[0]).click());
    const omit = host.querySelector<HTMLInputElement>('.kx-cf-editor input[type="checkbox"]')!;
    act(() => omit.click());
    act(() => host.querySelector<HTMLButtonElement>(".kx-cf-editor [data-strong]")!.click());

    // ⌘↩ commits the works in order.
    press(field(), "Enter", { metaKey: true });
    expect(onCommit).toHaveBeenCalledWith([{ id: "a", suppressAuthor: true }, { id: "b", locator: "4" }]);
  });

  it("shows, keeps and previews the document's own works", async () => {
    const onCommit = vi.fn();
    const own = { id: "doc:3f2a", type: "book", title: "A colleague's book", author: [{ family: "Rossi" }, { family: "Bianchi" }], issued: { "date-parts": [[2017]] }, publisher: "Elsewhere Press" };
    root = createRoot(host);
    act(() =>
      root!.render(<CiteFinderPanel invoke={invoke} workspaceId="w" mode="edit" initial={[{ id: "doc:3f2a", locator: "9" }]} cited={[{ id: "doc:3f2a", count: 2 }, { id: "a", count: 1 }]} documentItems={[own]} onCommit={onCommit} onCancel={() => {}} />),
    );
    await settle();
    expect(chips()).toEqual(["Rossi & Bianchi 2017p. 9"]);
    const cited = host.querySelector('[aria-label="Cited in this document"]')!;
    expect(cited.textContent).toContain("A colleague's book");
    expect(cited.textContent).toContain("Rossi & Bianchi · 2017 · Elsewhere Press");
    // The preview formats it from the document's copy.
    expect(renders.at(-1).cslItems).toEqual([own]);
    // Taken out and picked again from "Cited in this document".
    press(field(), "Backspace");
    expect(chips()).toEqual([]);
    press(field(), "Enter");
    await settle();
    expect(chips()).toEqual(["Rossi & Bianchi 2017"]);
    press(field(), "Enter", { metaKey: true });
    expect(onCommit).toHaveBeenCalledWith([{ id: "doc:3f2a" }]);
  });

  it("removes the last work with ⌫ and the whole citation in edit mode", async () => {
    const onCommit = vi.fn();
    root = createRoot(host);
    act(() => root!.render(<CiteFinderPanel invoke={invoke} workspaceId="w" mode="edit" initial={[{ id: "a" }, { id: "b", locator: "4" }]} onCommit={onCommit} onCancel={() => {}} />));
    await settle();
    expect(chips()).toEqual(["Doe 2020", "Lee & Kim 2019p. 4"]);
    press(field(), "Backspace");
    expect(chips()).toEqual(["Doe 2020"]);
    expect(host.querySelector(".kx-button-primary")?.textContent).toBe("Update");
    act(() => Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "Remove citation")!.click());
    expect(onCommit).toHaveBeenCalledWith([]);
  });
});
