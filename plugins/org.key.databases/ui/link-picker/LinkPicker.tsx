// The link picker: choose items anywhere in Key for a database cell, a relation or a new
// row. Keyboard first and multi-select, on Key's one search (link-search.ts).
//
//   [ chips of what is chosen … | query ]
//   All · Sources · Notes · People · Tags …          (⌘1–9)
//   results by kind, each with its type icon; chosen ones are ticked
//   + Add all that match “query”                      (a relation cell: matches decided by the host)
//   + New row “query”                                 (when the column can create one)
//
// Keys: ↑↓ move · ↩ or Space (empty field) choose or unchoose · ⌘↩ Done · ⇥ Done and move
// on (in a cell) · ⌫ in an empty field takes the last chip out · Esc cancels.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { OverflowTabs } from "@key/design-system/overflow";
import { Icon } from "../../../../apps/key-office/apps/key/src/renderer/icons";
import { itemIcon } from "../../../../apps/key-office/apps/key/src/renderer/item-actions";
import type { ItemKind } from "../../../../apps/key-office/apps/key/src/renderer/item-link";
import { databaseCommands, type DatabaseRef, type ResolvedDatabaseRef } from "../../../../apps/key-office/apps/key/src/renderer/database-client";
import type { Invoke } from "../../../../apps/key-office/apps/key/src/renderer/library-api";
import { kindLabel, LINK_KIND_LABEL, LINK_KIND_ONE, LINK_KINDS, refKey, sameRef, useLinkSearch, type LinkResult } from "./link-search";
import "./link-picker.css";
import { Waiting } from "../../../../apps/key-office/apps/key/src/renderer/motion";

export interface LinkPickerProps {
  invoke: Invoke;
  workspaceId: string;
  /** Accessible name of the field. */
  label: string;
  placeholder?: string;
  /** What can be linked; all of Key when absent. */
  kinds?: readonly string[];
  /** Only rows of this database. */
  targetDatabase?: string;
  /** Headings, highlights and rows (items inside items). */
  allowAnchors?: boolean;
  /** One pick commits at once. */
  single?: boolean;
  /** What is linked now, in order. */
  selected?: DatabaseRef[];
  /** Titles for `selected`. */
  labels?: ResolvedDatabaseRef[];
  /** Links not loaded yet (a long relation): shown as "+N more", loaded on request. */
  more?: number;
  onLoadMore?: () => void;
  /** Creates an item named by the query and returns its ref ("New row “…”"). */
  onCreate?: { label: (text: string) => string; run: (text: string) => Promise<DatabaseRef | undefined> };
  /** "Add all that match": every item the query matches (not only those listed) joins what
   *  is chosen; saved with Done like any pick. */
  onMatchAll?: (text: string) => Promise<{ refs: DatabaseRef[]; labels: ResolvedDatabaseRef[] } | undefined>;
  commitLabel?: string;
  /** In a sheet, the sheet's footer holds Cancel and the commit button: the picker draws no
   *  footer of its own and hands its commit to `commitRef`. */
  footer?: boolean;
  commitRef?: { current: (() => void) | null };
  busy?: boolean;
  onCommit(refs: DatabaseRef[], how: { move?: "next" | "previous" }): void;
  onCancel(): void;
}

type Option = { type: "result"; result: LinkResult } | { type: "create"; text: string } | { type: "all"; text: string };

export function LinkPicker(props: LinkPickerProps) {
  const { invoke, workspaceId, label, kinds, targetDatabase, allowAnchors = true, single = false, busy = false } = props;
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<DatabaseRef[]>(() => dedupe(props.selected ?? []));
  const [titles, setTitles] = useState<Record<string, LinkResult | ResolvedDatabaseRef>>({});
  const [only, setOnly] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const [creating, setCreating] = useState(false);
  const [matching, setMatching] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const allowed = useMemo(() => (kinds?.length ? kinds.filter(kind => (LINK_KINDS as readonly string[]).includes(kind) || kind === "highlight") : [...LINK_KINDS]), [kinds]);
  const searchKinds = only ? [only] : allowed;
  const { results, loading, failed } = useLinkSearch(invoke, workspaceId, query, { kinds: searchKinds, targetDatabase, allowAnchors, limit: only ? 40 : 24 });
  useEffect(() => input.current?.focus(), []);
  useEffect(() => setActive(0), [query, only]);
  // A long relation's later pages join after what is chosen (refs taken out stay out).
  const loadedLength = useRef(props.selected?.length ?? 0);
  useEffect(() => {
    const loaded = props.selected ?? [];
    if (loaded.length <= loadedLength.current) return;
    const fresh = loaded.slice(loadedLength.current);
    loadedLength.current = loaded.length;
    setChosen(current => dedupe([...current, ...fresh]));
  }, [props.selected?.length]);

  // Chosen links without a title yet (a long relation's later pages) are resolved once.
  const unlabelled = chosen.filter(ref => !titles[refKey(ref)] && !props.labels?.some(end => sameRef(end, ref)));
  const unlabelledKey = unlabelled.map(refKey).join("|");
  useEffect(() => {
    if (!unlabelled.length) return;
    let active = true;
    databaseCommands(workspaceId).resolve(unlabelled)
      .then(ends => { if (active) setTitles(current => ({ ...current, ...Object.fromEntries(ends.map((end, i) => [refKey(unlabelled[i]), end])) })); })
      .catch(() => {});
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unlabelledKey, workspaceId]);
  const options: Option[] = useMemo(() => {
    const out: Option[] = results.map(result => ({ type: "result", result }));
    if (props.onMatchAll && !single && query.trim() && results.length > 1) out.push({ type: "all", text: query.trim() });
    if (props.onCreate && query.trim() && !results.some(r => r.title.trim().toLowerCase() === query.trim().toLowerCase())) out.push({ type: "create", text: query.trim() });
    return out;
  }, [results, query, props.onCreate, props.onMatchAll, single]);
  const groups = useMemo(() => {
    const out: { kind: string; options: { option: Option; index: number }[] }[] = [];
    options.forEach((option, index) => {
      const kind = option.type !== "result" ? "create" : targetDatabase ? "rows" : option.result.kind;
      let group = out.find(g => g.kind === kind);
      if (!group) out.push(group = { kind, options: [] });
      group.options.push({ option, index });
    });
    // The listed order is the keyboard order.
    let index = 0;
    for (const group of out) for (const entry of group.options) entry.index = index++;
    return out;
  }, [options, targetDatabase]);
  const ordered = groups.flatMap(g => g.options.map(o => o.option));
  useLayoutEffect(() => { list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" }); }, [active]);

  const titleOf = (ref: DatabaseRef) => {
    const known = titles[refKey(ref)] ?? props.labels?.find(end => sameRef(end, ref));
    if (!known) return "Loading…";
    if ("exists" in known) return [known.title, known.anchorLabel].filter(Boolean).join(" · ") || "Untitled";
    return known.title;
  };
  const iconOf = (ref: DatabaseRef) => {
    if (ref.kind === "collection") return "collection" as const;
    const known = titles[refKey(ref)] ?? props.labels?.find(end => sameRef(end, ref));
    const sourceKind = known && ("sourceKind" in known ? known.sourceKind : (known as ResolvedDatabaseRef).detail ?? undefined);
    return itemIcon({ kind: ref.kind as ItemKind, anchor: ref.anchor ?? undefined }, sourceKind ?? undefined);
  };
  const isChosen = (ref: DatabaseRef) => chosen.some(item => sameRef(item, ref));
  const commit = (refs = chosen, how: { move?: "next" | "previous" } = {}) => { if (!busy) props.onCommit(dedupe(refs), how); };
  if (props.commitRef) props.commitRef.current = () => commit();
  const toggle = (result: LinkResult) => {
    setTitles(current => ({ ...current, [refKey(result.ref)]: result }));
    if (single) return commit([result.ref]);
    setChosen(current => isChosen(result.ref) ? current.filter(item => !sameRef(item, result.ref)) : [...current, result.ref]);
    setQuery("");
    input.current?.focus();
  };
  const create = async (text: string) => {
    if (!props.onCreate || creating) return;
    setCreating(true);
    try {
      const ref = await props.onCreate.run(text);
      if (!ref) return;
      const result: LinkResult = { ref, title: text, kind: ref.kind };
      setTitles(current => ({ ...current, [refKey(ref)]: result }));
      if (single) return commit([ref]);
      setChosen(current => [...current.filter(item => !sameRef(item, ref)), ref]);
      setQuery("");
    } finally { setCreating(false); input.current?.focus(); }
  };
  const matchAll = async (text: string) => {
    if (!props.onMatchAll || matching) return;
    setMatching(true);
    try {
      const found = await props.onMatchAll(text);
      if (!found) return;
      setTitles(current => ({ ...current, ...Object.fromEntries(found.refs.map((ref, i) => [refKey(ref), found.labels[i]]).filter(([, end]) => end)) }));
      setChosen(current => dedupe([...current, ...found.refs]));
      setQuery("");
    } finally { setMatching(false); input.current?.focus(); }
  };
  const choose = (option: Option | undefined) => {
    if (!option) return;
    if (option.type === "create") void create(option.text);
    else if (option.type === "all") void matchAll(option.text);
    else toggle(option.result);
  };
  const pills = !targetDatabase && allowed.length > 1 ? [null, ...allowed.filter(kind => kind !== "highlight")] : [];
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation();
    const key = event.key;
    if (key === "Escape") { event.preventDefault(); props.onCancel(); }
    else if (key === "ArrowDown") { event.preventDefault(); setActive(i => Math.min(ordered.length - 1, i + 1)); }
    else if (key === "ArrowUp") { event.preventDefault(); setActive(i => Math.max(0, i - 1)); }
    else if (key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); commit(); }
    else if (key === "Enter") {
      event.preventDefault();
      if (ordered[active]) choose(ordered[active]);
      else if (!single && !query.trim()) commit();
    } else if (key === " " && !query && !single && ordered[active]) { event.preventDefault(); choose(ordered[active]); }
    else if (key === "Tab") { event.preventDefault(); commit(chosen, { move: event.shiftKey ? "previous" : "next" }); }
    else if (key === "Backspace" && !query && !single && chosen.length && event.target === input.current) { event.preventDefault(); setChosen(current => current.slice(0, -1)); }
    else if ((event.metaKey || event.ctrlKey) && /^[1-9]$/.test(key) && pills.length) {
      const pill = pills[Number(key) - 1];
      if (pill !== undefined) { event.preventDefault(); setOnly(pill); }
    }
  };
  const activeOption = ordered[active];
  return (
    <div className="key-link-picker" role="dialog" aria-label={label} onKeyDown={onKeyDown} onMouseDown={event => event.stopPropagation()}>
      <div className="key-link-picker-field" onMouseDown={event => { if (event.target === event.currentTarget) { event.preventDefault(); input.current?.focus(); } }}>
        {!single && chosen.length > 0 && <div className="key-link-picker-tray" aria-label="Chosen">
          {chosen.map(ref => (
            <span key={refKey(ref)} className="key-link-chip" data-kind={ref.kind}>
              <Icon name={iconOf(ref)} size={12} />
              <span className="key-link-chip-title">{titleOf(ref)}</span>
              <button type="button" aria-label={`Remove ${titleOf(ref)}`} disabled={busy} onMouseDown={event => event.preventDefault()} onClick={() => setChosen(current => current.filter(item => !sameRef(item, ref)))}><Icon name="close" size={10} /></button>
            </span>
          ))}
          {!!props.more && <button type="button" className="key-link-chip key-link-more" disabled={busy || !props.onLoadMore} onClick={props.onLoadMore}>+{props.more} more</button>}
        </div>}
        <span className="key-link-picker-input">
          <Icon name="search" size={14} />
          <input ref={input} data-autofocus value={query} disabled={busy} aria-label={label} placeholder={props.placeholder ?? (targetDatabase ? "Find a row" : "Find anything in Key")}
            role="combobox" aria-expanded aria-controls="key-link-picker-results" aria-activedescendant={activeOption ? `key-link-option-${active}` : undefined}
            onChange={event => setQuery(event.target.value)} />
          {loading && <Waiting kind="search" size={12} className="key-link-picker-spinner" />}
        </span>
      </div>
      {/* Kinds that do not fit the picker's width go into a "N more" pop-up (the row used to
          scroll without a scrollbar, hiding its last tabs). */}
      {pills.length > 0 && <div className="key-link-picker-kinds key-ui-root" onMouseDown={event => { if ((event.target as HTMLElement).closest("[role=tab]")) event.preventDefault(); }}>
        <OverflowTabs label="Kinds" size="small" value={only ?? "all"} onChange={id => setOnly(id === "all" ? null : id)}
          tabs={pills.map((kind, index) => ({ id: kind ?? "all", label: kind ? LINK_KIND_LABEL[kind] ?? kind : "All", title: index < 9 ? `⌘${index + 1}` : undefined }))} />
      </div>}
      <div ref={list} id="key-link-picker-results" className="key-link-picker-results" role="listbox" aria-multiselectable={!single} aria-label="Results">
        {groups.map(group => (
          <div key={group.kind} role="group" aria-label={group.kind === "create" ? "Actions" : group.kind === "rows" ? "Rows" : LINK_KIND_LABEL[group.kind] ?? group.kind}>
            {group.kind !== "create" && group.kind !== "rows" && groups.length > 1 && <div className="key-link-picker-group" aria-hidden>{LINK_KIND_LABEL[group.kind] ?? group.kind}</div>}
            {group.options.map(({ option, index }) => option.type === "all" ? (
              <div key="all" id={`key-link-option-${index}`} data-index={index} role="option" aria-selected={false} aria-disabled={matching || undefined} className="key-link-picker-row key-link-picker-create key-link-picker-all" data-active={index === active || undefined}
                onMouseMove={() => setActive(index)} onMouseDown={event => event.preventDefault()} onClick={() => choose(option)}>
                <Icon name="plus" size={14} /><span className="key-link-picker-title">{matching ? "Adding…" : `Add all that match “${option.text}”`}</span>
              </div>
            ) : option.type === "create" ? (
              <div key="create" id={`key-link-option-${index}`} data-index={index} role="option" aria-selected={false} className="key-link-picker-row key-link-picker-create" data-active={index === active || undefined}
                onMouseMove={() => setActive(index)} onMouseDown={event => event.preventDefault()} onClick={() => choose(option)}>
                <Icon name="plus" size={14} /><span className="key-link-picker-title">{props.onCreate!.label(option.text)}</span>
              </div>
            ) : (
              <div key={refKey(option.result.ref)} id={`key-link-option-${index}`} data-index={index} role="option" aria-selected={isChosen(option.result.ref)}
                className="key-link-picker-row" data-active={index === active || undefined} onMouseMove={() => setActive(index)} onMouseDown={event => event.preventDefault()} onClick={() => choose(option)}>
                <Icon name={option.result.ref.kind === "collection" ? "collection" : itemIcon({ kind: option.result.ref.kind as ItemKind, anchor: option.result.ref.anchor ?? undefined }, option.result.sourceKind)} size={14} />
                <span className="key-link-picker-title">{option.result.title}</span>
                {option.result.detail && option.result.detail.toLowerCase() !== (LINK_KIND_ONE[option.result.kind] ?? "").toLowerCase() && option.result.detail !== option.result.kind && <span className="key-link-picker-detail">{option.result.detail}</span>}
                {!targetDatabase && <span className="key-link-picker-kind">{option.result.kind === "highlight" ? "Highlight" : kindLabel(option.result.ref)}</span>}
                {!single && <span className="key-link-picker-check" aria-hidden>{isChosen(option.result.ref) && <Icon name="check" size={12} />}</span>}
              </div>
            ))}
          </div>
        ))}
        {!loading && !ordered.length && <p className="key-link-picker-empty">{failed ? "Search is not available right now." : query.trim() ? `Nothing matches “${query.trim()}”` : "Nothing to link yet"}</p>}
      </div>
      {props.footer !== false && <footer className="key-link-picker-footer">
        <span className="key-link-picker-hints" aria-hidden>
          <span><kbd>↑</kbd><kbd>↓</kbd> Move</span>
          <span><kbd>↩</kbd> {single ? "Choose" : "Add or remove"}</span>
          {!single && <span><kbd>⌘</kbd><kbd>↩</kbd> Done</span>}
        </span>
        <button type="button" className="key-link-picker-cancel" onClick={props.onCancel}>Cancel</button>
        {!single && <button type="button" className="key-link-picker-done" disabled={busy} onClick={() => commit()}>{props.commitLabel ?? "Done"}</button>}
      </footer>}
    </div>
  );
}

function dedupe(refs: DatabaseRef[]) {
  const seen = new Set<string>();
  return refs.filter(ref => !seen.has(refKey(ref)) && !!seen.add(refKey(ref))).map(ref => ({ kind: ref.kind, id: ref.id, ...(ref.anchor ? { anchor: ref.anchor } : {}) }));
}
