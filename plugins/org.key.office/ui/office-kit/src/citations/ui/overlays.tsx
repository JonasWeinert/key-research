// What the citation layer draws over the document: the `@` menu at the caret, the hover card
// and the banner for other managers' citations (the bubble is in bubble.tsx).
import { useEffect, useRef } from "react";
import { managerOf, type CitationController, type HoverState, type SuggestState } from "../controller";
import { describeCsl, describeForeign, locatorLabel } from "../model";
import type { CitationState } from "../session";
import { CONVERT_DIALOG } from "./panels";
import { InlineIcon as Icon } from "../../icons";
import { usePopoverPosition } from "./popover";

export function SuggestMenu({ c, state }: { c: CitationController; state: SuggestState }) {
  const listRef = useRef<HTMLDivElement>(null);
  const { ref, style } = usePopoverPosition(state.rect, [state.items.length, state.loading]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${state.index}"]`)?.scrollIntoView({ block: "nearest" });
  }, [state.index]);
  if (!state.rect) return null;
  const adding = state.addTo ? c.find(state.addTo) : null;
  const finderRow = state.items.length;
  return (
    <div ref={ref} className="kd-popover kd-menu" style={style} role="listbox" aria-label={adding ? "Add a source to the citation" : "Cite a source"} onMouseDown={(e) => e.preventDefault()}>
      <div className="kd-menu-scroll" ref={listRef}>
        <div className="kd-menu-heading">{adding ? `Add to ${adding.c.text || "the citation"}` : "Cite a source"}</div>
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
              onMouseMove={() => c.setSuggestIndex(i)}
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
        <button
          type="button"
          role="option"
          aria-selected={state.index === finderRow}
          data-index={finderRow}
          className={`kd-menu-item kd-menu-finder${state.index === finderRow ? " is-active" : ""}`}
          onMouseMove={() => c.setSuggestIndex(finderRow)}
          onClick={() => void c.finderFromSuggest()}
        >
          <span className="kd-menu-icon">
            <Icon name="search" size={15} />
          </span>
          <span className="kd-menu-text">
            <span className="kd-menu-label">{state.query ? `Find “${state.query}” in the finder…` : "Open finder…"}</span>
            <span className="kd-menu-hint">Several sources, pages, prefixes</span>
          </span>
          <kbd className="kd-menu-kbd">⌘↩</kbd>
        </button>
        <div className="kd-menu-foot">{adding ? "Add “p. 12” to cite a page" : "Add “p. 12” to cite a page · then ; adds another source"}</div>
      </div>
    </div>
  );
}

export function HoverCard({ c, hover, flags }: { c: CitationController; hover: HoverState; flags: Map<string, string> }) {
  const { ref, style } = usePopoverPosition(hover.rect, [hover.previews?.length]);
  const foreign = hover.foreign ? c.find(hover.citationId) : null;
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
      {foreign?.foreign ? (
        <div className="kd-cite-card-item">
          <div className="kd-cite-card-title">{managerOf(foreign.c)} citation</div>
          {(foreign.c.embedded ?? []).slice(0, 3).map((e, i) => {
            const d = describeCsl(e);
            return d ? (
              <div key={i} className="kd-cite-card-meta">
                {d}
              </div>
            ) : null;
          })}
          <div className="kd-cite-card-hint">Kept as {managerOf(foreign.c)} wrote it · click to convert it to a Key citation</div>
        </div>
      ) : (
        <>
          {hover.items.slice(0, 4).map((item, i) => {
            const p = hover.previews?.[i];
            const flag = flags.get(item.id);
            return (
              <div key={`${item.id}-${i}`} className="kd-cite-card-item">
                <div className="kd-cite-card-title">{p?.title ?? c.works.get(item.id)?.title ?? (hover.previews ? item.id : "Loading…")}</div>
                {p && (
                  <div className="kd-cite-card-meta">
                    {[p.authors, p.year, p.journal].filter(Boolean).join(" · ")}
                    {item.locator && <span> · {locatorLabel(item)}</span>}
                  </div>
                )}
                {p?.abstract && hover.items.length === 1 && <p className="kd-cite-card-abstract">{p.abstract}</p>}
                {flag && (
                  <div className="kd-cite-card-flag">
                    <Icon name="warning" size={12} /> {flag}
                  </div>
                )}
              </div>
            );
          })}
          {hover.items.length > 4 && <div className="kd-cite-card-more">and {hover.items.length - 4} more</div>}
          <div className="kd-cite-card-hint">Click to edit · ⌘-click opens the source</div>
        </>
      )}
    </div>
  );
}

/** A document in round-trip mode: its manager's citations are Key's while it is open and go back
 *  in that manager's format; one click makes them Key's for good. */
export function RoundTripBanner({ c, state }: { c: CitationController; state: CitationState }) {
  const rt = state.roundTrip;
  if (!rt || rt.support === "weak" || c.ui.bannerDismissed) return null;
  const detail =
    rt.support === "partial"
      ? `Edits and new citations are saved as ${rt.manager} citations. New ones have no ${rt.manager} record yet: ${rt.manager} shows them unformatted until they are linked to its library.`
      : `Edits and new citations are saved as ${rt.manager} citations, in the document's own style, so ${rt.manager} keeps working on them.`;
  return (
    <div className="kd-cite-banner is-roundtrip" role="status" title={detail}>
      <Icon name="cite" size={14} />
      <span className="kd-cite-banner-text">
        {rt.manager} document — citations stay {rt.manager}-compatible
      </span>
      <button type="button" className="kd-cite-banner-action" title={`Save this document's citations as Key citations from now on (${rt.manager} won't update them)`} onClick={() => void switchToKeyFormat(c)}>
        Switch to Key format
      </button>
      <button type="button" className="kd-cite-icon" aria-label="Dismiss" title="Dismiss" onClick={() => c.setUi({ bannerDismissed: true })}>
        <Icon name="close" size={12} />
      </button>
    </div>
  );
}

/** Round-trip mode off, said once. */
export async function switchToKeyFormat(c: CitationController): Promise<void> {
  const manager = c.session.state.roundTrip?.manager;
  await c.session.useKeyFormat();
  if (manager) c.editor.host.notify?.(`This document's citations are saved as Key citations now. ${manager} won't update them.`, "info");
}

export function ForeignBanner({ c, state }: { c: CitationController; state: CitationState }) {
  if (!state.foreign.length || c.ui.bannerDismissed) return null;
  const weak = state.roundTrip?.support === "weak" ? state.roundTrip.notice : undefined;
  return (
    <div className="kd-cite-banner" role="status">
      <Icon name="cite" size={14} />
      <span className="kd-cite-banner-text">{weak ?? `This document has ${describeForeign(state.foreign)}. They stay as they are unless you convert them.`}</span>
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
