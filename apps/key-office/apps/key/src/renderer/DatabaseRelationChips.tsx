import { Button } from "@key/design-system";
import { Icon } from "./icons";
import { itemIcon, openItemAt } from "./item-actions";
import { ITEM_KINDS, type ItemKind } from "./note-editor/types";
import type { DatabaseRef, ResolvedDatabaseRef } from "./database-client";
import type { Invoke } from "./library-api";

export function relationItems(value: unknown): DatabaseRef[] {
  return Array.isArray(value) ? value.filter((item): item is DatabaseRef => item && typeof item === "object" && typeof item.kind === "string" && typeof item.id === "string") : [];
}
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
export function DatabaseRelationChips({ value, refs, invoke, workspaceId }: { value: unknown; refs: ResolvedDatabaseRef[]; invoke: Invoke; workspaceId: string }) {
  return <span className="key-db-relation-chips">{relationItems(value).map((item, index) => {
    const end = relationEnd(item, refs);
    const kind = ITEM_KINDS.includes(item.kind as ItemKind) ? item.kind as ItemKind : undefined;
    const label = relationLabel(item, refs);
    const broken = end?.exists === false;
    return <Button type="button" key={`${item.kind}:${item.id}:${item.anchor ?? ""}:${index}`} className="key-db-relation-chip" data-broken={broken || undefined}
      aria-label={`${label}${broken ? ", missing item" : ""}`} title={broken ? "This item no longer exists" : label} disabled={broken || !kind}
      onMouseDown={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}
      onDoubleClick={event => event.stopPropagation()}
      onClick={event => { event.stopPropagation(); openDatabaseReference(item, refs, invoke, workspaceId); }}>
      {kind && <Icon name={itemIcon({ kind, anchor: item.anchor ?? undefined }, end?.detail ?? undefined)} size={12} />}
      <span>{label}</span>{broken && <span>Missing</span>}
    </Button>;
  })}</span>;
}
