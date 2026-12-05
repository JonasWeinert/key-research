// Find PDF for library sources without a file. The library host runs the chain (the stored
// open-access link, OpenAlex, Unpaywall with the contact email from Settings, arXiv, PubMed
// Central: crates/key-desktop-host/src/web_search/find_pdf.rs), checks that what it gets is a
// PDF and attaches it. When none can be had that way, the landing page opens in the in-app
// browser (through the library's proxy when one covers the site), where a PDF captured is
// attached to the same source.
import { useSyncExternalStore } from "react";
import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { bridge, type Invoke, type Source } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { libraryChanged } from "../../../apps/key-office/apps/key/src/renderer/library-nav";
import { openKeySettings } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import { workspaceSettings } from "../../../apps/key-office/apps/key/src/renderer/workspace-settings-api";
import "./find-pdf.css";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";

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
export function watchAccessBrowser(workspaceId: string, changed: (browser: string | undefined) => void) {
  const api = bridge();
  let live = true;
  const read = () =>
    void api
      .action<{ available?: boolean; browsers?: { name: string; connected: boolean }[] }>("access.status.get", { workspaceId })
      .then((status) => live && changed(status?.available ? status.browsers?.find((b) => b.connected)?.name : undefined))
      .catch(() => live && changed(undefined));
  read();
  const off = api.on("access-changed", read);
  return () => {
    live = false;
    off();
  };
}
/** The connected browser's name now (none after a second and a half without an answer). */
function accessBrowserOnce(workspaceId: string) {
  return new Promise<string | undefined>((resolve) => {
    let stop: (() => void) | undefined;
    const done = (name: string | undefined) => {
      resolve(name);
      queueMicrotask(() => stop?.());
    };
    setTimeout(() => done(undefined), 1500);
    try {
      stop = watchAccessBrowser(workspaceId, done);
    } catch {
      done(undefined);
    }
  });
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
/** Where one source of a bulk run stands. */
export type FindPdfRowState = "waiting" | "looking" | "needs-you" | "found" | "page" | "saved" | "none" | "failed" | "skipped";
export interface FindPdfRow {
  id: string;
  title: string;
  state: FindPdfRowState;
  /** What happened or is happening, in a few words. */
  detail?: string;
  /** The publisher's page it ended on (to open). */
  url?: string;
  /** The browser job that waits for the person (to show its tab). */
  jobId?: string;
  browser?: string;
}
/** A bulk run's progress, kept after it ends until dismissed: shown where it was started
 * (the selection panel), else in a card under the content, which folds into the status bar. */
export interface FindPdfProgress {
  /** A run of its own (a new one replaces the card). */
  key: number;
  workspaceId: string;
  rows: FindPdfRow[];
  done: number;
  total: number;
  found: number;
  running: boolean;
  /** Folded into the status bar. */
  minimised: boolean;
}

let run: FindPdfRun | undefined;
let progress: FindPdfProgress | undefined;
let progressKey = 0;
/** How many panels show the progress now (the card stays away meanwhile). */
let shownInPanels = 0;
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
export const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
export const currentRun = () => run;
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

export const currentProgress = () => progress;
/** The run's progress, while there is one to show. */
export function useFindPdfProgress() {
  return useSyncExternalStore(subscribe, () => progress);
}
/** Whether a panel shows the progress, so the card under the content stays away. */
export const panelsShowing = () => shownInPanels;
export function showingInPanel() {
  shownInPanels++;
  emitAll();
  return () => {
    shownInPanels--;
    emitAll();
  };
}
export const usePanelsShowing = () => useSyncExternalStore(subscribe, panelsShowing);
export function minimiseFindPdfProgress(minimised: boolean) {
  if (!progress) return;
  progress = { ...progress, minimised };
  emitAll();
}
/** The card and the status bar's item go; a run still going is stopped. */
export function dismissFindPdfProgress() {
  if (progress?.running) cancelled = true;
  progress = undefined;
  emitAll();
}
const patchRow = (id: string, change: Partial<FindPdfRow>) => {
  if (!progress) return;
  progress = { ...progress, rows: progress.rows.map((r) => (r.id === id ? { ...r, ...change } : r)) };
  emitAll();
};
const patchProgress = (change: Partial<FindPdfProgress>) => {
  if (!progress) return;
  progress = { ...progress, ...change };
  emitAll();
};
/** One finished row: what the result says, in the row's words. */
function rowOf(result: FindPdfResult | undefined): Partial<FindPdfRow> {
  if (!result) return { state: "failed", detail: "The search failed" };
  switch (result.status) {
    case "attached":
    case "hasFile":
      return { state: "found", detail: result.status === "hasFile" ? "Has its file already" : result.via === "browser" ? `Through ${result.browser ?? "your browser"}` : `Open access via ${VIA[result.via ?? ""] ?? "the web"}`, jobId: undefined };
    case "browser":
      return {
        state: result.savedPage ? "saved" : "page",
        url: result.url,
        jobId: undefined,
        detail: result.browserRoute?.message || (result.savedPage ? "Keeps its saved page; the PDF is on the publisher’s page" : "The PDF is on the publisher’s page"),
      };
    default:
      return { state: result.savedPage ? "saved" : "none", detail: result.savedPage ? "Keeps its saved page" : "No PDF found, and nothing more to look by", jobId: undefined };
  }
}

/** A source still without a PDF: no file, or a saved web page as its file. */
export const wantsPdf = (s: Pick<Source, "filePath"> & { kind?: string }) => !s.filePath || s.kind === "web";

/** Find PDF for each source without a PDF, one after another; never opens the browser. Those
 * that end on their publisher's page are listed (useFindPdfResults) to open one by one. */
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
  progress = {
    key: ++progressKey,
    workspaceId,
    rows: wanted.map((s) => ({ id: s.id, title: s.title || "Untitled", state: "waiting" })),
    done: 0,
    total: wanted.length,
    found: 0,
    running: true,
    minimised: false,
  };
  const mine = progress.key;
  const ours = () => progress?.key === mine;
  // The person's browser waits for them (a sign-in, a check, a click): said on the row it is for.
  let current: string | undefined;
  const offNeeds = bridge()?.on?.("access-needs-you", (value) => {
    const need = value as { jobId: string; over?: boolean; what?: "sign-in" | "check" | "page"; host?: string; browser?: { name: string } };
    if (!current || !ours()) return;
    if (need.over) return patchRow(current, { state: "looking", detail: "Carrying on…", jobId: undefined });
    const where = need.host ? ` at ${need.host}` : "";
    const detail = need.what === "check" ? `The site${where} wants to check that you are human` : need.what === "page" ? `Open the PDF on the page${where}` : `Sign in${where}`;
    patchRow(current, { state: "needs-you", detail, jobId: need.jobId, browser: need.browser?.name });
  });
  const browser = await accessBrowserOnce(workspaceId);
  for (const [i, source] of wanted.entries()) {
    if (cancelled) break;
    set({ done: i, total: wanted.length, found, running: true, current: source.id });
    current = source.id;
    if (ours()) patchRow(source.id, { state: "looking", detail: browser ? `Open access, then through ${browser}` : "Looking for an open-access copy" });
    const result = await findPdfRequest(invoke, workspaceId, source.id, { title: source.title, through: "many" }).catch(() => undefined);
    if (ours()) patchRow(source.id, rowOf(result));
    if (result?.browserRoute?.message && (result.browserRoute.reason === "needs-you" || result.browserRoute.reason === "refused")) browserNote = result.browserRoute.message;
    if (needsExtension(result)) unconnected = true;
    if (result?.status === "attached") found++;
    else if (result?.savedPage) savedPages++;
    if (result?.status === "browser" && result.url) pages.push({ id: source.id, title: source.title || "Untitled", url: result.url, savedPage: result.savedPage });
    if (result?.status === "notFound" && !result.savedPage) notFound++;
    set({ done: i + 1, total: wanted.length, found, running: true });
    if (ours()) patchProgress({ done: i + 1, found });
  }
  current = undefined;
  offNeeds?.();
  set(undefined);
  if (ours()) {
    progress = { ...progress!, running: false, rows: progress!.rows.map((r) => (r.state === "waiting" || r.state === "looking" ? { ...r, state: "skipped", detail: "Stopped before this one" } : r)) };
    emitAll();
  }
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
