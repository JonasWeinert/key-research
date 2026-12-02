import type { DatabaseRef } from "../../../apps/key-office/apps/key/src/renderer/database-client";

/** Stored/edit values are arrays; window cells carry a bounded preview. */
export function relationItems(value: unknown): DatabaseRef[] {
  if (value && typeof value === "object" && "refs" in value) value = value.refs;
  return Array.isArray(value) ? value.filter((item): item is DatabaseRef => item && typeof item === "object" && typeof item.kind === "string" && typeof item.id === "string") : [];
}
export function relationMore(value: unknown): number {
  return value && typeof value === "object" && "more" in value && typeof value.more === "number" ? Math.max(0, value.more) : 0;
}
