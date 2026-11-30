import { toast } from "./item-actions";
import { Button } from "@key/design-system";
import { useEffect, useMemo, useRef, useState } from "react";
import NoteEditor from "./note-editor";
import { noteSources } from "./note-sources";
import { GlobalDrawer } from "./GlobalDrawer";
import { DatabaseCell } from "./DatabaseCell";
import { DatabaseSubItems } from "./DatabaseSubItems";
import { createDatabaseOption } from "./database-column-model";
import { displayCell } from "./database-cell-model";
import { databaseCommands, type DatabaseClient, type DatabasePageRow, type DatabaseRef, type DatabaseViewSpec, type ResolvedDatabaseRef } from "./database-client";
import { openDatabaseReference, relationItems } from "./DatabaseRelationChips";
import { Icon } from "./icons";
import { DatabaseRowBodyWriter } from "./database-row-body";
import type { Invoke } from "./library-api";

/** Row properties and markdown body are read only when the row page is opened. */
export function DatabaseRowPeek({ client, rowId, index, total, spec, invoke, workspaceId, onClose, onNavigate }: {
  client: DatabaseClient; rowId: string; index: number; total: number; spec: DatabaseViewSpec; invoke: Invoke; workspaceId: string; onClose: () => void; onNavigate: (direction: -1 | 1) => Promise<void>;
}) {
  const commands = useMemo(() => databaseCommands(invoke, workspaceId), [invoke, workspaceId]);
  const sources = useMemo(() => noteSources(invoke, workspaceId), [invoke, workspaceId]);
  const [row, setRow] = useState<DatabasePageRow | null>();
  const [refs, setRefs] = useState<ResolvedDatabaseRef[]>([]);
  const [parent, setParent] = useState<{ id: string; title: string }>();
  const [closing, setClosing] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const writer = useRef<DatabaseRowBodyWriter | undefined>(undefined);
  const alive = useRef(true);
  useEffect(() => {
    let active = true;
    alive.current = true;
    void (async () => {
      const [full, window] = await Promise.all([commands.row(client.databaseId, rowId), commands.window(client.databaseId, spec, index, 1).catch(() => null)]);
      if (!full) { if (active) setRow(null); return; }
      const visible = window?.rows[0]?.id === rowId ? window.rows[0] : undefined;
      const parentId = visible?.parentId;
      const parentRef: DatabaseRef | undefined = parentId ? { kind: "record", id: client.databaseId, anchor: `row:${parentId}` } : undefined;
      const parentEnd = parentRef ? (await commands.resolve([parentRef]))[0] : undefined;
      const merged = visible ? { ...full, cells: { ...full.cells, ...visible.cells } } : full;
      const items: DatabaseRef[] = [...(full.subject ? [full.subject] : []), ...(client.schema?.columns.filter(column => column.type === "relation").flatMap(column => relationItems(full.cells[column.id])) ?? [])];
      const ends = visible && window ? window.resolvedRefs : await commands.resolve(items);
      if (!active) return;
      writer.current = new DatabaseRowBodyWriter(commands, client, rowId, full.body);
      setParent(parentId && parentEnd ? { id: parentId, title: parentEnd.anchorLabel || parentEnd.title || "Untitled row" } : undefined);
      setRefs(ends); setRow(merged);
    })().catch(reason => { if (active) toast("Could not open this row. Try again."); });
    return () => { active = false; alive.current = false; };
  }, [client, rowId, index, commands]);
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
  const columns = client.schema?.columns ?? [];
  const titleColumn = columns.find(column => column.id === client.schema?.titleColumn);
  return <GlobalDrawer presentation="sheet" label="Database row" busy={closing} onClose={() => void close()}>
    <div ref={container} className="key-db-row-peek">
      {parent && <nav aria-label="Parent row"><Button type="button" onClick={() => void leave(() => openDatabaseReference({ kind: "record", id: client.databaseId, anchor: `row:${parent.id}` }, [], invoke, workspaceId))}>{parent.title}</Button> /</nav>}
      <header>
        <h2>{row && titleColumn ? displayCell(titleColumn, row, refs) || "Untitled row" : "Row"}</h2>
        <div className="key-db-row-navigation">
          <Button type="button" aria-label="Previous row" title="Previous row" disabled={closing || index <= 0} onClick={() => void leave(() => onNavigate(-1))}><Icon name="chevronUp" size={16} /></Button>
          <Button type="button" aria-label="Next row" title="Next row" disabled={closing || index >= total - 1} onClick={() => void leave(() => onNavigate(1))}><Icon name="chevronDown" size={16} /></Button>
          <Button type="button" disabled={closing} onClick={() => void close()}>Close</Button>
        </div>
      </header>
      {row === null && <p>This row no longer exists.</p>}
      {row && <>
        <div className="key-db-row-properties">{columns.map((column, columnIndex) => <div key={column.id}><span>{column.name}</span>
          <DatabaseCell column={column} row={row} refs={refs} onCreateOption={async (name, selected) => {
              const id = await createDatabaseOption(client, column, rowId, name, selected);
              setRow(current => current ? { ...current, cells: { ...current.cells, [column.id]: column.type === "multiSelect" ? [...new Set([...selected, id])] : id } } : current);
            }} position={{ row: 0, column: columnIndex }} invoke={invoke} workspaceId={workspaceId} onSelect={() => {}} onMove={() => {}} onReturn={() => {}}
            onCommit={async value => {
              const before = row.cells[column.id];
              setRow(current => current ? { ...current, cells: { ...current.cells, [column.id]: value } } : current);
              try { return await client.apply([{ type: "setCell", rowId, columnId: column.id, value }]); }
              catch (reason) { setRow(current => current ? { ...current, cells: { ...current.cells, [column.id]: before } } : current); throw reason; }
            }} />
        </div>)}</div>
        <DatabaseSubItems client={client} rowId={rowId} invoke={invoke} workspaceId={workspaceId} leave={leave} />
        <NoteEditor value={row.body} onChange={body => { void writer.current?.write(body).catch(() => { if (alive.current) toast("Could not save the row body. Try again."); }); }}
          searchSources={sources.searchSources} resolveSource={sources.resolveSource} onOpenSource={sources.onOpenSource} searchItems={sources.searchItems} searchItemsMore={sources.searchItemsMore} onOpenItem={sources.onOpenItem} media={sources.media}
          citationFinder={sources.citationFinder} citeLabel={sources.citeLabel} formatCitations={sources.formatCitations} formatBibliography={sources.formatBibliography} renderCitations={sources.renderCitations} checkCitations={sources.checkCitations} listCitationStyles={sources.listCitationStyles} restoreSource={sources.restoreSource} placeholder="Start writing…" />
      </>}
    </div>
  </GlobalDrawer>;
}
