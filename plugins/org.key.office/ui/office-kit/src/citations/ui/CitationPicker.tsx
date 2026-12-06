// The citation form, as in Key's notes (note-editor/CitationPicker.tsx): search the library,
// pick one or more sources, and say where in each (page, chapter…), what goes before and after
// it, and whether the author is already named in the sentence. The dev provider's stand-in for
// Key's finder (`CitationProvider.pick`); in Key, the finder is Key's own modal.
import { useEffect, useRef, useState } from "react";
import type { CiteItemRef } from "../../engine/protocol";
import { LOCATOR_LABELS } from "../model";
import { InlineIcon as Icon } from "../../icons";
import { useDismiss, usePopoverPosition } from "./popover";

export interface PickerSource {
  id: string;
  title: string;
  detail?: string;
}
interface Picked extends CiteItemRef {
  title: string;
  detail?: string;
}

export interface CitationPickerProps {
  rect: DOMRect | null;
  /** The citation being edited; empty for a new one. */
  initial: CiteItemRef[];
  search(query: string): Promise<PickerSource[]>;
  resolve(id: string): Promise<PickerSource | null>;
  /** Submits and closes. */
  onSubmit(items: CiteItemRef[]): void;
  /** Removes the citation and closes. */
  onRemove?(): void;
  onOpen?(id: string): void;
  onClose(): void;
  /** Problems the reference checker found, by work. */
  flags?: Map<string, string>;
  /** Search text to start with (what followed `@`). */
  initialQuery?: string;
  /** Works this document cites, with counts: listed first. */
  cited?: { id: string; count: number }[];
  /** The sentence around the caret, shown as the header. */
  context?: { before: string; after: string };
  /** Editing an existing citation (offers Remove citation). */
  editing?: boolean;
  className?: string;
}

export function CitationPicker({ rect, initial, search, resolve, onSubmit, onRemove, onOpen, onClose, flags, initialQuery, cited, context, editing: editMode, className }: CitationPickerProps) {
  const editing = editMode ?? initial.length > 0;
  const [query, setQuery] = useState(initialQuery ?? "");
  const [results, setResults] = useState<PickerSource[]>([]);
  const [active, setActive] = useState(0);
  const [picked, setPicked] = useState<Picked[]>(() => initial.map((i) => ({ ...i, title: "" })));
  const [open, setOpen] = useState<string | null>(initial.length === 1 ? initial[0].id : null);
  const inputRef = useRef<HTMLInputElement>(null);
  const { ref, style } = usePopoverPosition(rect, [picked.length, results.length, open]);
  useDismiss(true, [ref], onClose);
  useEffect(() => inputRef.current?.focus(), []);

  useEffect(() => {
    let live = true;
    for (const item of initial)
      void resolve(item.id).then((src) => live && setPicked((list) => list.map((p) => (p.id === item.id ? { ...p, title: src?.title || item.id, detail: src?.detail } : p))));
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(
      () =>
        void search(query)
          .then((found) => {
            if (!live) return;
            // Works this document already cites come first.
            const count = (id: string) => cited?.find((c) => c.id === id)?.count ?? 0;
            const sorted = cited?.length ? [...found].sort((a, b) => Number(count(b.id) > 0) - Number(count(a.id) > 0)) : found;
            setResults(sorted.slice(0, query ? 6 : 8));
            setActive(0);
          })
          .catch(() => live && setResults([])),
      query ? 120 : 0,
    );
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [query]);

  const add = (src: PickerSource) => {
    if (!picked.some((p) => p.id === src.id)) setPicked((list) => [...list, { id: src.id, title: src.title, detail: src.detail }]);
    setOpen(src.id);
    setQuery("");
    inputRef.current?.focus();
  };
  const update = (id: string, patch: Partial<CiteItemRef>) => setPicked((list) => list.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  const submit = () => {
    if (!picked.length) return;
    // `onSubmit` closes the form (unlike notes, where the picker closes itself first).
    onSubmit(picked.map(({ title: _t, detail: _d, ...item }) => item));
  };

  return (
    <div ref={ref} className={`kd-popover kd-cite-picker${className ? ` ${className}` : ""}`} style={style} role="dialog" aria-label={editing ? "Edit citation" : "Cite sources"} onKeyDown={(e) => e.stopPropagation()}>
      {context && (context.before || context.after) && (
        <div className="kd-cite-context" title="Where the citation goes">
          …{context.before.slice(-50)}
          <span className="kd-cite-context-mark">{editing ? "▮" : "|"}</span>
          {context.after.slice(0, 40)}…
        </div>
      )}
      <div className="kd-cite-search">
        <Icon name="search" size={14} />
        <input
          ref={inputRef}
          value={query}
          aria-label="Search the library"
          placeholder={picked.length ? "Add another source…" : "Search the library…"}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              if (results.length) setActive((i) => (i + (e.key === "ArrowDown" ? 1 : results.length - 1)) % results.length);
            } else if (e.key === "Enter") {
              e.preventDefault();
              if ((e.metaKey || !query) && picked.length) submit();
              else if (results[active]) add(results[active]);
            } else if (e.key === "Escape") {
              e.preventDefault();
              onClose();
            }
          }}
        />
      </div>
      {(query || !picked.length) && (
        <div className="kd-cite-results" role="listbox" aria-label="Sources">
          {results.length ? (
            results.map((r, i) => {
              const chosen = picked.some((p) => p.id === r.id);
              return (
                <button
                  key={r.id}
                  type="button"
                  role="option"
                  aria-selected={i === active}
                  className={`kd-menu-item${i === active ? " is-active" : ""}`}
                  onMouseEnter={() => setActive(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => add(r)}
                >
                  <span className="kd-menu-icon">
                    <Icon name={chosen ? "check" : "doc"} size={14} />
                  </span>
                  <span className="kd-menu-text">
                    <span className="kd-menu-label">{r.title}</span>
                    {r.detail && <span className="kd-menu-hint">{r.detail}</span>}
                  </span>
                  {(cited?.find((c) => c.id === r.id)?.count ?? 0) > 0 && <span className="kd-cite-cited" title="Cited in this document">×{cited!.find((c) => c.id === r.id)!.count}</span>}
                </button>
              );
            })
          ) : (
            <div className="kd-menu-empty">{query ? "No sources match" : "Your library is empty"}</div>
          )}
        </div>
      )}
      {picked.length > 0 && (
        <ul className="kd-cite-picked" aria-label="Cited sources">
          {picked.map((p) => (
            <li key={p.id} className="kd-cite-picked-item" data-open={open === p.id || undefined}>
              <div className="kd-cite-picked-head">
                <button type="button" className="kd-cite-picked-title" aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? null : p.id)}>
                  <Icon name={open === p.id ? "chevronDown" : "chevronRight"} size={12} />
                  <span>
                    {p.title || "Loading…"}
                    {(p.locator || p.prefix || p.suffix || p.suppressAuthor) && open !== p.id && <span className="kd-cite-picked-summary">{summary(p)}</span>}
                  </span>
                </button>
                {flags?.get(p.id) && (
                  <span className="kd-cite-flag" title={flags.get(p.id)}>
                    <Icon name="warning" size={12} />
                  </span>
                )}
                {onOpen && (
                  <button type="button" className="kd-cite-icon" aria-label={`Open ${p.title}`} title="Open source" onClick={() => onOpen(p.id)}>
                    <Icon name="external" size={12} />
                  </button>
                )}
                <button type="button" className="kd-cite-icon" aria-label={`Remove ${p.title || "source"}`} title="Remove from citation" onClick={() => setPicked((list) => list.filter((x) => x.id !== p.id))}>
                  <Icon name="close" size={12} />
                </button>
              </div>
              {open === p.id && (
                <div className="kd-cite-fields">
                  <select aria-label="Locator type" value={p.label ?? "page"} onChange={(e) => update(p.id, { label: e.target.value })}>
                    {LOCATOR_LABELS.map((l) => (
                      <option key={l} value={l}>
                        {l[0].toUpperCase() + l.slice(1)}
                      </option>
                    ))}
                  </select>
                  <input aria-label="Locator" placeholder="12–14" value={p.locator ?? ""} onChange={(e) => update(p.id, { locator: e.target.value })} />
                  <input aria-label="Prefix" placeholder="Prefix, e.g. see" value={p.prefix ?? ""} onChange={(e) => update(p.id, { prefix: e.target.value })} />
                  <input aria-label="Suffix" placeholder="Suffix" value={p.suffix ?? ""} onChange={(e) => update(p.id, { suffix: e.target.value })} />
                  <label className="kd-cite-check">
                    <input type="checkbox" checked={!!p.suppressAuthor} onChange={(e) => update(p.id, { suppressAuthor: e.target.checked })} />
                    Leave out the author (named in the text)
                  </label>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="kd-cite-actions">
        {editing && onRemove && (
          <button
            type="button"
            className="kd-cite-remove"
            onClick={() => onRemove()}
          >
            Remove citation
          </button>
        )}
        <span className="kd-cite-spacer" />
        <button type="button" className="kd-cite-cancel" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="kd-cite-submit" disabled={!picked.length} onClick={submit}>
          {editing ? "Update" : picked.length > 1 ? `Cite ${picked.length}` : "Cite"}
        </button>
      </div>
    </div>
  );
}

function summary(p: CiteItemRef) {
  const parts = [p.prefix, p.locator && `${p.label && p.label !== "page" ? p.label : "p."} ${p.locator}`, p.suffix, p.suppressAuthor && "no author"].filter(Boolean);
  return ` · ${parts.join(", ")}`;
}
