// @vitest-environment jsdom
// Before/after behaviour of the views contribution point on the real tab content
// (WorkspaceContent): which page each content section mounts, with which props, and nothing
// while the spec lacks what the page needs. The pages themselves are stubbed to show their
// props. B1_BEFORE=1 runs it on the code before the contribution point.
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../../../../../../../plugins/org.key.library/ui/SourcePage", async () => ({ default: (await import("./views-stub")).stub("SourcePage"), MediaOff: (await import("./views-stub")).stub("MediaOff") }));
vi.mock("../../../../../../../plugins/org.key.web/ui/WebPageReader", async () => ({ WebPageReader: (await import("./views-stub")).stub("WebPageReader") }));
vi.mock("../../../../../../../plugins/org.key.canvas/ui/CanvasPage", async () => ({ default: (await import("./views-stub")).stub("CanvasPage") }));
vi.mock("../../../../../../../plugins/org.key.library/ui/HighlightsPage", async () => ({ default: (await import("./views-stub")).stub("HighlightsPage") }));
vi.mock("../../../../../../../plugins/org.key.library/ui/InboxPage", async () => ({ default: (await import("./views-stub")).stub("InboxPage") }));
vi.mock("../../../../../../../plugins/org.key.review/ui/v2/ReviewTab", async () => ({ ReviewTab: (await import("./views-stub")).stub("ReviewTab") }));
vi.mock("../../../../../../../plugins/org.key.literature/ui/DatabaseSearchPage", async () => ({ default: (await import("./views-stub")).stub("DatabaseSearchPage") }));
vi.mock("../../../../../../../plugins/org.key.search/ui/SearchPage", async () => ({ default: (await import("./views-stub")).stub("SearchPage"), KindChips: (await import("./views-stub")).stub("KindChips") }));
vi.mock("../../../../../../../plugins/org.key.files/ui/TerminalPane", async () => ({ default: (await import("./views-stub")).stub("TerminalPane") }));
vi.mock("../../../../../../../plugins/org.key.files/ui/LinkedFileView", async () => ({ default: (await import("./views-stub")).stub("LinkedFileView") }));
vi.mock("../../../../../../../plugins/org.key.office/ui/DocumentPane", async () => ({ default: (await import("./views-stub")).stub("DocumentPane") }));
vi.mock("../../../../../../../plugins/org.key.library/ui/EntityPage", async () => ({ default: (await import("./views-stub")).stub("EntityPage") }));
vi.mock("../../../../../../../plugins/org.key.notes/ui/NotePage", async () => ({ default: (await import("./views-stub")).stub("NotePage") }));
vi.mock("../../../../../../../plugins/org.key.library/ui/ReferenceLibrary", async () => ({ default: (await import("./views-stub")).stub("ReferenceLibrary") }));
vi.mock("../../../../../../../plugins/org.key.library/ui/HomeView", async () => ({ default: (await import("./views-stub")).stub("HomeView") }));
import WorkspaceContent from "../WorkspaceContent";
// The views are the plugins' contributions, registered as the app's entry loads them.
import "../plugin-index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  (window as unknown as { key: unknown }).key = { on: () => () => {}, workspaces: async () => [], projects: async () => [], invoke: async () => [], action: async () => [], actionWindowId: () => 1, tabAction: async () => null };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const specs: Record<string, Record<string, unknown>> = {
  source: { sourceId: "s1" },
  "source-missing": { section: "source" },
  webpage: { sourceId: "s2" },
  canvas: { canvasId: "c1" },
  highlights: {},
  inbox: {},
  review: { entityId: "r1" },
  databases: {},
  search: {},
  terminal: { folderId: "f1", dir: "sub" },
  file: { fileId: "x1" },
  document: { path: "/d.docx", format: "docx" },
  person: { entityId: "p1" },
  tag: { entityId: "t1" },
  note: { noteId: "n1" },
  "note-missing": { section: "note" },
};

it("mounts each content section's page with its props", async () => {
  const tabs = { tabs: [{ id: "t", views: [{ id: "view" }] }], activeTabId: "t", activeViewId: "view" } as never;
  const drawn: Record<string, string[]> = {};
  for (const [name, extra] of Object.entries(specs)) {
    const spec = { section: name, workspaceId: "w1", ...extra } as never;
    await act(async () => root.render(<WorkspaceContent key={name} viewId="view" spec={spec} visible tabs={tabs} />));
    await act(async () => {});
    drawn[name] = [...host.querySelectorAll("[data-view]")].map((el) => `${el.getAttribute("data-view")} ${el.textContent}`);
  }
  expect(drawn).toMatchSnapshot();
});
