// @vitest-environment jsdom
// Before/after behaviour of the share-targets contribution point on the real control: the Share
// popover's sections and actions for every kind Key shares. B1_BEFORE=1 runs it on the code
// before the contribution point.
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../item-actions", async (original) => ({ ...(await original<typeof import("../item-actions")>()), toast: () => {} }));
import { ShareHost } from "../share/SharePopover";
import { installShareProviders } from "../share/providers";
import { openShare } from "../share/share";
import { setShellContext } from "../item-actions";
import type { ShareTarget } from "../share/registry";
// Citing goes through org.key.citations' seams (its renderer half, as the shell loads it).
import "../../../../../../../plugins/org.key.citations/ui/index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(navigator, "platform", { value: "MacIntel", configurable: true });
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  (window as unknown as { key: unknown }).key = { on: () => () => {} };
  setShellContext({ invoke: (async () => null) as never, workspaceId: "w1" });
  installShareProviders();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const source = { item: { kind: "source" as const, id: "s1" }, title: "Growth" };
const targets: Record<string, ShareTarget> = {
  pdf: { kind: "pdf", title: "Growth.pdf", workspaceId: "w1", path: "/x/Growth.pdf", items: [source] },
  source: { kind: "source", title: "Growth", workspaceId: "w1", items: [source], path: "/x/Growth.pdf" },
  items: { kind: "items", title: "2 sources", workspaceId: "w1", items: [source, { item: { kind: "source", id: "s2" }, title: "Inequality" }] },
  note: { kind: "note", title: "Ideas", workspaceId: "w1", items: [{ item: { kind: "note", id: "n1" }, title: "Ideas" }] },
  document: { kind: "document", title: "Draft", workspaceId: "w1", path: "/x/Draft.docx", exports: [{ id: "pdf", label: "PDF" }] },
  web: { kind: "web", title: "Page", workspaceId: "w1", url: "https://example.org/a" },
  file: { kind: "file", title: "data.csv", workspaceId: "w1", path: "/x/data.csv" },
  collection: { kind: "collection", title: "Reading", workspaceId: "w1", collectionId: "c1" },
  library: { kind: "library", title: "Library", workspaceId: "w1" },
  canvas: { kind: "canvas", title: "Board", workspaceId: "w1", items: [{ item: { kind: "canvas", id: "c1" }, title: "Board" }] },
  entity: { kind: "entity", title: "Ada", workspaceId: "w1", items: [{ item: { kind: "person", id: "p1" }, title: "Ada" }] },
};

it("shows each kind's share sections and actions in the popover", async () => {
  await act(async () => root.render(<ShareHost invoke={(async () => null) as never} views={() => []} />));
  const drawn: Record<string, string[]> = {};
  for (const [name, target] of Object.entries(targets)) {
    await act(async () => openShare({ target, at: { x: 10, y: 10 } }));
    await act(async () => {});
    const popover = document.querySelector(".kx-share") ?? document.body;
    drawn[name] = [...popover.querySelectorAll("h3, h4, [role=heading], button")].map((el) => (el.textContent ?? "").replace(/\s+/g, " ").trim()).filter(Boolean);
  }
  expect(drawn).toMatchSnapshot();
});
