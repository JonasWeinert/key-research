import { mkdirSync, mkdtempSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
vi.mock("electron", () => ({ dialog: { showErrorBox: () => undefined } }));
const { addFilesToWorkspace, finderCopyName, safeDir, splitName, zoteroDataDir } = await import("../main/workspace-drop");

describe("finderCopyName", () => {
  const taken = (...names: string[]) => (n: string) => names.includes(n);
  it("keeps a free name", () => expect(finderCopyName("Report.docx", taken())).toBe("Report.docx"));
  it("numbers a clash the way Finder does", () => {
    expect(finderCopyName("Report.docx", taken("Report.docx"))).toBe("Report 2.docx");
    expect(finderCopyName("Report.docx", taken("Report.docx", "Report 2.docx"))).toBe("Report 3.docx");
  });
  it("counts on from a name that has a number", () => expect(finderCopyName("Report 2.docx", taken("Report 2.docx"))).toBe("Report 3.docx"));
  it("only takes the last extension", () => {
    expect(splitName("Talk.v2.pptx")).toEqual(["Talk.v2", ".pptx"]);
    expect(finderCopyName("Talk.v2.pptx", taken("Talk.v2.pptx"))).toBe("Talk.v2 2.pptx");
  });
});

describe("safeDir", () => {
  it("accepts folders inside", () => expect(safeDir("Drafts/2026/")).toBe("Drafts/2026"));
  it("refuses leaving the folder", () => expect(safeDir("../elsewhere")).toBeUndefined());
  it("is the top for nothing", () => expect(safeDir(undefined)).toBe(""));
});

describe("zoteroDataDir", () => {
  it("reads a profile's dataDir pref", async () => {
    const root = mkdtempSync(join(tmpdir(), "key-zotero-"));
    mkdirSync(join(root, "Profiles/abc.default"), { recursive: true });
    writeFileSync(join(root, "Profiles/abc.default/prefs.js"), `user_pref("extensions.zotero.dataDir", "/Volumes/Data/Zotero");\n`);
    expect(await zoteroDataDir({ KEY_ZOTERO_PROFILE_ROOT: root }, "/Users/x")).toBe("/Volumes/Data/Zotero");
    expect(await zoteroDataDir({ KEY_ZOTERO_PROFILE_ROOT: join(root, "none") }, "/Users/x")).toBe("/Users/x/Zotero");
  });
});

/** A workspace with a Documents folder and a linked folder, and a host that answers for them. */
function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "key-drop-")));
  const documents = join(root, "ws/Documents");
  const linked = join(root, "Linked");
  const outside = join(root, "Downloads");
  const zotero = join(root, "Zotero");
  for (const d of [documents, linked, join(linked, "Drafts"), outside, join(zotero, "storage/ABCD1234")]) mkdirSync(d, { recursive: true });
  const folders = [
    { id: "docs", path: documents, name: "Documents", builtin: true },
    { id: "lnk", path: linked, name: "Linked" },
  ];
  const calls: [string, Record<string, unknown>][] = [];
  const invoke = (async (command: string, args: Record<string, unknown>) => {
    calls.push([command, args]);
    if (command === "store_linked_folders") return folders;
    if (command === "store_documents_folder") return folders[0];
    if (command === "store_document_source") return String(args.path).endsWith("Source.docx") ? { id: "src1", title: "A source" } : null;
    if (command === "store_document_file") return { id: `file:${String(args.path).split("/").pop()}` };
    return null;
  }) as never;
  const deps = { invoke, zoteroDir: async () => zotero };
  return { root, documents, linked, outside, zotero, deps, calls };
}

describe("addFilesToWorkspace", () => {
  it("copies documents into the Documents folder, numbering clashes, and leaves other files", async () => {
    const f = fixture();
    writeFileSync(join(f.outside, "Report.docx"), "a");
    writeFileSync(join(f.outside, "Talk.pptx"), "b");
    writeFileSync(join(f.outside, "photo.png"), "c");
    writeFileSync(join(f.documents, "Report.docx"), "old");
    const result = await addFilesToWorkspace(f.deps, { workspaceId: "w", paths: [join(f.outside, "Report.docx"), join(f.outside, "Talk.pptx"), join(f.outside, "photo.png")] });
    expect(result.ask).toBeUndefined();
    expect(result.unsupported).toEqual([join(f.outside, "photo.png")]);
    expect(result.added.map((a) => [a.name, a.copied, a.fileId])).toEqual([
      ["Report 2.docx", true, "file:Report 2.docx"],
      ["Talk.pptx", true, "file:Talk.pptx"],
    ]);
    expect(readdirSync(f.documents).sort()).toEqual(["Report 2.docx", "Report.docx", "Talk.pptx"]);
    expect(f.calls.find(([c]) => c === "store_document_listed")?.[1]).toEqual({ folderId: "docs", paths: ["Report 2.docx", "Talk.pptx"] });
  });

  it("copies into a folder inside a linked folder", async () => {
    const f = fixture();
    writeFileSync(join(f.outside, "Notes.odt"), "a");
    const result = await addFilesToWorkspace(f.deps, { workspaceId: "w", paths: [join(f.outside, "Notes.odt")], folderId: "lnk", dir: "Drafts" });
    expect(result.added[0].path).toBe(join(f.linked, "Drafts/Notes.odt"));
    expect(f.calls.find(([c]) => c === "store_document_listed")?.[1]).toEqual({ folderId: "lnk", paths: ["Drafts/Notes.odt"] });
  });

  it("asks about tracked files first, then copies or keeps them", async () => {
    const f = fixture();
    writeFileSync(join(f.linked, "Paper.docx"), "a");
    writeFileSync(join(f.zotero, "storage/ABCD1234/Chapter.docx"), "b");
    writeFileSync(join(f.outside, "Source.docx"), "c");
    const paths = [join(f.linked, "Paper.docx"), join(f.zotero, "storage/ABCD1234/Chapter.docx"), join(f.outside, "Source.docx")];
    const asked = await addFilesToWorkspace(f.deps, { workspaceId: "w", paths });
    expect(asked.ask?.map((a) => [a.name, a.place.kind, a.place.label])).toEqual([
      ["Paper.docx", "linked", "Linked"],
      ["Chapter.docx", "zotero", "Zotero"],
      ["Source.docx", "library", "A source"],
    ]);
    expect(readdirSync(f.documents)).toEqual([]);
    const kept = await addFilesToWorkspace(f.deps, { workspaceId: "w", paths, tracked: "keep" });
    expect(kept.added.map((a) => [a.path, a.copied])).toEqual(paths.map((p) => [p, false]));
    expect(readdirSync(f.documents)).toEqual([]);
    const copied = await addFilesToWorkspace(f.deps, { workspaceId: "w", paths, tracked: "copy" });
    expect(copied.added.every((a) => a.copied)).toBe(true);
    expect(readdirSync(f.documents).sort()).toEqual(["Chapter.docx", "Paper.docx", "Source.docx"]);
  });

  it("asks about tracked decks like Word files, in every format Key opens", async () => {
    const f = fixture();
    const decks = ["Talk.pptx", "Talk.pptm", "Talk.potx", "Talk.ppsx", "Talk.ppt"].map((n) => join(f.linked, "Drafts", n));
    for (const p of decks) writeFileSync(p, "deck");
    writeFileSync(join(f.zotero, "storage/ABCD1234/Slides.pptx"), "deck");
    writeFileSync(join(f.outside, "Loose.pptx"), "deck");
    const paths = [...decks, join(f.zotero, "storage/ABCD1234/Slides.pptx")];
    const asked = await addFilesToWorkspace(f.deps, { workspaceId: "w", paths: [...paths, join(f.outside, "Loose.pptx")] });
    expect(asked.ask?.map((a) => [a.name, a.place.kind])).toEqual([...decks.map((p) => [p.split("/").pop(), "linked"]), ["Slides.pptx", "zotero"]]);
    expect(readdirSync(f.documents)).toEqual([]);
    // A deck nobody tracks is copied without asking, as a Word file is.
    const loose = await addFilesToWorkspace(f.deps, { workspaceId: "w", paths: [join(f.outside, "Loose.pptx")] });
    expect(loose.ask).toBeUndefined();
    expect(loose.added).toMatchObject([{ name: "Loose.pptx", copied: true }]);
    const kept = await addFilesToWorkspace(f.deps, { workspaceId: "w", paths, tracked: "keep" });
    expect(kept.added.map((a) => [a.path, a.copied])).toEqual(paths.map((p) => [p, false]));
  });

  it("does not copy a file onto itself", async () => {
    const f = fixture();
    writeFileSync(join(f.documents, "Here.docx"), "a");
    const result = await addFilesToWorkspace(f.deps, { workspaceId: "w", paths: [join(f.documents, "Here.docx")] });
    expect(result.ask).toBeUndefined();
    expect(result.added).toMatchObject([{ name: "Here.docx", copied: false }]);
    expect(readdirSync(f.documents)).toEqual(["Here.docx"]);
  });
});

const { OpenFileQueue, clipboardFilePaths, filePathsPlist } = await import("../../../apps/key-office/apps/key/src/main/finder-files");
describe("OpenFileQueue", () => {
  it("holds files given before the first window, then opens them in order", () => {
    const opened: string[] = [];
    const queue = new OpenFileQueue((p) => opened.push(p));
    queue.add("/a.docx");
    queue.add("/b.pptx");
    expect(opened).toEqual([]);
    queue.ready();
    expect(opened).toEqual(["/a.docx", "/b.pptx"]);
    queue.add("/c.docx");
    expect(opened).toEqual(["/a.docx", "/b.pptx", "/c.docx"]);
  });
});

describe("clipboard files", () => {
  it("reads Finder's file list and round-trips Key's", () => {
    const paths = ["/Users/a/R&D <draft>.docx", "/Users/a/Talk.pptx"];
    expect(clipboardFilePaths(filePathsPlist(paths), "")).toEqual(paths);
    expect(clipboardFilePaths("", "file:///Users/a/My%20Paper.docx")).toEqual(["/Users/a/My Paper.docx"]);
    expect(clipboardFilePaths("", "")).toEqual([]);
  });
});

const { duplicateFiles, fileNameProblem, finderDuplicateName, renameFile } = await import("../main/workspace-drop");
describe("file operations", () => {
  it("names duplicates as Finder does", () => {
    expect(finderDuplicateName("Report.docx", () => false)).toBe("Report copy.docx");
    expect(finderDuplicateName("Report.docx", (n) => n === "Report copy.docx")).toBe("Report copy 2.docx");
  });
  it("checks names", () => {
    expect(fileNameProblem("  ")).toMatch(/empty/);
    expect(fileNameProblem("a/b.docx")).toMatch(/“\/”/);
    expect(fileNameProblem("Fine.docx")).toBeUndefined();
  });
  it("renames without overwriting and keeps the linked file", async () => {
    const f = fixture();
    writeFileSync(join(f.linked, "A.docx"), "a");
    writeFileSync(join(f.linked, "B.docx"), "b");
    await expect(renameFile(f.deps.invoke, "w", join(f.linked, "A.docx"), "B.docx")).rejects.toThrow(/already taken/);
    expect(await renameFile(f.deps.invoke, "w", join(f.linked, "A.docx"), "C.docx")).toBe(join(f.linked, "C.docx"));
    expect(readdirSync(f.linked).sort()).toEqual(["B.docx", "C.docx", "Drafts"]);
    expect(f.calls.find(([c]) => c === "store_document_moved")?.[1]).toEqual({ from: join(f.linked, "A.docx"), to: join(f.linked, "C.docx") });
  });
  it("duplicates beside the original", async () => {
    const f = fixture();
    writeFileSync(join(f.linked, "A.docx"), "a");
    expect(await duplicateFiles(f.deps.invoke, "w", [join(f.linked, "A.docx"), join(f.linked, "A.docx")])).toEqual([join(f.linked, "A copy.docx"), join(f.linked, "A copy 2.docx")]);
    expect(f.calls.find(([c]) => c === "store_linked_sync")?.[1]).toEqual({ id: "lnk", paths: ["A copy.docx", "A copy 2.docx"] });
  });
});
