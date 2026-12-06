import { useCommands } from "../../../apps/key-office/apps/key/src/renderer/commands/useCommands";
import { commandRegistry } from "../../../apps/key-office/apps/key/src/renderer/commands/registry";
import { installShortcuts } from "../../../apps/key-office/apps/key/src/renderer/commands/dispatcher";
import { currentPlatform } from "../../../apps/key-office/apps/key/src/renderer/commands/keys";
import { withShortcut } from "../../../apps/key-office/apps/key/src/renderer/contributions/shortcuts";
import ShortcutHints from "../../../apps/key-office/apps/key/src/renderer/commands/ShortcutHints";
import { bridge as appBridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { useNavigation } from "../../../apps/key-office/apps/key/src/renderer/commands/useNavigation";
import { readerNavigation } from "../../../apps/key-office/apps/key/src/renderer/commands/reader-navigation";
import { installVim } from "../../../apps/key-office/apps/key/src/renderer/commands/navigation";
import { useKeyboardPreferences } from "../../../apps/key-office/apps/key/src/renderer/commands/useKeyboardPreferences";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import PdfJsBenchmarkApp, {
  type PdfJsViewState,
  type PdfReaderChromeState,
  type PdfReaderHandle,
  type PdfReaderRail,
} from "@key-reader/pdfjs/PdfJsBenchmarkApp";
import {
  registerManagedSource,
  type ManagedSource,
} from "@key-reader/pdfjs/reader-model";
import "./reader-styles";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { PdfRail } from "./PdfRail";
import type { OutlineEntry } from "./reader/pdfjs/OutlinePanel";
import type { AnalysisReport } from "../../org.key.search/ui/api";
import { AnalysisStatus, ReferenceAside, highlightUsage, useReaderLibraryWorks, working } from "./deps";
import { RecognizeOffer, useRecognizeText } from "./recognize-text";
import { writeQuoteClipboard } from "../../../apps/key-office/apps/key/src/renderer/quote-clipboard";
import { useFloatingChrome } from "./reader-chrome";
import type { WebPdfInfo, WebReaderSeam } from "../../org.key.web/ui/api";
import type { HighlightUsage } from "@key-reader/pdfjs/HighlightInfo";
import { useReaderSettings } from "./use-reader-settings";
import { useReaderIdeas } from "./reader-ideas";
import { sentenceMarks, useReadAloud } from "./read-aloud";
import { ReadAloudBar } from "./ReadAloudBar";
import { FirstUseTip } from "../../../apps/key-office/apps/key/src/renderer/explain";
import ReadingMode, { ContentsPopover, TypographyPopover, useTypography, type ReadingModeHandle, type ReadingModeState } from "./ReadingMode";
import { opensInReadingMode, rememberReadingMode } from "./reading-preference";
import { couldNot, plainError } from "../../../apps/key-office/apps/key/src/shared/plain-error";


type Target = {
  id: string;
  documentHash: string;
  page: number;
  rects: number[][];
  targetText: string;
};
type Focus = { page?: number; top?: number; annotationId?: string; text?: string };
/** What the panel beside the PDF shows, or false while it is closed. */
type PanelTab = false | "details" | "references" | "agent";
const asPanelTab = (value: unknown): PanelTab => (value === "references" || value === "agent" ? value : value ? "details" : false);
type StatusItem = { id: string; label: string; icon?: string; active?: boolean; title?: string };
interface Ready {
  source: ManagedSource;
  workspaceId?: string;
  focus?: Focus;
  notesOpen?: boolean;
  panelTab?: "details" | "references";
  viewState?: PdfJsViewState;
  searchTarget?: Target;
  searchNavigation?: Navigation;
  /** A PDF opened from the in-app browser (or one just added from there). */
  web?: WebPdfInfo;
}
type Navigation = { index: number; total: number; shared?: boolean; query?: string };
interface ReaderBridge {
  readerReady(): Promise<Ready>;
  readerState(state: PdfJsViewState): void;
  on(event: string, listener: (payload: unknown) => void): () => void;
  readerBack?(): void;
  readerDismiss?(): Promise<void>;
  readerNotes?(tab?: "details" | "references"): Promise<string | boolean>;
  /** The window's status bar (when the shell has one): items this view contributes, and presses on them. */
  setStatusItems?(items: StatusItem[]): void;
  onStatusItem?(listener: (id: string) => void): () => void;
  readerAddToNote?(passage: { text: string; page: number; color?: string }): Promise<void>;
  invoke?<T>(command: string, args?: unknown): Promise<T>;
  readerAnalysis?(): Promise<AnalysisReport | null>;
  readerReanalyze?(): Promise<void>;
  /** `where`: beside the reader by default (S10), `"tab"` for a tab (⌥-click). */
  readerOpenSource?(sourceId: string, where?: "tab" | "split"): Promise<void>;
  /** A work just added from the reader: opens its page and finds its PDF meanwhile. */
  readerReadSource?(sourceId: string): Promise<void>;
  readerOpenItem?(item: { kind: string; id: string; title?: string; reveal?: string }): Promise<void>;
  readerResult?(direction: number): Promise<void>;
  /** The shared collection chooser in the window's shell (renderer/add-from-source.tsx). */
  addFromSource?(request: { origin: { workspaceId: string; sourceId?: string | null }; work: Record<string, unknown> }): Promise<{ id: string } | null>;
}
const bridge = () => (window as unknown as { key: ReaderBridge }).key;
/** The reader's workspace when its window can run typed library actions (item 13). */
const typedWorkspace = (workspaceId?: string) => (workspaceId && typeof (window as unknown as { key?: { action?: unknown } }).key?.action === "function" ? workspaceId : undefined);

/** Where a quote copied with Cite is from: the library's record of this PDF. */
interface CiteSource {
  sourceId?: string;
  authors: string[];
  year?: number | string;
  title?: string;
}
type Creator = { family?: string; literal?: string; given?: string; role?: string };
const surname = (creator: Creator) => creator.family || creator.literal?.split(/\s+/).at(-1) || creator.given || "";

/** Pages start this far further down, below the floating toolbar. */
const CHROME_INSET = 30;

/** "Mark as read" in the toolbar: read by hand, or back to following the reading (the host
 * moves a source to read on its own at the last page). The reading list's actions
 * (org.key.reading): while it is off they are refused and the button is not shown. */
function ReadButton({ hash, workspaceId }: { hash: string; workspaceId?: string }) {
  const [reading, setReading] = useState<{ status: string; manual: boolean }>();
  const typed = typedWorkspace(workspaceId);
  const load = useCallback(() => void (typed ? appBridge().action<{ status: string; manual: boolean }>("library.reading.get", { workspaceId: typed, id: hash }).then(setReading).catch(() => setReading(undefined)) : undefined), [hash, typed]);
  useEffect(() => {
    load();
    const timer = setInterval(load, 15_000);
    return () => clearInterval(timer);
  }, [load]);
  if (!reading || !typed) return null;
  const read = reading.status === "read";
  return (
    <button
      className="key-pdf-tool key-pdf-read"
      aria-pressed={read}
      aria-label={read ? "Read" : "Mark as read"}
      title={read ? (reading.manual ? "Marked as read. Click to follow your reading again." : "Read to the end. Click to mark it unread.") : reading.status === "reading" ? "In progress. Click to mark as read." : "Unread. Click to mark as read."}
      onClick={() => {
        const status = read ? (reading.manual ? null : "unread") : "read";
        void appBridge().action("library.reading.set", { workspaceId: typed, ids: [hash], status })
          .then(load)
          .catch(() => {});
      }}
    >
      <Icon name={read ? "check" : reading.status === "reading" ? "readHalf" : "unread"} />
    </button>
  );
}

export default function PdfReader() {
  const reader = useRef<PdfReaderHandle>(null);
  const keyboard = useKeyboardPreferences();
  const readerSettings = useReaderSettings();
  const [document, setDocument] = useState<{ file: File; initial: Ready }>();
  const [error, setError] = useState("");
  const [chrome, setChrome] = useState<PdfReaderChromeState>();
  const [target, setTarget] = useState<Target>();
  const [navigation, setNavigation] = useState<Navigation>({ index: -1, total: 0 });
  const [navigating, setNavigating] = useState(false);
  const [navigationError, setNavigationError] = useState("");
  const [page, setPage] = useState(1);
  const [showSearch, setShowSearch] = useState(false);
  const [query, setQuery] = useState("");
  const [panelTab, setPanelTab] = useState<PanelTab>(false);
  const [notice, setNotice] = useState("");
  const [report, setReport] = useState<AnalysisReport | null>();
  // The outline lives on the rail (or, without one, the headings analysis found); its full
  // list opens from the rail's footer.
  const detected = report?.sections;
  const renderRail = useCallback((rail: PdfReaderRail) => <PdfRail rail={rail} detected={detected} />, [detected]);
  // "Show in PDF": go to the place once the document is ready. Annotations load just after
  // the document, so a second try lights the highlight up if the first was too early.
  const [focus, setFocus] = useState<Focus>();
  useEffect(() => bridge().on("reader-focus", (payload) => setFocus({ ...(payload as Focus) })), []);
  // The panel also opens and closes from the shell (its own buttons, Add to note).
  useEffect(() => bridge().on("reader-notes", (open) => setPanelTab(asPanelTab(open))), []);
  useEffect(() => {
    if (!focus || !chrome?.ready) return;
    const go = () =>
      focus.top !== undefined && focus.page !== undefined && !focus.annotationId && !focus.text
        ? reader.current?.goTo(focus.page, focus.top)
        : reader.current?.focusAnnotation(focus.annotationId, focus.page, focus.text);
    go();
    setTimeout(go, 700);
    setFocus(undefined);
  }, [focus, chrome?.ready]);
  const refreshAnalysis = useCallback(() => {
    void bridge()
      .readerAnalysis?.()
      .then((next) => setReport(next ?? null))
      .catch(() => setReport(null));
  }, []);
  useEffect(() => {
    if (!document) return;
    refreshAnalysis();
  }, [document, refreshAnalysis]);
  // Poll while the library is still analysing this PDF.
  useEffect(() => {
    if (!working(report)) return;
    const timer = setTimeout(refreshAnalysis, 1000);
    return () => clearTimeout(timer);
  }, [report, refreshAnalysis]);
  const rerun = () => {
    setReport((r) => (r ? { ...r, analysis: null, references: [], indexStatus: "pending" } : r));
    void bridge()
      .readerReanalyze?.()
      .then(refreshAnalysis)
      .catch((e) => setNotice(String(e).replace(/^Error: (Error invoking remote method '[^']+': )?(Error: )?/, "")));
  };
  // Cite: who wrote this PDF, read once from the library.
  const citeSource = useRef<Promise<CiteSource> | null>(null);
  const [toast, setToast] = useState("");
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 1600);
    return () => clearTimeout(timer);
  }, [toast]);
  const cite = useCallback(
    async (passage: { text: string; page: number; rects: number[][]; color?: string }) => {
      const initial = document?.initial;
      if (!initial) return;
      citeSource.current ??= (async (): Promise<CiteSource> => {
        const fallback: CiteSource = { authors: [], title: initial.source.title };
        try {
          const typed = typedWorkspace(initial.workspaceId);
          const found = typed ? ((await libraryAction("library.source.list", { workspaceId: typed, ids: [initial.source.hash], limit: 1, scope: "all" })) as unknown as { items: { id: string; title?: string; year?: number; creators?: Creator[] }[] }) : undefined;
          const source = found?.items[0];
          if (!source) return fallback;
          const authors = (source.creators ?? []).filter((c) => !c.role || c.role === "author").map(surname).filter(Boolean);
          return { sourceId: source.id, authors, year: source.year, title: source.title || initial.source.title };
        } catch {
          return fallback;
        }
      })();
      const source = await citeSource.current;
      try {
        // The attribution in the chosen citation style (the fallback formats it when this fails).
        const typed = typedWorkspace(initial.workspaceId);
        const attribution = source.sourceId && typed
          ? await libraryAction("library.cite.attribution", { workspaceId: typed, id: source.sourceId, page: passage.page >= 0 ? String(passage.page + 1) : null })
              .then((a) => a.text)
              .catch(() => undefined)
          : undefined;
        await writeQuoteClipboard({
          attribution,
          v: 1,
          text: passage.text,
          workspaceId: initial.workspaceId,
          sourceId: source.sourceId,
          documentHash: initial.source.hash,
          page: passage.page,
          rects: passage.rects,
          color: passage.color,
          citation: { authors: source.authors, year: source.year, title: source.title },
        });
        setToast("Quote copied");
      } catch (e) {
        setNotice(couldNot("copy the quote", e));
        setTimeout(() => setNotice(""), 4000);
      }
    },
    [document],
  );
  // Add to library from a citation card or a reference: into this window's library, beside
  // this PDF in its collections. A PDF from the web is not in the library, so it offers none.
  // The library's (org.key.library.works): none while it is off.
  const readerLibraryWorks = useReaderLibraryWorks();
  const libraryWorks = useMemo(() => {
    const initial = document?.initial;
    const call = bridge().invoke;
    if (!readerLibraryWorks || !initial || (initial.web && "url" in initial.web) || !call || !bridge().readerOpenSource) return undefined;
    const sourceId = () =>
      call<{ items: { id: string }[] }>("store_sources", { ids: [initial.source.hash], limit: 1, scope: "all" }).then((found) => found.items[0]?.id ?? null);
    const workspaceId = initial.workspaceId;
    return readerLibraryWorks({
      invoke: <T,>(command: string, args?: Record<string, unknown>) => call<T>(command, args),
      workspaceId: typedWorkspace(workspaceId),
      open: (sourceId) => void bridge().readerOpenSource?.(sourceId, citedWhere()),
      collections: () =>
        call<{ items: { collections?: string[] }[] }>("store_sources", { ids: [initial.source.hash], limit: 1, scope: "all" }).then(
          (found) => found.items[0]?.collections ?? [],
        ),
      // Asks which collections, beside this PDF's by default (Settings › This workspace › General).
      addFrom:
        workspaceId && bridge().addFromSource
          ? async (work) => {
              const added = await bridge().addFromSource!({ origin: { workspaceId, sourceId: await sourceId().catch(() => null) }, work: { ...work } });
              // Added to be read: its page opens, and Key finds the PDF meanwhile.
              if (added?.id) void bridge().readerReadSource?.(added.id);
              return added;
            }
          : undefined,
      origin: async () => ({ sourceId: await sourceId(), kind: "reader" }),
    });
  }, [document, readerLibraryWorks]);
  // A highlight's info card: the notes and canvases that use it, each opening there.
  const usage = useMemo(() => {
    const initial = document?.initial;
    const call = bridge().invoke;
    if (!initial || (initial.web && "url" in initial.web) || !call || !bridge().readerOpenItem) return undefined;
    const invoke = <T,>(command: string, args?: Record<string, unknown>) => call<T>(command, args);
    let sourceId: Promise<string | undefined> | undefined;
    return async (annotation: { id: string; text: string; reviewLink?: Record<string, unknown> }): Promise<HighlightUsage[]> => {
      // A review mark kept as a highlight: its label links back to the review there.
      const link = annotation.reviewLink;
      const back: HighlightUsage[] =
        link && typeof link.reviewId === "string"
          ? [
              {
                kind: "review",
                id: link.reviewId,
                title: `Review “${String(link.reviewName ?? "")}”${link.label ? `: ${String(link.label)}` : ""}`,
                context: "Open the review at this record and passage",
                open: () => void bridge().readerOpenItem?.({ kind: "review", id: String(link.reviewId), title: String(link.reviewName ?? ""), recordId: link.recordId, stage: link.stage, page: link.page, quote: link.quote, markId: link.markId } as never),
              },
            ]
          : [];
      sourceId ??= invoke<{ items: { id: string }[] }>("store_sources", { ids: [initial.source.hash], limit: 1, scope: "all" }).then((found) => found.items[0]?.id);
      const id = await sourceId;
      if (!id) return back;
      const uses = await highlightUsage(invoke, initial.workspaceId ?? "", id, annotation);
      return back.concat(uses.map((use) => ({
        ...use,
        open: () => void bridge().readerOpenItem?.({ kind: use.kind, id: use.id, title: use.title, reveal: use.kind === "note" ? annotation.text : undefined }),
      })));
    };
  }, [document]);
  // R9: a highlight's idea menu and promoted mark (org.key.ideas), for PDFs in the library.
  const ideaInvoke = useMemo(() => {
    const call = bridge().invoke;
    return call ? <T,>(command: string, args?: Record<string, unknown>) => call<T>(command, args) : undefined;
  }, []);
  const ideas = useReaderIdeas(ideaInvoke, typedWorkspace(document?.initial.workspaceId), document?.initial.source.hash, !!document && !(document.initial.web && "url" in document.initial.web));
  const latestState = useRef<PdfJsViewState | undefined>(undefined);
  const stateTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  useEffect(() => {
    let alive = true;
    const stop = bridge().on("search-target", (payload) => {
      if (alive) {
        setTarget(payload as Target | undefined);
        if (!payload) reader.current?.closeSearch();
      }
    });
    const stopNavigation = bridge().on("search-navigation", (payload) => {
      if (alive) setNavigation(payload as Navigation);
    });
    void bridge()
      .readerReady()
      .then((initial) => {
        if (!alive) return;
        const file = new File(
          [],
          /\.pdf$/i.test(initial.source.title)
            ? initial.source.title
            : `${initial.source.title}.pdf`,
          { type: "application/pdf", lastModified: 0 },
        );
        registerManagedSource(file, initial.source);
        setDocument({ file, initial });
        setPanelTab(initial.panelTab ?? (initial.notesOpen ? "details" : false));
        if (initial.focus) setFocus(initial.focus);
        setTarget((current) => current ?? initial.searchTarget);
        if (initial.searchNavigation) setNavigation(initial.searchNavigation);
        setPage((initial.viewState?.pageIndex ?? 0) + 1);
      })
      .catch((error) => {
        if (alive) setError(String(error));
      });
    return () => {
      alive = false;
      stop();
      stopNavigation();
      clearTimeout(stateTimer.current);
      if (latestState.current) bridge().readerState(latestState.current);
    };
  }, []);
  // The page count goes with the state, so reaching the last page can mark the source read.
  const pageCount = useRef(0);
  pageCount.current = chrome?.pageCount ?? 0;
  const viewChanged = useCallback((state: PdfJsViewState) => {
    latestState.current = state;
    setPage(state.pageIndex + 1);
    bridge().readerState({ ...state, ...(pageCount.current ? { pageCount: pageCount.current } : {}) } as PdfJsViewState);
  }, []);
  // A library PDF's outline can be edited; the edit is kept in the library with its reading state.
  const outlineWorkspace = typedWorkspace(document?.initial.workspaceId);
  const outlineSource = document && !(document.initial.web && "url" in document.initial.web) ? document.initial.source.hash : undefined;
  const outlineStore = useMemo(
    () =>
      outlineWorkspace && outlineSource
        ? {
            load: () => libraryAction("library.outline.get", { workspaceId: outlineWorkspace, id: outlineSource }),
            save: (entries: OutlineEntry[] | null) => libraryAction("library.outline.set", { workspaceId: outlineWorkspace, id: outlineSource, entries }),
          }
        : null,
    [outlineWorkspace, outlineSource],
  );
  // A library PDF's details and references share the panel beside it (the shell's); a PDF
  // from the web has only references, in the reader's own panel.
  const docks = !!bridge().readerNotes && !!document && !(document.initial.web && "url" in document.initial.web);
  const showPanel = useCallback(
    (tab: "details" | "references") => {
      if (!docks) {
        if (tab === "references") reader.current?.togglePanel("references");
        return;
      }
      void bridge()
        .readerNotes?.(tab)
        .then((open) => setPanelTab(asPanelTab(open)))
        .catch((e) => {
          setNotice(String(e).replace(/^Error: (Error invoking remote method '[^']+': )?(Error: )?/, ""));
          setTimeout(() => setNotice(""), 4000);
        });
    },
    [docks],
  );
  // The status bar's switch between the two (when the shell has a status bar).
  const showPanelRef = useRef(showPanel);
  showPanelRef.current = showPanel;
  const referencesShown = docks ? panelTab === "references" : chrome?.activePanel === "references";
  const pageBookmarked = !!chrome?.bookmarks?.some((b) => b.page === page - 1);
  useEffect(() => {
    if (!document) return;
    bridge().setStatusItems?.([
      ...(docks ? [{ id: "details", label: "Details", icon: "panelRight", active: panelTab === "details", title: "Show or hide this source’s details and note" }] : []),
      { id: "references", label: "References", icon: "references", active: referencesShown, title: "Show or hide the references cited in this PDF" },
    ]);
  }, [document, docks, panelTab, referencesShown]);
  useEffect(
    () =>
      bridge().onStatusItem?.((id) => {
        if (id === "details" || id === "references") showPanelRef.current(id);
      }),
    [],
  );
  const navigate = async (direction: number) => {
    setNavigating(true);
    setNavigationError("");
    try {
      await bridge().readerResult?.(direction);
    } catch (e) {
      setNavigationError(String(e));
    } finally {
      setNavigating(false);
    }
  };
  const closeSearch = () => {
    readingRef.current?.setQuery("");
    reader.current?.closeSearch();
    setShowSearch(false);
    setQuery("");
  };
  // Reading mode: the PDF as reflowed text over the page view (ReadingMode.tsx).
  const readingRef = useRef<ReadingModeHandle>(null);
  const [reading, setReading] = useState<{ page: number; fraction: number } | null>(null);
  const [readingState, setReadingState] = useState<ReadingModeState>();
  const [typography, setTypography] = useTypography();
  const [popover, setPopover] = useState<{ kind: "type" | "contents"; anchor: HTMLElement }>();
  const inLibrary = !!bridge().invoke && !(document?.initial.web && "url" in document.initial.web);
  // Read Aloud (read-aloud.ts): the PDF's text, sentence by sentence, in both views.
  const readAloud = useReadAloud({
    workspaceId: inLibrary ? typedWorkspace(document?.initial.workspaceId) : undefined,
    reader: `pdf:${document?.initial.source.hash ?? ""}`,
    hash: document?.initial.source.hash,
    settings: readerSettings.readAloud,
    invoke: bridge().invoke ? <T,>(command: string, args?: unknown) => bridge().invoke!(command, args) as Promise<T> : undefined,
  });
  const enterReading = useCallback(() => {
    const state = latestState.current;
    setReading({ page: state?.pageIndex ?? 0, fraction: state?.pageOffsetFraction ?? 0 });
    setPopover(undefined);
  }, []);
  const exitReading = useCallback((place?: { page: number; top?: number; quote?: string } | null) => {
    const at: { page: number; top?: number; quote?: string } | null = place ?? readingRef.current?.place() ?? null;
    setReading(null);
    setReadingState(undefined);
    setPopover(undefined);
    if (!at) return;
    requestAnimationFrame(() => {
      if (at.quote) reader.current?.focusAnnotation(undefined, at.page, at.quote);
      else reader.current?.goTo(at.page, at.top ?? 0);
    });
  }, []);
  // The user switching views: remembered for PDFs (Settings › General › Reading).
  const toggleReading = useCallback(() => {
    void rememberReadingMode("pdf", !reading);
    if (reading) exitReading();
    else enterReading();
  }, [reading, enterReading, exitReading]);
  // A PDF opens in reading mode when that was the view last used (not at a search hit).
  const openedOnce = useRef(false);
  useEffect(() => {
    if (!document || !inLibrary || openedOnce.current) return;
    openedOnce.current = true;
    if (target || document.initial.searchTarget) return;
    void opensInReadingMode("pdf").then((on) => on && setTimeout(enterReading, 300));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [document, inLibrary]);
  // Shift-Cmd-R, as Safari's Reader.
  useEffect(() => {
    if (!inLibrary) return;
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey && event.shiftKey && !event.altKey && event.key.toLowerCase() === "r")) return;
      event.preventDefault();
      toggleReading();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [inLibrary, toggleReading]);
  const flash = useCallback((message: string) => {
    setNotice(message);
    setTimeout(() => setNotice(""), 5000);
  }, []);
  // Recognize Text (org.key.ocr, while it is on): a scanned PDF's recognised pages read in, and
  // the offer where its analysis found no text.
  const ocrSourceId = useCallback(async () => {
    const typed = typedWorkspace(document?.initial.workspaceId);
    if (!typed || !document) return undefined;
    const found = (await libraryAction("library.source.list", { workspaceId: typed, ids: [document.initial.source.hash], limit: 1, scope: "all" })) as unknown as { items: { id: string }[] };
    return found.items[0]?.id;
  }, [document]);
  const recognize = useRecognizeText({
    hash: inLibrary ? document?.initial.source.hash : undefined,
    workspaceId: typedWorkspace(document?.initial.workspaceId),
    sourceId: ocrSourceId,
    reload: (pages) => reader.current?.reloadText(pages),
    onNotice: (message) => {
      flash(message);
      refreshAnalysis();
    },
  });
  const readAloudFailed = (e: unknown) => flash(String(e).replace(/^Error: (Error invoking remote method '[^']+': )?(Error: )?/, ""));
  // From the top of the page in view; while reading, pause or carry on.
  const toggleReadAloud = () => {
    if (readAloud.live) return void readAloud.control("playPause").catch(readAloudFailed);
    const page = reading ? (readingState?.page ?? reading.page) : (latestState.current?.pageIndex ?? 0);
    void readAloud.start(page).catch(readAloudFailed);
  };
  const speaking = readAloud.sentence;
  const speakingMarks = useMemo(
    () => (speaking ? sentenceMarks(readAloud.item, speaking.start, speaking.end) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [speaking?.item, speaking?.start, speaking?.end, readAloud.item],
  );
  // The page view follows the reading to the next page; reading mode lights the sentence itself.
  const followedPage = useRef(-1);
  useEffect(() => {
    if (reading) {
      readingRef.current?.showSpeaking(speaking ? { item: speaking.item, start: speaking.start, end: speaking.end } : null);
      return;
    }
    const first = speakingMarks[0];
    if (!first) return void (followedPage.current = -1);
    if (first.page === followedPage.current) return;
    followedPage.current = first.page;
    if (latestState.current?.pageIndex !== first.page) reader.current?.goTo(first.page, Math.max(0, (first.rects[0]?.[1] ?? 0) / 65535 - 0.1));
  }, [reading, speaking, speakingMarks]);
  const surface = useRef<HTMLElement>(null);
  const chromeRef = useRef<HTMLDivElement>(null);
  const chromeHidden = useFloatingChrome(surface, chromeRef, showSearch || !!target || !!reading, !!document);
  useNavigation(surface, readerNavigation(() => surface.current?.querySelector<HTMLElement>("[data-reading-scroll], .pdfjs-scroll") ?? null, () => {
    setShowSearch(true); requestAnimationFrame(() => window.document.querySelector<HTMLInputElement>('[aria-label="Find in PDF"]')?.focus());
  }));
  useEffect(() => installVim(window.document, () => keyboard.vim, id => appBridge().runShellCommand?.(id)), [keyboard]);
  const pdfCommands = [
    { id: "pdf.find", title: "Find in PDF", category: "PDF", keys: { mac: ["Mod+f"], windows: ["Mod+f"], linux: ["Mod+f"] }, allowInInput: true, run: () => setShowSearch(true) },
    { id: "pdf.reading", title: "Reading mode", category: "PDF", keys: { mac: ["Mod+Shift+r"], windows: ["Mod+Shift+r"], linux: ["Mod+Shift+r"] }, enabled: () => inLibrary, run: toggleReading },
    { id: "pdf.zoom-in", title: "Zoom in", category: "PDF", keys: { mac: ["Mod+Plus", "Mod+="], windows: ["Mod+Plus", "Mod+="], linux: ["Mod+Plus", "Mod+="] }, run: () => reader.current?.zoomIn() },
    { id: "pdf.zoom-out", title: "Zoom out", category: "PDF", keys: { mac: ["Mod+-"], windows: ["Mod+-"], linux: ["Mod+-"] }, run: () => reader.current?.zoomOut() },
    { id: "pdf.actual-size", title: "Actual size", category: "PDF", keys: { mac: ["Mod+0"], windows: ["Mod+0"], linux: ["Mod+0"] }, run: () => reader.current?.actualSize() },
    { id: "pdf.fit", title: "Fit width", category: "PDF", run: () => reader.current?.fitWidth() },
    { id: "pdf.fit-page", title: "Fit page", category: "PDF", run: () => reader.current?.fitPage() },
    { id: "pdf.single-page", title: "Single page", category: "PDF", run: () => reader.current?.setSpread("single") },
    { id: "pdf.two-pages", title: "Two pages", category: "PDF", run: () => reader.current?.setSpread("two") },
    { id: "pdf.next-match", title: "Next match", category: "PDF", keys: { mac: ["Mod+g"], windows: ["Mod+g"], linux: ["Mod+g"] }, allowInInput: true, run: () => reading ? readingRef.current?.step(1) : reader.current?.nextSearchResult() },
    { id: "pdf.previous-match", title: "Previous match", category: "PDF", keys: { mac: ["Mod+Shift+g"], windows: ["Mod+Shift+g"], linux: ["Mod+Shift+g"] }, allowInInput: true, run: () => reading ? readingRef.current?.step(-1) : reader.current?.previousSearchResult() },
    { id: "pdf.details", title: "Details & notes", category: "PDF", run: () => showPanel("details") },
    { id: "pdf.references", title: "References", category: "PDF", run: () => showPanel("references") },
    { id: "pdf.bookmark", title: "Bookmark page", category: "PDF", enabled: () => inLibrary && !reading, run: () => reader.current?.toggleBookmark() },
    { id: "pdf.bookmarks", title: "Bookmarks", category: "PDF", enabled: () => inLibrary && !reading, run: () => reader.current?.togglePanel("bookmarks") },
    { id: "pdf.draw", title: "Draw on the page", category: "PDF", enabled: () => inLibrary && !reading, run: () => reader.current?.setDrawTool("ink") },
    { id: "pdf.markArea", title: "Mark an area", category: "PDF", enabled: () => inLibrary && !reading, run: () => reader.current?.setDrawTool("region") },
    { id: "pdf.recognizeText", title: "Recognize Text (OCR)", category: "PDF", enabled: () => recognize.available && !recognize.running, run: () => void recognize.run() },
    // Annotate › Read Aloud (menu places come with S9).
    { id: "pdf.readAloud", title: "Read aloud", category: "PDF", keys: { mac: ["Mod+Alt+R"], windows: ["Mod+Alt+R"], linux: ["Mod+Alt+R"] }, enabled: () => readAloud.available, run: toggleReadAloud },
    { id: "pdf.stopReadingAloud", title: "Stop reading aloud", category: "PDF", enabled: () => readAloud.open, run: () => void readAloud.close().catch(readAloudFailed) },
  ].map(spec => ({ ...spec, ownsDefaultKeys: true }));
  useCommands(pdfCommands);
  // Hover texts show each command's shortcut as the person has it, in the formatter's order.
  const tip = (title: string, id: string) => withShortcut(title, id, { keymap: keyboard.keymap, spec: pdfCommands.find(spec => spec.id === id) });
  useEffect(() => {
    const offKeys = installShortcuts(window.document, commandRegistry, { platform: currentPlatform(), keymap: () => keyboard.keymap, context: () => ({}), onError: error => flash(String(error)) });
    let queued = false;
    const publish = () => { if (queued) return; queued = true; queueMicrotask(() => { queued = false; appBridge().syncCommands?.(commandRegistry.metadata()); }); };
    publish(); const offRegistry = commandRegistry.subscribe(publish);
    const offMenu = bridge().on("registered-command", id => { if (typeof id === "string") void commandRegistry.execute(id).catch(error => flash(String(error))); });
    return () => { offKeys(); offRegistry(); offMenu(); };
  }, [keyboard, flash]);
  if (error)
    return (
      <main className="key-ui-root key-pdf-error">
        <h2>Key could not open this PDF</h2>
        <p>{plainError(error)}</p>
        <p>The file may be damaged, protected by a password, or no longer where Key expects it. Retry, or open the source’s page to find or attach the file again.</p>
        <button type="button" className="key-pdf-details" onClick={() => location.reload()}>
          Retry
        </button>
      </main>
    );
  if (!document)
    return (
      <main className="key-ui-root key-pdf-loading" role="status">
        Opening PDF…
      </main>
    );
  return (
    <main className="key-ui-root key-pdf-reader">
      <ShortcutHints keymap={keyboard.keymap} context={() => ({})} />
      {inLibrary && !reading && <FirstUseTip help="tip.reading-mode" anchor='.key-pdf-tool[aria-label="Reading mode"]' delay={4000} />}
      <section className="key-pdf-surface" ref={surface}>
        {/* One floating stack over the top of the page: the controls, Find, a search result. */}
        <div ref={chromeRef} className="key-pdf-chrome" data-hidden={chromeHidden || undefined}>
          <header className="key-pdf-toolbar" aria-label="PDF controls">
            <span className="key-pdf-page" aria-label={`Page ${reading ? (readingState?.page ?? reading.page) + 1 : page} of ${chrome?.pageCount || "…"}`}>
              {reading ? (readingState?.page ?? reading.page) + 1 : page}
              <span> / {chrome?.pageCount || "…"}</span>
            </span>
            <span className="key-pdf-toolbar-divider" aria-hidden="true" />
            {reading ? (
              <span className="key-pdf-seg">
                <button
                  className="key-pdf-tool"
                  aria-label="Text options"
                  title="Text size, font, line width and spacing"
                  aria-pressed={popover?.kind === "type"}
                  onClick={(event) => setPopover(popover?.kind === "type" ? undefined : { kind: "type", anchor: event.currentTarget })}
                >
                  <Icon name="typography" />
                </button>
                <button
                  className="key-pdf-tool key-pdf-tool-label"
                  aria-label="Contents"
                  title="Headings of this PDF"
                  aria-pressed={popover?.kind === "contents"}
                  disabled={!readingState?.ready}
                  onClick={(event) => setPopover(popover?.kind === "contents" ? undefined : { kind: "contents", anchor: event.currentTarget })}
                >
                  <Icon name="list" />
                  {readingState?.outline.length ? <span className="key-pdf-count">{readingState.outline.length}</span> : null}
                </button>
              </span>
            ) : (
            <span className="key-pdf-seg">
              <button className="key-pdf-tool" data-command-id="pdf.zoom-out" aria-label="Zoom out" title={tip("Zoom out", "pdf.zoom-out")} onClick={() => reader.current?.zoomOut()}>
                <Icon name="zoomOut" />
              </button>
              <button className="key-pdf-tool key-pdf-zoom" title={tip("Actual size", "pdf.actual-size")} onClick={() => reader.current?.actualSize()}>
                {Math.round((chrome?.zoom ?? 1) * 100)}%
              </button>
              <button className="key-pdf-tool" data-command-id="pdf.zoom-in" aria-label="Zoom in" title={tip("Zoom in", "pdf.zoom-in")} onClick={() => reader.current?.zoomIn()}>
                <Icon name="zoomIn" />
              </button>
              <button className="key-pdf-tool" aria-label="Fit width" title="Fit width" onClick={() => reader.current?.fitWidth()}>
                <Icon name="fitWidth" />
              </button>
            </span>
            )}
            <span className="key-pdf-toolbar-divider" aria-hidden="true" />
            <span className="key-pdf-seg">
              {inLibrary && (
                <button
                  className="key-pdf-tool"
                  aria-label="Reading mode"
                  title={tip(reading ? "Back to the page view" : "Reading mode: the text, reflowed", "pdf.reading")}
                  aria-pressed={!!reading}
                  onClick={toggleReading}
                >
                  <Icon name="readingMode" />
                </button>
              )}
              {readAloud.available && (
                <button
                  className="key-pdf-tool"
                  data-command-id="pdf.readAloud"
                  aria-label="Read aloud"
                  aria-pressed={readAloud.live}
                  title={tip(readAloud.live ? "Pause or carry on reading aloud" : "Read aloud from this page", "pdf.readAloud")}
                  onClick={toggleReadAloud}
                >
                  <Icon name="readAloud" />
                </button>
              )}
              <button
                className="key-pdf-tool"
                aria-label="Find"
                title={tip("Find in this PDF", "pdf.find")}
                aria-pressed={showSearch}
                onClick={() => {
                  setShowSearch(!showSearch);
                  if (showSearch) closeSearch();
                }}
              >
                <Icon name="search" />
              </button>
              <button
                className="key-pdf-tool key-pdf-tool-label"
                aria-label="References"
                title="References cited in this PDF"
                aria-pressed={referencesShown}
                onClick={() => showPanel("references")}
              >
                <Icon name="references" />
                {chrome?.referenceCount ? <span className="key-pdf-count">{chrome.referenceCount}</span> : null}
              </button>
              {inLibrary && !reading && (
                <button
                  className="key-pdf-tool"
                  data-command-id="pdf.bookmarks"
                  aria-label="Bookmarks"
                  aria-pressed={chrome?.activePanel === "bookmarks"}
                  title={pageBookmarked ? `Bookmarks (page ${page} is bookmarked)` : "Bookmarks"}
                  onClick={() => reader.current?.togglePanel("bookmarks")}
                >
                  <Icon name="bookmark" filled={pageBookmarked} />
                </button>
              )}
              {inLibrary && !reading && (
                <>
                  <button
                    className="key-pdf-tool"
                    data-command-id="pdf.draw"
                    aria-label="Draw"
                    aria-pressed={chrome?.drawTool === "ink"}
                    title="Draw on the page (Esc to stop)"
                    onClick={() => reader.current?.setDrawTool("ink")}
                  >
                    <Icon name="draw" filled={chrome?.drawTool === "ink"} />
                  </button>
                  <button
                    className="key-pdf-tool"
                    data-command-id="pdf.markArea"
                    aria-label="Mark an area"
                    aria-pressed={chrome?.drawTool === "region"}
                    title="Mark an area of the page, such as a figure (Esc to stop)"
                    onClick={() => reader.current?.setDrawTool("region")}
                  >
                    <Icon name="area" filled={chrome?.drawTool === "region"} />
                  </button>
                </>
              )}
              {docks && (
                <button
                  className="key-pdf-tool"
                  data-command-id="pdf.details" aria-label="Details & notes"
                  aria-pressed={panelTab === "details"}
                  title="Show or hide this source’s details and note beside the PDF"
                  onClick={() => showPanel("details")}
                >
                  <Icon name="panelRight" filled={panelTab === "details"} />
                </button>
              )}
              {docks && <ReadButton hash={document.initial.source.hash} workspaceId={document.initial.workspaceId} />}
            </span>
          </header>
          {showSearch && (
            <form
              className="key-pdf-find"
              onSubmit={(event) => {
                event.preventDefault();
                if (reading) readingRef.current?.step(1);
                else reader.current?.nextSearchResult();
              }}
            >
              <Icon name="search" className="key-pdf-find-icon" />
              <input
                autoFocus
                spellCheck={false}
                aria-label="Find in PDF"
                placeholder="Find in this PDF"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  if (reading) readingRef.current?.setQuery(event.target.value);
                  else reader.current?.setSearchQuery(event.target.value);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    closeSearch();
                  }
                }}
              />
              <span role="status">
                {reading
                  ? query
                    ? `${readingState?.searchCount ? readingState.searchIndex + 1 : 0} of ${readingState?.searchCount ?? 0}`
                    : ""
                  : chrome?.searching
                    ? "Searching…"
                    : query
                      ? `${chrome?.searchCount ? chrome.activeSearchIndex + 1 : 0} of ${chrome?.searchCount ?? 0}`
                      : ""}
              </span>
              <button type="button" className="key-pdf-tool" aria-label="Previous match" title={tip("Previous match", "pdf.previous-match")} onClick={() => (reading ? readingRef.current?.step(-1) : reader.current?.previousSearchResult())}>
                <Icon name="arrowUp" />
              </button>
              <button type="submit" className="key-pdf-tool" aria-label="Next match" title={tip("Next match", "pdf.next-match")}>
                <Icon name="arrowDown" />
              </button>
              <button type="button" className="key-pdf-tool" aria-label="Close find" title="Close" onClick={closeSearch}>
                <Icon name="close" />
              </button>
            </form>
          )}
          {target && (
            <div className="key-pdf-result" role="toolbar" aria-label="Search result">
              {bridge().readerBack && (
                <button className="key-pdf-result-back" onClick={() => bridge().readerBack?.()} title="Back to the search results">
                  <Icon name="arrowLeft" />
                  <span>Back to search</span>
                </button>
              )}
              <span className="key-pdf-result-label" title={navigation.query}>
                {navigation.query ? <strong>“{navigation.query}”</strong> : <strong>Search passage</strong>}
                <span>p. {target.page + 1}</span>
              </span>
              {navigation.total > 0 && (
                <span className="key-pdf-result-steps">
                  <button aria-label="Previous result" title="Previous result" disabled={navigating || navigation.index <= 0} onClick={() => void navigate(-1)}>
                    <Icon name="arrowUp" />
                  </button>
                  <span className="key-pdf-result-count">
                    {navigation.index + 1} / {navigation.total}
                  </span>
                  <button
                    aria-label="Next result"
                    title="Next result"
                    disabled={navigating || navigation.index >= navigation.total - 1}
                    onClick={() => void navigate(1)}
                  >
                    <Icon name="arrowDown" />
                  </button>
                </span>
              )}
              {navigationError && <span role="alert" className="key-pdf-result-error">{navigationError}</span>}
              <button
                className="key-pdf-result-close"
                aria-label="Close search result"
                title="Close: keep the document, drop the highlight"
                onClick={() => {
                  setTarget(undefined);
                  reader.current?.closeSearch();
                  void bridge().readerDismiss?.();
                }}
              >
                <Icon name="close" />
              </button>
            </div>
          )}
        </div>
        <WebPdfControlSlot info={document.initial.web} />
        {(report?.indexStatus === "no_text" || recognize.running) && <RecognizeOffer recognize={recognize} />}
        {readAloud.open && readAloud.status && (
          <ReadAloudBar status={readAloud.status} onControl={(action, rate) => void readAloud.control(action, rate).catch(readAloudFailed)} onClose={() => void readAloud.close().catch(readAloudFailed)} />
        )}
        {notice && (
          <div className="key-pdf-notice" role="alert">
            {notice}
          </div>
        )}
        {toast && (
          <div className="key-pdf-toast" role="status">
            <Icon name="check" />
            {toast}
          </div>
        )}
        <PdfJsBenchmarkApp
          ref={reader}
          embedded
          topInset={CHROME_INSET}
          initialFile={document.file}
          paneTitle={document.initial.source.title}
          initialViewState={document.initial.viewState}
          searchTarget={target}
          onViewStateChange={viewChanged}
          onChromeStateChange={setChrome}
          renderRail={renderRail}
          initialFit={readerSettings.fit}
          workspaceId={document.initial.workspaceId}
          outlineStore={outlineStore}
          hoverCards={readerSettings.citationHover}
          linkMarks={readerSettings.linkHighlights}
          marks={speakingMarks.length ? speakingMarks : undefined}
          onRequestControlMode={(mode) => {
            setShowSearch(mode === "search");
          }}
          references={
            report?.references.length || ["done", "none", "failed"].includes(report?.analysis?.referencesStatus ?? "")
              ? report!.references
                  .filter((r) => r.number != null && r.page != null)
                  .map((r) => ({
                    number: r.number!,
                    page: r.page!,
                    xFraction: r.rects?.[0] ? r.rects[0][0] / 65535 : undefined,
                    yFraction: r.rects?.[0] ? r.rects[0][1] / 65535 : undefined,
                    text: r.text,
                  }))
              : undefined
          }
          referencesHeader={bridge().readerAnalysis ? <AnalysisStatus report={report} onRerun={rerun} /> : undefined}
          referenceAside={(reference) => (
            <ReferenceAside
              known={report?.references.find((r) => r.number === reference.number)}
              works={libraryWorks}
              onOpen={(id) => void bridge().readerOpenSource?.(id, citedWhere())}
            />
          )}
          libraryWorks={libraryWorks}
          highlightUsage={usage}
          onIdea={ideas.onIdea}
          promotedText={ideas.promotedText}
          referenceInLibrary={(number) => {
            const id = report?.references.find((r) => r.number === number)?.matchedSourceId;
            return id && bridge().readerOpenSource ? () => void bridge().readerOpenSource?.(id, citedWhere()) : null;
          }}
          onCite={bridge().invoke ? (passage) => void cite(passage) : undefined}
          onAddToNote={
            bridge().readerAddToNote
              ? (passage) =>
                  void bridge()
                    .readerAddToNote?.(passage)
                    .then(() => setPanelTab("details"))
                    .catch((e) => {
                      setNotice(String(e).replace(/^Error: (Error invoking remote method '[^']+': )?(Error: )?/, ""));
                      setTimeout(() => setNotice(""), 4000);
                    })
              : undefined
          }
        />
        {reading && document && (
          <ReadingMode
            ref={readingRef}
            title={document.initial.source.title}
            workspaceId={document.initial.workspaceId}
            hash={document.initial.source.hash}
            reader={reader}
            start={reading}
            typography={typography}
            invoke={(command, args) => bridge().invoke!(command, args)}
            analyse={bridge().readerReanalyze ? () => bridge().readerReanalyze!().then(refreshAnalysis) : undefined}
            onExit={exitReading}
            onState={setReadingState}
            onNotice={flash}
            onCite={(passage) => void cite(passage)}
            onIdea={ideas.onIdea}
            promotedText={ideas.promotedText}
            onAddToNote={
              bridge().readerAddToNote
                ? (passage) =>
                    void bridge()
                      .readerAddToNote?.(passage)
                      .then(() => setPanelTab("details"))
                      .catch((e) => flash(String(e).replace(/^Error: (Error invoking remote method '[^']+': )?(Error: )?/, "")))
                : undefined
            }
          />
        )}
        {ideas.menu}
        {reading && popover?.kind === "type" && (
          <TypographyPopover anchor={popover.anchor} value={typography} onChange={setTypography} onClose={() => setPopover(undefined)} />
        )}
        {reading && popover?.kind === "contents" && (
          <ContentsPopover anchor={popover.anchor} entries={readingState?.outline ?? []} onPick={(item) => readingRef.current?.scrollToItem(item)} onClose={() => setPopover(undefined)} />
        )}
      </section>
    </main>
  );
}

/** A PDF opened from the web: where it came from and Add to library (org.key.web), while web is on. */
function WebPdfControlSlot({ info }: { info?: WebPdfInfo }) {
  const WebPdfControl = useSeam<WebReaderSeam>("org.key.web.reader")?.WebPdfControl;
  return WebPdfControl ? <WebPdfControl info={info} /> : null;
}

/** S10: a cited work opens beside the reader; ⌥-click opens it in a tab. */
function citedWhere(): "tab" | "split" {
  return (globalThis.window?.event as MouseEvent | KeyboardEvent | undefined)?.altKey ? "tab" : "split";
}
