import { describe, expect, it } from "vitest";
import { uiActionSpecs, validateUiAction, type UiActionName } from "./actions-ui";

describe("explicit UI action contracts", () => {
  it("publishes closed inputs and independently owned version-1 specs", () => {
    const specs = uiActionSpecs();
    expect(specs.map(spec => spec.name)).toEqual(["ui.context", "ui.menubar.get", "ui.tab.open", "ui.tab.openRef", "ui.tab.activate", "ui.tab.close", "ui.tab.move", "ui.tab.split", "ui.tab.reorder", "ui.tab.pin", "ui.group.focus", "ui.group.resize", "ui.group.equalize", "ui.tab.group", "ui.tabGroup.update", "ui.tabGroup.remove", "ui.tab.ref", "ui.tabs.saved", "ui.tabs.restore", "ui.pane.history.get", "ui.layout.get", "ui.layout.set", "ui.quickActions.list", "ui.pin.add", "ui.pin.remove", "ui.pane.navigate", "ui.pane.focus", "ui.selection.set", "ui.reveal", "ui.pane.setTitle", "ui.sidebar.setWidth", "ui.inspector.setWidth", "ui.content.setFrame", "ui.overlay.open", "ui.overlay.close", "ui.window.focus", "ui.pane.show", "ui.workspace.switch", "ui.capture.open", "ui.tabSwitcher", "ui.home.open", "ui.record.openFile", "ui.note.takeAppends", "ui.pane.state", "ui.pane.saved", "ui.search.open", "ui.search.preview", "ui.reader.focus", "ui.command.run", "ui.zotero.plugin", "ui.panel.tab", "ui.panel.popOut", "ui.panel.close", "ui.panel.resize", "ui.web.panel", "ui.web.page", "ui.web.findPdf", "ui.pane.split", "ui.pane.close", "ui.document.open", "ui.document.choose", "ui.document.save", "ui.document.autosave", "ui.document.recovery", "ui.document.print", "ui.document.export", "ui.slideShow.start", "ui.project.linkFolder", "ui.workspace.addFiles", "ui.clipboard.readFiles", "ui.clipboard.writeFiles", "ui.file.rename", "ui.file.duplicate", "ui.file.trash", "ui.share.info", "ui.share.save", "ui.share.print", "ui.share.officeExport", "ui.window.fullScreen", "os.dialog.open", "os.dialog.save", "os.file.open", "os.file.reveal", "os.file.openWith", "os.url.open", "os.share.show", "os.drag.start", "os.notification.post", "os.notification.withdraw", "os.mail.compose", "os.services.invoke"]);
    for (const spec of specs) { expect(spec.params.additionalProperties).toBe(false); expect(spec.description).not.toBe(""); expect(spec.result).toHaveProperty(spec.name === "ui.reveal" ? "oneOf" : "properties"); }
    specs[0].params.type = "corrupted"; expect(uiActionSpecs()[0].params.type).toBe("object");
    expect(validateUiAction("ui.context", {})).toEqual({});
    const params = { windowId: 2, viewId: "a", ids: ["x", "y"] };
    const copy = validateUiAction("ui.selection.set", params); copy.ids.push("z"); expect(params.ids).toEqual(["x", "y"]);
  });
  it("accepts each explicit target, open-content variant and reveal anchor", () => {
    for (const content of [{ section: "sources", projectId: "p" }, { section: "note", noteId: "n", title: "" }, { section: "canvas", canvasId: "c" }, { section: "record", recordId: "r" }]) expect(validateUiAction("ui.tab.open", { windowId: 2, workspaceId: "w", groupId: "g", target: content }).target).toEqual(content);
    for (const anchor of [{ kind: "pdf", page: 0, top: 0, text: "quote" }, { kind: "text", text: "quote" }, { kind: "heading", anchor: "heading:methods" }]) expect(validateUiAction("ui.reveal", { windowId: 2, viewId: "v", anchor }).anchor).toEqual(anchor);
    expect(validateUiAction("ui.selection.set", { windowId: 2, viewId: "v", ids: [] }).ids).toEqual([]);
    const text = "😀".repeat(4000);
    expect(validateUiAction("ui.reveal", { windowId: 2, viewId: "v", anchor: { kind: "text", text } }).anchor).toEqual({ kind: "text", text });
  });
  it("rejects implicit targets, unknown/nested keys, malformed ids and non-JSON numeric values", () => {
    const cases: [UiActionName, unknown][] = [
      ["ui.context", { workspaceId: "w" }], ["ui.context", { windowId: 0 }],
      ["ui.tab.activate", { tabId: "t" }], ["ui.pane.focus", { windowId: "2", viewId: "v" }],
      ["ui.tab.open", { windowId: 2, workspaceId: "w", groupId: "g", target: { section: "note" } }],
      ["ui.tab.open", { windowId: 2, workspaceId: "w", groupId: "g", target: { section: "note", noteId: "n", extra: "hidden" } }],
      ["ui.tab.close", { windowId: 2, tabId: " " }], ["ui.tab.close", { windowId: 2, tabId: "t", force: true }],
      ["ui.selection.set", { windowId: 2, viewId: "v", ids: ["a", "a"] }],
      ["ui.selection.set", { windowId: 2, viewId: "v", ids: [null] }],
      ["ui.selection.set", { windowId: 2, viewId: "v", ids: new Array(1) }],
      ["ui.reveal", { windowId: 2, viewId: "v", anchor: { kind: "pdf", page: -1 } }],
      ["ui.reveal", { windowId: 2, viewId: "v", anchor: { kind: "pdf", page: 0, top: NaN } }],
      ["ui.reveal", { windowId: 2, viewId: "v", anchor: { kind: "pdf", page: 0.5 } }],
      ["ui.reveal", { windowId: 2, viewId: "v", anchor: { kind: "text", text: "" } }],
      ["ui.reveal", { windowId: 2, viewId: "v", anchor: { kind: "heading", anchor: "methods" } }],
    ];
    for (const [name, params] of cases) expect(() => validateUiAction(name, params), `${name}: ${JSON.stringify(params)}`).toThrowError(expect.objectContaining({ failure: expect.objectContaining({ code: "invalid_params" }) }));
    expect(() => validateUiAction("ui.missing" as never, {})).toThrowError(expect.objectContaining({ failure: { action: "ui.missing", code: "unknown_action", message: "No such UI action" } }));
  });
});
