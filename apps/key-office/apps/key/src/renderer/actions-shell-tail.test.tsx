// @vitest-environment jsdom
// Item 12's last shell verbs, dialogs and other apps, from real call sites. Expectations are the
// legacy requests (tab verbs and preload calls); typed ui.*/os.* calls are read back in those
// terms (test-action-host), so the same cases prove the old and new paths ask main the same
// thing. Unless B1_LEGACY is set, every legacy verb and preload call here is refused.
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import * as host from "./test-action-host";
import { openWebLink } from "../../../../../../plugins/org.key.web/ui/web-search";
import { browseForPdf } from "./find-pdf";
import { openMediaSource } from "../../../../../../plugins/org.key.media/ui/media-open";
import { toggleWebPanel } from "../../../../../../plugins/org.key.web/ui/web-page-open";
import { openDocumentFile, openFile } from "./office/open";
import { filePage } from "./office/integration";
import { addDocuments } from "./workspace-files";
import OpenIn from "./files/OpenIn";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const strict = host.strictActions;
const ws = "tail-workspace";
// Read loosely, so the "before" run works on a test host that predates them.
type Extras = { legacyBridgeCall(name: string, params: Record<string, unknown>): { method: string; args: unknown[]; result(reply: unknown): unknown } | undefined; verbResult(name: string, reply: unknown): unknown };
let sent: [string, ...unknown[]][], root: Root, container: HTMLDivElement;
const replies: Record<string, unknown> = {
  "web-panel": "highlights",
  "workspace-add-files": { added: [{ path: "/w/x.docx", name: "x.docx", copied: true }], unsupported: [], failed: [] },
  fileOpenIn: { apps: [{ id: "default", title: "Preview" }, { id: "cursor", title: "Cursor" }], preferred: "default" },
};
// The legacy preload: each call is recorded; in strict runs it is refused.
const legacy = (method: string) => async (...args: unknown[]) => {
  if (strict) throw Error(`Legacy preload call ${method}`);
  sent.push([method, ...structuredClone(args)]);
  return method === "fileOpenIn" && args.length > 1 ? undefined : replies[method];
};
beforeEach(() => {
  sent = [];
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  const bridge: Record<string, unknown> = {
    on: () => () => {},
    actionWindowId: () => host.TEST_WINDOW_ID,
    openPath: legacy("openPath"), revealPath: legacy("revealPath"), fileOpenIn: legacy("fileOpenIn"),
    tabAction: async (verb: string, payload: Record<string, unknown> = {}) => {
      if (strict) throw Error(`Legacy shell verb ${verb}`);
      sent.push([verb, structuredClone(payload)]); return replies[verb] ?? null;
    },
    // Typed calls, read back as the legacy request main's shared implementation receives.
    action: async (name: string, params: Record<string, unknown>) => {
      const call = (host as Partial<Extras>).legacyBridgeCall?.(name, structuredClone(params));
      if (call) { sent.push([call.method, ...call.args]); return call.result(call.method === "fileOpenIn" && call.args.length > 1 ? undefined : replies[call.method]); }
      const [verb, payload] = host.legacyShellVerb(name, structuredClone(params));
      sent.push([verb, payload]);
      const result = (host as Partial<Extras>).verbResult;
      return result ? result(name, replies[verb] ?? null) : replies[verb] ?? null;
    },
  };
  (window as unknown as { key: unknown }).key = bridge;
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
/** Omitted fields: strict runs never send undefined values; legacy ones did, and main read them as absent. */
const plain = (payload: Record<string, unknown>) => Object.fromEntries(Object.entries(payload).filter(([, v]) => v !== undefined));
const comparable = (calls: [string, ...unknown[]][]) => calls.map(([name, first, ...rest]) => [name, first && typeof first === "object" && !Array.isArray(first) ? plain(first as Record<string, unknown>) : first, ...rest]);

it("opens links in a browser tab and Find PDF's landing page set to attach what it captures", async () => {
  openWebLink("https://example.org/a");
  await browseForPdf("https://publisher.example/p", ws, { id: "s1", title: "Paper" });
  await settle();
  expect(sent).toEqual([
    ["open-url", { url: "https://example.org/a" }],
    ["open-url", { url: "https://publisher.example/p", pdfFor: { workspaceId: ws, sourceId: "s1", title: "Paper" } }],
  ]);
});

it("opens a media source's page beside the pane that asked", async () => {
  await openMediaSource(ws, "m1", undefined, "", { placement: "split", fromViewId: "origin" });
  expect(sent).toEqual([["open-content", { section: "source", workspaceId: ws, sourceId: "m1", title: "Media", placement: "split", fromViewId: "origin" }]]);
});

it("switches a saved page's panel and answers the panel shown", async () => {
  expect(await toggleWebPanel("reader-1", "highlights")).toBe("highlights");
  expect(sent).toEqual([["web-panel", { viewId: "reader-1", tab: "highlights" }]]);
});

it("opens documents in their tab at a place, and other files in their default app", async () => {
  await openDocumentFile("/w/a.docx", ws, { anchor: "heading:methods" }, { placement: "here", fromViewId: "origin" });
  await openFile("/w/b.pdf");
  await openDocumentFile("/w/c.pptx");
  expect(comparable(sent)).toEqual([
    ["open-document", { path: "/w/a.docx", workspaceId: ws, placement: "here", fromViewId: "origin", anchor: "heading:methods" }],
    ["openPath", "/w/b.pdf"],
    ["open-document", { path: "/w/c.pptx" }],
  ]);
});

it("runs a document's File menu through main: new, open, save as, print and close", async () => {
  const context = { workspaceId: ws, viewId: "doc-1", saveNow: () => {}, format: "pptx" as const };
  for (const [page, params] of [["new"], ["open"], ["saveAs"], ["print", { pages: " 2-3 " }], ["print", { range: "selection" }], ["close"]] as [string, Record<string, unknown>?][])
    expect(filePage(context, page, params)).toBe(true);
  await settle();
  expect(sent).toEqual([
    ["open-document", { workspaceId: ws, format: "pptx" }],
    ["choose-document", {}],
    ["save-document", { viewId: "doc-1", saveAs: true }],
    ["print-document", { viewId: "doc-1", pages: "2-3" }],
    ["print-document", { viewId: "doc-1", range: "selection" }],
    ["close-view", { viewId: "doc-1" }],
  ]);
});

it("copies dropped documents into the workspace with the person's tracked-file choice", async () => {
  const result = await addDocuments(ws, ["/in/x.docx", "/in/skip.png"], { folderId: "f1", dir: "sub", label: "Drafts" }, { tracked: "copy", open: false, quiet: true });
  expect(result?.added).toHaveLength(1);
  expect(comparable(sent)).toEqual([["workspace-add-files", { workspaceId: ws, paths: ["/in/x.docx"], folderId: "f1", dir: "sub", tracked: "copy", open: false }]]);
});

it("lists the applications for a file and opens it in the one chosen", async () => {
  await act(async () => root.render(<OpenIn path="/w/notes.md" />)); await settle();
  const select = container.querySelector("select")!;
  expect([...select.options].map((option) => option.textContent)).toEqual(["Open in…", "Preview (preferred)", "Cursor"]);
  await act(async () => { select.value = "cursor"; select.dispatchEvent(new Event("change", { bubbles: true })); }); await settle();
  expect(sent).toEqual([["fileOpenIn", "/w/notes.md"], ["fileOpenIn", "/w/notes.md", "cursor"]]);
  expect(container.querySelector("[role=alert]")).toBeNull();
});
