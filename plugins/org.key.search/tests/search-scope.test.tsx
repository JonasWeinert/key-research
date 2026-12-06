// @vitest-environment jsdom
// S8: Search all workspaces. The search window searches this workspace until the window chooses
// All workspaces (library.find.all, this workspace first); another workspace's hit shows its
// name and opens in that workspace's window through its TabRef (ui.tab.openRef).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SearchPicker } from "../ui/search-picker/SearchPicker";
import { foundTabRef, leftOut } from "../ui/search-scope";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as { React?: typeof React }).React = React;

const own = { kind: "source", id: "s1", title: "Sleep spindles", group: "titles" };
const theirs = { kind: "note", id: "n2", title: "Sleep and memory", group: "titles", workspaceId: "v", workspaceName: "Thesis" };
const calls: [string, Record<string, unknown>][] = [];
const action = vi.fn(async (name: string, params: Record<string, unknown>) => {
  calls.push([name, params]);
  const found = (titles: object[]) => ({ titles: params.text ? titles : [], text: [], meaning: [], pending: false, semantic: false, counts: { source: 1, note: 1 }, all: 2 });
  if (name === "library.find") return found([own]);
  if (name === "library.find.all")
    return {
      ...found([{ ...own, workspaceId: "w", workspaceName: "Lab" }, theirs]),
      workspaces: [
        { workspaceId: "w", workspaceName: "Lab", ok: true, all: 1 },
        { workspaceId: "v", workspaceName: "Thesis", ok: true, all: 1 },
        { workspaceId: "x", workspaceName: "Old", ok: false, timedOut: true, all: 0 },
      ],
    };
  if (name === "ui.tab.openRef") return { windowId: 7, workspaceId: "w", focused: true, groups: [], tabs: [], activeTabId: null, activeViewId: null };
  return [];
});

let root: Root | undefined;
let host: HTMLDivElement;
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  calls.length = 0;
  (window as any).key = {
    on: () => () => {},
    actionWindowId: () => 7,
    action,
    invoke: async () => [],
    tabAction: async () => {},
    tabs: async () => ({ tabs: [] }),
    thumbnail: async () => null,
    workspaces: async () => [{ id: "w", name: "Lab" }, { id: "v", name: "Thesis" }],
  };
  (window as any).requestAnimationFrame = (fn: () => void) => setTimeout(fn, 0);
  Element.prototype.scrollIntoView = () => {};
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1400 });
  host = document.createElement("div");
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  host.remove();
});

const settle = (ms = 150) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
function type(text: string) {
  const field = host.querySelector<HTMLTextAreaElement>("textarea")!;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  act(() => {
    setter.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const scopeButton = (label: string) => Array.from(host.querySelectorAll<HTMLButtonElement>(".kx-search-scope button")).find((b) => b.textContent === label)!;
const searches = () => calls.filter(([name]) => name.startsWith("library.find"));

describe("search scope", () => {
  it("searches this workspace by default and every workspace once All workspaces is chosen", async () => {
    const onClose = vi.fn();
    root = createRoot(host);
    act(() => root!.render(<SearchPicker mode="search" invoke={(async () => []) as any} workspaceId="w" placeholder="Search" start={{ kinds: [], filters: [] }} onClose={onClose} />));
    await settle();
    expect(scopeButton("This workspace").getAttribute("aria-pressed")).toBe("true");
    type("sleep");
    await settle();
    expect(searches().every(([name, p]) => name === "library.find" && p.workspaceId === "w")).toBe(true);
    expect(host.querySelector(".kx-found-workspace")).toBeNull();

    calls.length = 0;
    act(() => scopeButton("All workspaces").click());
    await settle();
    expect(scopeButton("All workspaces").getAttribute("aria-pressed")).toBe("true");
    expect(sessionStorage.getItem("key.search.scope")).toBe("all");
    expect(searches().length).toBeGreaterThan(0);
    expect(searches().every(([name, p]) => name === "library.find.all" && p.first === "w" && !("workspaceId" in p) && !("item" in p))).toBe(true);
    // Only the other workspace's hit is labelled; the one left out is said.
    expect(Array.from(host.querySelectorAll(".kx-found-workspace")).map((e) => e.textContent)).toEqual(["Thesis"]);
    expect(host.querySelector(".kx-found-left-out")?.textContent).toBe("Not searched, took too long: Old");

    // Its hit opens in its own workspace's window, through its TabRef.
    const row = Array.from(host.querySelectorAll<HTMLElement>(".kx-found-open")).find((b) => b.textContent?.includes("Sleep and memory"))!;
    act(() => row.click());
    await settle(20);
    expect(onClose).toHaveBeenCalled();
    expect(calls.find(([name]) => name === "ui.tab.openRef")?.[1]).toEqual({ windowId: 7, ref: { type: "content", section: "note", workspaceId: "v", noteId: "n2", title: "Sleep and memory" } });

    // Back to this workspace: library.find again, as before.
    calls.length = 0;
    act(() => scopeButton("This workspace").click());
    await settle();
    expect(searches().every(([name]) => name === "library.find")).toBe(true);
  });

  it("keeps the toggle away while there is one workspace", async () => {
    (window as any).key.workspaces = async () => [{ id: "w", name: "Lab" }];
    sessionStorage.setItem("key.search.scope", "all");
    root = createRoot(host);
    act(() => root!.render(<SearchPicker mode="search" invoke={(async () => []) as any} workspaceId="w" placeholder="Search" start={{ kinds: [], filters: [] }} onClose={() => {}} />));
    type("sleep");
    await settle();
    expect(host.querySelector(".kx-search-scope")).toBeNull();
    expect(searches().every(([name]) => name === "library.find")).toBe(true);
  });

  it("makes each kind of hit the tab that shows it", () => {
    expect(foundTabRef({ kind: "source", id: "s", title: "" } as any, "v")).toEqual({ type: "content", section: "source", workspaceId: "v", sourceId: "s", title: "Untitled" });
    expect(foundTabRef({ kind: "canvas", id: "c", title: "Map" } as any, "v")).toMatchObject({ section: "canvas", canvasId: "c" });
    expect(foundTabRef({ kind: "record", id: "r", title: "Page" } as any, "v")).toMatchObject({ section: "record", recordId: "r" });
    expect(foundTabRef({ kind: "person", id: "p", title: "Ada" } as any, "v")).toMatchObject({ section: "person", entityId: "p" });
    expect(leftOut([{ workspaceName: "A", ok: true }])).toBeUndefined();
    expect(leftOut([{ workspaceName: "A", ok: false }, { workspaceName: "B", ok: false, timedOut: true }])).toBe("Not searched: A, B");
  });
});
