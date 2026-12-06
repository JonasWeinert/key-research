// Documents' and presentations' tabs (the office editors, ui/): opening a file in its tab (or a
// new untitled one), File › New Document, New Presentation and Open Document…, Save and Save As,
// Print and Export, closing a tab with what is left to save, unsaved copies reopened after a crash,
// Share's copies and Export for Zotero / Word / Plain, slide shows from a deck's tab, and the
// editors' ports to the engine (`key:docx-*`, `key:office-action*`). The app lends its tabs and
// windows (`DocumentTabServices`, part of `org.key.shell.documents`); main/shell-main.ts names none of
// this: the File menu takes these entries at its plugin slots, the shell's tab actions and the
// tabs' Save and closing come here through the kernel's main-plugin points (main/app-plugins.ts).
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import { app, dialog, Menu, nativeImage, type MenuItemConstructorOptions } from "electron";
import { notify } from "../../../apps/key-office/apps/key/src/main/app-notices";
import { printPdf } from "../../../apps/key-office/apps/key/src/main/document-print";
import { nativeServices } from "../../../apps/key-office/apps/key/src/main/native-services";
import { shareFileName } from "../../../apps/key-office/apps/key/src/main/share";
import type { MainPluginContext, ShellWindowRef } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import { isDocumentPath, officeKind, PRESENTATION_EXTENSIONS, READ_ONLY_DOCUMENT, WORD_EXTENSIONS, type OfficeKind } from "../../../apps/key-office/apps/key/src/shared/document-kinds";
import type { DocumentTab, DocumentTabServices } from "./api";
import type { DocumentFiles } from "./document-files";
import type { OfficeActions } from "./office-actions";
import type { OfficeHost } from "./office-host";
import type { SlideShows } from "./slide-show";

export const OFFICE_OFF = "Office is turned off in Settings › Plugins.";

/** One tab per file, whichever window or workspace opened it. */
export const documentKey = (path: string) => JSON.stringify(["document", null, null, path]);
const DOCUMENT_FILTERS = [
  { name: "Word Document", extensions: ["docx"] },
  { name: "Word Template", extensions: ["dotx"] },
  { name: "OpenDocument Text", extensions: ["odt"] },
  { name: "Rich Text Format", extensions: ["rtf"] },
];
const PRESENTATION_FILTERS = [
  { name: "PowerPoint Presentation", extensions: ["pptx"] },
  { name: "PowerPoint Template", extensions: ["potx"] },
  { name: "PowerPoint Show", extensions: ["ppsx"] },
];
/** The editor a tab's document is in: its file's, else what the tab was made as. */
export function formatOf(content: { path?: string; format?: OfficeKind } | undefined): OfficeKind {
  return (content?.path ? officeKind(content.path) : undefined) ?? content?.format ?? "docx";
}
type ExportEntry = { format: string; label: string; id?: string; params?: Record<string, unknown> };
/** File › Export: a copy in another format (PDF, Word, OpenDocument, RTF, text …); the document
 *  keeps its own file. */
const EXPORT_FORMATS: ExportEntry[] = [
  { format: "pdf", label: "PDF" },
  { format: "docx", label: "Word Document" },
  // Copies whose citations are another manager's (the office host's round-trip writer).
  { format: "docx", id: "docx-zotero", label: "Word Document for Zotero", params: { citations: "zotero" } },
  // EndNote's fields without record numbers: EndNote matches the works when it next formats.
  { format: "docx", id: "docx-endnote", label: "Word Document for EndNote", params: { citations: "endnote" } },
  { format: "docx", id: "docx-word", label: "Word Document with Word Citations", params: { citations: "word" } },
  { format: "docx", id: "docx-plain", label: "Word Document with Plain Citations", params: { citations: "plain" } },
  { format: "odt", label: "OpenDocument Text" },
  { format: "rtf", label: "Rich Text Format" },
  { format: "html", label: "Web Page" },
  { format: "md", label: "Markdown" },
  { format: "txt", label: "Plain Text" },
];
/** A deck's copies in other formats (`doc.export`, the PPTX engine's encoders). */
const PRESENTATION_EXPORT_FORMATS: ExportEntry[] = [
  { format: "pdf", label: "PDF" },
  { format: "pdf", id: "pdf-notes", label: "PDF, Notes Pages", params: { layout: "notes" } },
  { format: "pdf", id: "pdf-handouts", label: "PDF, Handouts", params: { layout: "handouts", perPage: 6 } },
  { format: "pptx", label: "PowerPoint Presentation" },
  // Citations as static text (no citation manager has a form in PowerPoint files).
  { format: "pptx", id: "pptx-plain", label: "PowerPoint Presentation with Plain Citations", params: { citations: "plain" } },
  { format: "potx", label: "PowerPoint Template" },
  { format: "txt", label: "Outline (Plain Text)" },
  { format: "rtf", label: "Outline (Rich Text)" },
];
const exportFormats = (content: DocumentTab["content"]) => (formatOf(content) === "pptx" ? PRESENTATION_EXPORT_FORMATS : EXPORT_FORMATS);
/** How a deck prints (the PPTX engine's PDF layouts): its slides, notes pages (a slide over its
 *  notes) or handouts (several slides a page). */
type DeckPrint = { layout?: "slides" | "notes" | "handouts"; perPage?: number };
const DECK_PRINTS: { label: string; print: DeckPrint }[] = [
  { label: "Slides…", print: { layout: "slides" } },
  { label: "Notes Pages…", print: { layout: "notes" } },
  { label: "Handouts, 3 Slides a Page…", print: { layout: "handouts", perPage: 3 } },
  { label: "Handouts, 6 Slides a Page…", print: { layout: "handouts", perPage: 6 } },
];
const deckPrintOf = (p: Record<string, unknown>): DeckPrint => {
  const layout = p.layout === "notes" || p.layout === "handouts" || p.layout === "slides" ? p.layout : undefined;
  const perPage = [1, 2, 3, 4, 6, 9].includes(Number(p.perPage)) ? Number(p.perPage) : undefined;
  return { ...(layout ? { layout } : {}), ...(layout === "handouts" && perPage ? { perPage } : {}) };
};
const CITATION_EXPORT_TITLES: Record<string, string> = { zotero: "Word Document for Zotero", endnote: "Word Document for EndNote", word: "Word Document with Word Citations", plain: "Word Document with Plain Citations" };

export interface OpenDocumentRequest { path?: string; workspaceId?: string; template?: string; title?: string; anchor?: string; text?: string; recovered?: string; hostDoc?: number; format?: OfficeKind }

/** Documents' tabs over the app's tabs and windows, while Office is on. */
export class DocumentTabs {
  private readonly thumbnails = new Map<string, Promise<string | undefined>>();
  documents?: DocumentFiles;
  constructor(
    private readonly tabs: DocumentTabServices,
    private readonly host: OfficeHost,
    private readonly actions: OfficeActions,
    private readonly shows: SlideShows,
  ) {}

  private notOpen(title: string | undefined) {
    return Error(`“${title ?? "The document"}” is not open any more. Reopen it from its file.`);
  }

  /** Opens a document file in a tab (or focuses its tab); without a path, a new untitled one.
   *  `anchor` (`heading:<slug>`, `bookmark:<name>`) or `text` is where it opens (a link or a
   *  search hit): the tab scrolls there once its editor is ready (ui/reveal.ts). */
  open(w: ShellWindowRef, p: OpenDocumentRequest = {}): void {
    if (!this.host.available()) throw Error("The document editor isn't built in this copy of Key (npm run build:backend).");
    const path = p.path ? resolve(String(p.path)) : undefined;
    if (path && !isDocumentPath(path)) throw Error(`Key can't edit ${basename(path)}`);
    // A deck (a .pptx, New Presentation) is in the PPTX editor; everything else in the DOCX one.
    const format: OfficeKind = (path ? officeKind(path) : undefined) ?? (p.format === "pptx" ? "pptx" : "docx");
    if (path && !existsSync(path)) throw Error(`This file is no longer at ${path}`);
    // A document the engine made: unsaved from the start, so it saves itself (and closing asks).
    const hostDoc = !path && p.hostDoc !== undefined && this.host.isOpen(p.hostDoc) ? p.hostDoc : undefined;
    if (p.hostDoc !== undefined && hostDoc === undefined) throw Error("The new document is no longer open in the document engine.");
    const key = path ? documentKey(path) : JSON.stringify(["document", null, null, `untitled:${randomUUID()}`]);
    const existing = this.tabs.views().find((v) => v.contentKey === key);
    const reveal = () => {
      if (path && (p.anchor || p.text)) this.tabs.emitTo(this.tabs.ownerOf(existing?.id ?? "") ?? w, "document-reveal", { path, anchor: p.anchor, text: p.text?.slice(0, 600) });
    };
    if (existing) {
      this.tabs.focus(existing.id);
      return reveal();
    }
    reveal();
    const workspaceId = p.workspaceId ?? this.tabs.workspaceOf(w);
    this.tabs.add({
      id: randomUUID(),
      kind: "home",
      title: path ? basename(path) : String(p.title || (format === "pptx" ? "Untitled presentation" : "Untitled document")).slice(0, 200),
      workspaceId,
      lastUsed: Date.now(),
      contentKey: key,
      ...(hostDoc !== undefined ? { dirty: true } : {}),
      content: {
        section: "document",
        workspaceId,
        path,
        format,
        template: path ? undefined : p.template,
        recovered: path ? undefined : p.recovered,
        ...(hostDoc !== undefined ? { hostDoc, docId: hostDoc } : {}),
      },
    }, w);
  }

  /** Whether documents open here (the engine is built). */
  available(): boolean {
    return this.host.available();
  }

  /** New documents Key kept copies of when it (or its document engine) last ended unexpectedly,
   *  before they were first saved: they open again as tabs of their own, with their changes, and
   *  save themselves into the Documents folder as any new document does. Copies of documents
   *  that have a file are offered by that document's tab when it opens (`document-recovery`). */
  async reopenUnsaved(w: ShellWindowRef, recoveryDir: string): Promise<void> {
    // Nothing kept (the usual case): the engine isn't started for this.
    if (!this.host.available() || !(await readdir(recoveryDir).catch(() => [] as string[])).some((name) => !name.startsWith("."))) return;
    const copies = (await this.host.recoverable()).filter((copy) => !copy.path);
    for (const copy of copies) this.open(w, { recovered: copy.id, format: copy.format, title: copy.format === "pptx" ? "Recovered presentation" : "Recovered document" });
    if (copies.length) notify("info", copies.length === 1 ? "Reopened a new document Key kept when it last closed unexpectedly" : `Reopened ${copies.length} new documents Key kept when it last closed unexpectedly`);
  }

  /** The File menu's New Document, New Presentation and Open Document…. */
  fileItems(): MenuItemConstructorOptions[] {
    const error = (e: unknown) => this.tabs.operationError(String(e));
    return [
      { label: "New Document", click: () => void Promise.resolve().then(() => this.open(this.tabs.focused())).catch(error) },
      { label: "New Presentation", click: () => void Promise.resolve().then(() => this.open(this.tabs.focused(), { format: "pptx" })).catch(error) },
      { label: "Open Document…", click: () => void this.choose(this.tabs.focused()).catch(error) },
    ];
  }

  /** The File menu's Print and Export entries for documents and decks. */
  printItems(): MenuItemConstructorOptions[] {
    const active = () => {
      const w = this.tabs.focused();
      return { w, view: this.tabs.active(w) };
    };
    return [
      {
        // ⌘P is Open Quickly in Key; the editor's own ⌘P prints when it has the focus.
        label: "Print Document…",
        click: () => {
          const { w, view } = active();
          if (view?.content?.section === "document") void this.printReporting(w, view);
        },
      },
      {
        label: "Print Presentation",
        submenu: DECK_PRINTS.map((d) => ({
          label: d.label,
          click: () => {
            const { w, view } = active();
            if (view?.content?.section === "document" && formatOf(view.content) === "pptx") void this.printReporting(w, view, d.print);
          },
        })),
      },
      {
        label: "Export Document",
        submenu: EXPORT_FORMATS.map((f) => ({
          label: `${f.label}…`,
          click: () => {
            const { w, view } = active();
            if (view?.content?.section === "document" && formatOf(view.content) === "docx") void this.exportReporting(w, view, f.id ?? f.format);
          },
        })),
      },
      {
        label: "Export Presentation",
        submenu: PRESENTATION_EXPORT_FORMATS.map((f) => ({
          label: `${f.label}…`,
          click: () => {
            const { w, view } = active();
            if (view?.content?.section === "document" && formatOf(view.content) === "pptx") void this.exportReporting(w, view, f.id ?? f.format);
          },
        })),
      },
    ];
  }

  /** Decks' and documents' first pages by file, size and change time (each is opened, drawn and closed). */
  thumbnail(path: string, edge: number): Promise<string | undefined> {
    return stat(path).then((s) => {
      const key = JSON.stringify([path, edge, Math.floor(s.mtimeMs), s.size]);
      let made = this.thumbnails.get(key);
      if (!made) {
        made = this.host.thumbnail(path, edge).then((drawn) => {
          if (!drawn) return undefined;
          // Straight RGBA from the engine; a bitmap here is BGRA.
          const bgra = Buffer.from(drawn.rgba);
          for (let i = 0; i < bgra.length; i += 4) [bgra[i], bgra[i + 2]] = [bgra[i + 2]!, bgra[i]!];
          const image = nativeImage.createFromBitmap(bgra, { width: drawn.width, height: drawn.height });
          return image.isEmpty() ? undefined : image.toDataURL();
        });
        made.catch(() => this.thumbnails.delete(key));
        this.thumbnails.set(key, made);
        while (this.thumbnails.size > 64) this.thumbnails.delete(this.thumbnails.keys().next().value!);
      }
      return made;
    });
  }

  async choose(w: ShellWindowRef): Promise<void> {
    const chosen = await nativeServices().open(this.tabs.browserWindow(w), {
      multiple: true,
      allFiles: false,
      kinds: [
        { name: "Documents and Presentations", extensions: [...WORD_EXTENSIONS, ...PRESENTATION_EXTENSIONS] },
        { name: "Documents", extensions: WORD_EXTENSIONS },
        { name: "Presentations", extensions: PRESENTATION_EXTENSIONS },
      ],
    });
    for (const path of chosen) this.open(w, { path });
  }

  /** Saves a document tab; Save As (or a file it can't write back, or an untitled one) asks
   *  where. Returns false when the user cancelled. */
  async save(w: ShellWindowRef, view: DocumentTab, saveAs = false): Promise<boolean> {
    const content = view.content;
    if (content?.section !== "document") return true;
    const doc = content.docId;
    if (doc === undefined || !this.host.isOpen(doc)) throw this.notOpen(view.title);
    let path = content.path;
    if (saveAs || !path || READ_ONLY_DOCUMENT.test(path)) {
      const deck = formatOf(content) === "pptx";
      const base = path ? basename(path, extname(path)) : view.title || (deck ? "Untitled presentation" : "Untitled document");
      const chosen = await nativeServices().save(this.tabs.browserWindow(w), {
        defaultPath: join(path ? dirname(path) : app.getPath("documents"), `${base}${path && !READ_ONLY_DOCUMENT.test(path) ? extname(path) : deck ? ".pptx" : ".docx"}`),
        kinds: deck ? PRESENTATION_FILTERS : DOCUMENT_FILTERS,
        allFiles: false,
      });
      if (!chosen) return false;
      path = chosen;
      // Another tab has that file open: it would be overwritten under it.
      const other = this.tabs.views().find((v) => v !== view && v.contentKey === documentKey(path!));
      if (other) throw Error(`${basename(path)} is open in another tab. Close it first.`);
    } else {
      // Save is the autosave, now (a new document goes to the workspace's Documents folder).
      const saved = await this.documents!.autosave(view);
      if (saved.conflict) {
        this.tabs.emitTo(w, "document-disk", { viewId: view.id, change: saved.conflict });
        return false;
      }
      if (saved.error) throw Error(saved.error);
      return true;
    }
    // The tab follows the file (saved, through the host's onSaved).
    await this.host.save(doc, path);
    view.dirty = false;
    await this.documents!.savedAs(view);
    return true;
  }

  async saveReporting(w: ShellWindowRef, view: DocumentTab, saveAs = false): Promise<boolean> {
    try {
      return await this.save(w, view, saveAs);
    } catch (error) {
      await dialog.showMessageBox(this.tabs.browserWindow(w), { type: "warning", message: `“${view.title}” could not be saved`, detail: error instanceof Error ? error.message : String(error) });
      return false;
    }
  }

  /** A document saves itself as it goes, like a note: closing saves what is left. Only a save
   *  that can't happen (a .doc, another app changed the file, a full disk) asks. False keeps the
   *  tab open. */
  async canClose(w: ShellWindowRef, view: DocumentTab): Promise<boolean> {
    // From what the engine has: the last keystrokes may not have marked the tab yet.
    const saved = await this.documents!.closing(view);
    if (saved.saved || saved.reason === "clean" || saved.reason === "closed") return true;
    this.tabs.focus(view.id);
    const why =
      saved.conflict === "changed"
        ? "The file was changed in another app since Key opened it. Save replaces those changes."
        : saved.conflict === "missing"
          ? "The file is no longer where Key opened it. Save puts it back there."
          : saved.reason === "readOnly"
            ? `Key can't write this format; Save asks where to keep it as ${view.content?.format === "pptx" ? "a PowerPoint presentation" : "a Word document"}.`
            : `It could not be saved: ${saved.error ?? "unknown error"}`;
    const result = await dialog.showMessageBox(this.tabs.browserWindow(w), {
      type: "warning",
      message: `Do you want to save the changes you made to “${view.title}”?`,
      detail: why,
      buttons: ["Save", "Cancel", "Don't Save"],
      defaultId: 0,
      cancelId: 1,
    });
    if (result.response === 1) return false;
    if (result.response === 0) {
      const ok = saved.reason === "readOnly" ? await this.saveReporting(w, view) : (await this.documents!.autosave(view, true)).saved || (await this.saveReporting(w, view, true));
      if (!ok) return false;
    }
    return true;
  }

  async export(w: ShellWindowRef, view: DocumentTab, format: string): Promise<string | undefined> {
    const content = view.content;
    const doc = content?.docId;
    if (content?.section !== "document" || doc === undefined || !this.host.isOpen(doc)) throw this.notOpen(view.title);
    const kind = exportFormats(content).find((f) => (f.id ?? f.format) === format);
    if (!kind) throw Error(`Key can't export ${format} files`);
    format = kind.format;
    const base = content.path ? basename(content.path, extname(content.path)) : view.title || "Untitled document";
    const path = await nativeServices().save(this.tabs.browserWindow(w), {
      defaultPath: join(content.path ? dirname(content.path) : app.getPath("documents"), `${base}.${format}`),
      kinds: [{ name: kind.label, extensions: [format] }],
      allFiles: false,
    });
    if (!path) return undefined;
    // The office action writes the copy (each engine's own way: WordCraft's PDF writer, the decks'
    // layouts) and refuses to replace the document's own file.
    await this.actions.run("document.export", { doc, format, path, ...(kind.params ? { params: kind.params } : {}) });
    return path;
  }

  /** File › Print: the pages as a PDF from the engine, printed through the system's print panel
   *  (main/document-print.ts). `pages` ("2-4, 6") or `range` ("current", "selection") prints only
   *  those; otherwise every page, and the panel offers its own range. */
  async print(view: DocumentTab, options: { pages?: string; range?: string } & DeckPrint = {}): Promise<boolean> {
    const content = view.content;
    const doc = content?.docId;
    if (content?.section !== "document" || doc === undefined || !this.host.isOpen(doc)) throw this.notOpen(view.title);
    const dir = await mkdtemp(join(tmpdir(), "key-print-"));
    try {
      const name = (content.path ? basename(content.path, extname(content.path)) : view.title || "Document").replace(/[\/:]+/g, " ").slice(0, 120) || "Document";
      const pdf = join(dir, `${name}.pdf`);
      // A deck prints its slides, notes pages or handouts (the PPTX engine's PDF): the slides
      // asked for, else all of them (the panel offers its own range).
      if (formatOf(content) === "pptx") {
        const params = { layout: options.layout ?? "slides", ...(options.perPage ? { perPage: options.perPage } : {}), ...(options.pages?.trim() ? { slides: options.pages.trim().slice(0, 500) } : {}) };
        await this.actions.run("document.export", { doc, format: "pdf", path: pdf, params });
        return await printPdf(pdf, name, {});
      }
      const range = options.pages?.trim() ? { pages: options.pages.trim().slice(0, 500) } : options.range && ["current", "selection"].includes(options.range) ? { range: options.range } : {};
      const { result } = await this.host.invoke("cmd.run", { doc, id: "file.printPdf", params: { path: pdf, ...range } });
      const pages = Number((result as { value?: { pages?: unknown } })?.value?.pages) || undefined;
      return await printPdf(pdf, name, { pages });
    } finally {
      void rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  async printReporting(w: ShellWindowRef, view: DocumentTab, options: { pages?: string; range?: string } & DeckPrint = {}): Promise<boolean> {
    try {
      return await this.print(view, options);
    } catch (error) {
      await dialog.showMessageBox(this.tabs.browserWindow(w), { type: "warning", message: `“${view.title}” could not be printed`, detail: error instanceof Error ? error.message : String(error) });
      return false;
    }
  }

  async exportReporting(w: ShellWindowRef, view: DocumentTab, format: string): Promise<void> {
    try {
      const path = await this.export(w, view, format);
      if (path) notify("info", `Exported ${basename(path)}`);
    } catch (error) {
      await dialog.showMessageBox(this.tabs.browserWindow(w), { type: "warning", message: `“${view.title}” could not be exported`, detail: error instanceof Error ? error.message : String(error) });
    }
  }

  /** What a document tab's Share needs that only main knows: its file and the formats File ›
   *  Export has for it (the same list), the decks' print layouts, and the office actions that
   *  export (Export for Zotero / Word / Plain) when that list has no entry for them. */
  async shareInfo(view: DocumentTab) {
    const content = view.content!;
    const entries = exportFormats(content);
    const deck = formatOf(content) === "pptx";
    let exportActions: { name: string; title: string; options: { value: string; title: string }[] }[] = [];
    {
      const covered = new Set(entries.map((f) => f.params?.citations).filter((v): v is string => typeof v === "string"));
      // Decks have no citation manager form: only plain citations.
      if (deck) ["zotero", "word"].forEach((v) => covered.add(v));
      const specs = await this.actions.list(deck ? "pptx" : "docx").catch(() => []);
      exportActions = specs
        .filter((a) => a.name === "document.exportFor")
        .map((a) => {
          const target = ((a.params as { properties?: Record<string, { enum?: unknown[]; oneOf?: { const?: unknown; title?: string }[]; enumTitles?: string[] }> }).properties ?? {}).target ?? {};
          const values = (target.enum ?? target.oneOf?.map((o) => o.const) ?? []).filter((v): v is string => typeof v === "string");
          const titles = target.oneOf ? Object.fromEntries(target.oneOf.map((o) => [String(o.const), o.title])) : {};
          return { name: a.name, title: a.title, options: values.filter((v) => !covered.has(v)).map((v, i) => ({ value: v, title: deck && v === "plain" ? "Presentation with Plain Citations" : (titles[v] ?? target.enumTitles?.[i] ?? CITATION_EXPORT_TITLES[v] ?? v) })) };
        })
        .filter((a) => a.options.length);
    }
    return {
      kind: deck ? "presentation" : "document",
      path: content.path,
      sourceId: content.sourceId,
      fileId: content.fileId,
      exports: entries.map((f) => ({ id: f.id ?? f.format, label: f.label })),
      prints: deck ? DECK_PRINTS.map((d) => ({ id: JSON.stringify(d.print), label: d.label })) : undefined,
      exportActions,
    };
  }

  /** The files the share sheet takes for a document tab: the file as it is (what is typed saved
   *  into it first), or a copy in a format written where the kernel says (`copyPath`). */
  async shareFiles(viewId: string, format: unknown, copyPath: (base: string, format: string) => Promise<string>): Promise<string[]> {
    const view = this.tabs.view(viewId);
    const content = view?.content;
    const doc = content?.docId;
    if (!view || content?.section !== "document" || doc === undefined || !this.host.isOpen(doc)) throw Error(`“${view?.title ?? "The document"}” is not open any more`);
    const deck = formatOf(content) === "pptx";
    const base = content.path ? basename(content.path, extname(content.path)) : view.title.replace(/ •$/, "") || (deck ? "Untitled presentation" : "Untitled document");
    if (typeof format !== "string" && content.path && !READ_ONLY_DOCUMENT.test(content.path)) {
      // The file as it is: what is typed is saved into it first.
      await this.documents!.autosave(view).catch(() => undefined);
      return [content.path];
    }
    const wanted = typeof format === "string" ? format : deck ? "pptx" : "docx";
    const kind = exportFormats(content).find((f) => (f.id ?? f.format) === wanted);
    if (!kind) throw Error(`Key can't share ${wanted} copies`);
    const path = await copyPath(base, kind.format);
    await this.actions.run("document.export", { doc, format: kind.format, path, ...(kind.params ? { params: kind.params } : {}) });
    return [path];
  }

  /** Export for Zotero / Word / Plain citations (`document.exportFor`, an office action): a Word
   *  copy where the person chooses; the document stays as it is. */
  async shareExport(w: ShellWindowRef, p: Record<string, unknown>) {
    const view = this.tabs.view(String(p.viewId));
    const content = view?.content;
    const doc = content?.docId;
    if (!view || content?.section !== "document" || doc === undefined || !this.host.isOpen(doc)) throw Error("This document is not open any more");
    const deck = formatOf(content) === "pptx";
    const ext = deck ? "pptx" : "docx";
    const base = content.path ? basename(content.path, extname(content.path)) : view.title.replace(/ •$/, "") || (deck ? "Untitled presentation" : "Untitled document");
    const label = typeof p.label === "string" ? p.label : String(p.option);
    const chosen = await nativeServices().save(this.tabs.browserWindow(w), {
      defaultPath: join(content.path ? dirname(content.path) : app.getPath("documents"), shareFileName(`${base} (${label.replace(/…$/, "")})`, ext)),
      kinds: [{ name: deck ? "PowerPoint Presentation" : "Word Document", extensions: [ext] }],
      allFiles: false,
    });
    if (!chosen) return { path: undefined };
    await this.actions.run(String(p.action), { doc, target: String(p.option), path: chosen });
    notify("info", `Exported ${basename(chosen)}`);
    return { path: chosen };
  }

  /** A document was written to `path`: its tab shows that file now (Save As from the editor too).
   *  `keepName`: Key named it (a new document's first save, or following its title); otherwise
   *  the user chose the name, and it stays. */
  saved(doc: number, path: string, keepName = false): void {
    const view = this.tabs.views().find((v) => v.content?.section === "document" && v.content.docId === doc);
    if (!view?.content) return;
    Object.assign(view.content, { path, template: undefined, recovered: undefined, ...(keepName ? {} : { autoNamed: false }) });
    view.contentKey = documentKey(path);
    view.title = basename(path);
    const owner = this.tabs.ownerOf(view.id);
    if (owner) this.tabs.tabsChanged(owner);
    // What is on disk now is Key's own: later autosaves compare with it.
    void this.documents?.savedAs(view).catch(() => undefined);
  }

  /** Unsaved changes the engine kept when it (or Key) last ended unexpectedly: listed for a
   *  document's tab, restored into its file, or let go. */
  private async recovery(p: Record<string, unknown>) {
    const view = this.tabs.view(String(p.viewId));
    const path = view?.content?.section === "document" ? view.content.path : undefined;
    if (!view || !path) return { copies: [] };
    // Copies name no document: a deck's go to the PPTX engine.
    const engine = formatOf(view.content) === "pptx" ? { format: "pptx" } : {};
    if (p.action === "discard" && typeof p.id === "string") {
      await this.host.invoke("doc.discardRecovered", { id: p.id, ...engine });
      return { copies: [] };
    }
    if (p.action === "restore" && typeof p.id === "string") {
      // The copy opens as a document of its own, is written over the file, and goes; the
      // tab then opens the file again.
      const { result } = await this.host.invoke("doc.openRecovered", { id: p.id, ...engine });
      const doc = (result as { doc: number }).doc;
      try {
        const { result: saved } = await this.host.invoke("doc.autosave", { doc, path });
        if (!(saved as { saved?: boolean }).saved) await this.host.invoke("doc.save", { doc, path });
      } finally {
        await this.host.invoke("doc.close", { doc }).catch(() => undefined);
      }
      return { copies: [], restored: true };
    }
    const mtime = await stat(path).then((s) => s.mtimeMs).catch(() => 0);
    const copies: { id: string; name: string; savedAt: string; path?: string }[] = [];
    for (const copy of await this.host.recoverable()) {
      if (!copy.path || resolve(copy.path) !== resolve(path)) continue;
      // Saved since the copy was made (Key ended before the engine could let it go): stale.
      const at = Date.parse(copy.savedAt);
      if (Number.isFinite(at) && at + 1000 <= mtime) void this.host.invoke("doc.discardRecovered", { id: copy.id, ...(copy.format === "pptx" ? { format: "pptx" } : {}) }).catch(() => undefined);
      else copies.push(copy);
    }
    return { copies };
  }

  /** Registers documents' tabs with the kernel's main-plugin points for as long as Office is on:
   *  the File menu's entries, the shell's tab actions for documents, the tabs' Save and closing,
   *  and the editors' IPC. */
  register(context: Pick<MainPluginContext, "menu" | "tabActions" | "content" | "ipc">): void {
    context.menu("file.open", () => this.fileItems());
    context.menu("file.share", () => this.printItems());
    context.content("document", {
      save: (w, viewId, saveAs) => {
        const view = this.tabs.view(viewId);
        return view ? this.saveReporting(w, view, saveAs) : Promise.resolve(true);
      },
      canClose: (w, viewId) => {
        const view = this.tabs.view(viewId);
        return view ? this.canClose(w, view) : Promise.resolve(true);
      },
    });
    context.tabActions({
      // A document in the DOCX editor: a file, or (without a path) a new one.
      "open-document": async (w, p) => {
        await this.tabs.withPlacement(p, async () =>
          this.open(w, {
            path: typeof p.path === "string" ? p.path : undefined,
            workspaceId: p.workspaceId,
            template: p.template,
            title: p.title,
            recovered: typeof p.recovered === "string" ? p.recovered : undefined,
            hostDoc: Number.isSafeInteger(p.hostDoc) ? Number(p.hostDoc) : undefined,
            format: p.format === "pptx" ? "pptx" : undefined,
            anchor: typeof p.anchor === "string" ? p.anchor : undefined,
            text: typeof p.text === "string" ? p.text : undefined,
          }),
        );
      },
      "choose-document": (w) => this.choose(w),
      "save-document": async (w, p) => {
        const view = this.tabs.view(String(p.viewId));
        if (view) return { saved: await this.save(w, view, Boolean(p.saveAs)), path: view.content?.path };
        return { saved: false };
      },
      // A document's own save (ui/DocumentPane): after a pause in the writing, when it loses the
      // focus, and `force` to write over another app's changes.
      "autosave-document": (_w, p) => {
        const view = this.tabs.view(String(p.viewId));
        if (view?.content?.section !== "document") return { saved: false, reason: "closed" };
        return this.documents!.autosave(view, Boolean(p.force));
      },
      "document-recovery": (_w, p) => this.recovery(p),
      // File › Print from the editor (its Print button, ⌘P inside it): the system's print panel.
      "print-document": async (w, p) => {
        const view = this.tabs.view(String(p.viewId));
        if (view?.content?.section !== "document") return { printed: false };
        return { printed: await this.printReporting(w, view, { pages: typeof p.pages === "string" ? p.pages : undefined, range: typeof p.range === "string" ? p.range : undefined, ...deckPrintOf(p) }) };
      },
      // Slide Show from a deck's tab (its ribbon, F5, ⌘↩, Rehearse Timings): Key's show window.
      "start-show": async (w, p) => {
        const view = this.tabs.view(String(p.viewId));
        const content = view?.content;
        if (!view || content?.section !== "document" || formatOf(content) !== "pptx" || content.docId === undefined || !this.host.isOpen(content.docId))
          throw Error("This presentation is not open any more.");
        const owner = this.tabs.ownerOf(view.id) ?? w;
        await this.shows.start({
          owner: this.tabs.browserWindow(owner),
          viewId: view.id,
          doc: content.docId,
          from: Number.isSafeInteger(p.from) && p.from >= 0 ? Number(p.from) : 0,
          title: view.title.replace(/ •$/, "") || "Presentation",
          rehearse: p.rehearse === true,
          ...(typeof p.presenter === "boolean" ? { presenter: p.presenter } : {}),
        });
      },
      "share-office-export": (w, p) => this.shareExport(w, p),
      // File › Export from the editor: Key's menu of formats (Share's Export as has the same list).
      "export-document": async (w, p) => {
        const view = this.tabs.view(String(p.viewId));
        if (view?.content?.section !== "document") return;
        if (typeof p.format === "string") await this.exportReporting(w, view, p.format);
        else
          Menu.buildFromTemplate(exportFormats(view.content).map((f) => ({ label: `${f.label}…`, click: () => void this.exportReporting(w, view, f.id ?? f.format) }))).popup({
            window: this.tabs.browserWindow(w),
            ...(Number.isFinite(p.x) && Number.isFinite(p.y) ? { x: Math.round(p.x), y: Math.round(p.y) } : {}),
          });
      },
    });
    // The editors' port to the engine, and the office actions: the catalogue, and one run by name.
    context.ipc.on("key:docx-connect", (event) => this.host.connect(event.sender));
    context.ipc.handle("key:docx-available", () => this.host.available());
    context.ipc.handle("key:office-actions", (_event, kind?: unknown) => this.actions.list(typeof kind === "string" ? kind : undefined));
    context.ipc.handle("key:office-action", (_event, name: unknown, params?: unknown) => {
      if (typeof name !== "string") throw Error("Name an office action");
      return this.actions.run(name, params && typeof params === "object" ? (params as Record<string, unknown>) : {});
    });
  }
}
