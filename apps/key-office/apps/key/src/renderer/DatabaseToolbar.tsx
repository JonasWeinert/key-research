import { Button, Input } from "@key/design-system";
import { useDismiss } from "@key-reader/ui/dismiss";
import { useEffect, useRef, useState } from "react";
import { DatabaseColumnMenu, DatabaseGroupMenu, DatabaseSortMenu, type DatabaseColumn } from "./DatabaseView";
import { DatabaseFilterChips } from "./DatabaseFilterChips";
import { condition, DatabaseFilterSheet } from "./DatabaseFilterSheet";
import { filterConditionCount } from "./database-toolbar-model";
import type { DatabaseColumn as StoredColumn, DatabaseFilter } from "./database-client";
import type { DatabaseViewState } from "./database-view-model";
import type { Invoke } from "./library-api";
import { Icon } from "./icons";
import { DatabaseAddMenu } from "./DatabaseAddMenu";

export function UserDatabaseToolbar<T>({ columns, storedColumns, viewState, filter, operators, invoke, workspaceId, search, onSearch, onViewChange, onFilter, filterRequest, onAddFromLibrary, onAutoAddRules, customLayout = false }: {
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
  return <><div className="key-db-toolbar">
    <div ref={filterAnchor} className="kx-menu">
      <Button type="button" className="kx-control" data-active={count > 0 || undefined} aria-expanded={filterOpen}
        aria-haspopup="dialog" disabled={!Object.keys(operators).length} onClick={() => { if (!filterOpen) setFilterDraft(filter); setFilterOpen(value => !value); }}>
        <Icon name="filter" size={14} /> Filter {count > 0 && <span className="kx-count">{count}</span>}
      </Button>
      {filterOpen && <DatabaseFilterSheet key={filterRequest?.token ?? 0} initial={filterDraft} columns={storedColumns} operators={operators} invoke={invoke} workspaceId={workspaceId}
        onClose={() => setFilterOpen(false)} onSave={next => { onFilter(next); setFilterOpen(false); }} />}
    </div>
    <DatabaseSortMenu sorts={viewState.sorts} fields={fields} allowEmpty onChange={sorts => onViewChange({ sorts })} />
    {!customLayout && viewState.layout !== "grid" && <DatabaseGroupMenu group={viewState.group} fields={fields} onChange={group => onViewChange({ group })} />}
    {!customLayout && viewState.layout === "table" && <DatabaseColumnMenu columns={columns} settings={viewState} indicateChanges onChange={onViewChange} />}
    <div className="key-db-toolbar-search">
      {searchOpen || search ? <Input autoFocus aria-label="Search database" placeholder="Search" value={search} onChange={event => onSearch(event.target.value)}
        onBlur={() => { if (!search) setSearchOpen(false); }} onKeyDown={event => { if (event.key === "Escape") { onSearch(""); setSearchOpen(false); } }} /> :
        <Button type="button" className="kx-control" aria-label="Search database" onClick={() => setSearchOpen(true)}><Icon name="search" size={14} /></Button>}
    </div>
    <Button type="button" className="kx-control key-db-add-library" aria-label="Add from library" title="Add from library" onClick={onAddFromLibrary}><Icon name="plus" size={14} /><span className="key-db-toolbar-label">Add from library</span></Button>
    <DatabaseAddMenu label="Database options" onAddFromLibrary={onAddFromLibrary} onAutoAddRules={onAutoAddRules} />
  </div>
  <DatabaseFilterChips filter={filter} columns={storedColumns} operators={operators} invoke={invoke} workspaceId={workspaceId} onChange={onFilter} />
  </>;
}
