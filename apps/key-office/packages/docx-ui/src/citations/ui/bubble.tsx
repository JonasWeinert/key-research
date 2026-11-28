// The citation bubble: a compact popover over a selected citation. One chip per work (click →
// locator, prefix, suffix, leave out the author, applied as you type), ✕ takes a work out, + and
// Edit… open Key's finder, Open source, Remove citation. Other managers' citations get a
// read-only bubble that offers conversion.
import { useEffect, useRef, useState } from "react";
import type { CiteItemRef, DocCitation } from "../../engine/protocol";
import { managerOf, type BubbleState, type CitationController } from "../controller";
import { LOCATOR_LABELS } from "../model";
import { Icon } from "./icons";
import { usePopoverPosition } from "./popover";

const LIVE_MS = 320;

export function CitationBubble({ c, bubble, flags }: { c: CitationController; bubble: BubbleState; flags: Map<string, string> }) {
  const found = c.find(bubble.citationId);
  const ref = useRef<HTMLDivElement | null>(null);
  const { ref: posRef, style } = usePopoverPosition(bubble.rect, [bubble.editing, bubble.hidden, found && !found.foreign ? found.c.items.length : 0, c.ui.worksRev], true);
  const setRef = (el: HTMLDivElement | null) => {
    ref.current = el;
    posRef.current = el;
  };
  // Keyboard focus into the bubble when it was opened from the keyboard.
  useEffect(() => {
    if (bubble.focus && !bubble.hidden) ref.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
  }, [bubble.focus, bubble.hidden, bubble.citationId]);
  // A press outside (but not on the document, which decides itself) closes it.
  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!t || ref.current?.contains(t) || t.closest("[data-kd-document]") || t.closest(".kd-cite-finder")) return;
      c.closeBubble();
    };
    document.addEventListener("pointerdown", down, true);
    return () => document.removeEventListener("pointerdown", down, true);
  }, [c]);
  if (!found || !bubble.rect || bubble.hidden) return null;
  const onKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      if (bubble.editing !== null) {
        c.setBubble({ editing: null, focus: true });
        ref.current?.querySelector<HTMLElement>(`[data-chip="${bubble.editing}"]`)?.focus();
      } else c.closeBubble(true);
    } else if (e.key === "c" && e.metaKey && e.ctrlKey && !found.foreign) {
      e.preventDefault();
      void c.editInFinder("edit");
    }
  };
  return (
    <div
      ref={setRef}
      className={`kd-popover kd-cite-bubble${found.foreign ? " is-foreign" : ""}`}
      style={style}
      role="dialog"
      aria-label={found.foreign ? `${managerOf(found.c)} citation` : "Citation"}
      onKeyDown={onKeyDown}
      onMouseDown={(e) => {
        // Keep the document's focus unless a field is clicked.
        if (!(e.target as Element).closest("input, select, textarea")) e.preventDefault();
      }}
    >
      {found.foreign ? <ForeignBody c={c} citation={found.c} /> : <KeyBody c={c} bubble={bubble} items={found.c.items} flags={flags} />}
    </div>
  );
}

function KeyBody({ c, bubble, items, flags }: { c: CitationController; bubble: BubbleState; items: CiteItemRef[]; flags: Map<string, string> }) {
  const chips = useRef<HTMLDivElement>(null);
  const focusChip = (i: number) => chips.current?.querySelector<HTMLElement>(`[data-chip="${Math.max(0, Math.min(items.length - 1, i))}"]`)?.focus();
  const editing = bubble.editing !== null ? items[bubble.editing] : undefined;
  const open = (item: CiteItemRef) => c.openSource(item);
  return (
    <>
      <div className="kd-bubble-chips" ref={chips} role="list" aria-label="Works cited">
        {items.map((item, i) => {
          const flag = flags.get(item.id);
          const title = c.works.get(item.id)?.title;
          return (
            <span key={`${item.id}-${i}`} role="listitem" className="kd-chip" data-active={bubble.editing === i || undefined} data-flag={flag ? "" : undefined}>
              <button
                type="button"
                className="kd-chip-label"
                data-chip={i}
                data-autofocus={i === 0 ? "" : undefined}
                title={[title, flag, "Click to set a page, prefix or suffix"].filter(Boolean).join("\n")}
                aria-expanded={bubble.editing === i}
                onClick={() => c.setBubble({ editing: bubble.editing === i ? null : i })}
                onKeyDown={(e) => {
                  if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                    e.preventDefault();
                    focusChip(i + (e.key === "ArrowRight" ? 1 : -1));
                  } else if (e.key === "Backspace" || e.key === "Delete") {
                    e.preventDefault();
                    void c.removeItem(i).then(() => focusChip(i));
                  }
                }}
              >
                {flag && <Icon name="warning" size={11} />}
                {item.prefix && <span className="kd-chip-affix">{item.prefix}</span>}
                <span className="kd-chip-name">{c.chipLabel(item)}</span>
                {item.suffix && <span className="kd-chip-affix">{item.suffix}</span>}
                {item.suppressAuthor && <span className="kd-chip-affix" title="Author left out">−A</span>}
              </button>
              <button type="button" className="kd-chip-x" aria-label={`Remove ${c.chipLabel(item)} from the citation`} title="Remove from citation" onClick={() => void c.removeItem(i)}>
                <Icon name="close" size={9} />
              </button>
            </span>
          );
        })}
        <button type="button" className="kd-chip-add" aria-label="Add sources" title="Add sources (opens the finder)" onClick={() => void c.editInFinder("add")}>
          <Icon name="plus" size={12} />
        </button>
      </div>
      {editing && bubble.editing !== null && <ItemEditor key={`${bubble.editing}-${editing.id}`} c={c} index={bubble.editing} item={editing} onOpen={() => open(editing)} />}
      <div className="kd-bubble-actions">
        <button type="button" onClick={() => void c.editInFinder("edit")} title="Edit in the finder (⌃⌘C)">
          Edit…
        </button>
        <button type="button" onClick={() => open(editing ?? items[0])} title={items.length > 1 && !editing ? "Opens the first source (pick a chip to open another)" : "Open the source in Key"}>
          <Icon name="external" size={11} /> Open source
        </button>
        <span className="kd-cite-spacer" />
        <button type="button" className="is-danger" onClick={() => void c.removeBubbleCitation()} title="Remove citation (⌫)">
          Remove
        </button>
      </div>
    </>
  );
}

/** One work's locator, prefix, suffix and author: applied as you type (one undo step). */
function ItemEditor({ c, index, item, onOpen }: { c: CitationController; index: number; item: CiteItemRef; onOpen(): void }) {
  const [draft, setDraft] = useState<CiteItemRef>(item);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(draft);
  latest.current = draft;
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);
  const flush = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    void c.updateItem(index, latest.current);
  };
  useEffect(() => () => {
    if (timer.current) flush();
  }, []);
  const change = (patch: Partial<CiteItemRef>, now = false) => {
    setDraft((d) => ({ ...d, ...patch }));
    latest.current = { ...latest.current, ...patch };
    if (timer.current) clearTimeout(timer.current);
    if (now) flush();
    else timer.current = setTimeout(flush, LIVE_MS);
  };
  const work = c.works.get(item.id);
  return (
    <div
      className="kd-bubble-editor"
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.target as Element).tagName === "INPUT" && (e.target as HTMLInputElement).type !== "checkbox") {
          e.preventDefault();
          flush();
          c.setBubble({ editing: null });
        }
      }}
    >
      {work && (
        <div className="kd-bubble-work">
          <span className="kd-bubble-work-title">{work.title}</span>
          <button type="button" className="kd-cite-icon" aria-label="Open source" title="Open source" onClick={onOpen}>
            <Icon name="external" size={11} />
          </button>
        </div>
      )}
      <div className="kd-bubble-row">
        <select aria-label="Locator type" value={draft.label ?? "page"} onChange={(e) => change({ label: e.target.value }, true)}>
          {LOCATOR_LABELS.map((l) => (
            <option key={l} value={l}>
              {l[0].toUpperCase() + l.slice(1)}
            </option>
          ))}
        </select>
        <input ref={first} aria-label="Locator" placeholder="12–14" value={draft.locator ?? ""} onChange={(e) => change({ locator: e.target.value })} />
      </div>
      <div className="kd-bubble-row">
        <input aria-label="Prefix" placeholder="Prefix (see, cf.)" value={draft.prefix ?? ""} onChange={(e) => change({ prefix: e.target.value })} />
        <input aria-label="Suffix" placeholder="Suffix" value={draft.suffix ?? ""} onChange={(e) => change({ suffix: e.target.value })} />
      </div>
      <label className="kd-cite-check">
        <input type="checkbox" checked={!!draft.suppressAuthor} onChange={(e) => change({ suppressAuthor: e.target.checked }, true)} />
        Leave out the author (named in the text)
      </label>
    </div>
  );
}

function ForeignBody({ c, citation }: { c: CitationController; citation: DocCitation }) {
  const name = managerOf(citation);
  const works = (citation.embedded ?? []).map((e) => describeCsl(e)).filter(Boolean) as string[];
  const others = c.session.state.foreign.length;
  const canImport = !!c.provider.importEmbedded && !!citation.embedded?.length;
  return (
    <>
      <div className="kd-bubble-foreign-head">
        <Icon name="quote" size={13} />
        <span>
          {name} citation <span className="kd-bubble-muted">· read-only</span>
        </span>
      </div>
      {works.length > 0 ? (
        <ul className="kd-bubble-foreign-works">
          {works.slice(0, 4).map((w, i) => (
            <li key={i}>{w}</li>
          ))}
          {works.length > 4 && <li className="kd-bubble-muted">and {works.length - 4} more</li>}
        </ul>
      ) : (
        <p className="kd-bubble-muted kd-bubble-note">{name} keeps this citation’s details; Key can’t read the works it cites.</p>
      )}
      <div className="kd-bubble-actions">
        <button type="button" className="is-primary" data-autofocus="" disabled={!canImport} onClick={() => void c.convert([citation.id])} title={canImport ? `Make it a Key citation (the works are added to your library)` : "This citation carries no details Key can import"}>
          Convert to Key citation
        </button>
        {others > 1 && (
          <button type="button" onClick={() => void c.convert()} disabled={!c.provider.importEmbedded}>
            Convert all ({others})
          </button>
        )}
      </div>
    </>
  );
}

/** "Doe 2020 — Title" from CSL-JSON a foreign citation embeds. */
export function describeCsl(item: unknown): string | null {
  const csl = item as { title?: string; author?: { family?: string; literal?: string }[]; issued?: { "date-parts"?: number[][] } } | null;
  if (!csl?.title) return null;
  const a = csl.author ?? [];
  const first = a[0]?.family ?? a[0]?.literal ?? "";
  const who = a.length > 2 ? `${first} et al.` : a.map((x) => x.family ?? x.literal ?? "").filter(Boolean).join(" & ");
  const year = csl.issued?.["date-parts"]?.[0]?.[0];
  const head = [who, year].filter(Boolean).join(" ");
  return head ? `${head} — ${csl.title}` : csl.title;
}
