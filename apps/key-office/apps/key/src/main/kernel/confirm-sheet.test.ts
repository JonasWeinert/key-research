import { describe, expect, it, vi } from "vitest";
import { ConfirmSheet, confirmText, gateSheets, type ConfirmRequest, type SheetTarget } from "./confirm-sheet";

function target(id = 3) {
  const sent: ConfirmRequest[] = [];
  let gone: (() => void) | undefined;
  const t: SheetTarget = { id, send: (_c, r) => sent.push(r), isDestroyed: () => false, onGone: (l) => { gone = l; return () => { gone = undefined; }; } };
  return { t, sent, close: () => gone?.() };
}
const deps = (t: SheetTarget | undefined) => ({
  target: () => t,
  pluginName: (id: string) => (id === "org.example.p" ? "Reading Time" : id),
  workspaceName: (id: string) => (id === "w1" ? "Thesis" : id),
  actionTitle: async (action: string) => (action === "library.source.delete" ? "Delete source" : undefined),
});
const plugin = { kind: "plugin" as const, pluginId: "org.example.p" };
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("Key's confirmation sheet for plugin calls", () => {
  it("asks the window with words from the manifest and the catalogue, and answers with the person's choice", async () => {
    const { t, sent } = target();
    const sheet = new ConfirmSheet(deps(t));
    const answer = sheet.ask({ caller: plugin, action: "library.source.delete", reason: "destructive", workspaceId: "w1" });
    await flush();
    expect(sent[0]).toMatchObject({ pluginName: "Reading Time", title: "Allow “Reading Time” to delete source?", workspace: "Thesis", destructive: true, confirm: "Allow" });
    sheet.answer(99, sent[0].id, true); // another window cannot answer
    expect(sheet.pending()).toBe(1);
    sheet.answer(3, sent[0].id, true);
    expect(await answer).toBe("allow");
  });
  it("is no when declined, when the window goes, or with no window", async () => {
    const a = target();
    const sheet = new ConfirmSheet(deps(a.t));
    const declined = sheet.ask({ caller: plugin, action: "x.y", reason: "destructive" });
    await flush();
    sheet.answer(3, a.sent[0].id, false);
    expect(await declined).toBeNull();
    const closed = sheet.ask({ caller: plugin, action: "x.y", reason: "sealed" });
    await flush();
    a.close();
    expect(await closed).toBeNull();
    expect(await new ConfirmSheet(deps(undefined)).ask({ caller: plugin, action: "x.y", reason: "destructive" })).toBeNull();
  });
  it("leaves the workspace question and non-plugin callers to others", async () => {
    const { t, sent } = target();
    const sheet = new ConfirmSheet(deps(t));
    expect(await sheet.ask({ caller: plugin, action: "x.y", reason: "workspace", workspaceId: "w1" })).toBeNull();
    expect(await sheet.ask({ caller: { kind: "ui", windowId: 1 } as never, action: "x.y", reason: "destructive" })).toBeNull();
    expect(sent).toHaveLength(0);
    const workspace = vi.fn(async () => "allWorkspaces" as const);
    const confirm = vi.fn(async () => "allow" as const);
    const both = gateSheets(workspace, confirm);
    expect(await both({ caller: plugin, action: "x", reason: "workspace" })).toBe("allWorkspaces");
    expect(await both({ caller: plugin, action: "x", reason: "destructive" })).toBe("allow");
  });
  it("words each kind of question", () => {
    expect(confirmText("sealed", "P", "os.share.show", undefined, undefined)).toMatchObject({ title: "Allow “P” to os share show?", destructive: false });
    expect(confirmText("The plugin asks to send mail", "P", "mail.send", "Send mail", undefined).message).toBe("The plugin asks to send mail.");
  });
});
