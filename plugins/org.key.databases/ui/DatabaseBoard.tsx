import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@key/design-system";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ContextMenu } from "../../../apps/key-office/apps/key/src/renderer/DatabaseView";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { DatabaseBoardWindow } from "./database-board-window";
import { boardCellValue, boardDefaultProperties, boardGroups, prepareBoardReorder, type BoardGroup } from "./database-board-model";
import { cellOptions, displayCell } from "./database-cell-model";
import { databaseCommands, type DatabaseClient, type DatabaseColumn, type ResolvedDatabaseRef, type DatabaseViewSpec, type DatabaseWindow, type DatabaseWindowRow } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import { prepareInsertDatabaseRow } from "./database-rows-model";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { DatabaseProgress, databaseProgress } from "./DatabaseProgress";
import { subscribeDatabaseRefresh } from "./database-events";

type Options = { groupColumn: string; hiddenGroups: string[]; collapsedGroups: string[]; properties?: string[] };
type Drag = { row: DatabaseWindowRow; group: string };

/** Each column pages independently; the host supplies its membership and order. */
export function DatabaseBoard({ client, invoke, workspaceId, spec, options, nested, focused, on, onOptions, onConfigure, onOpen, onError }: {
  client: DatabaseClient; invoke: Invoke; workspaceId: string; spec: DatabaseViewSpec; options: Options; nested: boolean; focused: boolean;
  on: (event: string, callback: (value: unknown) => void) => () => void;
  onOptions: (options: Options) => void; onConfigure: () => void; onOpen: (row: DatabaseWindowRow) => void; onError: () => void;
}) {
  const commands = useMemo(() => databaseCommands(workspaceId), [invoke, workspaceId]);
  const column = client.schema?.columns.find(item => item.id === options.groupColumn && ["select", "checkbox", "relation"].includes(item.type));
  const boardSpec = { ...spec, group: column?.id ?? null };
  const specKey = JSON.stringify(boardSpec);
  const [metadata, setMetadata] = useState<DatabaseWindow>();
  const [generation, setGeneration] = useState(0);
  const drag = useRef<Drag | null>(null);
  useEffect(() => {
    const refresh = () => setGeneration(value => value + 1);
    return subscribeDatabaseRefresh(on, workspaceId, client.databaseId, refresh);
  }, [on, client, workspaceId]);
  useEffect(() => {
    if (!column) { setMetadata(undefined); return; }
    let active = true;
    void commands.window(client.databaseId, JSON.parse(specKey), 0, 1, focused ? "foreground" : "visible").then(value => { if (active) setMetadata(value); }).catch(() => { if (active) onError(); });
    return () => { active = false; };
  }, [commands, client, column?.id, specKey, focused, generation, client.revision]);
  if (!column) return <div className="key-db-layout-empty"><p>Choose a select, checkbox or relation column to use this board.</p><Button type="button" onClick={onConfigure}>Choose group column</Button></div>;
  const groups = boardGroups(column, metadata?.groups ?? [], metadata?.resolvedRefs);
  if (!groups.some(group => group.key === "")) groups.push({ key: "", label: "No value", value: null, count: 0 });
  const updateKeys = (field: "hiddenGroups" | "collapsedGroups", key: string, add: boolean) => onOptions({ ...options, [field]: add ? [...new Set([...options[field], key])] : options[field].filter(item => item !== key) });
  const move = async (moving: Drag, group: BoardGroup, target?: { id: string; offset: number }) => {
    try {
      if (moving.group !== group.key) {
        // A group move replaces a stored value, so read beyond the window preview first.
        const current = column.type === "relation" ? (await commands.row(client.databaseId, moving.row.id))?.cells[column.id] : moving.row.cells[column.id];
        await client.apply([{ type: "setCell", rowId: moving.row.id, columnId: column.id, value: boardCellValue(column, group, current) }]);
      }
      else if (!boardSpec.sorts?.length) {
        if (target) { const ops = await prepareBoardReorder(commands, client.databaseId, boardSpec, group.key, moving.row.id, target); if (ops.length) await client.apply(ops); }
        else if (group.count) {
          const end = await commands.window(client.databaseId, boardSpec, group.count - 1, 1, focused ? "foreground" : "visible", group.key);
          const last = end.rows[0];
          if (!last || end.total !== group.count) throw Error("The group order changed");
          if (last.id !== moving.row.id) await client.apply([{ type: "moveRow", rowId: moving.row.id, rank: await commands.rankBetween(last.rank, null) }]);
        }
      }
      setGeneration(value => value + 1);
    } catch { onError(); }
  };
  const add = async (group: BoardGroup) => {
    try {
      const ops = await prepareInsertDatabaseRow(commands, client);
      const op = ops[0];
      if (op?.type !== "addRow") throw Error("Could not prepare row");
      await client.apply([{ ...op, cells: { [column.id]: boardCellValue(column, group) } }]);
      setGeneration(value => value + 1);
    } catch { onError(); }
  };
  return <section className="key-db-board" aria-label="Board">
    {groups.filter(group => !options.hiddenGroups.includes(group.key)).map(group => <BoardColumn key={group.key} group={group} commands={commands} client={client} specKey={specKey} focused={focused} generation={generation} options={options} nested={nested} drag={drag}
      collapsed={options.collapsedGroups.includes(group.key)} onCollapse={value => updateKeys("collapsedGroups", group.key, value)} onHide={() => updateKeys("hiddenGroups", group.key, true)} onMove={move} onAdd={add} onOpen={onOpen} />)}
    {!!options.hiddenGroups.length && <div className="key-db-board-hidden"><strong>Hidden groups</strong>{groups.filter(group => options.hiddenGroups.includes(group.key)).map(group => <Button key={group.key} type="button" onClick={() => updateKeys("hiddenGroups", group.key, false)}>Show {group.label}</Button>)}</div>}
  </section>;
}

function BoardColumn({ group, commands, client, specKey, focused, generation, options, nested, drag, collapsed, onCollapse, onHide, onMove, onAdd, onOpen }: {
  group: BoardGroup; commands: ReturnType<typeof databaseCommands>; client: DatabaseClient; specKey: string; focused: boolean; generation: number; options: Options; nested: boolean; drag: React.MutableRefObject<Drag | null>; collapsed: boolean;
  onCollapse: (value: boolean) => void; onHide: () => void; onMove: (drag: Drag, group: BoardGroup, target?: { id: string; offset: number }) => void; onAdd: (group: BoardGroup) => void; onOpen: (row: DatabaseWindowRow) => void;
}) {
  const [, redraw] = useState(0);
  const scroll = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number }>();
  const pager = useMemo(() => new DatabaseBoardWindow(commands, client.databaseId, JSON.parse(specKey), group.key, group.count, focused ? "foreground" : "visible", () => redraw(n => n + 1)), [commands, client, specKey, group.key, focused]);
  useEffect(() => { pager.refresh(group.count, focused ? "foreground" : "visible"); }, [pager, group.count, generation]);
  useEffect(() => () => pager.dispose(), [pager]);
  const columns = client.schema?.columns ?? [];
  const title = columns.find(item => item.id === client.schema?.titleColumn);
  const shown = options.properties ?? boardDefaultProperties(columns, client.schema?.titleColumn, options.groupColumn, (JSON.parse(specKey) as DatabaseViewSpec).hiddenColumns);
  const properties = shown.flatMap(id => { const item = columns.find(column => column.id === id); return item ? [item] : []; });
  const virtualizer = useVirtualizer({ count: collapsed ? 0 : pager.total, getScrollElement: () => scroll.current, estimateSize: () => 56 + properties.length * 24, measureElement: element => element.getBoundingClientRect().height + 8, overscan: 2, initialRect: { width: 260, height: 600 } });
  const items = virtualizer.getVirtualItems();
  const first = items[0]?.index ?? 0, last = items.at(-1)?.index ?? -1;
  useEffect(() => { pager.setViewport(first, collapsed ? 0 : Math.max(0, last - first + 1)); }, [pager, first, last, collapsed]);
  return <div className={`key-db-board-column${collapsed ? " is-collapsed" : ""}`} onDragOver={event => { if (drag.current) event.preventDefault(); }} onDrop={event => { if (!drag.current) return; event.preventDefault(); const moving = drag.current; drag.current = null; onMove(moving, group); }}>
    <header><strong>{group.label}</strong><span>{group.count}</span><Button type="button" aria-label={`${group.label} column menu`} onClick={event => { const rect = event.currentTarget.getBoundingClientRect(); setMenu({ x: rect.left, y: rect.bottom }); }}><Icon name="more" size={14} /></Button></header>
    {menu && <ContextMenu x={menu.x} y={menu.y} label={`${group.label} column`} onClose={() => setMenu(undefined)}>{close => <><Button type="button" role="menuitem" onClick={() => { onCollapse(!collapsed); close(); }}>{collapsed ? "Expand" : "Collapse"}</Button><Button type="button" role="menuitem" onClick={() => { onHide(); close(); }}>Hide</Button></>}</ContextMenu>}
    {!collapsed && <><div className="key-db-board-scroll" ref={scroll}><div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
      {items.map(virtual => { const index = virtual.index; const item = pager.rowAt(index); if (!item) return null; const { row, refs } = item; return <Button className="key-db-board-card" type="button" key={row.id} data-index={index} aria-description={`Card ${index + 1} of ${group.count} in ${group.label}`} ref={virtualizer.measureElement} style={{ top: virtual.start }} draggable
        onDragStart={event => { drag.current = { row, group: group.key }; event.dataTransfer.setData("text/plain", row.id); event.dataTransfer.effectAllowed = "move"; }} onDragEnd={() => { drag.current = null; }}
        onDrop={event => { if (!drag.current) return; event.preventDefault(); event.stopPropagation(); const moving = drag.current; drag.current = null; onMove(moving, group, { id: row.id, offset: index }); }} onClick={() => onOpen(row)}>
        <strong>{title ? displayCell(title, row, refs) || "Untitled" : "Untitled"}</strong>
        <BoardCardFields properties={properties} row={row} refs={refs} />
        {nested && row.childCount > 0 && (client.schema?.doneColumn ? <DatabaseProgress done={row.childDone} total={row.childCount} label={`${row.childDone} of ${row.childCount} sub-items done`} /> : <small>{row.childCount} sub-items</small>)}
      </Button>; })}
    </div></div><Button type="button" className="key-db-board-add" onClick={() => onAdd(group)}>+ New</Button></>}
  </div>;
}

/** A card's fields under its title: option values as pills on one line, every other value as a
 *  quiet line of its own, ellipsised. Empty fields take no room. */
function BoardCardFields({ properties, row, refs }: { properties: DatabaseColumn[]; row: DatabaseWindowRow; refs: ResolvedDatabaseRef[] }) {
  const pills: React.ReactNode[] = [], lines: React.ReactNode[] = [];
  for (const property of properties) {
    const value = row.cells[property.id];
    const progress = property.type === "rollup" && (property.config as { fn?: unknown } | null)?.fn === "percentChecked" ? databaseProgress(value) : undefined;
    if (progress) { lines.push(<span className="key-db-board-property" key={property.id}><DatabaseProgress {...progress} label={`${property.name}: ${progress.done} of ${progress.total} done`} /></span>); continue; }
    if (property.type === "select" || property.type === "multiSelect") {
      const ids = (Array.isArray(value) ? value : value == null ? [] : [value]).map(String);
      for (const option of cellOptions(property).filter(item => ids.includes(item.id))) pills.push(<span className="key-db-option-pill" data-color={option.color} key={`${property.id}:${option.id}`} title={`${property.name}: ${option.name}`}>{option.name}</span>);
      continue;
    }
    if (property.type === "checkbox") { if (value) lines.push(<span className="key-db-board-property" key={property.id} title={property.name}><Icon name="check" size={12} />{property.name}</span>); continue; }
    const text = displayCell(property, row, refs);
    // A bare "20" or "0.18" says nothing: each value carries its field's name.
    if (text) lines.push(<span className="key-db-board-property" key={property.id} title={`${property.name}: ${text}`}><span className="key-db-board-field">{property.name}</span><span className="key-db-board-value">{text}</span></span>);
  }
  return <>{!!pills.length && <span className="key-db-board-pills">{pills}</span>}{lines}</>;
}
