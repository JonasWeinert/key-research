// The compact strip: one slim row in place of the tab strip and the groups. A section selector
// (the tab's icon and name, or one of a tab's own sections) leads; the section's most important
// controls follow, as many as the width holds (the least important leave first); "More" drops
// down every group of the section as a palette, and the toggle at the strip's end opens the
// full ribbon on the same tab. The row never changes height, and what it shows changes only
// with the width, the section or the selection's context, so typing never moves it.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../icons";
import { useEditor, useEditorState } from "../state/editor";
import { fitItems, resolveSection, type CompactItem, type CompactSection } from "./sections";
import { ControlView } from "./controls";
import { BuiltInGroup, ContributedGroup, slotsFor } from "./groups";
import { menuKeys } from "./Menu";
import type { Control } from "./model";
import { Popover } from "./popover";
import { hideTip, tipProps } from "./tooltip";
import { isMac } from "./util";

export const TOGGLE_SHORTCUT = isMac ? "⌘F1" : "Ctrl+F1";

/** A control as the strip draws it: icon-only (or icon and label), never the large size. */
function stripControl(c: Control, label: boolean): Control {
  if (c.type === "button" || c.type === "split" || c.type === "menu" || c.type === "color") return { ...c, size: label ? "small" : "icon" };
  return c;
}

function GroupDropdown({ item, tab }: { item: Extract<CompactItem, { kind: "group" }>; tab: CompactSection["tab"] }) {
  const editor = useEditor();
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const slot = useMemo(() => slotsFor(tab, editor.registry).find((s) => s.g.id === item.id), [tab, editor, item.id]);
  // A group shown only sometimes (Word Citations, in documents that have them).
  const shown = useEditorState((st) => !slot || slot.kind !== "built" || !slot.g.when || slot.g.when(st, editor));
  if (!slot || !shown) return null;
  return (
    <>
      <button
        ref={ref}
        type="button"
        className={`kr-btn is-small kr-compact-group${open ? " is-open" : ""}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-kt={item.title}
        data-group-ref={item.id}
        onMouseDown={(e) => e.preventDefault()}
        {...tipProps({ title: item.title, body: "Show this group’s commands." })}
        onClick={() => {
          hideTip();
          setOpen((o) => !o);
        }}
      >
        <Icon name={item.icon} size={16} />
        <span className="kr-btn-label">{item.title}</span>
        <Icon name="chevronDown" size={9} className="kr-caret" />
      </button>
      {open && (
        <Popover anchor={ref.current} onClose={() => setOpen(false)} className="kr-group-popover kr-compact-popover" label={item.title}>
          {slot.kind === "built" ? <BuiltInGroup g={slot.g} level={0} /> : <ContributedGroup g={slot.g} level={0} />}
        </Popover>
      )}
    </>
  );
}

function ItemView({ item, section }: { item: CompactItem; section: CompactSection }) {
  if (item.kind === "separator") return <span className="kr-compact-sep" role="separator" aria-orientation="vertical" />;
  if (item.kind === "group") return <GroupDropdown item={item} tab={section.tab} />;
  const compact = item.control.type === "font" || item.control.type === "custom";
  return <ControlView c={stripControl(item.control, item.label)} compact={compact} />;
}

/** Every group of the section, full size, wrapped into a palette. */
function MorePalette({ section, anchor, onClose, onExpand }: { section: CompactSection; anchor: HTMLElement | null; onClose(): void; onExpand(): void }) {
  const editor = useEditor();
  const slots = useMemo(() => slotsFor(section.tab, editor.registry).filter((s) => !section.groups || section.groups.includes(s.g.id) || s.kind === "contributed"), [section, editor]);
  return (
    <Popover anchor={anchor} onClose={onClose} className="kr-palette-popover" label={`${section.label} commands`}>
      <div className="kr-palette-head">
        <span className="kr-palette-title">
          <Icon name={section.icon} size={14} />
          {section.label}
        </span>
        <button
          type="button"
          className="kr-palette-expand"
          data-kt="Show Full Ribbon"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            onClose();
            onExpand();
          }}
        >
          Show Full Ribbon<span className="kr-palette-shortcut">{TOGGLE_SHORTCUT}</span>
        </button>
      </div>
      <div className="kr-palette">
        {slots.map((s) => (
          <div key={`${s.kind}-${s.g.id}`} className="kr-palette-group">
            {s.kind === "built" ? <BuiltInGroup g={s.g} level={0} /> : <ContributedGroup g={s.g} level={0} />}
          </div>
        ))}
      </div>
    </Popover>
  );
}

/** The section menu: every shown section, the selection's own after a heading. Rows carry the
 *  sections' keytips (the ribbon opens it for the first keytip level in compact mode). */
export function SectionMenu({ sections, current, anchor, onPick, onClose, onExpand }: {
  sections: CompactSection[];
  current: CompactSection;
  anchor: HTMLElement | null;
  onPick(s: CompactSection): void;
  onClose(): void;
  onExpand(): void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const plain = sections.filter((s) => !s.contextual);
  const ctx = sections.filter((s) => s.contextual);
  useEffect(() => {
    const row = box.current?.querySelector<HTMLElement>("[aria-checked=true]") ?? box.current?.querySelector<HTMLElement>("[data-row]");
    row?.focus({ preventScroll: true });
  }, []);
  const row = (s: CompactSection) => (
    <button
      key={s.key}
      type="button"
      data-row
      role="menuitemradio"
      aria-checked={s === current}
      className={`kr-menu-row kr-section-row${s.contextual ? " is-contextual" : ""}${s === current ? " is-current" : ""}`}
      data-tab-keytip={s.keytip}
      data-keytip-end
      onMouseEnter={(e) => e.currentTarget.focus({ preventScroll: true })}
      onClick={() => {
        onClose();
        onPick(s);
      }}
    >
      <span className="kr-menu-check">{s === current ? <Icon name="check" size={12} /> : null}</span>
      <Icon name={s.icon} size={16} />
      <span className="kr-menu-label">{s.label}</span>
    </button>
  );
  return (
    <Popover anchor={anchor} onClose={onClose} className="kr-menu-popover kr-section-menu" label="Sections" onKeyDown={(e) => menuKeys(e)}>
      <div ref={box} className="kr-menu" role="menu" aria-label="Sections">
        {plain.map(row)}
        {ctx.length > 0 && <div className="kr-menu-sep" role="separator" />}
        {ctx.length > 0 && <div className="kr-menu-heading">For the Selection</div>}
        {ctx.map(row)}
        <div className="kr-menu-sep" role="separator" />
        <button
          type="button"
          data-row
          role="menuitem"
          className="kr-menu-row"
          onMouseEnter={(e) => e.currentTarget.focus({ preventScroll: true })}
          onClick={() => {
            onClose();
            onExpand();
          }}
        >
          <span className="kr-menu-check" />
          <Icon name="ribbonExpand" size={16} />
          <span className="kr-menu-label">Show Full Ribbon</span>
          <span className="kr-menu-shortcut">{TOGGLE_SHORTCUT}</span>
        </button>
      </div>
    </Popover>
  );
}

const GAP = 2;

/** The section selector, the section's controls that fit, and "More". */
export function CompactStrip({ sections, current, version, menuOpen, setMenuOpen, onPick, onExpand, inert, keytipScope }: {
  sections: CompactSection[];
  current: CompactSection;
  version: number;
  menuOpen: boolean;
  setMenuOpen(open: boolean): void;
  onPick(s: CompactSection): void;
  onExpand(): void;
  /** Leaving (the full ribbon is opening): neither focusable nor clickable. */
  inert: boolean;
  keytipScope: boolean;
}) {
  const editor = useEditor();
  const selector = useRef<HTMLButtonElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const contributed = useMemo(() => editor.registry.ribbonGroupsFor(current.tab.name), [editor, current.tab.name]);
  const items = useMemo(() => resolveSection(current, contributed), [current, contributed]);
  // Widths are measured once per section (every entry drawn), then only the room is compared.
  const widths = useRef<number[]>([]);
  const [shown, setShown] = useState<boolean[] | null>(null);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const fit = () => {
    const el = box.current;
    if (!el || widths.current.length !== items.length) return;
    const more = moreRef.current?.getBoundingClientRect().width ?? 28;
    const s = items.findIndex((x) => x.kind === "separator");
    // Entries that draw nothing (a control or group not shown in this state) are left out, so
    // their separators don't double up.
    const drawn = items.map((x, i) => x.kind === "separator" || widths.current[i] > GAP + 0.5);
    const keep = items.filter((_, i) => drawn[i]);
    const fitted = fitItems(keep, widths.current.filter((_, i) => drawn[i]), el.clientWidth - more - GAP * 2, s >= 0 ? widths.current[s] : 11);
    let k = 0;
    const next = items.map((_, i) => (drawn[i] ? fitted[k++] : false));
    setShown((prev) => (prev && prev.length === next.length && prev.every((v, i) => v === next[i]) ? prev : next));
  };
  useLayoutEffect(() => {
    widths.current = [];
    setShown(null);
  }, [items, version]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || shown) return;
    widths.current = [...el.querySelectorAll<HTMLElement>(":scope > [data-ci]")].map((x) => x.getBoundingClientRect().width + GAP);
    fit();
  });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let w = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (Math.abs(el.clientWidth - w) > 1) fit();
      w = el.clientWidth;
    });
    ro.observe(el);
    // An entry that grows once drawn (a state arriving, a longer label): measure it again.
    const each = new ResizeObserver((entries) => {
      let changed = false;
      for (const e of entries) {
        const i = Number((e.target as HTMLElement).dataset.ci);
        const width = (e.target as HTMLElement).getBoundingClientRect().width;
        if (!width || !shownRef.current?.[i]) continue;
        if (Math.abs(width + GAP - (widths.current[i] ?? 0)) > 1) {
          widths.current[i] = width + GAP;
          changed = true;
        }
      }
      if (changed) fit();
    });
    for (const c of el.querySelectorAll(":scope > [data-ci]")) each.observe(c);
    return () => {
      ro.disconnect();
      each.disconnect();
    };
  }, [items]); // eslint-disable-line react-hooks/exhaustive-deps

  const hiddenCount = shown ? items.filter((x, i) => x.kind !== "separator" && !shown[i]).length : 0;
  return (
    <div
      className="kr-compact"
      role="toolbar"
      aria-label={`${current.label} commands`}
      inert={inert}
      aria-hidden={inert || undefined}
      data-keytip-scope={keytipScope || undefined}
    >
      <button
        ref={selector}
        type="button"
        className={`kr-section-btn${current.contextual ? " is-contextual" : ""}${menuOpen ? " is-open" : ""}`}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-label={`Section: ${current.label}`}
        data-kt="Sections"
        data-keytip="ZS"
        onMouseDown={(e) => e.preventDefault()}
        {...tipProps({ title: "Choose a section", body: "Each section shows its most used commands." })}
        onClick={() => {
          hideTip();
          setMenuOpen(!menuOpen);
        }}
      >
        <span key={current.key} className="kr-section-face">
          <Icon name={current.icon} size={16} />
          <span className="kr-section-label">{current.label}</span>
        </span>
        <Icon name="chevronDown" size={9} className="kr-caret" />
      </button>
      <span className="kr-compact-divider" aria-hidden />
      <div ref={box} key={current.key} className={`kr-compact-items${shown ? "" : " is-measuring"}`}>
        {items.map((x, i) => (
          <span key={i} data-ci={i} className={x.kind === "separator" ? "kr-ci kr-ci-sep" : "kr-ci"} hidden={shown ? !shown[i] : false}>
            <ItemView item={x} section={current} />
          </span>
        ))}
        <button
          ref={moreRef}
          type="button"
          className={`kr-btn is-icon kr-compact-more${moreOpen ? " is-open" : ""}${hiddenCount ? " has-hidden" : ""}`}
          aria-haspopup="dialog"
          aria-expanded={moreOpen}
          aria-label={`More ${current.label} commands`}
          data-kt="More"
          data-keytip="ZM"
          onMouseDown={(e) => e.preventDefault()}
          {...tipProps({ title: `All ${current.label} commands`, body: hiddenCount ? `${hiddenCount} more don’t fit here.` : undefined })}
          onClick={() => {
            hideTip();
            setMoreOpen((o) => !o);
          }}
        >
          <Icon name="more" size={16} />
        </button>
      </div>
      {menuOpen && <SectionMenu sections={sections} current={current} anchor={selector.current} onPick={onPick} onClose={() => setMenuOpen(false)} onExpand={onExpand} />}
      {moreOpen && <MorePalette section={current} anchor={moreRef.current} onClose={() => setMoreOpen(false)} onExpand={onExpand} />}
    </div>
  );
}
