// A tab's content: the shell's frame around whatever view the tab shows. Every content type is
// a view contribution (contributions/views.tsx) registered by the plugin that owns it
// (renderer/plugins/*.tsx); this pane gives it its context (the workspace, the tab's spec,
// whether it is shown and focused), shows its errors, and routes Save to it.
import { shellUi } from "./actions-shell";
import { Button } from "@key/design-system";
import type { DockedPanel } from "../../../../../../plugins/org.key.library/ui/SourcePage";
import { useCallback, useEffect, useRef, useState } from "react";
import { ContributedView } from "./contributions/views";
import type { WorkspaceSummary } from "./library-api";
import type { SearchPreviewState } from "../../../../../../plugins/org.key.search/ui/search-preview";
import "./shell.css";

export interface RecordItem {
  id: string;
  kind: string;
  documentHash?: string | null;
  title: string;
  body: string;
  properties: Record<string, unknown>;
  revision: number;
  workspaceId?: string;
}
interface TabState {
  searchPreview?: SearchPreviewState;
  tabs: {
    id: string;
    title: string;
    views: { id: string; title: string; kind: string; suspended?: boolean }[];
    /** A reader's docked panel, and what it shows. */
    panel?: { tab?: string };
  }[];
  activeTabId: string;
  activeViewId: string;
  splitRatio?: number;
}
const api = () =>
  (
    window as unknown as {
      key: {
        invoke: <T>(command: string, args?: Record<string, unknown>, workspaceId?: string) => Promise<T>;
        workspaces: () => Promise<WorkspaceSummary[]>;
        on: (event: string, callback: (...args: unknown[]) => void) => () => void;
      };
    }
  ).key;

export interface ContentSpec {
  section: "home" | "sources" | "records" | "record" | "note" | "source" | "webpage" | "canvas" | "highlights" | "search" | "inbox" | "databases" | "file" | "terminal" | "person" | "venue" | "topic" | "tag" | "review" | "document" | "view";
  /** Section "view": the contributed view a tab draws, and what it shows. */
  view?: string;
  key?: string;
  workspaceId?: string;
  projectId?: string;
  record?: RecordItem;
  rowReveal?: { rowId: string; token: string };
  noteId?: string;
  sourceId?: string;
  canvasId?: string;
  fileId?: string;
  folderId?: string;
  dir?: string;
  /** The person, venue or topic of an entity page. */
  entityId?: string;
  /** A document tab's file (none while a new one is untitled), and a new one's template. */
  path?: string;
  template?: string;
  /** A new document reopened from the copy Key kept of it (a `doc.recoverable` id). */
  recovered?: string;
  /** A new document a command made, which the DOCX host has open already (its id there). */
  hostDoc?: number;
  /** A document tab's editor: "pptx" for a deck. */
  format?: "docx" | "pptx";
}

export default function WorkspaceContent({
  viewId,
  spec,
  visible,
  tabs,
  docked,
}: {
  viewId: string;
  spec: ContentSpec;
  visible: boolean;
  tabs: TabState;
  /** Set while this view is a reader's details-and-notes panel. */
  docked?: DockedPanel;
}) {
  const host = useRef<HTMLElement>(null);
  // A view's own Save (a table database flushes its edits); else the pane's Save button.
  const saveHook = useRef<(() => void) | null>(null);
  const pressSave = () => host.current?.querySelector<HTMLButtonElement>("[data-save-record]")?.click();
  useEffect(
    () =>
      api().on("save-content", (id) => {
        if (id === viewId) {
          if (saveHook.current) saveHook.current();
          else pressSave();
        }
      }),
    [viewId],
  );
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const { workspaceId, section } = spec;
  const [error, setError] = useState(""),
    [refreshKey, setRefreshKey] = useState(0);
  const invoke = useCallback(
    <T,>(command: string, args?: Record<string, unknown>, id?: string) => api().invoke<T>(command, args, id),
    [],
  );
  const task = (work: () => Promise<unknown>) => {
    setError("");
    void work().catch((e) => setError(String(e)));
  };
  useEffect(() => {
    void api()
      .workspaces()
      .then(setWorkspaces)
      .catch((e) => setError(String(e)));
    // Imports can create workspaces (Zotero), so the list refreshes with the library.
    return api().on("library-changed", () => {
      setRefreshKey((k) => k + 1);
      void api().workspaces().then(setWorkspaces).catch(() => {});
    });
  }, []);
  useEffect(() => {
    // A record's page reports its own state, and a document's editor its own (docx/DocumentPane).
    if (section === "record" || section === "document") return;
    void shellUi.paneState({ viewId, dirty: false, title: "Untitled", recordId: undefined });
  }, [viewId]);
  return (
    <main
      ref={host}
      className="key-shell-content"
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
          e.preventDefault();
          pressSave();
        }
      }}
    >
      {error && (
        <div className="key-shell-error" role="alert">
          {error}
          <Button onClick={() => setError("")}>Dismiss</Button>
        </div>
      )}
      {/* Tab content types are view contributions (contributions/views.tsx). */}
      <ContributedView
        section={section === "view" ? spec.view ?? "" : section}
        cx={{
          invoke,
          workspaceId,
          viewId,
          spec: { ...spec, docked, panelTab: tabs.tabs.find((t) => t.views[0]?.id === viewId)?.panel?.tab },
          visible,
          active: visible && tabs.activeViewId === viewId,
          suspended: !visible && !!tabs.tabs.some((t) => t.views.some((v) => v.id === viewId && v.suspended)),
          workspaces,
          refreshKey,
          task,
          onSave: (save) => {
            saveHook.current = save;
          },
        }}
      />
    </main>
  );
}
