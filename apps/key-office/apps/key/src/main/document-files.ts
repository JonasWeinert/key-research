// Documents' files, the way Key keeps notes: saved by themselves, never asked about.
//
// - Autosave: the renderer asks after a pause in the writing, when the editor loses the focus
//   and when the tab or window goes; closing a tab and quitting save too. The engine writes in
//   the background (`doc.autosave`: a copy of the document is encoded and written atomically
//   off its command thread), so typing never waits for it, then `doc.markSaved` clears the
//   unsaved state if nothing changed since. One save per document at a time.
// - A new document gets its file at its first save: in the workspace's Documents folder
//   (a built-in linked folder, so it is findable and linkable at once), named after it.
// - Another app's changes: each save says what it expects on disk (the time and size Key last
//   saw), and the engine refuses to write over anything else (`CHANGED_ON_DISK`). The folder
//   is watched too, so a change made elsewhere while the document is open reaches its tab:
//   without unsaved changes it reloads; with them the tab asks (renderer/docx/DocumentPane).
import { watch, type FSWatcher } from "node:fs";
import { stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { DocxHost } from "./docx-host";

/** The tab of a document, as main/index.ts keeps it. */
export interface DocumentView {
  id: string;
  title: string;
  dirty?: boolean;
  workspaceId?: string;
  content?: { section: string; path?: string; docId?: number; workspaceId?: string; fileId?: string };
}

export type AutosaveResult = {
  saved: boolean;
  /** clean: nothing to save; readOnly: a format Key reads but does not write (.doc); closed: the engine no longer has it. */
  reason?: "clean" | "readOnly" | "closed";
  /** The file changed in another app since Key read it, or is not there any more. */
  conflict?: "changed" | "missing";
  error?: string;
  path?: string;
};

/** Formats the editor reads but does not write: saving asks for a .docx. */
export const READ_ONLY_DOCUMENT = /\.(doc)$/i;

type Disk = { mtime: number; size: number };
type Watched = { path: string; watcher?: FSWatcher; timer?: ReturnType<typeof setTimeout> };

export interface DocumentFilesOptions {
  host: DocxHost;
  /** The workspace's Documents folder (made and linked on first use). */
  documentsFolder(workspaceId: string): Promise<string>;
  /** The linked file a path is, for links and backlinks (undefined outside linked folders). */
  fileId(workspaceId: string, path: string): Promise<string | undefined>;
  /** The tab's state changed (unsaved mark, title, file). */
  changed(view: DocumentView): void;
  /** A first save gave an untitled document its file: the tab follows it. */
  moved(view: DocumentView, path: string): void;
  /** Something the tab should hear: its file changed or went elsewhere. */
  tell(view: DocumentView, message: { event: "document-disk"; viewId: string; change: "changed" | "missing" }): void;
  /** Finds the tab showing a document of the engine. */
  viewOf(doc: number): DocumentView | undefined;
}

export class DocumentFiles {
  private disk = new Map<number, Disk>();
  private chains = new Map<number, Promise<unknown>>();
  private saving = new Set<number>();
  private watched = new Map<string, Watched>();

  constructor(private readonly options: DocumentFilesOptions) {}

  /** A tab's editor opened (or reopened) its document: remember what is on disk and watch it. */
  async opened(view: DocumentView): Promise<void> {
    const content = view.content;
    if (content?.docId === undefined) return;
    if (content.path) {
      const now = await diskOf(content.path);
      if (now) this.disk.set(content.docId, now);
      this.watch(view, content.path);
      await this.identify(view);
    }
  }

  /** The tab went: stop watching its file. */
  closed(viewId: string): void {
    const watched = this.watched.get(viewId);
    if (!watched) return;
    clearTimeout(watched.timer);
    watched.watcher?.close();
    this.watched.delete(viewId);
  }

  /** Saves the document if it has unsaved changes. `force` writes over another app's changes. */
  autosave(view: DocumentView, force = false): Promise<AutosaveResult> {
    const doc = view.content?.docId;
    if (doc === undefined) return Promise.resolve({ saved: false, reason: "closed" });
    const previous = this.chains.get(doc) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(() => this.save(view, doc, force));
    this.chains.set(doc, next);
    void next.finally(() => this.chains.get(doc) === next && this.chains.delete(doc));
    return next;
  }

  /** Saves a document of the engine whose page went (a reload, a renderer crash). */
  async flush(doc: number): Promise<void> {
    const view = this.options.viewOf(doc);
    if (view?.dirty) await this.autosave(view);
  }

  /** A save the main process made itself (Save As): what is on disk now. */
  async savedAs(view: DocumentView): Promise<void> {
    const content = view.content;
    if (content?.docId === undefined || !content.path) return;
    const now = await diskOf(content.path);
    if (now) this.disk.set(content.docId, now);
    this.watch(view, content.path);
    await this.identify(view);
  }

  private async save(view: DocumentView, doc: number, force: boolean): Promise<AutosaveResult> {
    const content = view.content!;
    let path = content.path;
    if (path && READ_ONLY_DOCUMENT.test(path)) return { saved: false, reason: "readOnly" };
    const expect = path && !force ? this.disk.get(doc) : undefined;
    if (!path) {
      if (!view.dirty) return { saved: false, reason: "clean" };
      try {
        path = await this.newPath(view);
      } catch (error) {
        return { saved: false, error: message(error) };
      }
    }
    const { host } = this.options;
    this.saving.add(doc);
    try {
      const { result } = await host.invoke("doc.autosave", { doc, path, ...(expect ? { expect } : {}) });
      const saved = result as { saved: boolean; path: string; revision: number; mtime: number; size: number };
      if (!saved.saved) return { saved: false, reason: "clean" };
      const { result: marked } = await host.invoke("doc.markSaved", { doc, revision: saved.revision, path });
      const patch = (marked as { patch?: { dirty?: boolean } }).patch;
      if (patch) host.sendPatch(doc, patch);
      this.disk.set(doc, { mtime: saved.mtime, size: saved.size });
      view.dirty = Boolean(patch?.dirty);
      if (path !== content.path) {
        this.options.moved(view, path);
        this.watch(view, path);
        await this.identify(view);
      }
      this.options.changed(view);
      return { saved: true, path };
    } catch (error) {
      const text = message(error);
      if (text.startsWith("CHANGED_ON_DISK")) return { saved: false, conflict: "changed" };
      if (text.startsWith("MISSING_ON_DISK")) return { saved: false, conflict: "missing" };
      if (text.startsWith("AUTOSAVE_UNSUPPORTED")) return { saved: false, reason: "readOnly" };
      if (/no open document/.test(text)) return { saved: false, reason: "closed" };
      return { saved: false, error: text };
    } finally {
      this.saving.delete(doc);
    }
  }

  /** Where a new document is saved first: the workspace's Documents folder, under its title. */
  private async newPath(view: DocumentView): Promise<string> {
    const workspaceId = view.content?.workspaceId ?? view.workspaceId;
    if (!workspaceId) throw Error("This document has no workspace to be saved in");
    const folder = await this.options.documentsFolder(workspaceId);
    const stem = fileStem(view.title);
    for (let n = 1; n < 1000; n++) {
      const path = join(folder, `${n === 1 ? stem : `${stem} ${n}`}.docx`);
      if (!(await diskOf(path))) return path;
    }
    throw Error("No free name for the document in the Documents folder");
  }

  /** The linked file the document is (a link target, with backlinks in the inspector). */
  private async identify(view: DocumentView): Promise<void> {
    const content = view.content;
    const workspaceId = content?.workspaceId ?? view.workspaceId;
    if (!content?.path || !workspaceId) return;
    const fileId = await this.options.fileId(workspaceId, content.path).catch(() => undefined);
    if (fileId !== content.fileId) {
      content.fileId = fileId;
      this.options.changed(view);
    }
  }

  /** Watches the file's folder (a save elsewhere replaces the file, so the file itself can't be). */
  private watch(view: DocumentView, path: string): void {
    const current = this.watched.get(view.id);
    if (current?.path === path) return;
    this.closed(view.id);
    const entry: Watched = { path };
    const name = basename(path);
    try {
      entry.watcher = watch(dirname(path), { persistent: false }, (_type, changed) => {
        if (changed && changed.toString() !== name) return;
        clearTimeout(entry.timer);
        entry.timer = setTimeout(() => void this.check(view, path), 500);
      });
      entry.watcher.on("error", () => undefined);
    } catch {
      // A folder that can't be watched: the save's own check still guards it.
    }
    this.watched.set(view.id, entry);
  }

  private async check(view: DocumentView, path: string): Promise<void> {
    const doc = view.content?.docId;
    if (doc === undefined || view.content?.path !== path || this.saving.has(doc) || this.chains.has(doc)) return;
    const known = this.disk.get(doc);
    const now = await diskOf(path);
    if (!now) return this.options.tell(view, { event: "document-disk", viewId: view.id, change: "missing" });
    if (known && (known.mtime !== now.mtime || known.size !== now.size)) this.options.tell(view, { event: "document-disk", viewId: view.id, change: "changed" });
  }
}

async function diskOf(path: string): Promise<Disk | undefined> {
  try {
    const s = await stat(path);
    return { mtime: Math.floor(s.mtimeMs), size: s.size };
  } catch {
    return undefined;
  }
}

/** A file name from a document's title: no path separators or control characters, not too long. */
export function fileStem(title: string): string {
  const cleaned = title
    .replace(/\.(docx|dotx|docm|dotm|doc|odt|rtf)$/i, "")
    .replace(/[\u0000-\u001f/\\:*?"<>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "")
    .slice(0, 120)
    .trim();
  return cleaned || "Untitled document";
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
