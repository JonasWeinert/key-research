import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { Button } from "@key/design-system";
import { useEffect, useMemo, useRef, useState } from "react";
import { PlainMarkdown, useNotesEditing } from "../../../apps/key-office/apps/key/src/renderer/note-editing";
import { GlobalDrawer } from "../../../apps/key-office/apps/key/src/renderer/GlobalDrawer";
import { DatabaseCell } from "./DatabaseCell";
import { DatabaseSubItems } from "./DatabaseSubItems";
import { createDatabaseOption } from "./database-column-model";
import { displayCell } from "./database-cell-model";
import { databaseCommands, type DatabaseClient, type DatabasePageRow, type DatabaseRef, type DatabaseViewSpec, type ResolvedDatabaseRef } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import { openDatabaseReference, relationItems } from "./DatabaseRelationChips";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { ItemLinkSections, ItemPeek, ItemTrail, ItemViewPanel, openItemInTab, useCrumbTitles } from "./DatabaseItemView";
import { refKey, LINK_KIND_ONE } from "./link-picker/link-search";
import type { ItemView } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import { DatabaseRowBodyWriter } from "./database-row-body";
import { subscribeDatabaseRefresh } from "./database-events";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";

/** Links attached to any of a row's columns. */
function attachedLinks(cells: Record<string, unknown>): DatabaseRef[] {
  const links = cells.$links;
  return links && typeof links === "object" ? Object.values(links as Record<string, unknown>).flatMap(value => relationItems(value)) : [];
}
/** Row properties and markdown body are read only when the row page is opened. */
export function DatabaseRowPeek({ client, rowId, index, total, spec, invoke, workspaceId, on, onClose, onNavigate }: {
  client: DatabaseClient; rowId: string; index: number; total: number; spec: DatabaseViewSpec; invoke: Invoke; workspaceId: string; onClose: () => void; onNavigate: (direction: -1 | 1) => Promise<void>;
  on?: (event: string, callback: (value: unknown) => void) => () => void;
}) {
  const commands = useMemo(() => databaseCommands(workspaceId), [invoke, workspaceId]);
  // The body in the notes' editor (org.key.notes's seam), or as Markdown while notes is off.
  const notes = useNotesEditing();
  const sources = useMemo(() => notes?.noteSources(invoke, workspaceId), [notes, invoke, workspaceId]);
  const [row, setRow] = useState<DatabasePageRow | null>();
  const [refs, setRefs] = useState<ResolvedDatabaseRef[]>([]);
  const [parent, setParent] = useState<{ id: string; title: string }>();
  const [closing, setClosing] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const writer = useRef<DatabaseRowBodyWriter | undefined>(undefined);
  const alive = useRef(true);
  const writeBody = (body: string) => {
    void writer.current?.write(body).catch(() => {
      if (alive.current) toast("Could not save the row body. Try again.");
    });
  };
  const cellWrites = useRef(new Map<string, { confirmed: unknown; pending: { value: unknown }[] }>());
  const preview = (full: DatabasePageRow): DatabasePageRow => {
    const cells = { ...full.cells };
    for (const column of client.schema?.columns.filter(column => column.type === "relation") ?? []) {
      if (!Array.isArray(cells[column.id])) continue;
      const refs = relationItems(cells[column.id]);
      cells[column.id] = { refs: refs.slice(0, 8), more: Math.max(0, refs.length - 8) };
    }
    return { ...full, cells };
  };
  useEffect(() => {
    let active = true;
    alive.current = true;
    cellWrites.current.clear();
    void (async () => {
      const [full, window] = await Promise.all([commands.row(client.databaseId, rowId), commands.window(client.databaseId, { ...spec, hiddenColumns: [] }, index, 1).catch(() => null)]);
      if (!full) { if (active) setRow(null); return; }
      const visible = window?.rows[0]?.id === rowId ? window.rows[0] : undefined;
      const parentId = visible?.parentId ?? full.parentId;
      const parentRef: DatabaseRef | undefined = parentId ? { kind: "record", id: client.databaseId, anchor: `row:${parentId}` } : undefined;
      const parentEnd = parentRef ? (await commands.resolve([parentRef]))[0] : undefined;
      const projected = preview(full);
      const merged = visible ? { ...projected, cells: { ...projected.cells, ...visible.cells } } : projected;
      const items: DatabaseRef[] = [...(full.subject ? [full.subject] : []), ...(client.schema?.columns.filter(column => column.type === "relation").flatMap(column => relationItems(merged.cells[column.id])) ?? []), ...attachedLinks(merged.cells)];
      const ends = visible && window ? window.resolvedRefs : await commands.resolve(items);
      if (!active) return;
      writer.current = new DatabaseRowBodyWriter(commands, client, rowId, full.body);
      setParent(parentId && parentEnd && parentEnd.exists !== false ? { id: parentId, title: parentEnd.anchorLabel || parentEnd.title || "Untitled row" } : undefined);
      setRefs(ends); setRow(merged);
    })().catch(() => { if (active) toast("Could not open this row. Try again."); });
    return () => { active = false; alive.current = false; };
  }, [client, rowId, index, commands]);
  useEffect(() => {
    if (!on || !row) return;
    let active = true, request = 0;
    const refresh = () => {
      const currentRequest = ++request;
      void (async () => {
        await client.whenSettled();
        const stored = await commands.row(client.databaseId, rowId);
        const full = stored ? preview(stored) : null;
        if (!full) { if (active && currentRequest === request) setRow(null); return; }
        const parentRef: DatabaseRef | undefined = full.parentId ? { kind: "record", id: client.databaseId, anchor: `row:${full.parentId}` } : undefined;
        const items: DatabaseRef[] = [
          ...(full.subject ? [full.subject] : []),
          ...(client.schema?.columns.filter(column => column.type === "relation").flatMap(column => relationItems(full.cells[column.id])) ?? []),
          ...attachedLinks(full.cells),
          ...(parentRef ? [parentRef] : []),
        ];
        const ends = await commands.resolve(items);
        if (!active || currentRequest !== request) return;
        const parentEnd = parentRef && ends.find(end => end.kind === parentRef.kind && end.id === parentRef.id && end.anchor === parentRef.anchor);
        setParent(full.parentId && parentEnd && parentEnd.exists !== false ? { id: full.parentId, title: parentEnd.anchorLabel || parentEnd.title || "Untitled row" } : undefined);
        setRefs(ends);
        setRow(previous => {
          if (!previous || previous.id !== rowId) return previous;
          const cells = { ...full.cells };
          for (const [column, state] of cellWrites.current) if (state.pending.length) cells[column] = state.pending[state.pending.length - 1].value;
          return { ...full, body: previous.body, cells };
        });
      })().catch(() => { if (active && currentRequest === request) toast("Could not refresh this row. Try again."); });
    };
    const off = subscribeDatabaseRefresh(on, workspaceId, client.databaseId, refresh);
    return () => { active = false; off(); };
  }, [on, client, commands, rowId, row?.id, workspaceId]);
  const leave = async (action: () => void | Promise<void>) => {
    if (closing) return;
    const active = document.activeElement as HTMLElement | null;
    if (active && container.current?.contains(active)) active.blur();
    setClosing(true);
    try { await writer.current?.flush(); await action(); }
    catch { toast("Could not save or navigate the row. Try again."); }
    finally { if (alive.current) setClosing(false); }
  };
  const close = () => leave(onClose);
  // Drilling into what the row links to: the row stays the root of the trail.
  const [trail, setTrail] = useState<DatabaseRef[]>([]);
  const rowRef: DatabaseRef = { kind: "record", id: client.databaseId, anchor: `row:${rowId}` };
  const drill = (ref: DatabaseRef) => setTrail(current => current.length && refKey(current[current.length - 1]) === refKey(ref) ? current : [...current, ref]);
  const crumbTitles = useCrumbTitles(trail, workspaceId);
  const [links, setLinks] = useState<ItemView>();
  useEffect(() => {
    let active = true;
    setLinks(undefined);
    commands.itemView(rowRef).then(view => { if (active) setLinks(view); }).catch(() => {});
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client.databaseId, rowId, row?.revision, commands]);
  const columns = client.schema?.columns ?? [];
  const titleColumn = columns.find(column => column.id === client.schema?.titleColumn);
  const rowTitle = row && titleColumn ? displayCell(titleColumn, row, refs) || "Untitled row" : "Row";
  const drilled = trail[trail.length - 1];
  return <GlobalDrawer presentation="sheet" label="Database row" busy={closing} onClose={() => void close()}>
    <ItemPeek.Provider value={drill}>
    <div ref={container} className="key-db-row-peek" onKeyDown={event => { if ((event.metaKey || event.ctrlKey) && event.key === "[" && trail.length) { event.preventDefault(); setTrail(current => current.slice(0, -1)); } }}>
      <ItemTrail trail={[{ key: refKey(rowRef), label: rowTitle }, ...trail.map(ref => ({ key: refKey(ref), label: LINK_KIND_ONE[ref.kind] ?? "Item" }))]} titles={{ ...crumbTitles, [refKey(rowRef)]: rowTitle }} onGo={index => setTrail(current => current.slice(0, index))} end={<Button type="button" className="key-item-view-close" onClick={() => void close()}>Close</Button>} />
      {drilled ? <>
        <ItemViewPanel key={refKey(drilled)} item={drilled} invoke={invoke} workspaceId={workspaceId} />
      </> : <>
      {parent && <nav aria-label="Parent row"><Button type="button" onClick={() => void leave(() => openDatabaseReference({ kind: "record", id: client.databaseId, anchor: `row:${parent.id}` }, [], invoke, workspaceId))}>{parent.title}</Button> /</nav>}
      <header>
        <h2>{rowTitle}</h2>
        <div className="key-db-row-navigation">
          <Button type="button" aria-label="Open in new tab" title="Open in new tab" onClick={() => void leave(() => openItemInTab(rowRef, undefined, workspaceId, invoke))}><Icon name="external" size={14} /></Button>
          <Button type="button" aria-label="Previous row" title="Previous row" disabled={closing || index <= 0} onClick={() => void leave(() => onNavigate(-1))}><Icon name="chevronUp" size={16} /></Button>
          <Button type="button" aria-label="Next row" title="Next row" disabled={closing || index >= total - 1} onClick={() => void leave(() => onNavigate(1))}><Icon name="chevronDown" size={16} /></Button>
          <Button type="button" disabled={closing} onClick={() => void close()}>Close</Button>
        </div>
      </header>
      {row === null && <p>This row no longer exists.</p>}
      {row && <>
        <div className="key-db-row-properties">{columns.map((column, columnIndex) => <div key={column.id}><span>{column.name}</span>
          <DatabaseCell databaseId={client.databaseId} column={column} row={row} refs={refs} onCreateOption={async (name, selected) => {
              const id = await createDatabaseOption(client, column, rowId, name, selected);
              setRow(current => current ? { ...current, cells: { ...current.cells, [column.id]: column.type === "multiSelect" ? [...new Set([...selected, id])] : id } } : current);
            }} position={{ row: 0, column: columnIndex }} invoke={invoke} workspaceId={workspaceId} onSelect={() => {}} onMove={() => {}} onReturn={() => {}}
            onCommit={async value => {
              let writes = cellWrites.current.get(column.id);
              if (!writes) {
                writes = { confirmed: row.cells[column.id], pending: [] };
                cellWrites.current.set(column.id, writes);
              }
              const edit = { value };
              writes.pending.push(edit);
              setRow(current => current ? preview({ ...current, cells: { ...current.cells, [column.id]: value } }) : current);
              try {
                const result = await client.apply([{ type: "setCell", rowId, columnId: column.id, value }]);
                const saved = result.rows.find(item => item.id === rowId);
                writes.confirmed = saved && Object.prototype.hasOwnProperty.call(saved.cells, column.id) ? saved.cells[column.id] : value;
                return result;
              } finally {
                writes.pending = writes.pending.filter(item => item !== edit);
                if (cellWrites.current.get(column.id) === writes) {
                  const displayed = writes.pending.length ? writes.pending[writes.pending.length - 1].value : writes.confirmed;
                  if (!writes.pending.length) cellWrites.current.delete(column.id);
                  setRow(current => current ? preview({ ...current, cells: { ...current.cells, [column.id]: displayed } }) : current);
                }
              }
            }} onLinks={column.type === "relation" ? undefined : async refsNext => {
              setRow(current => current ? { ...current, cells: { ...current.cells, $links: { ...((current.cells.$links as Record<string, unknown>) ?? {}), [column.id]: refsNext } } } : current);
              return client.apply([{ type: "setCellLinks", rowId, columnId: column.id, refs: refsNext }]);
            }} />
        </div>)}</div>
        {links && <ItemLinkSections view={{ ...links, outgoing: links.outgoing.filter(link => link.label !== "Subject") }} invoke={invoke} workspaceId={workspaceId} />}
        <DatabaseSubItems client={client} rowId={rowId} invoke={invoke} workspaceId={workspaceId} on={on} leave={leave} />
        {!notes || !sources ? <PlainMarkdown value={row.body} onChange={writeBody} placeholder="Start writing…" /> : <notes.NoteEditor value={row.body} onChange={writeBody}
          searchSources={sources.searchSources} resolveSource={sources.resolveSource} onOpenSource={sources.onOpenSource} searchItems={sources.searchItems} searchItemsMore={sources.searchItemsMore} onOpenItem={sources.onOpenItem} media={sources.media}
          citationFinder={sources.citationFinder} citeLabel={sources.citeLabel} formatCitations={sources.formatCitations} formatBibliography={sources.formatBibliography} renderCitations={sources.renderCitations} checkCitations={sources.checkCitations} listCitationStyles={sources.listCitationStyles} restoreSource={sources.restoreSource} placeholder="Start writing…" />}
      </>}
      </>}
    </div>
    </ItemPeek.Provider>
  </GlobalDrawer>;
}
