import { shellUi } from "./actions-shell";
import HomeView from "./HomeView";
import UserDatabasePage from "./UserDatabasePage";
import { isTableDatabase } from "./database-record-model";
import { Button, Input, Textarea, Select } from "@key/design-system";
import { lazyComponent } from "./lazy";
import SourcePage, { type DockedPanel } from "./SourcePage";
import SearchPage from "./SearchPage";
import { WebPageReader } from "./WebPageReader";
import type { SearchPreviewState } from "./search-preview";
import { EntryDetails } from "./EntryTools";
import { RecordProperties } from "./RecordProperties";
import { ItemPage } from "./ItemPage";
import { readAppearance } from "./page-appearance";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ContributedView, contributeView, type ViewContext } from "./contributions/views";
import LibraryHome, {
  type LibrarySource,
  type LibraryHit,
} from "./LibraryHome";
import "./shell.css";
import ReferenceLibrary from "./ReferenceLibrary";
import { libraryAction } from "./actions-library";

// Pages that load with their first tab (the note editor, canvas and entity pages are large).
const NotePage = lazyComponent(() => import("./NotePage").then((m) => m.default));
const CanvasPage = lazyComponent(() => import("./canvas/CanvasPage").then((m) => m.default));
const HighlightsPage = lazyComponent(() => import("./HighlightsPage").then((m) => m.default));
const InboxPage = lazyComponent(() => import("./InboxPage").then((m) => m.default));
const DatabaseSearchPage = lazyComponent(() => import("./DatabaseSearchPage").then((m) => m.default));
const ReviewPage = lazyComponent(() => import("./review/ReviewPage").then((m) => m.default));
const TerminalPane = lazyComponent(() => import("./files/TerminalPane").then(m => m.default));
const LinkedFileView = lazyComponent(() => import("./LinkedFileView").then((m) => m.default));
const DocumentPane = lazyComponent(() => import("./office/DocumentPane").then((m) => m.default));
const EntityPage = lazyComponent(() => import("./EntityPage").then((m) => m.default));

interface Workspace {
  id: string;
  name: string;
  root: string;
  icon?: string;
  color?: string;
}
interface Project {
  id: string;
  name: string;
  folder: string;
}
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
        invoke: <T>(
          command: string,
          args?: Record<string, unknown>,
          workspaceId?: string,
        ) => Promise<T>;
        workspaces: () => Promise<Workspace[]>;
        addWorkspace: () => Promise<Workspace | null>;
        openSources: (workspaceId?: string) => Promise<void>;
        openSource: (
          source: LibrarySource,
          hit?: LibraryHit,
          results?: LibraryHit[],
        ) => Promise<void>;
        tabs: () => Promise<TabState>;
        tabAction: (
          action: string,
          payload?: Record<string, unknown>,
        ) => Promise<void>;
        on: (
          event: string,
          callback: (...args: unknown[]) => void,
        ) => () => void;
      };
    }
  ).key;
const emptyTabs: TabState = { tabs: [], activeTabId: "", activeViewId: "" };

interface DatabaseView {
  kind?: string;
  query?: string;
  property?: string;
  value?: string;
}
function WorkspaceRecordTable({
  workspaceId,
  projectId,
  view,
  onSelect,
  revision,
  active = true,
}: {
  workspaceId: string;
  projectId?: string;
  view: DatabaseView;
  onSelect: (record: RecordItem) => void;
  revision: number;
  active?: boolean;
}) {
  const [rows, setRows] = useState<RecordItem[]>([]),
    [offset, setOffset] = useState(0),
    [more, setMore] = useState(false),
    [loading, setLoading] = useState(false),
    [error, setError] = useState("");
  const generation = useRef(0);
  const load = async (start: number, seq: number) => {
    setLoading(true);
    setError("");
    try {
      const page = await libraryAction(
        "library.record.list",
        {
          workspaceId,
          projectId: projectId || null,
          query: view.query || null,
          limit: 100,
          offset: start,
        },
      );
      if (seq !== generation.current) return;
      setRows((previous) => (start ? [...previous, ...page] : page));
      setOffset(start + page.length);
      setMore(page.length === 100);
    } catch (e) {
      if (seq === generation.current) setError(String(e));
    } finally {
      if (seq === generation.current) setLoading(false);
    }
  };
  useEffect(() => {
    const seq = ++generation.current;
    if (!active) return;
    setRows([]);
    setMore(false);
    const timer = setTimeout(() => void load(0, seq), 250);
    return () => {
      clearTimeout(timer);
      ++generation.current;
    };
  }, [workspaceId, projectId, view.query, revision, active]);
  const visible = rows.filter(
    (r) =>
      (!view.kind || r.kind === view.kind) &&
      (!view.property ||
        JSON.stringify(r.properties[view.property]) ===
          JSON.stringify(parseFilterValue(view.value || ""))),
  );
  return (
    <div className="key-record-browser">
      <p>
        {visible.length} matching items in {rows.length} loaded records
        {more ? " · more available" : ""}
      </p>
      {error && <p role="alert">{error}</p>}
      <table className="key-source-table">
        <thead>
          <tr>
            <th>Title</th>
            <th>Type</th>
            <th>Properties</th>
          </tr>
        </thead>
        <tbody>
          {visible.map((r) => (
            <tr key={r.id}>
              <td>
                <Button onClick={() => onSelect(r)}>{r.title}</Button>
              </td>
              <td>{r.kind}</td>
              <td title={JSON.stringify(r.properties)}>
                {Object.entries(r.properties)
                  .filter(([key]) => !["path", "view"].includes(key))
                  .map(
                    ([key, value]) =>
                      `${key}: ${typeof value === "object" ? JSON.stringify(value) : String(value)}`,
                  )
                  .join(" · ") || "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {loading && <p role="status">Loading records…</p>}
      {!loading && !visible.length && (
        <p>
          No matching items in the loaded records.
          {more ? " Load more to continue searching this filtered view." : ""}
        </p>
      )}
      {more && (
        <Button
          disabled={loading}
          onClick={() => void load(offset, generation.current)}
        >
          Load next 100 records
        </Button>
      )}
    </div>
  );
}
function parseFilterValue(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

export interface ContentSpec {
  section: "home" | "sources" | "records" | "record" | "note" | "source" | "webpage" | "canvas" | "highlights" | "search" | "inbox" | "databases" | "file" | "terminal" | "person" | "venue" | "topic" | "tag" | "review" | "document";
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
type ViewSpec = ContentSpec & { docked?: DockedPanel; panelTab?: string };
const view = (owner: string, id: string, title: string, icon: string, opens: string[], render: (cx: ViewContext<ViewSpec>) => ReactNode) =>
  contributeView<ViewSpec>(owner, { id, title, icon, opens, ui: { kind: "native", component: id } }, render);
view("org.key.library", "source", "Source", "doc", ["source"], ({ invoke, workspaceId, viewId, spec }) => spec.sourceId && <SourcePage invoke={invoke} workspaceId={workspaceId} sourceId={spec.sourceId} viewId={viewId} docked={spec.docked} />);
view("org.key.web", "webpage", "Web page", "globe", [], ({ invoke, workspaceId, viewId, spec }) => spec.sourceId && <WebPageReader invoke={invoke} workspaceId={workspaceId} sourceId={spec.sourceId} viewId={viewId} panelTab={spec.panelTab as "details" | undefined} />);
view("org.key.canvas", "canvas", "Canvas", "canvas", ["canvas"], ({ invoke, workspaceId, viewId, spec }) => spec.canvasId && <CanvasPage invoke={invoke} workspaceId={workspaceId} canvasId={spec.canvasId} viewId={viewId} />);
view("org.key.library", "highlights", "Highlights", "quote", [], ({ invoke, workspaceId }) => <HighlightsPage invoke={invoke} workspaceId={workspaceId} />);
view("org.key.library", "inbox", "Inbox", "inbox", [], ({ invoke, workspaceId, viewId, active }) => <InboxPage invoke={invoke} workspaceId={workspaceId} viewId={viewId} active={active} />);
view("org.key.review", "review", "Review", "checklist", ["review"], ({ invoke, workspaceId, viewId, spec, active }) => spec.entityId && <ReviewPage invoke={invoke} workspaceId={workspaceId} reviewId={spec.entityId} viewId={viewId} active={active} />);
view("org.key.literature", "databases", "Database search", "database", [], ({ invoke, workspaceId, viewId, active }) => <DatabaseSearchPage invoke={invoke} workspaceId={workspaceId} viewId={viewId} active={active} />);
view("org.key.search", "search", "Search", "search", [], ({ invoke, workspaceId, viewId, active }) => <SearchPage invoke={invoke} workspaceId={workspaceId} active={active} viewId={viewId} />);
view("org.key.files", "terminal", "Terminal", "terminal", [], ({ workspaceId, spec }) => spec.folderId && <TerminalPane workspaceId={workspaceId} folderId={spec.folderId} dir={spec.dir} />);
view("org.key.files", "file", "File", "doc", ["file"], ({ invoke, workspaceId, spec }) => spec.fileId && <LinkedFileView invoke={invoke} workspaceId={workspaceId} fileId={spec.fileId} />);
view("org.key.office", "document", "Document", "doc", [], ({ invoke, workspaceId, viewId, spec, suspended }) => (
  <DocumentPane invoke={invoke} workspaceId={workspaceId} viewId={viewId} path={spec.path} template={spec.template} recovered={spec.recovered} hostDoc={spec.hostDoc} format={spec.format} suspended={suspended} />
));
for (const kind of ["person", "venue", "topic", "tag"] as const)
  view("org.key.library", kind, kind[0].toUpperCase() + kind.slice(1), kind === "tag" ? "tag" : "person", [kind], ({ invoke, workspaceId, viewId, spec }) => spec.entityId && <EntityPage invoke={invoke} workspaceId={workspaceId} kind={kind} id={spec.entityId} viewId={viewId} />);
view("org.key.notes", "note", "Note", "note", ["note"], ({ invoke, workspaceId, viewId, spec }) => spec.noteId && <NotePage invoke={invoke} workspaceId={workspaceId} noteId={spec.noteId} viewId={viewId} />);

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
  const saveTableRef = useRef<(() => void) | null>(null);
  useEffect(
    () =>
      api().on("save-content", (id) => {
        if (id === viewId) {
          if (saveTableRef.current) saveTableRef.current();
          else host.current
            ?.querySelector<HTMLButtonElement>("[data-save-record]")
            ?.click();
        }
      }),
    [viewId],
  );
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const { workspaceId, projectId, section } = spec;
  const [projects, setProjects] = useState<Project[]>([]);
  const [record, setRecord] = useState<RecordItem | undefined>(spec.record);
  const [propertiesText, setPropertiesText] = useState(
      JSON.stringify(spec.record?.properties || {}, null, 2),
    ),
    [databaseView, setDatabaseView] = useState<DatabaseView>(
      (spec.record?.properties.view as DatabaseView) || {},
    ),
    [recordQuery, setRecordQuery] = useState("");
  const [title, setTitle] = useState(spec.record?.title || ""),
    [body, setBody] = useState(spec.record?.body || ""),
    [dirty, setDirty] = useState(false);
  const latestDraft = useRef({ title, propertiesText, body });
  latestDraft.current = { title, propertiesText, body };
  const [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [refreshKey, setRefreshKey] = useState(0);
  const invoke = useCallback(
    <T,>(command: string, args?: Record<string, unknown>, id?: string) =>
      api().invoke<T>(command, args, id),
    [],
  );
  const task = async (action: () => Promise<void>) => {
    setError("");
    try {
      await action();
    } catch (e) {
      setError(String(e));
    }
  };
  const openContent = (payload: Record<string, unknown>) =>
    void task(async () => { await shellUi.openContent(payload); });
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
    // A record's page reports its state; a document's editor reports its own (docx/DocumentPane).
    if (record?.properties.sourceType || section === "document") return;
    void shellUi.paneState({
      viewId,
      dirty,
      title: title || "Untitled",
      recordId: record?.id,
    });
  }, [viewId, dirty, title, record?.id]);
  useEffect(() => {
    if (!visible || !workspaceId || section !== "record") return;
    let cancelled = false;
    void libraryAction("library.project.list", { workspaceId })
      .then((p) => {
        if (!cancelled) setProjects(p);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [invoke, workspaceId, visible, section, refreshKey]);
  const selectRecord = (r: RecordItem) => {
    if (r.documentHash) {
      void task(() =>
        api().openSource({
          documentId: r.documentHash!,
          documentHash: r.documentHash!,
          title: r.title,
          status: "indexed",
          pageCount: 0,
          completed: 0,
          total: 0,
          workspaceId: r.workspaceId || workspaceId,
        }),
      );
      return;
    }
    if (r.properties?.path && r.properties?.editor) {
      void task(async () => { await shellUi.openRecordFile(r.workspaceId || workspaceId, r.id); });
      return;
    }
    openContent({
      section: "record",
      workspaceId: r.workspaceId || workspaceId,
      projectId,
      record: r,
    });
  };
  const save = async () => {
    if (!workspaceId || !record || busy) return;
    setBusy(true);
    setError("");
    try {
      const properties = JSON.parse(propertiesText);
      if (
        !properties ||
        Array.isArray(properties) ||
        typeof properties !== "object"
      )
        throw new Error("Properties must be a JSON object.");
      if (record.kind === "database" && !isTableDatabase(record)) properties.view = databaseView;
      const saved = await libraryAction(
        "library.record.save",
        {
          workspaceId,
          id: record.id || null,
          kind: record.kind,
          title,
          body: record.kind === "database" ? "" : body,
          properties,
          expectedRevision: record.id ? record.revision : null,
        },
      );
      if (projectId && !record.id)
        await libraryAction(
          "library.project.setMembership",
          { workspaceId, projectId, recordId: saved.id, present: true },
        );
      await shellUi.paneSaved(viewId, saved.id);
      setRecord(saved);
      const unchanged = latestDraft.current.title === title && latestDraft.current.propertiesText === propertiesText && latestDraft.current.body === body;
      if (unchanged) {
        setPropertiesText(JSON.stringify(saved.properties, null, 2));
        setDirty(false);
      } else {
        void shellUi.paneState({ viewId, dirty: true, title: latestDraft.current.title || "Untitled", recordId: saved.id });
      }
      setMessage("Saved");
      setRefreshKey((k) => k + 1);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };
  saveTableRef.current = record && isTableDatabase(record) ? () => { if (dirty && title.trim()) void save(); } : null;
  useEffect(() => {
    if (!record || !isTableDatabase(record) || !dirty || busy || error || !title.trim()) return;
    const timer = setTimeout(() => void save(), 300);
    return () => clearTimeout(timer);
  }, [record, dirty, busy, error, title, propertiesText]);
  const renameProperty = async (name: string, newName: string) => {
    if (!workspaceId || !record || busy)
      throw new Error("This item is busy. Try again shortly.");
    if (
      Object.prototype.hasOwnProperty.call(JSON.parse(propertiesText), newName)
    ) {
      throw new Error(
        "This draft already has that property. Choose a different name.",
      );
    }
    setBusy(true);
    try {
      const result = await libraryAction("library.property.rename", { workspaceId, name, newName });
      // Rebase only the revision caused by this rename, never unrelated concurrent edits.
      if (record.id) {
        const fresh = await libraryAction(
          "library.record.get",
          { workspaceId, id: record.id },
        );
        const affected =
          Object.prototype.hasOwnProperty.call(record.properties, name) ||
          (record.kind === "database" &&
            (record.properties.view as DatabaseView | undefined)?.property ===
              name);
        if (!fresh || fresh.revision !== record.revision + (affected ? 1 : 0)) {
          throw new Error(
            "Property renamed, but this item also changed elsewhere. Your draft is preserved; reopen the item before saving it.",
          );
        }
        setRecord(fresh);
      }
      setPropertiesText((text) => {
        const next = JSON.parse(text);
        if (Object.prototype.hasOwnProperty.call(next, name)) {
          next[newName] = next[name];
          delete next[name];
        }
        if (next.view?.property === name)
          next.view = { ...next.view, property: newName };
        return JSON.stringify(next);
      });
      setDatabaseView((view) =>
        view.property === name ? { ...view, property: newName } : view,
      );
      setMessage("Property renamed");
      return result;
    } finally {
      setBusy(false);
    }
  };
  const selectedWorkspace = workspaces.find((w) => w.id === workspaceId),
    selectedProject = projects.find((p) => p.id === projectId);
  const openIds = new Set(
    tabs.tabs.flatMap((t) =>
      t.views.map((v) => (v.id.startsWith("pdf:") ? v.id.slice(4) : v.id)),
    ),
  );
  return (
    <main
      ref={host}
      className="key-shell-content"
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
          e.preventDefault();
          host.current
            ?.querySelector<HTMLButtonElement>("[data-save-record]")
            ?.click();
        }
      }}
    >
      {error && (
        <div className="key-shell-error" role="alert">
          {error}
          <Button onClick={() => setError("")}>Dismiss</Button>
        </div>
      )}
      {section === "record" && record && !!record.properties.sourceType && !isTableDatabase(record) && (
        <EntryDetails
          embedded
          entry={record}
          invoke={invoke}
          workspaceId={workspaceId}
          projectId={projectId}
          onClose={() => {}}
          onSaved={() => {
            setRefreshKey((k) => k + 1);
            void shellUi.paneSaved(viewId, record.id);
          }}
          onState={(dirty, title) => {
            void shellUi.paneState({
              viewId,
              dirty,
              title,
              recordId: record.id,
            });
          }}
        />
      )}
      {section === "record" && record && workspaceId && isTableDatabase(record) && (
        <ItemPage
          kind="record"
          className="key-record-editor key-record-page key-database-record-page"
          innerClassName="key-record-page-inner"
          appearance={readAppearance(JSON.parse(propertiesText).appearance)}
          onAppearance={(patch) => {
            const properties = JSON.parse(propertiesText);
            const appearance: Record<string, unknown> = { ...readAppearance(properties.appearance) };
            for (const [key, value] of Object.entries(patch)) {
              if (value === null) delete appearance[key];
              else appearance[key] = value;
            }
            setPropertiesText(JSON.stringify({ ...properties, appearance }));
            setError("");
            setDirty(true);
          }}
          defaultIcon="database"
          bar={<div className="key-record-top">
            <span>{selectedWorkspace?.name} / {selectedProject?.name || "Pages"} / database</span>
          </div>}
          title={<Input className="key-record-title" aria-label="Page title" placeholder="Untitled" value={title}
            onChange={(event) => { setTitle(event.target.value); setError(""); setDirty(true); }} />}
        >
          <UserDatabasePage viewId={viewId} record={record} workspaceId={workspaceId} invoke={invoke} on={api().on} visible={visible} focused={visible && tabs.activeViewId === viewId} reveal={spec.rowReveal} />
        </ItemPage>
      )}
      {section === "record" && record && !record.properties.sourceType && !isTableDatabase(record) && (
        // A workspace page is an item page too: its header is saved with its properties.
        <ItemPage
          kind="record"
          className="key-record-editor key-record-page"
          innerClassName="key-record-page-inner"
          appearance={readAppearance(JSON.parse(propertiesText).appearance)}
          onAppearance={(patch) => {
            const properties = JSON.parse(propertiesText);
            const appearance: Record<string, unknown> = { ...readAppearance(properties.appearance) };
            for (const [key, value] of Object.entries(patch)) {
              if (value === null) delete appearance[key];
              else appearance[key] = value;
            }
            setPropertiesText(JSON.stringify({ ...properties, appearance }));
            setDirty(true);
          }}
          defaultIcon={record.kind === "database" ? "database" : "doc"}
          bar={
          <div className="key-record-top">
            <span>
              {selectedWorkspace?.name} / {selectedProject?.name || "Pages"} /{" "}
              {record.kind}
            </span>
            <Button
              variant="primary"
              data-save-record
              disabled={busy || !title.trim()}
              onClick={() => void save()}
            >
              {busy ? "Saving…" : dirty ? "Save changes" : "Save"}
            </Button>
          </div>
          }
          title={
          <Input
            className="key-record-title"
            aria-label="Page title"
            placeholder="Untitled"
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              setDirty(true);
            }}
          />
          }
        >
          <RecordProperties
            value={JSON.parse(propertiesText)}
            workspaceId={workspaceId}
            invoke={invoke}
            disabled={busy}
            onRename={renameProperty}
            onChange={(next) => {
              setPropertiesText(JSON.stringify(next));
              setDirty(true);
            }}
          />
          {record.kind === "database" ? (
            <>
              <div className="key-library-filters">
                <label>
                  Item type
                  <Select
                    value={databaseView.kind || ""}
                    onChange={(e) => {
                      setDatabaseView({
                        ...databaseView,
                        kind: e.target.value,
                      });
                      setDirty(true);
                    }}
                  >
                    <option value="">Any type</option>
                    {[
                      "source",
                      "note",
                      "page",
                      "document",
                      "file",
                      "database",
                    ].map((kind) => (
                      <option key={kind}>{kind}</option>
                    ))}
                  </Select>
                </label>
                <label>
                  Text contains
                  <Input
                    value={databaseView.query || ""}
                    onChange={(e) => {
                      setDatabaseView({
                        ...databaseView,
                        query: e.target.value,
                      });
                      setDirty(true);
                    }}
                  />
                </label>
                <label>
                  Property name
                  <Input
                    value={databaseView.property || ""}
                    onChange={(e) => {
                      setDatabaseView({
                        ...databaseView,
                        property: e.target.value,
                      });
                      setDirty(true);
                    }}
                  />
                </label>
                <label>
                  Equals
                  <Input
                    placeholder="Text, number, true or false"
                    value={databaseView.value || ""}
                    onChange={(e) => {
                      setDatabaseView({
                        ...databaseView,
                        value: e.target.value,
                      });
                      setDirty(true);
                    }}
                  />
                </label>
              </div>
              {workspaceId && (
                <WorkspaceRecordTable
                  active={visible}
                  workspaceId={workspaceId}
                  projectId={projectId}
                  view={databaseView}
                  onSelect={selectRecord}
                  revision={refreshKey}
                />
              )}
              <p className="key-sidebar-hint">
                A saved database is a filtered view of workspace items. Formula
                properties can be calculated explicitly; relation rollups are
                planned.
              </p>
            </>
          ) : (
            <Textarea
              aria-label="Page content"
              placeholder="Start writing…"
              value={body}
              onChange={(e) => {
                setBody(e.target.value);
                setDirty(true);
              }}
            />
          )}
          <div className="key-record-status" role="status">
            {dirty
              ? "Unsaved changes"
              : message ||
                (record.id ? `Revision ${record.revision}` : "New page")}
          </div>
          {record.id && workspaceId && projects.length > 0 && (
            <details className="key-record-projects">
              <summary>Project membership</summary>
              {projects.map((p) => (
                <div key={p.id}>
                  <span>{p.name}</span>
                  <Button
                    onClick={() =>
                      void task(async () => {
                        await libraryAction(
                          "library.project.setMembership",
                          {
                            workspaceId,
                            projectId: p.id,
                            recordId: record.id,
                            present: true,
                          },
                        );
                        setMessage(`Added to ${p.name}`);
                        setRefreshKey((k) => k + 1);
                      })
                    }
                  >
                    Add
                  </Button>
                  <Button
                    onClick={() =>
                      void task(async () => {
                        await libraryAction(
                          "library.project.setMembership",
                          {
                            workspaceId,
                            projectId: p.id,
                            recordId: record.id,
                            present: false,
                          },
                        );
                        setMessage(`Removed from ${p.name}`);
                        setRefreshKey((k) => k + 1);
                      })
                    }
                  >
                    Remove
                  </Button>
                </div>
              ))}
            </details>
          )}
        </ItemPage>
      )}
      {section === "records" && workspaceId && (
        <section className="key-record-editor">
          <h1>All items & linked files</h1>
          <Input
            aria-label="Search workspace records"
            placeholder="Search file metadata, notes and pages"
            value={recordQuery}
            onChange={(e) => setRecordQuery(e.target.value)}
          />
          <WorkspaceRecordTable
            active={visible}
            workspaceId={workspaceId}
            projectId={projectId}
            view={{ query: recordQuery }}
            onSelect={selectRecord}
            revision={refreshKey}
          />
        </section>
      )}
      {/* Tab content types are view contributions (contributions/views.tsx). */}
      {workspaceId && (
        <ContributedView
          section={section}
          cx={{
            invoke,
            workspaceId,
            viewId,
            spec: { ...spec, docked, panelTab: tabs.tabs.find((t) => t.views[0]?.id === viewId)?.panel?.tab },
            visible,
            active: visible && tabs.activeViewId === viewId,
            suspended: !visible && !!tabs.tabs.some((t) => t.views.some((v) => v.id === viewId && v.suspended)),
          }}
        />
      )}
      {section === "home" && <HomeView workspaces={workspaces} active={visible} invoke={invoke}
        openContent={openContent} openSource={source => void task(() => api().openSource(source))}
        importSources={id => void task(() => api().openSources(id))} refreshKey={refreshKey} />}
      {section === "sources" && (() => {
        // Each workspace has its own library; without a choice, use the first one.
        const library = selectedWorkspace ?? workspaces[0];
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
              void task(async () => {
                await shellUi.openSource({
                  workspaceId: library.id,
                  sourceId: source.id,
                  title: source.title || "Untitled",
                  read: !!source.filePath && source.kind === "pdf",
                  pdf: { documentId: source.fileHash, documentHash: source.fileHash, title: source.title || "Untitled", pageCount: source.pageCount ?? 0, workspaceId: library.id },
                });
              })
            }
            onOpenNote={(note) =>
              void task(async () => { await shellUi.openContent({ section: "note", workspaceId: library.id, noteId: note.id, title: note.title }); })
            }
            onOpenHit={({ source, passage, results, query }) => {
              const hash = "documentHash" in source ? source.documentHash : (source.fileHash ?? source.id);
              void task(async () => {
                await shellUi.searchPreview({
                  sourceViewId: viewId,
                  source: { documentHash: hash, documentId: hash, title: source.title, workspaceId: library.id },
                  hit: { id: passage.id, documentHash: hash, documentTitle: source.title, page: passage.page ?? 0, workspaceId: library.id },
                  results: results.map((r) => ({ ...r, workspaceId: library.id })),
                  query,
                });
              });
            }}
          />
        );
      })()}
    </main>
  );
}
