import { Button, Input } from "@key/design-system";
import { OverflowItem, OverflowToolbar } from "@key/design-system/overflow";
import { useDismiss } from "@key-reader/ui/dismiss";
import { useEffect, useRef, useState } from "react";
import { DatabaseColumnMenu, DatabaseGroupMenu, DatabaseSortMenu, type DatabaseColumn } from "../../../apps/key-office/apps/key/src/renderer/DatabaseView";
import { DatabaseFilterChips } from "./DatabaseFilterChips";
import { condition, DatabaseFilterSheet } from "./DatabaseFilterSheet";
import { filterConditionCount } from "./database-toolbar-model";
import type { DatabaseColumn as StoredColumn, DatabaseFilter } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import type { DatabaseViewState } from "../../../apps/key-office/apps/key/src/renderer/database-view-model";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { DatabaseAddMenu } from "./DatabaseAddMenu";

export function UserDatabaseToolbar<T>({ columns, storedColumns, viewState, filter, operators, invoke, workspaceId, search, onSearch, onViewChange, onFilter, filterRequest, onAddFromLibrary, onAutoAddRules, onAddTable, more, customLayout = false }: {
  columns: DatabaseColumn<T>[];
  storedColumns: StoredColumn[];
  viewState: DatabaseViewState;
  filter: DatabaseFilter | null;
  operators: Record<string, string[]>;
  invoke: Invoke;
  workspaceId: string;
  search: string;
  onSearch: (value: string) => void;
  onViewChange: (patch: Partial<DatabaseViewState>) => void;
  onFilter: (filter: DatabaseFilter | null) => void;
  filterRequest?: { columnId: string; token: number };
  onAddFromLibrary: () => void;
  onAutoAddRules?: () => void;
  /** The database's settings sheets, in its options menu. */
  more?: readonly { label: string; run: () => void }[];
  /** A table not in a container: make one with a new table beside it (B1). */
  onAddTable?: () => void;
  customLayout?: boolean;
}) {
  const [filterOpen, setFilterOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [filterDraft, setFilterDraft] = useState<DatabaseFilter | null>(filter);
  useEffect(() => {
    if (!filterRequest) return;
    const column = storedColumns.find(item => item.id === filterRequest.columnId);
    if (!column) return;
    const next = condition(column, operators);
    setFilterDraft(filter ? { kind: "all", filters: [filter, next] } : next);
    setFilterOpen(true);
  }, [filterRequest]);
  const filterAnchor = useRef<HTMLDivElement>(null);
  useDismiss(filterOpen, { refs: [filterAnchor], anchor: filterAnchor, onDismiss: () => setFilterOpen(false) });
  const count = filterConditionCount(filter);
  const fields: [string, string][] = storedColumns.map(column => [column.id, column.name]);
  // One line at any pane width (OverflowToolbar): labels go first, then Columns, Group, Sort and
  // "Add from library" move into the More menu; Filter, search and the options stay.
  return <><OverflowToolbar label="Database toolbar" className="key-db-toolbar">
    <OverflowItem id="filter" priority={1} collapse="icon" label="Filter…" icon={<Icon name="filter" size={13} />}>
    <div ref={filterAnchor} className="kx-menu">
      <Button type="button" className="kx-control" data-active={count > 0 || undefined} aria-expanded={filterOpen}
        aria-haspopup="dialog" aria-label="Filter" disabled={!Object.keys(operators).length} onClick={() => { if (!filterOpen) setFilterDraft(filter); setFilterOpen(value => !value); }}>
        <Icon name="filter" size={14} /> <span data-ovf-label>Filter</span> {count > 0 && <span className="kx-count">{count}</span>}
      </Button>
      {filterOpen && <DatabaseFilterSheet key={filterRequest?.token ?? 0} initial={filterDraft} columns={storedColumns} operators={operators} invoke={invoke} workspaceId={workspaceId}
        onClose={() => setFilterOpen(false)} onSave={next => { onFilter(next); setFilterOpen(false); }} />}
    </div>
    </OverflowItem>
    <OverflowItem id="sort" priority={2} collapse="icon" label="Sort…" icon={<Icon name="sort" size={13} />}>
      <DatabaseSortMenu sorts={viewState.sorts} fields={fields} allowEmpty onChange={sorts => onViewChange({ sorts })} />
    </OverflowItem>
    {!customLayout && viewState.layout !== "grid" && <OverflowItem id="group" priority={3} collapse="icon" label="Group…" icon={<Icon name="layers" size={13} />}>
      <DatabaseGroupMenu group={viewState.group} fields={fields} onChange={group => onViewChange({ group })} />
    </OverflowItem>}
    {!customLayout && viewState.layout === "table" && <OverflowItem id="columns" priority={4} collapse="icon" label="Columns…" icon={<Icon name="columns" size={13} />}>
      <DatabaseColumnMenu columns={columns} settings={viewState} indicateChanges onChange={onViewChange} />
    </OverflowItem>}
    <OverflowItem id="search" priority={0} label="Search" className="key-db-toolbar-search" grow={searchOpen || !!search} minWidth={120}>
      {searchOpen || search ? <Input autoFocus aria-label="Search database" placeholder="Search" value={search} onChange={event => onSearch(event.target.value)}
        onBlur={() => { if (!search) setSearchOpen(false); }} onKeyDown={event => { if (event.key === "Escape") { onSearch(""); setSearchOpen(false); } }} /> :
        <Button type="button" className="kx-control" aria-label="Search database" onClick={() => setSearchOpen(true)}><Icon name="search" size={14} /></Button>}
    </OverflowItem>
    <OverflowItem id="add" priority={2} collapse="icon" label="Add from library…" icon={<Icon name="plus" size={13} />}>
      <Button type="button" className="kx-control key-db-add-library" aria-label="Add from library" title="Add from library" onClick={onAddFromLibrary}><Icon name="plus" size={14} /><span className="key-db-toolbar-label" data-ovf-label>Add from library</span></Button>
    </OverflowItem>
    <OverflowItem id="options" priority={0} label="Database options">
      <DatabaseAddMenu label="Database options" onAddFromLibrary={onAddFromLibrary} onAutoAddRules={onAutoAddRules} onAddTable={onAddTable} more={more} />
    </OverflowItem>
  </OverflowToolbar>
  <DatabaseFilterChips filter={filter} columns={storedColumns} operators={operators} invoke={invoke} workspaceId={workspaceId} onChange={onFilter} />
  </>;
}
