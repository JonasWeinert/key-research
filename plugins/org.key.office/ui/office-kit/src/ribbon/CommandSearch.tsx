// "Tell me" / command search in the tab strip: every engine command (label, location, id) and
// every labelled ribbon control and menu row (with its parameters: "Landscape", "Heading 1",
// "Two Columns"), ranked by how well the words match. ↑/↓ choose, ↩ runs, ⎋ goes back to the
// document. ⌃⌥Q (Alt+Q elsewhere) or `ui.commandSearch` focuses it.
import { forwardRef, useImperativeHandle, useMemo, useRef, useState } from "react";
import { Icon, iconFor, type IconName } from "../icons";
import { useEditor } from "../state/editor";
import { Popover } from "./popover";
import { tipProps } from "./tooltip";
import { searchEntries } from "./search";
import { formatShortcut, isMac, runCommand } from "./util";

interface Hit {
  label: string;
  path: string;
  cmd: string;
  params?: unknown;
  shortcut?: string;
  icon: IconName | null;
  score: number;
}

const HIDDEN_PREFIXES = ["caret.", "select.range", "select.dragUnit", "text.insert", "document.", "equation.type", "equation.move", "table.resizeDrag", "table.moveDrag", "table.selectAt", "table.insertAt", "table.fitColumn", "draw.stroke", "draw.erase"];

function score(q: string[], hay: string, label: string): number {
  let s = 0;
  const l = label.toLowerCase();
  for (const w of q) {
    const i = hay.indexOf(w);
    if (i < 0) return 0;
    s += l.startsWith(w) ? 6 : l.includes(` ${w}`) ? 4 : l.includes(w) ? 3 : 1;
  }
  return s;
}

export interface CommandSearchHandle {
  focus(): void;
}

/** `iconOnly`: a narrow strip shows a search button that opens the field over the strip's end. */
export const CommandSearch = forwardRef<CommandSearchHandle, { compact?: boolean; iconOnly?: boolean }>(function CommandSearch({ compact, iconOnly }, ref) {
  const editor = useEditor();
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const focusField = () => {
    setExpanded(true);
    requestAnimationFrame(() => input.current?.focus());
  };
  useImperativeHandle(ref, () => ({ focus: focusField }), []);
  const entries = useMemo(() => searchEntries(editor.registry.ribbon?.allTabs ?? []), [editor]);
  const hits = useMemo<Hit[]>(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const seen = new Set<string>();
    const out: Hit[] = [];
    for (const e of entries) {
      const sc = score(words, `${e.label} ${e.path} ${e.cmd}`.toLowerCase(), e.label);
      const key = `${e.cmd}|${JSON.stringify(e.params ?? null)}`;
      if (sc && !seen.has(key)) {
        seen.add(key);
        out.push({ ...e, icon: iconFor(e.cmd), shortcut: e.params === undefined ? editor.info(e.cmd)?.shortcut : undefined, score: sc + 1 });
      }
    }
    for (const c of editor.commandList) {
      if (HIDDEN_PREFIXES.some((p) => c.id.startsWith(p)) || !c.location) continue;
      const key = `${c.id}|null`;
      if (seen.has(key)) continue;
      const sc = score(words, `${c.label} ${c.location} ${c.id}`.toLowerCase(), c.label);
      if (sc) {
        seen.add(key);
        out.push({ label: c.label, path: c.location, cmd: c.id, shortcut: c.shortcut, icon: iconFor(c.id), score: sc });
      }
    }
    return out.sort((a, b) => b.score - a.score || a.label.length - b.label.length).slice(0, 12);
  }, [q, entries, editor]);

  const run = (h: Hit | undefined) => {
    if (!h) return;
    setQ("");
    setOpen(false);
    setExpanded(false);
    void runCommand(editor, h.cmd, h.params);
  };
  const shortcutHint = isMac ? "⌃⌥Q" : "Alt+Q";
  if (iconOnly && !expanded) {
    return (
      <button
        type="button"
        className="kr-strip-btn kr-search-button"
        aria-label={`Search commands (${shortcutHint})`}
        data-kt="Search"
        data-keytip="Q"
        onMouseDown={(e) => e.preventDefault()}
        {...tipProps({ title: "Search commands", shortcut: shortcutHint })}
        onClick={focusField}
      >
        <Icon name="search" size={15} />
      </button>
    );
  }
  return (
    <div ref={box} className={`kr-search${compact ? " is-compact" : ""}${iconOnly ? " is-floating" : ""}${open && q ? " is-open" : ""}`}>
      <Icon name="search" size={14} />
      <input
        ref={input}
        value={q}
        placeholder={compact ? "Search" : "Search commands"}
        aria-label="Search commands"
        title={`Search commands (${shortcutHint})`}
        role="combobox"
        aria-expanded={open && hits.length > 0}
        data-kt="Search"
        data-keytip="Q"
        spellCheck={false}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setQ(e.currentTarget.value);
          setActive(0);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((a) => Math.min(hits.length - 1, a + 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(0, a - 1));
          } else if (e.key === "Enter") {
            e.preventDefault();
            run(hits[active]);
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            setQ("");
            setOpen(false);
            setExpanded(false);
            editor.focus();
          }
        }}
        onBlur={() =>
          window.setTimeout(() => {
            setOpen(false);
            if (!input.current?.value) setExpanded(false);
          }, 120)
        }
      />
      {open && q && (
        <Popover anchor={box.current} onClose={() => setOpen(false)} keepFocus className="kr-menu-popover kr-search-results" label="Commands">
          <div className="kr-menu" role="listbox">
            {hits.map((h, i) => (
              <button
                key={`${h.cmd}${i}`}
                type="button"
                role="option"
                aria-selected={i === active}
                className={`kr-menu-row kr-search-row${i === active ? " is-active" : ""}`}
                onMouseEnter={() => setActive(i)}
                onClick={() => run(h)}
              >
                <span className="kr-search-icon">{h.icon ? <Icon name={h.icon} size={16} /> : null}</span>
                <span className="kr-search-text">
                  <span className="kr-menu-label">{h.label}</span>
                  <span className="kr-search-path">{h.path}</span>
                </span>
                {h.shortcut ? <span className="kr-menu-shortcut">{formatShortcut(h.shortcut)}</span> : null}
              </button>
            ))}
            {!hits.length && <div className="kr-menu-loading">No commands match “{q}”</div>}
          </div>
        </Popover>
      )}
    </div>
  );
});
