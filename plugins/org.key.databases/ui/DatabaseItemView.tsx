// The item view: any item a database links to, shown in place. Its key facts (a source's
// authors, journal, tags and collections; a row's cells), its own links and what links to
// it, from `library.item.view`. Opening a linked document drills down (a breadcrumb leads
// back); people, journals, topics, tags and collections open as their own page in a new
// tab, and every item has "Open in new tab".
import { createContext, useContext, useEffect, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import { GlobalDrawer } from "../../../apps/key-office/apps/key/src/renderer/GlobalDrawer";
import { Icon, type IconName } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { itemIcon, openItemAt } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { selectLibrary } from "../../../apps/key-office/apps/key/src/renderer/library-nav";
import { ITEM_KINDS } from "../../../apps/key-office/apps/key/src/renderer/item-kinds";
import type { ItemKind } from "../../../apps/key-office/apps/key/src/renderer/item-link";
import { databaseCommands, type DatabaseRef, type ItemView, type ItemViewLink, type ResolvedDatabaseRef } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import { kindLabel, LINK_KIND_ONE, refKey, sameRef } from "./link-picker/link-search";
import "./db-item-view.css";

/** Kinds that are pages of their own: a click opens them in a new tab. */
export const ENTITY_KINDS = new Set(["person", "venue", "topic", "tag", "collection"]);

/** Drills into an item in the nearest item view (or opens one). */
export const ItemPeek = createContext<((ref: DatabaseRef) => void) | null>(null);

export function iconOfRef(ref: DatabaseRef, end?: Pick<ResolvedDatabaseRef, "detail"> | null): IconName {
  if (ref.kind === "collection") return "collection";
  if (ref.kind === "record" && ref.anchor?.startsWith("row:")) return "table";
  if (ref.kind === "record" && end?.detail === "database") return "database";
  return itemIcon({ kind: (ITEM_KINDS.includes(ref.kind as ItemKind) ? ref.kind : "source") as ItemKind, anchor: ref.anchor ?? undefined }, end?.detail ?? undefined);
}
export function labelOfRef(ref: DatabaseRef, end?: ResolvedDatabaseRef | null) {
  if (!end) return "Loading…";
  if (ref.kind === "record" && ref.anchor?.startsWith("row:")) return end.anchorLabel || "Untitled row";
  return [end.title, end.anchorLabel].filter(Boolean).join(" · ") || "Untitled";
}

/** Opens an item as its own tab (a collection as the library showing it). */
export function openItemInTab(ref: DatabaseRef, title: string | undefined, workspaceId: string, invoke: Invoke) {
  if (ref.kind === "collection") {
    selectLibrary({ workspaceId, collectionId: ref.id });
    void shellUi.openContent({ section: "sources", workspaceId });
    return;
  }
  if (!ITEM_KINDS.includes(ref.kind as ItemKind)) return;
  openItemAt({ kind: ref.kind as ItemKind, id: ref.id, ...(ref.anchor ? { anchor: ref.anchor } : {}) }, "tab", title, workspaceId, invoke);
}

/** What a click on a linked item does: entities open in a new tab, documents drill down
 *  in the item view; ⌘-click always opens a new tab. */
export function useLinkOpener(invoke: Invoke, workspaceId: string) {
  const peek = useContext(ItemPeek);
  return (ref: DatabaseRef, title: string | undefined, event?: Pick<MouseEvent, "metaKey" | "ctrlKey">) => {
    if (event?.metaKey || event?.ctrlKey || ENTITY_KINDS.has(ref.kind) || !peek) return openItemInTab(ref, title, workspaceId, invoke);
    peek(ref);
  };
}

/** Compact chips for linked items, each with its type icon. */
/** The resolved ends by key, built once per window's list (a table shows many chips of one list). */
const endIndexes = new WeakMap<ResolvedDatabaseRef[], Map<string, ResolvedDatabaseRef>>();
function endsByKey(ends: ResolvedDatabaseRef[]) {
  let index = endIndexes.get(ends);
  if (!index) {
    index = new Map();
    for (const end of ends) { const key = refKey(end); if (!index.has(key)) index.set(key, end); }
    endIndexes.set(ends, index);
  }
  return index;
}

export function LinkChips({ refs, ends, invoke, workspaceId, more = 0, onMore, max = 8 }: {
  refs: DatabaseRef[]; ends: ResolvedDatabaseRef[]; invoke: Invoke; workspaceId: string; more?: number; onMore?: () => void; max?: number;
}) {
  const open = useLinkOpener(invoke, workspaceId);
  const extra = more + Math.max(0, refs.length - max);
  return <span className="key-db-link-chips">
    {refs.slice(0, max).map((ref, index) => {
      const end = endsByKey(ends).get(refKey(ref));
      const label = labelOfRef(ref, end);
      const broken = end?.exists === false;
      const openable = ITEM_KINDS.includes(ref.kind as ItemKind) || ref.kind === "collection";
      return <button type="button" key={`${refKey(ref)}:${index}`} className="key-link-chip key-db-relation-chip" data-kind={ref.kind} data-broken={broken || undefined}
        aria-label={`${label}${broken ? ", missing item" : ""}`} title={broken ? "This item no longer exists" : `${label} — ${ENTITY_KINDS.has(ref.kind) ? "opens in a new tab" : "⌘-click opens in a new tab"}`}
        disabled={broken || !openable} onMouseDown={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}
        onClick={event => { event.stopPropagation(); open(ref, end?.title, event); }}>
        <Icon name={iconOfRef(ref, end)} size={12} />
        <span className="key-link-chip-title">{broken ? "Missing item" : label}</span>
      </button>;
    })}
    {extra > 0 && (onMore
      ? <button type="button" className="key-link-chip key-link-more" onMouseDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); onMore(); }}>+{extra} more</button>
      : <span className="key-link-chip key-link-more">+{extra} more</span>)}
  </span>;
}

function useItemView(item: DatabaseRef, workspaceId: string, version = 0) {
  const [state, setState] = useState<{ view?: ItemView; failed?: boolean }>({});
  const key = refKey(item);
  useEffect(() => {
    let active = true;
    setState({});
    databaseCommands(workspaceId).itemView(item)
      .then(view => { if (active) setState({ view }); })
      .catch(() => { if (active) setState({ failed: true }); });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, workspaceId, version]);
  return state;
}

/** Links out of and into an item, as two lists of full-width rows. */
export function ItemLinkSections({ view, invoke, workspaceId }: { view: ItemView; invoke: Invoke; workspaceId: string }) {
  const open = useLinkOpener(invoke, workspaceId);
  const section = (title: string, links: ItemViewLink[], end: (link: ItemViewLink) => ItemViewLink["to"]) => {
    const seen = new Set<string>();
    const items = links.filter(link => { const e = end(link); const k = refKey(e); return !seen.has(k) && !!seen.add(k); });
    if (!items.length) return null;
    return <section className="key-item-view-links" aria-label={title}>
      <h3>{title} <span className="kx-count">{items.length}</span></h3>
      <ul>
        {items.map(link => {
          const target = end(link);
          const label = labelOfRef(target, target);
          return <li key={link.id}>
            <button type="button" className="key-item-view-link" onClick={event => open(target, target.title, event)}>
              <Icon name={iconOfRef(target, target)} size={14} />
              <span className="key-item-view-link-title">{label}</span>
              {link.label && <span className="key-item-view-link-note">{link.label}</span>}
              <span className="key-item-view-link-kind">{kindLabel(target, target.detail)}</span>
            </button>
            <button type="button" className="key-item-view-tab" aria-label={`Open ${label} in a new tab`} title="Open in new tab" onClick={() => openItemInTab(target, target.title, workspaceId, invoke)}><Icon name="external" size={12} /></button>
          </li>;
        })}
      </ul>
    </section>;
  };
  return <>
    {section("Links", view.outgoing, link => link.to)}
    {section("Linked from", view.backlinks, link => link.from)}
  </>;
}

/** The facts and links of one item, read only. */
export function ItemViewPanel({ item, invoke, workspaceId, header = true }: { item: DatabaseRef; invoke: Invoke; workspaceId: string; header?: boolean }) {
  const { view, failed } = useItemView(item, workspaceId);
  const end = view?.item ?? undefined;
  const title = end ? labelOfRef(item, end) : "";
  const kind = item.kind === "record" && item.anchor?.startsWith("row:") ? `Row in ${end?.title ?? "a database"}` : LINK_KIND_ONE[item.kind] ?? item.kind;
  return <div className="key-item-view" aria-busy={!view && !failed}>
    {header && <header className="key-item-view-header">
      <span className="key-item-view-icon" aria-hidden><Icon name={iconOfRef(item, end)} size={20} /></span>
      <div className="key-item-view-heading">
        <span className="key-item-view-kind">{kind}</span>
        <h2>{view ? title : failed ? "Could not open this item" : "Loading…"}</h2>
      </div>
      <button type="button" className="key-item-view-open" onClick={() => openItemInTab(item, end?.title, workspaceId, invoke)}><Icon name="external" size={12} /> Open in new tab</button>
    </header>}
    {view && end?.exists === false && <p className="key-item-view-empty">This item no longer exists.</p>}
    {view && <ItemFacts view={view} invoke={invoke} workspaceId={workspaceId} />}
    {view && <ItemLinkSections view={view} invoke={invoke} workspaceId={workspaceId} />}
    {view && !view.facts.length && !view.outgoing.length && !view.backlinks.length && end?.exists !== false && <p className="key-item-view-empty">Nothing links to or from this item yet.</p>}
  </div>;
}

function ItemFacts({ view, invoke, workspaceId }: { view: ItemView; invoke: Invoke; workspaceId: string }) {
  if (!view.facts.length) return null;
  return <dl className="key-item-view-facts">
    {view.facts.map((fact, index) => <div key={`${fact.label}:${index}`} className="key-item-view-fact">
      <dt>{fact.label}</dt>
      <dd>
        {fact.text && <span className={fact.label === "Abstract" ? "key-item-view-prose" : undefined}>{fact.text}</span>}
        {!!fact.refs?.length && <LinkChips refs={fact.refs} ends={view.resolvedRefs} invoke={invoke} workspaceId={workspaceId} max={24} />}
      </dd>
    </div>)}
  </dl>;
}

/** The breadcrumb of an item view's drill-down. */
export function ItemTrail({ trail, titles, onGo, end }: { trail: { key: string; label: string }[]; titles?: Record<string, string>; onGo: (index: number) => void; end?: ReactNode }) {
  if (trail.length < 2) return null;
  return <nav className="key-item-view-trail" aria-label="Item trail">
    <button type="button" className="key-item-view-back" aria-label="Back" title="Back (⌘[)" onClick={() => onGo(trail.length - 2)}><Icon name="chevronLeft" size={14} /></button>
    <ol>
      {trail.map((crumb, index) => <li key={`${crumb.key}:${index}`}>
        {index < trail.length - 1
          ? <button type="button" onClick={() => onGo(index)}>{titles?.[crumb.key] ?? crumb.label}</button>
          : <span aria-current="page">{titles?.[crumb.key] ?? crumb.label}</span>}
      </li>)}
    </ol>
    {end}
  </nav>;
}

/** Drill-down state: the items opened, newest last. */
export function useItemTrail(root?: DatabaseRef) {
  const [stack, setStack] = useState<DatabaseRef[]>(root ? [root] : []);
  const [titles, setTitles] = useState<Record<string, string>>({});
  const push = (ref: DatabaseRef) => setStack(current => current.length && sameRef(current[current.length - 1], ref) ? current : [...current, ref]);
  const go = (index: number) => setStack(current => current.slice(0, index + 1));
  return { stack, push, go, setStack, titles, setTitles };
}

/** A drawer showing one item, drilling down through what it links to. */
export function ItemViewDrawer({ root, invoke, workspaceId, onClose }: { root: DatabaseRef; invoke: Invoke; workspaceId: string; onClose: () => void }) {
  const trail = useItemTrail(root);
  const current = trail.stack[trail.stack.length - 1] ?? root;
  const crumbs = useMemo(() => trail.stack.map(ref => ({ key: refKey(ref), label: LINK_KIND_ONE[ref.kind] ?? "Item" })), [trail.stack]);
  const titles = useCrumbTitles(trail.stack, workspaceId);
  return <GlobalDrawer presentation="sheet" label="Item" onClose={onClose}>
    <div className="key-item-view-sheet" onKeyDown={event => { if ((event.metaKey || event.ctrlKey) && event.key === "[" && trail.stack.length > 1) { event.preventDefault(); trail.go(trail.stack.length - 2); } }}>
      <div className="key-item-view-bar">
        <ItemTrail trail={crumbs} titles={titles} onGo={trail.go} />
        <button type="button" className="key-item-view-close" onClick={onClose}>Close</button>
      </div>
      <ItemPeek.Provider value={trail.push}>
        <ItemViewPanel key={refKey(current)} item={current} invoke={invoke} workspaceId={workspaceId} />
      </ItemPeek.Provider>
    </div>
  </GlobalDrawer>;
}

/** Titles for the breadcrumb, resolved once per item. */
export function useCrumbTitles(stack: DatabaseRef[], workspaceId: string, known: Record<string, string> = {}) {
  const [titles, setTitles] = useState<Record<string, string>>(known);
  const missing = stack.filter(ref => !(refKey(ref) in titles) && !(refKey(ref) in known));
  const key = missing.map(refKey).join("|");
  useEffect(() => {
    if (!missing.length) return;
    let active = true;
    databaseCommands(workspaceId).resolve(missing.map(ref => ({ kind: ref.kind, id: ref.id, ...(ref.anchor ? { anchor: ref.anchor } : {}) })))
      .then(ends => { if (active) setTitles(current => ({ ...current, ...Object.fromEntries(ends.map((end, i) => [refKey(missing[i]), labelOfRef(missing[i], end)])) })); })
      .catch(() => {});
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, workspaceId]);
  return { ...titles, ...known };
}

export function ItemPeekScope({ onPeek, children }: { onPeek: (ref: DatabaseRef) => void; children: ReactNode }) {
  return <ItemPeek.Provider value={onPeek}>{children}</ItemPeek.Provider>;
}
