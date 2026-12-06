import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { citeLinks, readCite } from "../../../apps/key-office/apps/key/src/renderer/cite-clipboard";
import { Button, Input, ListCheckbox } from "@key/design-system";
import { useContext, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { RowHot } from "../../../apps/key-office/apps/key/src/renderer/DatabaseView";
import { useAnchoredOverlay } from "@key/design-system/anchored";
import { createPortal } from "react-dom";
import type { DatabaseColumn, DatabaseRow, ResolvedDatabaseRef } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import { cellEditable, cellOptions, dateParts, displayCell, parseCellDraft, safeDatabaseUrl } from "./database-cell-model";
import { cellLinks, type DatabaseRef } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import { LinkChips } from "./DatabaseItemView";
import { LinkPicker } from "./link-picker/LinkPicker";
import { DatabaseSelectEditor } from "./DatabaseSelectEditor";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { DatabaseRelationEditor } from "./DatabaseRelationEditor";
import { DatabaseRelationChips, openDatabaseReference } from "./DatabaseRelationChips";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { DatabaseProgress, databaseProgress } from "./DatabaseProgress";
import { useContributionPoint } from "../../../apps/key-office/apps/key/src/renderer/contributions/registry";
import { useTextSelectionMenu, type TextSelectionContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import { columnTypeFor, columnTypes, pluginCellText, type ColumnCellContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/column-types";

type CellAnchor = { contextElement: Element; getBoundingClientRect(): DOMRect };

/** Where a cell was, kept as the table scrolls. The cell itself gives way to its editor, so
 *  this follows what holds it (the row's cell, the peek's property) at the same offset. */
function cellAnchor(el: Element): CellAnchor {
  const root = el.closest(".key-db-linked-cell") ?? el;
  const host = root.parentElement ?? root;
  const at = el.getBoundingClientRect();
  const from = host.getBoundingClientRect();
  return {
    contextElement: host,
    getBoundingClientRect: () => {
      const now = host.getBoundingClientRect();
      const x = at.left + now.left - from.left;
      const y = at.top + now.top - from.top;
      return { x, y, left: x, top: y, width: at.width, height: at.height, right: x + at.width, bottom: y + at.height, toJSON: () => ({}) } as DOMRect;
    },
  };
}

/** A cell's editor or picker, hung from the cell: below it (above when there is no room), kept
 *  in the window and following the cell as the table scrolls. The room it got is passed to the
 *  picker inside as `--key-popup-max`. `cover` lays it over the cell instead (the date editor). */
function CellPopup({ anchor, className, height, cover, onKeyDown, children }: { anchor: CellAnchor; className: string; height: number; cover?: boolean; onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useAnchoredOverlay(true, box, anchor, {
    placement: "bottom-start",
    gap: cover ? -anchor.getBoundingClientRect().height : 4,
    onPlace: () => {
      const el = box.current;
      const room = el ? parseFloat(el.style.maxHeight) : NaN;
      el?.style.setProperty("--key-popup-max", `${Math.min(height, Number.isFinite(room) ? room - 18 : height)}px`);
    },
  });
  return createPortal(<div ref={box} className={className} onKeyDown={onKeyDown}>{children}</div>, document.body);
}

/** One typed cell. The host validates committed values and merges stale cell writes. */
export function DatabaseCell({ column, row, position, onSelect, onMove, onCommit, onReturn, invoke, workspaceId, databaseId, refs, editOnMount, onEditStarted, onCreateOption, onIndent, onLinks }: {
  column: DatabaseColumn;
  row: DatabaseRow;
  position: { row: number; column: number };
  onSelect: () => void;
  onMove: (key: string, shift: boolean) => void;
  onReturn: () => void;
  onCommit: (value: unknown) => Promise<unknown>;
  invoke: Invoke;
  workspaceId: string;
  databaseId?: string;
  refs: ResolvedDatabaseRef[];
  editOnMount?: boolean;
  onEditStarted?: () => void;
  onCreateOption?: (name: string, selected: string[]) => Promise<unknown>;
  onIndent?: (outdent: boolean) => void;
  /** Saves the links attached to this cell (any column but a relation). */
  onLinks?: (refs: DatabaseRef[]) => Promise<unknown>;
}) {
  const [editing, setEditing] = useState(false);
  const [linking, setLinking] = useState(false);
  // F4b: the text selected in a text cell's editor, for the shared text/selection menu.
  const [selection, setSelection] = useState("");
  useEffect(() => { if (!editing) setSelection(""); }, [editing]);
  const links = column.type === "relation" ? [] : cellLinks(row.cells, column.id);
  const canLink = !!onLinks && column.type !== "relation";
  const linkButton = useRef<HTMLButtonElement>(null);
  const hot = useContext(RowHot);
  const beginLinks = (from?: Element | null) => { if (!canLink) return; const el = from ?? linkButton.current ?? button.current ?? relation.current; setAnchor(el ? cellAnchor(el) : null); setLinking(true); };
  // V7: a citation copied in Key, pasted into a text cell, links the cell to the works it cites.
  const pasteCite = (event: React.ClipboardEvent) => {
    if (!canLink || !["title", "text"].includes(column.type)) return;
    const payload = readCite(event.clipboardData, workspaceId);
    if (!payload) return;
    event.preventDefault();
    event.stopPropagation();
    void onLinks!(citeLinks(links, payload)).catch(() => toast("Could not save these links. Try again."));
  };
  const [draft, setDraft] = useState("");
  const [end, setEnd] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [optionQuery, setOptionQuery] = useState("");
  const input = useRef<HTMLInputElement | HTMLSelectElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const relation = useRef<HTMLSpanElement>(null);
  const newEmptyTitle = useRef(false);
  const [anchor, setAnchor] = useState<CellAnchor | null>(null);
  const value = row.cells[column.id];
  // A plugin column draws with its plugin's binding; while the plugin is off it is read-only text.
  useContributionPoint(columnTypes);
  const pluginType = column.type === "plugin" ? columnTypeFor(column.config) : undefined;
  const editable = cellEditable(column, row) && (column.type !== "plugin" || !!pluginType?.native.editor);
  useEffect(() => { if (editing) input.current?.focus(); }, [editing]);
  const begin = (typed?: string) => {
    if (!editable) return;
    const el = button.current ?? relation.current;
    setAnchor(el ? cellAnchor(el) : null);
    if (column.type === "select" || column.type === "multiSelect") {
      setSelected(column.type === "multiSelect" ? (Array.isArray(value) ? value.filter((x): x is string => typeof x === "string") : []) : typeof value === "string" ? [value] : []);
      setOptionQuery(typed ?? "");
    } else if (column.type === "date") {
      const parts = dateParts(value);
      setDraft(typed ?? parts.start);
      setEnd(parts.end);
    } else setDraft(typed ?? (value == null ? "" : String(value)));
    setEditing(true);
  };
  useEffect(() => {
    if (editOnMount) { newEmptyTitle.current = column.type === "title" && !value; begin(); onEditStarted?.(); }
    // A newly inserted row is edited once, after its cell mounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editOnMount]);
  const save = (next?: unknown, restoreFocus = true): boolean => {
    try {
      const parsed = next !== undefined ? next : column.type === "multiSelect" ? selected : parseCellDraft(column.type, draft, end);
      setEditing(false);
      newEmptyTitle.current = false;
      if (restoreFocus) onReturn();
      void onCommit(parsed).catch(() => toast("Could not save this cell. Try again."));
      return true;
    } catch (reason) { toast(reason instanceof Error ? reason.message : "Check the value and try again."); return false; }
  };
  const key = (event: KeyboardEvent<HTMLElement>) => {
    event.stopPropagation();
    if (editing) {
      if (event.key === "Escape") { event.preventDefault(); newEmptyTitle.current = false; setEditing(false); onReturn(); return; }
      if (event.key === "Enter" && column.type !== "multiSelect") { event.preventDefault(); save(); return; }
      if (event.key === "Tab" && column.type !== "multiSelect") {
        if (!event.shiftKey && newEmptyTitle.current && !draft.trim() && onIndent) {
          event.preventDefault(); newEmptyTitle.current = false; setEditing(false); onReturn(); onIndent(false); return;
        }
        if (column.type === "date") {
          const controls = Array.from(event.currentTarget.querySelectorAll<HTMLInputElement>("input"));
          const index = controls.indexOf(event.target as HTMLInputElement);
          if ((!event.shiftKey && index >= 0 && index < controls.length - 1) || (event.shiftKey && index > 0)) return;
        }
        event.preventDefault(); if (save()) onMove("Tab", event.shiftKey);
      }
      return;
    }
    if (canLink && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") { event.preventDefault(); beginLinks(event.currentTarget); return; }
    if (event.key === "Enter") {
      event.preventDefault();
      if (column.type === "title" && row.subject) { openDatabaseReference(row.subject, refs, invoke, workspaceId); return; }
      if (column.type === "checkbox" && editable) void onCommit(!value).catch(() => toast("Could not save this cell. Try again."));
      else begin();
    } else if (event.key === "Tab" && onIndent) {
      event.preventDefault(); onIndent(event.shiftKey);
    } else if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Tab"].includes(event.key)) {
      event.preventDefault(); onMove(event.key, event.shiftKey);
    } else if (editable && event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey && ["title", "text", "number", "date", "url", "select", "multiSelect"].includes(column.type)) {
      event.preventDefault(); begin(event.key);
    }
  };
  const options = cellOptions(column);
  const progress = column.type === "rollup" && (column.config as { fn?: unknown } | null)?.fn === "percentChecked" ? databaseProgress(value) : undefined;
  if (linking && anchor) return <CellPopup anchor={anchor} className="key-db-cell-popup key-db-link-popup" height={440}>
    <LinkPicker invoke={invoke} workspaceId={workspaceId} label={`Links in ${column.name}`} selected={links} labels={refs}
      onCancel={() => { setLinking(false); onReturn(); }}
      onCommit={(next, how) => { setLinking(false); onReturn(); void onLinks!(next).catch(() => toast("Could not save these links. Try again.")); if (how.move) onMove("Tab", how.move === "previous"); }} />
  </CellPopup>;
  if (editing && column.type === "relation" && anchor) return <CellPopup anchor={anchor} className="key-db-cell-popup key-db-link-popup" height={440}><DatabaseRelationEditor cell={databaseId ? { databaseId, rowId: row.id } : undefined} column={column} value={value} refs={refs} invoke={invoke} workspaceId={workspaceId}
    onSave={items => save(items)} onMove={(shift) => onMove("Tab", shift)} onCancel={() => { setEditing(false); onReturn(); }} /></CellPopup>;
  if (editing && ["select", "multiSelect"].includes(column.type) && anchor) return <CellPopup anchor={anchor} className="key-db-cell-popup" height={320}>
    <DatabaseSelectEditor column={column} selected={selected} initialQuery={optionQuery} onCancel={() => { setEditing(false); onReturn(); }} onMove={shift => onMove("Tab", shift)}
      onSave={(next, move, shift) => { if (save(next)) { if (move) onMove("Tab", !!shift); } }}
      onCreate={onCreateOption ? (name, current) => { setEditing(false); onReturn(); void onCreateOption(name, current).catch(() => toast("Could not create the option. Try again.")); } : undefined} />
  </CellPopup>;
  if (editing && column.type === "date" && anchor) return <CellPopup anchor={anchor} className="key-db-cell-popup key-db-date-editor" height={180} cover onKeyDown={key}>
    <Input ref={input as React.RefObject<HTMLInputElement>} aria-label={`Edit ${column.name}`} value={draft} onChange={event => setDraft(event.target.value)} onBlur={event => { if (!event.currentTarget.parentElement?.contains(event.relatedTarget)) save(undefined, false); }} />
    <Input aria-label={`${column.name} end`} placeholder="End (optional)" value={end} onChange={event => setEnd(event.target.value)} onBlur={event => { if (!event.currentTarget.parentElement?.contains(event.relatedTarget)) save(undefined, false); }} />
    <Input type="date" aria-label={`${column.name} date picker`} value={/^\d{4}-\d{2}-\d{2}/.test(draft) ? draft.slice(0, 10) : ""} onChange={event => setDraft(event.target.value ? event.target.value + (draft.length > 10 ? draft.slice(10) : "") : "")} onBlur={event => { if (!event.currentTarget.parentElement?.contains(event.relatedTarget)) save(undefined, false); }} />
    <Input type="date" aria-label={`${column.name} end date picker`} value={/^\d{4}-\d{2}-\d{2}/.test(end) ? end.slice(0, 10) : ""} onChange={event => setEnd(event.target.value ? event.target.value + (end.length > 10 ? end.slice(10) : "") : "")} onBlur={event => { if (!event.currentTarget.parentElement?.contains(event.relatedTarget)) save(undefined, false); }} />
  </CellPopup>;
  const pluginCx: ColumnCellContext = { workspaceId, databaseId: databaseId ?? "", rowId: row.id, columnId: column.id, value: value ?? null };
  if (editing && column.type === "plugin" && pluginType?.native.editor && anchor) {
    const cancel = () => { setEditing(false); onReturn(); };
    return <CellPopup anchor={anchor} className="key-db-cell-popup key-db-plugin-editor" height={360}
      onKeyDown={event => { event.stopPropagation(); if (event.key === "Escape") { event.preventDefault(); cancel(); } }}>
      {pluginType.native.editor({ ...pluginCx, commit: next => { save(next); }, cancel })}
    </CellPopup>;
  }
  if (editing && ["title", "text", "number", "url"].includes(column.type)) return <span className="key-db-cell-editor" onKeyDown={key} onPaste={pasteCite}>
    <Input ref={input as React.RefObject<HTMLInputElement>} aria-label={`Edit ${column.name}`} value={draft} onChange={event => setDraft(event.target.value)}
      onSelect={event => { if (column.type === "title" || column.type === "text") setSelection(selectedText(event.currentTarget)); }}
      onBlur={event => { if (!event.currentTarget.parentElement?.contains(event.relatedTarget)) save(undefined, false); }} />
    {selection && <CellSelectionMenu cx={{ text: selection, surface: "database", workspaceId, anchor: { databaseId, rowId: row.id, columnId: column.id } }} at={input.current} />}
  </span>;
  const body = column.type === "checkbox" ? <span tabIndex={0} role="gridcell" className="key-db-checkbox-cell" data-db-row={position.row} data-db-column={position.column} onFocus={onSelect} onKeyDown={key}>
    <ListCheckbox label={`${column.name}: ${value ? "Checked" : "Unchecked"}`} checked={!!value} disabled={!editable} tabIndex={-1} onChange={checked => void onCommit(checked).catch(() => toast("Could not save this cell. Try again."))} />
  </span> : column.type === "url" && safeDatabaseUrl(value) ? <span ref={relation} tabIndex={0} role="gridcell" className="key-db-url-cell" data-db-row={position.row} data-db-column={position.column} onFocus={onSelect} onKeyDown={key} onDoubleClick={event => { event.stopPropagation(); begin(); }}>
    <a href={safeDatabaseUrl(value)!} target="_blank" rel="noopener noreferrer" onMouseDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>{String(value)} <Icon name="external" size={11} /></a>
    {editable && <Button type="button" aria-label={`Edit ${column.name}`} onMouseDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); begin(); }}><Icon name="pen" size={11} /></Button>}
  </span> : column.type === "plugin" ? <span ref={relation} tabIndex={0} role="gridcell" className="key-db-plugin-cell" data-db-row={position.row} data-db-column={position.column} data-plugin-off={pluginType ? undefined : true}
    title={pluginType ? undefined : `${(column.config as { title?: unknown } | null)?.title ?? column.name} is turned off`}
    aria-label={`${column.name}: ${pluginCellText(value, column.config) || "Empty"}${editable ? "" : ", read only"}`}
    onFocus={onSelect} onKeyDown={key} onDoubleClick={event => { event.stopPropagation(); begin(); }}>
    {pluginType ? pluginType.native.cell(pluginCx) : pluginCellText(value, column.config)}
  </span> : column.type === "relation" || (column.type === "title" && row.subject) ? <span ref={relation} tabIndex={0} role="gridcell" className="key-db-relation-cell" data-db-row={position.row} data-db-column={position.column} onFocus={onSelect} onKeyDown={key} onDoubleClick={event => { event.stopPropagation(); begin(); }}>
    <DatabaseRelationChips value={column.type === "title" ? [row.subject] : value} refs={refs} invoke={invoke} workspaceId={workspaceId} onMore={editable ? () => begin() : undefined} />
    {column.type === "relation" && editable && <Button type="button" className="key-db-relation-edit" aria-label={`Edit ${column.name}`} onMouseDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); begin(); }} onKeyDown={event => event.stopPropagation()}><Icon name="plus" size={11} aria-hidden /></Button>}
  </span> : <Button ref={button} type="button" className={`key-db-cell-button${column.type === "select" || column.type === "multiSelect" ? " key-db-cell-pills" : ""}`} data-db-row={position.row} data-db-column={position.column} onFocus={onSelect} onKeyDown={key}
    title={column.type === "createdAt" || column.type === "updatedAt" ? new Date(column.type === "createdAt" ? row.createdAt : row.updatedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : undefined}
    onDoubleClick={event => { event.stopPropagation(); begin(); }} onClick={() => { if (column.type === "checkbox" && editable) void onCommit(!value).catch(() => toast("Could not save this cell. Try again.")); }}
    aria-label={`${column.name}: ${displayCell(column, row, refs) || "Empty"}${editable ? "" : ", read only"}`}>
    {progress ? <DatabaseProgress {...progress} label={`${column.name}: ${progress.done} of ${progress.total} done`} /> : column.type === "select" || column.type === "multiSelect" ? (Array.isArray(value) ? value : value == null ? [] : [value]).map(id => {
      const option = options.find(item => item.id === id);
      return <span key={String(id)} className="key-db-option-pill" data-color={option?.color ?? "gray"}>{option?.name ?? String(id)}</span>;
    }) : displayCell(column, row, refs)}
  </Button>;
  if (!canLink && !links.length) return body;
  // Links attached to any column sit after its value; the link button shows on hover.
  return <span className="key-db-linked-cell" data-has-links={links.length > 0 || undefined} onPaste={pasteCite}>
    {body}
    {links.length > 0 && <LinkChips refs={links} ends={refs} invoke={invoke} workspaceId={workspaceId} max={3} onMore={canLink ? () => beginLinks() : undefined} />}
    {canLink && (hot ? <Button ref={linkButton} type="button" className="key-db-link-add" aria-label={`Link items to ${column.name}`} title="Link items (⌘K)" tabIndex={-1}
      onMouseDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); beginLinks(event.currentTarget); }}><Icon name="link" size={12} /></Button>
      // Holds the button's place until the row is pointed at or focused (see RowHot).
      : <span className="key-db-link-add" aria-hidden="true" />)}
  </span>;
}

/** The text selected in a cell's editor, or "". */
export function selectedText(field: HTMLInputElement | HTMLTextAreaElement): string {
  const { selectionStart: from, selectionEnd: to, value } = field;
  return from === null || to === null || from === to ? "" : value.slice(from, to);
}

/** F4b: the shared `text/selection` menu under a text cell's editor while text is selected in it.
 *  Its rows keep the editor's focus (mouse-down does not take it), so the cell stays in editing. */
function CellSelectionMenu({ cx, at }: { cx: TextSelectionContext; at: HTMLElement | null }) {
  const rows = useTextSelectionMenu(cx);
  if (!rows.length || !at) return null;
  const rect = at.getBoundingClientRect();
  return createPortal(<div className="key-db-selection-menu" role="toolbar" aria-label="Selected text" style={{ left: rect.left, top: rect.bottom + 4 }}>
    {rows.map(row => <Button key={row.label} type="button" variant="ghost" size="compact" disabled={row.disabled} title={row.shortcut} onMouseDown={event => event.preventDefault()} onClick={() => void row.run()}>
      {row.icon && <Icon name={row.icon} size={13} />}{row.label}
    </Button>)}
  </div>, document.body);
}
