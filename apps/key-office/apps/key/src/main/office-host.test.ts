import { describe, expect, it } from "vitest";
import { isDocumentPath, isPresentationPath, officeKind } from "./office-host";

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
