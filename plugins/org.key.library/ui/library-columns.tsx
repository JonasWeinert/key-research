// The library's columns, sort fields and grid cards for the shared database view.
import { useEffect, useMemo, useRef, useState } from "react";
import { sourceTypeIcon } from "./type-icons";
import type { DatabaseColumn, SortLevel } from "../../../apps/key-office/apps/key/src/renderer/DatabaseView";
import type { ColumnSetting } from "../../../apps/key-office/apps/key/src/renderer/database-view-model";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { ContainerCell, SourceIcon } from "../../../apps/key-office/apps/key/src/renderer/source-icon";
import { itemTypeLabel, relativeDate, shortCreators, type Collection, type Source } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { type PropertyDefinition } from "../../../apps/key-office/apps/key/src/renderer/PropertySheets";
import { FormulaValue } from "../../../apps/key-office/apps/key/src/renderer/formula-display";
import { indexLabel } from "./SourceInspector";
import { ZoteroMark, isZoteroSource } from "./zotero-marks";
import type { Invoke, ZoteroSyncStatus } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { ReadingUi } from "../../org.key.reading/ui/api";
import { useSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { FillUi } from "../../org.key.fill/ui/api";
import { durationLabel, sourceDuration, useSourceThumbnail } from "../../../apps/key-office/apps/key/src/renderer/thumbnails";
import { RowPicture } from "./row-picture";
import { quickLook } from "../../../apps/key-office/apps/key/src/renderer/item-ui";

/** A source's reading status as the library stores it (`readState`; none is unread), shown as
 *  text; the reading list (org.key.reading) makes it a control while it is on. */
type ReadState = "unread" | "reading" | "read";
const STATUS_LABEL: Record<ReadState, string> = { unread: "Unread", reading: "In progress", read: "Read" };
const statusOf = (source: Pick<Source, "readState">): ReadState => (source.readState === "reading" || source.readState === "read" ? source.readState : "unread");

/** Pages seen over the page count as a percentage ("40%"), as text while the reading list is off. */
export function progressPercent(source: Pick<Source, "pagesRead" | "pageCount">): string {
  if (!source.pageCount || source.pageCount <= 0) return "";
  return `${Math.round((Math.min(source.pagesRead ?? 0, source.pageCount) / source.pageCount) * 100)}%`;
}

export const SOURCE_SORTS: [string, string][] = [
  ["added", "Date added"],
  ["title", "Title"],
  ["creator", "First author"],
  ["year", "Year"],
  ["container", "Journal / container"],
  ["type", "Item type"],
  ["pages", "Pages"],
  ["updated", "Last modified"],
  ["citationKey", "Citation key"],
  ["status", "Reading status"],
  ["lastRead", "Last read"],
  ["progress", "Reading progress"],
];
export const DEFAULT_SORTS: SortLevel[] = [{ field: "added", descending: true }];
/** Built-in fields the library can be grouped by (properties are added per workspace). */
export const SOURCE_GROUPS: [string, string][] = [
  ["year", "Year"],
  ["type", "Item type"],
  ["container", "Journal / container"],
  ["status", "Reading status"],
];
const READING = ["Unread", "Reading", "Read"];

/** A group header's label: the value as the field shows it. */
export function groupLabel(field: string, value: unknown, definition?: { type?: string; resultType?: string }): string {
  if (value === null || value === undefined || value === "" || value === "[]") return "Empty";
  if (field === "status") return READING[Number(value)] ?? String(value);
  const type = definition?.type === "formula" ? definition.resultType : definition?.type;
  if (type === "boolean" || type === "checkbox") return value === 1 || value === true || value === "true" ? "Yes" : "No";
  // Years read as years ("2020", not "2,020").
  if (typeof value === "number") return field === "year" || /^property:.*\byear\b/i.test(field) ? String(value) : value.toLocaleString();
  return String(value);
}

/** Built-in columns followed by one per typed property (hidden until shown). */
export function useSourceColumns({
  definitions,
  collections,
  onCommit,
  onEditProperty,
  zotero = null,
  reading,
}: {
  definitions: PropertyDefinition[];
  collections: Collection[];
  onCommit: (source: Source, name: string, value: unknown) => void;
  onEditProperty: (definition: PropertyDefinition) => void;
  /** The workspace's Zotero sync: items it keeps in step carry its mark. */
  zotero?: ZoteroSyncStatus | null;
  /** For the Status column's control. */
  reading?: { invoke: Invoke; workspaceId: string };
}): DatabaseColumn<Source>[] {
  // Handlers change every render; the columns only when what they show changes.
  const latest = useRef({ onCommit, onEditProperty });
  // The Status column's control is the reading list's (org.key.reading); text while it is off.
  const readingUi = useSeam<ReadingUi>("org.key.reading.status");
  const Control = readingUi?.StatusControl;
  // The Progress column's cell (pages seen of the page count) is the reading list's too.
  const Progress = readingUi?.ProgressCell;
  latest.current = { onCommit, onEditProperty };
  return useMemo(() => {
    const names = new Map(collections.map((c) => [c.id, c.name]));
    const builtIn: DatabaseColumn<Source>[] = [
      {
        id: "title",
        label: "Title",
        width: 340,
        pinned: true,
        sortField: "title",
        // S5: "Wrap text" and "Preview on hover" in its menu; the list follows the same choices.
        wrappable: true,
        preview: (s, from) => quickLook({ kind: "source", id: s.id, title: s.title || "Untitled" }, { from }),
        render: (s) => (
          <span className="kx-cell-title">
            <SourceIcon source={s} size={12} className="kx-row-kind kx-row-kind-small" typeIconName={sourceTypeIcon(s)} />
            <RowPicture source={s} />
            <span className="kx-wrap-text">{s.title || "Untitled"}</span>
            {zotero && isZoteroSource(s) && <ZoteroMark status={zotero} what="Item" size={10} className="kx-cell-zotero" />}
          </span>
        ),
      },
      { id: "authors", label: "Authors", width: 170, sortField: "creator", render: (s) => shortCreators(s.creators) },
      { id: "year", label: "Year", width: 76, numeric: true, sortField: "year", render: (s) => s.year ?? "" },
      { id: "container", label: "Journal / container", width: 180, sortField: "container", render: (s) => <ContainerCell source={s} text={s.containerShort || s.containerTitle || ""} /> },
      { id: "added", label: "Added", width: 100, sortField: "added", render: (s) => <span className="kx-cell-muted">{relativeDate(s.addedAt)}</span> },
      { id: "type", label: "Item type", width: 130, hidden: true, sortField: "type", render: (s) => itemTypeLabel(s.itemType) },
      { id: "citationKey", label: "Citation key", width: 130, hidden: true, sortField: "citationKey", render: (s) => <span className="kx-cell-mono">{s.citationKey ?? ""}</span> },
      { id: "pages", label: "Pages", width: 70, hidden: true, numeric: true, sortField: "pages", render: (s) => s.pageCount ?? "" },
      { id: "tags", label: "Tags", width: 160, hidden: true, render: (s) => s.tags.join(", ") },
      { id: "collections", label: "Collections", width: 160, hidden: true, render: (s) => s.collections.map((id) => names.get(id)).filter(Boolean).join(", ") },
      { id: "status", label: "Search readiness", width: 150, hidden: true, render: (s) => <ReadinessCell source={s} /> },
      {
        id: "zotero",
        label: "Zotero",
        width: 90,
        hidden: true,
        render: (s) => (isZoteroSource(s) ? <span className="kx-cell-muted">{zotero ? "Synced" : "Imported"}</span> : ""),
      },
      { id: "updated", label: "Modified", width: 100, hidden: true, sortField: "updated", render: (s) => <span className="kx-cell-muted">{relativeDate(s.updatedAt)}</span> },
      {
        id: "reading",
        // Not "Status": a library often has its own Status property.
        label: "Reading status",
        width: 110,
        hidden: true,
        sortField: "status",
        render: (s) =>
          reading && Control ? <Control invoke={reading.invoke} workspaceId={reading.workspaceId} ids={[s.id]} status={statusOf(s)} /> : STATUS_LABEL[statusOf(s)],
      },
      { id: "lastRead", label: "Last read", width: 100, hidden: true, sortField: "lastRead", render: (s) => <span className="kx-cell-muted">{s.lastReadAt ? relativeDate(s.lastReadAt) : ""}</span> },
      {
        id: "progress",
        label: "Progress",
        width: 90,
        hidden: true,
        numeric: true,
        sortField: "progress",
        render: (s) => (Progress ? <Progress pagesRead={s.pagesRead} pageCount={s.pageCount} /> : progressPercent(s)),
      },
    ];
    const properties = definitions.map<DatabaseColumn<Source>>((d) => ({
      id: `property:${d.name}`,
      label: d.name,
      icon: d.type === "formula" ? "function" : undefined,
      width: 130,
      hidden: true,
      numeric: d.type === "number" || (d.type === "formula" && d.resultType === "number" && d.display !== "progress"),
      sortField: `property:${d.name}`,
      onEdit: () => latest.current.onEditProperty(d),
      render: (s) => <PropertyCell definition={d} source={s} onCommit={(value) => latest.current.onCommit(s, d.name, value)} />,
    }));
    return [...builtIn, ...properties];
  }, [definitions, collections, zotero, reading?.invoke, reading?.workspaceId, Control, Progress]);
}

/** Older libraries remembered their shown properties separately; they become shown columns. */
export function legacyColumnSettings(workspaceId: string): ColumnSetting[] {
  try {
    const names = JSON.parse(localStorage.getItem(`key.library.columns:${workspaceId}`) || "[]") as string[];
    return names.map((name) => ({ id: `property:${name}`, hidden: false }));
  } catch {
    return [];
  }
}

function ReadinessCell({ source }: { source: Source }) {
  const status = indexLabel(source);
  return (
    <>
      <span className="kx-status-dot" data-tone={status.tone} /> {status.label}
    </>
  );
}

/** A typed property value; double-click edits it in place. */
function PropertyCell({ definition: d, source, onCommit }: { definition: PropertyDefinition; source: Source; onCommit: (value: unknown) => void }) {
  const [editing, setEditing] = useState(false);
  const fill = useSeam<FillUi>("org.key.fill.ui");
  const raw = source.properties[d.name];
  if (editing && d.type !== "formula") {
    const done = (value: unknown) => {
      setEditing(false);
      if (value !== raw) onCommit(value);
    };
    return d.type === "select" || d.type === "boolean" ? (
      <select
        autoFocus
        className="kx-cell-editor"
        aria-label={`Edit ${d.name}`}
        defaultValue={String(raw ?? "")}
        onMouseDown={(e) => e.stopPropagation()}
        onChange={(e) => done(d.type === "boolean" ? e.target.value === "true" : e.target.value || null)}
        onBlur={() => setEditing(false)}
      >
        <option value="">—</option>
        {(d.type === "boolean" ? ["true", "false"] : d.options ?? []).map((o) => (
          <option key={o} value={o}>
            {d.type === "boolean" ? (o === "true" ? "Yes" : "No") : o}
          </option>
        ))}
      </select>
    ) : (
      <input
        autoFocus
        className="kx-cell-editor"
        aria-label={`Edit ${d.name}`}
        defaultValue={Array.isArray(raw) ? raw.join(", ") : String(raw ?? "")}
        type={d.type === "date" ? "date" : "text"}
        placeholder={d.type === "multiselect" ? (d.options ?? []).join(", ") : undefined}
        inputMode={d.type === "number" ? "decimal" : undefined}
        onMouseDown={(e) => e.stopPropagation()}
        onBlur={(e) => {
          const next = e.target.value.trim();
          if (d.type === "multiselect") {
            const chosen = next.split(",").map((v) => v.trim()).map((v) => (d.options ?? []).find((o) => o.toLowerCase() === v.toLowerCase())).filter((v): v is string => !!v);
            return done(chosen.length ? [...new Set(chosen)] : null);
          }
          done(next === "" ? null : d.type === "number" && Number.isFinite(Number(next)) ? Number(next) : next);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") setEditing(false);
        }}
      />
    );
  }
  if (d.type === "formula")
    return (
      <span className="kx-cell-property computed" title="Worked out by its formula">
        <FormulaValue value={source.formulaValues?.[d.name]} resultType={d.resultType} display={d.display} />
      </span>
    );
  // An AI answer the user edited, or one that is out of date, carries a mark (org.key.fill).
  const mark = fill && <fill.CellMark sourceId={source.id} property={d.name} />;
  if (d.type === "multiselect" || Array.isArray(raw))
    return (
      <span className="kx-cell-property has-fill-mark" onDoubleClick={(e) => (e.stopPropagation(), setEditing(true))} title="Double-click to edit">
        <span className="kx-cell-text">
          <FormulaValue value={Array.isArray(raw) ? raw : raw == null || raw === "" ? null : [String(raw)]} resultType="list" />
        </span>
        {mark}
      </span>
    );
  if (d.type === "boolean")
    return (
      <span className="kx-cell-property has-fill-mark" onDoubleClick={(e) => (e.stopPropagation(), setEditing(true))} title="Double-click to edit">
        {raw ? <FormulaValue value={true} resultType="boolean" display="check" /> : null}
        {mark}
      </span>
    );
  const text = raw === undefined || raw === null ? "" : String(raw);
  return (
    <span
      className="kx-cell-property has-fill-mark"
      onDoubleClick={(e) => {
        e.stopPropagation();
        setEditing(true);
      }}
      title="Double-click to edit"
    >
      <span className="kx-cell-text">{text}</span>
      {mark}
    </span>
  );
}

const coverTone = (id: string) => [...id].reduce((sum, c) => sum + c.charCodeAt(0), 0) % 6;

/** A grid card: the file's first page where Quick Look has one, otherwise a typeset cover. */
export function SourceCard({ source }: { source: Source }) {
  const thumbnail = useSourceThumbnail(source, 360);
  const duration = sourceDuration(source);
  const meta = [shortCreators(source.creators), source.year].filter(Boolean).join(" · ");
  return (
    <>
      <span className="kx-cover" data-tone={coverTone(source.id)} aria-hidden="true">
        <span className="kx-cover-kind">{source.kind === "reference" ? itemTypeLabel(source.itemType) : source.kind === "pdf" ? "PDF" : source.kind[0].toUpperCase() + source.kind.slice(1)}</span>
        <span className="kx-cover-title">{source.title || "Untitled"}</span>
        {!!source.pageCount && <span className="kx-cover-pages">{source.pageCount} pp.</span>}
        {thumbnail && <img className="kx-cover-thumb" data-video={source.kind === "video" || undefined} src={thumbnail} alt="" draggable={false} />}
        {duration !== undefined && <span className="kx-cover-duration">{durationLabel(duration)}</span>}
      </span>
      <strong title={source.title}>{source.title || "Untitled"}</strong>
      <span>{meta || "No details yet"}</span>
    </>
  );
}
