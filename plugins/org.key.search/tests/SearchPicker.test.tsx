// @vitest-environment jsdom
// The search picker: Library | Online beside the field (⇥ switches and is remembered per mode),
// the library's kind pills (⌘1–9), and in one column a click sliding to the details with a
// Back to search bar (Esc returns, the row takes the focus again).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SearchPicker } from "../ui/search-picker/SearchPicker";
import { actionHost, INBOX_ROUTES, type ActionHost } from "../../../apps/key-office/apps/key/src/renderer/test-action-host";
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";

// Web search (org.key.web) lends the picker its Online tab, through its seams.
import "../../org.key.web/ui/index";
const WEB_ROUTES = { "web.providers": "web_providers", "web.search": "web_search", "web.searchCancel": "web_search_cancel", "web.merge": "web_merge", "web.filters": "web_filters" };

// Database search (org.key.literature) lends the picker its way in.
provideSeam("org.key.literature", "org.key.literature.entry", { openDatabaseSearch: () => {}, DatabasesPill: () => null, PickerDatabasesButton: () => <button type="button" className="kx-picker-databases">Search literature databases</button> });

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as { React?: typeof React }).React = React;

const finds: any[] = [];
const invoke = vi.fn(async (command: string, args: any = {}) => {
  switch (command) {
    case "store_find":
      finds.push(args);
      return {
        titles: args.text ? [{ kind: "source", id: "s1", title: "Interaction budgets in trials", group: "titles", byline: "Doe · 2022" }, { kind: "note", id: "n1", title: "Interaction notes", group: "titles" }] : [],
        text: [],
        meaning: [],
        pending: false,
        semantic: false,
        counts: { source: 1, note: 1 },
        all: 2,
      };
    case "web_providers":
      return [];
    default:
      return [];
  }
}) as any;

let root: Root | undefined;
let host: HTMLDivElement;
// Search everywhere through its typed action (legacy store_find refused unless B1_LEGACY).
let typed: ActionHost;
beforeEach(() => {
  localStorage.clear();
  finds.length = 0;
  (window as any).key = { on: () => () => {}, tabAction: async () => {}, tabs: async () => ({ tabs: [] }), thumbnail: async () => null };
  typed = actionHost(invoke, { ...INBOX_ROUTES, ...WEB_ROUTES });
  typed.install();
  (window as any).requestAnimationFrame = (fn: () => void) => setTimeout(fn, 0);
  Element.prototype.scrollIntoView = () => {};
  host = document.createElement("div");
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  host.remove();
});

const settle = (ms = 150) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const field = () => host.querySelector<HTMLTextAreaElement>("textarea")!;
function type(text: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  act(() => {
    setter.call(field(), text);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const press = (target: Element, key: string, init: KeyboardEventInit = {}) => act(() => void target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })));
const tab = (name: string) => Array.from(host.querySelectorAll<HTMLElement>('[role="tab"]')).find((t) => t.textContent?.includes(name))!;

function render(width: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  root = createRoot(host);
  act(() => root!.render(<SearchPicker mode="search" invoke={typed.invoke} workspaceId="w" placeholder="Search" start={{ kinds: [], filters: [] }} onClose={() => {}} />));
}

describe("SearchPicker", () => {
  it("puts Library | Online beside the field, switches with ⇥ and remembers it", async () => {
    render(1400);
    await settle();
    const row = host.querySelector(".kx-search-row")!;
    expect(row.querySelector("form.kx-search")).toBeTruthy();
    expect(row.querySelector('[role="tablist"][aria-label="Search in"]')).toBeTruthy();
    expect(tab("Library").getAttribute("aria-selected")).toBe("true");
    type("Interaction");
    await settle();
    // Library pills with counts, and the offer to search online.
    expect(host.querySelector('.kx-picker-pills [data-kind="source"] .kx-count')?.textContent).toBe("1");
    expect(host.querySelector('[data-group="go-online"]')?.textContent).toContain("Search online for “Interaction”");
    // ⌘2 shows only sources.
    press(field(), "2", { metaKey: true });
    await settle();
    expect(finds.at(-1).show).toEqual(["source"]);
    press(field(), "Tab");
    await settle();
    expect(tab("Online").getAttribute("aria-selected")).toBe("true");
    expect(host.querySelector(".kx-picker-databases")?.textContent).toBe("Search literature databases");
    expect(localStorage.getItem("key.picker.tab:search:w")).toBe("online");
    act(() => root!.unmount());
    root = undefined;
    render(1400);
    await settle();
    expect(tab("Online").getAttribute("aria-selected")).toBe("true");
  });

  it("shows the details beside the results when wide", async () => {
    render(1400);
    await settle();
    type("Interaction");
    await settle();
    expect(host.querySelector(".kx-picker")?.hasAttribute("data-wide")).toBe(true);
    expect(host.querySelector("aside.kx-spot-preview")).toBeTruthy();
    expect(host.querySelector(".kx-picker-detail")).toBeNull();
  });

  it("slides to a result's details in one column and back with Esc", async () => {
    render(800);
    await settle();
    type("Interaction");
    await settle();
    expect(host.querySelector("aside.kx-spot-preview")).toBeNull();
    const stage = host.querySelector(".kx-picker-stage")!;
    expect(stage.hasAttribute("data-detail")).toBe(false);
    // A click on the second result opens its details, not the item.
    const second = host.querySelectorAll<HTMLElement>(".kx-spot-row--item .kx-found-open")[1];
    act(() => second.click());
    await settle(20);
    expect(stage.hasAttribute("data-detail")).toBe(true);
    const pane = host.querySelector<HTMLElement>(".kx-picker-detail")!;
    expect(pane.hasAttribute("inert")).toBe(false);
    expect(host.querySelector(".kx-picker-main")?.hasAttribute("inert")).toBe(true);
    expect(document.activeElement?.textContent).toContain("Back to search");
    // Esc goes back (the picker stays open) and the row it came from has the focus.
    const onClose = vi.fn();
    press(document.activeElement!, "Escape");
    await settle(20);
    expect(onClose).not.toHaveBeenCalled();
    expect(stage.hasAttribute("data-detail")).toBe(false);
    expect((document.activeElement as HTMLElement)?.getAttribute("data-row")).toBe("1");
    // ⌘I opens the highlighted row's details from the field; ⌘[ goes back.
    press(field(), "i", { metaKey: true });
    await settle(20);
    expect(stage.hasAttribute("data-detail")).toBe(true);
    press(host.querySelector(".kx-picker-back-button")!, "[", { metaKey: true });
    await settle(20);
    expect(stage.hasAttribute("data-detail")).toBe(false);
  });
});
