// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { drawHighlightMarkers } from "../ui/web-highlight-markers";

// jsdom has no ResizeObserver (the bars redraw on the window's resize here) or CSS.escape.
vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
vi.stubGlobal("CSS", { escape: (value: string) => value });

const page = () => {
  // The saved page is a frame's document, as in the reader.
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const doc = frame.contentDocument!;
  doc.body.innerHTML = `<p>Sleep <mark class="key-hl" data-annotation="a1" data-color="green">helps memory</mark>.</p>`;
  // jsdom lays nothing out: the mark gets a line's rectangle.
  const mark = doc.querySelector("mark")!;
  mark.getClientRects = () => [{ left: 40, top: 10, right: 120, bottom: 24, width: 80, height: 14 }] as unknown as DOMRectList;
  return doc;
};

it("makes each highlight's margin marker a named button that Enter opens and that keeps focus when redrawn (X1)", async () => {
  const doc = page();
  const onOpen = vi.fn();
  const stop = drawHighlightMarkers(doc, "key-hl", { green: "94 210 129" }, onOpen, { describe: (id) => `Green highlight: “helps memory” (${id})`, ring: "#177878" });
  const bar = doc.querySelector<HTMLElement>(".key-hl-bar")!;
  expect(bar.getAttribute("role")).toBe("button");
  expect(bar.tabIndex).toBe(0);
  expect(bar.getAttribute("aria-label")).toBe("Green highlight: “helps memory” (a1)");

  bar.dispatchEvent(new (doc.defaultView as Window & typeof globalThis).KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  expect(onOpen).toHaveBeenCalledWith("a1", expect.anything());

  bar.focus();
  doc.defaultView?.dispatchEvent(new Event("resize"));
  await new Promise((resolve) => setTimeout(resolve, 50));
  const redrawn = doc.querySelector<HTMLElement>(".key-hl-bar")!;
  expect(redrawn).not.toBe(bar);
  expect(doc.activeElement).toBe(redrawn);
  stop();
});
