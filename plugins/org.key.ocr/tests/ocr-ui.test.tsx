// @vitest-environment jsdom
// org.key.ocr in the renderer: its seam runs the typed actions; the PDF reader's offer (where a
// PDF has no text) recognises it with a wait from the motion set and Stop; the recognised pages
// become the reader's page text, which selects and finds like any other; switching Text
// Recognition off takes the seam away.
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { kernelPlugins, resetPluginsForTest } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { seam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { RecognizeOffer, useRecognizeText } from "../../org.key.pdf/ui/recognize-text";
import { fetchTextPage, searchReaderDocument, setRecognizedText } from "../../org.key.pdf/ui/reader/pdfjs/reader-model";
import { RECOGNIZER_SEAM, type Recognizer } from "../ui/api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const page = { page: 0, text: "Сон", characters: [...("Сон")].map((value, i) => ({ value, bounds: { left: 0.1 + i * 0.01, top: 0.1, right: 0.11 + i * 0.01, bottom: 0.12 } })) };
const calls: [string, unknown][] = [];
let finish: (() => void) | undefined;
(globalThis as { key?: object }).key = {
  on: () => () => {},
  actionWindowId: () => 1,
  action: vi.fn(async (name: string, params: unknown) => {
    calls.push([name, params]);
    if (name === "pdf.ocr") {
      await new Promise<void>((resolve) => (finish = resolve));
      return { source: "s1", hash: "h1", engine: "vision", pages: [0], read: 1, characters: 3 };
    }
    if (name === "pdf.ocr.text") return { hash: "h1", engine: "vision", pages: calls.some(([n]) => n === "pdf.ocr") ? [page] : [] };
    return { cancelled: true };
  }),
};
beforeAll(async () => {
  await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
});
afterEach(resetPluginsForTest);

it("runs the typed actions and goes while Text Recognition is off", async () => {
  const r = seam<Recognizer>(RECOGNIZER_SEAM)!;
  expect(await r.text("w1", "h1")).toEqual([]);
  await r.cancel("w1", "s1");
  expect(calls.map(([name]) => name)).toEqual(["pdf.ocr.text", "pdf.ocr.cancel"]);
  expect(calls[0][1]).toEqual({ workspaceId: "w1", hash: "h1" });
  await kernelPlugins.setEnabled({ pluginId: "org.key.ocr", enabled: false });
  expect(seam(RECOGNIZER_SEAM)).toBeUndefined();
  await kernelPlugins.setEnabled({ pluginId: "org.key.ocr", enabled: true });
  expect(seam(RECOGNIZER_SEAM)).toBeDefined();
});

it("offers Recognize Text where a PDF has no text, waits with Stop, and reads the pages in", async () => {
  const reload = vi.fn();
  const notices: string[] = [];
  function Reader() {
    const recognize = useRecognizeText({ hash: "h1", workspaceId: "w1", sourceId: async () => "s1", reload, onNotice: (m) => notices.push(m) });
    return <RecognizeOffer recognize={recognize} />;
  }
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<Reader />));
  expect(host.textContent).toContain("This PDF has no text to select or search.");
  const button = [...host.querySelectorAll("button")].find((b) => b.textContent === "Recognize Text")!;
  await act(async () => button.click());
  expect(host.querySelector("[role=status]")?.textContent).toContain("Recognizing text on this computer");
  expect(host.querySelector(".kx-waiting")).not.toBeNull();
  await act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Stop")!.click());
  expect(calls.some(([name, params]) => name === "pdf.ocr.cancel" && (params as { source: string }).source === "s1")).toBe(true);
  await act(async () => finish!());
  expect(calls.find(([name]) => name === "pdf.ocr")![1]).toEqual({ workspaceId: "w1", source: "s1" });
  expect(reload).toHaveBeenCalledWith([0]);
  expect(notices).toEqual(["Text recognised on 1 page"]);
  // Recognised: the offer goes, and the page reads, selects and finds as the recognised text.
  expect(host.textContent).toBe("");
  const pdfPage = { getTextContent: async () => ({ items: [], styles: {} }), getViewport: () => ({ width: 100, height: 100, transform: [1, 0, 0, 1, 0, 0] }) };
  const text = await fetchTextPage("h1", 0, { page: pdfPage } as never);
  expect(text.text).toBe("Сон");
  expect(text.characters[0].bounds?.left).toBeCloseTo(0.1);
  const found = await searchReaderDocument("h1", "сон", new Map());
  expect(found.map((m) => [m.page, m.start, m.end])).toEqual([[0, 0, 2]]);
  setRecognizedText("h1", []);
  expect((await fetchTextPage("h1", 0, { page: pdfPage } as never)).text).toBe("");
  root.unmount();
});
