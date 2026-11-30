import { describe, expect, it } from "vitest";
import { requireUiOpenTarget, uiWindowSnapshot } from "./actions-shell";

describe("real shell snapshot and open guards", () => {
  it("exposes native numeric ids and every docked pane without leaking content payloads", () => {
    const state = { windowId: "private-shell-id", workspaceId: "w", groups: [{ id: "g", tabIds: ["t"], activeTabId: "t" }], tabs: [{ id: "t", groupId: "g", title: "PDF", views: [{ id: "pdf:w:hash", kind: "pdf", title: "PDF", workspaceId: "w", content: { section: "document", secret: "not context" } }], panel: { id: "panel", title: "Details", workspaceId: "w", content: { section: "source", sourceId: "s" } } }], activeTabId: "t", activeViewId: "panel" };
    const context = uiWindowSnapshot(7, state, true);
    expect(context.focused).toBe(true);
    expect(context).toMatchObject({ windowId: 7, groups: [{ groupId: "g" }], tabs: [{ tabId: "t", views: [{ viewId: "pdf:w:hash", kind: "pdf" }, { viewId: "panel", kind: "home" }] }], activeViewId: "panel" });
    expect(JSON.stringify(context)).not.toContain("secret"); expect(JSON.stringify(context)).not.toContain("private-shell-id");
    expect(context.tabs[0].views[1].item).toEqual({ kind: "source", id: "s" });
    context.groups[0].tabIds.push("changed"); expect(state.groups[0].tabIds).toEqual(["t"]);
  });
  it("refuses stale targets and cross-window/group owners at both points in async open", () => {
    const current = { windowId: 7, workspaceId: "w", focused: true, groups: [{ groupId: "g", tabIds: [], activeTabId: null }], tabs: [], activeTabId: null, activeViewId: null };
    expect(() => requireUiOpenTarget(current, "w", "g")).not.toThrow();
    expect(() => requireUiOpenTarget(current, "w", "g", { windowId: 7, groupId: "g" })).not.toThrow();
    for (const state of [undefined, { ...current, workspaceId: "other" }, { ...current, groups: [] }]) expect(() => requireUiOpenTarget(state, "w", "g")).toThrowError(expect.objectContaining({ failure: expect.objectContaining({ code: "target_unavailable" }) }));
    for (const owner of [{ windowId: 8, groupId: "g" }, { windowId: 7, groupId: "other" }]) expect(() => requireUiOpenTarget(current, "w", "g", owner)).toThrow(/already open/);
  });
});
