// "Tell me" / command search in the tab strip: every engine command (label, location, id) and
// every labelled ribbon control and menu row (with its parameters: "Landscape", "Heading 1",
// "Two Columns"), ranked by how well the words match. ↑/↓ choose, ↩ runs, ⎋ goes back to the
// document. ⌃⌥Q (Alt+Q elsewhere) or `ui.commandSearch` focuses it.
import { forwardRef, useImperativeHandle, useMemo, useRef, useState } from "react";
import { Icon, iconFor, type IconName } from "../icons";
import { useEditor } from "../state/editor";
import { Popover } from "./popover";
import { searchEntries, ALL_TABS } from "./tabs";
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

export const CommandSearch = forwardRef<CommandSearchHandle, { compact?: boolean }>(function CommandSearch({ compact }, ref) {
  const editor = useEditor();
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  useImperativeHandle(ref, () => ({ focus: () => input.current?.focus() }), []);
  const entries = useMemo(() => searchEntries(ALL_TABS), []);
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
    void runCommand(editor, h.cmd, h.params);
  };
  const shortcutHint = isMac ? "⌃⌥Q" : "Alt+Q";
  return (
    <div ref={box} className={`kd-search${compact ? " is-compact" : ""}${open && q ? " is-open" : ""}`}>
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
            editor.focus();
          }
        }}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
      />
      {open && q && (
        <Popover anchor={box.current} onClose={() => setOpen(false)} keepFocus className="kd-menu-popover kd-search-results" label="Commands">
          <div className="kd-menu" role="listbox">
            {hits.map((h, i) => (
              <button
                key={`${h.cmd}${i}`}
                type="button"
                role="option"
                aria-selected={i === active}
                className={`kd-menu-row kd-search-row${i === active ? " is-active" : ""}`}
                onMouseEnter={() => setActive(i)}
                onClick={() => run(h)}
              >
                <span className="kd-search-icon">{h.icon ? <Icon name={h.icon} size={16} /> : null}</span>
                <span className="kd-search-text">
                  <span className="kd-menu-label">{h.label}</span>
                  <span className="kd-search-path">{h.path}</span>
                </span>
                {h.shortcut ? <span className="kd-menu-shortcut">{formatShortcut(h.shortcut)}</span> : null}
              </button>
            ))}
            {!hits.length && <div className="kd-menu-loading">No commands match “{q}”</div>}
          </div>
        </Popover>
      )}
    </div>
  );
});
