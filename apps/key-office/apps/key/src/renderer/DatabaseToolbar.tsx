import { Button, Input } from "@key/design-system";
import { useDismiss } from "@key-reader/ui/dismiss";
import { useRef, useState } from "react";
import { DatabaseColumnMenu, DatabaseGroupMenu, DatabaseSortMenu, type DatabaseColumn } from "./DatabaseView";
import { DatabaseFilterSheet } from "./DatabaseFilterSheet";
import { filterConditionCount } from "./database-toolbar-model";
import type { DatabaseColumn as StoredColumn, DatabaseFilter } from "./database-client";
import type { DatabaseViewState } from "./database-view-model";
import type { Invoke } from "./library-api";
import { Icon } from "./icons";

export function UserDatabaseToolbar<T>({ columns, storedColumns, viewState, filter, operators, invoke, workspaceId, search, onSearch, onViewChange, onFilter, onAddColumn }: {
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
  onAddColumn: () => void;
}) {
  const [filterOpen, setFilterOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const filterAnchor = useRef<HTMLDivElement>(null);
  useDismiss(filterOpen, { refs: [filterAnchor], anchor: filterAnchor, onDismiss: () => setFilterOpen(false) });
  const count = filterConditionCount(filter);
  const fields: [string, string][] = storedColumns.map(column => [column.id, column.name]);
  return <div className="key-db-toolbar">
    <div ref={filterAnchor} className="kx-menu">
      <Button type="button" className="kx-control" data-active={count > 0 || undefined} aria-expanded={filterOpen}
        aria-haspopup="dialog" disabled={!Object.keys(operators).length} onClick={() => setFilterOpen(value => !value)}>
        <Icon name="filter" size={14} /> Filter {count > 0 && <span className="kx-count">{count}</span>}
      </Button>
      {filterOpen && <DatabaseFilterSheet initial={filter} columns={storedColumns} operators={operators} invoke={invoke} workspaceId={workspaceId}
        onClose={() => setFilterOpen(false)} onSave={next => { onFilter(next); setFilterOpen(false); }} />}
    </div>
    <DatabaseSortMenu sorts={viewState.sorts} fields={fields} allowEmpty onChange={sorts => onViewChange({ sorts })} />
    <DatabaseGroupMenu group={viewState.group} fields={fields} onChange={group => onViewChange({ group })} />
    <DatabaseColumnMenu columns={columns} settings={viewState} indicateChanges onChange={onViewChange} />
    <Button type="button" className="kx-control" onClick={onAddColumn}><Icon name="plus" size={14} /> Add column</Button>
    <div className="key-db-toolbar-search">
      {searchOpen || search ? <Input autoFocus aria-label="Search database" placeholder="Search" value={search} onChange={event => onSearch(event.target.value)}
        onBlur={() => { if (!search) setSearchOpen(false); }} onKeyDown={event => { if (event.key === "Escape") { onSearch(""); setSearchOpen(false); } }} /> :
        <Button type="button" className="kx-control" aria-label="Search database" onClick={() => setSearchOpen(true)}><Icon name="search" size={14} /></Button>}
    </div>
  </div>;
}
