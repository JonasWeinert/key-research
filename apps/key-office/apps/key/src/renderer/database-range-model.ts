/** A group header sits immediately before its host-provided row offset. */
export interface RangeGroup { value: unknown; count: number; offset: number }
export type RangeSlot = { kind: "group"; group: RangeGroup } | { kind: "row"; index: number };

export function slotForRow(row: number, groups: RangeGroup[]): number {
  let low = 0, high = groups.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (groups[mid].offset <= row) low = mid + 1; else high = mid;
  }
  return row + low;
}
export function rangeSlot(slot: number, groups: RangeGroup[]): RangeSlot {
  let low = 0, high = groups.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (groups[mid].offset + mid <= slot) low = mid + 1; else high = mid;
  }
  const groupIndex = low - 1;
  if (groupIndex >= 0 && groups[groupIndex].offset + groupIndex === slot) return { kind: "group", group: groups[groupIndex] };
  return { kind: "row", index: slot - low };
}
