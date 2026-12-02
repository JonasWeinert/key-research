// @vitest-environment jsdom
// Turning org.key.office off and on (docs/architecture/plugin-packages.md, "Disabling"), in the
// renderer: the document tab and the slide show's view, the inspector's Document section and the
// seams the shell, notes, files and the review draw documents through go at once; a document tab
// stays and says "Office is turned off" with "Turn on Office"; documents open in their default app
// and the library still knows them; a note keeps its citations but has no Citations pane or card;
// the window's port to the engine is let go. Turning it on brings all of it back without a reload.
// The main half is tests/main-disable.test.ts, the kernel's crates/key-kernel/tests/office_package.rs
// and the host's tests/host.rs.
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { isPluginEnabled, kernelPlugins, resetPluginsForTest } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { seam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { views, ContributedView } from "../../../apps/key-office/apps/key/src/renderer/contributions/views";
import { inspectorSections, DocumentSections } from "../../../apps/key-office/apps/key/src/renderer/contributions/inspector";
import { isDocumentFile, isPresentationFile, openFile } from "../../../apps/key-office/apps/key/src/renderer/open-file";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("electron", () => ({ app: { getPath: () => "/tmp", on: vi.fn(), off: vi.fn() } }));
const asked: [string, unknown][] = [];
(globalThis as { key?: object }).key = { on: () => () => {}, actionWindowId: () => 1, action: async (name: string, params: unknown) => void asked.push([name, params]) };
beforeAll(async () => {
  // As the shell does: every plugin's renderer half, the packages' with them.
  await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
}, 120_000);

let root: Root, container: HTMLDivElement;
beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  asked.length = 0;
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  resetPluginsForTest();
});

const ID = "org.key.office";
const SEAMS = ["editors", "documents", "citations"];
const surfaces = () => ({
  views: views.all().filter((c) => c.owner === ID).map((c) => c.data.id).sort(),
  inspector: inspectorSections.all().filter((c) => c.owner === ID).map((c) => c.data.id),
  seams: SEAMS.filter((s) => !!seam(`org.key.office.${s}`)),
});
const ON = { views: ["document", "show"], inspector: ["document-info"], seams: SEAMS };

it("loads from the plugin index with every surface", async () => {
  const { pluginModules } = await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
  expect(Object.keys(pluginModules).some((file) => file.endsWith("plugins/org.key.office/ui/index.tsx"))).toBe(true);
  expect(surfaces()).toEqual(ON);
});

it("turned off, takes every surface and seam away while documents stay files; on again, restores them", async () => {
  await kernelPlugins.setEnabled({ pluginId: ID, enabled: false });
  expect(isPluginEnabled(ID)).toBe(false);
  expect(surfaces()).toEqual({ views: [], inspector: [], seams: [] });
  // Which files are documents is the shell's: the library and linked folders still know them…
  expect([isDocumentFile("/w/Thesis.docx"), isPresentationFile("/w/Talk.pptx"), isDocumentFile("/w/a.pdf")]).toEqual([true, true, false]);
  // …and they open in their default app.
  asked.length = 0;
  await openFile("/w/Thesis.docx", "w1");
  expect(asked.map(([name]) => name)).toEqual(["os.file.open"]);
  expect(JSON.stringify(asked[0][1])).toContain("/w/Thesis.docx");

  // A document tab keeps its place and offers to turn Office on.
  const cx = { invoke: (async () => null) as never, viewId: "v1", spec: { section: "document", path: "/w/Thesis.docx" }, visible: true, active: true, suspended: false, workspaces: [], refreshKey: 0, task: () => {}, onSave: () => {} };
  await act(async () => root.render(<ContributedView section="document" cx={cx} />));
  expect(container.querySelector("h2")?.textContent).toBe("Office is turned off");
  expect([...container.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Turn on Office"]);
  // The inspector over a document tab with nothing selected says what it shows instead.
  await act(async () => root.render(<DocumentSections invoke={(async () => null) as never} workspaceId="w1" documentViewId="v1" fallback={<p>Nothing</p>} />));
  expect(container.textContent).toBe("Nothing");

  await kernelPlugins.setEnabled({ pluginId: ID, enabled: true });
  expect(surfaces()).toEqual(ON);
  asked.length = 0;
  await openFile("/w/Thesis.docx", "w1");
  expect(asked.map(([name]) => name)).toEqual(["ui.document.open"]);
});

it("a note keeps its citations but draws no Citations pane, card or status item while Office is off", async () => {
  const { NoteCitationsPane } = await import("../../../apps/key-office/apps/key/src/renderer/note-citations");
  const { WorkCards } = await import("../../../apps/key-office/apps/key/src/renderer/citation-model/work-cards");
  const citations = { onCitations: () => {}, cards: new WorkCards(), api: null, open: true, setOpen: () => {}, onKeyDown: () => false };
  await act(async () => void (await kernelPlugins.setEnabled({ pluginId: ID, enabled: false })));
  await act(async () => root.render(<NoteCitationsPane citations={citations} invoke={(async () => null) as never} workspaceId="w1" />));
  expect(container.innerHTML).toBe("");
  // The editor's hover card still has somewhere to go (nothing draws it).
  const handle = citations.cards.show({ mode: "hover", anchor: new DOMRect(0, 0, 1, 1) } as never);
  expect(handle).toBeDefined();
  handle!.close();
  expect(citations.cards.get()).toBeNull();
});

it("lets the window's port to the engine go when Office is turned off", async () => {
  const transport = await import("../ui/transport");
  const connect = vi.fn();
  (globalThis as { key?: { docx?: object } }).key!.docx = { connect, available: async () => true };
  const channel = new MessageChannel();
  const waiting = transport.docxTransport.invoke("doc.info", {});
  window.dispatchEvent(new MessageEvent("message", { data: { type: "key:docx-port" }, ports: [channel.port1], source: window }));
  await vi.waitFor(() => expect(connect).toHaveBeenCalledTimes(1));
  await kernelPlugins.setEnabled({ pluginId: ID, enabled: false });
  await expect(waiting).rejects.toThrow("Office is turned off");
  await kernelPlugins.setEnabled({ pluginId: ID, enabled: true });
  // On again: the next request asks main for a new port.
  void transport.docxTransport.invoke("doc.info", {}).catch(() => undefined);
  await vi.waitFor(() => expect(connect).toHaveBeenCalledTimes(2));
  channel.port2.close();
});
