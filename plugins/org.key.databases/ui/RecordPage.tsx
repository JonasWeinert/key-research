// The record pages of a workspace (content sections `record` and `records`), owned by
// org.key.databases: a page or a database record as an item page (its properties, its body or
// its saved filter), a table database with its grid, and "All items & linked files". A record
// that is a source draws as the library's source details instead (plugins/library.tsx).
import { Button, Input, Textarea, Select } from "@key/design-system";
import { useEffect, useRef, useState } from "react";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { ItemPage } from "../../../apps/key-office/apps/key/src/renderer/item-page-frame";
import { readAppearance } from "../../../apps/key-office/apps/key/src/renderer/page-appearance";
import UserDatabasePage from "./UserDatabasePage";
import { isTableDatabase } from "./database-record-model";
import { RecordProperties } from "./RecordProperties";
import type { ViewContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/views";
import type { ContentSpec, RecordItem } from "../../../apps/key-office/apps/key/src/renderer/WorkspaceContent";

interface Project {
  id: string;
  name: string;
  folder: string;
}
const bridge = () =>
  (window as unknown as {
    key: {
      openSource: (source: Record<string, unknown>) => Promise<void>;
      on: (event: string, callback: (...args: unknown[]) => void) => () => void;
    };
  }).key;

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

/** The selected record opens as its source, its file or its own page. */
export function openRecord(r: RecordItem, workspaceId: string, projectId: string | undefined, task: (work: () => Promise<unknown>) => void) {
  if (r.documentHash) {
    task(() =>
      bridge().openSource({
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
    task(async () => { await shellUi.openRecordFile(r.workspaceId || workspaceId, r.id); });
    return;
  }
  task(async () => { await shellUi.openContent({ section: "record", workspaceId: r.workspaceId || workspaceId, projectId, record: r }); });
}

/** A page or database record: its item page, saved with ⌘S (a table database saves itself). */
export function RecordPage({ cx }: { cx: ViewContext<ContentSpec> }) {
  const { invoke, workspaceId, viewId, spec, visible, workspaces } = cx;
  const projectId = spec.projectId;
  const [projects, setProjects] = useState<Project[]>([]);
  const [record, setRecord] = useState<RecordItem | undefined>(spec.record);
  const [propertiesText, setPropertiesText] = useState(JSON.stringify(spec.record?.properties || {}, null, 2)),
    [databaseView, setDatabaseView] = useState<DatabaseView>((spec.record?.properties.view as DatabaseView) || {});
  const [title, setTitle] = useState(spec.record?.title || ""),
    [body, setBody] = useState(spec.record?.body || ""),
    [dirty, setDirty] = useState(false);
  const latestDraft = useRef({ title, propertiesText, body });
  latestDraft.current = { title, propertiesText, body };
  const [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [localRefresh, setRefreshKey] = useState(0);
  const refreshKey = cx.refreshKey + localRefresh;
  const task = async (action: () => Promise<void>) => {
    setError("");
    try {
      await action();
    } catch (e) {
      setError(String(e));
    }
  };
  useEffect(() => {
    void shellUi.paneState({ viewId, dirty, title: title || "Untitled", recordId: record?.id });
  }, [viewId, dirty, title, record?.id]);
  useEffect(() => {
    if (!visible || !workspaceId) return;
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
  }, [invoke, workspaceId, visible, refreshKey]);
  const selectRecord = (r: RecordItem) => openRecord(r, workspaceId, projectId, (work) => void task(async () => { await work(); }));
  const save = async () => {
    if (!workspaceId || !record || busy) return;
    setBusy(true);
    setError("");
    try {
      const properties = JSON.parse(propertiesText);
      if (!properties || Array.isArray(properties) || typeof properties !== "object") throw new Error("Properties must be a JSON object.");
      if (record.kind === "database" && !isTableDatabase(record)) properties.view = databaseView;
      const saved = await libraryAction("library.record.save", {
        workspaceId,
        id: record.id || null,
        kind: record.kind,
        title,
        body: record.kind === "database" ? "" : body,
        properties,
        expectedRevision: record.id ? record.revision : null,
      });
      if (projectId && !record.id) await libraryAction("library.project.setMembership", { workspaceId, projectId, recordId: saved.id, present: true });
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
  // A table database saves on its own; Save only flushes what is pending.
  const saveTable = useRef<(() => void) | null>(null);
  saveTable.current = record && isTableDatabase(record) ? () => { if (dirty && title.trim()) void save(); } : null;
  const table = !!record && isTableDatabase(record);
  useEffect(() => {
    if (!table) return;
    cx.onSave(() => saveTable.current?.());
    return () => cx.onSave(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [table]);
  useEffect(() => {
    if (!record || !isTableDatabase(record) || !dirty || busy || error || !title.trim()) return;
    const timer = setTimeout(() => void save(), 300);
    return () => clearTimeout(timer);
  }, [record, dirty, busy, error, title, propertiesText]);
  const renameProperty = async (name: string, newName: string) => {
    if (!workspaceId || !record || busy) throw new Error("This item is busy. Try again shortly.");
    if (Object.prototype.hasOwnProperty.call(JSON.parse(propertiesText), newName)) {
      throw new Error("This draft already has that property. Choose a different name.");
    }
    setBusy(true);
    try {
      const result = await libraryAction("library.property.rename", { workspaceId, name, newName });
      // Rebase only the revision caused by this rename, never unrelated concurrent edits.
      if (record.id) {
        const fresh = await libraryAction("library.record.get", { workspaceId, id: record.id });
        const affected =
          Object.prototype.hasOwnProperty.call(record.properties, name) ||
          (record.kind === "database" && (record.properties.view as DatabaseView | undefined)?.property === name);
        if (!fresh || fresh.revision !== record.revision + (affected ? 1 : 0)) {
          throw new Error("Property renamed, but this item also changed elsewhere. Your draft is preserved; reopen the item before saving it.");
        }
        setRecord(fresh);
      }
      setPropertiesText((text) => {
        const next = JSON.parse(text);
        if (Object.prototype.hasOwnProperty.call(next, name)) {
          next[newName] = next[name];
          delete next[name];
        }
        if (next.view?.property === name) next.view = { ...next.view, property: newName };
        return JSON.stringify(next);
      });
      setDatabaseView((view) => (view.property === name ? { ...view, property: newName } : view));
      setMessage("Property renamed");
      return result;
    } finally {
      setBusy(false);
    }
  };
  const selectedWorkspace = workspaces.find((w) => w.id === workspaceId),
    selectedProject = projects.find((p) => p.id === projectId);
  if (!record) return null;
  return (
    <>
      {error && (
        <div className="key-shell-error" role="alert">
          {error}
          <Button onClick={() => setError("")}>Dismiss</Button>
        </div>
      )}
      {workspaceId && isTableDatabase(record) && (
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
            <span>{selectedWorkspace?.name} / {selectedProject?.name || "Pages"} / {recordKindLabel("database")}</span>
          </div>}
          title={<Input className="key-record-title" aria-label="Page title" placeholder="Untitled" value={title}
            onChange={(event) => { setTitle(event.target.value); setError(""); setDirty(true); }} />}
        >
          <UserDatabasePage viewId={viewId} record={record} workspaceId={workspaceId} invoke={invoke} on={bridge().on} visible={visible} focused={cx.active} reveal={spec.rowReveal} />
        </ItemPage>
      )}
      {!isTableDatabase(record) && (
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
              {recordKindLabel(record.kind)}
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
    </>
  );
}

/** "All items & linked files": every record in the workspace, searchable. */
export function RecordsPage({ cx }: { cx: ViewContext<ContentSpec> }) {
  const [recordQuery, setRecordQuery] = useState("");
  return (
    <section className="key-record-editor">
      <h1>All items & linked files</h1>
      <Input aria-label="Search workspace records" placeholder="Search file metadata, notes and pages" value={recordQuery} onChange={(e) => setRecordQuery(e.target.value)} />
      <WorkspaceRecordTable
        active={cx.visible}
        workspaceId={cx.workspaceId}
        projectId={cx.spec.projectId}
        view={{ query: recordQuery }}
        onSelect={(r) => openRecord(r, cx.workspaceId, cx.spec.projectId, cx.task)}
        revision={cx.refreshKey}
      />
    </section>
  );
}

/** A record kind as people read it in the breadcrumb ("database" → "Database", "reading_list" → "Reading list"). */
export function recordKindLabel(kind: string | undefined): string {
  const words = (kind ?? "").replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim().toLowerCase();
  if (!words) return "Page";
  return words[0].toUpperCase() + words.slice(1);
}
