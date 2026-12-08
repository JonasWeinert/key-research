// org.key.agent's renderer contributions: the shell finds the agent only through its points.
import { describe, expect, it } from "vitest";
import { contributedMenu, entryLabel, type PaletteContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import { panels } from "../../../apps/key-office/apps/key/src/renderer/contributions/panels";
import { views } from "../../../apps/key-office/apps/key/src/renderer/contributions/views";
import { contributedSettingsSections, settingsPages } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import { agentContext } from "../ui/index";

describe("org.key.agent contributions", () => {
  it("contributes the inspector's Agent tab, the bottom panel, its view, palette rows and settings section", () => {
    const panel = panels.all().find((p) => p.data.id === "agent");
    expect(panel?.owner).toBe("org.key.agent");
    expect(panel?.data.location).toBe("inspector");
    expect(panel?.native.tab).toBe(true);
    expect(panels.all().find((p) => p.data.id === "agent.bottom")?.data.location).toBe("drawer");
    // No extra edge column any more.
    expect(panels.all().some((p) => p.owner === "org.key.agent" && p.data.location === "agentSidebar")).toBe(false);
    expect(views.all().some((v) => v.data.id === "agent" && v.owner === "org.key.agent")).toBe(true);
    // One AI & agents page: the shell's, with the agent's section.
    expect(settingsPages.all().some((p) => p.data.id === "app.ai" && p.owner === "org.key.shell")).toBe(true);
    expect(contributedSettingsSections("app", "agents").map((s) => s.id)).toContain("app.agents.agent");

    const cx: PaletteContext = { panelOpen: () => false, togglePanel: () => {} };
    const rows = contributedMenu("palette", { view: "sources" }).filter((e) => e.owner === "org.key.agent");
    expect(rows.map((r) => r.data.action)).toEqual(["agent.panel.toggle", "agent.thread.newTab"]);
    expect(entryLabel(rows[0], cx)).toBe("Show agent");
  });

  it("tells the agent which view, document and selection the window shows", () => {
    const base = { workspaceId: "w", documentViewId: undefined, selection: [] };
    expect(agentContext({ ...base, content: { section: "sources" } }).view).toBe("library");
    expect(agentContext({ ...base, content: { section: "record" } }).view).toBe("database");
    expect(agentContext({ ...base, content: { section: "canvas" } }).view).toBe("note");
    expect(agentContext({ ...base, content: undefined }).view).toBe("home");
    expect(agentContext({ ...base, content: { section: "document", path: "/a/Deck.pptx" }, documentViewId: "v1", selection: ["s1"] })).toEqual({
      workspaceId: "w", view: "document", documentKind: "pptx", activeResourceId: "v1", selection: { resourceIds: ["s1"], text: null }, title: "Deck.pptx",
    });
    // The document's own file is what the view already says: not a second "selected item".
    expect(agentContext({ ...base, content: { section: "document", path: "/a/Draft.docx", fileId: "f1" }, documentViewId: "v2", selection: ["f1"] }).selection).toBeNull();
    expect(agentContext({ ...base, content: { section: "file", path: "/a/Notes.pdf", fileId: "f2" }, selection: [] })).toMatchObject({ view: "files", activeResourceId: "f2", title: "Notes.pdf" });
  });
});
