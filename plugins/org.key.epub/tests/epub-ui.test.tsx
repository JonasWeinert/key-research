// @vitest-environment jsdom
// org.key.epub in the renderer: a book's tab draws its contents beside the book's pages in the
// web page reader (org.key.web's `org.key.web.pageReader`), the page made safe again; a contents
// entry goes to its place; a new highlight keeps the plugin's epub-cfi anchor; the seam opens a
// book in its tab, at a search hit's section; and switching EPUB Books off takes the seam away.
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { kernelPlugins, resetPluginsForTest } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { seam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { EpubReader, readerBook, type BookPages } from "../ui/EpubReader";
import { EPUB_READER_SEAM, type EpubReaderSeam } from "../ui/api";
import { WEB_FOCUS_EVENT, takeWebFocus } from "../../org.key.web/ui/web-page-open";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// jsdom has no ResizeObserver; the reader watches its frame's size with one.
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
// Nor CSS.highlights; a page with no layout opens in reading mode, which paints with them.
(globalThis as { CSS?: object }).CSS ??= {};

const PAGES: BookPages = {
  id: "b1",
  title: "A Small Book",
  metadata: { title: "A Small Book", creators: ["Austen, Jane"] },
  html:
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>A Small Book</title></head><body><article class="key-book">' +
    '<section id="c0" class="key-chapter" data-epub-idref="ch1"><h1 id="c0-start">Chapter One</h1><p id="c0-fox">The <em>quick</em> brown fox.</p><script>alert(1)</script></section>' +
    '<section id="c1" class="key-chapter" data-epub-idref="ch2"><h2 id="c1-n1">Notes</h2><p onclick="steal()">Lighthouses stand on rocks along the coast and keep ships away from them.</p></section></article></body></html>',
  toc: [
    { title: "Chapter One", depth: 0, chapter: 0, target: "c0", offset: 0 },
    { title: "The fox", depth: 1, chapter: 0, target: "c0-fox", offset: 11 },
    { title: "Notes", depth: 0, chapter: 1, target: "c1-n1", offset: 32 },
  ],
  chapters: [
    { title: "Chapter One", target: "c0", start: 0, length: 32 },
    { title: "Notes", target: "c1", start: 32, length: 79 },
  ],
  text: { length: 111, hash: 1 },
  kept: false,
};

const calls: [string, Record<string, unknown>][] = [];
(globalThis as { key?: object }).key = {
  on: () => () => {},
  actionWindowId: () => 1,
  viewCommands: async () => [],
  appSettings: async () => ({ settings: {}, info: {} }),
  action: vi.fn(async (name: string, params: Record<string, unknown>) => {
    calls.push([name, params]);
    if (name === "epub.book") return PAGES;
    if (name === "epub.anchor") return { kind: "epub-cfi", version: 1, cfi: "epubcfi(/6/2[ch1]!/4/4/2,/1:0,/1:5)", quote: "quick", selectors: [] };
    return { ok: true };
  }),
};
const invoke = vi.fn(async (command: string) => (command === "store_source" ? { id: "b1", kind: "epub", title: "A Small Book", creators: [], tags: [], collections: [] } : command === "library_annotations" ? [] : null)) as never;

beforeAll(async () => {
  await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
});
afterEach(() => {
  calls.length = 0;
  resetPluginsForTest();
});

async function draw(node: React.ReactElement) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  return { host, done: async () => (await act(async () => root.unmount()), host.remove()) };
}

it("draws a chapter's page and the contents, and goes to an entry", async () => {
  const { host, done } = await draw(<EpubReader invoke={invoke} workspaceId="w1" sourceId="b1" />);
  expect(calls.map(([name]) => name)).toContain("epub.book");
  // Its text is kept for search the first time it is opened.
  expect(calls.some(([name, p]) => name === "epub.extract" && p.id === "b1")).toBe(true);
  const contents = host.querySelector("nav[aria-label=Contents]")!;
  expect([...contents.querySelectorAll("li button")].map((b) => b.textContent)).toEqual(["Chapter One", "The fox", "Notes"]);
  // The book's pages in the web page reader's sandboxed frame, made safe again (no scripts, no
  // handlers, the no-network policy first).
  const frame = host.querySelector("iframe")!;
  expect(frame.getAttribute("sandbox")).toBe("allow-same-origin");
  const page = frame.getAttribute("srcdoc")!;
  expect(page).toContain("Chapter One");
  expect(page).toContain('<p id="c0-fox">The <em>quick</em> brown fox.</p>');
  expect(page).not.toContain("<script");
  expect(page).not.toContain("onclick");
  expect(page).toContain("Content-Security-Policy");
  expect(host.querySelector(".kx-web-reader-title")?.textContent).toContain("Austen, Jane");
  // A contents entry: the reader is told to go to its element.
  const went = vi.fn();
  window.addEventListener(WEB_FOCUS_EVENT, went);
  await act(async () => (contents.querySelectorAll("li button")[2] as HTMLButtonElement).click());
  expect(went).toHaveBeenCalled();
  window.removeEventListener(WEB_FOCUS_EVENT, went);
  expect(contents.querySelectorAll("li button")[2].getAttribute("aria-current")).toBe("true");
  // Hidden contents come back from the page's button.
  await act(async () => (host.querySelector("[aria-label='Hide contents']") as HTMLButtonElement).click());
  expect(host.querySelector("nav[aria-label=Contents]")).toBeNull();
  await act(async () => (host.querySelector("[aria-label='Show contents']") as HTMLButtonElement).click());
  expect(host.querySelector("nav[aria-label=Contents]")).not.toBeNull();
  await done();
});

it("keeps the plugin's anchor for a new highlight and reads reading mode from the plugin", async () => {
  const book = readerBook("w1", "b1", PAGES);
  const anchor = await book.anchor({ version: 1, kind: "web", selectors: [{ type: "TextQuoteSelector", exact: "quick", prefix: "", suffix: "" }, { type: "TextPositionSelector", start: 15, end: 20 }] });
  expect(anchor).toMatchObject({ kind: "epub-cfi", cfi: expect.stringMatching(/^epubcfi\(/) });
  expect(calls.at(-1)).toEqual(["epub.anchor", { workspaceId: "w1", id: "b1", start: 15, end: 20 }]);
  await book.reflow.document(12);
  expect(calls.at(-1)).toEqual(["epub.reflow.document", { workspaceId: "w1", id: "b1", offset: 12 }]);
  await expect(book.anchor({ version: 1, kind: "web", selectors: [] })).rejects.toThrow();
});

it("opens a book in its tab at a search hit's section, and goes while EPUB Books is off", async () => {
  const books = seam<EpubReaderSeam>(EPUB_READER_SEAM)!;
  expect(books).toBeDefined();
  await books.open("w1", "b1", { target: "heading:c1-n1" }, "A Small Book");
  const open = calls.find(([name]) => name === "ui.tab.open")!;
  expect(open[1]).toMatchObject({ workspaceId: "w1", target: { section: "view", view: "epub", key: "b1", title: "A Small Book" } });
  expect(takeWebFocus("b1")).toMatchObject({ target: "c1-n1" });
  await kernelPlugins.setEnabled({ pluginId: "org.key.epub", enabled: false });
  expect(seam(EPUB_READER_SEAM)).toBeUndefined();
  await kernelPlugins.setEnabled({ pluginId: "org.key.epub", enabled: true });
  expect(seam(EPUB_READER_SEAM)).toBeDefined();
});
