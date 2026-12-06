// @vitest-environment jsdom
import React, { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { resetPluginsForTest } from "./contributions/lifecycle";
import cases from "./action-specimen-cases.json";
import { createActionSpecimenHost, specimenPdf, specimenSources, specimenWorkspace } from "./action-specimen-model";

// jsdom has no PDF raster/canvas worker. Only that boundary is replaced in these DOM
// tests; the static build/capture uses the real PDF.js engine and our PDF range host.
vi.mock("@key-reader/pdfjs/PdfJsBenchmarkApp", () => ({ default: ({ onChromeStateChange }: { onChromeStateChange: (state: unknown) => void }) => {
  useEffect(() => { onChromeStateChange({ ready: true, title: "Fixture PDF", zoom: 1, pageCount: 1, status: "Ready", searchQuery: "", searchCount: 0, activeSearchIndex: -1, searchResults: [], searching: false, activePanel: null, commentCount: 0, comments: [], activeCommentId: null, outlineCount: 0, referenceCount: 0 }); }, []);
  return <div data-pdf-engine="jsdom-boundary" />;
} }));
import { ActionSpecimen, actionSpecimenBuilders, installActionSpecimenHost, type ActionSpecimenSurface } from "./action-specimen-builders";
import { unnamedControls } from "./a11y/names";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// Plugin packages' .tsx sit outside this package and are compiled with the classic JSX runtime under vitest.
(globalThis as { React?: typeof React }).React = React;
let root: Root | undefined, container: HTMLDivElement;
beforeAll(async () => {
  // Settings › Plugins loads on first open; load it up front so its specimen draws in one pass.
  await import("./PluginsSettings");
  // The canvas view (org.key.canvas) loads its page on first open too.
  await import("../../../../../../plugins/org.key.canvas/ui/CanvasPage");
  // The note tab (org.key.notes) loads its page and the editor on first use too.
  await import("../../../../../../plugins/org.key.notes/ui/NotePage");
  await (await import("../../../../../../plugins/org.key.notes/ui/note-editor")).loadNoteEditor();
  // The PDF reader (org.key.pdf) is a PDF tab's own page; elsewhere it loads when first drawn.
  await import("../../../../../../plugins/org.key.pdf/ui/PdfReader");
  // As the specimen page does (shell-specimen.tsx): the plugins' contributions, the reference
  // managers' sections of Settings › This workspace › Reference managers among them.
  await import("./plugin-index");
  vi.stubGlobal("ResizeObserver", class {
    constructor(private callback: ResizeObserverCallback) {}
    observe(element: HTMLElement) { this.callback([{ target: element, contentRect: element.getBoundingClientRect(), borderBoxSize: [{ inlineSize: 1000, blockSize: 700 }] } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver); }
    disconnect() {} unobserve() {}
  });
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} unobserve() {} });
  Object.defineProperty(window, "matchMedia", { configurable: true, value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  HTMLElement.prototype.scrollIntoView = () => {};
  // jsdom supplies no layout; feed the real virtual list a viewport instead of
  // replacing its row renderer/virtualizer with a test implementation.
  for (const [property, value] of Object.entries({ clientWidth: 1000, clientHeight: 700, offsetWidth: 1000, offsetHeight: 700 })) Object.defineProperty(HTMLElement.prototype, property, { configurable: true, get: () => value });
  HTMLElement.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 1000, 700);
});
afterEach(async () => {
  await act(async () => root?.unmount()); root = undefined; container?.remove();
  vi.useRealTimers();
  // A specimen that draws a plugin turned off (canvas-off) has a window of its own when captured.
  resetPluginsForTest();
});

describe("main-view specimen fixtures", () => {
  it("supplies independent host data and rejects unknown commands even if a view catches them", async () => {
    const host = createActionSpecimenHost();
    const source = await host.invoke<{ title: string }>("store_source", { id: specimenSources[0].id }, specimenWorkspace);
    source.title = "Changed";
    expect((await host.invoke<{ title: string }>("store_source", { id: specimenSources[0].id })).title).toBe("Memory, sleep and learning");
    await expect(host.invoke("not_a_fixture_command")).rejects.toThrow("Unmocked specimen");
    expect(host.unexpected).toEqual(["not_a_fixture_command"]);
  });
  it("serves the original PDF bytes in exact managed-source ranges", async () => {
    const host = createActionSpecimenHost(), bytes = specimenPdf(), text = new TextDecoder().decode(bytes);
    const offsets = [...text.matchAll(/^(\d+) 0 obj$/gm)].map(match => match.index!);
    expect(offsets).toHaveLength(5);
    const xref = Number(/startxref\n(\d+)/.exec(text)![1]);
    expect(text.slice(xref, xref + 4)).toBe("xref");
    for (const offset of offsets) expect(text).toContain(`${String(offset).padStart(10, "0")} 00000 n`);
    const pieces = await Promise.all([0, 100, 300].map((offset, i) => host.invoke<ArrayBuffer>("library_source_range", { hash: "specimen-pdf", offset, length: [100, 200, bytes.length - 300][i] })));
    expect(pieces.flatMap(piece => [...new Uint8Array(piece)])).toEqual([...bytes]);
    await expect(host.invoke("library_source_range", { hash: "wrong", offset: 0, length: 5 })).rejects.toThrow("Invalid PDF");
  });
  for (const theme of ["light", "dark"]) for (const surface of Object.keys(cases) as ActionSpecimenSurface[]) {
    it(`mounts real ${surface} content with only the fixture host (${theme})`, async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-11-30T12:00:00Z"));
      localStorage.clear(); document.documentElement.dataset.theme = theme;
      const host = createActionSpecimenHost(); installActionSpecimenHost(host);
      container = document.createElement("div"); document.body.append(container); root = createRoot(container);
      await act(async () => root!.render(<ActionSpecimen surface={surface} host={host} />));
      // Flush lazy note editors and the library's debounced initial query.
      await act(async () => { await vi.advanceTimersByTimeAsync(500); });
      if (surface === "app-menu") await act(async () => { container.querySelector<HTMLButtonElement>(".b1-specimen-menu-trigger")!.click(); });
      expect(host.unexpected).toEqual([]);
      const fixture = cases[surface], view = document.querySelector(fixture.selector);
      expect(view, surface).not.toBeNull();
      expect(view!.textContent!.replace(/\s+/g, " ")).toContain(fixture.text);
      expect(host.unexpected).toEqual([]);
      expect(Object.keys(actionSpecimenBuilders)).toEqual(Object.keys(cases));
      // F10: every control the surface draws has a name a screen reader can say.
      if (theme === "light") expect(unnamedControls(container), surface).toEqual([]);
      if (surface === "source-inspector") {
        expect(document.querySelector<HTMLTextAreaElement>('[aria-label="Title"]')?.value).toBe(specimenSources[0].title);
        expect(document.querySelector(".kx-inspector-facts")?.textContent).toContain("Journal of Learning");
      }
      if (surface === "canvas") expect(document.querySelectorAll(".kx-canvas-node")).toHaveLength(3);
    });
  }
});
