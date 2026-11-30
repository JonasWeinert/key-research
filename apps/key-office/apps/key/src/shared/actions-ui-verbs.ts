/** Typed actions run by one of the shell's tab verbs: main's single implementation of each (the
 *  legacy `key:tab-action` handler and these actions call the same code). Each names its verb,
 *  how its explicit params become the verb's payload, and how the verb's reply becomes the
 *  action's result (none: the window's state). */
import type { UiActionName, UiActionParams, UiPlacement } from "./actions-ui";

type Payload = Record<string, unknown>;
interface VerbAction { verb: string; payload?(params: Payload): Payload; reply?(reply: unknown): unknown }
const placed = ({ placement, ...rest }: Payload) => ({ ...rest, ...(placement ? { placement: (placement as UiPlacement).mode, fromViewId: (placement as UiPlacement).fromViewId } : {}) });
const value = (reply: unknown) => reply;
export const UI_VERBS: Partial<Record<UiActionName, VerbAction>> = {
  "ui.panel.tab": { verb: "panel-tab" },
  "ui.panel.popOut": { verb: "panel-pop-out" },
  "ui.panel.close": { verb: "panel-close" },
  "ui.panel.resize": { verb: "panel-resize" },
  "ui.web.panel": { verb: "web-panel", reply: panel => ({ panel: panel === false || typeof panel === "string" ? panel : false }) },
  "ui.web.page": { verb: "web-page" },
  "ui.web.findPdf": { verb: "find-pdf-banner" },
  "ui.browser.open": { verb: "embedded-browser-open", reply: value },
  "ui.browser.bounds": { verb: "embedded-browser-bounds", reply: value },
  "ui.browser.close": { verb: "embedded-browser-close", reply: value },
  "ui.browser.navigate": { verb: "embedded-browser-navigate", reply: value },
  "ui.browser.reject": { verb: "embedded-browser-reject", reply: value },
  "ui.browser.history": { verb: "history", payload: ({ id, step }) => ({ viewId: id, step }) },
  "ui.pane.split": { verb: "split" },
  "ui.pane.close": { verb: "close-view" },
  "ui.document.open": { verb: "open-document", payload: placed },
  "ui.document.choose": { verb: "choose-document" },
  "ui.document.save": { verb: "save-document", reply: value },
  "ui.document.autosave": { verb: "autosave-document", reply: value },
  "ui.document.recovery": { verb: "document-recovery", reply: value },
  "ui.document.print": { verb: "print-document", reply: value },
  "ui.document.export": { verb: "export-document" },
  "ui.slideShow.start": { verb: "start-show" },
  "ui.project.linkFolder": { verb: "link-folder" },
  "ui.workspace.addFiles": { verb: "workspace-add-files", reply: value },
  "ui.clipboard.readFiles": { verb: "clipboard-files", reply: value },
  "ui.clipboard.writeFiles": { verb: "clipboard-write-files" },
  "ui.file.rename": { verb: "file-rename", reply: path => ({ path }) },
  "ui.file.duplicate": { verb: "files-duplicate", reply: paths => ({ paths }) },
  "ui.file.trash": { verb: "files-trash", reply: paths => ({ paths }) },
  "ui.share.info": { verb: "share-info", reply: info => ({ info: info ?? null }) },
  "ui.share.save": { verb: "share-save", reply: value },
  "ui.share.print": { verb: "share-print", reply: value },
  "ui.share.officeExport": { verb: "share-office-export", reply: value },
  "ui.window.fullScreen": { verb: "full-screen-state", reply: fullScreen => ({ fullScreen: fullScreen === true }) },
  "os.url.open": { verb: "open-url", payload: placed },
  "os.share.show": { verb: "share-sheet", reply: value },
};
/** A verb action's request in its verb's terms (params without windowId), or undefined. */
export function uiVerbRequest(name: string, params: Payload): { verb: string; payload: Payload; reply(reply: unknown): unknown } | undefined {
  const entry = UI_VERBS[name as UiActionName];
  if (!entry) return undefined;
  const { windowId: _, ...rest } = params as UiActionParams[UiActionName] & Payload;
  return { verb: entry.verb, payload: entry.payload ? entry.payload(rest) : rest, reply: entry.reply ?? (() => undefined) };
}
