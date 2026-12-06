import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { sourceKindIcon, sourceTypeIcon } from "./type-icons";
import { libraryAction, patchSource } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import type { MediaSources } from "../../org.key.media/ui/api";
import { useNavigation } from "../../../apps/key-office/apps/key/src/renderer/commands/useNavigation";
import { openFile } from "../../../apps/key-office/apps/key/src/renderer/open-file";
import { CreatorLink, TagLink, VenueLink } from "./entity-ui";
import { ChipRow, OverflowItem, OverflowTabs, OverflowToolbar } from "@key/design-system/overflow";
import { ListRow } from "@key/design-system";
import { itemAttrs, quickLook, selectItems } from "../../../apps/key-office/apps/key/src/renderer/item-ui";
import { openItemAt } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import type { SearchGroup } from "../../org.key.search/ui/api";
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useLibraryStatus } from "../../../apps/key-office/apps/key/src/renderer/status-poll";
import { ProgressRing } from "../../../apps/key-office/apps/key/src/renderer/progress-ring";
import { ActivityBanner, Highlight, SectionHeader, Snippet, filterTerms, hasMatch, isIndexing as isActive, jobProgress, queryPattern, referencesProgress, searchGroups, useCollapsedGroups } from "../../../apps/key-office/apps/key/src/renderer/contributions/search";
import { useStatusItems } from "../../../apps/key-office/apps/key/src/renderer/status-bar";
import { ModelDownloadCard } from "../../../apps/key-office/apps/key/src/renderer/model-progress";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { SourceIcon } from "../../../apps/key-office/apps/key/src/renderer/source-icon";
import { RowPicture } from "./row-picture";
import {
  KIND_LABEL,
  bridge,
  relativeDate,
  shortCreators,
  type Collection,
  type FieldMatch,
  type Facets,
  type Invoke,
  type LibraryStatus,
  type Passage,
  type NoteHit,
  type SearchHit,
  type SearchResult,
  type Source,
  type SourcePage,
  type ZoteroSyncStatus,
} from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { ZoteroMark, isZoteroCollection, isZoteroSource, syncTitle, useZoteroSync } from "./zotero-marks";
import { hasExternalDrop, importDrop, setItemDrag, sourceItem } from "./item-links";
import { SOURCE_DRAG_TYPE, currentSelection, libraryChanged, onLibraryChanged, onLibrarySelection, selectLibrary } from "../../../apps/key-office/apps/key/src/renderer/library-nav";
import type { Creator } from "../../org.key.citations/ui/citation";
import SearchField, { storeFilters, type SearchFilter } from "../../../apps/key-office/apps/key/src/renderer/search-field";
import SourceItemPage from "./SourcePage";
import { indexLabel } from "./SourceInspector";
import { FilterLink, FilterLinks, sourceFilter, withFilter } from "./filter-links";
import {
  AgentFillSheet,
  PropertySheet,
  formulaValue,
  usePropertyDefinitions,
  type PropertySheetState,
} from "../../../apps/key-office/apps/key/src/renderer/PropertySheets";
import { TagManagerSheet } from "./TagManagerDialog";
import { DatabaseToolbar, DatabaseView, hoverPreview, useDatabaseViewState, type DatabaseViewHandle } from "../../../apps/key-office/apps/key/src/renderer/DatabaseView";
import { wrappedRowHeight } from "../../../apps/key-office/apps/key/src/renderer/database-view-model";
import { useTokenPx } from "../../../apps/key-office/apps/key/src/renderer/theme/token-px";
import { DEFAULT_SORTS, SOURCE_GROUPS, SOURCE_SORTS, SourceCard, groupLabel, legacyColumnSettings, useSourceColumns } from "./library-columns";
import SelectionPanel from "./SelectionPanel";
import { InlineDetail } from "./inline-detail";
import { DuplicatesView, SourceMergeSheet } from "./DuplicatesView";
import MetadataUpdateSheet from "./MetadataUpdateSheet";
import { CleanupSheet } from "./CleanupSheet";
import { retractionOf, stepJournal, useHygiene } from "./library-hygiene";
import "../../../apps/key-office/apps/key/src/renderer/reference-library.css";
import { citationsCopy, citationsExport, useCitationsExport } from "../../../apps/key-office/apps/key/src/renderer/contributions/citations";
import { AddSheet } from "./AddSheet";
import { AddAddress } from "./AddAddress";
import { readablePaths } from "./file-names";
import { EmptyState as Guide } from "../../../apps/key-office/apps/key/src/renderer/explain";
import { Passthrough, seam, useSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { ReadingUi } from "../../org.key.reading/ui/api";
import type { FillUi } from "../../org.key.fill/ui/api";
import { registerSelectionAction } from "../../../apps/key-office/apps/key/src/renderer/selection-actions";
import { clickSelection, moveSelection, type ListSelection } from "../../../apps/key-office/apps/key/src/renderer/list-selection";
import { useUiView, visibleActionView } from "../../../apps/key-office/apps/key/src/renderer/actions-react";
import { ActionRunError } from "../../../apps/key-office/apps/key/src/shared/actions";
import { flushSync } from "react-dom";
import { PLUGIN_FIELD_CHANGED, PluginValues, pluginGroupFields, pluginSortFields, shownPluginKeys, usePluginColumns, usePluginTableColumns, usePluginValueLoader } from "./plugin-fields";
import { StarMark } from "../../../apps/key-office/apps/key/src/renderer/motion";

const PAGE = 300;
const groupKey = (source: Source) => JSON.stringify(source.groupValue ?? null);
const SCOPES: [string, string][] = [
  ["all", "All"],
  ["starred", "Starred"],
  ["unfiled", "Unfiled"],
  ["attention", "Needs attention"],
  ["retracted", "Retracted"],
  // The reading list's views (org.key.reading) go here while it is on.
  ["duplicates", "Duplicates"],
  ["trashed", "Trash"],
];

export interface OpenHit {
  source: Source | SearchHit;
  passage: { id: string; page: number | null };
  results: { id: string; documentHash: string; documentTitle: string; page: number | null }[];
  query: string;
}

export default function ReferenceLibrary({
  invoke,
  workspaceId,
  workspaceName,
  active,
  refreshKey,
  onOpen,
  onOpenHit,
  onOpenNote,
  viewId,
}: {
  invoke: Invoke;
  workspaceId: string;
  workspaceName: string;
  active: boolean;
  /** The tab view showing the library: its counts go to the status bar while it has focus. */
  viewId?: string;
  refreshKey: number;
  onOpen: (source: Source) => void;
  onOpenHit: (hit: OpenHit) => void;
  onOpenNote: (note: { id: string; title: string }) => void;
}) {
  // Export… is org.key.citations' export sheet (gone while it is off).
  const exportSheets = useCitationsExport();
  // Media search hits and the add-by-address wording for images and video are Media's
  // (org.key.media.sources); adding a web page by address is the library's and always there.
  const media = useSeam<MediaSources>("org.key.media.sources");
  const initial = currentSelection(workspaceId);
  const [collectionId, setCollectionId] = useState<string | undefined>(initial?.collectionId);
  const [scope, setScope] = useState(initial?.scope ?? "all");
  const [kind, setKind] = useState<string>();
  const [tag, setTag] = useState<string>();
  const [text, setText] = useState("");
  // Filter tokens picked from search suggestions; they narrow the list and any search.
  const [filters, setFilters] = useState<SearchFilter[]>(initial?.filters ?? []);
  const [items, setItems] = useState<Source[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<SourcePage["counts"]>();
  const [groups, setGroups] = useState<SourcePage["groups"]>();
  const [facets, setFacets] = useState<Facets>({ tags: [], itemTypes: [], kinds: [], years: [] });
  const [collections, setCollections] = useState<Collection[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // A drag out of the list carries the formatted references, rendered ahead (see cite.ts).
  useEffect(() => {
    if (selected.size) citationsCopy()?.prepareReferences(workspaceId, [...selected]);
  }, [invoke, workspaceId, selected]);
  const [focusId, setFocusId] = useState<string>();
  const [anchor, setAnchor] = useState<string>();
  const [inspector, setInspector] = useState<Source>();
  // Filled cells' marks in the list, while org.key.fill is on.
  const FillCellsProvider = useSeam<FillUi>("org.key.fill.ui")?.CellsProvider ?? Passthrough;
  // The views the reading list adds (To read, Recently read, Reading lists), after Retracted;
  // none while it is off.
  const readingUi = useSeam<ReadingUi>("org.key.reading.status");
  const readingViews = readingUi?.views;
  // How many reading lists there are: the Reading lists tab shows once there is one.
  const subscribeLists = useCallback((listener: () => void) => readingUi?.onListsChanged(listener) ?? (() => {}), [readingUi]);
  const readingListCount = useSyncExternalStore(subscribeLists, () => readingUi?.listCount(workspaceId) ?? 0);
  const scopes = useMemo(() => {
    const at = SCOPES.findIndex(([value]) => value === "duplicates");
    return readingViews?.length ? [...SCOPES.slice(0, at), ...readingViews, ...SCOPES.slice(at)] : SCOPES;
  }, [readingViews]);
  // A reading view open when the reading list is turned off: back to All.
  useEffect(() => {
    if (!readingViews && (scope === "toread" || scope === "recent" || scope === "lists")) setScope("all");
  }, [readingViews, scope]);
  const [search, setSearch] = useState<SearchState>();
  const [dropping, setDropping] = useState(false);
  const [toast, setToast] = useState<{ text: string; undo?: () => void }>();
  const { definitions, reload: reloadDefinitions } = usePropertyDefinitions(invoke, workspaceId);
  // Plugins' queryable fields: columns, sorts and groups beside the properties (plugin-fields.tsx).
  const pluginColumns = usePluginColumns(workspaceId, refreshKey);
  const pluginValues = useMemo(() => new PluginValues(), [workspaceId]);
  const [sheet, setSheet] = useState<PropertySheetState>();
  const [agent, setAgent] = useState<{ targets: Source[]; name?: string }>();
  // "Fill with AI…" for the selection panel and context menu (selection-actions.ts).
  const fillTargets = useRef<(ids: string[]) => Source[]>(() => []);
  fillTargets.current = (ids) => items.filter((s) => ids.includes(s.id));
  useEffect(
    () =>
      registerSelectionAction("org.key.fill", {
        id: "fill.run",
        label: "Fill with AI…",
        icon: "wand",
        group: "ai",
        kinds: ["library"],
        title: "Fill a property with AI or a rule",
        run: ({ workspaceId: ws, sourceIds }) => {
          if (ws === workspaceId) setAgent({ targets: fillTargets.current(sourceIds) });
        },
      }),
    [workspaceId],
  );
  const [tagManager, setTagManager] = useState(false);
  /** The Add sheet is open (with these identifiers prefilled). */
  const [adding, setAdding] = useState<string | false>(false);
  // Library hygiene: "Update metadata…" and the merge review for a selection.
  const [metadataIds, setMetadataIds] = useState<string[]>();
  const [mergeIds, setMergeIds] = useState<string[]>();
  /** "Clean up fields…": for these sources, or the whole library. */
  const [cleanup, setCleanup] = useState<string[] | "all">();
  useEffect(
    () =>
      registerSelectionAction("org.key.library", {
        id: "library.cleanup",
        label: "Clean up fields…",
        icon: "wand",
        group: "metadata",
        kinds: ["library"],
        title: "Fix volumes, issues, pages, DOIs and titles in the wrong shape",
        run: ({ workspaceId: ws, sourceIds }) => {
          if (ws === workspaceId && sourceIds.length) setCleanup(sourceIds);
        },
      }),
    [workspaceId],
  );
  const hygiene = useHygiene(invoke, workspaceId, active, refreshKey);
  // Layout, columns and sorting are remembered per workspace library.
  const [viewState, setViewState] = useDatabaseViewState(`library:${workspaceId}`, {
    layout: (() => {
      try {
        return localStorage.getItem("key.library.view") === "table" ? "table" : "list";
      } catch {
        return "list";
      }
    })(),
    columns: legacyColumnSettings(workspaceId),
    sorts: DEFAULT_SORTS,
  });
  // S5: the title column's Wrap text and Preview on hover apply to the list rows too.
  const titleColumn = viewState.columns.find((c) => c.id === "title");
  const libraryRow = useTokenPx("--kx-row-h-library", 56);
  const sorts = viewState.sorts.length ? viewState.sorts : DEFAULT_SORTS;
  const listRef = useRef<DatabaseViewHandle>(null);
  // Grouping (table and list): by a built-in field or a property, such as a formula's result.
  const groupFields = useMemo<[string, string][]>(
    () => [...SOURCE_GROUPS, ...definitions.filter((d) => d.type !== "multiselect").map<[string, string]>((d) => [`property:${d.name}`, d.name]), ...pluginGroupFields(pluginColumns)],
    [definitions, pluginColumns],
  );
  const group = viewState.layout !== "grid" && groupFields.some(([id]) => id === viewState.group) ? viewState.group : undefined;
  // Details panel width: dragged live through a CSS variable, saved when released.
  const libraryRef = useRef<HTMLElement>(null);
  const [inspectorWidth, setInspectorWidth] = useState(() => {
    try {
      return Number(localStorage.getItem("key.library.inspectorWidth")) || DEFAULT_INSPECTOR;
    } catch {
      return DEFAULT_INSPECTOR;
    }
  });
  const [libraryWidth, setLibraryWidth] = useState(0);
  useEffect(() => {
    const el = libraryRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setLibraryWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  // Too narrow for list and details side by side: details float over the list (search results,
  // several selected) or, in the list, table and grid, open inline under the row (L11).
  const overlay = libraryWidth > 0 && libraryWidth - inspectorWidth < MIN_LIST;
  // L11: the inline details were closed (a second click, Space or Esc); a click on another row
  // opens them again there, ↑/↓ keep them as they are.
  const [inlineClosed, setInlineClosed] = useState(false);
  const clampWidth = (width: number) => {
    const room = (libraryRef.current?.clientWidth ?? 1200) - (overlay ? 48 : MIN_LIST);
    return Math.round(Math.max(MIN_INSPECTOR, Math.min(MAX_INSPECTOR, room, width)));
  };
  const commitWidth = (width: number) => {
    const next = clampWidth(width);
    setInspectorWidth(next);
    try {
      localStorage.setItem("key.library.inspectorWidth", String(next));
    } catch {}
  };
  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const root = libraryRef.current;
    if (!root || e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startWidth = root.querySelector<HTMLElement>(".kx-inspector")?.offsetWidth ?? inspectorWidth;
    let width = startWidth;
    let frame = 0;
    root.dataset.resizing = "true";
    const move = (ev: PointerEvent) => {
      width = clampWidth(startWidth + (startX - ev.clientX));
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => root.style.setProperty("--kx-inspector-width", `${width}px`));
    };
    const end = () => {
      cancelAnimationFrame(frame);
      delete root.dataset.resizing;
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      commitWidth(width);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  };
  const searchInput = useRef<HTMLTextAreaElement>(null);
  const request = useRef(0);
  const loadingMore = useRef(false);

  // Sidebar selection drives the collection and scope.
  useEffect(
    () =>
      onLibrarySelection((s) => {
        if (s.workspaceId !== workspaceId) return;
        setCollectionId(s.collectionId);
        setScope(s.scope ?? "all");
        setText("");
        if (s.filters) setFilters(s.filters);
      }),
    [workspaceId],
  );
  useEffect(() => {
    if (!active) return;
    try {
      localStorage.setItem("key.library.last", workspaceId);
    } catch {}
  }, [active, workspaceId]);

  const query = useMemo(
    // "Recently read" lists the latest read first, whatever the view sorts by.
    () => ({ collectionId: collectionId ?? null, scope, kind: kind ?? null, tag: tag ?? null, filters: storeFilters(filters), text: null, sort: sorts[0].field, descending: sorts[0].descending, sorts: scope === "recent" ? [{ field: "lastRead", descending: true }] : sorts, group: group ?? null }),
    [collectionId, scope, kind, tag, filters, sorts, group],
  );

  const listKey = useRef(`list:${Math.random().toString(36).slice(2)}`);
  const load = useCallback(
    async (offset = 0) => {
      const id = ++request.current;
      if (!offset) setLoading(true);
      try {
        const [page, nextFacets] = await Promise.all([
          // A newer filter or sort replaces (and stops) a first page still being counted.
          libraryAction("library.source.list", { ...query, offset, limit: PAGE, workspaceId }, offset ? undefined : { supersede: `${listKey.current}:list` }),
          offset ? Promise.resolve(undefined) : libraryAction("library.source.facets", { ...query, kind: null, tag: null, workspaceId }, { supersede: `${listKey.current}:facets` }),
        ]);
        if (id !== request.current) return;
        setItems((previous) => (offset ? [...previous, ...page.items] : page.items));
        if (!offset) setGroups(page.groups);
        setTotal(page.total);
        setCounts(page.counts);
        if (nextFacets) setFacets(nextFacets);
        setError("");
      } catch (e) {
        if (id === request.current) setError(String(e));
      } finally {
        if (id === request.current) setLoading(false);
        loadingMore.current = false;
      }
    },
    [invoke, query, workspaceId],
  );
  const loadCollections = useCallback(() => {
    void libraryAction("library.collection.list", { workspaceId }).then(setCollections).catch(() => {});
  }, [invoke, workspaceId]);

  useEffect(() => {
    if (!active) return;
    void load(0);
  }, [load, active, refreshKey]);
  useEffect(() => {
    if (!active) return;
    loadCollections();
    return onLibraryChanged(() => {
      loadCollections();
      reloadDefinitions();
      void load(0);
    });
  }, [active, loadCollections, load, reloadDefinitions]);
  // Definitions can change in other tabs or through the agent; refresh when the inspector opens.
  useEffect(() => {
    if (active && focusId) reloadDefinitions();
  }, [active, focusId, reloadDefinitions]);

  // Indexing progress: the status poll speeds up while anything is in flight; rows refresh gently.
  const status = useLibraryStatus(invoke, workspaceId, active);
  const activity = status?.activity;
  const knownCount = useRef<number | undefined>(undefined);
  const lastRefresh = useRef(0);
  const wasWorking = useRef(false);
  useEffect(() => {
    if (!status || search) return;
    // Sources added elsewhere (another window, the agent, a direct import) appear without a reload.
    const known = knownCount.current;
    knownCount.current = status.counts.all;
    if (known !== undefined && known !== status.counts.all) return void load(0);
    // One more refresh when indexing settles, so the last results show. Metadata lookups
    // announce themselves (`library-sources-changed`, below).
    const working = !!status.busy || status.counts.indexing > 0;
    const settled = wasWorking.current && !working;
    wasWorking.current = working;
    if (settled || (working && Date.now() - lastRefresh.current > 3000)) {
      lastRefresh.current = Date.now();
      void libraryAction("library.source.list", { ...query, offset: 0, limit: Math.max(PAGE, items.length), workspaceId })
        .then((page) => {
          setItems(page.items);
          setGroups(page.groups);
          setCounts(page.counts);
        })
        .catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);
  // The host says (throttled) when background lookups filled sources in: the rows refresh.
  const refreshRows = useRef<() => void>(() => {});
  refreshRows.current = () => {
    if (search) return;
    void libraryAction("library.source.list", { ...query, offset: 0, limit: Math.max(PAGE, items.length), workspaceId })
      .then((page) => {
        setItems(page.items);
        setGroups(page.groups);
        setCounts(page.counts);
      })
      .catch(() => {});
  };
  useEffect(() => {
    if (!active) return;
    return bridge().on("library-sources-changed", (payload) => {
      if ((payload as { workspaceId?: string } | undefined)?.workspaceId === workspaceId) refreshRows.current();
    });
  }, [active, workspaceId]);
  // Indexing follows the user: what they open, select and scroll to is read first.
  const prioritize = useCallback(
    (ids: string[], reason: "opened" | "selected" | "visible") => {
      if (ids.length) void libraryAction("search.index.prioritize", { ids, reason, workspaceId }).catch(() => {});
    },
    [invoke, workspaceId],
  );
  // The window's status bar shows the count, the selection and (when nothing is being
  // indexed; the bar's own work item covers that) how much is searchable.
  const matching = search?.result?.hits.length ?? 0;
  const duplicateCount = hygiene.duplicates?.count ?? 0;
  const flagged = hygiene.retractions?.unseen ?? 0;
  useStatusItems(viewId, [
    // Quiet notices, only when there is something: possible duplicates, newly flagged retractions.
    ...(duplicateCount > 0
      ? [{ id: "duplicates", label: `${duplicateCount.toLocaleString()} possible ${duplicateCount === 1 ? "duplicate" : "duplicates"}`, icon: "layers", priority: 40, title: "Review possible duplicates" }]
      : []),
    ...(flagged > 0
      ? [{ id: "retractions", label: `${flagged} newly retracted`, icon: "retracted", tone: "warning" as const, priority: 45, title: "Sources in your library were retracted or flagged. Click to see them." }]
      : []),
    {
      id: "count",
      label: search ? `${matching.toLocaleString()} matching ${matching === 1 ? "source" : "sources"}` : `${total.toLocaleString()} ${total === 1 ? "item" : "items"}`,
      text: true,
      priority: 60,
    },
    ...(selected.size > 1 ? [{ id: "selected", label: `${selected.size.toLocaleString()} selected`, text: true, priority: 55 }] : []),
    // A Find PDFs run shows in its panel, its card or the bar's own item (org.key.pdf).
    ...(status && !isActive(activity) && !activity?.paused
      ? [{ id: "searchable", label: `${status.counts.ready.toLocaleString()} searchable`, icon: "indexing", text: true, priority: 30, title: "Sources searchable by their full text" }]
      : []),
  ], (id) => {
    if (id === "duplicates") setScope("duplicates");
    if (id === "retractions") {
      setScope("retracted");
      hygiene.markSeen();
    }
  });
  const pauseIndexing = (paused: boolean) => void libraryAction("search.index.control", { action: paused ? "pause" : "resume", workspaceId });

  // While searching, selection, arrow keys and bulk actions work on the results, in the
  // order of their sections (collapsed sections left out).
  const { collapsed: collapsedGroups } = useCollapsedGroups();
  const rows = useMemo(
    () =>
      search?.result
        ? searchGroups().filter((g) => !collapsedGroups.includes(g)).flatMap((g) => search.result!.hits.filter((h) => hitGroup(h) === g).flatMap((h) => (h.source ? [h.source] : [])))
        : items,
    [search?.result, items, collapsedGroups],
  );
  useEffect(() => {
    const source = rows.find((s) => s.id === focusId);
    if (source && waitingToIndex(source)) prioritize([source.id], "selected");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId, prioritize]);
  // Keep the inspector in step with the focused row.
  useEffect(() => {
    if (!focusId) return setInspector(undefined);
    const row = rows.find((s) => s.id === focusId);
    if (row) setInspector(row);
  }, [focusId, rows]);
  // L11: in a narrow list, table or grid the focused source's details open under it.
  const inline = overlay && scope !== "duplicates";
  const inlineOpen = inline && !inlineClosed && selected.size <= 1 && !!inspector && inspector.id === focusId;
  const inlineId = `kx-library-inline-${workspaceId}`;
  // Space opens and closes them. Quick Look's Space is a capture listener on the document, so
  // this one listens on the window, which hears the key first (⌘Y still previews).
  const inlineToggle = useRef<() => boolean>(() => false);
  inlineToggle.current = () => {
    if (!inline || !focusId || selected.size > 1) return false;
    setInlineClosed(inlineOpen);
    return true;
  };
  useEffect(() => {
    if (!active || !inline) return;
    const space = (e: KeyboardEvent) => {
      if (e.key !== " " || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (!target?.closest?.(".kx-library [role='listbox']") || target.closest("input, textarea, select, button, [contenteditable='true'], .ProseMirror")) return;
      if (!libraryRef.current?.contains(target) || !inlineToggle.current()) return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", space, true);
    return () => window.removeEventListener("keydown", space, true);
  }, [active, inline]);

  // Rows on screen are indexed first; nearing the end loads the next page.
  const [range, setRange] = useState<[number, number]>([0, -1]);
  const onScreen = (search ? rows.slice(0, 20) : items.slice(range[0], range[1] + 1))
    .filter((s): s is Source => !!s && waitingToIndex(s))
    .map((s) => s.id)
    .join(",");
  useEffect(() => {
    if (!onScreen) return;
    const t = setTimeout(() => prioritize(onScreen.split(",").slice(0, 40), "visible"), 600);
    return () => clearTimeout(t);
  }, [onScreen, prioritize]);
  useEffect(() => {
    if (range[1] > items.length - 40 && items.length < total && !loadingMore.current) {
      loadingMore.current = true;
      void load(items.length);
    }
  }, [range, items.length, total, load]);
  const zotero = useZoteroSync(invoke, workspaceId);
  const sourceColumns = useSourceColumns({
    definitions,
    collections,
    zotero,
    reading: { invoke, workspaceId },
    onCommit: (source, name, value) =>
      void patchSource(workspaceId, source.id, { properties: { [name]: value } }).then(updateSource),
    onEditProperty: (definition) => setSheet({ mode: "edit", definition, targets: [] }),
  });
  const pluginTableColumns = usePluginTableColumns(pluginColumns, pluginValues);
  const columns = useMemo(() => (pluginTableColumns.length ? [...sourceColumns, ...pluginTableColumns] : sourceColumns), [sourceColumns, pluginTableColumns]);
  // Shown plugin columns read their values for the table's rows on screen (and a few around).
  const pluginKeys = viewState.layout === "table" && !search ? shownPluginKeys(pluginColumns, viewState.columns) : [];
  const pluginIds = pluginKeys.length ? items.slice(Math.max(0, range[0] - 20), range[1] + 21).map((s) => s.id) : [];
  usePluginValueLoader(pluginValues, workspaceId, pluginIds, pluginKeys, refreshKey);
  useEffect(() => {
    const changed = (e: Event) => {
      const { workspaceId: ws, id, key, value } = (e as CustomEvent<{ workspaceId: string; id: string; key: string; value: unknown }>).detail;
      if (ws === workspaceId) pluginValues.set(id, key, value);
    };
    window.addEventListener(PLUGIN_FIELD_CHANGED, changed);
    return () => window.removeEventListener(PLUGIN_FIELD_CHANGED, changed);
  }, [workspaceId, pluginValues]);

  // Search follows typing: metadata and full text together, newest request wins.
  const searchRequest = useRef(0);
  // A newer keystroke's search replaces this view's older one still waiting for the host.
  const searchKey = useRef(`search:${Math.random().toString(36).slice(2)}`);
  const runSearch = useCallback(
    async (value: string, limit = 60) => {
      const id = ++searchRequest.current;
      const terms = filterTerms(filters);
      setSearch((previous) => ({ query: value, result: previous?.result, busy: true, limit, terms }));
      try {
        const result = await libraryAction(
          "library.source.search",
          { text: value, collectionId: collectionId ?? null, scope, kind: kind ?? null, tag: tag ?? null, filters: storeFilters(filters), limit, passagesPerSource: 3, workspaceId },
          { supersede: searchKey.current },
        );
        if (id === searchRequest.current) setSearch({ query: value, result, busy: false, limit, terms });
      } catch (e) {
        // Shown in place of the results, so a failed search never looks like it is still loading.
        if (id === searchRequest.current)
          setSearch({ query: value, busy: false, limit, error: String(e).replace(/^Error: (Error invoking remote method '[^']+': )?(Error: )?/, "") });
      }
    },
    [invoke, workspaceId, collectionId, scope, kind, tag, filters],
  );
  useEffect(() => {
    const value = text.trim();
    if (!value) {
      ++searchRequest.current;
      setSearch(undefined);
      return;
    }
    const t = setTimeout(() => void runSearch(value), 180);
    return () => clearTimeout(t);
  }, [text, runSearch]);

  const updateSource = (source: Source) => {
    setItems((list) => list.map((s) => (s.id === source.id ? source : s)));
    setSearch((current) =>
      current?.result
        ? { ...current, result: { ...current.result, hits: current.result.hits.map((h) => (h.sourceId === source.id ? { ...h, source } : h)) } }
        : current,
    );
    setInspector(source);
  };
  const selection = selected.size ? [...selected] : focusId ? [focusId] : [];
  // The inspector and ⌘K act on the selected sources. A click or arrow publishes again even
  // when the rows are the same: the pane taking focus may have reset the window's selection.
  const [picks, setPicks] = useState(0);
  const selectionKey = `${selection.join(",")}|${picks}`;
  useEffect(() => {
    if (!active) return;
    const known = new Map<string, Source>([...items, ...(search?.result?.hits.map((h) => h.source).filter((x): x is Source => !!x) ?? [])].map((x) => [x.id, x]));
    const chosen = selection.map((id) => known.get(id)).filter((x): x is Source => !!x);
    if (chosen.length) selectItems(chosen.map(sourceItem));
  }, [selectionKey, active]);
  // Clicks and arrows select as every list does (list-selection.ts, shared with the Inbox).
  const applySelection = (next: ListSelection) => {
    setPicks((n) => n + 1);
    setSelected(next.selected);
    setAnchor(next.anchor);
    setFocusId(next.focus);
  };
  useUiView(viewId, {
    workspaceId,
    visible: () => active && visibleActionView(libraryRef.current),
    selection: () => ({ kind: "source", ids: [...selection] }),
    setSelection: ids => {
      if (loading || search?.busy) throw new ActionRunError({ action: "ui.selection.set", code: "target_unavailable", message: "Wait for this library query to finish" });
      const known = new Set(rows.map(row => row.id));
      if (ids.some(id => !known.has(id))) throw new ActionRunError({ action: "ui.selection.set", code: "invalid_params", message: "Every selected id must be a loaded row in this library query" });
      flushSync(() => {
        applySelection({ selected: new Set(ids.length > 1 ? ids : []), anchor: ids[0], focus: ids.at(-1) });
        if (!ids.length) selectItems([]);
      });
      return { kind: "source", ids: [...ids] };
    },
  });
  // L11: a plain click on the open row closes its details; on another row it opens them there.
  // (Only a real first click: the list's ↑/↓ arrive here too, with no click count.)
  const inlineClick = (id: string, event: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; button?: number; detail?: number }) => {
    if (!inline || event.detail !== 1 || event.shiftKey || event.metaKey || event.ctrlKey || event.button !== 0) return;
    setInlineClosed(id === focusId && !selected.size ? inlineOpen : false);
  };
  const select = (id: string, event: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }) =>
    applySelection(clickSelection({ selected, anchor, focus: focusId }, rows.map((s) => s.id), id, event));
  const move = (delta: number, extend: boolean) => {
    const order = rows.map((s) => s.id);
    if (!order.length) return;
    const nextState = moveSelection({ selected, anchor, focus: focusId }, order, delta, extend);
    applySelection(nextState);
    const index = order.indexOf(nextState.focus!);
    const next = rows[index];
    if (search) document.querySelector(`[data-hit="${CSS.escape(next.id)}"]`)?.scrollIntoView({ block: "nearest" });
    else listRef.current?.scrollToIndex(index);
  };

  useNavigation(libraryRef, { perform(intent) {
    if (intent.type === "move" && ["up", "down"].includes(intent.direction)) { move(intent.direction === "down" ? intent.count : -intent.count, intent.extend); return true; }
    if (intent.type === "edge") { const id = intent.end ? rows.at(-1)?.id : rows[0]?.id; if (id) { const at = rows.findIndex(row => row.id === focusId); move((intent.end ? rows.length - 1 : 0) - at, intent.extend); } return true; }
    if (intent.type === "search") { searchInput.current?.focus(); return true; }
    if (intent.type === "open") { const source = rows.find(row => row.id === focusId); if (source) open(source); return true; }
    if (intent.type === "operator" && intent.operator === "copy") { window.dispatchEvent(new CustomEvent("key:command", { detail: "copy-link" })); return true; }
    // Existing trash/history paths retain the same journal and undo behavior.
    if (intent.type === "operator" && intent.operator === "delete") { if (selection.length && scope !== "trashed") void trash(selection); return true; }
    return false;
  } });

  const trash = async (ids: string[], trashed = true) => {
    await libraryAction("library.source.trash", { ids, trashed, workspaceId });
    // Restoring brings the items back selected, so the inspector reopens where it was.
    setSelected(trashed || ids.length === 1 ? new Set() : new Set(ids));
    setFocusId(trashed ? undefined : ids[0]);
    await load(0);
    libraryChanged();
    setToast({
      text: trashed ? `Moved ${ids.length} ${ids.length === 1 ? "item" : "items"} to Trash` : `Restored ${ids.length}`,
      undo: trashed ? () => void trash(ids, false) : undefined,
    });
  };
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(undefined), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  const open = (source: Source) => {
    if (source.trashedAt) return;
    if (waitingToIndex(source)) prioritize([source.id], "opened");
    onOpen(source);
  };
  /** The file or link itself, outside Key (videos, web pages, other files). */
  const openExternal = (source: Source) => {
    if (source.filePath && source.kind === "pdf") onOpen(source);
    else if (source.filePath) void openFile(source.filePath, workspaceId).catch((e) => setError(String(e)));
    else if (source.url) window.open(source.url, "_blank");
    else if (source.doi) window.open(`https://doi.org/${source.doi}`, "_blank");
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.defaultPrevented) return;
    // Typing anywhere (fields, the note editor) never triggers list shortcuts.
    if ((e.target as HTMLElement).closest("input, textarea, select, [contenteditable='true']")) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      move(e.key === "ArrowDown" ? 1 : -1, e.shiftKey);
    } else if (e.key === "Enter" && focusId) {
      const source = rows.find((s) => s.id === focusId);
      if (source) open(source);
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a") {
      e.preventDefault();
      setSelected(new Set(rows.map((s) => s.id)));
    } else if ((e.key === "Backspace" || e.key === "Delete") && selection.length && scope !== "trashed") {
      e.preventDefault();
      void trash(selection);
    } else if (e.key === "Escape") {
      if (inlineOpen) setInlineClosed(true);
      else if (selected.size) setSelected(new Set());
      else if (search) setText("");
      else setFocusId(undefined);
    }
  };
  // ⌘Z / ⇧⌘Z undo and redo library operations (edits, tags, collections, trash, merges)
  // when no text field has the focus; fields keep their own undo.
  useEffect(() => {
    if (!active) return;
    const step = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== "z") return;
      const target = e.target as HTMLElement | null;
      if (target?.closest?.("input, textarea, select, [contenteditable='true'], [contenteditable=''], .cm-editor, .ProseMirror")) return;
      if (!libraryRef.current?.isConnected || document.querySelector(".key-global-drawer")) return;
      e.preventDefault();
      void stepJournal(invoke, workspaceId, !e.shiftKey)
        .then((text) => {
          setToast({ text: text ?? "" });
          void load(0);
          libraryChanged();
        })
        .catch((error) => setError(String(error)));
    };
    document.addEventListener("keydown", step);
    return () => document.removeEventListener("keydown", step);
  }, [active, invoke, workspaceId, load]);
  useEffect(() => {
    if (!active) return;
    const focusSearch = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        searchInput.current?.focus();
        searchInput.current?.select();
      }
    };
    document.addEventListener("keydown", focusSearch);
    return () => document.removeEventListener("keydown", focusSearch);
  }, [active]);

  const importDropped = async (data: DataTransfer) => {
    // A bibliography file opens the import sheet instead of becoming a source.
    // (While org.key.citations is off there is no import sheet: the file is added as a source.)
    const sheets = citationsExport();
    const bibliography = sheets && [...data.files].map((file) => bridge().pathForFile(file)).find((path) => path && sheets.isBibliographyPath(path));
    if (sheets && bibliography) return sheets.openImport({ workspaceId, collectionId, paths: [bibliography] });
    try {
      const added = await importDrop(invoke, workspaceId, data, collectionId);
      if (!added.length) return;
      await load(0);
      libraryChanged();
      setToast({ text: `Added ${added.length} ${added.length === 1 ? "source" : "sources"}` });
    } catch (e) {
      setError(String(e));
    }
  };
  // Dragged sources go to collections (by id) and anywhere items go: canvases, notes.
  const dragSources = (source: Source, e: React.DragEvent) => {
    const ids = selected.has(source.id) ? [...selected] : [source.id];
    const byId = new Map(items.map((s) => [s.id, s]));
    const files = ids.map((id) => byId.get(id)?.filePath).filter((path): path is string => !!path);
    // ⌥-drag takes the files themselves out of the app (to Finder, Mail …).
    if (e.altKey && files.length) {
      e.preventDefault();
      // Files Key stores itself go out under their readable names.
      void readablePaths(workspaceId, ids, files).then((paths) => bridge().startFileDrag(paths));
      return;
    }
    e.dataTransfer.setData(SOURCE_DRAG_TYPE, JSON.stringify(ids));
    setItemDrag(e.dataTransfer, ids.map((id) => sourceItem(byId.get(id) ?? { id, title: "", kind: "" })));
    // Dropped into another app's text, a source is its reference in the chosen style (rendered
    // when the row was pressed; a drag's data cannot wait for the host).
    const refs = citationsCopy()?.preparedReferences(workspaceId, ids);
    const cited = ids.map((id) => byId.get(id)).filter((x): x is Source => !!x);
    if (refs) {
      e.dataTransfer.setData("text/plain", refs.text);
      e.dataTransfer.setData("text/html", refs.html);
    } else if (cited.length) e.dataTransfer.setData("text/plain", cited.map((x) => x.title || "Untitled").join("\n"));
    e.dataTransfer.effectAllowed = "copyMove";
  };

  // Results only re-render when they change, not on every keystroke; handlers stay stable.
  const latest = useRef({ select, open, runSearch, onOpenHit, onOpenNote, search, inlineClick });
  latest.current = { select, open, runSearch, onOpenHit, onOpenNote, search, inlineClick };
  const resultHandlers = useMemo<ResultHandlers>(
    () => ({
      onPointer: (id, e) => { latest.current.inlineClick(id, e); latest.current.select(id, e); },
      onOpen: (source) => latest.current.open(source),
      onOpenNote: (note) => latest.current.onOpenNote(note),
      onMore: () => {
        const current = latest.current.search;
        if (current) void latest.current.runSearch(current.query, current.limit + 120);
      },
      onOpenPassage: (hit, passage) => {
        const media=seam<MediaSources>("org.key.media.sources");
        if(media&&hit.source&&(hit.source.kind==="image"||hit.source.kind==="video")) {void media.open(workspaceId,hit.sourceId,passage.anchor||(passage.startSeconds!=null?`t=${passage.startSeconds}`:undefined),hit.title).catch(e=>setError(String(e)));return;}

        const current = latest.current.search;
        if (!current) return;
        latest.current.onOpenHit({
          source: hit,
          passage,
          query: current.query,
          results: (current.result?.hits ?? []).flatMap((h) =>
            h.passages.filter((p) => p.page !== null).map((p) => ({ id: p.id, documentHash: h.documentHash, documentTitle: h.title, page: p.page })),
          ),
        });
      },
    }),
    [invoke,workspaceId],
  );

  // A clicked tag, author, year … joins the search's filter tokens.
  const addFilter = useCallback((filter: SearchFilter) => setFilters((current) => withFilter(current, filter)), []);
  const collectionName = collections.find((c) => c.id === collectionId)?.name;
  const title =
    scope === "trashed"
      ? "Trash"
      : scope === "duplicates"
        ? "Duplicates"
        : scope === "retracted"
          ? "Retracted"
          : collectionName ?? (scope === "starred" ? "Starred" : scope === "unfiled" ? "Unfiled" : scope === "attention" ? "Needs attention" : scope === "toread" ? "To read" : scope === "recent" ? "Recently read" : scope === "lists" ? "Reading lists" : "All sources");

  /** An empty reference to fill in by hand, shown in the details panel. */
  const newBlank = async () => {
    const source = await libraryAction("library.source.create", { source: { kind: "reference", itemType: "article", title: "", collections: collectionId ? [collectionId] : [] }, workspaceId });
    await load(0);
    setFocusId(source.id);
    setInspector(source);
  };

  return (
    <FilterLinks.Provider value={addFilter}>
    <FillCellsProvider invoke={invoke} workspaceId={workspaceId} version={items}>
    <section
      ref={libraryRef}
      className={`kx-library ${dropping ? "dropping" : ""}`}
      data-overlay={overlay}
      // A narrow list puts the search and Add on their own row, so the field has room to wrap.
      data-stacked={libraryWidth > 0 && libraryWidth - (!overlay && (inspector || selected.size > 1) ? inspectorWidth : 0) < STACK_HEAD}
      style={{ "--kx-inspector-width": `${inspectorWidth}px` } as React.CSSProperties}
      aria-label="Library"
      onKeyDown={onKeyDown}
      onPaste={(e)=>{if((e.target as HTMLElement).closest("input,textarea,[contenteditable=true]"))return;if(e.clipboardData.files.length||/^https?:\/\/\S+$/i.test(e.clipboardData.getData("text/plain").trim())){e.preventDefault();void importDropped(e.clipboardData);}}}
      onDragOver={(e) => {
        if (hasExternalDrop(e.dataTransfer)) {
          e.preventDefault();
          setDropping(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropping(false);
      }}
      onDrop={(e) => {
        setDropping(false);
        if (hasExternalDrop(e.dataTransfer)) {
          e.preventDefault();
          void importDropped(e.dataTransfer);
        }
      }}
    >
      <div className="kx-library-main">
        <header className="kx-page-head">
          <div className="kx-page-title">
            <div className="key-library-breadcrumb">
              {workspaceName}
              {collectionName ? " · Collection" : ""}
              {zotero && (collectionId ? collections.some((c) => c.id === collectionId && isZoteroCollection(c)) : scope === "all") && (
                <span className="kx-library-zotero" title={syncTitle(zotero, collectionId ? "Collection" : "Library")}>
                  {" · "}
                  <ZoteroMark status={zotero} what={collectionId ? "Collection" : "Library"} size={10} />
                  Synced with Zotero
                </span>
              )}
            </div>
            <h1>{title}</h1>
          </div>
          <OverflowToolbar label="Library actions" className="kx-page-actions">
            <OverflowItem id="search" priority={0} grow minWidth={124} label="Search" className="kx-search-item">
            <SearchField
              invoke={invoke}
              workspaceId={workspaceId}
              view={{ collectionId: collectionId ?? null, scope, kind: kind ?? null, tag: tag ?? null }}
              text={text}
              onText={setText}
              filters={filters}
              onFilters={setFilters}
              onAddIdentifier={(id) => setAdding(id.value)}
              busy={search?.busy}
              inputRef={searchInput}
              onSubmit={() => {
                const first = search?.result?.hits[0];
                if (first) {
                  setSelected(new Set());
                  setFocusId(first.sourceId);
                }
              }}
              onArrowIntoResults={() => {
                const first = search?.result?.hits[0]?.sourceId ?? items[0]?.id;
                if (!first) return;
                setSelected(new Set());
                setFocusId(first);
                document.querySelector<HTMLElement>(search ? ".kx-results" : ".kx-list")?.focus();
              }}
            />
            </OverflowItem>
            <OverflowItem id="media" priority={2} collapse="icon" label={media ? "Add web or media…" : "Add web page…"} icon={<Icon name="globe" size={13} />}>
            <AddAddress workspaceId={workspaceId} collectionId={collectionId} onAdded={source=>{void load(0);onOpen(source);}} />
            </OverflowItem>
            <OverflowItem id="add" priority={0} collapse="icon" label="Add">
            <AddMenu
              onAdd={() => setAdding("")}
              onFiles={() =>
                void shellUi
                  .addFiles(workspaceId, collectionId)
                  .then((created) => {
                    if (created.length) {
                      void load(0);
                      libraryChanged();
                    }
                  })
                  .catch((e) => setError(String(e)))
              }
              onBlank={() => void newBlank()}
              onZotero={() => window.dispatchEvent(new CustomEvent("key:open-zotero"))}
              onExport={exportSheets ? () => exportSheets.open({ workspaceId, collectionId, ids: selected.size ? [...selected] : undefined }) : undefined}
            />
            </OverflowItem>
          </OverflowToolbar>
        </header>

        <div className="kx-filter-bar" data-searching={!!search}>
          <div className="kx-filter-line">
            <OverflowTabs
              className="kx-scope-tabs"
              label="Library views"
              value={scope}
              onChange={setScope}
              tabs={scopes.flatMap(([value, label]) => {
                const count =
                  value === "all" ? counts?.all : value === "trashed" ? counts?.trashed : value === "starred" ? counts?.starred : value === "unfiled" ? counts?.unfiled : value === "retracted" ? counts?.retracted : value === "toread" ? counts?.toRead : value === "recent" ? counts?.recent : value === "lists" ? readingListCount : value === "duplicates" ? duplicateCount : counts?.attention;
                if (value !== "all" && value !== "trashed" && !count && scope !== value) return [];
                return [{ id: value, label, badge: count ? count.toLocaleString() : undefined }];
              })}
            />
            {!search && scope !== "duplicates" && scope !== "lists" && (
              <div className="kx-controls-end">
                <DatabaseToolbar
                  state={{ ...viewState, sorts }}
                  onChange={setViewState}
                  columns={columns}
                  sortFields={[...SOURCE_SORTS, ...definitions.map<[string, string]>((d) => [`property:${d.name}`, d.name]), ...pluginSortFields(pluginColumns)]}
                  groupFields={groupFields}
                  columnFooter={
                    <button onClick={() => setSheet({ mode: "new", targets: [] })}>
                      <Icon name="plus" size={13} /> New property…
                    </button>
                  }
                />
              </div>
            )}
          </div>
          {facets.kinds.length > 1 ? (
            // One line of kind chips: those that do not fit go into "+N", a narrow pane gets one
            // Filters pop-up; the Tags chip always stays beside them.
            <ChipRow
              className="kx-facet-bar"
              label="Kinds"
              buttonIcon={<Icon name="filter" size={12} />}
              chips={[
                ...facets.kinds.map((k) => ({
                  id: k.value,
                  label: KIND_LABEL[k.value] ?? k.value,
                  icon: <Icon name={sourceKindIcon(k.value)} size={12} />,
                  count: k.count.toLocaleString(),
                  pressed: kind === k.value,
                  onToggle: () => setKind(kind === k.value ? undefined : k.value),
                })),
                // Full text to read, whatever its kind: a PDF or a saved web page (or both).
                {
                  id: "fulltext",
                  label: "Full text",
                  title: "Sources with a PDF or a saved web page to read",
                  icon: <Icon name="readingMode" size={12} />,
                  pressed: filters.some((f) => f.field === "hasFullText" && !f.negate),
                  onToggle: () =>
                    setFilters((current) =>
                      current.some((f) => f.field === "hasFullText") ? current.filter((f) => f.field !== "hasFullText") : [...current, { field: "hasFullText", value: "true", label: "Full text", scope: "" }],
                    ),
                },
              ]}
              extra={facets.tags.length > 0 && <TagPicker tags={facets.tags} value={tag} onChange={setTag} onManage={() => setTagManager(true)} />}
            />
          ) : (
            facets.tags.length > 0 && (
              <div className="kx-facet-bar">
                <TagPicker tags={facets.tags} value={tag} onChange={setTag} onManage={() => setTagManager(true)} />
              </div>
            )
          )}
        </div>
        <ModelDownloadCard invoke={invoke} workspaceId={workspaceId} active={active} compact />
        <ActivityBanner status={status} minimum={12} onPause={pauseIndexing} />
        {error && (
          <div className="kx-banner kx-banner-error" role="alert">
            <span>{error}</span>
            <button onClick={() => setError("")}>Dismiss</button>
          </div>
        )}

        {search ? (
          <SearchResults search={search} focusId={focusId} selected={selected} handlers={resultHandlers}
            inline={inline ? { openId: inlineOpen ? focusId : undefined, id: inlineId, render: (source) => <InlineDetail item={{ kind: "source", id: source.id, title: source.title || "Untitled" }} onOpen={() => open(source)} invoke={invoke} workspaceId={workspaceId} /> } : undefined}
          />
        ) : scope === "lists" && readingUi ? (
          <readingUi.ListsView invoke={invoke} workspaceId={workspaceId} onOpen={(id, title) => openItemAt({ kind: "source", id }, "tab", title, workspaceId, invoke)} />
        ) : scope === "duplicates" ? (
          <DuplicatesView invoke={invoke} workspaceId={workspaceId} onChanged={() => void load(0)} onToast={(text) => setToast({ text })} onCleanup={() => setCleanup("all")} />
        ) : (
          <DatabaseView
            listRowHeight={titleColumn?.wrap ? wrappedRowHeight(libraryRow) : undefined}
            rowAttrs={(source: Source) => itemAttrs({ kind: "source", id: source.id, title: source.title || "Untitled" })}
            ref={listRef}
            rows={items}
            rowId={(source) => source.id}
            state={{ ...viewState, sorts }}
            onChange={setViewState}
            columns={columns}
            label={`${title}, ${total} items`}
            empty={!loading && <EmptyState scope={scope} inCollection={!!collectionId} filtered={!!(kind || tag || filters.length)} onAdd={() => void shellUi.addFiles(workspaceId, collectionId).then(() => void load(0))} />}
            isSelected={(source) => selected.has(source.id) || (!selected.size && focusId === source.id)}
            isFocused={(source) => focusId === source.id}
            onPointer={(source, e) => {
              citationsCopy()?.prepareReferences(workspaceId, [source.id]);
              inlineClick(source.id, e);
              select(source.id, e);
            }}
            onOpen={open}
            expansion={inline ? { rowId: inlineOpen ? focusId : undefined, id: inlineId, label: inspector?.title || "Untitled", render: (source) => <InlineDetail item={{ kind: "source", id: source.id, title: source.title || "Untitled" }} onOpen={() => open(source)} invoke={invoke} workspaceId={workspaceId} /> } : undefined}
            onDragStart={dragSources}
            onRange={(first, last) => setRange((r) => (r[0] === first && r[1] === last ? r : [first, last]))}
            renderCard={(source) => <SourceCard source={source} />}
            groupOf={group ? groupKey : undefined}
            renderGroup={(key) => {
              const value = JSON.parse(key) as unknown;
              const definition = group?.startsWith("property:") ? definitions.find((d) => `property:${d.name}` === group) : undefined;
              const count = groups?.find((g) => JSON.stringify(g.value ?? null) === key)?.count;
              return (
                <>
                  <span>{groupLabel(group ?? "", value, definition)}</span>
                  {count !== undefined && <span className="kx-count">{count.toLocaleString()}</span>}
                </>
              );
            }}
            renderListRow={(source, top, row) => (
              <SourceRow
                key={source.id}
                source={source}
                progress={jobProgress(activity, source.id) ?? referencesProgress(status?.references, source.id)}
                top={top}
                selected={row.selected}
                focused={row.focused}
                zotero={zotero}
                onPointer={(e) => {
                  citationsCopy()?.prepareReferences(workspaceId, [source.id]);
                  inlineClick(source.id, e);
                  select(source.id, e);
                }}
                onOpen={() => open(source)}
                onStar={() =>
                  void patchSource(workspaceId, source.id, { starred: !source.starred }).then(updateSource)
                }
                onDragStart={(e) => dragSources(source, e)}
                wrap={!!titleColumn?.wrap}
                preview={!!titleColumn?.preview}
                expanded={inline ? inlineOpen && focusId === source.id : undefined}
                controls={inlineId}
              />
            )}
          />
        )}

        {toast && (
          <div className="kx-toast kx-library-toast" role="status">
            <p className="kx-toast-text">{toast.text}</p>
            {toast.undo && (
              <div className="kx-toast-actions">
                <button onClick={() => { toast.undo?.(); setToast(undefined); }}>Undo</button>
              </div>
            )}
          </div>
        )}
        {dropping && (
          <div className="kx-drop-overlay">
            <Icon name="upload" size={28} />
            <strong>Drop to add to {collectionName ?? workspaceName}</strong>
            <span>PDFs, web pages, videos, audio and images are linked where they are.</span>
          </div>
        )}
      </div>
      {(inspector || selected.size > 1) && (
        <div
          className="kx-splitter"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize details"
          aria-valuenow={inspectorWidth}
          tabIndex={0}
          title="Drag to resize · double-click to reset"
          onPointerDown={startResize}
          onDoubleClick={() => commitWidth(DEFAULT_INSPECTOR)}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
              e.preventDefault();
              commitWidth(inspectorWidth + (e.key === "ArrowLeft" ? 24 : -24));
            }
          }}
        />
      )}
      {selected.size > 1 ? (
        // Several selected: their overview and every bulk control (SelectionPanel.tsx).
        <aside className="kx-inspector kx-inspector-page" aria-label="Selected sources">
          <SelectionPanel
            invoke={invoke}
            workspaceId={workspaceId}
            ids={[...selected]}
            loaded={rows.filter((s) => selected.has(s.id))}
            collections={collections}
            tagSuggestions={facets.tags}
            definitions={definitions}
            trashed={scope === "trashed"}
            onEdited={() => void load(0)}
            onClear={() => setSelected(new Set())}
            onMetadata={setMetadataIds}
            onMerge={setMergeIds}
            onTrash={(ids, trashed) => void trash(ids, trashed)}
            onDelete={async (ids) => {
              if (!window.confirm(`Delete ${ids.length} items permanently? Linked files stay on disk.`)) return;
              await libraryAction("library.source.delete", { ids, workspaceId });
              setSelected(new Set());
              await load(0);
            }}
            onOpen={(sources) => sources.forEach(open)}
            onFill={(targets) => setAgent({ targets })}
            onRetractionsChecked={() => {
              hygiene.reload();
              void load(0);
            }}
            onNewProperty={() => setSheet({ mode: "new", targets: rows.filter((s) => selected.has(s.id)) })}
          />
        </aside>
      ) : inspector && !inline && (
        // The details panel is the source's page, the same component as its own tab.
        <aside className="kx-inspector kx-inspector-page" aria-label="Source details">
          <SourceItemPage
            key={inspector.id}
            invoke={invoke}
            workspaceId={workspaceId}
            sourceId={inspector.id}
            side={{
              onChanged: (source) => {
                updateSource(source);
                if (source.collections.length !== inspector.collections.length || source.tags.join("\n") !== inspector.tags.join("\n")) libraryChanged();
              },
              onOpenPage: (source) => void shellUi.openSource({ workspaceId, sourceId: source.id, title: source.title || "Untitled", read: false }),
              onClose: () => setFocusId(undefined),
              progress: jobProgress(activity, inspector.id),
              onAgentFill: (name) => setAgent({ targets: [inspector], name }),
            }}
          />
        </aside>
      )}
      {sheet && (
        <PropertySheet
          state={sheet}
          invoke={invoke}
          workspaceId={workspaceId}
          definitions={definitions}
          onClose={() => setSheet(undefined)}
          onSaved={() => {
            reloadDefinitions();
            void load(0);
          }}
        />
      )}
      {agent && (
        <AgentFillSheet
          invoke={invoke}
          workspaceId={workspaceId}
          targets={agent.targets}
          propertyName={agent.name}
          onClose={() => setAgent(undefined)}
          onSaved={() => {
            reloadDefinitions();
            void load(0);
          }}
        />
      )}
      {tagManager && (
        <TagManagerSheet
          invoke={invoke}
          workspaceId={workspaceId}
          onClose={() => setTagManager(false)}
          onSaved={() => void load(0)}
        />
      )}
      {metadataIds && (
        <MetadataUpdateSheet
          invoke={invoke}
          workspaceId={workspaceId}
          ids={metadataIds}
          onClose={() => setMetadataIds(undefined)}
          onDone={(text) => {
            setMetadataIds(undefined);
            setToast({ text });
            void load(0);
          }}
        />
      )}
      {cleanup && (
        <CleanupSheet
          workspaceId={workspaceId}
          ids={cleanup === "all" ? undefined : cleanup}
          onClose={() => setCleanup(undefined)}
          onDone={(text) => {
            setCleanup(undefined);
            setToast({ text });
            void load(0);
          }}
        />
      )}
      {mergeIds && (
        <SourceMergeSheet
          invoke={invoke}
          workspaceId={workspaceId}
          ids={mergeIds}
          onClose={() => setMergeIds(undefined)}
          onDone={(op) => {
            setMergeIds(undefined);
            setSelected(new Set());
            if (op.entry) setToast({ text: op.entry.label });
            void load(0);
            libraryChanged();
          }}
        />
      )}
      {adding !== false && (
        <AddSheet
          initialText={adding}
          invoke={invoke}
          workspaceId={workspaceId}
          collectionId={collectionId}
          collectionName={collectionName}
          onClose={() => setAdding(false)}
          onAdded={(source) => {
            void load(0);
            setFocusId(source.id);
            setInspector(source);
            libraryChanged();
          }}
          onChanged={() => void load(0)}
          onBlank={() => void newBlank()}
        />
      )}
    </section>
    </FillCellsProvider>
    </FilterLinks.Provider>
  );
}

export function SourceRow({
  source,
  progress,
  top,
  selected,
  focused,
  zotero,
  onPointer,
  onOpen,
  onStar,
  onDragStart,
  wrap = false,
  preview = false,
  expanded,
  controls,
}: {
  /** S5: the title wraps over two lines; resting the pointer on the row opens Quick Look. */
  wrap?: boolean;
  preview?: boolean;
  /** L11: in a narrow library, whether its details are open under it (and their region's id). */
  expanded?: boolean;
  controls?: string;
  source: Source;
  progress?: { fraction?: number; label: string };
  top: number;
  selected: boolean;
  focused: boolean;
  zotero: ZoteroSyncStatus | null;
  onPointer: (e: React.MouseEvent) => void;
  onOpen: () => void;
  onStar: () => void;
  onDragStart: (e: React.DragEvent) => void;
}) {
  const status = indexLabel(source);
  const container = source.containerShort || source.containerTitle;
  const meta = [
    source.creators.length > 0 && (
      <CreatorLink key="a" creator={source.creators[0]}>
        {shortCreators(source.creators)}
      </CreatorLink>
    ),
    source.year && (
      <FilterLink key="y" filter={sourceFilter.year(source.year)}>
        {source.year}
      </FilterLink>
    ),
    container && (
      <VenueLink key="c" venueId={source.venueId} title={source.containerTitle ?? ""}>
        {container}
      </VenueLink>
    ),
  ]
    .filter(Boolean)
    .flatMap((part, i) => (i ? [" · ", part] : [part]));
  // The kit's row (ListRow): leading badge, title over details, trailing marks. The library's
  // sizes and selection colours are set on it in reference-library.css (.kx-row).
  return (
    <ListRow
      className={wrap ? "kx-row is-wrapped" : "kx-row"}
      {...(preview ? hoverPreview((from) => quickLook({ kind: "source", id: source.id, title: source.title || "Untitled" }, { from })) : {})}
      role="option"
      aria-selected={selected}
      aria-expanded={expanded}
      aria-controls={expanded ? controls : undefined}
      data-focused={focused}
      data-trashed={!!source.trashedAt}
      style={{ transform: `translateY(${top}px)` }}
      onMouseDown={onPointer}
      onDoubleClick={onOpen}
      draggable
      onDragStart={onDragStart}
      {...itemAttrs({ kind: "source", id: source.id, title: source.title || "Untitled" })}
      leading={<><SourceIcon source={source} size={15} typeIconName={sourceTypeIcon(source)} /><RowPicture source={source} /></>}
      detail={
        <>
          {progress && <b className="kx-row-stage">{progress.label}</b>}
          {meta.length ? meta : !progress && <em>No details yet</em>}
        </>
      }
      trailing={
      <span className="kx-row-end">
        {retractionOf(source) && (
          <span className="kx-row-retracted" title={source.retractionNotice ? `Notice: ${source.retractionNotice}` : "Flagged in OpenAlex"}>
            {retractionOf(source)}
          </span>
        )}
        {zotero && isZoteroSource(source) && <ZoteroMark status={zotero} what="Item" />}
        {/* Fixed columns, filled or empty, so counts, status and dates line up down the list. */}
        <span className="kx-row-badge" title={source.noteCount > 0 || source.annotationCount > 0 ? `${source.noteCount} notes, ${source.annotationCount} highlights` : undefined}>
          {(source.noteCount > 0 || source.annotationCount > 0) && (
            <>
              <Icon name="note" size={11} />
              {source.noteCount + source.annotationCount}
            </>
          )}
        </span>
        {progress ? (
          <span className="kx-row-status" title={progress.label}>
            <ProgressRing fraction={progress.fraction} size={15} />
          </span>
        ) : source.indexStatus !== "skipped" && source.indexStatus !== "ready" ? (
          <span className="kx-row-status" title={status.label}>
            <span className="kx-status-dot" data-tone={status.tone} />
          </span>
        ) : (
          <span className="kx-row-status" aria-hidden="true" />
        )}
        <span className="kx-row-date">{relativeDate(source.addedAt)}</span>
        <button
          className="kx-row-star"
          data-on={source.starred}
          aria-label={source.starred ? "Unstar" : "Star"}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={onStar}
        >
          <StarMark on={!!source.starred} size={13} scope={source.id} />
        </button>
      </span>
      }
    >
      <strong>{source.title || "Untitled"}</strong>
    </ListRow>
  );
}

const DEFAULT_INSPECTOR = 440;
const MIN_INSPECTOR = 320;
const MAX_INSPECTOR = 900;
const MIN_LIST = 380;
const STACK_HEAD = 720;

const waitingToIndex = (s: Source) => s.indexStatus === "pending" || s.indexStatus === "indexing";

type SearchState = { query: string; result?: SearchResult; busy: boolean; limit: number; error?: string; /** Filter token words, highlighted too. */ terms?: string };

const FIELD_LABEL: Record<FieldMatch["field"], string> = {
  creators: "Authors",
  container: "Published in",
  abstract: "Abstract",
  tags: "Tags",
  notes: "Notes",
  identifiers: "Identifiers",
  plugins: "Plugin fields",
};

function creatorList(creators: Creator[], max: number) {
  const authors = creators.filter((c) => !c.role || c.role === "author");
  const list = (authors.length ? authors : creators).map((c) => c.literal || [c.given, c.family].filter(Boolean).join(" "));
  return list.length > max ? `${list.slice(0, max).join(", ")} et al.` : list.join(", ");
}
function passagePlace(passage: Passage) {
  if (passage.noteId) return "Note";
  if (passage.page !== null) return `p. ${passage.page + 1}`;
  if (passage.startSeconds !== null) {
    const s = Math.round(passage.startSeconds);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  }
  return "Abstract";
}

/** Live results: one row per source, with every place the query matched underneath. */
interface ResultHandlers {
  onPointer: (id: string, e: React.MouseEvent) => void;
  onOpen: (source: Source) => void;
  onOpenPassage: (hit: SearchHit, passage: Passage) => void;
  onOpenNote: (note: { id: string; title: string }) => void;
  onMore: () => void;
}

/** A result's section: matched in its details, in its text, or only by meaning. */
const hitGroup = (hit: SearchHit): SearchGroup => (hit.metadataMatch ? "titles" : hit.passages.some((p) => !p.related) ? "text" : "meaning");
const noteGroup = (note: NoteHit): SearchGroup => (note.passages.some((p) => !p.related) ? "text" : "meaning");

const SearchResults = memo(function SearchResults({
  search,
  focusId,
  selected,
  handlers,
  inline,
}: {
  search: SearchState;
  focusId?: string;
  selected: Set<string>;
  handlers: ResultHandlers;
  /** L11: in a narrow library the focused hit's details open under it. */
  inline?: { openId?: string; id: string; render: (source: Source) => ReactNode };
}) {
  const result = search.result;
  const { collapsed, toggle } = useCollapsedGroups();
  const pattern = useMemo(() => queryPattern(search.query, search.terms), [search.query, search.terms]);
  const hits = result?.hits ?? [];
  const notes = result?.notes ?? [];
  const inDetails = hits.filter((h) => h.metadataMatch).length;
  const inText = hits.filter((h) => h.passages.some((p) => !p.noteId)).length;
  const inNotes = hits.filter((h) => h.passages.some((p) => p.noteId)).length + notes.length;
  return (
    <div className="kx-results" role="listbox" aria-label="Search results" aria-multiselectable tabIndex={0} data-busy={search.busy}>
      {search.error ? (
        <p className="kx-results-empty" role="alert">
          Search did not finish: {search.error}. Try again in a moment; Settings › This workspace › Indexing shows whether the index needs attention.
        </p>
      ) : result ? (
        // With nothing found, the single message below says so.
        (hits.length > 0 || notes.length > 0) && <div className="kx-results-head">
          <strong>
            {hits.length || notes.length
              ? [
                  hits.length && `${hits.length === search.limit ? `Top ${hits.length}` : hits.length} ${hits.length === 1 ? "source" : "sources"}`,
                  notes.length && `${notes.length} ${notes.length === 1 ? "note" : "notes"}`,
                ]
                  .filter(Boolean)
                  .join(" and ")
              : "No matches"}
          </strong>
          {!!(hits.length || notes.length) && (
            <span>
              {[inDetails && `${inDetails} in titles and details`, inText && `${inText} in full text`, inNotes && `${inNotes} in notes`].filter(Boolean).join(" · ")}
              {result.semantic ? " · matched by words and meaning" : ""}
            </span>
          )}
        </div>
      ) : (
        <div className="kx-results-loading">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="kx-skeleton-line" />
          ))}
        </div>
      )}
      {result && !hits.length && !notes.length && <p className="kx-results-empty">Nothing matched “{search.query}”. Try other or fewer words, a broader collection, or search the web for works you do not have.</p>}
      {searchGroups().map((group) => {
        const inGroup = hits.filter((h) => hitGroup(h) === group);
        const notesInGroup = notes.filter((n) => noteGroup(n) === group);
        if (!inGroup.length && !notesInGroup.length) return null;
        const shut = collapsed.includes(group);
        return (
          <section key={group} className="kx-results-section" data-group={group}>
            <SectionHeader group={group} count={inGroup.length + notesInGroup.length} collapsed={shut} onToggle={() => toggle(group)} />
            {!shut && (
              <>
                {notesInGroup.map((note) => (
                  <NoteHitRow key={note.noteId} note={note} pattern={pattern} handlers={handlers} />
                ))}
                {inGroup.map((hit) => (
                  <Fragment key={hit.sourceId}>
                    <SearchHitRow
                      hit={hit}
                      pattern={pattern}
                      selected={selected.has(hit.sourceId) || (!selected.size && focusId === hit.sourceId)}
                      focused={focusId === hit.sourceId}
                      handlers={handlers}
                      expanded={inline ? inline.openId === hit.sourceId : undefined}
                      controls={inline?.id}
                    />
                    {inline && hit.source && inline.openId === hit.sourceId && (
                      <div id={inline.id} className="kx-db-expansion kx-results-expansion" role="region" aria-label={hit.source.title || "Untitled"}>
                        <div className="kx-db-expansion-inner">{inline.render(hit.source)}</div>
                      </div>
                    )}
                  </Fragment>
                ))}
              </>
            )}
          </section>
        );
      })}
      {hits.length === search.limit && search.limit < 300 && (
        <button className="kx-results-more" onClick={handlers.onMore}>
          Show more results
        </button>
      )}
    </div>
  );
});

const SearchHitRow = memo(function SearchHitRow({
  hit,
  pattern,
  selected,
  focused,
  handlers,
  expanded,
  controls,
}: {
  hit: SearchHit;
  pattern?: RegExp;
  selected: boolean;
  focused: boolean;
  handlers: ResultHandlers;
  expanded?: boolean;
  controls?: string;
}) {
        const source = hit.source;
        if (!source) return null;
        const authors = creatorList(source.creators, 6);
        const container = source.containerTitle || source.publisher;
        const tags = source.tags.filter((t) => hasMatch(t, pattern));
        // Matches already visible in the row need no extra line.
        const fields = hit.fields.filter(
          (f) => f.field !== "tags" && !(f.field === "creators" && hasMatch(authors, pattern)) && !(f.field === "container" && hasMatch(container, pattern)),
        );
        return (
          <article
            className="kx-hit"
            role="option"
            aria-selected={selected}
            aria-expanded={expanded}
            aria-controls={expanded ? controls : undefined}
            data-focused={focused}
            data-hit={source.id}
            {...itemAttrs({ kind: "source", id: source.id, title: source.title || "Untitled" })}
            onMouseDown={(e) => {
              if (!(e.target as HTMLElement).closest(".kx-passage")) handlers.onPointer(source.id, e);
            }}
            onDoubleClick={(e) => {
              if (!(e.target as HTMLElement).closest(".kx-passage")) handlers.onOpen(source);
            }}
          >
            <SourceIcon source={source} size={15} typeIconName={sourceTypeIcon(source)} />
            <RowPicture source={source} />
            <div className="kx-hit-body">
              <strong className="kx-hit-title">
                <Highlight text={source.title || "Untitled"} pattern={pattern} />
              </strong>
              <span className="kx-hit-meta">
                {authors && (
                  <span>
                    <Highlight text={authors} pattern={pattern} />
                  </span>
                )}
                {source.year && (
                  <span>
                    <FilterLink filter={sourceFilter.year(source.year)}>
                      <Highlight text={String(source.year)} pattern={pattern} />
                    </FilterLink>
                  </span>
                )}
                {container && (
                  <span>
                    <Highlight text={container} pattern={pattern} />
                  </span>
                )}
              </span>
              {!!tags.length && (
                <span className="kx-hit-tags">
                  {tags.map((t) => (
                    <span key={t} className="kx-hit-tag">
                      <TagLink tag={t}>
                        <Highlight text={t} pattern={pattern} />
                      </TagLink>
                    </span>
                  ))}
                </span>
              )}
              {(fields.length > 0 || hit.passages.length > 0) && (
                <ul className="kx-hit-matches">
                  {fields.map((f) => (
                    <li key={f.field} className="kx-field-match">
                      <span className="kx-match-where">{FIELD_LABEL[f.field]}</span>
                      <span className="kx-match-text">
                        <Snippet snippet={f.snippet} pattern={pattern} />
                      </span>
                    </li>
                  ))}
                  {hit.passages.map((passage) => (
                    <PassageMatch
                      key={passage.id}
                      passage={passage}
                      pattern={pattern}
                      // A note opens with its source's page; a document passage at its page.
                      onOpen={passage.noteId ? () => handlers.onOpen(source) : (passage.page !== null || passage.startSeconds != null || passage.anchor) ? () => handlers.onOpenPassage(hit, passage) : undefined}
                    />
                  ))}
                </ul>
              )}
            </div>
          </article>
        );
      });

/** One place a query matched; opens it when it can be opened. */
function PassageMatch({ passage, pattern, onOpen }: { passage: Passage; pattern?: RegExp; onOpen?: () => void }) {
  return (
    <li>
      <button
        className="kx-passage"
        data-related={!!passage.related}
        disabled={!onOpen}
        title={!onOpen ? undefined : passage.noteId ? "Open note" : `Open page ${passage.page! + 1}`}
        onClick={onOpen}
      >
        <span className="kx-match-where">
          {passagePlace(passage)}
          {passage.related && <em>related</em>}
        </span>
        <span className="kx-match-text">
          <Snippet snippet={passage.snippet} pattern={pattern} />
        </span>
      </button>
    </li>
  );
}

/** A standalone note among the results; opens in its own tab. */
const NoteHitRow = memo(function NoteHitRow({ note, pattern, handlers }: { note: NoteHit; pattern?: RegExp; handlers: ResultHandlers }) {
  const open = () => handlers.onOpenNote({ id: note.noteId, title: note.title });
  return (
    <article className="kx-hit" role="option" aria-selected={false} data-note={note.noteId} onDoubleClick={open}>
      <span className="kx-row-kind" data-kind="note">
        <Icon name="note" size={15} />
      </span>
      <div className="kx-hit-body">
        <strong className="kx-hit-title">
          <Highlight text={note.title || "Untitled note"} pattern={pattern} />
        </strong>
        <ul className="kx-hit-matches">
          {note.passages.map((passage) => (
            <PassageMatch key={passage.id} passage={passage} pattern={pattern} onOpen={open} />
          ))}
        </ul>
      </div>
    </article>
  );
});

/** Add opens the Add sheet (identifiers, reference managers, files). The menu beside it keeps
 *  the shortcuts that need no sheet, and Export. */
function AddMenu({
  onAdd,
  onFiles,
  onBlank,
  onZotero,
  onExport,
}: {
  onAdd: () => void;
  onFiles: () => void;
  onBlank: () => void;
  onZotero: () => void;
  /** Export… (org.key.citations' export sheet; gone while it is off). */
  onExport?: () => void;
}) {
  return (
    <div className="kx-add">
      <button className="kx-button-primary" aria-haspopup="dialog" aria-label="Add" title="Add sources" onClick={onAdd}>
        <Icon name="plus" size={14} />
        <span data-ovf-label>Add</span>
      </button>
      <details className="kx-menu">
        <summary aria-label="More ways to add">
          <Icon name="chevronDown" size={12} />
        </summary>
        <div className="kx-menu-popover" onClick={(e) => (e.currentTarget.parentElement as HTMLDetailsElement).removeAttribute("open")}>
          <button onClick={onAdd}>
            <Icon name="plus" size={13} /> Add by identifier, from an app or a file…
          </button>
          <hr />
          <button onClick={onFiles}>
            <Icon name="upload" size={13} /> Add files…
          </button>
          <button onClick={onBlank}>
            <Icon name="reference" size={13} /> New reference…
          </button>
          <button onClick={onZotero}>
            <Icon name="zotero" size={13} /> Import from Zotero…
          </button>
          {onExport && (
            <>
              <hr />
              <button onClick={onExport}>
                <Icon name="export" size={13} /> Export…
              </button>
            </>
          )}
        </div>
      </details>
    </div>
  );
}

function TagPicker({ tags, value, onChange, onManage }: { tags: { value: string; count: number }[]; value?: string; onChange: (tag?: string) => void; onManage: () => void }) {
  const [query, setQuery] = useState("");
  const shown = tags.filter((t) => t.value.toLowerCase().includes(query.toLowerCase())).slice(0, 80);
  return (
    <details className="kx-menu kx-tag-picker">
      <summary className="kx-facet" aria-pressed={!!value}>
        <Icon name="tag" size={12} />
        {value ?? "Tags"}
        {value && (
          <span
            role="button"
            aria-label="Clear tag filter"
            onClick={(e) => {
              e.preventDefault();
              onChange(undefined);
            }}
          >
            <Icon name="close" size={9} />
          </span>
        )}
      </summary>
      <div className="kx-menu-popover kx-tag-popover">
        <input autoFocus placeholder="Find a tag…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <div>
          {shown.map((t) => (
            <button
              key={t.value}
              aria-pressed={value === t.value}
              onClick={(e) => {
                onChange(t.value);
                (e.currentTarget.closest("details") as HTMLDetailsElement).removeAttribute("open");
              }}
            >
              <span>{t.value}</span>
              <small>{t.count}</small>
            </button>
          ))}
        </div>
        <hr />
        <button
          className="kx-tag-manage"
          onClick={(e) => {
            (e.currentTarget.closest("details") as HTMLDetailsElement).removeAttribute("open");
            onManage();
          }}
        >
          <Icon name="tag" size={12} /> Manage, merge and clean up tags…
        </button>
      </div>
    </details>
  );
}

/** What an empty list is, and what fills it. */
function EmptyState({ scope, inCollection, filtered, onAdd }: { scope: string; inCollection: boolean; filtered: boolean; onAdd: () => void }) {
  if (filtered) return <Guide help="empty.results" icon="filter" compact />;
  if (scope === "trashed") return <Guide help="empty.trash" icon="trash" compact />;
  if (inCollection) return <Guide help="empty.collection" icon="collection" action={{ label: "Add files…", icon: "upload", onClick: onAdd }} learnMore="library.organise" />;
  if (scope !== "all") return <Guide help="empty.scope" icon="books" compact />;
  return <Guide className="kx-library-empty" help="empty.library" icon="books" action={{ label: "Add files…", icon: "upload", onClick: onAdd }} learnMore="settings.libraries.what" />;
}
