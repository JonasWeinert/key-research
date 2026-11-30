import { createRoot } from "react-dom/client";
import { WebPageReader, type WebAnnotation } from "./WebPageReader";
import type { Invoke } from "./library-api";
import "./native.css";
import "./reference-library.css";
import "./web-specimen.css";
const theme = new URLSearchParams(location.search).get("theme") === "dark" ? "dark" : "light";
document.documentElement.dataset.theme = theme;
const title = "Evidence survives the journey", paragraphs = ["A saved web page remains readable offline. Its source metadata, highlights and comments stay together.", "The selected evidence can be linked from a note and returned to in its original context.", "Annotations use text quotes and positions so a highlight can find its place again when formatting changes."];
const fullText = title + paragraphs.join(""), exact = "selected evidence can be linked from a note", start = fullText.indexOf(exact);
const annotations: WebAnnotation[] = [{ id: "web-highlight", documentId: "web", text: exact, comment: "Use this observation in the evidence review.", color: "orange", createdAt: "2026-11-30T12:00:00Z", updatedAt: "2026-11-30T12:00:00Z", anchor: { version: 1, kind: "web", selectors: [{ type: "TextQuoteSelector", exact, prefix: fullText.slice(Math.max(0, start - 32), start), suffix: fullText.slice(start + exact.length, start + exact.length + 32) }, { type: "TextPositionSelector", start, end: start + exact.length }] } }];
const source = { id: "web", kind: "web", title, url: "https://publisher.test/evidence", creators: [{ family: "Doe", given: "Jane" }], year: 2024, tags: [], collections: [], properties: {}, starred: false, indexStatus: "ready", addedAt: 1, updatedAt: 1, indexedChunks: 1, indexedTotal: 1, noteCount: 0, annotationCount: 1 };
const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="key-snapshot" content='{"url":"https://publisher.test/evidence","capturedAt":"2026-11-30T12:00:00Z"}'><title>${title}</title><style>body{margin:0;padding:48px 56px;background:#fff;color:#242424;font:18px/1.8 Georgia,serif}h1{font-size:32px;line-height:1.2}p{margin:24px 0}</style></head><body><article><h1>${title}</h1>${paragraphs.map(text => `<p>${text}</p>`).join("")}</article></body></html>`;
const invoke: Invoke = async <T,>(command: string) => {
  if (command === "store_source") return source as T;
  if (command === "saved_page_html") return { html } as T;
  if (command === "library_annotations") return annotations as T;
  if (command === "store_analysis") return { analysis: { engine: "html" }, references: [], citations: [] } as T;
  if (command === "store_web_references_detect") return { scan: { references: [], citations: [], method: "none" } } as T;
  if (command === "store_highlight_uses") return [] as T;
  throw Error(`Unexpected web specimen command: ${command}`);
};
Object.assign(window, { key: { action: <T,>(name: string, params: Record<string, unknown>) => {
  if(name !== "library.links.highlightUses" || params.workspaceId !== "specimen") throw Error(`Unexpected web specimen action: ${name}`);
  const { workspaceId, ...args } = params;
  return invoke<T>("store_highlight_uses", args, workspaceId as string);
}, on: () => () => {}, appSettings: async () => ({ settings: { theme, keyboard: { keymap: {}, vim: false }, readingMode: { web: false, pdf: false } } }), tabAction: async () => ({}) } });
createRoot(document.getElementById("root")!).render(<main className="web-specimen"><WebPageReader invoke={invoke} workspaceId="specimen" sourceId="web" panelTab="highlights" /></main>);
