// The picker's footer hints: the most useful keys first, on one line. Hints that do not fit
// whole are left out from the end (the least important), never cut mid-word; a "?" button
// (or ⌘/) lists every shortcut of the mode.
import { useRef } from "react";
import { useDismiss } from "@key-reader/ui/dismiss";

export interface KeyHint {
  keys: string;
  label: string;
}

export function KeyHints({ hints, all, title, open, onOpen }: { hints: KeyHint[]; all: KeyHint[]; title: string; open: boolean; onOpen(open: boolean): void }) {
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, { refs: [ref], anchor: ref, onDismiss: () => onOpen(false) });
  return (
    <>
      <span className="kx-key-hints" aria-label="Keyboard shortcuts">
        {hints.map((h) => (
          <span key={h.keys} className="kx-key-hint">
            <kbd>{h.keys}</kbd> {h.label}
          </span>
        ))}
      </span>
      <div className="kx-key-help" ref={ref}>
        <button
          type="button"
          className="kx-key-help-button"
          aria-label="All keyboard shortcuts"
          aria-haspopup="dialog"
          aria-expanded={open}
          title="All keyboard shortcuts (⌘/)"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onOpen(!open)}
        >
          ?
        </button>
        {open && (
          <div className="kx-key-help-popover" role="dialog" aria-label={title}>
            <p className="kx-key-help-title">{title}</p>
            <dl>
              {all.map((h) => (
                <div key={h.keys}>
                  <dt>
                    <kbd>{h.keys}</kbd>
                  </dt>
                  <dd>{h.label}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}
      </div>
    </>
  );
}

/** The hints of each mode and side, most important first (the footer keeps what fits). */
export function pickerHints({ mode, online, narrow, editing, expand }: { mode: "search" | "cite"; online: boolean; narrow: boolean; editing?: boolean; expand?: boolean }): { hints: KeyHint[]; all: KeyHint[] } {
  const h = (keys: string, label: string): KeyHint => ({ keys, label });
  const details = narrow ? [h("⌘I", "details")] : [];
  const look = h("↑↓ in Quick Look", "the next or previous result; Esc closes it first");
  let hints: KeyHint[];
  let more: KeyHint[];
  if (mode === "cite") {
    const insert = editing ? "update" : "insert";
    hints = online
      ? [h("↩", "add and cite"), h("⌘↩", insert), h("⇥", "library"), ...details, h("⌥←→", "reorder"), h("⌘1–9", "engines")]
      : [h("↩", "add"), h("⌘↩", insert), h("␣", "toggle"), h("⇥", "online"), ...details, h("⌥←→", "reorder"), h("⌘1–9", "pills")];
    more = [h("⌫", "take the last work out (empty field)"), h("←→", "move between the citation's works"), h("⌘Y", "Quick Look"), look, h("Esc", narrow ? "back to search, then cancel" : "cancel")];
  } else {
    hints = online
      ? [h("↩", "add to library"), h("⌘↩", "open page"), h("⇥", "library"), ...details, h("⌘Y", "Quick Look"), h("⌘⇧C", "copy citation"), h("⌘1–9", "engines")]
      : [h("↩", "open"), h("⌘↩", "beside"), h("⇥", "online"), ...details, h("⌘Y", "Quick Look"), h("⌘⇧C", "copy citation"), h("⌘1–9", "pills")];
    more = [...(expand ? [h("⌘⇧↩", "open as a tab")] : []), h("␣", "Quick Look (in the list, or with an empty field)"), look, h("Esc", narrow ? "back to search, then close" : "close")];
  }
  const all = [h("↑↓", "move"), ...hints, ...(narrow ? [] : [h("⌘I", "details (one column)")]), h("⌘[", "back to search (one column)"), ...more, h("⌘/", "these shortcuts")];
  return { hints, all };
}

