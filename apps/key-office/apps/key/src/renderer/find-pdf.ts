// Find PDF for library sources without a file. The library host runs the chain (the stored
// open-access link, OpenAlex, Unpaywall with the contact email from Settings, arXiv, PubMed
// Central: crates/key-desktop-host/src/web_search/find_pdf.rs), checks that what it gets is a
// PDF and attaches it. When none can be had that way, the landing page opens in the in-app
// browser (through the library's proxy when one covers the site), where a PDF captured is
// attached to the same source.
import { useEffect, useState, useSyncExternalStore } from "react";
import { toast } from "./item-actions";
import { bridge, type Invoke, type Source } from "./library-api";
import { libraryChanged } from "./library-nav";
import { openKeySettings } from "./settings-catalog";
import { workspaceSettings } from "./workspace-settings-api";
import "./find-pdf.css";
import { shellUi } from "./actions-shell";

export interface FindPdfResult {
  status: "attached" | "hasFile" | "browser" | "notFound";
  /** The source keeps a saved web page as its full text (and still has no PDF). */
  savedPage?: boolean;
  via?: "openalex" | "unpaywall" | "arxiv" | "pmc" | "source" | "browser";
  /** The browser the PDF came through (Settings › Web › Library access). */
  browser?: string;
  /** That browser is set to download PDFs: a copy is in the person's Downloads folder too. */
  alsoInDownloads?: boolean;
  /** The browser was tried and brought no PDF: why, in a sentence. */
  browserRoute?: { reason: string; browser?: string; message: string };
  url?: string;
  source?: Source;
  tried?: { url: string; via: string; reason: string }[];
}

const VIA: Record<string, string> = { openalex: "OpenAlex", unpaywall: "Unpaywall", arxiv: "arXiv", pmc: "PubMed Central", source: "the reference’s link" };

/** Find PDF ended on the publisher's page and no browser with Key's extension is connected:
 * with it, Key fetches the PDF through the person's own browser (open access the chain
 * missed, and what their library subscribes to). */
export const needsExtension = (result?: FindPdfResult) => result?.status === "browser" && result.browserRoute?.reason === "not-connected";
export const EXTENSION_HINT = "With Key’s browser extension, PDFs are fetched for you through your own browser, with your library’s access.";
/** The button that goes with the hint: Settings › Library access, where the extension is set up. */
export const extensionAction = { label: "Set up…", run: () => openKeySettings("access") };

/** The browser Find PDF goes through when the open-access chain has no copy (its name), if one
 * with Key's extension is connected: org.key.access's status action, none while it is off. */
export function useAccessBrowser(workspaceId: string) {
  const [browser, setBrowser] = useState<string>();
  useEffect(() => {
    const api = bridge();
    let live = true;
    const read = () =>
      void api
        .action<{ available?: boolean; browsers?: { name: string; connected: boolean }[] }>("access.status.get", { workspaceId })
        .then((status) => live && setBrowser(status?.available ? status.browsers?.find((b) => b.connected)?.name : undefined))
        .catch(() => live && setBrowser(undefined));
    read();
    const off = api.on("access-changed", read);
    return () => {
      live = false;
      off();
    };
  }, [workspaceId]);
  return browser;
}
/** What Find PDF is doing, for the line shown while it runs. */
export const findingPdfLabel = (browser?: string) => (browser ? `Looking for the PDF: open access first, then through ${browser} with your library’s access…` : "Looking for a free, legal (open-access) PDF…");

/** What is said of the publisher's page a search ended on: open in a Key tab, or to be opened. */
const pageNote = (opened: boolean) => (opened ? "The publisher’s page is open: a PDF you open there is attached to this source." : "A PDF you open on the publisher’s page is attached to this source.");

/** One sentence for what happened. `opened`: the publisher's page was opened in a Key tab. */
export function findPdfMessage(result: FindPdfResult, opened = false) {
  switch (result.status) {
    case "attached":
      if (result.via !== "browser") return `Found an open-access PDF via ${VIA[result.via ?? ""] ?? "the web"}`;
      return result.alsoInDownloads
        ? `Found the PDF through ${result.browser ?? "your browser"}. It is set to download PDFs, so a copy is in your Downloads folder too (Settings › Library access says how to change that).`
        : `Found the PDF through ${result.browser ?? "your browser"}`;
    case "hasFile":
      return "This source has its file already";
    case "browser":
      if (result.browserRoute?.message) return `${result.browserRoute.message} ${pageNote(opened)}`;
      return result.tried?.length ? `No open-access PDF could be downloaded. ${pageNote(opened)}` : `No open-access copy is known. ${pageNote(opened)}`;
    default:
      return "No PDF was found, and the source has no DOI or link to look further";
  }
}

/** `through`: "one" when the person asked for this source (a sign-in their browser needs is
 * waited for), "many" in a run over several. */
export function findPdfRequest(invoke: Invoke, workspaceId: string, sourceId: string, options: { title?: string; through?: "one" | "many" } = {}) {
  return invoke<FindPdfResult>("web_find_pdf", { id: sourceId, title: options.title ?? "", through: options.through ?? "many" }, workspaceId);
}

/** Opens the landing page in the in-app browser, set to attach the PDF captured there. */
export function browseForPdf(url: string, workspaceId: string, source: Pick<Source, "id" | "title">) {
  return shellUi.openUrl({ url, pdfFor: { workspaceId, sourceId: source.id, title: source.title } });
}

/** Find PDF for one source: attached, or the page it ended on answered (`status: "browser"`).
 * No tab is opened for that page unless `browse` asks for it: the search runs in the
 * background, and the person opens the page when they choose to (`browseForPdf`). */
export async function findPdf(invoke: Invoke, workspaceId: string, source: Pick<Source, "id" | "title">, options: { browse?: boolean; quiet?: boolean } = {}) {
  const result = await findPdfRequest(invoke, workspaceId, source.id, { title: source.title, through: "one" });
  if (result.status === "attached") libraryChanged();
  const opened = result.status === "browser" && !!result.url && options.browse === true;
  if (opened) await browseForPdf(result.url!, workspaceId, source).catch(() => undefined);
  if (!options.quiet) {
    const open = result.status === "browser" && result.url && !opened ? { label: "Open page", run: () => void browseForPdf(result.url!, workspaceId, source) } : undefined;
    needsExtension(result) ? toast(`${findPdfMessage(result, opened)} ${EXTENSION_HINT}`, undefined, extensionAction) : toast(findPdfMessage(result, opened), undefined, open);
  }
  return result;
}

// ── Several at once (the library's bulk action), with progress in the status bar ──

export interface FindPdfRun {
  done: number;
  total: number;
  found: number;
  running: boolean;
  /** The source being looked for right now (its page shows it). */
  current?: string;
}
/** A source of the last bulk run that ended on its publisher's page (no tab is opened for it). */
export interface FindPdfPageRow {
  id: string;
  title: string;
  url: string;
  /** The source keeps a saved web page as its full text already. */
  savedPage?: boolean;
}
export interface FindPdfResults {
  workspaceId: string;
  found: number;
  total: number;
  pages: FindPdfPageRow[];
  /** Sources with no PDF that keep their saved page as the full text. */
  savedPages: number;
  notFound: number;
}
let run: FindPdfRun | undefined;
let results: FindPdfResults | undefined;
const listeners = new Set<() => void>();
const emitAll = () => {
  for (const l of listeners) l();
};
const set = (next: FindPdfRun | undefined) => {
  run = next;
  emitAll();
};
let cancelled = false;
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));

export function useFindPdfRun() {
  return useSyncExternalStore(subscribe, () => run);
}
/** What the last bulk run left to do: the sources whose publisher's page it landed on. */
export function useFindPdfResults() {
  return useSyncExternalStore(subscribe, () => results);
}
export const clearFindPdfResults = () => void ((results = undefined), emitAll());
/** One row is done with (its page opened and its PDF found there, or its page saved). */
export function settleFindPdfRow(id: string) {
  if (!results) return;
  results = { ...results, pages: results.pages.filter((p) => p.id !== id) };
  emitAll();
}
export const cancelFindPdfs = () => void (cancelled = true);

/** A source still without a PDF: no file, or a saved web page as its file. */
export const wantsPdf = (s: Pick<Source, "filePath"> & { kind?: string }) => !s.filePath || s.kind === "web";

/** Find PDF for each source without a PDF, one after another; never opens the browser. Those
 * that end on their publisher's page are listed (useFindPdfResults) to open one by one. */
/** `org.key.pdf.find`: finding PDFs for sources, for other plugins (a database search's results). */
export interface PdfFinder {
  findPdfs: typeof findPdfs;
  /** Find PDF for a source just added (a web result's), as the library does after adding. */
  findPdfAfterAdd: typeof findPdfAfterAdd;
}

export async function findPdfs(invoke: Invoke, workspaceId: string, sources: (Pick<Source, "id" | "title" | "filePath"> & { kind?: string })[]) {
  if (run?.running) return toast("Finding PDFs already");
  const wanted = sources.filter(wantsPdf);
  if (!wanted.length) return toast("Every selected source has its PDF already");
  cancelled = false;
  let found = 0;
  let savedPages = 0;
  let notFound = 0;
  const pages: FindPdfPageRow[] = [];
  // What the person's browser needs before it can fetch more (a sign-in), said once at the end.
  let browserNote = "";
  let unconnected = false;
  set({ done: 0, total: wanted.length, found, running: true });
  for (const [i, source] of wanted.entries()) {
    if (cancelled) break;
    set({ done: i, total: wanted.length, found, running: true, current: source.id });
    const result = await findPdfRequest(invoke, workspaceId, source.id, { title: source.title, through: "many" }).catch(() => undefined);
    if (result?.browserRoute?.message && (result.browserRoute.reason === "needs-you" || result.browserRoute.reason === "refused")) browserNote = result.browserRoute.message;
    if (needsExtension(result)) unconnected = true;
    if (result?.status === "attached") found++;
    else if (result?.savedPage) savedPages++;
    if (result?.status === "browser" && result.url) pages.push({ id: source.id, title: source.title || "Untitled", url: result.url, savedPage: result.savedPage });
    if (result?.status === "notFound" && !result.savedPage) notFound++;
    set({ done: i + 1, total: wanted.length, found, running: true });
  }
  set(undefined);
  results = { workspaceId, found, total: wanted.length, pages, savedPages, notFound };
  emitAll();
  if (found) libraryChanged();
  const parts = [
    found === wanted.length ? `Found ${found === 1 ? "a PDF" : `all ${found} PDFs`}` : `Found ${found} of ${wanted.length} PDFs`,
    pages.length ? `${pages.length} on the publisher’s page` : "",
    savedPages ? `${savedPages} keep${savedPages === 1 ? "s" : ""} a saved page` : "",
  ].filter(Boolean);
  if (unconnected && pages.length) toast(`${parts.join("; ")}. ${EXTENSION_HINT}`, undefined, extensionAction);
  else toast(browserNote ? `${parts.join("; ")}. ${browserNote}` : parts.join("; "));
  return { found, total: wanted.length, pages: pages.length, savedPages };
}

/** After an add: Find PDF when the workspace's settings say to (off by default). Silent. */
export async function findPdfAfterAdd(invoke: Invoke, workspaceId: string, sourceId: string) {
  const settings = await workspaceSettings(workspaceId)
    .then((r) => r.effective)
    .catch(() => undefined);
  if (!settings?.findPdfOnAdd) return;
  const result = await findPdfRequest(invoke, workspaceId, sourceId).catch(() => undefined);
  if (result?.status === "attached") libraryChanged();
}
