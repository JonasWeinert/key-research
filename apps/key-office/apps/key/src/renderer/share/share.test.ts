import { TEST_WINDOW_ID, viaTabAction } from "../test-action-host";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canShare, registerShareProvider, resetShareProviders, shareSections, type ShareAction, type ShareTarget } from "./registry";
import { selectionTarget, targetForView } from "./share";
// Citing goes through org.key.citations' seams (its renderer half, as the shell loads it).
import "../../../../../../../plugins/org.key.citations/ui/index";

const action = (id: string, extra: Partial<ShareAction> = {}): ShareAction => ({ id, label: id, icon: "link", run: () => {}, ...extra });

describe("share registry", () => {
  beforeEach(() => resetShareProviders());

  it("orders sections Send, Export, Copy, More whatever order providers give", () => {
    registerShareProvider("note", () => ({ more: [action("print")], copy: [action("link")], send: [action("file")], export: [action("md")] }));
    expect(shareSections({ kind: "note", title: "N" }).map((s) => s.id)).toEqual(["send", "export", "copy", "more"]);
    expect(shareSections({ kind: "note", title: "N" }).map((s) => s.title)).toEqual(["Send a copy", "Export as", "Copy", "More"]);
  });

  it("puts a kind's own providers before the generic ones and drops repeated ids", () => {
    registerShareProvider("*", () => ({ copy: [action("link", { label: "generic" }), action("extra")] }));
    registerShareProvider("pdf", () => ({ copy: [action("link", { label: "own" })] }));
    const copy = shareSections({ kind: "pdf", title: "P" })[0];
    expect(copy.actions.map((a) => a.label)).toEqual(["own", "extra"]);
  });

  it("leaves out empty sections and kinds nobody provides for", () => {
    registerShareProvider("web", () => ({ send: [], copy: [action("address")] }));
    expect(shareSections({ kind: "web", title: "W" }).map((s) => s.id)).toEqual(["copy"]);
    expect(shareSections({ kind: "canvas", title: "C" })).toEqual([]);
  });

  it("skips a provider that throws and keeps the others", () => {
    registerShareProvider("note", () => {
      throw Error("broken");
    });
    registerShareProvider("note", () => ({ copy: [action("link")] }));
    expect(shareSections({ kind: "note", title: "N" })[0].actions.map((a) => a.id)).toEqual(["link"]);
  });

  it("unregisters, and canShare needs one enabled action", () => {
    const off = registerShareProvider("file", () => ({ more: [action("reveal", { disabled: true })] }));
    expect(canShare({ kind: "file", title: "F" })).toBe(false);
    off();
    registerShareProvider("file", () => ({ more: [action("reveal")] }));
    expect(canShare({ kind: "file", title: "F" })).toBe(true);
    expect(canShare(undefined)).toBe(false);
  });
});

describe("a view's share target", () => {
  const view = (content: Record<string, unknown> | undefined, extra: Record<string, unknown> = {}) => ({ id: "v1", title: "Title •", kind: "home", workspaceId: "w", content: content as never, ...extra });

  it("knows each content type", () => {
    expect(targetForView(view({ section: "note", noteId: "n1" }))).toMatchObject({ kind: "note", title: "Title", viewId: "v1", items: [{ item: { kind: "note", id: "n1" } }] });
    expect(targetForView(view({ section: "source", sourceId: "s1" }))).toMatchObject({ kind: "source", items: [{ item: { kind: "source", id: "s1" } }] });
    expect(targetForView(view({ section: "canvas", canvasId: "c1" }))?.kind).toBe("canvas");
    expect(targetForView(view({ section: "person", entityId: "p1" }))).toMatchObject({ kind: "entity", items: [{ item: { kind: "person", id: "p1" } }] });
    expect(targetForView(view({ section: "document", path: "/a/b.docx", sourceId: "s2" }))).toMatchObject({ kind: "document", path: "/a/b.docx", items: [{ item: { kind: "source", id: "s2" } }] });
    expect(targetForView(view({ section: "document", format: "pptx" }))?.kind).toBe("presentation");
    expect(targetForView(view({ section: "document", path: "/a/deck.pptx" }))?.kind).toBe("presentation");
    expect(targetForView(view(undefined, { kind: "pdf" }))).toMatchObject({ kind: "pdf", viewId: "v1", workspaceId: "w" });
    expect(targetForView(view(undefined, { kind: "web", web: { url: "https://example.org/a" } }))).toMatchObject({ kind: "web", url: "https://example.org/a" });
    expect(targetForView(view({ section: "home" }))).toBeUndefined();
    expect(targetForView(undefined)).toBeUndefined();
  });

  it("shares a list's selection, or the library when nothing is selected", () => {
    expect(targetForView(view({ section: "sources" }))).toMatchObject({ kind: "library", title: "Library" });
    const two = [
      { kind: "source" as const, id: "a", title: "A" },
      { kind: "source" as const, id: "b", title: "B" },
    ];
    expect(targetForView(view({ section: "sources" }), two)).toMatchObject({ kind: "items", title: "2 sources" });
    expect(targetForView(view({ section: "sources" }), [two[0]])).toMatchObject({ kind: "source", title: "A" });
    // A note's page ignores a selection made elsewhere.
    expect(targetForView(view({ section: "note", noteId: "n" }), two)?.kind).toBe("note");
  });

  it("names a mixed selection by its items", () => {
    expect(selectionTarget([{ kind: "source", id: "a" }, { kind: "note", id: "n" }]).title).toBe("2 items");
    expect(selectionTarget([{ kind: "source", id: "a", anchor: "highlight:h" }]).kind).toBe("items");
  });
});

describe("Key's providers", () => {
  const tabAction = vi.fn(async () => ({}));
  beforeEach(async () => {
    resetShareProviders();
    // Share's verbs are typed actions read back as the tab verbs main runs (test-action-host).
    const action = (name: string, params: Record<string, unknown>) => viaTabAction(tabAction as never, name, params);
    vi.stubGlobal("window", { key: { tabAction, action, actionWindowId: () => TEST_WINDOW_ID, invoke: vi.fn() }, addEventListener: () => {}, dispatchEvent: () => true });
    const providers = await import("./providers");
    providers.installShareProviders(true);
  });
  afterEach(() => vi.unstubAllGlobals());
  const ids = (t: ShareTarget) => Object.fromEntries(shareSections(t).map((s) => [s.id, s.actions.map((a) => a.id)]));

  it("gives a PDF its file, highlights, citations, print and Finder", () => {
    const t: ShareTarget = { kind: "pdf", title: "P", workspaceId: "w", viewId: "v", path: "/x/p.pdf", items: [{ item: { kind: "source", id: "s" }, title: "P" }] };
    expect(ids(t)).toMatchObject({ send: ["file"], export: ["references", "highlights"], more: ["print", "reveal"] });
    expect(ids(t).copy).toContain("link");
  });

  it("gives a document its file, a PDF, main's export list (extra formats behind More) and print", () => {
    const t: ShareTarget = {
      kind: "document",
      title: "D",
      viewId: "v",
      path: "/x/d.docx",
      exports: [
        { id: "pdf", label: "PDF" },
        { id: "docx", label: "Word Document" },
        { id: "odt", label: "OpenDocument Text" },
      ],
      exportActions: [{ name: "document.exportFor", title: "Export for", options: [{ value: "zotero", title: "For Zotero" }] }],
    };
    const sections = shareSections(t);
    expect(ids(t)).toMatchObject({ send: ["file", "pdf"], more: ["print", "reveal"] });
    const exp = sections.find((s) => s.id === "export")!;
    expect(exp.actions.map((a) => [a.id, !!a.secondary])).toEqual([
      ["format:pdf", false],
      ["format:docx", false],
      ["format:odt", true],
      ["action:document.exportFor:zotero", false],
    ]);
  });

  it("runs a document's PDF copy through main's share sheet at the action's place", async () => {
    const t: ShareTarget = { kind: "document", title: "D", viewId: "v9" };
    const pdf = shareSections(t)[0].actions.find((a) => a.id === "pdf")!;
    await pdf.run({ at: { x: 10, y: 20 } });
    expect(tabAction).toHaveBeenCalledWith("share-sheet", { document: { viewId: "v9", format: "pdf" }, x: 10, y: 20 });
  });

  it("gives a note Markdown three ways, a web page its address, the library its references", () => {
    expect(ids({ kind: "note", title: "N", workspaceId: "w", items: [{ item: { kind: "note", id: "n" }, title: "N" }] })).toMatchObject({ send: ["markdown-file"], export: ["markdown"], copy: ["link", "copy-markdown"] });
    expect(ids({ kind: "web", title: "W", url: "https://example.org" })).toEqual({ send: ["web-link"], copy: ["web-copy"], more: ["browser"] });
    expect(ids({ kind: "library", title: "Library", workspaceId: "w" })).toEqual({ export: ["references"] });
  });

  it("shares a selection's files, exports and citations", () => {
    const items = ["a", "b"].map((id) => ({ item: { kind: "source" as const, id }, title: id }));
    expect(ids({ kind: "items", title: "2 sources", workspaceId: "w", items })).toMatchObject({ send: ["files"], export: ["references", "highlights"] });
  });
});
