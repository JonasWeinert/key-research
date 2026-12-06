// A search box over the window for Open Quickly (⌘P), Commands (⌘K), Send to… (⌘⇧S)
// and adding to a canvas: the shared search in its sections, with commands on top. The search is
// org.key.search's (`org.key.search.palette`): while it is off the palette lists commands only.
import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { GlobalDialog } from "./GlobalDrawer";
import { Icon, type IconName } from "./icons";
import type { Invoke } from "./library-api";
import type { Found, SearchOptions } from "../../../../../../plugins/org.key.search/ui/unified-search";
import type { FindState } from "../../../../../../plugins/org.key.search/ui/global-search";
import type { PaletteSearch, PaletteSearchArgs } from "../../../../../../plugins/org.key.search/ui/palette-search";
import { SEARCH_OFF, useSearchPalette } from "./contributions/search";
import { provideSeam, SHELL_PALETTE, type ShellPalette } from "./contributions/seams";
import { commandScore } from "./fuzzy";
import { ContextMenu } from "./context-menu";
import { Button } from "@key/design-system";
import { commandPin, type BarName } from "../shared/bars";
import { isPinned, setPinned } from "./contributions/quick-actions";
// Its command rows are found rows (.kx-found-*), drawn whether Search is on or off.
import "./search-sections.css";
import "./palette.css";

// A canvas adds items with it (`org.key.shell.palette`), never importing this module.
provideSeam<ShellPalette>("org.key.shell", SHELL_PALETTE, { Palette });

export interface Command {
  id: string;
  label: string;
  icon: IconName;
  shortcut?: string;
  keywords?: string;
  run: () => void;
}

export interface PaletteProps {
  invoke: Invoke;
  workspaceId: string;
  label: string;
  placeholder: string;
  options?: SearchOptions;
  commands?: Command[];
  /** Return true to keep the palette open (to pick more). */
  onPick: (found: Found, how: { alt: boolean; meta: boolean; shift: boolean }) => boolean | void;
  onClose: () => void;
  /** Under the results: hints, or a choice like Link · Embed · Cite. */
  footer?: ReactNode;
  initialQuery?: string;
  /** Search everything, with kind chips, starting from these kinds and filters. */
  find?: Omit<FindState, "text">;
  /** Opens the search as a tab (⌘↩). */
  onExpand?: (state: FindState) => void;
}

/** While Search is off: no results, only the commands. */
function useNoSearch(): PaletteSearch {
  return { visible: [], keys: () => false, chips: null, list: ({ empty }) => (empty === null ? null : <div className="kx-found-empty">{empty}</div>) };
}

export default function Palette(props: PaletteProps) {
  const search = useSearchPalette();
  // The search's hooks are the plugin's: the body is drawn again when it comes or goes.
  return <PaletteBody key={search ? "search" : "commands"} {...props} useSearch={search?.usePaletteSearch ?? useNoSearch} />;
}

function PaletteBody({ invoke, workspaceId, label, placeholder, options, commands = [], onPick, onClose, footer, initialQuery = "", find, onExpand, useSearch }: PaletteProps & { useSearch: (args: PaletteSearchArgs) => PaletteSearch }) {
  const searching = useSearch !== useNoSearch;
  const [query, setQuery] = useState(initialQuery);
  const [active, setActive] = useState(0);
  const [narrowed, setNarrowed] = useState(find);
  const findState: FindState | undefined = narrowed && { ...narrowed, text: query };
  const search = useSearch({ invoke, workspaceId, query, options, narrowed, onNarrowed: setNarrowed });
  const expand = searching && onExpand && findState && (() => {
    onClose();
    onExpand(findState);
  });
  const list = useRef<HTMLDivElement>(null);
  // X1: the field is a combobox over one listbox (commands, then the search's sections); the
  // row in front is its active descendant, so focus stays in the field.
  const listId = useId();
  const optionId = (index: number) => `${listId}-o${index}`;
  const q = query.trim();
  const shownCommands = (q ? commands.map((c) => [c, commandScore(q, c)] as const).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]).map(([c]) => c) : commands).slice(0, q ? 6 : 12);
  const visible = search.visible;
  const total = shownCommands.length + visible.length;
  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    list.current?.querySelector(`[data-palette-index="${active}"], .kx-found-row[data-index="${active - shownCommands.length}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, shownCommands.length]);
  // S12: a command row's menu pins it to the sidebar or the bottom bar (right-click, or
  // Shift-F10 and the menu key on the selected row).
  const [pinMenu, setPinMenu] = useState<{ x: number; y: number; command: Command }>();
  const openPinMenu = (index: number) => {
    const command = shownCommands[index];
    const row = list.current?.querySelector<HTMLElement>(`[data-palette-index="${index}"]`);
    if (!command || !row) return false;
    const r = row.getBoundingClientRect();
    setPinMenu({ x: r.left + 24, y: r.bottom, command });
    return true;
  };
  const pick = (index: number, how: { alt: boolean; meta: boolean; shift: boolean }) => {
    if (index < shownCommands.length) {
      onClose();
      shownCommands[index].run();
      return;
    }
    const entry = visible[index - shownCommands.length];
    if (entry && !onPick(entry, how)) onClose();
  };
  return (
    <GlobalDialog label={label} onClose={onClose}>
      <div className="kx-palette" data-no-preview>
        <div className="kx-palette-field">
          <Icon name="search" size={15} />
          <input
            autoFocus
            value={query}
            placeholder={placeholder}
            aria-label={placeholder}
            role="combobox"
            aria-expanded={total > 0}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={total > 0 && active < total ? optionId(active) : undefined}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") return pinMenu ? setPinMenu(undefined) : onClose();
              if ((e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) && openPinMenu(active)) return e.preventDefault();
              if (e.key === "Enter" && e.metaKey && expand) {
                e.preventDefault();
                return expand();
              }
              if (e.key === "Enter") {
                e.preventDefault();
                return pick(active, { alt: e.altKey, meta: e.metaKey, shift: e.shiftKey });
              }
              // Commands first, then the search entries.
              const inFound = active - shownCommands.length;
              if ((e.key === "ArrowDown" || e.key === "ArrowUp") && total) {
                e.preventDefault();
                setActive((i) => (e.key === "ArrowDown" ? (i + 1) % total : (i - 1 + total) % total));
                return;
              }
              if (inFound >= 0 && search.keys(e, inFound, (i) => setActive(i + shownCommands.length))) e.preventDefault();
            }}
          />
        </div>
        {narrowed && searching && (
          <div className="kx-palette-chips">
            {search.chips}
            {expand && (
              <button type="button" className="kx-palette-expand" title="Open this search in its own tab (⌘↩)" onMouseDown={(e) => e.preventDefault()} onClick={expand}>
                <Icon name="detach" size={12} /> Open in tab
              </button>
            )}
          </div>
        )}
        <div className="kx-palette-list" ref={list} id={listId} role="listbox" aria-label={label}>
          {shownCommands.length > 0 && (
            <section className="kx-palette-commands" role="group" aria-label="Commands">
              <div className="kx-palette-heading" aria-hidden="true">Commands</div>
              {shownCommands.map((command, i) => (
                <button
                  key={command.id}
                  type="button"
                  className="kx-found-row"
                  data-palette-index={i}
                  role="option"
                  id={optionId(i)}
                  tabIndex={-1}
                  aria-selected={i === active}
                  onMouseMove={() => i !== active && setActive(i)}
                  onClick={() => pick(i, { alt: false, meta: false, shift: false })}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setActive(i);
                    setPinMenu({ x: e.clientX, y: e.clientY, command });
                  }}
                >
                  <Icon name={command.icon} size={15} className="kx-found-icon" />
                  <span className="kx-found-text">
                    <span className="kx-found-title">{command.label}</span>
                  </span>
                  {command.shortcut && <kbd className="kx-palette-kbd">{command.shortcut}</kbd>}
                </button>
              ))}
            </section>
          )}
          {search.list({
            active: active - shownCommands.length,
            onActive: (i) => setActive(i + shownCommands.length),
            optionId: (i) => optionId(i + shownCommands.length),
            onPick: (entry, e) => {
              if (!onPick(entry, { alt: e.altKey, meta: e.metaKey, shift: e.shiftKey })) onClose();
            },
            empty: shownCommands.length ? null : !searching ? (q ? `No command matches “${q}”` : SEARCH_OFF) : q ? `Nothing matches “${q}”` : "Type to search notes, sources, highlights, canvases and pages",
          })}
        </div>
        {pinMenu && (
          <ContextMenu x={pinMenu.x} y={pinMenu.y} label={`${pinMenu.command.label} menu`} onClose={() => setPinMenu(undefined)}>
            {(close) =>
              (["sidebar", "bottomBar"] as BarName[]).map((bar) => {
                const target = commandPin(pinMenu.command.id);
                const pinned = isPinned(bar, target, workspaceId);
                const where = bar === "sidebar" ? "Sidebar" : "Bottom Bar";
                return (
                  <Button
                    key={bar}
                    role="menuitem"
                    onClick={() => {
                      close();
                      void setPinned(bar, target, !pinned, workspaceId).catch(() => {});
                    }}
                  >
                    <Icon name="pin" size={13} />
                    {pinned ? `Unpin from ${where}` : `Pin to ${where}`}
                  </Button>
                );
              })
            }
          </ContextMenu>
        )}
        <footer className="kx-palette-foot">
          {footer ??
            // Hints with a separator between them (never after the last), spaced evenly.
            ([["↩", "open"], ["⌥↩", "beside"], ["⌥←", "collapse section"], ...(expand ? [["⌘↩", "open as tab"]] : [])] as const).map(([keys, label], i) => (
              <Fragment key={keys}>
                {i > 0 && <span className="kx-palette-sep" aria-hidden="true">·</span>}
                <span className="kx-palette-hint">
                  <kbd>{keys}</kbd> {label}
                </span>
              </Fragment>
            ))}
        </footer>
      </div>
    </GlobalDialog>
  );
}
