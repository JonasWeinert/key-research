// Cite mode's tray under the results: where the citation goes, its works as chips in order
// (←→ move between them, ⌥←→ reorder, ⌫ removes, a click opens the locator, prefix and
// suffix), the citation as the document will show it, and Cancel · Insert.
import { useId, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { Icon } from "../../../../apps/key-office/apps/key/src/renderer/icons";
import { citationsFinder } from "../../../../apps/key-office/apps/key/src/renderer/contributions/citations";
import type { CitationsFinder, LocatorLabel } from "../../../org.key.citations/ui/api";
import type { CitedWork } from "../../../org.key.citations/ui/api";
import type { CiteOptions, CiteState } from "./use-cite";
import { typeIcon } from "./picker-rows";

/** "p. 4": a locator as text (org.key.citations' cite query; nothing while it is off). */
const locatorText = (locator: Parameters<CitationsFinder["locatorText"]>[0]) => citationsFinder()?.locatorText(locator) ?? "";
/** The locator kinds (page, chapter …), org.key.citations'. */
const locatorLabels = (): readonly LocatorLabel[] => citationsFinder()?.LOCATOR_LABELS ?? [];

const chipName = (work: CitedWork | undefined, id: string) => (work ? [work.authors || work.title, work.year].filter(Boolean).join(" ") : id.startsWith("doc:") ? "Work in this document only" : "Loading…");
const ellipsis = (text: string, max: number, end: boolean) => (text.length <= max ? text : end ? `…${text.slice(-max).replace(/^\S*\s/, "")}` : `${text.slice(0, max).replace(/\s\S*$/, "")}…`);

export function CiteTray({ cite, options, input, open, onOpen, onCancel, hints }: { cite: CiteState; options: CiteOptions; input: RefObject<HTMLTextAreaElement | null>; open: string | null; onOpen(id: string | null): void; onCancel(): void; /** The footer's key hints and "?" (KeyHints). */ hints: ReactNode }) {
  const editing = options.mode === "edit";
  const [dragging, setDragging] = useState<string | null>(null);
  const basketRef = useRef<HTMLDivElement>(null);
  const editorId = useId();
  const { basket, works } = cite;
  const focusField = () => window.requestAnimationFrame(() => input.current?.focus());
  const label = editing ? "Update" : "Insert";
  const context = options.context;

  const remove = (id: string) => {
    cite.remove(id);
    if (open === id) onOpen(null);
  };
  const chipKey = (e: KeyboardEvent<HTMLButtonElement>, id: string, index: number) => {
    const chips = () => Array.from(basketRef.current?.querySelectorAll<HTMLButtonElement>("[data-chip]") ?? []);
    const focusChip = (i: number) => window.requestAnimationFrame(() => (chips()[i] ?? input.current)?.focus());
    if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && e.altKey) {
      e.preventDefault();
      const to = index + (e.key === "ArrowLeft" ? -1 : 1);
      cite.move(id, to);
      if (to >= 0 && to < basket.length) focusChip(to);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      focusChip(Math.max(0, index - 1));
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      focusChip(index + 1 < basket.length ? index + 1 : -1);
    } else if (e.key === "Backspace" || e.key === "Delete") {
      e.preventDefault();
      remove(id);
      focusChip(basket.length > 1 ? Math.min(index, basket.length - 2) : -1);
    } else if (e.key === "Enter" && e.metaKey) {
      e.preventDefault();
      cite.commit();
    }
  };
  const onDrop = (e: DragEvent, to: number) => {
    e.preventDefault();
    const id = e.dataTransfer.getData("application/x-key-cite") || dragging;
    if (id) cite.move(id, to);
    setDragging(null);
  };
  const openItem = basket.find((b) => b.id === open);
  const openWork = open ? works[open] : undefined;

  return (
    <div className="kx-cf-tray">
      <div className="kx-cf-tray-head">
        <span className="kx-cf-mode">
          <Icon name="quote" size={13} />
          {editing ? "Edit citation" : "Insert citation"}
          {options.styleClass === "note" && <span className="kx-cf-mode-note">Footnote</span>}
        </span>
        {context && (context.before.trim() || context.after.trim()) && (
          <p className="kx-cf-context" title="Where the citation goes">
            <span>{ellipsis(context.before, 80, true)}</span>
            <span className="kx-cf-caret" aria-label="the citation" role="img" />
            <span>{ellipsis(context.after, 50, false)}</span>
          </p>
        )}
      </div>
      <div className="kx-cf-basket-wrap">
        <div ref={basketRef} className="kx-cf-basket" role="list" aria-label="Works in this citation">
          {basket.map((item, index) => {
            const work = works[item.id];
            const name = chipName(work, item.id);
            const where = locatorText(item);
            return (
              <div
                key={item.id}
                role="listitem"
                className="kx-cf-chip"
                data-open={open === item.id || undefined}
                data-dragging={dragging === item.id || undefined}
                data-flag={work?.flag || undefined}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData("application/x-key-cite", item.id);
                  e.dataTransfer.effectAllowed = "move";
                  setDragging(item.id);
                }}
                onDragEnd={() => setDragging(null)}
                onDragOver={(e) => {
                  if (!dragging) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                }}
                onDrop={(e) => onDrop(e, index)}
              >
                <button
                  type="button"
                  data-chip
                  className="kx-cf-chip-main"
                  aria-expanded={open === item.id}
                  aria-controls={open === item.id ? editorId : undefined}
                  aria-label={`${work?.title ?? name}${where ? `, ${where}` : ""}${item.prefix ? `, prefix ${item.prefix}` : ""}${item.suffix ? `, suffix ${item.suffix}` : ""}${item.suppressAuthor ? ", author omitted" : ""}`}
                  title={`${work?.title ?? ""}\nClick to set the page, prefix and suffix · ⌥← ⌥→ to reorder`}
                  onClick={() => onOpen(open === item.id ? null : item.id)}
                  onKeyDown={(e) => chipKey(e, item.id, index)}
                >
                  {work?.flag && <Icon name="warning" size={11} className="kx-cf-chip-flag" />}
                  {item.prefix && <span className="kx-cf-chip-extra">{item.prefix}</span>}
                  <span className="kx-cf-chip-name" data-omitted={item.suppressAuthor || undefined}>
                    {name}
                  </span>
                  {where && <span className="kx-cf-chip-extra">{where}</span>}
                  {item.suffix && <span className="kx-cf-chip-extra">{item.suffix}</span>}
                </button>
                <button type="button" className="kx-cf-chip-remove" tabIndex={-1} aria-label={`Remove ${work?.title ?? name}`} onClick={() => (remove(item.id), focusField())}>
                  <Icon name="close" size={10} />
                </button>
              </div>
            );
          })}
          {!basket.length && <span className="kx-cf-basket-empty">{editing ? "No works left: Update is off, Remove citation takes it out" : "Pick one or more works: ↩ adds, ⌘↩ inserts"}</span>}
        </div>
        {openItem && (
          <div
            id={editorId}
            className="kx-cf-editor"
            role="group"
            aria-label={`Details for ${openWork?.title ?? "the work"}`}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                onOpen(null);
                focusField();
              } else if (e.key === "Enter" && !e.metaKey && (e.target as HTMLElement).tagName === "INPUT") {
                e.preventDefault();
                onOpen(null);
                focusField();
              }
            }}
          >
            <div className="kx-cf-editor-title">
              <Icon name={typeIcon(openWork?.type)} size={14} />
              <span className="kx-spot-name">{openWork?.title ?? "Loading…"}</span>
              <span className="kx-cf-editor-by">{[openWork?.authors, openWork?.year].filter(Boolean).join(" · ")}</span>
            </div>
            <div className="kx-cf-editor-fields">
              <select aria-label="Locator type" value={openItem.label || "page"} onChange={(e) => cite.update(openItem.id, { label: e.target.value })}>
                {locatorLabels().map((l) => (
                  <option key={l} value={l}>
                    {l[0].toUpperCase() + l.slice(1)}
                  </option>
                ))}
              </select>
              <input aria-label="Locator" placeholder="12–14" autoFocus value={openItem.locator ?? ""} onChange={(e) => cite.update(openItem.id, { locator: e.target.value })} />
              <input aria-label="Prefix" placeholder="Prefix, e.g. see" value={openItem.prefix ?? ""} onChange={(e) => cite.update(openItem.id, { prefix: e.target.value })} />
              <input aria-label="Suffix" placeholder="Suffix, e.g. emphasis added" value={openItem.suffix ?? ""} onChange={(e) => cite.update(openItem.id, { suffix: e.target.value })} />
            </div>
            <div className="kx-cf-editor-foot">
              <label className="kx-cf-check">
                <input type="checkbox" checked={!!openItem.suppressAuthor} onChange={(e) => cite.update(openItem.id, { suppressAuthor: e.target.checked })} />
                <span>
                  Omit author <span className="kx-cf-hint">(named in the sentence)</span>
                </span>
              </label>
              <span className="kx-spacer" />
              <button type="button" className="kx-cf-plain" onClick={() => (remove(openItem.id), focusField())}>
                Remove from citation
              </button>
              <button type="button" className="kx-cf-plain" data-strong onClick={() => (onOpen(null), focusField())}>
                Done
              </button>
            </div>
          </div>
        )}
      </div>
      {basket.length > 0 && (
        <div className="kx-cf-preview" data-failed={cite.preview.failed || undefined}>
          <span className="kx-cf-preview-label">{options.styleClass === "note" ? "Footnote" : "Preview"}</span>
          <output aria-live="polite" aria-label="Formatted citation">
            {cite.preview.failed ? "The citation could not be formatted" : cite.preview.text || "…"}
          </output>
        </div>
      )}
      <footer className="kx-palette-foot kx-cf-foot">
        {hints}
        <span className="kx-spacer" />
        {editing && (
          <button type="button" className="kx-cf-plain" data-danger onClick={cite.removeCitation}>
            Remove citation
          </button>
        )}
        <button type="button" className="kx-cf-plain" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="kx-button-primary" disabled={!basket.length} onClick={() => cite.commit()}>
          {label}
        </button>
      </footer>
      <span className="kx-visually-hidden" role="status">
        {cite.said}
      </span>
    </div>
  );
}
