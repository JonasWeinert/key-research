// S7: tab groups in the tab model, and how a window saves and reads them back.
import { describe, expect, it } from "vitest";
import { addTagGroup, closeWorkspaceTab, newTabGroup, pinWorkspaceTab, tagGroupTabs, tagWorkspaceTab, ungroupTagGroup, updateTagGroup, type WorkspaceTabsState } from "./tab-model";
import { readSavedTabs } from "../main/window-state";

const window = (): WorkspaceTabsState => {
  const group = newTabGroup(["a", "b", "c", "d"].map((id) => ({ id, viewId: `v${id}` })));
  return { groups: [group], activeGroupId: group.id };
};
const order = (s: WorkspaceTabsState) => s.groups[0].tabs.map((t) => `${t.id}${t.groupTag ? "*" : ""}`);

describe("tab groups", () => {
  it("gather their tabs, take the first unused colour, and go when their last tab does", () => {
    const made = addTagGroup(window(), ["a", "c"], { name: " Reading " });
    expect(made.id).toBeTruthy();
    expect(made.state.tagGroups).toEqual([{ id: made.id, name: "Reading", color: "grey" }]);
    // c moves beside a, its group's other tab.
    expect(order(made.state)).toEqual(["a*", "c*", "b", "d"]);
    const second = addTagGroup(made.state, ["d"]);
    expect(second.state.tagGroups?.[1].color).toBe("blue");
    // Folded, renamed and recoloured; an unknown colour is ignored.
    let s = updateTagGroup(second.state, made.id!, { collapsed: true, name: "Read", color: "nope" as never });
    expect(s.tagGroups?.[0]).toMatchObject({ name: "Read", color: "grey", collapsed: true });
    // A pinned tab leaves its group and can't join one.
    s = pinWorkspaceTab(s, "a", true);
    expect(tagGroupTabs(s, made.id!)).toEqual(["c"]);
    expect(tagWorkspaceTab(s, "a", made.id!)).toBe(s);
    s = closeWorkspaceTab(s, "c");
    expect(s.tagGroups?.map((t) => t.id)).toEqual([second.id]);
    s = ungroupTagGroup(s, second.id!);
    expect(s.tagGroups).toBeUndefined();
    expect(order(s)).toEqual(["a", "b", "d"]);
  });

  it("are saved with the window and read back, dropping what can't be read", () => {
    const tab = (id: string, extra = {}) => ({ view: { type: "content", section: "note", workspaceId: "w", noteId: id, title: id }, ...extra });
    const saved = readSavedTabs({
      groups: [{ tabs: [tab("a", { groupTag: "t1" }), tab("b", { groupTag: "gone" }), tab("c", { groupTag: "t1", pinned: true })], active: 0, size: 1 }],
      active: 0,
      tagGroups: [{ id: "t1", name: "Reading", color: "teal", collapsed: true }, { id: "t2", name: "Bad", color: "magenta" }],
    });
    expect(saved?.tagGroups).toEqual([{ id: "t1", name: "Reading", color: "teal", collapsed: true }]);
    expect(saved?.groups[0].tabs.map((t) => t.groupTag)).toEqual(["t1", undefined, undefined]);
  });
});

describe("tab recipes in ui actions (S7, S8)", () => {
  it("accepts every kind of TabRef and refuses fields a TabRef has not", async () => {
    const { validateUiAction, validateUiResult } = await import("./actions-ui");
    const refs = [
      { type: "home" },
      { type: "content", section: "note", workspaceId: "v", noteId: "n2", title: "Sleep and memory", projectId: undefined },
      { type: "pdf", workspaceId: "w", hash: "h", title: "Paper", viewState: { page: 3 } },
      { type: "office", kind: "docx", path: "/a.docx" },
      { type: "web", url: "https://example.org", title: "Example", link: { workspaceId: "w", recordId: "r" } },
      { type: "web-pdf", url: "https://example.org/a.pdf", hash: "h", title: "A" },
      { type: "view", view: "org.key.agent/thread", key: "t1", title: "Thread" },
    ];
    for (const ref of refs) {
      expect(validateUiAction("ui.tab.openRef", { windowId: 7, ref })).toBeTruthy();
      expect(validateUiResult("ui.tab.ref", { ref, title: "t" })).toBeTruthy();
    }
    expect(() => validateUiAction("ui.tab.openRef", { windowId: 7, ref: { type: "content", section: "note", title: "x", html: "<b>" } })).toThrow();
    expect(() => validateUiAction("ui.tab.openRef", { windowId: 7, ref: { type: "file" } })).toThrow();
  });
});
