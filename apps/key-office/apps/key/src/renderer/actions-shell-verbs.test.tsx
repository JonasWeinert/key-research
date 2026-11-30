// @vitest-environment jsdom
// Item 12: the shell's content verbs. Expectations are written in the legacy tab-action shape;
// typed ui.* calls are translated back to it, so the same cases prove the old and new paths
// send main the same request. Unless B1_LEGACY is set, migrated legacy verbs are rejected.
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { forgetItems, openItemAt, setShellContext } from "./item-actions";
import { openNoteAt } from "./note-reveal";
import { GlobalDrawer, GlobalDrawerHost } from "./GlobalDrawer";
import { useOverlayFrames } from "./overlay-frames";
import { contentParams } from "./actions-shell";
import type { Invoke } from "./library-api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const strict = !process.env.B1_LEGACY;
const migrated = ["open-content", "open-source-page", "content-title", "global-overlay-open", "global-overlay-close", "focus-shell", "focus-content", "sidebar-width", "inspector-width"];
const ws = "verbs-workspace";
let root: Root, container: HTMLDivElement, sent: [string, Record<string, unknown>][], listeners: Map<string, (value: unknown) => void>;
const placementOf = (placement?: { mode: string; fromViewId: string }) => placement ? { placement: placement.mode, fromViewId: placement.fromViewId } : {};
// The typed request, in the legacy verb's terms (what main's shared implementation receives).
function legacyOf(name: string, params: Record<string, unknown>): [string, Record<string, unknown>] {
  const { windowId, ...p } = params;
  expect(windowId).toBe(7);
  switch (name) {
    case "ui.tab.open": {
      const { target, placement, workspaceId } = p as { target: Record<string, unknown>; placement?: { mode: string; fromViewId: string }; workspaceId?: string };
      if (target.section === "source" && (target.read !== undefined || target.pdf !== undefined)) { const { section: _section, ...source } = target; return ["open-source-page", { ...(workspaceId ? { workspaceId } : {}), ...source, ...placementOf(placement) }]; }
      return ["open-content", { ...target, ...(workspaceId ? { workspaceId } : {}), ...placementOf(placement) }];
    }
    case "ui.pane.setTitle": return ["content-title", p];
    case "ui.overlay.open": return ["global-overlay-open", { id: p.overlayId }];
    case "ui.overlay.close": return ["global-overlay-close", { id: p.overlayId }];
    case "ui.window.focus": return [p.target === "shell" ? "focus-shell" : "focus-content", {}];
    default: throw Error(`Unexpected action ${name}`);
  }
}
beforeEach(() => {
  sent = []; listeners = new Map(); forgetItems();
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  const reply = (name: string) => name === "global-overlay-open" ? { frames: [{ id: "v", x: 0, y: 0, width: 10, height: 10, image: "data:," }] } : null;
  (window as unknown as { key: unknown }).key = {
    actionWindowId: () => 7,
    on: (event: string, callback: (value: unknown) => void) => { listeners.set(event, callback); return () => listeners.delete(event); },
    tabAction: async (name: string, payload: Record<string, unknown> = {}) => {
      if (strict && migrated.includes(name)) throw Error(`Legacy shell verb ${name}`);
      sent.push([name, structuredClone(payload)]); return reply(name);
    },
    action: async (name: string, params: Record<string, unknown>) => { const call = legacyOf(name, structuredClone(params)); sent.push(call); return reply(call[0]); },
  };
  const invoke: Invoke = async () => { throw Error("No host call expected"); };
  setShellContext({ invoke, workspaceId: ws, viewId: "origin" });
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); setShellContext({ invoke: undefined, workspaceId: undefined, viewId: undefined }); });
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); }); };

it("opens notes, canvases, records and entities with their anchors and the caller's placement", async () => {
  openItemAt({ kind: "note", id: "n1", anchor: "heading:methods" }, "split", "Methods");
  openItemAt({ kind: "canvas", id: "c1" }, "here", "Map");
  openItemAt({ kind: "record", id: "r1", anchor: "row:7" });
  openItemAt({ kind: "person", id: "p1" }, "tab", "Ada");
  openItemAt({ kind: "source", id: "s1" }, "split");
  await settle();
  expect(sent).toEqual([
    ["open-content", { section: "note", workspaceId: ws, noteId: "n1", title: "Methods", reveal: "heading:methods", placement: "split", fromViewId: "origin" }],
    ["open-content", { section: "canvas", workspaceId: ws, canvasId: "c1", title: "Map", placement: "here", fromViewId: "origin" }],
    ["open-content", { section: "record", workspaceId: ws, record: { id: "r1" }, reveal: "row:7" }],
    ["open-content", { section: "person", workspaceId: ws, entityId: "p1", title: "Ada" }],
    ["open-source-page", { workspaceId: ws, sourceId: "s1", title: "Untitled", read: false, placement: "split", fromViewId: "origin" }],
  ].map(([name, payload]) => strict ? [name, Object.fromEntries(Object.entries(payload as object).filter(([, v]) => v !== undefined))] : [name, payload]));
});

it("a split with no originating pane opens a plain tab, exactly as main treats an empty pane id", async () => {
  setShellContext({ viewId: undefined });
  openItemAt({ kind: "note", id: "n2" }, "split", "Plain");
  await settle();
  expect(sent).toHaveLength(1);
  const [name, payload] = sent[0];
  expect(name).toBe("open-content");
  expect(payload).toMatchObject({ section: "note", workspaceId: ws, noteId: "n2", title: "Plain" });
  if (strict) expect(payload).not.toHaveProperty("placement");
});

it("opens a note at a passage, cut to 600 characters", async () => {
  await openNoteAt(ws, "n3", "x".repeat(700), "Long");
  expect(sent).toEqual([["open-content", { section: "note", workspaceId: ws, noteId: "n3", title: "Long", reveal: "x".repeat(600) }]]);
});

it("an overlay captures native frames, follows recaptures and releases on unmount", async () => {
  function Probe() { const frames = useOverlayFrames("probe"); return <span data-count={frames.length}>{frames.map(frame => frame.id).join(",")}</span>; }
  await act(async () => root.render(<Probe />)); await settle();
  const id = sent[0][1].id as string;
  expect(sent[0][0]).toBe("global-overlay-open"); expect(id).toMatch(/^probe-/);
  expect(container.textContent).toBe("v");
  await act(async () => listeners.get("global-overlay-frames")!({ id, frames: [{ id: "w" }, { id: "x" }] }));
  await act(async () => listeners.get("global-overlay-frames")!({ id: "other", frames: [] }));
  expect(container.textContent).toBe("w,x");
  await act(async () => root.render(<></>)); await settle();
  expect(sent.at(-1)).toEqual(["global-overlay-close", { id }]);
});

it("a sheet holds one overlay lease while open and releases it when closed", async () => {
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
  const Sheet = ({ open }: { open: boolean }) => <><GlobalDrawerHost />{open && <GlobalDrawer presentation="sheet" label="Proof" onClose={() => {}}><p>Sheet body</p></GlobalDrawer>}</>;
  await act(async () => root.render(<Sheet open />)); await settle();
  expect(sent.map(([name]) => name)).toEqual(["global-overlay-open"]);
  expect(document.body.textContent).toContain("Sheet body");
  const id = sent[0][1].id;
  await act(async () => root.render(<Sheet open={false} />));
  // The host releases its lease once the closing animation has run.
  await vi.waitFor(async () => { await settle(); expect(sent.at(-1)).toEqual(["global-overlay-close", { id }]); }, { timeout: 3000 });
  expect(sent.filter(([name]) => name === "global-overlay-open")).toHaveLength(1);
  vi.unstubAllGlobals();
});

it("translates omitted fields and empty projects without inventing values", () => {
  expect(contentParams({ section: "sources", workspaceId: "", projectId: "", title: undefined })).toEqual({ target: { section: "sources" } });
  expect(contentParams({ section: "sources", workspaceId: ws, projectId: null })).toEqual({ workspaceId: ws, target: { section: "sources", projectId: null } });
  expect(contentParams({ section: "note", workspaceId: ws, noteId: "n", placement: "here", fromViewId: "v" })).toEqual({ workspaceId: ws, target: { section: "note", noteId: "n" }, placement: { mode: "here", fromViewId: "v" } });
});
