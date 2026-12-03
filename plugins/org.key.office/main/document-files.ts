// Documents' files, the way Key keeps notes: saved by themselves, never asked about. Decks
// (PowerPoint, the PPTX engine) are documents here too: the same saves, names and checks.
//
// - Autosave: the renderer asks after a pause in the writing, when the editor loses the focus
//   and when the tab or window goes; closing a tab and quitting save too, from what the engine
//   has (`closing`: the last keystrokes reach it first), not from the tab's unsaved mark, which
//   lags behind. The engine writes in the background (`doc.autosave`: a copy of the document is
//   encoded and written atomically off its command thread), so typing never waits for it, then
//   `doc.markSaved` clears the unsaved state if nothing changed since. One save per document at
//   a time.
// - A new document gets its file at its first save: in the workspace's Documents folder
//   (a built-in linked folder, so it is findable and linkable at once), named after its title
//   or first line (`doc.nameHint`). Until the user names it (Save As), the tab closes or Key
//   restarts, the file follows the title: a save that finds another name renames it (the
//   linked file keeps its id, links and passages).
// - A document in a linked folder is that linked file; one that is a library source's file is
//   that source (links, backlinks, the inspector), and the library reads it again after a save
//   (key-index waits until the writing pauses).
// - Another app's changes: each save says what it expects on disk (the time and size Key last
//   saw), and the engine refuses to write over anything else (`CHANGED_ON_DISK`). The folder
//   is watched too, so a change made elsewhere while the document is open reaches its tab:
//   without unsaved changes it reloads; with them the tab asks (ui/DocumentPane).
import { watch, type FSWatcher } from "node:fs";
import { rename, stat } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import type { OfficeHost } from "./office-host";

/** The tab of a document, as main/shell-main.ts keeps it. */
export interface DocumentView {
  id: string;
  title: string;
  dirty?: boolean;
  workspaceId?: string;
  content?: {
    section: string;
    path?: string;
    docId?: number;
    workspaceId?: string;
    /** The linked file it is (a document in a linked folder). */
    fileId?: string;
    /** The library source whose file it is. */
    sourceId?: string;
    /** Which editor: "pptx" for a deck, else a Word document (an untitled tab has no path to say). */
    format?: "docx" | "pptx";
    /** Key named the file after the document's title at its first save, and the user hasn't
     *  named it since: later saves rename it when the title changes. */
    autoNamed?: boolean;
  };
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

/** Formats the editors read but do not write: saving asks for a .docx (a .pptx for a .ppt). */
import { READ_ONLY_DOCUMENT } from "../../../apps/key-office/apps/key/src/shared/document-kinds";
export { READ_ONLY_DOCUMENT };

type Disk = { mtime: number; size: number };
type Watched = { path: string; watcher?: FSWatcher; timer?: ReturnType<typeof setTimeout> };

export interface DocumentFilesOptions {
  host: OfficeHost;
  /** The workspace's Documents folder (made and linked on first use). */
  documentsFolder(workspaceId: string): Promise<string>;
  /** The linked file a path is, for links and backlinks (undefined outside linked folders). */
  fileId(workspaceId: string, path: string): Promise<string | undefined>;
  /** The library source whose file a path is (undefined when none is), with its title. */
  sourceOf?(workspaceId: string, path: string): Promise<{ id: string; title: string } | undefined>;
  /** A library source's document was saved: the library reads it again. */
  sourceSaved?(workspaceId: string, sourceId: string): void;
  /** Key renamed a document inside a linked folder: the folder's manifest follows. */
  fileMoved?(workspaceId: string, from: string, to: string): Promise<void>;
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

  /** Saves what is left before the tab, its page or the engine lets the document go (closing
   *  the tab or the window, quitting, a reload): the edits still on their way to the engine first
   *  (`settle`, the last keystrokes), then whatever the engine has unsaved, whether or not the tab
   *  has heard of it yet (its unsaved mark lags behind the engine). */
  async closing(view: DocumentView): Promise<AutosaveResult> {
    const doc = view.content?.docId;
    if (doc === undefined) return { saved: false, reason: "closed" };
    const { host } = this.options;
    await host.settle(doc);
    if (!view.dirty) {
      if (!(await host.unsaved(doc))) return { saved: false, reason: "clean" };
      view.dirty = true;
    }
    return this.autosave(view);
  }

  /** Saves a document of the engine whose page went (a reload, a renderer crash) or that is
   *  ending (quitting). */
  async flush(doc: number): Promise<void> {
    const view = this.options.viewOf(doc);
    if (view) await this.closing(view);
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
    const fresh = !path;
    if (!path) {
      if (!view.dirty) return { saved: false, reason: "clean" };
      try {
        path = await this.newPath(view, doc);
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
        if (fresh) content.autoNamed = true;
        this.options.moved(view, path);
        this.watch(view, path);
        await this.identify(view);
      } else if (content.autoNamed) path = (await this.followTitle(view, doc, path)) ?? path;
      const workspaceId = content.workspaceId ?? view.workspaceId;
      if (content.sourceId && workspaceId) this.options.sourceSaved?.(workspaceId, content.sourceId);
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

  /** Where a new document is saved first: the workspace's Documents folder, under its title
   *  or first line. */
  private async newPath(view: DocumentView, doc: number): Promise<string> {
    const workspaceId = view.content?.workspaceId ?? view.workspaceId;
    if (!workspaceId) throw Error("This document has no workspace to be saved in");
    const folder = await this.options.documentsFolder(workspaceId);
    const deck = view.content?.format === "pptx";
    const path = await freePath(folder, fileStem((await this.nameHint(doc)) ?? view.title, deck ? "Untitled presentation" : undefined), deck ? ".pptx" : ".docx");
    if (!path) throw Error("No free name for the document in the Documents folder");
    return path;
  }

  /** The document's title, else its first line (`doc.nameHint`); undefined while it has neither. */
  private async nameHint(doc: number): Promise<string | undefined> {
    const { result } = await this.options.host.invoke("doc.nameHint", { doc }).catch(() => ({ result: undefined }));
    const name = (result as { name?: unknown } | undefined)?.name;
    return typeof name === "string" && name.trim() ? name : undefined;
  }

  /** A document Key named: when its title (or first line) now reads differently, its file is
   *  renamed to match, in the same folder. Answers the new path. */
  private async followTitle(view: DocumentView, doc: number, path: string): Promise<string | undefined> {
    const hint = await this.nameHint(doc);
    if (!hint) return undefined;
    const stem = fileStem(hint);
    const ext = extname(path);
    const current = basename(path, ext);
    // Already that name (or that name with a number, which another file had).
    if (current === stem || new RegExp(`^${escape(stem)} \\d+$`).test(current)) return undefined;
    const target = await freePath(dirname(path), stem, ext);
    if (!target) return undefined;
    try {
      await rename(path, target);
    } catch {
      return undefined;
    }
    const { host } = this.options;
    // The engine's document follows the file (the revision never matches: its state stays).
    const { result } = await host.invoke("doc.markSaved", { doc, revision: Number.MAX_SAFE_INTEGER, path: target });
    const patch = (result as { patch?: unknown }).patch;
    if (patch) host.sendPatch(doc, patch);
    const workspaceId = view.content?.workspaceId ?? view.workspaceId;
    if (workspaceId) await this.options.fileMoved?.(workspaceId, path, target).catch(() => undefined);
    this.options.moved(view, target);
    this.watch(view, target);
    await this.identify(view);
    return target;
  }

  /** The linked file the document is (a link target, with backlinks in the inspector). */
  private async identify(view: DocumentView): Promise<void> {
    const content = view.content;
    const workspaceId = content?.workspaceId ?? view.workspaceId;
    if (!content?.path || !workspaceId) return;
    const [fileId, source] = await Promise.all([
      this.options.fileId(workspaceId, content.path).catch(() => undefined),
      this.options.sourceOf?.(workspaceId, content.path).catch(() => undefined),
    ]);
    // A library document's tab is called what the library calls it (its file may be named by
    // its content hash).
    const title = source?.title?.trim() || undefined;
    if (fileId !== content.fileId || source?.id !== content.sourceId || (title && title !== view.title)) {
      content.fileId = fileId;
      content.sourceId = source?.id;
      if (title) view.title = title;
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

/** `<stem>.<ext>` in `folder`, else `<stem> 2.<ext>`, `<stem> 3.<ext>` …: the first free one. */
async function freePath(folder: string, stem: string, ext: string): Promise<string | undefined> {
  for (let n = 1; n < 1000; n++) {
    const path = join(folder, `${n === 1 ? stem : `${stem} ${n}`}${ext}`);
    if (!(await diskOf(path))) return path;
  }
  return undefined;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function diskOf(path: string): Promise<Disk | undefined> {
  try {
    const s = await stat(path);
    return { mtime: Math.floor(s.mtimeMs), size: s.size };
  } catch {
    return undefined;
  }
}

/** A file name from a document's title: no path separators or control characters, not too long. */
export function fileStem(title: string, fallback = "Untitled document"): string {
  const cleaned = title
    .replace(/\.(docx|dotx|docm|dotm|doc|odt|rtf|pptx|potx|ppsx|pptm|ppt)$/i, "")
    .replace(/[\u0000-\u001f/\\:*?"<>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "")
    .slice(0, 120)
    .trim();
  return cleaned || fallback;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
