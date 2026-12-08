import { annotationPage, type Annotation } from "../../../apps/key-office/apps/key/src/renderer/annotations/annotation";
import { CollectionPicker } from "./collection-picker";
import { Popover } from "../../../apps/key-office/apps/key/src/renderer/shell-kit";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { sourceKindIcon, sourceTypeIcon } from "./type-icons";
import { libraryAction, patchSource } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
// A source as one document, like a Notion page: its title and authors, a compact grid of
// bibliographic fields and the user's own properties, the abstract, then the note itself,
// followed by the PDF's highlights (each quotable into the note) and any further notes.
// Opened beside the PDF reader for sources that have one, and as the library's details
// panel (`variant="side"`), so a source looks the same wherever it is shown.
import type { MediaSources } from "../../org.key.media/ui/api";
import type { EpubReaderSeam } from "../../org.key.epub/ui/api";
import { kernelPlugins } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { openFile as openFileInKey } from "../../../apps/key-office/apps/key/src/renderer/open-file";
import { AnnotationText } from "../../../apps/key-office/apps/key/src/renderer/annotation-text";
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useCitationsCopy } from "../../../apps/key-office/apps/key/src/renderer/contributions/citations";
import type { CitationKeysSeam } from "../../org.key.citations/ui/citation-keys";
import { Icon, type IconName } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { ContainerIcon, SourceIcon, iconUrl, venueIcon } from "../../../apps/key-office/apps/key/src/renderer/source-icon";
import { ProgressRing } from "../../../apps/key-office/apps/key/src/renderer/progress-ring";
import { useSourceProgress } from "../../../apps/key-office/apps/key/src/renderer/contributions/search";
import { ItemPage } from "./ItemPage";
import { ITEM_TYPES, OA_LABEL, bridge as libraryBridge, fetchedAgo, formatBytes, itemTypeLabel, shortCreators, type Collection, type Facet, type Invoke, type Note, type Source, type SourceGraph } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { libraryChanged, onLibraryChanged } from "../../../apps/key-office/apps/key/src/renderer/library-nav";
import { FilterButton, FilterLink, FilterLinks, fieldFilter, showInLibrary, sourceFilter } from "./filter-links";
import { EntityLink } from "./entity-ui";
import { PaperRelations } from "./RelationMap";
import { WorkReferences } from "./work-references";
import { useNotesEditing } from "../../../apps/key-office/apps/key/src/renderer/note-editing";
import { noteSources } from "../../../apps/key-office/apps/key/src/renderer/note-sources";
import LinkedFrom from "../../../apps/key-office/apps/key/src/renderer/LinkedFrom";
import { RelatedSources } from "./related-sources";
import type { ReadingUi } from "../../org.key.reading/ui/api";
import { Passthrough, useSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { FeedsFollow } from "../../org.key.feeds/ui/api";
import type { MetadataLookups } from "../../org.key.metadata/ui/api";
import { setItemDrag } from "./item-links";
import { itemAttrs } from "../../../apps/key-office/apps/key/src/renderer/item-ui";
import { readAppearance } from "../../../apps/key-office/apps/key/src/renderer/page-appearance";
import type { WebReaderSeam } from "../../org.key.web/ui/api";
import { FullTextList, KeptPageOffer, ReviewLinks, useFullTexts } from "./source-full-texts";
import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { pdfFinder, useAccessBrowser, useFindPdfRun, usePdfFinder } from "../../../apps/key-office/apps/key/src/renderer/pdf-finder";
import type { FindPdfResult } from "../../org.key.pdf/ui/api";
import { PropertySheet, usePropertyDefinitions, type PropertySheetState } from "../../../apps/key-office/apps/key/src/renderer/PropertySheets";
import { ZoteroMark, ZoteroSourceLine, isZoteroCollection, isZoteroSource, useZoteroMarks, useZoteroSync } from "./zotero-marks";
import type { FillUi } from "../../org.key.fill/ui/api";
import { AutoText, Creators, DEFAULT_FIELDS, FIELDS, FieldRow, MORE_FIELDS, TagEditor, TypedProperties, fieldSpec, indexLabel, type FieldSpec } from "./SourceInspector";
import MetadataUpdateSheet from "./MetadataUpdateSheet";
import { ConflictsLine, RetractionNotice, VersionsLine } from "./source-notices";
import { Explain, FirstUseTip } from "../../../apps/key-office/apps/key/src/renderer/explain";
import { ProgressBar, ProgressStages, StarMark } from "../../../apps/key-office/apps/key/src/renderer/motion";
import { SourceHistory } from "./source-history";

/** A source's highlight: org.key.annotations' `Annotation`. */
type Highlight = Annotation;
const bridge = () =>
  (window as unknown as {
    key: { on(event: string, cb: (value: unknown) => void): () => void; tabAction(action: string, payload?: unknown): Promise<unknown> };
  }).key;
const highlightPage = (h: Highlight) => annotationPage(h);
const quoteBlock = (text: string, sourceId: string, page?: number, color?: string) => {
  const body = text.replace(/\r\n?/g, "\n").replace(/[ \t]*\n[ \t]*/g, " ").trim();
  const longest = Math.max(2, ...[...body.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = "`".repeat(longest + 1);
  const attrs = [`source="${sourceId}"`, page === undefined ? "" : `page="${page}"`, color ? `color="${color}"` : ""].filter(Boolean).join(" ");
  return `${fence}quote ${attrs}\n${body}\n${fence}`;
};

/** What the library's details panel adds around the page. */
export interface SourceSide {
  onClose: () => void;
  onOpenPage: (source: Source) => void;
  onChanged: (source: Source) => void;
  onAgentFill: (propertyName?: string) => void;
  /** Live stage while this source is being read or indexed. */
  progress?: { fraction: number; label: string };
}

/** The page shown as a reader's details-and-notes panel, in the reader's tab. */
/** Shown as the details beside a PDF; the panel around it (ReaderPanel) has its own actions. */
export interface DockedPanel {
  /** Moves the page into a tab of its own. */
  onPopOut?: () => void;
  onClose?: () => void;
}

/** A file Key keeps in the workspace under its content hash. */
const MANAGED_FILE = /\/\.key\/files\/[0-9a-f]{64}\./;

/** In place of an image's or video's reader while Media is off: the source stays, as a plain
 *  source; "Open with Media" turns Media on and the reader comes back with its annotations. */
export function MediaOff({ kind }: { kind: string }) {
  const [error, setError] = useState("");
  const turnOn = () => {
    setError("");
    kernelPlugins.setEnabled({ pluginId: "org.key.media", enabled: true }).catch((e: unknown) => setError(String(e instanceof Error ? e.message : e)));
  };
  return (
    <div className="kx-empty-state kx-plugin-off" data-plugin-off="org.key.media" role="status">
      <span className="kx-empty-state-icon" aria-hidden="true">
        <Icon name={kind === "video" ? "video" : "image"} size={22} />
      </span>
      <h2>Media is turned off</h2>
      <p>This {kind === "video" ? "video" : "image"} stays in your library with its annotations and transcript.</p>
      <div className="kx-empty-state-actions">
        <button type="button" className="kx-button-primary" onClick={turnOn}>
          Open with Media
        </button>
      </div>
      {error && <p className="kx-inline-error" role="alert">{error}</p>}
    </div>
  );
}

/** Page widths (px) at which a source in its own tab puts its note beside a details column,
 *  and at which it goes back to one column. */
const SPLIT_ON = 1000;
const SPLIT_OFF = 960;

export default function SourcePage({ invoke, workspaceId, sourceId, viewId, side, docked }: { invoke: Invoke; workspaceId: string; sourceId: string; viewId?: string; side?: SourceSide; docked?: DockedPanel }) {
  // An image's or video's reader is Media's (org.key.media.sources); while it is off the page
  // shows the source plainly with "Open with Media".
  const media = useSeam<MediaSources>("org.key.media.sources");
  const feeds = useSeam<FeedsFollow>("org.key.feeds.follow");
  // Lookups are org.key.metadata's: while it is off the page shows what was found, asks nothing.
  const lookups = useSeam<MetadataLookups>("org.key.metadata.lookups");
  const [source, setSource] = useState<Source>();
  const [notes, setNotes] = useState<Note[]>([]);
  const [highlights, setHighlights] = useState<Highlight[]>([]);
  // Indexing and reference analysis as they run (stage, pages, counts), for the file card.
  const live = useSourceProgress(invoke, workspaceId, sourceId, source?.kind, source?.indexStatus);
  // In the library's side panel a clicked value filters the library; on its own page it opens the library filtered.
  const libraryFilter = useContext(FilterLinks);
  const filterBy = libraryFilter ?? ((filter: Parameters<typeof showInLibrary>[1]) => showInLibrary(workspaceId, filter));
  const [collections, setCollections] = useState<Collection[]>([]);
  const [addTo, setAddTo] = useState<HTMLElement | null>(null);
  const [tagSuggestions, setTagSuggestions] = useState<Facet[]>([]);
  /** The item types whose fields this workspace reordered (library.itemType.list). */
  const [typeFields, setTypeFields] = useState<Record<string, FieldSpec[]>>({});
  useEffect(() => {
    void libraryAction("library.itemType.list", { workspaceId })
      .then((table) =>
        setTypeFields(Object.fromEntries(table.types.filter((t) => t.ordered).map((t) => [t.id, t.fields.map(fieldSpec)]))),
      )
      .catch(() => undefined);
  }, [workspaceId]);
  const [moreFields, setMoreFields] = useState(false);
  // Filled cells' marks, while org.key.fill is on.
  const FillCellsProvider = useSeam<FillUi>("org.key.fill.ui")?.CellsProvider ?? Passthrough;
  const CitationKeyRow = useSeam<CitationKeysSeam>("org.key.citations.keys")?.CitationKeyRow;
  // Copying references and in-text citations is org.key.citations' (gone while it is off).
  const cite = useCitationsCopy();
  // A saved web page's reader and keeping a reference's page (org.key.web): while web is off a
  // saved page is a plain source, opened as its file.
  const webReader = useSeam<WebReaderSeam>("org.key.web.reader");
  // An EPUB book's reader (org.key.epub): while it is off a book is a plain source.
  const epubReader = useSeam<EpubReaderSeam>("org.key.epub.reader");
  const [updating, setUpdating] = useState<false | "lookup" | "conflicts">(false);
  // The History section (source-history.tsx), folded until opened.
  const [historyOpen, setHistoryOpen] = useState(false);
  const [abstractOpen, setAbstractOpen] = useState(false);
  /** People, journal, topics, citations: the metadata graph around the source. */
  const [graph, setGraph] = useState<SourceGraph>();
  // The reading list's status and summary (org.key.reading; none while it is off).
  const reading = useSeam<ReadingUi>("org.key.reading.status");
  const [sheet, setSheet] = useState<PropertySheetState>();
  const [copied, setCopied] = useState("");
  const [error, setError] = useState("");
  const { definitions, reload: reloadDefinitions } = usePropertyDefinitions(invoke, workspaceId);
  const zotero = useZoteroSync(invoke, workspaceId);
  // The Zotero row shows while org.key.zotero is on.
  const zoteroMarks = useZoteroMarks();
  const sources = useMemo(() => noteSources(invoke, workspaceId), [invoke, workspaceId]);
  // The source's notes are org.key.notes's: its editor through its seam, hidden while it is off.
  const notesEditing = useNotesEditing();
  // The page's own note is the source's first note; it is created on the first keystroke.
  const page = notes[0];
  const pageId = useRef<string | undefined>(undefined);
  const pageBody = useRef("");
  const lastSent = useRef<string | undefined>(undefined);
  const pending = useRef(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  // Narrow layout beside a PDF, from the measured width (see reference-library.css).
  const pageRef = useRef<HTMLElement>(null);
  const [width, setWidth] = useState<"wide" | "narrow" | "tight">("wide");
  const [splitRoom, setSplitRoom] = useState(false);
  // Only a source in its own tab splits; beside a reader or in a panel it stays one column.
  const split = splitRoom && !side && !docked;
  useEffect(() => {
    const el = pageRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      const w = entry.contentRect.width;
      setWidth(w < 420 ? "tight" : w < 640 ? "narrow" : "wide");
      // Room for the note beside the details column. It turns on and off at different
      // widths, so a scrollbar appearing as the layout changes cannot flip it back.
      setSplitRoom((on) => (on ? w >= SPLIT_OFF : w >= SPLIT_ON));
    });
    observer.observe(el);
    return () => observer.disconnect();
  });

  const loadSource = useCallback(
    () =>
      libraryAction("library.source.get", { id: sourceId, workspaceId })
        .then((s) => (s ? setSource(s) : setError("This source no longer exists.")))
        .catch((e) => setError(String(e))),
    [invoke, workspaceId, sourceId],
  );
  // Indexing moved on since the source was loaded (the file card's line would go stale).
  useEffect(() => {
    if (live.indexStatus && source && live.indexStatus !== source.indexStatus) void loadSource();
  }, [live.indexStatus, source?.indexStatus]); // eslint-disable-line react-hooks/exhaustive-deps
  const loadNotes = useCallback(
    () =>
      libraryAction("note.list", { sourceId, workspaceId })
        .then((list) => {
          pageId.current ??= list[0]?.id;
          const ours = !!list[0] && (pending.current > 0 || list[0].body === lastSent.current);
          if (ours) {
            // Our own save coming back: keep what the editor shows, it may already be newer.
            setNotes((previous) => (previous[0]?.id === list[0].id ? [previous[0], ...list.slice(1)] : list));
          } else {
            // Another view (the details panel, another window) changed it.
            pageBody.current = list[0]?.body ?? "";
            setNotes(list);
          }
        })
        .catch(() => {}),
    [invoke, workspaceId, sourceId],
  );
  const loadGraph = useCallback(
    () =>
      libraryAction("library.source.graph", { id: sourceId, workspaceId })
        .then(setGraph)
        .catch(() => {}),
    [invoke, workspaceId, sourceId],
  );
  // A file Key keeps under its content hash shows the name the workspace's file naming rule
  // gives it (the one dragging it out or mirroring it uses).
  const [readableName, setReadableName] = useState<string>();
  const storedPath = source?.filePath;
  useEffect(() => {
    setReadableName(undefined);
    if (!storedPath || !MANAGED_FILE.test(storedPath)) return;
    let live = true;
    void libraryAction("library.fileNames.readableNames", { workspaceId, ids: [sourceId] })
      .then((names) => live && setReadableName(names[sourceId] || undefined))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [invoke, workspaceId, sourceId, storedPath, source?.title, source?.year]);
  const loadHighlights = useCallback(
    () =>
      (libraryAction("annotation.highlight.list", { workspaceId, hash: sourceId }) as unknown as Promise<Highlight[]>)
        .then((list) => setHighlights(list.filter((h) => h.anchor?.kind !== "time" && h.anchor?.kind !== "region" && (h.text?.trim() || h.comment?.trim()))))
        .catch(() => setHighlights([])),
    [invoke, workspaceId, sourceId],
  );
  useEffect(() => {
    void loadSource();
    void loadGraph();
    // Cached counts (citations, FWCI) are fetched again when old; the host decides.
    void lookups?.action("metadata.metrics.get", { id: sourceId, workspaceId })
      .then((s) => {
        if (!s) return;
        setSource(s);
        // Fetched in the background: read the new counts once they are in.
        if (s.refreshing) setTimeout(() => void loadSource(), 2500);
      })
      .catch(() => {});
    void loadHighlights();
    void libraryAction("library.collection.list", { workspaceId }).then(setCollections).catch(() => {});
    void libraryAction("library.source.facets", { workspaceId }).then((f) => setTagSuggestions(f.tags)).catch(() => {});
  }, [invoke, workspaceId, sourceId, loadSource, loadGraph, loadHighlights, lookups]);
  // While OpenAlex is being asked, the page follows the lookup.
  const looking = source?.enrichStatus === "requested" || source?.enrichStatus === "pending";
  useEffect(() => {
    if (!looking) return;
    const timer = setInterval(() => {
      void loadSource();
      void loadGraph();
    }, 1500);
    return () => clearInterval(timer);
  }, [looking, loadSource, loadGraph]);
  useEffect(() => {
    const offs = [
      bridge().on("library-changed", () => {
        void loadSource();
        void loadGraph();
      }),
      // Edited elsewhere (the library's inspector, another window, a background lookup): a
      // docked details panel beside a reader shows the new details without reopening.
      bridge().on("library-sources-changed", (p) => {
        if ((p as { workspaceId?: string })?.workspaceId !== workspaceId) return;
        void loadSource();
        void loadGraph();
      }),
      onLibraryChanged(() => void loadSource()),
      bridge().on("note-changed", (p) => (p as { sourceId?: string })?.sourceId === sourceId && void loadNotes()),
      bridge().on("annotations-changed", () => void loadHighlights()),
    ];
    return () => offs.forEach((off) => off());
  }, [sourceId, workspaceId, loadSource, loadGraph, loadNotes, loadHighlights]);
  // Notes turned back on in Settings › Plugins: the source's notes come back.
  const notesWere = useRef(!!notesEditing);
  useEffect(() => {
    if (notesEditing && !notesWere.current) void loadNotes();
    notesWere.current = !!notesEditing;
  }, [notesEditing, loadNotes]);
  // The tab follows the title.
  useEffect(() => {
    if (source && viewId) void shellUi.title(viewId, source.title || "Untitled", source.siteIcon ? iconUrl(source.siteIcon, 16) : undefined);
  }, [source?.title, source?.siteIcon?.hash, viewId]);

  const save = async (patch: Record<string, unknown>) => {
    setError("");
    try {
      const next = await patchSource(workspaceId, sourceId, patch);
      setSource(next);
      side?.onChanged(next);
      libraryChanged();
    } catch (e) {
      setError(String(e));
    }
  };
  /** Saves the page note (creating it if needed); saves run one at a time, newest text wins. */
  const savePage = (body: string) => {
    pageBody.current = body;
    pending.current += 1;
    const run = queue.current
      .then(async () => {
        lastSent.current = pageBody.current;
        const saved = await libraryAction("note.save", { id: pageId.current ?? null, sourceId, title: "", body: pageBody.current, workspaceId });
        if (!pageId.current) {
          pageId.current = saved.id;
          setNotes((list) => (list.length ? list : [saved]));
        }
      })
      .finally(() => (pending.current -= 1));
    queue.current = run.catch(() => {});
    return run;
  };
  /** Appends Markdown to the page note and scrolls to it, briefly flashing it. */
  const jump = useRef(false);
  const append = useCallback((markdown: string) => {
    const next = pageBody.current.trim() ? `${pageBody.current.trimEnd()}\n\n${markdown}\n` : `${markdown}\n`;
    jump.current = true;
    setNotes((list) => (list.length ? [{ ...list[0], body: next }, ...list.slice(1)] : [{ id: "", sourceId, title: "", body: next, createdAt: 0, updatedAt: 0 }]));
    void savePage(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceId]);
  const quote = (h: Highlight) => append(quoteBlock(h.text?.trim() || h.comment?.trim() || "", sourceId, highlightPage(h), h.color));
  useEffect(() => {
    if (!jump.current) return;
    jump.current = false;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const quotes = pageRef.current?.querySelectorAll<HTMLElement>(".kx-page-note .ne-squote");
        const target = quotes?.[quotes.length - 1] ?? pageRef.current?.querySelector<HTMLElement>(".kx-page-note .ProseMirror > :last-child");
        if (!target) return;
        target.scrollIntoView({ behavior: "smooth", block: "center" });
        target.classList.add("kx-flash");
        setTimeout(() => target.classList.remove("kx-flash"), 1800);
      }),
    );
  }, [notes]);
  // Passages sent from the PDF ("Add to note") wait in the main process until the page,
  // once its note has loaded, takes and appends them.
  const notesLoaded = useRef(false);
  const takeAppends = useCallback(async () => {
    if (!notesLoaded.current) return;
    const queued = await shellUi.takeNoteAppends(sourceId);
    for (const p of queued ?? []) append(quoteBlock(p.text, sourceId, p.page, p.color));
  }, [sourceId, append]);
  useEffect(() => {
    notesLoaded.current = false;
    void loadNotes().then(() => {
      notesLoaded.current = true;
      void takeAppends();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceId]);
  useEffect(
    () =>
      bridge().on("note-append", (p) => {
        if ((p as { sourceId?: string })?.sourceId === sourceId) void takeAppends();
      }),
    [sourceId, takeAppends],
  );
  const openNote = (note: Note) =>
    void shellUi.openContent({ section: "note", workspaceId, noteId: note.id, title: note.title });
  const newNote = async () => {
    const saved = await libraryAction("note.save", { id: null, sourceId, title: "", body: "", workspaceId });
    setNotes((list) => [...list, saved]);
  };
  const deleteNote = async (note: Note) => {
    if (note.body.trim() && !window.confirm("Delete this note?")) return;
    await libraryAction("note.delete", { id: note.id, workspaceId });
    setNotes((list) => list.filter((n) => n.id !== note.id));
  };
  // Find PDF (find-pdf.ts): the host's open-access chain, else the publisher's page in the
  // in-app browser, where a PDF opened is attached to this source.
  const [finding, setFinding] = useState<"" | "busy" | string>("");
  // Where the search is (main's find-pdf-stage); a new search starts at the first stage.
  const [findStage, setFindStage] = useState("openAccess");
  // Find PDF ended on the publisher's page with no browser connected: the extension is offered.
  const [offerExtension, setOfferExtension] = useState(false);
  // The publisher's page the search ended on: opened when the person asks, not by itself.
  const [landingPage, setLandingPage] = useState("");
  // Find PDF is org.key.pdf's: while it is off the page offers none.
  const finder = usePdfFinder();
  const accessBrowser = useAccessBrowser(workspaceId);
  // A run over many sources is at this one now: its bar shows the search like its own.
  const inRun = useFindPdfRun()?.current === sourceId;
  // The reader asked to open this source and Key is looking for its PDF (main: key:reader-open-source):
  // the card says so from the moment the page opens, and takes the outcome when it comes.
  useEffect(() => {
    let live = true;
    const asked = (window as unknown as { key?: { findPdfState?(workspaceId: string, sourceId: string): Promise<{ busy: boolean }> } }).key?.findPdfState?.(workspaceId, sourceId);
    void asked?.then((state) => live && state?.busy && setFinding("busy")).catch(() => undefined);
    const off = bridge().on("find-pdf-state", (value) => {
      const state = value as { workspaceId: string; sourceId: string; busy: boolean; result?: FindPdfResult; opened?: boolean };
      if (state.workspaceId !== workspaceId || state.sourceId !== sourceId) return;
      if (state.busy) return setFinding("busy");
      const result = state.result;
      if (result?.source) setSource(result.source);
      const find = pdfFinder();
      if (!find) return setFinding("");
      setFinding(!result || result.status === "attached" ? "" : find.findPdfMessage(result));
      // The PDF is here; that the browser also saved a copy to Downloads is worth a notice.
      if (result?.status === "attached" && result.alsoInDownloads) toast(find.findPdfMessage(result));
      setOfferExtension(find.needsExtension(result));
      setLandingPage(result?.status === "browser" && result.url ? result.url : "");
      if (result && result.status !== "attached" && result.status !== "hasFile") setPdfMissing(true);
    });
    const offStage = bridge().on("find-pdf-stage", (value) => {
      const at = value as { workspaceId: string; sourceId: string; stage: string };
      if (at.workspaceId === workspaceId && at.sourceId === sourceId) setFindStage(at.stage);
    });
    return () => {
      live = false;
      off();
      offStage();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, sourceId]);
  /** Images and videos are their own full text: no PDF is looked for, offered or kept for them. */
  const mediaKind = source?.kind === "image" || source?.kind === "video";
  const canFindPdf = !mediaKind && !!finder && !!(source?.doi || source?.url || source?.arxivId || source?.pmcid || source?.oaUrl);
  const findPdf = async () => {
    const find = pdfFinder();
    if (!find) return;
    setError("");
    setFindStage("openAccess");
    setFinding("busy");
    setOfferExtension(false);
    setLandingPage("");
    try {
      const result = await find.findPdf(invoke, workspaceId, source!, { quiet: true });
      setOfferExtension(find.needsExtension(result));
      setLandingPage(result.status === "browser" && result.url ? result.url : "");
      if (result.source) {
        setSource(result.source);
        side?.onChanged(result.source);
      }
      setFinding(result.status === "attached" ? "" : find.findPdfMessage(result));
      // The PDF is here; that the browser also saved a copy to Downloads is worth a notice.
      if (result?.status === "attached" && result.alsoInDownloads) toast(find.findPdfMessage(result));
      if (result.status !== "attached" && result.status !== "hasFile") setPdfMissing(true);
    } catch (e) {
      setFinding("");
      setError(String(e).replace(/^Error: /, ""));
    }
  };
  // No PDF to be had: the reference's web page, saved offline as its file instead.
  const [pdfMissing, setPdfMissing] = useState(false);
  // Find PDF kept the publisher's page: that copy is offered instead of saving the page again.
  const [keptPage, setKeptPage] = useState(false);
  // A new full text (a page saved meanwhile) ends what the last Find PDF said.
  useEffect(() => setFinding(""), [source?.fileHash]);
  const fullTexts = useFullTexts(invoke, workspaceId, sourceId, typeof source?.fileHash === "string" ? source.fileHash : undefined);
  const [savingPage, setSavingPage] = useState(false);
  const saveWebPage = async (reader?: string) => {
    setError("");
    setSavingPage(true);
    try {
      if (!webReader) return;
      const next = await webReader.saveSourceWebPage(invoke, workspaceId, sourceId, reader);
      setPdfMissing(false);
      setSource(next);
      side?.onChanged(next);
    } catch (e) {
      setError(String(e).replace(/^Error: /, ""));
    } finally {
      setSavingPage(false);
    }
  };
  const enrich = async () => {
    setError("");
    try {
      if (!lookups) return;
      await lookups.action("metadata.enrich", { ids: [sourceId], workspaceId });
      await loadSource();
    } catch (e) {
      setError(String(e));
    }
  };
  // The reference and in-text citation in the style chosen in Settings; BibTeX through the
  // engine's BibTeX style.
  // BibTeX, RIS, pandoc and LaTeX copies come from the host's exporter (store_biblio_copy).
  const copyCitation = async (kind: "reference" | "in-text" | "bibtex") => {
    if (!cite) return;
    const { bibliography, inTextCitation, rtfDocument, writeRichClipboard } = cite;
    try {
      if (kind === "in-text") {
        const c = await inTextCitation(workspaceId, sourceId);
        await writeRichClipboard({ text: c.text, html: c.html, rtf: rtfDocument([c.rtf]) });
      } else {
        const bib = await bibliography(workspaceId, [sourceId], kind === "bibtex" ? { style: "bibtex" } : {});
        const entry = bib?.entries[0];
        if (!entry) throw Error("This style has no reference list");
        if (kind === "bibtex") await writeRichClipboard({ text: entry.text });
        else await writeRichClipboard({ text: entry.text, html: `<div class="csl-entry">${entry.html}</div>`, rtf: rtfDocument([entry.rtf]) });
      }
      setCopied(kind === "bibtex" ? "BibTeX" : kind);
      setTimeout(() => setCopied(""), 1400);
    } catch (e) {
      setError(String(e));
    }
  };

  if (error && !source) return <p className="kx-note-page-error">{error}</p>;
  if (!source) return <div className="kx-source-page" aria-busy="true" />;
  // Like a Notion page: filled fields show, empty ones wait behind "N empty fields".
  // A source with no details yet shows its type's main fields to fill in.
  // The type's fields in the workspace's order, then the rest of "more fields".
  const typeId = source.itemType || "document";
  const main = typeFields[typeId] ?? FIELDS[source.itemType || ""] ?? DEFAULT_FIELDS;
  const all = [...main, ...MORE_FIELDS.filter(([key]) => !main.some(([k]) => k === key))];
  const filled = all.filter(([key]) => source[key] !== undefined && source[key] !== null && source[key] !== "");
  const shown = moreFields ? all : filled.length ? filled : main;
  /** Moves a field before another (a "more" field dropped beside the type's own joins them), or a step up or down. */
  const moveField = (from: string, to: string | -1 | 1) => {
    const keys: string[] = all.map(([k]) => k);
    const own: string[] = main.map(([k]) => k);
    const at = keys.indexOf(from);
    const target = typeof to === "number" ? at + to : keys.indexOf(to);
    if (at < 0 || target < 0 || target >= keys.length || target === at) return;
    keys.splice(at, 1);
    keys.splice(target, 0, from);
    const joins = own.includes(from) || own.includes(keys[target - 1]) || own.includes(keys[target + 1]);
    const order = keys.filter((k) => own.includes(k) || (k === from && joins));
    void libraryAction("library.itemType.fields.set", { workspaceId, itemType: typeId, fields: order }).then((r) =>
      setTypeFields((t) => ({ ...t, [typeId]: r.fields.map(fieldSpec) })),
    );
  };
  const hidden = all.length - shown.length;
  const names = new Map(collections.map((c) => [c.id, c.name]));
  const managed = !!source.filePath && MANAGED_FILE.test(source.filePath);
  const isPdf = !!source.filePath && source.kind === "pdf";
  const isSavedPage = !!source.filePath && source.kind === "web";
  /** A saved page read in its reader (org.key.web is on). */
  const readable = isSavedPage && !!webReader;
  // A saved page is full text too; a PDF may still come for it (it then becomes primary).
  const hasPdf = isPdf || fullTexts.some((f) => f.kind === "pdf");
  /** A book read in its reader (org.key.epub is on). */
  const isBook = !!source.filePath && source.kind === "epub" && !!epubReader;
  const readBook = (annotationId?: string) => void epubReader?.open(workspaceId, sourceId, annotationId ? { annotationId } : undefined, source.title, docked ? {} : { placement: "split", fromViewId: viewId });
  const readPage = (annotationId?: string) => void webReader?.openWebPage(workspaceId, sourceId, annotationId ? { annotationId } : undefined, source.title, docked ? {} : { placement: "split", fromViewId: viewId });
  const pageNote = page?.body ?? "";
  /** The PDF on its own: jumps to it when it is already open anywhere. */
  const openReaderTab = () =>
    void (window as unknown as { key: { openSource(s: unknown): Promise<unknown> } }).key.openSource({
      documentHash: source.fileHash,
      documentId: source.fileHash,
      title: source.title || "Untitled",
      workspaceId,
      pageCount: source.pageCount ?? 0,
    });
  const openReader = () =>
    void shellUi.openSource({
      workspaceId,
      sourceId,
      title: source.title,
      read: true,
      pdf: { documentHash: source.fileHash, documentId: source.fileHash, title: source.title || "Untitled", workspaceId, pageCount: source.pageCount ?? 0 },
    });

  const status = indexLabel(source);
  const progress = side?.progress ?? live.index;
  const reindex = () => void libraryAction("search.index.control", { action: "reindex", ids: [sourceId], workspaceId }).then(() => void loadSource());
  /** The file card opens the file in its reader: the PDF (beside this page, or its tab when docked
   *  beside it already), the saved web page, or any other file in its own app. */
  const openFile = !source.filePath ? undefined : isPdf ? (docked ? openReaderTab : openReader) : readable ? () => readPage() : isBook ? () => readBook() : () => void openFileInKey(source.filePath!, workspaceId);

  // The file and its search index: Read or Open, with how far indexing got.
  const filePart = (
    <>
        {(source.filePath || source.indexStatus !== "skipped") && (
          <section className="kx-page-file" aria-label="File and search">
            <div
              className="kx-file-card"
              {...(openFile
                ? {
                    role: "button",
                    tabIndex: 0,
                    "data-openable": true,
                    title: isPdf ? "Read the PDF" : readable ? "Read the saved page" : "Open the file",
                    "aria-label": isPdf ? "Read the PDF" : readable ? "Read the saved page" : "Open the file",
                    onClick: (e: React.MouseEvent) => !(e.target as HTMLElement).closest("button, a") && openFile(),
                    onKeyDown: (e: React.KeyboardEvent) => {
                      if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
                      e.preventDefault();
                      openFile();
                    },
                  }
                : {})}
            >
              {source.filePath ? (
                <>
                  <div className="kx-file-name" title={managed ? `Saved in this workspace${readableName ? ` as ${readableName}` : ""}` : source.filePath}>
                    <Icon name={sourceKindIcon(source.kind)} size={14} />
                    <span>{managed ? (readableName ?? "Saved in this workspace") : source.filePath.split("/").pop()}</span>
                  </div>
                  <small>{[source.pageCount ? `${source.pageCount} pages` : "", formatBytes(source.fileSize), source.mime].filter(Boolean).join(" · ")}</small>
                </>
              ) : (
                <small>No file. Title and abstract are searchable.</small>
              )}
              <div className="kx-index-line" data-tone={progress ? "busy" : status.tone}>
                {progress ? <ProgressRing fraction={progress.fraction} size={14} /> : <span className="kx-status-dot" data-tone={status.tone} />}
                <span>{progress ? progress.label : status.label}</span>
              </div>
              {progress && (
                <ProgressBar slim className="kx-meter" value={progress.fraction} />
              )}
              {!progress && live.references ? (
                <>
                  <div className="kx-index-line kx-references-line" data-tone="busy">
                    <ProgressRing fraction={live.references.fraction} size={14} />
                    <span>{live.references.label}</span>
                  </div>
                  <ProgressBar slim className="kx-meter" value={live.references.fraction} />
                </>
              ) : (
                !progress &&
                live.summary && (
                  <div className="kx-index-line kx-references-line" data-tone="idle">
                    <Icon name="references" size={12} />
                    <span>{live.summary}</span>
                  </div>
                )
              )}
              <FullTextList invoke={invoke} workspaceId={workspaceId} sourceId={sourceId} fullTexts={fullTexts} onChanged={() => void loadSource()} onRead={() => openFile?.()} />
              <span className="kx-file-card-actions">
                {source.filePath && (
                  <button className="kx-icon-button" title="Show in Finder" aria-label="Show in Finder" onClick={() => void shellUi.revealPath(source.filePath!)}>
                    <Icon name="reveal" size={13} />
                  </button>
                )}
                {source.indexStatus !== "skipped" && (
                  <button className="kx-icon-button" title="Re-index" aria-label="Re-index" onClick={reindex}>
                    <Icon name="retry" size={13} />
                  </button>
                )}
                {openFile && (
                  <span className="kx-file-card-open" aria-hidden="true">
                    {isPdf || readable ? "Read" : "Open"}
                    <Icon name="chevronRight" size={11} />
                  </span>
                )}
              </span>
            </div>
            <footer className="kx-inspector-foot">
              Added {readableDate(source.addedAt)} · Modified {readableDate(source.updatedAt)}
            </footer>
          </section>
        )}
    </>
  );
  // Everything between the title and the highlights folds under "Details" (see ItemPage).
  const details = (
    <>
        <section className="kx-page-properties" aria-label="Properties">
          <div className="kx-field-row kx-page-chips kx-page-author">
            <span>Author</span>
            <Creators creators={source.creators} onCommit={(creators) => void save({ creators })} />
          </div>
          {shown.map(([key, label, kind]) => key === "citationKey" ? (
            CitationKeyRow && <CitationKeyRow key={key} invoke={invoke} workspaceId={workspaceId} source={source} onChanged={() => void loadSource()} />
          ) : (
            <FieldRow
              key={key}
              label={label}
              kind={kind}
              move={{ field: key, onMove: moveField }}
              value={source[key] as string | number | undefined}
              filter={fieldFilter(key, source[key])}
              entity={key === "containerTitle" && graph?.venue ? { kind: "venue", id: graph.venue.id, name: graph.venue.name } : undefined}
              icon={(key === "containerTitle" || key === "publisher") && source[key] && venueIcon(source, key === "publisher" ? "publisher" : "container") ? <ContainerIcon source={source} role={key === "publisher" ? "publisher" : "container"} /> : undefined}
              onCommit={(value) => void save({ [key]: kind === "number" ? (value === "" ? null : Number(value)) : value })} />
          ))}
          <ResearchRows source={source} graph={graph} onEnrich={lookups ? () => void enrich() : undefined} />
          {zoteroMarks && isZoteroSource(source) && (
            <div className="kx-field-row kx-page-chips kx-research-row" data-research="Zotero">
              <span>Zotero</span>
              <div className="kx-research-values">
                <ZoteroSourceLine source={source} status={zotero} />
              </div>
            </div>
          )}
          <div className="kx-field-row kx-page-chips">
            <span>Tags</span>
            <TagEditor tags={source.tags} suggestions={tagSuggestions} onCommit={(tags) => void save({ tags })} />
          </div>
          <div className="kx-field-row kx-page-chips">
            <span>Collections</span>
            <div className="kx-chips">
              {source.collections.map((id) => (
                <span className="kx-chip" key={id}>
                  <Icon name="collection" size={11} />
                  <FilterLink filter={sourceFilter.collection(id, names.get(id) ?? "Collection")}>{names.get(id) ?? "Collection"}</FilterLink>
                  {zotero && collections.some((c) => c.id === id && isZoteroCollection(c)) && <ZoteroMark status={zotero} what="Collection" size={10} />}
                  <button
                    aria-label={`Remove from ${names.get(id) ?? "collection"}`}
                    onClick={() =>
                      void libraryAction("library.collection.setMembership", { collectionId: id, ids: [sourceId], present: false, workspaceId }).then(() => {
                        void loadSource();
                        libraryChanged();
                      })
                    }
                  >
                    <Icon name="close" size={9} />
                  </button>
                </span>
              ))}
              {/* S4: a searchable collection picker in place of a long menu. */}
              <button className="kx-chip-add" aria-label="Add to collection" aria-haspopup="dialog" aria-expanded={!!addTo} onClick={(e) => setAddTo(addTo ? null : e.currentTarget)}>
                <Icon name="plus" size={10} /> Add to…
              </button>
              {addTo && (
                <Popover anchor={addTo} label="Add to collection" onClose={() => setAddTo(null)} width={260}>
                  <CollectionPicker
                    autoFocus
                    collections={collections}
                    selected={[]}
                    exclude={source.collections}
                    empty="No other collections."
                    onToggle={(id) => {
                      setAddTo(null);
                      void libraryAction("library.collection.setMembership", { collectionId: id, ids: [sourceId], present: true, workspaceId }).then(() => {
                        void loadSource();
                        libraryChanged();
                      });
                    }}
                  />
                </Popover>
              )}
            </div>
          </div>
          <FillCellsProvider invoke={invoke} workspaceId={workspaceId} version={source}>
            <TypedProperties
              source={source}
              definitions={definitions}
              onCommit={(properties) => void save({ properties })}
              onEdit={(definition) => setSheet({ mode: "edit", definition, targets: [source] })}
              onFill={side?.onAgentFill ?? (() => {})}
            />
          </FillCellsProvider>
          <div className="kx-page-properties-foot">
            {(hidden > 0 || moreFields) && (
              <button onClick={() => setMoreFields(!moreFields)}>{moreFields ? "Hide empty fields" : `${hidden} empty ${hidden === 1 ? "field" : "fields"}`}</button>
            )}
            <button onClick={() => setSheet({ mode: "new", targets: [source] })}>
              <Icon name="plus" size={11} /> Add a property
            </button>
          </div>
        </section>

        <section className="kx-page-abstract" data-open={abstractOpen}>
          <button className="kx-page-abstract-toggle" onClick={() => setAbstractOpen(!abstractOpen)} aria-expanded={abstractOpen}>
            <Icon name="chevronRight" size={11} />
            Abstract
          </button>
          {abstractOpen ? (
            <AutoText className="kx-abstract kx-page-abstract-text" label="Abstract" value={source.abstract || ""} placeholder="Add an abstract" onCommit={(abstract) => void save({ abstract })} />
          ) : (
            source.abstract && (
              <p className="kx-page-abstract-preview" onClick={() => setAbstractOpen(true)}>
                {source.abstract}
              </p>
            )
          )}
        </section>
        {split ? null : filePart}
    </>
  );
  const detailsSummary = [
    shortCreators(source.creators),
    source.containerShort || source.containerTitle,
    source.year,
    source.tags.length && `${source.tags.length} ${source.tags.length === 1 ? "tag" : "tags"}`,
    source.collections.length && `${source.collections.length} ${source.collections.length === 1 ? "collection" : "collections"}`,
  ]
    .filter(Boolean)
    .join(" · ");
  // Folded, the details still say what the analysis is doing.
  const running = progress ?? live.references;
  /** A video on its own page (not in the library's side panel or docked beside a reader). */
  const videoReader = source.kind === "video" && !!media && !side && !docked;
  const foldedSummary = running ? (
    <>
      {detailsSummary && `${detailsSummary} · `}
      <span className="kx-page-details-progress">
        <ProgressRing fraction={running.fraction} size={11} />
        {running.label}
      </span>
    </>
  ) : (
    detailsSummary
  );

  // The page's parts. A source in its own tab with room to spare is laid out as its note
  // beside a column with the rest (Details, highlights, links); otherwise as one column.
  const mediaPart = (
    <>
        {(source.kind === "image" || (source.kind === "video" && !videoReader)) && (media ? <media.Reader workspaceId={workspaceId} sourceId={source.id} /> : <MediaOff kind={source.kind} />)}
        {error && <p className="kx-inline-error">{error}</p>}
    </>
  );
  const toolsPart = (
    <>
        {(!source.filePath || (isSavedPage && !hasPdf)) && canFindPdf && (
          <div className="kx-find-pdf" role="group" aria-label="PDF" data-busy={finding === "busy" || inRun || undefined}>
            <Icon name="filePdf" size={14} />
            <span role="status">{finding === "busy" || inRun ? finder?.findingPdfLabel(accessBrowser) : finding || (isSavedPage ? "The saved page is the full text. No PDF yet." : "No PDF yet.")}</span>
            <Explain help="findpdf.where" />
            {landingPage && finding !== "busy" && (
              <button
                className="kx-page-action"
                title="Opens the page in your browser, where Key takes the PDF once you are signed in"
                onClick={async () => {
                  setFindStage("publisher");
                  setFinding("busy");
                  const result = await finder?.browseForPdf(landingPage, workspaceId, source).catch(() => undefined);
                  setFinding(!result || result.status === "attached" ? "" : result.browserRoute?.message || finder?.findPdfMessage(result) || "");
                  if (result?.status === "attached" || result?.savedPage) void loadSource();
                }}
              >
                <Icon name="globe" size={12} /> Open page
              </button>
            )}
            <button className="kx-page-action kx-find-pdf-button" disabled={finding === "busy" || inRun} onClick={() => void findPdf()}>
              <Icon name="search" size={12} /> Find PDF
            </button>
            <FirstUseTip help="tip.find-pdf" anchor=".kx-find-pdf-button" />
          </div>
        )}
        {(finding === "busy" || inRun) && (
          // Where the PDF will be: the search's stages, held open while it is looked for.
          <FindPdfStages stages={finder?.findPdfStages(accessBrowser) ?? []} stage={findStage} />
        )}
                {offerExtension && !mediaKind && finder && !accessBrowser && !hasPdf && (
          <div className="kx-find-pdf kx-find-pdf-extension" role="group" aria-label="Browser extension">
            <Icon name="globe" size={14} />
            <span>{finder.EXTENSION_HINT}</span>
            <button className="kx-page-action" onClick={finder.extensionAction.run}>
              {finder.extensionAction.label}
            </button>
            <button className="kx-icon-button" aria-label="Dismiss" title="Dismiss" onClick={() => setOfferExtension(false)}>
              <Icon name="close" size={10} />
            </button>
          </div>
        )}
        {!source.filePath && !mediaKind && <KeptPageOffer invoke={invoke} workspaceId={workspaceId} sourceId={sourceId} onSaved={() => void loadSource()} onKept={setKeptPage} />}
        {webReader && !mediaKind && (savingPage || (pdfMissing && !keptPage && !source.filePath && (source.doi || source.url))) && (
          <webReader.SavePageOffer busy={savingPage} invoke={invoke} workspaceId={workspaceId} onSave={(reader) => void saveWebPage(reader)} />
        )}
    </>
  );
  const highlightsPart = (
    <>
        {highlights.length > 0 && (
          <section className="kx-page-section" data-part-of="highlights">
            <h3>
              Highlights <span className="kx-count">{highlights.length}</span>
            </h3>
            <ul className="kx-page-highlights">
              {highlights.map((h) => {
                const pageIndex = highlightPage(h);
                return (
                  <li
                    key={h.id}
                    data-color={h.color || "orange"}
                    {...itemAttrs({ kind: "source", id: sourceId, anchor: `highlight:${h.id}`, title: h.text || "Highlight" })}
                    draggable
                    onDragStart={(e) => setItemDrag(e.dataTransfer, [{ kind: "source", id: sourceId, anchor: `highlight:${h.id}`, title: h.text || h.comment || "Highlight", detail: source.title, color: h.color }])}
                    title="Drag onto a canvas or into a note"
                  >
                    <AnnotationText text={h.text} comment={h.comment} color="var(--kx-hl)" marked />
                    <footer>
                      {pageIndex !== undefined && <span>p. {pageIndex + 1}</span>}
                      <span className="kx-spacer" />
                      <button onClick={() => quote(h)}>
                        <Icon name="quote" size={11} /> Quote in note
                      </button>
                      {isPdf && (
                        <button onClick={() => sources.onOpenSource(sourceId, pageIndex, h.id)}>
                          <Icon name="filePdf" size={11} /> Show in PDF
                        </button>
                      )}
                      {readable && (
                        <button onClick={() => readPage(h.id)}>
                          <Icon name="globe" size={11} /> Show on page
                        </button>
                      )}
                      {isBook && (
                        <button onClick={() => readBook(h.id)}>
                          <Icon name="book" size={11} /> Show in book
                        </button>
                      )}
                      {h.reviewLink?.reviewId && (
                        <button
                          title={`From review “${h.reviewLink.reviewName ?? ""}”: open it at this record and passage`}
                          onClick={() => void shellUi.openContent({ section: "review", workspaceId, entityId: h.reviewLink!.reviewId, title: h.reviewLink!.reviewName || "Review", recordId: h.reviewLink!.recordId, stage: h.reviewLink!.stage, page: h.reviewLink!.page, quote: h.reviewLink!.quote, markId: h.reviewLink!.markId })}
                        >
                          <Icon name="review" size={11} /> In review
                        </button>
                      )}
                    </footer>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
    </>
  );
  const notePart = (
    <>
        {notesEditing && (
        <div className="kx-page-note" data-part-of="notes">
          {page?.id && (
            <div className="kx-page-note-bar">
              <button title="Open in a tab" aria-label="Open note in a tab" onClick={() => openNote(page)}>
                <Icon name="external" size={11} />
              </button>
              <button title="Add another note" aria-label="New note" onClick={() => void newNote()}>
                <Icon name="plus" size={11} />
              </button>
            </div>
          )}
          {/* One editor for the page's life: creating the note on the first keystroke must not remount it. */}
          <notesEditing.NoteEditor
            value={pageNote}
            onChange={(body) => void savePage(body)}
            searchSources={sources.searchSources}
            resolveSource={sources.resolveSource}
            citationFinder={sources.citationFinder}
            onOpenSource={sources.onOpenSource}
            media={sources.media}
            searchItems={sources.searchItems}
            searchItemsMore={sources.searchItemsMore}
            citeLabel={sources.citeLabel}
            formatCitations={sources.formatCitations}
            renderCitations={sources.renderCitations}
            checkCitations={sources.checkCitations}
            restoreSource={sources.restoreSource}
            formatBibliography={sources.formatBibliography}
            onOpenItem={sources.onOpenItem}
            placeholder="Write about this source. Type / for blocks, @ to link anything"
          />
        </div>
        )}
    </>
  );
  const connectionsPart = (
    <>
        <LinkedFrom invoke={invoke} workspaceId={workspaceId} item={{ kind: "source", id: sourceId }} />
        <RelatedSources invoke={invoke} workspaceId={workspaceId} source={source} />
        {graph && <WorkReferences invoke={invoke} workspaceId={workspaceId} sourceId={sourceId} graph={graph} hasWork={!!source.openalexId} onChanged={() => void loadGraph()} />}
        {(!!graph?.topics.length || !!graph?.people.length || source.tags.length > 0) && <PaperRelations invoke={invoke} workspaceId={workspaceId} sourceId={sourceId} title={source.title || "Untitled"} />}
    </>
  );
  const moreNotesPart = (
    <>
        {notesEditing && notes.length > 1 && (
          <section className="kx-page-section" data-part-of="notes">
            <h3>
              More notes <span className="kx-count">{notes.length - 1}</span>
            </h3>
            {notes.slice(1).map((note) => (
              <div className="kx-note-card" key={note.id}>
                <div className="kx-note-card-bar">
                  <span>{note.title || new Date(note.updatedAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}</span>
                  <span className="kx-spacer" />
                  <button title="Open in a tab" aria-label="Open note in a tab" onClick={() => openNote(note)}>
                    <Icon name="external" size={11} />
                  </button>
                  <button title="Delete note" aria-label="Delete note" onClick={() => void deleteNote(note)}>
                    <Icon name="trash" size={11} />
                  </button>
                </div>
                <notesEditing.NoteEditor
                  compact
                  autoFocus={!note.body && note === notes[notes.length - 1]}
                  value={note.body}
                  onChange={(body) => void libraryAction("note.save", { id: note.id, sourceId, title: note.title, body, workspaceId })}
                  searchSources={sources.searchSources}
                  resolveSource={sources.resolveSource}
                  citationFinder={sources.citationFinder}
                  onOpenSource={sources.onOpenSource}
                  media={sources.media}
                  searchItems={sources.searchItems}
                  searchItemsMore={sources.searchItemsMore}
                  citeLabel={sources.citeLabel}
                  formatCitations={sources.formatCitations}
                  renderCitations={sources.renderCitations}
                  checkCitations={sources.checkCitations}
                  restoreSource={sources.restoreSource}
                  formatBibliography={sources.formatBibliography}
                  onOpenItem={sources.onOpenItem}
                />
              </div>
            ))}
          </section>
        )}
    </>
  );
  const body = split ? (
    <>
    <div className="kx-source-split-head">
      {foldedSummary && <p className="kx-source-split-summary">{foldedSummary}</p>}
      {filePart}
      {toolsPart}
    </div>
    <div className="kx-source-split">
      <div className="kx-source-split-main">
        {mediaPart}
        {notePart}
        {moreNotesPart}
      </div>
      <aside className="kx-source-split-side" aria-label="About this source">
        <div className="kx-page-details">{details}</div>
        {highlightsPart}
        {connectionsPart}
        <SourceHistory workspaceId={workspaceId} sourceId={sourceId} open={historyOpen} onOpen={setHistoryOpen} />
      </aside>
    </div>
    </>
  ) : (
    <>
      {mediaPart}
      {toolsPart}
      {highlightsPart}
      {notePart}
      {connectionsPart}
      {moreNotesPart}
        <SourceHistory workspaceId={workspaceId} sourceId={sourceId} open={historyOpen} onOpen={setHistoryOpen} />
    </>
  );

  const pageView = (
    <FilterLinks.Provider value={filterBy}>
    <ItemPage
      kind="source"
      className="kx-source-page"
      innerClassName="kx-source-page-inner"
      pageRef={pageRef}
      data-narrow={width !== "wide"}
      data-tight={width === "tight"}
      data-split={split || undefined}
      data-side={!!side}
      stickyBar={!!side}
      appearance={readAppearance(source.appearance)}
      onAppearance={(appearance) => void save({ appearance })}
      media={sources.media}
      defaultIcon={sourceTypeIcon(source)}
      bar={
        // Like a note's: what it is on the left, a few quiet actions on the right, the rest under "More".
        <header className="kx-note-page-head kx-source-page-bar">
          <span className="kx-note-source kx-kind-badge" data-kind={source.kind}>
            <SourceIcon source={source} size={12} className="kx-kind-badge-icon" typeIconName={sourceTypeIcon(source)} />
            <select aria-label="Item type" value={source.itemType || "document"} onChange={(e) => void save({ itemType: e.target.value })}>
              {!ITEM_TYPES.some(([id]) => id === source.itemType) && <option value={source.itemType}>{itemTypeLabel(source.itemType)}</option>}
              {ITEM_TYPES.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </span>
          {side ? (
            <span className="kx-spacer kx-bar-title" title="Back to the top">
              {source.title || "Untitled"}
            </span>
          ) : (
            <span className="kx-spacer" />
          )}
          {copied && (
            <span className="kx-note-saved" aria-live="polite">
              Copied {copied}
            </span>
          )}
          {docked ? null : isPdf ? (
            <button className="kx-page-action" onClick={openReader} title="Read the PDF beside this page" aria-label="Read">
              <Icon name="fullText" size={13} />
              <span className="kx-page-action-label">Read</span>
            </button>
          ) : readable ? (
            <button className="kx-page-action" onClick={() => readPage()} title="Read the saved page beside this one" aria-label="Read">
              <Icon name="fullText" size={13} />
              <span className="kx-page-action-label">Read</span>
            </button>
          ) : isBook ? (
            <button className="kx-page-action" onClick={() => readBook()} title="Read the book beside this page" aria-label="Read">
              <Icon name="fullText" size={13} />
              <span className="kx-page-action-label">Read</span>
            </button>
          ) : source.filePath ? (
            <button className="kx-icon-button" title="Open file" aria-label="Open file" onClick={() => void shellUi.openPath(source.filePath!)}>
              <Icon name="external" size={14} />
            </button>
          ) : (
            (source.url || source.doi) && (
              <button className="kx-icon-button" title="Open link" aria-label="Open link" onClick={() => window.open(source.url || `https://doi.org/${source.doi}`, "_blank")}>
                <Icon name="external" size={14} />
              </button>
            )
          )}
          {reading && <reading.SourceStatus invoke={invoke} workspaceId={workspaceId} sourceId={sourceId} />}
          <button className="kx-icon-button" data-active={source.starred} aria-pressed={source.starred} title={source.starred ? "Unstar" : "Star"} onClick={() => void save({ starred: !source.starred })}>
            <StarMark on={!!source.starred} size={14} scope={sourceId} />
          </button>
          <details className="kx-menu kx-source-more">
            <summary className="kx-icon-button" title="More" aria-label="More">
              <Icon name="more" size={14} />
            </summary>
            <div className="kx-menu-popover" onClick={(e) => (e.currentTarget.parentElement as HTMLDetailsElement).removeAttribute("open")}>
              {cite && <button onClick={() => void copyCitation("reference")}>Copy reference</button>}
              {cite && <button onClick={() => void copyCitation("in-text")}>Copy in-text citation</button>}
              {cite && (
                [
                  ["bibtex", "BibTeX"],
                  ["ris", "RIS"],
                  ["pandoc", "Pandoc citation"],
                  ["latex", "LaTeX \\cite"],
                ] as const
              ).map(([format, label]) => (
                <button key={format} onClick={() => void libraryAction("library.bibliography.copy", { workspaceId, ids: [sourceId], format }).then(async (text) => {
                      await navigator.clipboard.writeText(text);
                      setCopied(label);
                      setTimeout(() => setCopied(""), 1400);
                    }).catch((e) => setError(String(e)))}>
                  Copy {label}
                </button>
              ))}
              {isPdf && <button onClick={openReaderTab}>Open PDF in its own tab</button>}
              {!hasPdf && canFindPdf && <button onClick={() => void findPdf()}>Find PDF</button>}
              {!source.filePath && (source.doi || source.url) && <button onClick={() => void saveWebPage()}>Save web page</button>}
              {source.filePath && <button onClick={() => void shellUi.revealPath(source.filePath!)}>Show in Finder</button>}
              {lookups && <button onClick={() => void enrich()}>Look up in OpenAlex</button>}
              {source.openalexId && feeds && (
                <button onClick={() => void feeds.follow(workspaceId, "citing", `Citing “${(source.title || "Untitled").slice(0, 80)}”`, { sourceId }).catch((e) => setError(String(e)))}>Alert me to new citations</button>
              )}
              {lookups && <button onClick={() => setUpdating("lookup")}>Update metadata…</button>}
              {lookups && source.doi && (
                <button onClick={() => void lookups.action("metadata.retraction.check", { ids: [sourceId], workspaceId }).then(() => void loadSource())}>Check for retraction</button>
              )}
              <button onClick={reindex}>Re-index</button>
              <button onClick={() => setHistoryOpen(true)}>Show history</button>
            </div>
          </details>
          {docked?.onClose && (
            <span className="kx-docked-actions">
              <button className="kx-icon-button" title="Open in its own tab" aria-label="Open details and notes in their own tab" onClick={docked.onPopOut}>
                <Icon name="detach" size={14} />
              </button>
              <button className="kx-icon-button" title="Hide details and notes" aria-label="Hide details and notes" onClick={docked.onClose}>
                <Icon name="close" size={13} />
              </button>
            </span>
          )}
          {side && (
            <>
              <button className="kx-icon-button" title="Open as page" aria-label="Open as page" onClick={() => side.onOpenPage(source)}>
                <Icon name="expand" size={14} />
              </button>
              <button className="kx-icon-button" title="Close details" aria-label="Close details" onClick={side.onClose}>
                <Icon name="close" size={13} />
              </button>
            </>
          )}
        </header>
      }
      titleText={source.title || ""}
      details={split ? undefined : { summary: foldedSummary, content: details }}
      notice={
        <>
          <RetractionNotice invoke={invoke} workspaceId={workspaceId} source={source} onChanged={() => void loadSource()} />
          <VersionsLine invoke={invoke} workspaceId={workspaceId} sourceId={sourceId} />
          <ConflictsLine invoke={invoke} workspaceId={workspaceId} sourceId={sourceId} onReview={() => setUpdating("conflicts")} />
          <ReviewLinks invoke={invoke} workspaceId={workspaceId} sourceId={sourceId} />
          {reading && <reading.SourceSummary invoke={invoke} workspaceId={workspaceId} sourceId={sourceId} />}
          {updating && (
            <MetadataUpdateSheet
              invoke={invoke}
              workspaceId={workspaceId}
              ids={[sourceId]}
              conflicts={updating === "conflicts"}
              onClose={() => setUpdating(false)}
              onDone={() => {
                setUpdating(false);
                void loadSource();
              }}
            />
          )}
        </>
      }
      title={<AutoText className="kx-inspector-title kx-source-page-title kx-note-title" label="Title" value={source.title || ""} placeholder="Untitled" onCommit={(title) => void save({ title })} />}
    >
        {body}
      {sheet && (
        <PropertySheet
          state={sheet}
          invoke={invoke}
          workspaceId={workspaceId}
          definitions={definitions}
          onClose={() => setSheet(undefined)}
          onSaved={() => {
            reloadDefinitions();
            void loadSource();
          }}
        />
      )}
    </ItemPage>
    </FilterLinks.Provider>
  );
  // A video on its own page is read like a PDF: the video is the main view, this page its
  // Details in the panel beside the notes (org.key.media's reader lays both out).
  return videoReader && media ? <media.Reader workspaceId={workspaceId} sourceId={source.id} details={pageView} /> : pageView;
}

/** What OpenAlex knows of a source, as rows among its properties: each value filters the
 * library (topics open their popover), the counts say when they were fetched. */
function ResearchRows({ source, graph, onEnrich }: { source: Source; graph?: SourceGraph; onEnrich?: () => void }) {
  const row = (label: string, children: ReactNode) => (
    <div className="kx-field-row kx-page-chips kx-research-row" data-research={label}>
      <span>{label}</span>
      <div className="kx-research-values">{children}</div>
    </div>
  );
  const status = source.enrichStatus;
  const looking = status === "pending" || status === "requested";
  const identified = source.identifiedBy ? IDENTIFIED[source.identifiedBy] : undefined;
  const provenance = identified && <span title={identified[1]}>{identified[0]}</span>;
  const nice =(n: number) => [1000, 500, 100, 50, 10].find((step) => n >= step);
  return (
    <>
      {source.citedByCount != null &&
        row(
          "Cited by",
          <>
            <span>
              {source.citedByCount.toLocaleString()} {source.citedByCount === 1 ? "work" : "works"}
              {source.fwci != null && ` · FWCI ${source.fwci.toFixed(1)}`}
            </span>
            {nice(source.citedByCount) && <FilterButton filter={sourceFilter.citations("gte", nice(source.citedByCount)!)} />}
            <small title="Citation counts are cached and refreshed when the page is opened">updated {fetchedAgo(source.metricsAt)}</small>
          </>,
        )}
      {source.oaStatus &&
        row(
          "Access",
          <>
            <FilterLink filter={sourceFilter.oaStatus(source.oaStatus)}>{OA_LABEL[source.oaStatus] ?? source.oaStatus}</FilterLink>
            {source.oaUrl && (
              <a href={source.oaUrl} target="_blank" rel="noreferrer" title={source.oaUrl}>
                <Icon name="external" size={12} />
              </a>
            )}
          </>,
        )}
      {source.workType && row("Work type", <FilterLink filter={sourceFilter.workType(source.workType)}>{workTypeLabel(source.workType)}</FilterLink>)}
      {!!graph?.topics.length &&
        row(
          "Topics",
          graph.topics.map((t) => (
            <EntityLink key={t.id} entity={{ kind: "topic", id: t.id, name: t.name }}>
              {t.name}
            </EntityLink>
          )),
        )}
      {!!graph?.keywords.length &&
        row(
          "Keywords",
          graph.keywords.map((k) => (
            <FilterLink key={k.id} filter={sourceFilter.keyword(k.id, k.name)}>
              {k.name}
            </FilterLink>
          )),
        )}
      {!!graph?.grants.length &&
        row(
          "Funding",
          graph.grants.map((g) => (
            <span key={`${g.funderId}:${g.awardId ?? ""}`}>
              <FilterLink filter={sourceFilter.funder(g.funderId, g.funder)}>{g.funder}</FilterLink>
              {g.awardId && <small> {g.awardId}</small>}
            </span>
          )),
        )}
      {/* With Metadata off and nothing found, there is nothing to say or offer here. */}
      {(onEnrich || looking || source.openalexId || provenance || status === "not_found" || status === "failed") && row(
        "OpenAlex",
        <span className="kx-enrich-line">
          {looking ? (
            "Looking up…"
          ) : source.openalexId ? (
            <>
              <a href={`https://openalex.org/${source.openalexId}`} target="_blank" rel="noreferrer">
                {source.openalexId}
              </a>
              {provenance}
              <span>looked up {fetchedAgo(source.enrichedAt)}</span>
              {onEnrich && <button onClick={onEnrich}>Look up again</button>}
            </>
          ) : (
            <>
              {provenance}
              {status === "not_found" ? <span>Not found</span> : status === "failed" ? <span title={source.enrichError}>Lookup failed</span> : null}
              {onEnrich && <button onClick={onEnrich}>{status ? "Try again" : "Look up"}</button>}
            </>
          )}
        </span>,
      )}
    </>
  );
}

/** How an added PDF was identified, and what that means. */
const IDENTIFIED: Record<string, [string, string]> = {
  metadata: ["Identified via DOI", "The DOI recorded in the PDF's metadata"],
  page: ["Identified via DOI", "The DOI printed in the PDF"],
  arxiv: ["Identified via arXiv", "The arXiv identifier printed in the PDF"],
  title: ["Matched by title", "Found by the PDF's title, with its authors and year agreeing"],
  crossref: ["Matched by title", "Found in Crossref by the PDF's title, with its authors and year agreeing"],
  "semantic-scholar": ["Matched by title", "Found in Semantic Scholar by its title, with its authors and year agreeing"],
};

/** "Article", "Book chapter" for OpenAlex's article, book-chapter … */
function workTypeLabel(type: string) {
  const text = type.replace(/-/g, " ");
  return text[0].toUpperCase() + text.slice(1);
}

/** "3 Nov 2026". */
function readableDate(at: number) {
  return new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** The stages of a search for a PDF, with the one it is at named beside them. */
function FindPdfStages({ stages, stage }: { stages: { id: string; icon: IconName; label: string }[]; stage: string }) {
  const at = Math.max(0, stages.findIndex((s) => s.id === stage));
  if (!stages.length) return null;
  return (
    <div className="kx-find-pdf-stages">
      <ProgressStages stages={stages} at={at} size={16} aria-label="Finding the PDF" />
      <span aria-hidden="true">{stages[at].label}…</span>
    </div>
  );
}
