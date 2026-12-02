import { describe, expect, it, vi } from "vitest";
// office-host logs through app-notices, which takes Electron's dialog when it loads. The app's
// files ask for the app's electron by its path (this folder has no node_modules of its own).
const electron = vi.hoisted(() => ({ dialog: { showErrorBox: () => undefined } }));
vi.mock("electron", () => electron);
vi.mock("../../../apps/key-office/node_modules/electron/index.js", () => electron);
const { isDocumentPath, isPresentationPath, officeKind } = await import("../main/office-host");

describe("officeKind", () => {
  it("sends Word files to the DOCX engine and decks to the PPTX one", () => {
    expect(officeKind("/a/Thesis.docx")).toBe("docx");
    expect(officeKind("/a/Notes.RTF")).toBe("docx");
    expect(officeKind("/a/Talk.pptx")).toBe("pptx");
    expect(officeKind("/a/Old talk.PPT")).toBe("pptx");
    expect(officeKind("/a/talk.key")).toBeUndefined();
    expect(officeKind("/a.pptx/notes.md")).toBeUndefined();
    expect(isDocumentPath("/a/Talk.potx")).toBe(true);
    expect(isPresentationPath("/a/Thesis.docx")).toBe(false);
  });
});
