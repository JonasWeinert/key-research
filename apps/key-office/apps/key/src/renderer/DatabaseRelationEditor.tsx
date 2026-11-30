import { Button, Input } from "@key/design-system";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { databaseCommands, type DatabaseColumn, type DatabaseRef, type ResolvedDatabaseRef } from "./database-client";
import { relationItems, relationLabel } from "./DatabaseRelationChips";
import { linkTargets, targetRef } from "./item-links";
import { SuggestionMenu, type SuggestionMenuHandle } from "./note-editor/SuggestionMenu";
import type { SourceRef } from "./note-editor/types";
import type { Invoke } from "./library-api";
import "./note-editor/note-editor.css";

/** Uses the same suggestion menu and target search as the note editor's [[ picker. */
export function DatabaseRelationEditor({ column, value, invoke, workspaceId, onSave, onCancel, onMove, refs = [], allowAnchors = true, commitOnTab = true, disabled = false }: {
  column: DatabaseColumn; value: unknown; invoke: Invoke; workspaceId: string;
  onSave: (value: DatabaseRef[]) => void; onCancel: () => void; onMove: (shift: boolean) => void;
  refs?: ResolvedDatabaseRef[];
  allowAnchors?: boolean;
  commitOnTab?: boolean;
  disabled?: boolean;
}) {
  const [items, setItems] = useState<DatabaseRef[]>(relationItems(value));
  const [names, setNames] = useState<Record<string, string>>({});
  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState<SourceRef[]>([]);
  const [loading, setLoading] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const menu = useRef<SuggestionMenuHandle>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const config = (column.config ?? {}) as { kinds?: string[]; targetDatabase?: string };
  useEffect(() => { input.current?.focus(); setRect(input.current?.getBoundingClientRect() ?? null); }, []);
  useEffect(() => {
    let active = true;
    setLoading(true);
    const search = async (): Promise<SourceRef[]> => {
      if (config.targetDatabase) {
        if (config.kinds && !config.kinds.includes("record")) return [];
        const commands = databaseCommands(invoke, workspaceId);
        const opened = await commands.open(config.targetDatabase);
        const page = await commands.window(config.targetDatabase, { search: query }, 0, 30);
        return page.rows.map(row => {
          const item = row.subject;
          const subject = item && page.resolvedRefs.find(ref =>
            ref.kind === item.kind && ref.id === item.id && (ref.anchor ?? null) === (item.anchor ?? null));
          return {
            id: config.targetDatabase!, itemKind: "record" as const, anchor: `row:${row.id}`,
            title: subject?.exists ? subject.title : String(row.cells[opened.schema.titleColumn] ?? "Untitled"),
          };
        });
      }
      const wantRecords = !config.kinds || config.kinds.includes("record");
      const [targets, pages] = await Promise.all([
        linkTargets(invoke, workspaceId, query.trim(), config.kinds, allowAnchors ? 12 : 60),
        wantRecords ? invoke<{ titles: { id: string; title: string; detail?: string; anchor?: string | null }[] }>("store_find", { text: query.trim(), kinds: ["record"], phase: "titles", limit: allowAnchors ? 12 : 60 }, workspaceId) : Promise.resolve({ titles: [] }),
      ]);
      const other = targets.filter(target => allowAnchors || !target.anchor).map(targetRef);
      const records: SourceRef[] = pages.titles.filter(page => allowAnchors || !page.anchor).map(page => ({
        id: page.id, title: page.title, detail: page.detail, itemKind: "record",
        ...(page.anchor ? { anchor: page.anchor } : {}),
      }));
      return records.length ? [...records.slice(0, 6), ...other.slice(0, 12 - Math.min(records.length, 6))] : other.slice(0, 12);
    };
    void search().then(found => { if (active) setSuggestions(found); }).catch(() => { if (active) setSuggestions([]); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [invoke, workspaceId, query, config.targetDatabase, JSON.stringify(config.kinds), allowAnchors]);
  const select = (ref: SourceRef) => {
    const item: DatabaseRef = { kind: ref.itemKind ?? "source", id: ref.id, ...(ref.anchor ? { anchor: ref.anchor } : {}) };
    setItems(current => current.some(old => old.kind === item.kind && old.id === item.id && old.anchor === item.anchor) ? current : [...current, item]);
    setNames(current => ({ ...current, [JSON.stringify(item)]: ref.title }));
    setQuery("");
    input.current?.focus();
  };
  return <div className="key-db-cell-editor" onKeyDown={event => {
    event.stopPropagation();
    if (event.key === "Tab" && commitOnTab) { event.preventDefault(); onSave(items); onMove(event.shiftKey); }
    else if (event.key === "Escape") { event.preventDefault(); onCancel(); }
  }}>
    {items.map((item, index) => <Button type="button" disabled={disabled} key={`${item.kind}:${item.id}:${item.anchor ?? ""}:${index}`} onClick={() => setItems(items.filter((_, i) => i !== index))} aria-label={`Remove ${names[JSON.stringify(item)] ?? relationLabel(item, refs)}`}>{names[JSON.stringify(item)] ?? relationLabel(item, refs)} ×</Button>)}
    <Input ref={input} disabled={disabled} aria-label={`Find items for ${column.name}`} value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => {
      if (event.key !== "Escape" && event.key !== "Tab" && menu.current?.handleKey(event.nativeEvent)) event.preventDefault();
    }} />
    <Button type="button" disabled={disabled} onClick={() => onSave(items)}>Done</Button>
    <Button type="button" disabled={disabled} onClick={onCancel}>Cancel</Button>
    {!disabled && rect && createPortal(<SuggestionMenu ref={menu} state={{ kind: "source", mode: "link", query, rect, loading, items: suggestions, command: item => select(item as SourceRef) }} />, document.body)}
  </div>;
}
