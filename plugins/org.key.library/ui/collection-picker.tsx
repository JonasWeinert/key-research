// S4: one collection picker for every "which collection" question: Add to library's chooser
// (several), a source's "Add to…" and Workspace Settings' default collection for imports (one).
// A search box filters the tree by name; while it is empty the tree shows with its indents.
import { useMemo, useState, type ReactNode } from "react";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import type { Collection } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import "./add-from-source.css";

/** Collections in tree order with their depth. */
export function treeOrder(collections: Collection[]) {
  const out: { c: Collection; depth: number }[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const c of collections.filter((x) => (x.parentId ?? null) === parent).sort((a, b) => a.position - b.position)) {
      out.push({ c, depth });
      walk(c.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

/** The rows a search shows: every collection whose name has each word, in tree order. */
export function filterCollections(rows: { c: Collection; depth: number }[], query: string) {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return words.length ? rows.filter((r) => words.every((w) => r.c.name.toLowerCase().includes(w))) : rows;
}

export function CollectionPicker({
  collections,
  selected,
  onToggle,
  multiple = false,
  exclude,
  mark,
  autoFocus = false,
  empty = "No collections yet.",
  none,
}: {
  /** One pick: a first row for "no collection" (picked as ""). */
  none?: string;
  collections: Collection[];
  /** Ticked rows (several) or the current one (one). */
  selected: ReadonlySet<string> | readonly string[];
  /** A row picked: toggled when `multiple`, chosen otherwise. */
  onToggle: (id: string) => void;
  multiple?: boolean;
  /** Left out (a source's own collections in its "Add to…"). */
  exclude?: readonly string[];
  /** Something after a row's name ("Same as source"). */
  mark?: (c: Collection) => ReactNode;
  autoFocus?: boolean;
  empty?: string;
}) {
  const [query, setQuery] = useState("");
  const rows = useMemo(() => treeOrder(collections).filter((r) => !exclude?.includes(r.c.id)), [collections, exclude]);
  const shown = filterCollections(rows, query);
  const has = (id: string) => (selected instanceof Set ? selected.has(id) : (selected as readonly string[]).includes(id));
  return (
    <div className="kx-collection-picker">
      {rows.length > 0 && (
        <input
          className="kx-add-chooser-filter"
          type="search"
          placeholder="Find a collection"
          aria-label="Find a collection"
          autoFocus={autoFocus}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            // One pick: Return takes the first match.
            if (e.key === "Enter" && !multiple && shown[0]) {
              e.preventDefault();
              onToggle(shown[0].c.id);
            }
          }}
        />
      )}
      <div className="kx-add-chooser-list" role={multiple ? "group" : "listbox"} aria-label="Collections">
        {none !== undefined && !multiple && !query && (
          <label role="option" aria-selected={!rowsSelected(selected)} tabIndex={0} style={{ paddingLeft: 8 }} data-checked={!rowsSelected(selected)} onClick={() => onToggle("")} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onToggle(""))}>
            <Icon name="books" size={12} />
            <span>{none}</span>
          </label>
        )}
        {rows.length === 0 && none === undefined && <p className="kx-add-chooser-empty">{empty}</p>}
        {rows.length > 0 && shown.length === 0 && <p className="kx-add-chooser-empty">No collection matches “{query.trim()}”.</p>}
        {shown.map(({ c, depth }) =>
          multiple ? (
            <label key={c.id} style={{ paddingLeft: 8 + (query ? 0 : depth) * 14 }} data-checked={has(c.id)}>
              <input type="checkbox" checked={has(c.id)} onChange={() => onToggle(c.id)} />
              <Icon name="collection" size={12} />
              <span>{c.name}</span>
              {mark?.(c)}
            </label>
          ) : (
            <label key={c.id} role="option" aria-selected={has(c.id)} tabIndex={0} style={{ paddingLeft: 8 + (query ? 0 : depth) * 14 }} data-checked={has(c.id)} onClick={() => onToggle(c.id)} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onToggle(c.id))}>
              <Icon name="collection" size={12} />
              <span>{c.name}</span>
              {mark?.(c)}
            </label>
          ),
        )}
      </div>
    </div>
  );
}

const rowsSelected = (selected: ReadonlySet<string> | readonly string[]) => (selected instanceof Set ? selected.size : (selected as readonly string[]).length) > 0;
