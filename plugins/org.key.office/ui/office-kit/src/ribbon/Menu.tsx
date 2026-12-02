// Menus drawn from a MenuSpec: command rows (with check marks, icons, samples, shortcuts and
// live preview on hover), headings, separators, submenus, galleries and components. Arrow keys
// move between rows, → opens a submenu, ← and Escape go back.
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Icon } from "../icons";
import { useEditor, useEditorState, type EditorController, type EditorSnapshot } from "../state/editor";
import { GalleryGrid } from "./galleries";
import type { CommandItem, MenuItem, MenuSpec, SubmenuItem } from "./model";
import { Popover, type Placement } from "./popover";
import { formatShortcut, labelOf, runCommand } from "./util";

/** Resolves a spec (static, built from state, or loaded) to rows. */
export function useMenuItems(spec: MenuSpec): MenuItem[] | null {
  const editor = useEditor();
  const [items, setItems] = useState<MenuItem[] | null>(Array.isArray(spec) ? spec : null);
  useEffect(() => {
    if (Array.isArray(spec)) {
      setItems(spec);
      return;
    }
    let live = true;
    Promise.resolve(spec(editor.state, editor)).then(
      (rows) => live && setItems(rows),
      () => live && setItems([]),
    );
    return () => {
      live = false;
    };
  }, [spec, editor]);
  return items;
}

function visible(item: MenuItem, s: EditorSnapshot, editor: EditorController): boolean {
  if ("when" in item && item.when) return item.when(s, editor);
  return true;
}

export function rowsOf(popover: HTMLElement | null): HTMLElement[] {
  if (!popover) return [];
  return [...popover.querySelectorAll<HTMLElement>(":scope > .kr-menu > [data-row]:not([aria-disabled='true'])")];
}

export function menuKeys(e: KeyboardEvent<HTMLDivElement>, onBack?: () => void) {
  const pop = e.currentTarget;
  const rows = rowsOf(pop);
  const i = rows.indexOf(document.activeElement as HTMLElement);
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    if (!rows.length) return;
    const next = e.key === "ArrowDown" ? (i + 1) % rows.length : (i - 1 + rows.length) % rows.length;
    rows[next].focus();
  } else if (e.key === "Home" || e.key === "End") {
    e.preventDefault();
    rows[e.key === "Home" ? 0 : rows.length - 1]?.focus();
  } else if (e.key === "ArrowRight" && i >= 0 && rows[i].dataset.submenu) {
    e.preventDefault();
    rows[i].click();
  } else if (e.key === "ArrowLeft" && onBack) {
    e.preventDefault();
    onBack();
  } else if ((e.key === "Enter" || e.key === " ") && i >= 0) {
    e.preventDefault();
    rows[i].click();
  }
}

export function MenuRows({ spec, close }: { spec: MenuSpec; close: () => void }) {
  const editor = useEditor();
  const items = useMenuItems(spec);
  const s = useEditorState((st) => st);
  if (!items) return <div className="kr-menu"><div className="kr-menu-loading">Loading…</div></div>;
  const shown = items.filter((m) => visible(m, s, editor));
  // Separators never lead, trail or double up.
  const rows = shown.filter((m, i) => m.kind !== "separator" || (i > 0 && i < shown.length - 1 && shown[i - 1].kind !== "separator"));
  // Rows without an icon line up with those that have one.
  const iconSlot = rows.some((m) => (!m.kind || m.kind === "command" || m.kind === "submenu") && !!(m as { icon?: string }).icon);
  return (
    <div className="kr-menu" role="menu">
      {rows.map((m, i) => {
        switch (m.kind) {
          case "separator":
            return <div key={i} className="kr-menu-sep" role="separator" />;
          case "heading":
            return <div key={i} className="kr-menu-heading">{m.label}</div>;
          case "submenu":
            return <SubmenuRow key={i} item={m} close={close} iconSlot={iconSlot} />;
          case "gallery":
            return <GalleryGrid key={i} kind={m.gallery} close={close} />;
          case "component": {
            const C = m.component;
            return <C key={i} editor={editor} close={close} />;
          }
          default:
            return <CommandRow key={i} item={m} close={close} iconSlot={iconSlot} />;
        }
      })}
    </div>
  );
}

function CommandRow({ item, close, iconSlot }: { item: CommandItem; close: () => void; iconSlot?: boolean }) {
  const editor = useEditor();
  const s = useEditorState((st) => st);
  const state = editor.command(item.about ?? item.cmd);
  const enabled = item.enabled ? item.enabled(s, editor) : item.action ? true : state.enabled;
  const checked = item.checked ? item.checked(s, editor) : undefined;
  const info = editor.info(item.about ?? item.cmd);
  const label = labelOf(editor, item.about ?? item.cmd, item.label);
  const shortcut = formatShortcut(item.shortcut ?? (item.params === undefined ? info?.shortcut : undefined));
  const Sample = item.sample;
  const previewing = useRef(false);
  const endPreview = () => {
    if (previewing.current) {
      previewing.current = false;
      void editor.preview(null).catch(() => {});
    }
  };
  useEffect(() => endPreview, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <button
      type="button"
      data-row
      role={checked === undefined ? "menuitem" : "menuitemcheckbox"}
      aria-checked={checked === undefined ? undefined : !!checked}
      aria-disabled={!enabled}
      className="kr-menu-row"
      title={!enabled && state.reason ? state.reason : item.tip}
      onMouseEnter={(e) => {
        e.currentTarget.focus({ preventScroll: true });
        if (item.preview && enabled) {
          previewing.current = true;
          void editor.preview(item.cmd, item.params).catch(() => {});
        }
      }}
      onMouseLeave={endPreview}
      onClick={() => {
        if (!enabled) return;
        previewing.current = false;
        close();
        if (item.action) item.action(editor);
        else void runCommand(editor, item.cmd, item.params);
      }}
    >
      <span className="kr-menu-check">{checked ? <Icon name="check" size={12} /> : null}</span>
      {item.icon ? <Icon name={item.icon} size={16} /> : iconSlot && !Sample ? <span className="kr-menu-icon-slot" /> : null}
      {Sample ? <span className="kr-menu-sample"><Sample /></span> : null}
      {label && !(Sample && !item.label) ? <span className="kr-menu-label">{label}</span> : null}
      {shortcut ? <span className="kr-menu-shortcut">{shortcut}</span> : null}
    </button>
  );
}

function SubmenuRow({ item, close, iconSlot }: { item: SubmenuItem; close: () => void; iconSlot?: boolean }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <>
      <button
        ref={ref}
        type="button"
        data-row
        data-submenu="1"
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={open}
        className={`kr-menu-row${open ? " is-open" : ""}`}
        onMouseEnter={(e) => {
          e.currentTarget.focus({ preventScroll: true });
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => setOpen(true), 160);
        }}
        onMouseLeave={() => window.clearTimeout(timer.current)}
        onClick={() => setOpen(true)}
      >
        <span className="kr-menu-check" />
        {item.icon ? <Icon name={item.icon} size={16} /> : iconSlot ? <span className="kr-menu-icon-slot" /> : null}
        <span className="kr-menu-label">{item.label}</span>
        <Icon name="chevronRight" size={12} className="kr-menu-chevron" />
      </button>
      {open && (
        <MenuPopover
          anchor={ref.current}
          placement="right"
          spec={item.items}
          onClose={() => {
            setOpen(false);
            ref.current?.focus({ preventScroll: true });
          }}
          onDone={close}
          inside={() => [ref.current]}
          submenu
        />
      )}
    </>
  );
}

/** A menu in its own popover. `onDone` closes the whole menu chain after a pick. */
export function MenuPopover(props: {
  anchor: HTMLElement | { x: number; y: number } | null;
  placement?: Placement;
  spec: MenuSpec;
  onClose: () => void;
  onDone?: () => void;
  inside?: () => (Element | null)[];
  submenu?: boolean;
  label?: string;
  className?: string;
  header?: React.ReactNode;
}) {
  const done = props.onDone ?? props.onClose;
  return (
    <Popover
      anchor={props.anchor}
      placement={props.placement}
      onClose={props.onClose}
      inside={props.inside}
      label={props.label}
      className={`kr-menu-popover${props.className ? ` ${props.className}` : ""}`}
      onKeyDown={(e) => menuKeys(e, props.submenu ? props.onClose : undefined)}
    >
      {props.header}
      <MenuRows
        spec={props.spec}
        close={() => {
          props.onClose();
          if (done !== props.onClose) done();
        }}
      />
    </Popover>
  );
}
