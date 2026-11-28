// What the citation layer draws over the document: the `@` menu at the caret, the hover card,
// the edit form and the banner for other managers' citations.
import { useEffect, useRef } from "react";
import type { CitationController, HoverState, SuggestState } from "../controller";
import { describeForeign } from "../model";
import type { CitationState } from "../session";
import { CitationPicker } from "./CitationPicker";
import { CONVERT_DIALOG } from "./panels";
import { Icon } from "./icons";
import { usePopoverPosition } from "./popover";

export function SuggestMenu({ c, state }: { c: CitationController; state: SuggestState }) {
  const listRef = useRef<HTMLDivElement>(null);
  const { ref, style } = usePopoverPosition(state.rect, [state.items.length, state.loading]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${state.index}"]`)?.scrollIntoView({ block: "nearest" });
  }, [state.index]);
  if (!state.rect) return null;
  return (
    <div ref={ref} className="kd-popover kd-menu" style={style} role="listbox" aria-label="Cite a source" onMouseDown={(e) => e.preventDefault()}>
      <div className="kd-menu-scroll" ref={listRef}>
        <div className="kd-menu-heading">Cite a source</div>
        {state.items.length === 0 ? (
          <div className="kd-menu-empty">{state.loading ? "Searching…" : state.query ? "Nothing matches" : "Type to search your library"}</div>
        ) : (
          state.items.map((item, i) => (
            <button
              key={item.id}
              type="button"
              role="option"
              aria-selected={i === state.index}
              data-index={i}
              className={`kd-menu-item${i === state.index ? " is-active" : ""}`}
              onMouseMove={() => i !== state.index && c.moveSuggest(i - state.index)}
              onClick={() => void c.chooseSuggestion(i)}
            >
              <span className="kd-menu-icon">
                <Icon name="doc" size={16} />
              </span>
              <span className="kd-menu-text">
                <span className="kd-menu-label">{item.title}</span>
                {item.detail && <span className="kd-menu-hint">{item.detail}</span>}
              </span>
            </button>
          ))
        )}
        <div className="kd-menu-foot">Add “p. 12” to cite a page · ⌃⌘C for the full form</div>
      </div>
    </div>
  );
}

export function HoverCard({ c, hover, flags }: { c: CitationController; hover: HoverState; flags: Map<string, string> }) {
  const { ref, style } = usePopoverPosition(hover.rect, [hover.previews?.length]);
  return (
    <div
      ref={ref}
      className="kd-popover kd-cite-card"
      style={style}
      role="tooltip"
      onMouseEnter={() => (c.overCard = true)}
      onMouseLeave={() => {
        c.overCard = false;
        c.hideHover(false);
      }}
    >
      {hover.items.slice(0, 4).map((item, i) => {
        const p = hover.previews?.[i];
        const flag = flags.get(item.id);
        return (
          <div key={item.id} className="kd-cite-card-item">
            <div className="kd-cite-card-title">{p?.title ?? (hover.previews ? item.id : "Loading…")}</div>
            {p && (
              <div className="kd-cite-card-meta">
                {[p.authors, p.year, p.journal].filter(Boolean).join(" · ")}
                {item.locator && <span> · {item.label && item.label !== "page" ? item.label : "p."} {item.locator}</span>}
              </div>
            )}
            {p?.abstract && <p className="kd-cite-card-abstract">{p.abstract}</p>}
            {flag && (
              <div className="kd-cite-card-flag">
                <Icon name="warning" size={12} /> {flag}
              </div>
            )}
            <div className="kd-cite-card-actions">
              <button type="button" onClick={() => c.openSource(item)}>
                <Icon name="external" size={12} /> Open
              </button>
              {i === 0 && (
                <button type="button" onClick={() => c.editCitation(hover.citationId, hover.items, hover.rect)}>
                  Edit citation
                </button>
              )}
            </div>
          </div>
        );
      })}
      {hover.items.length > 4 && <div className="kd-cite-card-more">and {hover.items.length - 4} more</div>}
      <div className="kd-cite-card-hint">⌘-click opens the source</div>
    </div>
  );
}

export function EditForm({ c, flags }: { c: CitationController; flags: Map<string, string> }) {
  const editing = c.ui.editing;
  if (!editing) return null;
  return (
    <CitationPicker
      key={editing.citationId ?? "new"}
      rect={editing.rect}
      initial={editing.items}
      flags={flags}
      search={(q) => c.provider.suggest(q)}
      resolve={async (id) => {
        const p = await c.provider.preview?.({ id }).catch(() => null);
        return p ? { id, title: p.title, detail: [p.authors, p.year].filter(Boolean).join(", ") } : null;
      }}
      onSubmit={(items) => c.closeEditor(items)}
      onRemove={editing.citationId ? () => void c.removeEditing() : undefined}
      onOpen={(id) => c.openSource(editing.items.find((i) => i.id === id) ?? { id })}
      onClose={() => c.closeEditor(null)}
    />
  );
}

export function ForeignBanner({ c, state }: { c: CitationController; state: CitationState }) {
  if (!state.foreign.length || c.ui.bannerDismissed) return null;
  return (
    <div className="kd-cite-banner" role="status">
      <Icon name="quote" size={14} />
      <span className="kd-cite-banner-text">This document has {describeForeign(state.foreign)}. They stay as they are unless you convert them.</span>
      <button type="button" className="kd-cite-banner-action" onClick={() => c.editor.openDialog(CONVERT_DIALOG)}>
        Convert to Key…
      </button>
      <button type="button" className="kd-cite-icon" aria-label="Dismiss" title="Dismiss" onClick={() => c.setUi({ bannerDismissed: true })}>
        <Icon name="close" size={12} />
      </button>
    </div>
  );
}

/** Problems the checker found, by work (warnings and errors only). */
export function flagsOf(state: CitationState | null): Map<string, string> {
  const flags = new Map<string, string>();
  for (const issue of state?.issues ?? []) if (issue.severity !== "info" && !flags.has(issue.id)) flags.set(issue.id, issue.message);
  return flags;
}
