import { describe, expect, it, vi } from "vitest";
// office-host logs through app-notices, which takes Electron's dialog when it loads.
vi.mock("electron", () => ({ dialog: { showErrorBox: () => undefined } }));
const { isDocumentPath, isPresentationPath, officeKind } = await import("./office-host");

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
