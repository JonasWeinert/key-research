import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
// What Key gives the DOCX editor (@key/docx-ui's HostIntegration). Citations are the notes'
// own pieces, so citing in a document is citing in a note: Key's citation finder and `@` search,
// the same `key://source/<id>?cite=…` links, key-cite rendering every citation of the document
// in one batch, the notes' reference checker, and the library's hover-card details.
import { CITATIONS_PANE, type CiteItemRef, type CitationFormatResult, type CitationPickOptions, type CitationProvider, type HostIntegration, type StatusBarHost } from "@key/docx-ui";
import { openShare } from "../../../apps/key-office/apps/key/src/renderer/share/share";
import type { StyleList } from "../../org.key.citations/ui/api";
import { citationsCopy, citationsFinder, CITATIONS_OFF, requireCitations } from "../../../apps/key-office/apps/key/src/renderer/contributions/citations";
import { describeItem, openItemAt, toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { commentFieldFor } from "../../../apps/key-office/apps/key/src/renderer/comment-field";
import { readCite } from "../../../apps/key-office/apps/key/src/renderer/cite-clipboard";
import { openCitedSource } from "../../../apps/key-office/apps/key/src/renderer/note-sources";
import { bridge, shortCreators, type Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { onLibraryChanged } from "../../../apps/key-office/apps/key/src/renderer/library-nav";
import { addWorks, importEmbedded, isDocumentWork, matchWorks } from "./works";
import { citeParamItems as citeItemsOf, publicCitationSource } from "@key/office-kit/citations/model";
import { CITATION_STYLE_EVENT, itemFromHref } from "../../../apps/key-office/apps/key/src/renderer/item-link";
import type { NoteCheckIssue } from "../../org.key.notes/ui/note-editor/types";
import { librarySources } from "./deps";
import { citationsPaneFor } from "./references";
import type { WorkCards } from "./work-card";
import { SHOW_DOCUMENT_INFO } from "./editors";
import { getSpelling, openSpellingSettings, setSpelling } from "../../../apps/key-office/apps/key/src/renderer/spelling/client";
import { cleanEntries } from "../../../apps/key-office/apps/key/src/shared/spelling";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { reportUserBusy } from "../../../apps/key-office/apps/key/src/renderer/user-busy";
import { useTextSelectionMenu, type TextSelectionContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import { useMemo } from "react";

/** What the editor asks the citation finder (DocumentPane shows Key's CiteFinder). The document's
 *  style and language, when the editor passes them, are the preview's. */
export type PickOptions = CitationPickOptions;
export type PickRequest = { options: PickOptions; resolve: (items: CiteItemRef[] | null) => void };

export interface IntegrationContext {
  invoke: Invoke;
  workspaceId: string;
  viewId: string;
  /** Opens the citation picker; the pane resolves the request. */
  showPicker(request: PickRequest): void;
  /** The tab's title and unsaved state, and the editor's document id (main/shell-main.ts saves it). */
  onStatus(status: { dirty: boolean; title: string }): void;
  /** The tab's card over cited works (the readers' citation card); without it the editor's own. */
  cards?: WorkCards;
  /** Saves now (the document saves itself; File › Save and ⌘S only hurry it). */
  saveNow(): void;
  /** The tab's editor: "pptx" for a deck (its File › New makes a presentation). */
  format?: "docx" | "pptx";
  /** The tab's file now; none for a new document until it is saved. */
  path?(): string | undefined;
  /** The tab's places in the window's status bar (status-bar.tsx useStatusSlot): the editor's
   *  status items go there, and it draws no bar of its own. */
  statusBar?: StatusBarHost;
}

/** The pointer's last place, so what the editor opens (Share from its File › Export) opens there. */
let pointer: { x: number; y: number } | undefined;
if (typeof window !== "undefined") window.addEventListener("pointerdown", (e) => (pointer = { x: e.clientX, y: e.clientY }), true);

/** What would open a File page in the editor (its backstage) is Key's own in a document tab:
 *  files are saved by themselves, opened and made from Key's File menu, exported through Key's
 *  menu of formats and dialogs, printed through the system's print panel (main/document-print.ts),
 *  and their Info is the inspector's Document section (DocumentInfo.tsx). Options stay the
 *  editor's one page, shown alone (its settings are the editor's, per document and session). */
export function filePage(context: Pick<IntegrationContext, "workspaceId" | "viewId" | "saveNow" | "format">, page: string, params?: Record<string, unknown>): boolean {
  const { workspaceId, viewId } = context;
  const act = (run: () => Promise<unknown>) => void run().catch((e) => toast(String(e).replace(/^Error: /, "")));
  switch (page) {
    case "new":
      act(() => shellUi.openDocument({ workspaceId, ...(context.format === "pptx" ? { format: "pptx" as const } : {}) }));
      return true;
    case "open":
      act(() => shellUi.chooseDocument());
      return true;
    case "save":
      context.saveNow();
      return true;
    case "saveAs":
      act(() => shellUi.saveDocument(viewId, true));
      return true;
    // Export (the engine's File › Export, a menu's): Key's Share for this document, whose
    // Export as has every format (renderer/share).
    case "export":
      openShare({ target: { kind: context.format === "pptx" ? "presentation" : "document", title: "", workspaceId, viewId }, at: pointer });
      return true;
    case "print":
      act(() => shellUi.printDocument({ viewId, ...printRange(params) }));
      return true;
    case "info":
      window.dispatchEvent(new CustomEvent(SHOW_DOCUMENT_INFO, { detail: viewId }));
      return true;
    // The File tab's home: Key's File menu is the app's.
    case "home":
      return true;
    case "close":
      act(() => shellUi.closePane(viewId));
      return true;
    // Proofing and Language options are Key's, for every editor: Settings › Spelling & AutoCorrect.
    case "options":
      if (params?.pane === "proofing" || params?.pane === "language") {
        openSpellingSettings();
        return true;
      }
      return false;
    default:
      return false;
  }
}

/** A print request's pages, when it names some (`pages: "2-4"`, `range: "current"`). */
function printRange(params?: Record<string, unknown>): { pages?: string; range?: string } {
  if (typeof params?.pages === "string" && params.pages.trim()) return { pages: params.pages.trim() };
  if (params?.range === "current" || params?.range === "selection") return { range: params.range };
  return {};
}

/** A page locator ("12", "12–14") as the 0-based page a source opens at. */
export function pageOf(item: Pick<CiteItemRef, "locator" | "label">): number | undefined {
  if (item.label && item.label !== "page") return undefined;
  const page = Number(/^\s*(\d+)/.exec(item.locator ?? "")?.[1]);
  return page > 0 ? page - 1 : undefined;
}

/** The works a Key link cites: its `cite` parameter, or (a plain source link) the source at its page. */
export function citedItems(href: string): CiteItemRef[] | null {
  const cited = citeItemsOf(href);
  if (cited) return cited;
  const item = itemFromHref(href);
  if (item?.kind !== "source") return null;
  const page = item.anchor?.startsWith("page:") ? Number(item.anchor.slice(5)) : undefined;
  return [{ id: item.id, ...(page !== undefined && page >= 0 ? { locator: String(page + 1) } : {}) }];
}


/** The work a click on a link opens the card of: a Key citation, whether it links its public
 *  reference page (docs/citation-links.md) or `key://source`; null for any other link. */
export function citationOfLink(href: string): CiteItemRef | null {
  const publicId = publicCitationSource(href);
  if (publicId) return citedItems(href)?.[0] ?? { id: publicId };
  return href.startsWith("key://") ? (citedItems(href)?.[0] ?? null) : null;
}

/** Settings › Citations' styles and chosen style, per library, read again when the choice changes. */
class StyleCache {
  current?: StyleList;
  private loading?: Promise<StyleList>;
  constructor(private readonly load: () => Promise<StyleList>) {
    void this.list().catch(() => {});
  }
  list(): Promise<StyleList> {
    if (this.current) return Promise.resolve(this.current);
    const loading: Promise<StyleList> = (this.loading ??= this.load().then(
      (list) => (this.loading === loading ? (this.current = list) : list),
      (error) => {
        if (this.loading === loading) this.loading = undefined;
        throw error;
      },
    ));
    return loading;
  }
  forget() {
    this.current = this.loading = undefined;
    void this.list().catch(() => {});
  }
}
const styleLists = new Map<string, StyleCache>();
function styleCache(invoke: Invoke, workspaceId: string) {
  let entry = styleLists.get(workspaceId);
  if (!entry) styleLists.set(workspaceId, (entry = new StyleCache(() => requireCitations().listStyles(workspaceId))));
  return entry;
}
if (typeof window !== "undefined") window.addEventListener(CITATION_STYLE_EVENT, () => styleLists.forEach((entry) => entry.forget()));

export function citationProvider(context: Pick<IntegrationContext, "invoke" | "workspaceId" | "showPicker" | "cards">): CitationProvider {
  const { invoke, workspaceId } = context;
  const sources = librarySources(invoke, workspaceId);
  const cached = styleCache(invoke, workspaceId);

  return {
    // Key's citation finder: several works at once, each with its locator, prefix and suffix.
    // (org.key.citations' finder: while it is off nothing is inserted, and Key says why.)
    pick: (options) =>
      new Promise((resolve) => {
        if (!citationsFinder()) {
          toast(CITATIONS_OFF);
          return resolve(null);
        }
        context.showPicker({ options, resolve });
      }),
    // Short labels for chips and panes, in one batch with the reference checker's flags.
    // Document-only works ("doc:" ids) are not the library's: left out, as unknown ids are.
    describe: async (ids) => {
      const library = ids.filter((id) => !isDocumentWork(id));
      const works = citationsFinder();
      return library.length && works ? works.describeWorks(invoke, workspaceId, library) : [];
    },
    // The notes' `@` picker: titles and details first; whole sources only (a citation cites works).
    suggest: async (query) =>
      (await sources.searchItems(query)).filter((r) => (r.itemKind ?? "source") === "source" && !r.anchor).map((r) => ({ id: r.id, title: r.title, detail: r.detail ?? "" })),
    format: async (citations, options): Promise<CitationFormatResult> => {
      const out = await requireCitations().renderCitations(workspaceId, {
        citations: citations.map((c) => ({ items: c.items, ...(c.noteIndex > 0 ? { noteNumber: c.noteIndex } : {}), ...(c.group ? { group: c.group } : {}) })),
        bibliography: options.bibliography,
        style: options.style || undefined,
        locale: options.locale || undefined,
        // The document's own CSL-JSON, for works this library doesn't have.
        ...(options.items?.length ? { cslItems: options.items } : {}),
      });
      return {
        citations: out.citations.map((c,i) => ({ text: c.text, html: c.html, ...(out.hrefs?.[i] ? { href: out.hrefs[i] } : {}), ...(c.pieces?.length ? { pieces: c.pieces, group: c.group } : {}) })),
        bibliography: out.bibliography && { entries: out.bibliography.entries.map((e) => ({ id: e.id, html: e.html, text: e.text })), hangingIndent: out.bibliography.hangingIndent },
        missing: out.missing,
      };
    },
    href: async (items, cslItems) => (await requireCitations().citationHrefs(workspaceId, [items], cslItems))[0],
    parse: citedItems,
    // The document keeps its own works' CSL-JSON already.
    cslJson: async (ids) => {
      const library = ids.filter((id) => !isDocumentWork(id));
      return library.length ? libraryAction("library.cite.items", { workspaceId, ids: library }) : [];
    },
    styles: async () => (await cached.list()).styles.map((s) => ({ id: s.id, title: s.title, class: s.class })),
    defaultStyle: () => cached.current?.style ?? "",
    locales: async () => (await cached.list()).locales,
    // V8: at the cited place (its page, chapter, figure …), found by library.source.openAt.
    open: (item, placement) => {
      if (isDocumentWork(item.id)) return toast("This work is only in the document: add it to your library from the Citations pane");
      const where = placement ?? ((globalThis.window?.event as MouseEvent | undefined)?.altKey ? "tab" : "split");
      void openCitedSource(workspaceId, item.id, item, (page) => sources.onOpenSource(item.id, page, undefined, undefined, where), where);
    },
    // The notes' reference checker, over these works (retracted, missing details, preprints).
    check: async (ids) => {
      ids = ids.filter((id) => !isDocumentWork(id));
      if (!ids.length) return [];
      const { issues } = await libraryAction("library.cite.check", { workspaceId, citations: ids.map((id) => ({ items: [{ id }] })), style: cached.current?.style || undefined });
      return issues.filter((i) => i.sourceId).map((i) => ({ id: i.sourceId!, severity: i.severity, message: i.message }));
    },
    importEmbedded: (items) => importEmbedded(invoke, workspaceId, items),
    // Which library work each of the document's works is (certain, likely or none), in one call.
    match: (items) => matchWorks(invoke, workspaceId, items),
    // To the library, or the Inbox for review; works the library has keep their id.
    addWorks: (items, options) => addWorks(invoke, workspaceId, items, options.to),
    // Render again when the result may differ: Settings' style or language, a source's details.
    subscribe: (listener) => {
      const later = () => window.setTimeout(listener, 0);
      window.addEventListener(CITATION_STYLE_EVENT, later);
      const offLibrary = onLibraryChanged(listener);
      const offDetails = bridge().on("source-metadata-changed", (value) => (value as { workspaceId?: string })?.workspaceId !== workspaceId || listener());
      return () => {
        window.removeEventListener(CITATION_STYLE_EVENT, later);
        offLibrary();
        offDetails();
      };
    },
    // The readers' citation card over a citation's works (work-card.tsx).
    ...(context.cards ? { showWork: context.cards.show } : {}),
    preview: async (item) => {
      if (isDocumentWork(item.id)) return null;
      const info = await describeItem(invoke, workspaceId, { kind: "source", id: item.id });
      if (!info.exists) return null;
      const source = info.source;
      return {
        title: info.title,
        authors: source ? shortCreators(source.creators) : (info.subtitle ?? ""),
        year: source?.year ? String(source.year) : undefined,
        journal: source?.containerTitle || undefined,
        abstract: info.summary || source?.abstract || undefined,
      };
    },
  };
}

export { importEmbedded };

/** Key's spelling setup as the office editors reach it. */
export const proofing: NonNullable<HostIntegration["proofing"]> = {
  openSettings: () => openSpellingSettings(),
  addAutoCorrect: async (from, to) => {
    const s = await getSpelling();
    await setSpelling({ autocorrect: { ...s.autocorrect, entries: cleanEntries([...s.autocorrect.entries.filter((e) => e.from !== from), { from, to }]) } });
  },
};

export function hostIntegration(context: IntegrationContext): HostIntegration {
  const { invoke, workspaceId } = context;
  const citations = citationProvider(context);
  const filters = (list: { name: string; extensions: string[] }[]) => ({ extensions: list.flatMap((f) => f.extensions), filterName: list[0]?.name });
  return {
    citations,
    // R21: comments are the notes' comment editor (plain text in the file, see office-kit panes/threads.tsx).
    comments: {
      ...commentFieldFor(workspaceId, invoke),
      // A deck's rich comments, kept by the office plugin on the deck's file (main/comment-records.ts).
      ...(context.format === "pptx" && context.path
        ? {
            records: {
              list: async () => {
                const path = context.path?.();
                return path ? ((await bridge().officeCommentRecords?.("list", workspaceId, path)) as Record<string, { markdown: string; text: string }> | undefined) ?? {} : {};
              },
              put: async (record) => {
                const path = context.path?.();
                if (path) await bridge().officeCommentRecords?.("put", workspaceId, path, record);
              },
            },
          }
        : {}),
    },
    ...(context.statusBar ? { statusBar: context.statusBar } : {}),
    // The Citations pane is the readers' reference list and sidebar (references.tsx).
    ...(context.cards ? { panes: { [CITATIONS_PANE]: citationsPaneFor(invoke, workspaceId, context.cards) } } : {}),
    files: {
      open: (options) => shellUi.choosePath({ mode: "open", ...filters(options.filters) }),
      save: (options) => shellUi.choosePath({ mode: "save", defaultPath: options.defaultPath, ...filters(options.filters) }),
    },
    openLink: (href) => {
      const cited = citationOfLink(href);
      if (cited) return citations.open(cited);
      if (href.startsWith("key://")) {
        const item = itemFromHref(href);
        // A document tab never gives way to what it links to.
        if (item) return openItemAt(item, "tab", undefined, workspaceId, invoke);
        return;
      }
      void shellUi.openUrl({ url: href }).catch((e) => toast(String(e).replace(/^Error: /, "")));
    },
    onStatus: context.onStatus,
    file: (request) => filePage(context, request.page, request.params),
    // Share is the tab strip's, for every kind of tab: the ribbon has none of its own.
    shareInChrome: true,
    // Spelling and AutoCorrect are Key's, one setup for every editor (main/spelling.ts): the
    // editors' Proofing options, AutoCorrect Options and Custom Dictionary open Key Settings.
    proofing,
    notify: (message) => toast(message),
    // Typing and scrolling in a document hold every workspace's background work back.
    userBusy: reportUserBusy,
    // File › Open and New from the editor's backstage open a tab of their own, and so does a
    // document a command made (Labels, Envelopes, Merge, Compare into a new document): the
    // engine has it open already, unsaved, and it saves itself as a new document does.
    openDocument: (open) =>
      void shellUi
        .openDocument({ workspaceId, ...("path" in open ? { path: open.path } : "doc" in open ? { hostDoc: open.doc, title: open.title } : { template: open.template }) })
        .catch((e) => toast(String(e).replace(/^Error: /, ""))),
    // Slide Show: Key's show window full screen on the chosen display, the presenter view on the
    // other (main/slide-show.ts).
    ...(context.format === "pptx"
      ? {
          present: (request: { doc: number; from: number; rehearse?: boolean }) =>
            void shellUi
              .startShow({ viewId: context.viewId, from: request.from, ...(request.rehearse ? { rehearse: true } : {}) })
              .catch((e) => toast(String(e).replace(/^Error: /, ""))),
        }
      : {}),
    // Electron's clipboard, so word processors get RTF.
    clipboard: {
      write: (data) => void (citationsCopy()?.writeRichClipboard(data) ?? navigator.clipboard.writeText(data.text)),
      // V7: Copy reference / Copy in-text citation paste as a live citation of the same works.
      citation: (data) => {
        const payload = readCite(data, workspaceId);
        return payload ? payload.items.map((item) => (item.locator ? { id: item.sourceId, locator: item.locator } : { id: item.sourceId })) : null;
      },
    },
    // F4b: features' entries on a text selection (text/selection: Look up, plugins' actions) in
    // the editor's mini toolbar, as the readers and the note bubble draw them.
    useSelectionMenu: (text) => useTextSelectionMenu(useMemo(() => documentSelection(context, text), [text])),
  };
}

/** The `text/selection` context of a document tab's selection: the text, and the document by its
 *  kind, file and tab (a document is a file, not a library source). */
export function documentSelection(context: Pick<IntegrationContext, "workspaceId" | "viewId" | "format" | "path">, text: string | null): TextSelectionContext | null {
  if (!text?.trim()) return null;
  const path = context.path?.();
  return { text, surface: "document", workspaceId: context.workspaceId, anchor: { kind: context.format ?? "docx", viewId: context.viewId, ...(path ? { path } : {}) } };
}
