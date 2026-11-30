// @vitest-environment jsdom
import React, { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createActionSpecimenHost, specimenPdf, specimenSources, specimenWorkspace } from "../action-specimen-model";

// jsdom has no PDF raster/canvas worker. Only that boundary is replaced in these DOM
// tests; the static build/capture uses the real PDF.js engine and our PDF range host.
vi.mock("@key-reader/pdfjs/PdfJsBenchmarkApp", () => ({ default: ({ onChromeStateChange }: { onChromeStateChange: (state: unknown) => void }) => {
  useEffect(() => { onChromeStateChange({ ready: true, title: "Fixture PDF", zoom: 1, pageCount: 1, status: "Ready", searchQuery: "", searchCount: 0, activeSearchIndex: -1, searchResults: [], searching: false, activePanel: null, commentCount: 0, comments: [], activeCommentId: null, outlineCount: 0, referenceCount: 0 }); }, []);
  return <div data-pdf-engine="jsdom-boundary" />;
} }));
import { ActionSpecimen, actionSpecimenBuilders, installActionSpecimenHost, type ActionSpecimenSurface } from "../action-specimen-builders";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | undefined, container: HTMLDivElement;
beforeAll(() => {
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
});


// Before/after behaviour of the inspector-sections contribution point on the real inspector:
// which sections show under a source's card, in which order, with what. B1_BEFORE=1 runs it on
// the code before the contribution point.
it("shows a source's inspector sections in order", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-30T12:00:00Z"));
  const host = createActionSpecimenHost(); installActionSpecimenHost(host);
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => root!.render(<ActionSpecimen surface="source-inspector" host={host} />));
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  const scroll = document.querySelector(".kx-inspector-panel-scroll")!;
  const parts = [...scroll.children].map((el) => `${el.tagName.toLowerCase()}.${[...el.classList].join(".")}: ${(el.querySelector("h4")?.textContent ?? el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 160)}`);
  expect(parts).toMatchSnapshot();
  // The card's toolbar, as markup: the same buttons, labels, icons, hover text and names.
  Object.defineProperty(navigator, "platform", { value: "MacIntel", configurable: true });
  await act(async () => root!.render(<ActionSpecimen surface="source-inspector" host={host} key="again" />));
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  expect(document.querySelector(".kx-inspector-actions")!.outerHTML).toMatchSnapshot();
  expect(host.unexpected).toEqual([]);
});
