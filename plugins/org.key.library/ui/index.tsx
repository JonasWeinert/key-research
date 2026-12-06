// org.key.library in the renderer: Home, the library list, source pages and records that are
// sources, highlights, the workspace's History, the Inbox page and its sidebar row, entity pages, and the sidebar's collections and
// Workspace list, the Add-from-source and tag manager sheets and the palette's library rows. The
// shell draws each through its contribution points.
import { contributeActivityItem } from "../../../apps/key-office/apps/key/src/renderer/contributions/activity";
import { isPluginEnabled } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { lazy, useEffect, type ReactNode } from "react";
import { lazyComponent } from "../../../apps/key-office/apps/key/src/renderer/lazy";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { contributeView, type ViewContext, type ViewOptions } from "../../../apps/key-office/apps/key/src/renderer/contributions/views";
import { contributeSidebarSection } from "../../../apps/key-office/apps/key/src/renderer/contributions/sidebar";
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { ItemProperties } from "./ItemPage";
import { PropertySheet, usePropertyDefinitions } from "../../../apps/key-office/apps/key/src/renderer/PropertySheets";
import { FormulaValue, type DatabasesFormula } from "../../../apps/key-office/apps/key/src/renderer/formula-display";
import { ItemDetail } from "./item-detail";
import { parseQuery } from "./smart-query";
import { fieldNamed, fieldsStarting, filterFields, watchFilterFields } from "./filter-fields";
import FilterBuilder, { FilterBuilderButton } from "./filter-builder";
import { inboxSignals, useInboxCounts, type InboxSignals } from "./inbox-events";
import type { ContentSpec } from "../../../apps/key-office/apps/key/src/renderer/WorkspaceContent";
import HomeView from "./HomeView";
import ReferenceLibrary from "./ReferenceLibrary";
import SourcePage, { MediaOff, type DockedPanel } from "./SourcePage";
import { EntryDetails } from "./EntryTools";
import type { LibrarySource } from "./LibraryHome";
import CollectionTree from "./CollectionTree";
import { WorkspaceSidebar } from "./WorkspaceSection";
import { InboxSidebar } from "./InboxSidebar";
import { ROW_PX } from "../../../apps/key-office/apps/key/src/renderer/sidebar-budget";
import { contributeMenu, PALETTE_LEAD, type PaletteContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import { contributeHost, contributeWindowDrop } from "../../../apps/key-office/apps/key/src/renderer/contributions/hosts";
import { contributeStatusItem } from "../../../apps/key-office/apps/key/src/renderer/contributions/status";
import { openWorkspaceSettings } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import { MarkdownExportHost, useMarkdownExportStatus } from "./markdown-export";
import TrackedFileSheetHost from "./TrackedFileSheet";
import { FileRenameHost } from "./file-names";
import { dragDocumentKind, dragHasFiles, dropFiles, onDragEnded, windowDropKind } from "./workspace-files";
import { addWorkToLibrary, candidateFromCsl, moveSource, type SourceMover } from "./source-move";
import { webLookEntry } from "./source-move-look";
import { AddFromSourceHost } from "./add-from-source";
import { OFFER_TAG_CLEANUP, offerTagCleanup, openTagManager, TagManagerHost } from "./tag-manager-open";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { SourceListItem, type LibraryWorks } from "./source-list";
import { AddToInboxButton } from "./inbox-save";
import { matchLibrary } from "./library-match";
import { readerLibraryWorks, webResultOf } from "./reader-library-works";
import { ReferenceAside, WorkAside } from "./ReferenceAside";
import { addFromSource, chooseCollections } from "./add-from-source";
import { AnnotationText } from "../../../apps/key-office/apps/key/src/renderer/annotation-text";
import { highlightUsage } from "./highlight-usage";
import { AddSheet } from "./AddSheet";
import { EntityPopover, CreatorLink, TagLink, VenueLink } from "./entity-ui";
import { FilterLink, FilterLinks, showInLibrary, sourceFilter } from "./filter-links";
import { WorkDetail, previewPath } from "./item-detail";
import type { LibraryEntities, LibraryLook, LibrarySurfaces } from "./api";
import { contributeLibrarySettings } from "./settings";
import { openHistory } from "./history-model";
// The library's item and context-menu entries, its inspector sections and Quick Look's look of a
// work found on the web: contributed as these load.
import "./item-menu";
import "./inspector-sections";
import "./source-move-look";
// Its help topic (manifest `contributes.help`).
import "./help";
import { hasExternalDrop, hasItemDrag, importDrop, inboxCollection, itemLinks, readItemDrag, setItemDrag } from "./item-links";

const OWNER = "org.key.library";
// Pages that load with their first tab (the entity pages are large).
const HighlightsPage = lazyComponent(() => import("./HighlightsPage").then((m) => m.default));
const InboxPage = lazyComponent(() => import("./InboxPage").then((m) => m.default));
const EntityPage = lazyComponent(() => import("./EntityPage").then((m) => m.default));
const HistoryPage = lazyComponent(() => import("./HistoryPage").then((m) => m.default));

type Spec = ContentSpec & { docked?: DockedPanel; panelTab?: string };
const bridge = () => (window as unknown as { key: { openSource(source: LibrarySource): Promise<void>; openSources(workspaceId?: string): Promise<void> } }).key;
const view = (id: string, title: string, icon: string, opens: string[], render: (cx: ViewContext<Spec>) => ReactNode, options?: ViewOptions<Spec>) =>
  contributeView<Spec>(OWNER, { id, title, icon, opens, ui: { kind: "native", component: id } }, render, options);

view("home", "Home", "home", [], ({ invoke, workspaces, visible, refreshKey, task }) => (
  <HomeView
    workspaces={workspaces as Parameters<typeof HomeView>[0]["workspaces"]}
    active={visible}
    invoke={invoke}
    openContent={(payload) => task(() => shellUi.openContent(payload))}
    openSource={(source) => task(() => bridge().openSource(source))}
    importSources={(id) => task(() => bridge().openSources(id))}
    refreshKey={refreshKey}
  />
), { workspaceless: true });

view("sources", "Library", "books", [], ({ invoke, workspaceId, workspaces, viewId, visible, refreshKey, task }) => {
  // Each workspace has its own library; without a choice, use the first one.
  const library = workspaces.find((w) => w.id === workspaceId) ?? workspaces[0];
  if (!library) return null;
  return (
    <ReferenceLibrary
      active={visible}
      viewId={viewId}
      invoke={invoke}
      workspaceId={library.id}
      workspaceName={library.name}
      refreshKey={refreshKey}
      // A source opens as its page; a PDF opens beside its reader.
      onOpen={(source) =>
        task(() =>
          shellUi.openSource({
            workspaceId: library.id,
            sourceId: source.id,
            title: source.title || "Untitled",
            read: !!source.filePath && source.kind === "pdf",
            pdf: { documentId: source.fileHash, documentHash: source.fileHash, title: source.title || "Untitled", pageCount: source.pageCount ?? 0, workspaceId: library.id },
          }),
        )
      }
      onOpenNote={(note) => task(() => shellUi.openContent({ section: "note", workspaceId: library.id, noteId: note.id, title: note.title }))}
      onOpenHit={({ source, passage, results, query }) => {
        const hash = "documentHash" in source ? source.documentHash : (source.fileHash ?? source.id);
        task(() =>
          shellUi.searchPreview({
            sourceViewId: viewId,
            source: { documentHash: hash, documentId: hash, title: source.title, workspaceId: library.id },
            hit: { id: passage.id, documentHash: hash, documentTitle: source.title, page: passage.page ?? 0, workspaceId: library.id },
            results: results.map((r) => ({ ...r, workspaceId: library.id })),
            query,
          }),
        );
      }}
    />
  );
}, { workspaceless: true });

view("source", "Source", "doc", ["source"], ({ invoke, workspaceId, viewId, spec }) => spec.sourceId && <SourcePage invoke={invoke} workspaceId={workspaceId} sourceId={spec.sourceId} viewId={viewId} docked={spec.docked} />);
view("highlights", "Highlights", "highlight", [], ({ invoke, workspaceId }) => <HighlightsPage invoke={invoke} workspaceId={workspaceId} />);
// The workspace's change history (HistoryPage.tsx), one tab per workspace.
view("history", "History", "changeHistory", [], ({ workspaceId, active }) => <HistoryPage workspaceId={workspaceId} active={active} />);
view("inbox", "Inbox", "inbox", [], ({ invoke, workspaceId, viewId, active }) => <InboxPage invoke={invoke} workspaceId={workspaceId} viewId={viewId} active={active} />);
// The Inbox's signals, for what delivers into it (org.key.feeds): changed, looked at, open it,
// its counts.
provideSeam<InboxSignals>("org.key.library", "org.key.library.inbox", inboxSignals);
// Its sidebar row, with its quiet unread count, and what it follows nested beneath it (InboxSidebar.tsx):
// there whether or not anything delivers into it.
contributeSidebarSection(OWNER, { id: "inbox", title: "Inbox", icon: "inbox", order: 200, when: "workspace.open" }, { render: (cx) => <InboxSidebar cx={cx} /> });
for (const kind of ["person", "venue", "topic", "tag"] as const)
  view(kind, kind[0].toUpperCase() + kind.slice(1), kind === "tag" ? "tag" : "person", [kind], ({ invoke, workspaceId, viewId, spec }) => spec.entityId && <EntityPage invoke={invoke} workspaceId={workspaceId} kind={kind} id={spec.entityId} viewId={viewId} />);

// A record that is a source: its details, as a page.
view("source-record", "Source details", "doc", [], ({ invoke, workspaceId, viewId, spec }) => {
  const record = spec.record!;
  return (
    <EntryDetails
      embedded
      entry={record}
      invoke={invoke}
      workspaceId={workspaceId}
      projectId={spec.projectId}
      onClose={() => {}}
      onSaved={() => void shellUi.paneSaved(viewId, record.id)}
      onState={(dirty, title) => void shellUi.paneState({ viewId, dirty, title, recordId: record.id })}
    />
  );
}, { section: "record", accepts: (spec) => !!spec.record?.properties.sourceType && !(spec.record.kind === "database" && spec.record.properties.table === true) });

// The sidebar: the library row with its collections (at most half the sidebar's height before
// "Show more"), then the workspace's notes, canvases, pages and documents.
contributeSidebarSection(OWNER, { id: "library", title: "Library", icon: "books", order: 100, when: "workspace.open" }, {
  render: (cx) => (
    <CollectionTree
      invoke={cx.invoke}
      workspaceId={cx.workspaceId!}
      sourcesCurrent={cx.content?.section === "sources"}
      budget={cx.height ? Math.max(0, cx.height / 2 - 2 * ROW_PX) : undefined}
      onOpenLibrary={() => cx.openContent({ section: "sources", workspaceId: cx.workspaceId, projectId: cx.projectId })}
      onShowSources={() => cx.openContent({ section: "sources", workspaceId: cx.workspaceId, projectId: cx.projectId })}
    />
  ),
});
contributeSidebarSection(OWNER, { id: "workspace", title: "Workspace", icon: "workspace", order: 400 }, { render: (cx) => <WorkspaceSidebar cx={cx} /> });

// Sheets: adding a work found elsewhere, and the tag manager (with its offer to tidy the tags of
// a library that just arrived, asked for by an import).
contributeHost(OWNER, { id: "add-from-source", slot: "app.start", order: 20 }, { render: ({ invoke }) => <AddFromSourceHost invoke={invoke} /> });
contributeHost(OWNER, { id: "tag-manager", slot: "app.start", order: 30 }, {
  render: ({ invoke }) => (
    <>
      <TagManagerHost invoke={invoke} />
      <TagCleanupOffers invoke={invoke} />
    </>
  ),
});
function TagCleanupOffers({ invoke }: { invoke: Invoke }) {
  useEffect(() => {
    const offer = (e: Event) => {
      const workspaceId = (e as CustomEvent<{ workspaceId?: string }>).detail?.workspaceId;
      if (workspaceId) void offerTagCleanup(invoke, workspaceId).catch(() => {});
    };
    window.addEventListener(OFFER_TAG_CLEANUP, offer);
    return () => window.removeEventListener(OFFER_TAG_CLEANUP, offer);
  }, [invoke]);
  return null;
}

// The palette's library rows, before the shell's own.
const open = (payload: Record<string, unknown>) => shellUi.openContent(payload);
contributeMenu<PaletteContext>(OWNER, { menu: "palette", action: "library", title: "Show library", icon: "books", group: PALETTE_LEAD, order: 30 }, {
  run: ({ workspaceId }) => open({ section: "sources", workspaceId }),
});
contributeMenu<PaletteContext>(OWNER, { menu: "palette", action: "tags", title: "Organise tags…", icon: "tag", group: PALETTE_LEAD, order: 40, when: "workspace.open" }, {
  run: ({ workspaceId }) => workspaceId && openTagManager(workspaceId),
});
contributeMenu<PaletteContext>(OWNER, { menu: "palette", action: "inbox", title: "Show Inbox", icon: "inbox", group: PALETTE_LEAD, order: 35, when: "workspace.open" }, {
  keywords: "new unread feeds alerts",
  run: ({ workspaceId }) => open({ section: "inbox", workspaceId }),
});
contributeMenu<PaletteContext>(OWNER, { menu: "palette", action: "highlights", title: "All highlights", icon: "highlight", group: PALETTE_LEAD, order: 80 }, {
  run: ({ workspaceId }) => open({ section: "highlights", workspaceId }),
});
contributeMenu<PaletteContext>(OWNER, { menu: "palette", action: "history", title: "Show history", icon: "changeHistory", group: PALETTE_LEAD, order: 85, when: "workspace.open" }, {
  run: ({ workspaceId }) => workspaceId && openHistory(workspaceId),
});
// Works found elsewhere (database search) are shown and saved with the library's own parts.
provideSeam<LibraryWorks>(OWNER, "org.key.library.works", { SourceListItem, inboxCollection, AddToInboxButton, matchLibrary, readerLibraryWorks, addFromSource, ReferenceAside, WorkAside, webResultOf, chooseCollections });

// `org.key.library.annotations`: a highlight's text and comment, and where it is used, for readers
// other plugins draw (a saved web page's).
export interface LibraryAnnotations {
  AnnotationText: typeof AnnotationText;
  highlightUsage: typeof highlightUsage;
}
provideSeam<LibraryAnnotations>(OWNER, "org.key.library.annotations", { AnnotationText, highlightUsage });

// `org.key.library.items`: dragging items, importing what is dropped from outside, and an item's
// links, for other plugins' UI (a canvas's cards and drops), through a renderer seam.
export interface LibraryItems {
  hasExternalDrop: typeof hasExternalDrop;
  hasItemDrag: typeof hasItemDrag;
  importDrop: typeof importDrop;
  itemLinks: typeof itemLinks;
  readItemDrag: typeof readItemDrag;
  setItemDrag: typeof setItemDrag;
}
provideSeam<LibraryItems>(OWNER, "org.key.library.items", { hasExternalDrop, hasItemDrag, importDrop, itemLinks, readItemDrag, setItemDrag });

/** `org.key.library.page`: an item page's properties (authors, the bibliographic fields and
 *  user properties), for pages other plugins draw (a note's page), and an item as Quick Look
 *  shows it (the search picker's detail pane). */
export interface LibraryPage {
  ItemProperties: typeof ItemProperties;
  ItemDetail: typeof ItemDetail;
}
provideSeam<LibraryPage>(OWNER, "org.key.library.page", { ItemProperties, ItemDetail });

/** `org.key.library.filters`: the library's fields and filters, for a search field's suggestions
 *  and its filter builder (org.key.search), and the host's reading of a query. */
export interface LibraryFilters {
  parseQuery: typeof parseQuery;
  filterFields: typeof filterFields;
  watchFilterFields: typeof watchFilterFields;
  fieldsStarting: typeof fieldsStarting;
  fieldNamed: typeof fieldNamed;
  FilterBuilder: typeof FilterBuilder;
  FilterBuilderButton: typeof FilterBuilderButton;
}
provideSeam<LibraryFilters>(OWNER, "org.key.library.filters", { parseQuery, filterFields, watchFilterFields, fieldsStarting, fieldNamed, FilterBuilder, FilterBuilderButton });

/** `org.key.library.properties`: the workspace's property definitions and the sheet that adds
 *  or edits one, for pages other plugins draw (a note's page). Properties are the library's;
 *  they were org.key.databases' seam before databases became a package that can be off. */
export interface LibraryProperties {
  usePropertyDefinitions: typeof usePropertyDefinitions;
  PropertySheet: typeof PropertySheet;
}
provideSeam<LibraryProperties>(OWNER, "org.key.library.properties", { usePropertyDefinitions, PropertySheet });
// `org.key.library.formula`: how a formula's value shows, for other plugins' UI (fill's review and cells).
provideSeam<DatabasesFormula>(OWNER, "org.key.library.formula", { FormulaValue });

// The activity bar's Library and Inbox (Settings › Appearance › Layout).
contributeActivityItem(OWNER, { id: "library", title: "Library", icon: "books", order: 100, when: "workspace.open" }, {
  current: (cx) => cx.section === "sources",
  run: (cx) => cx.openContent({ section: "sources", workspaceId: cx.workspaceId }),
});
// Pages: the sidebar's Workspace list (notes, canvases, pages), the library's so canvases and
// pages keep their shortcut while notes is off; shown as Notes, as it always was, while it is on.
// It was org.key.notes's `notes` item: the person's order and hidden choice follow it
// (RENAMED_ACTIVITY, contributions/activity.tsx).
contributeActivityItem(OWNER, { id: "pages", title: "Pages", icon: "doc", order: 500, when: "workspace.open" }, {
  current: (cx) => cx.section === "note" || cx.section === "canvas",
  run: (cx) => cx.revealSidebar("workspace"),
  look: () => (isPluginEnabled("org.key.notes") ? { title: "Notes", icon: "note" } : undefined),
});
contributeActivityItem(OWNER, { id: "inbox", title: "Inbox", icon: "inbox", order: 300, when: "workspace.open" }, {
  current: (cx) => cx.section === "inbox",
  run: (cx) => cx.openContent({ section: "inbox", workspaceId: cx.workspaceId }),
  useBadge: (cx) => useInboxCounts(cx.workspaceId)?.unread ?? 0,
  badgeLabel: (count) => `${count} unread`,
});

// The library's files (org.key.files' until linked folders and terminals became that package):
// the Markdown export's status item and sheet, a tracked file dropped, renaming files, what a
// drop on the window does, and the source move for works found elsewhere.
contributeStatusItem(OWNER, { id: "md-export", order: 200 }, {
  use: ({ invoke, workspaceId }) => {
    const item = useMarkdownExportStatus(invoke, workspaceId);
    return item && { item, onClick: () => openWorkspaceSettings("markdown", workspaceId) };
  },
});
contributeHost(OWNER, { id: "tracked-file", slot: "app.start", order: 10 }, { render: () => <TrackedFileSheetHost /> });
contributeHost(OWNER, { id: "md-export", slot: "app.end", order: 20 }, { render: ({ invoke, workspaceId }) => <MarkdownExportHost invoke={invoke} workspaceId={workspaceId} /> });
contributeHost(OWNER, { id: "file-rename", slot: "app.end", order: 30 }, { render: ({ invoke, workspaceId }) => <FileRenameHost invoke={invoke} workspaceId={workspaceId} /> });
// Files and links dropped where nothing else takes them (workspace-files.ts).
contributeWindowDrop(OWNER, { id: "files", order: 100 }, {
  kind: windowDropKind,
  drop: ({ invoke, workspaceId }, data, { alwaysAsk }) => void dropFiles(invoke, workspaceId, data, {}, { alwaysAsk }),
});
// The source move, for other plugins (a database search's records).
provideSeam<SourceMover>(OWNER, "org.key.library.sourceMove", { moveSource, addWorkToLibrary, webLookEntry, candidateFromCsl });

/** `org.key.library.files`: documents and files dragged in from Finder, dropped where they are
 *  filed (a linked folder's row, org.key.files), and the end of such a drag. */
export interface LibraryFiles {
  dropFiles: typeof dropFiles;
  dragDocumentKind: typeof dragDocumentKind;
  dragHasFiles: typeof dragHasFiles;
  onDragEnded: typeof onDragEnded;
}
provideSeam<LibraryFiles>(OWNER, "org.key.library.files", { dropFiles, dragDocumentKind, dragHasFiles, onDragEnded });

// What the shell draws of the library through seams (api.ts): entity links, popovers and the
// relation map; Quick Look's detail pane; its surfaces for the action specimens.
provideSeam<LibraryEntities>(OWNER, "org.key.library.entities", { EntityPopover, RelationMap: lazy(() => import("./RelationMap")), CreatorLink, TagLink, VenueLink, FilterLink, FilterLinks, showInLibrary, sourceFilter });
provideSeam<LibraryLook>(OWNER, "org.key.library.look", { ItemDetail, WorkDetail, previewPath, webLookEntry });
provideSeam<LibrarySurfaces>(OWNER, "org.key.library.surfaces", { ReferenceLibrary, SourcePage, MediaOff, AddSheet });
// Its parts of Workspace Settings (settings.tsx).
contributeLibrarySettings();
