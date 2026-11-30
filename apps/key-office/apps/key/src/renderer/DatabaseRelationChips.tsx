import { openItemAt } from "./item-actions";
import { LinkChips } from "./DatabaseItemView";
import { ITEM_KINDS } from "./item-kinds";
import type { ItemKind } from "./note-editor/types";
import type { DatabaseRef, ResolvedDatabaseRef } from "./database-client";
import type { Invoke } from "./library-api";

import { relationItems, relationMore } from "./database-relation-model";
export { relationItems } from "./database-relation-model";
export function relationEnd(item: DatabaseRef, refs: ResolvedDatabaseRef[]): ResolvedDatabaseRef | undefined {
  return refs.find(ref => ref.kind === item.kind && ref.id === item.id && (ref.anchor ?? null) === (item.anchor ?? null));
}
export function relationLabel(item: DatabaseRef, refs: ResolvedDatabaseRef[]): string {
  const end = relationEnd(item, refs);
  return end ? [end.title, end.anchorLabel].filter(Boolean).join(" · ") : item.id;
}
export function openDatabaseReference(item: DatabaseRef, refs: ResolvedDatabaseRef[], invoke: Invoke, workspaceId: string) {
  const end = relationEnd(item, refs);
  if (end?.exists === false || !ITEM_KINDS.includes(item.kind as ItemKind)) return;
  const kind = item.kind as ItemKind;
  openItemAt({ kind, id: item.id, ...(item.anchor ? { anchor: item.anchor } : {}) }, "tab", end?.title, workspaceId, invoke);
}
/** A relation's links as chips; a click opens the item view (or a new tab, see LinkChips). */
export function DatabaseRelationChips({ value, refs, invoke, workspaceId, onMore }: { value: unknown; refs: ResolvedDatabaseRef[]; invoke: Invoke; workspaceId: string; onMore?: () => void }) {
  return <LinkChips refs={relationItems(value)} ends={refs} more={relationMore(value)} onMore={onMore} invoke={invoke} workspaceId={workspaceId} />;
}
