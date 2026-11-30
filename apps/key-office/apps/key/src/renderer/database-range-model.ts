/** A group header sits immediately before its host-provided row offset. */
export interface RangeGroup { value: unknown; count: number; offset: number }
export type RangeSlot = { kind: "group"; group: RangeGroup } | { kind: "row"; index: number };

/** Select-option groups keep their identity when the option is renamed. */
export function rangeGroupKey(value: unknown): string {
  if (value && typeof value === "object" && !Array.isArray(value) && typeof (value as { id?: unknown }).id === "string") {
    const item = value as { id: string; kind?: unknown; anchor?: unknown };
    if (typeof item.kind === "string") return `ref:${JSON.stringify([item.kind, item.id, item.anchor ?? null])}`;
    return `option:${item.id}`;
  }
  return `value:${JSON.stringify(value)}`;
}

/** Index group headers and visible spans; no slot is allocated for each row. */
export function rangeLayout(groups: RangeGroup[], collapsed: ReadonlySet<string> = new Set()) {
  let slots = 0;
  const starts = groups.map(group => {
    const start = slots;
    slots += 1 + (collapsed.has(rangeGroupKey(group.value)) ? 0 : group.count);
    return start;
  });
  const slotAt = (slot: number): RangeSlot => {
    let low = 0, high = starts.length;
    while (low < high) { const mid = (low + high) >> 1; if (starts[mid] <= slot) low = mid + 1; else high = mid; }
    const index = low - 1;
    if (index < 0) return { kind: "row", index: slot };
    if (starts[index] === slot) return { kind: "group", group: groups[index] };
    return { kind: "row", index: groups[index].offset + slot - starts[index] - 1 };
  };
  const slotFor = (row: number): number => {
    let low = 0, high = groups.length;
    while (low < high) { const mid = (low + high) >> 1; if (groups[mid].offset <= row) low = mid + 1; else high = mid; }
    const index = low - 1;
    if (index < 0) return row;
    return starts[index] + (collapsed.has(rangeGroupKey(groups[index].value)) ? 0 : 1 + row - groups[index].offset);
  };
  return { count: slots, slotAt, slotFor };
}

export function slotForRow(row: number, groups: RangeGroup[]): number { return groups.length ? rangeLayout(groups).slotFor(row) : row; }
export function rangeSlot(slot: number, groups: RangeGroup[]): RangeSlot { return groups.length ? rangeLayout(groups).slotAt(slot) : { kind: "row", index: slot }; }
