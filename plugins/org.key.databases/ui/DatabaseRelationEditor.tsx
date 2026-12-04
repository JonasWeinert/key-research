import { useEffect, useRef, useState } from "react";
import { databaseCommands, type DatabaseColumn, type DatabaseRef, type ResolvedDatabaseRef } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import { relationItems, relationMore } from "./database-relation-model";
import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { LinkPicker } from "./link-picker/LinkPicker";
import { refKey } from "./link-picker/link-search";

/** The order a relation is saved in: kept links in their place, then links on pages that
 *  were never loaded, then new ones; each item once (an absent anchor equals a null one). */
export function relationSaveOrder(original: DatabaseRef[], chosen: DatabaseRef[], unseen: DatabaseRef[]): DatabaseRef[] {
  const kept = new Set(chosen.map(refKey)), known = new Set(original.map(refKey)), seen = new Set<string>();
  return [...original.filter(ref => kept.has(refKey(ref))), ...unseen, ...chosen.filter(ref => !known.has(refKey(ref)))]
    .filter(ref => !seen.has(refKey(ref)) && !!seen.add(refKey(ref)))
    .map(ref => ({ kind: ref.kind, id: ref.id, ...(ref.anchor ? { anchor: ref.anchor } : {}) }));
}

/** Creates a row titled `text` at the end of a target database, for "New row". */
export async function createTargetRow(workspaceId: string, databaseId: string, text: string): Promise<DatabaseRef> {
  const commands = databaseCommands(workspaceId);
  const opened = await commands.open(databaseId);
  const last = opened.rowCount ? (await commands.window(databaseId, {}, opened.rowCount - 1, 1)).rows[0]?.rank ?? null : null;
  const rank = await commands.rankBetween(last, null);
  const rowId = `r_${crypto.randomUUID()}`;
  await commands.apply(databaseId, opened.revision, [{ type: "addRow", rowId, rank, cells: { [opened.schema.titleColumn]: text } }]);
  return { kind: "record", id: databaseId, anchor: `row:${rowId}` };
}

/** A relation cell's editor: the link picker over Key's search, limited to the column's
 *  kinds or target database, with long relations paged in on request. */
export function DatabaseRelationEditor({ column, value, invoke, workspaceId, onSave, onCancel, onMove, refs = [], allowAnchors = true, commitOnTab = true, disabled = false, cell, commitLabel, footer, commitRef }: {
  cell?: { databaseId: string; rowId: string };
  column: DatabaseColumn; value: unknown; invoke: Invoke; workspaceId: string;
  onSave: (value: DatabaseRef[]) => void; onCancel: () => void; onMove: (shift: boolean) => void;
  refs?: ResolvedDatabaseRef[];
  allowAnchors?: boolean;
  commitOnTab?: boolean;
  disabled?: boolean;
  commitLabel?: string;
  footer?: boolean; commitRef?: { current: (() => void) | null };
}) {
  const original = useRef(relationItems(value));
  const [loaded, setLoaded] = useState<DatabaseRef[]>(() => relationItems(value));
  const offset = useRef(original.current.length);
  const [more, setMore] = useState(relationMore(value));
  const [labels, setLabels] = useState<ResolvedDatabaseRef[]>(refs);
  const [busy, setBusy] = useState(false);
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const config = (column.config ?? {}) as { kinds?: string[]; targetDatabase?: string };
  const page = (start: number) => {
    if (!cell) throw Error("Cannot page this relation");
    return databaseCommands(workspaceId).cellRefs(cell.databaseId, cell.rowId, column.id, start, 50);
  };
  const loadMore = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const next = await page(offset.current);
      if (!active.current) return;
      if (!next.refs.length && next.total > offset.current) throw Error("Empty relation page");
      offset.current += next.refs.length;
      original.current.push(...next.refs);
      setLoaded(current => [...current, ...next.refs]);
      setLabels(current => [...current, ...next.resolvedRefs]);
      setMore(Math.max(0, next.total - offset.current));
    } catch { if (active.current) toast("Could not load these links. Try again."); }
    finally { if (active.current) setBusy(false); }
  };
  const commit = async (chosen: DatabaseRef[], move?: "next" | "previous") => {
    if (busy || disabled) return;
    setBusy(true);
    try {
      // Links on pages never shown cannot have been taken out: keep them.
      const unseen: DatabaseRef[] = [];
      let remaining = more, cursor = offset.current;
      while (remaining > 0) {
        const next = await page(cursor);
        if (!active.current) return;
        if (!next.refs.length && next.total > cursor) throw Error("Empty relation page");
        cursor += next.refs.length;
        unseen.push(...next.refs);
        remaining = Math.max(0, next.total - cursor);
      }
      onSave(relationSaveOrder(original.current, chosen, unseen));
      if (move && commitOnTab) onMove(move === "previous");
    } catch { if (active.current) toast("Could not save these links. Try again."); }
    finally { if (active.current) setBusy(false); }
  };
  // "Add all that match": the host finds every item the column can link to that matches (not
  // only the listed ones); they join what is chosen and are saved with Done, one undo step.
  const matchAll = async (text: string) => {
    if (!cell) return undefined;
    try {
      const found = await databaseCommands(workspaceId).linkMatching(cell.databaseId, cell.rowId, column.id, text);
      if (!found.refs.length) { toast(`Nothing matches “${text}”`); return undefined; }
      setLabels(current => [...current, ...found.resolvedRefs]);
      toast(found.capped ? `Added the first ${found.refs.length} that match` : `Added ${found.refs.length} that match`);
      return { refs: found.refs, labels: found.resolvedRefs };
    } catch {
      if (active.current) toast("Could not find the matching items. Try again.");
      return undefined;
    }
  };
  return <div className="key-db-cell-editor key-db-relation-editor">
    <LinkPicker invoke={invoke} workspaceId={workspaceId} label={`Find items for ${column.name}`} kinds={config.kinds} targetDatabase={config.targetDatabase}
      allowAnchors={allowAnchors} selected={loaded} labels={labels} more={more} onLoadMore={cell ? () => void loadMore() : undefined} busy={busy || disabled} commitLabel={commitLabel} footer={footer} commitRef={commitRef}
      onMatchAll={cell ? text => matchAll(text) : undefined}
      onCreate={config.targetDatabase ? { label: text => `New row “${text}”`, run: text => createTargetRow(workspaceId, config.targetDatabase!, text).catch(() => { toast("Could not create the row. Try again."); return undefined; }) } : undefined}
      onCancel={onCancel} onCommit={(chosen, how) => void commit(chosen, how.move)} />
  </div>;
}
