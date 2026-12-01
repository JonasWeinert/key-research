// org.key.agent's renderer contributions: the shell finds the agent only through its points.
import { describe, expect, it } from "vitest";
import { contributedMenu, entryLabel, runEntry, type PaletteContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import { panels } from "../../../apps/key-office/apps/key/src/renderer/contributions/panels";
import { views } from "../../../apps/key-office/apps/key/src/renderer/contributions/views";
import { settingsPages } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import { agentContext } from "../ui/index";

describe("org.key.agent contributions", () => {
  it("contributes its sidebar panel, window view, palette row and settings page", () => {
    const panel = panels.all().find((p) => p.data.id === "agent");
    expect(panel?.owner).toBe("org.key.agent");
    expect(panel?.data.location).toBe("agentSidebar");
    expect(panel?.native.width).toBeGreaterThan(300);
    expect(views.all().some((v) => v.data.id === "agent" && v.owner === "org.key.agent")).toBe(true);
    expect(settingsPages.all().some((p) => p.data.id === "app.agent" && p.owner === "org.key.agent")).toBe(true);

    const toggled: string[] = [];
    const cx: PaletteContext = { panelOpen: () => toggled.length > 0, togglePanel: (id) => toggled.push(id) };
    const [row] = contributedMenu("palette", { view: "sources" }).filter((e) => e.owner === "org.key.agent");
    expect(entryLabel(row, cx)).toBe("Show agent");
    void runEntry(row, cx);
    expect(toggled).toEqual(["agent"]);
    expect(entryLabel(row, cx)).toBe("Hide agent");
  });

  it("tells the agent which view, document and selection the window shows", () => {
    const base = { workspaceId: "w", documentViewId: undefined, selection: [] };
    expect(agentContext({ ...base, content: { section: "sources" } }).view).toBe("library");
    expect(agentContext({ ...base, content: { section: "record" } }).view).toBe("database");
    expect(agentContext({ ...base, content: { section: "canvas" } }).view).toBe("note");
    expect(agentContext({ ...base, content: undefined }).view).toBe("home");
    expect(agentContext({ ...base, content: { section: "document", path: "/a/Deck.pptx" }, documentViewId: "v1", selection: ["s1"] })).toEqual({
      workspaceId: "w", view: "document", documentKind: "pptx", activeResourceId: "v1", selection: { resourceIds: ["s1"], text: null },
    });
  });
});
