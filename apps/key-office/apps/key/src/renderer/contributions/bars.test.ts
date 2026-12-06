// S12: the bars' layout (shared/bars.ts) and the pin actions (quick-actions.ts).
import { describe, expect, it, vi } from "vitest";
import { arrangeBar, barsFor, keepAbsent, withPin } from "../../shared/bars";
import { checkLayoutChoice, KEY_LAYOUT, type ActiveLayout, type LayoutChoice } from "../../shared/shell-layout";
import { CommandRegistry } from "../commands/registry";
import { contributeQuickAction, installBarActions, pinCandidates, resolvePin } from "./quick-actions";

const entries = ["a.b.c/one", "a.b.c/two", "a.b.c/three"].map((id) => ({ id, value: id }));

describe("the bars' layout", () => {
  it("is the plugins' order until the person changes it, with hidden entries listed and pins after", () => {
    expect(arrangeBar(entries).map((a) => a.id)).toEqual(["a.b.c/one", "a.b.c/two", "a.b.c/three"]);
    const arranged = arrangeBar(entries, { order: ["a.b.c/three", "pin:command:palette", "a.b.c/one"], hidden: ["a.b.c/one"], pins: ["command:palette", "org.key.notes/new-note"] });
    expect(arranged.map((a) => [a.id, a.hidden])).toEqual([
      ["a.b.c/three", false],
      ["pin:command:palette", false],
      ["a.b.c/one", true],
      // Unlisted: after the listed entry before it.
      ["a.b.c/two", false],
      ["pin:org.key.notes/new-note", false],
    ]);
  });

  it("keeps the place of an entry whose plugin is off", () => {
    expect(keepAbsent(["a", "c", "b"], ["a", "gone", "b", "c"])).toEqual(["a", "gone", "c", "b"]);
  });

  it("follows a workspace's own bars, else the app-wide ones", () => {
    const layout = { sidebar: { hidden: ["a.b.c/one"] }, workspaces: { w: { sidebar: { hidden: [] } } } };
    expect(barsFor(layout, "w").sidebar).toEqual({ hidden: [] });
    expect(barsFor(layout, "v").sidebar).toEqual({ hidden: ["a.b.c/one"] });
    const unpinned = withPin({ pins: ["command:x"], order: ["pin:command:x", "a.b.c/one"], hidden: ["pin:command:x"] }, "command:x", false);
    expect(unpinned).toEqual({ pins: [], order: ["a.b.c/one"], hidden: [] });
  });

  it("checks a renderer's choice before the kernel", () => {
    expect(checkLayoutChoice({ sidebar: { order: ["a.b.c/one", "a.b.c/one"] }, workspace: "w" })).toEqual({ sidebar: { order: ["a.b.c/one"] }, workspace: "w" });
    for (const bad of [{ sidebar: { pins: ["../x"] } }, { forgetWorkspace: true }, { bottomBar: { order: ["nope"] } }, { sidebar: { pins: Array.from({ length: 33 }, (_, i) => `command:c${i}`) } }])
      expect(() => checkLayoutChoice(bad)).toThrow();
  });
});

describe("pins", () => {
  it("are quick actions of running plugins and commands, added and removed through the actions", async () => {
    const registry = new CommandRegistry();
    registry.register({ id: "palette", title: "Commands…", category: "General", run: () => {} });
    const off = contributeQuickAction("org.example.thing", { id: "go", title: "Go", icon: "nope", command: "org.example.thing.go" });
    expect(resolvePin("org.example.thing/go", registry, () => true)).toMatchObject({ title: "Go", icon: "puzzle", plugin: "org.example.thing" });
    expect(resolvePin("org.example.thing/go", registry, () => false)).toBeUndefined();
    expect(resolvePin("command:palette", registry)).toMatchObject({ title: "Commands…", command: "palette" });
    expect(pinCandidates(registry, () => true).map((c) => c.target)).toEqual(expect.arrayContaining(["org.example.thing/go", "command:palette"]));

    let layout: ActiveLayout = { ...KEY_LAYOUT };
    const choose = vi.fn(async (choice: LayoutChoice) => {
      layout = choice.workspace ? { ...layout, workspaces: { ...layout.workspaces, [choice.workspace]: { sidebar: choice.sidebar, bottomBar: choice.bottomBar } } } : { ...layout, ...(choice.sidebar ? { sidebar: choice.sidebar } : {}), ...(choice.bottomBar ? { bottomBar: choice.bottomBar } : {}) };
    });
    const handlers = new Map<string, (p: Record<string, unknown>) => unknown>();
    installBarActions({ handle: (name, fn) => (handlers.set(name, fn), () => handlers.delete(name)) }, { workspaceId: () => "w", rows: (_bar, choice) => (choice.pins ?? []).map((t) => ({ id: `pin:${t}`, title: t, hidden: false, pin: t, available: true })) }, choose, () => layout);
    const added = (await handlers.get("ui.pin.add")!({ bar: "bottomBar", target: "org.example.thing/go" })) as { own: boolean; bottomBar: { pins: string[]; entries: unknown[] } };
    expect(choose).toHaveBeenLastCalledWith({ bottomBar: { pins: ["org.example.thing/go"] } });
    expect(added).toMatchObject({ own: false, bottomBar: { pins: ["org.example.thing/go"], entries: [{ id: "pin:org.example.thing/go", kind: "pin", available: true }] } });
    await handlers.get("ui.pin.remove")!({ bar: "bottomBar", target: "org.example.thing/go" });
    expect(layout.bottomBar?.pins).toEqual([]);
    // A workspace of its own keeps its own bars.
    await handlers.get("ui.layout.set")!({ bar: "sidebar", hidden: ["a.b.c/one"], scope: "workspace" });
    expect(layout.workspaces?.w?.sidebar).toEqual({ hidden: ["a.b.c/one"] });
    off();
    await expect(Promise.resolve().then(() => handlers.get("ui.pin.add")!({ bar: "sidebar", target: "org.example.thing/go" }))).rejects.toThrow(/Nothing to pin/);
  });
});
