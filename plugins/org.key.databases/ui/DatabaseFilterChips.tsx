import { Button } from "@key/design-system";
import { useDismiss } from "@key-reader/ui/dismiss";
import { useRef, useState } from "react";
import { DatabaseFilterSheet } from "./DatabaseFilterSheet";
import { filterChipLabel, filterChips, replaceFilterAtPath, type FilterChip } from "./database-filter-model";
import type { DatabaseColumn, DatabaseFilter } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";

export function DatabaseFilterChips({ filter, columns, operators, invoke, workspaceId, onChange }: {
  filter: DatabaseFilter | null;
  columns: DatabaseColumn[];
  operators: Record<string, string[]>;
  invoke: Invoke;
  workspaceId: string;
  onChange: (value: DatabaseFilter | null) => void;
}) {
  const chips = filterChips(filter);
  if (!chips.length) return null;
  return <div className="key-db-filter-chips" aria-label="Active filters">
    {chips.map(chip => <Chip key={chip.path.join("/")} chip={chip} filter={filter} columns={columns} operators={operators} invoke={invoke} workspaceId={workspaceId} onChange={onChange} />)}
  </div>;
}

function Chip({ chip, filter, columns, operators, invoke, workspaceId, onChange }: {
  chip: FilterChip; filter: DatabaseFilter | null; columns: DatabaseColumn[]; operators: Record<string, string[]>;
  invoke: Invoke; workspaceId: string; onChange: (value: DatabaseFilter | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);
  useDismiss(open, { refs: [anchor], anchor, onDismiss: () => setOpen(false) });
  const label = filterChipLabel(chip, columns);
  const context = chip.context.filter((part, index) => part !== "All" || index > 0).join(" · ");
  return <span className="key-db-filter-chip" ref={anchor}>
    <Button type="button" aria-label={`Edit filter ${label}`} aria-expanded={open} onClick={() => setOpen(value => !value)}>{context && <span className="key-db-filter-context">{context} · </span>}{label}</Button>
    <Button type="button" aria-label={`Remove filter ${label}`} onClick={() => onChange(replaceFilterAtPath(filter, chip.path, null))}><Icon name="close" size={11} /></Button>
    {open && <DatabaseFilterSheet initial={chip.condition} columns={columns} operators={operators} invoke={invoke} workspaceId={workspaceId} onClose={() => setOpen(false)} onSave={value => { onChange(replaceFilterAtPath(filter, chip.path, value)); setOpen(false); }} />}
  </span>;
}
