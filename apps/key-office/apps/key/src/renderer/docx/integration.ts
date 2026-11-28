// What Key gives the DOCX editor (@key/docx-ui's HostIntegration). Citations are the notes'
// own pieces, so citing in a document is citing in a note: Key's citation finder and `@` search,
// the same `key://source/<id>?cite=…` links, key-cite rendering every citation of the document
// in one batch, the notes' reference checker, and the library's hover-card details.
import type { CiteItemRef, CitationFormatResult, CitationPickOptions, CitationProvider, HostIntegration } from "@key/docx-ui";
import { listStyles, renderCitations, writeRichClipboard, type StyleList } from "../cite";
import { describeItem, openItemAt, toast } from "../item-actions";
import { bridge, shortCreators, type Invoke } from "../library-api";
import { libraryChanged, onLibraryChanged } from "../library-nav";
import { describeWorks } from "../cite-finder/library";
import { CITATION_STYLE_EVENT, citeHref, citeItemsOf } from "../note-editor/citations";
import { itemFromHref, type NoteCheckIssue, type NoteCiteItem } from "../note-editor/types";
import { noteSources } from "../note-sources";

/** What the editor asks the citation finder (DocumentPane shows Key's CiteFinder). The document's
 *  style and language, when the editor passes them, are the preview's. */
export type PickOptions = CitationPickOptions & { style?: string; locale?: string };
export type PickRequest = { options: PickOptions; resolve: (items: CiteItemRef[] | null) => void };

export interface IntegrationContext {
  invoke: Invoke;
  workspaceId: string;
  viewId: string;
  /** Opens the citation picker; the pane resolves the request. */
  showPicker(request: PickRequest): void;
  /** The tab's title and unsaved state, and the editor's document id (main/index.ts saves it). */
  onStatus(status: { dirty: boolean; title: string }): void;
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

/** Notes' items carry what their links keep; the rest of a CiteItemRef is not in the address. */
const noteItem = ({ id, locator, label, prefix, suffix, suppressAuthor }: CiteItemRef): NoteCiteItem => ({ id, locator, label, prefix, suffix, suppressAuthor });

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
  if (!entry) styleLists.set(workspaceId, (entry = new StyleCache(() => listStyles(invoke, workspaceId))));
  return entry;
}
if (typeof window !== "undefined") window.addEventListener(CITATION_STYLE_EVENT, () => styleLists.forEach((entry) => entry.forget()));

export function citationProvider(context: Pick<IntegrationContext, "invoke" | "workspaceId" | "showPicker">): CitationProvider {
  const { invoke, workspaceId } = context;
  const sources = noteSources(invoke, workspaceId);
  const cached = styleCache(invoke, workspaceId);

  return {
    // Key's citation finder: several works at once, each with its locator, prefix and suffix.
    pick: (options) => new Promise((resolve) => context.showPicker({ options, resolve })),
    // Short labels for chips and panes, in one batch with the reference checker's flags.
    describe: (ids) => (ids.length ? describeWorks(invoke, workspaceId, ids) : Promise.resolve([])),
    // The notes' `@` picker: titles and details first; whole sources only (a citation cites works).
    suggest: async (query) =>
      (await sources.searchItems(query)).filter((r) => (r.itemKind ?? "source") === "source" && !r.anchor).map((r) => ({ id: r.id, title: r.title, detail: r.detail ?? "" })),
    format: async (citations, options): Promise<CitationFormatResult> => {
      const out = await renderCitations(invoke, workspaceId, {
        citations: citations.map((c) => ({ items: c.items, ...(c.noteIndex > 0 ? { noteNumber: c.noteIndex } : {}) })),
        bibliography: options.bibliography,
        style: options.style || undefined,
        locale: options.locale || undefined,
        // The document's own CSL-JSON, for works this library doesn't have.
        ...(options.items?.length ? { cslItems: options.items } : {}),
      });
      return {
        citations: out.citations.map((c) => ({ text: c.text, html: c.html })),
        bibliography: out.bibliography && { entries: out.bibliography.entries.map((e) => ({ id: e.id, html: e.html, text: e.text })), hangingIndent: out.bibliography.hangingIndent },
        missing: out.missing,
      };
    },
    href: (items) => citeHref(items.map(noteItem)),
    parse: citedItems,
    cslJson: async (ids) => (ids.length ? invoke<unknown[]>("store_cite_items", { ids }, workspaceId) : []),
    styles: async () => (await cached.list()).styles.map((s) => ({ id: s.id, title: s.title, class: s.class })),
    defaultStyle: () => cached.current?.style ?? "",
    locales: async () => (await cached.list()).locales,
    open: (item) => sources.onOpenSource(item.id, pageOf(item)),
    // The notes' reference checker, over these works (retracted, missing details, preprints).
    check: async (ids) => {
      const { issues } = await invoke<{ issues: NoteCheckIssue[] }>("store_cite_check", { citations: ids.map((id) => ({ items: [{ id }] })), style: cached.current?.style || undefined }, workspaceId);
      return issues.filter((i) => i.sourceId).map((i) => ({ id: i.sourceId!, severity: i.severity, message: i.message }));
    },
    importEmbedded: (items) => importEmbedded(invoke, workspaceId, items),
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
    preview: async (item) => {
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

type PreviewRow = { duplicate?: { sourceId: string; kind: "exact" | "possible" } | null };

/** Works embedded in another manager's citations (Zotero, Mendeley) join the library, the same
 *  work once: a work the library has (by DOI and the library's other exact matches) is that
 *  source. Answers each item's source id, by index. */
export async function importEmbedded(invoke: Invoke, workspaceId: string, items: unknown[]): Promise<(string | null)[]> {
  if (!items.length) return [];
  const text = JSON.stringify(items);
  const preview = await invoke<{ rows: PreviewRow[] }>("store_biblio_preview", { text, fileName: "citations.json", format: "csl-json" }, workspaceId);
  const ids: (string | null)[] = items.map(() => null);
  const fresh: number[] = [];
  preview.rows.forEach((row, i) => {
    const match = row.duplicate;
    if (match?.kind === "exact" && !match.sourceId.startsWith("#")) ids[i] = match.sourceId;
    else if (!(match?.kind === "exact" && match.sourceId.startsWith("#"))) fresh.push(i);
  });
  if (fresh.length) {
    const report = await invoke<{ createdIds: string[] }>(
      "store_biblio_import",
      { text: JSON.stringify(fresh.map((i) => items[i])), fileName: "Citations in a document", format: "csl-json", options: { duplicates: "skip" } },
      workspaceId,
    );
    if (report.createdIds.length === fresh.length) fresh.forEach((i, n) => (ids[i] = report.createdIds[n]));
  }
  // The same work twice in the document: the later one is the earlier one's source.
  preview.rows.forEach((row, i) => {
    const earlier = row.duplicate?.kind === "exact" && row.duplicate.sourceId.startsWith("#") ? Number(row.duplicate.sourceId.slice(1)) : NaN;
    if (Number.isInteger(earlier)) ids[i] = ids[earlier] ?? null;
  });
  if (fresh.length) libraryChanged();
  return ids;
}

export function hostIntegration(context: IntegrationContext): HostIntegration {
  const { invoke, workspaceId } = context;
  const citations = citationProvider(context);
  const filters = (list: { name: string; extensions: string[] }[]) => ({ extensions: list.flatMap((f) => f.extensions), filterName: list[0]?.name });
  return {
    citations,
    files: {
      open: (options) => bridge().choosePath({ mode: "open", ...filters(options.filters) }),
      save: (options) => bridge().choosePath({ mode: "save", defaultPath: options.defaultPath, ...filters(options.filters) }),
    },
    openLink: (href) => {
      if (href.startsWith("key://")) {
        const cited = citedItems(href);
        if (cited?.[0]) return citations.open(cited[0]);
        const item = itemFromHref(href);
        // A document tab never gives way to what it links to.
        if (item) return openItemAt(item, "tab", undefined, workspaceId, invoke);
        return;
      }
      void bridge().tabAction("open-url", { url: href }).catch((e) => toast(String(e).replace(/^Error: /, "")));
    },
    onStatus: context.onStatus,
    notify: (message) => toast(message),
    // File › Open and New from the editor's backstage open a tab of their own.
    openDocument: (open) => void bridge().tabAction("open-document", { workspaceId, ...("path" in open ? { path: open.path } : { template: open.template }) }),
    // Electron's clipboard, so word processors get RTF.
    clipboard: { write: (data) => void writeRichClipboard(data) },
  };
}
