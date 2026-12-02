import { mkdtemp, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DocumentFiles, fileStem, type DocumentView } from "../main/document-files";
import type { OfficeHost } from "../main/office-host";

/** A host that answers like the office host's doc.autosave / doc.markSaved (and doc.state for
 *  `unsaved`; `settle` is listed among the calls). */
function fakeHost(answer: (command: string, args: Record<string, unknown>) => unknown) {
  const calls: [string, Record<string, unknown>][] = [];
  const host = {
    calls,
    invoke: async (command: string, args: Record<string, unknown> = {}) => {
      calls.push([command, args]);
      return { result: await answer(command, args) };
    },
    settle: async (doc: number) => void calls.push(["settle", { doc }]),
    unsaved: async (doc: number) => Boolean(((await host.invoke("doc.state", { doc })).result as { dirty?: boolean } | undefined)?.dirty),
    sendPatch: () => undefined,
    isOpen: () => true,
  };
  return host as typeof host & OfficeHost;
}

function files(host: OfficeHost, folder: string, moved: string[] = [], more: Partial<ConstructorParameters<typeof DocumentFiles>[0]> = {}) {
  return new DocumentFiles({
    host,
    documentsFolder: async () => folder,
    fileId: async () => "f1",
    ...more,
    changed: () => undefined,
    moved: (view, path) => {
      moved.push(path);
      view.content!.path = path;
    },
    tell: () => undefined,
    viewOf: () => undefined,
  });
}

describe("document files", () => {
  it("names a new document's file after its title", () => {
    expect(fileStem("Grant: draft/2")).toBe("Grant draft 2");
    expect(fileStem("  ")).toBe("Untitled document");
    expect(fileStem("Report.docx")).toBe("Report");
    expect(fileStem("Talk.pptx")).toBe("Talk");
    expect(fileStem("", "Untitled presentation")).toBe("Untitled presentation");
  });

  it("saves a new document in the Documents folder, under a free name", async () => {
    const folder = await mkdtemp(join(tmpdir(), "key-docs-"));
    await writeFile(join(folder, "Plan.docx"), "taken");
    const host = fakeHost((command, args) =>
      command === "doc.autosave" ? { saved: true, path: args.path, revision: 4, mtime: 1, size: 2 } : { patch: { dirty: false } },
    );
    const moved: string[] = [];
    const view: DocumentView = { id: "v1", title: "Plan", dirty: true, workspaceId: "w", content: { section: "document", docId: 7 } };
    const result = await files(host, folder, moved).autosave(view);
    expect(result).toEqual({ saved: true, path: join(folder, "Plan 2.docx") });
    expect(moved).toEqual([join(folder, "Plan 2.docx")]);
    expect(host.calls.map(([c]) => c)).toEqual(["doc.nameHint", "doc.autosave", "doc.markSaved"]);
    expect(host.calls[2][1]).toMatchObject({ doc: 7, revision: 4, path: join(folder, "Plan 2.docx") });
    expect(view.dirty).toBe(false);
    expect(view.content?.fileId).toBe("f1");
  });

  it("guards the file against another app's changes and saves one at a time", async () => {
    const folder = await mkdtemp(join(tmpdir(), "key-docs-"));
    const path = join(folder, "Thesis.docx");
    await writeFile(path, "v1");
    const disk = await stat(path);
    let running = 0;
    let most = 0;
    const host = fakeHost(async (command, args) => {
      if (command !== "doc.autosave") return { patch: { dirty: false } };
      running++;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, 10));
      running--;
      if (!args.expect) return { saved: true, path, revision: 1, mtime: 5, size: 5 };
      throw new Error("CHANGED_ON_DISK: changed in another app");
    });
    const view: DocumentView = { id: "v1", title: "Thesis", dirty: true, content: { section: "document", docId: 3, path } };
    const documents = files(host, folder);
    await documents.opened(view);
    const [first, second] = await Promise.all([documents.autosave(view), documents.autosave(view)]);
    expect(most).toBe(1);
    expect(first.conflict).toBe("changed");
    expect(second.conflict).toBe("changed");
    expect(host.calls[0][1].expect).toEqual({ mtime: Math.floor(disk.mtimeMs), size: disk.size });
    // Keep Mine: written over the other app's version.
    expect((await documents.autosave(view, true)).saved).toBe(true);
  });

  it("names a new document after its first line and renames it while Key named it", async () => {
    const folder = await mkdtemp(join(tmpdir(), "key-docs-"));
    let name = "A brand new draft";
    const host = fakeHost((command, args) =>
      command === "doc.nameHint" ? { name } : command === "doc.autosave" ? { saved: true, path: args.path, revision: 2, mtime: 1, size: 2 } : { patch: { dirty: false } },
    );
    const moves: [string, string][] = [];
    const moved: string[] = [];
    const documents = files(host, folder, moved, {
      fileMoved: async (_w, from, to) => void moves.push([from, to]),
    });
    const view: DocumentView = { id: "v1", title: "Document1", dirty: true, workspaceId: "w", content: { section: "document", docId: 7 } };
    await documents.autosave(view);
    const first = join(folder, "A brand new draft.docx");
    expect(view.content?.path).toBe(first);
    expect(view.content?.autoNamed).toBe(true);
    // The real file the autosave would have written, then a new first line.
    await writeFile(first, "v1");
    name = "Field notes: coast";
    view.dirty = true;
    await documents.autosave(view);
    const second = join(folder, "Field notes coast.docx");
    expect(view.content?.path).toBe(second);
    expect(moves).toEqual([[first, second]]);
    expect(host.calls.find(([c, a]) => c === "doc.markSaved" && a.path === second)?.[1].revision).toBe(Number.MAX_SAFE_INTEGER);
    // Named by the user (Save As): it stays.
    view.content!.autoNamed = false;
    name = "Something else";
    view.dirty = true;
    await documents.autosave(view);
    expect(view.content?.path).toBe(second);
  });

  it("knows a library document's source and has it read again after a save", async () => {
    const folder = await mkdtemp(join(tmpdir(), "key-docs-"));
    const path = join(folder, "Chapter.docx");
    await writeFile(path, "v1");
    const saved: string[] = [];
    const host = fakeHost((command) => (command === "doc.autosave" ? { saved: true, path, revision: 1, mtime: 5, size: 5 } : { patch: { dirty: false } }));
    const documents = files(host, folder, [], { fileId: async () => undefined, sourceOf: async () => ({ id: "s1", title: "Chapter one" }), sourceSaved: (_w, id) => void saved.push(id) });
    const view: DocumentView = { id: "v", title: "Chapter.docx", dirty: true, workspaceId: "w", content: { section: "document", docId: 2, path } };
    await documents.opened(view);
    expect(view.content?.sourceId).toBe("s1");
    expect(view.title).toBe("Chapter one");
    await documents.autosave(view, true);
    expect(saved).toEqual(["s1"]);
    expect(view.content?.autoNamed).toBeUndefined();
  });

  it("saves on closing what the engine has, before the tab has heard of it", async () => {
    const folder = await mkdtemp(join(tmpdir(), "key-docs-"));
    const path = join(folder, "Draft.docx");
    await writeFile(path, "old");
    const host = fakeHost((command) =>
      command === "doc.state" ? { dirty: true } : command === "doc.autosave" ? { saved: true, path, revision: 9, mtime: 1, size: 2 } : { patch: { dirty: false } },
    );
    // The last keystrokes' unsaved mark is still on its way to the tab.
    const view: DocumentView = { id: "v", title: "Draft", dirty: false, workspaceId: "w", content: { section: "document", docId: 3, path } };
    expect(await files(host, folder).closing(view)).toEqual({ saved: true, path });
    expect(host.calls.map(([c]) => c)).toEqual(["settle", "doc.state", "doc.autosave", "doc.markSaved"]);
    expect(view.dirty).toBe(false);
  });

  it("closes a clean document without saving, a .doc too", async () => {
    const host = fakeHost((command) => (command === "doc.state" ? { dirty: false } : {}));
    const view: DocumentView = { id: "v", title: "Old", dirty: false, content: { section: "document", docId: 1, path: "/x/Old.doc" } };
    expect(await files(host, "/tmp").closing(view)).toEqual({ saved: false, reason: "clean" });
    expect(host.calls.map(([c]) => c)).toEqual(["settle", "doc.state"]);
    // A tab whose editor never opened its document has nothing to save.
    expect(await files(host, "/tmp").closing({ id: "w", title: "New", content: { section: "document" } })).toEqual({ saved: false, reason: "closed" });
  });

  it("leaves .doc files to Save As", async () => {
    const host = fakeHost(() => ({}));
    const view: DocumentView = { id: "v", title: "Old", dirty: true, content: { section: "document", docId: 1, path: "/x/Old.doc" } };
    expect(await files(host, "/tmp").autosave(view)).toEqual({ saved: false, reason: "readOnly" });
    expect(host.calls).toEqual([]);
  });
});
