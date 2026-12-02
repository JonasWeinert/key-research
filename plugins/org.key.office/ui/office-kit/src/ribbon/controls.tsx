// The ribbon's controls: buttons (large, small, icon), toggles, split and menu buttons, colour
// buttons, galleries, the font and size boxes, number fields and check boxes. Every control
// reads its enabled/checked state from the editor and runs its command through it. Presses
// keep the keyboard in the document (mousedown is not allowed to take focus).
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Icon, iconFor, type IconName } from "../icons";
import { useEditor, useEditorState, type EditorController, type EditorSnapshot } from "../state/editor";
import { ColorPalette, THEMES, displayColor } from "./colors";
import { RibbonGallery } from "./galleries";
import { MenuPopover } from "./Menu";
import type { ButtonControl, ButtonSize, CheckControl, ColorControl, ComboControl, Control, MenuControl, NumberControl, SplitControl } from "./model";
import { Popover } from "./popover";
import { hideTip, tipProps, type Tip } from "./tooltip";
import { formatLength, formatShortcut, labelOf, parseLength, remember, remembered, runCommand } from "./util";

const keep = (e: React.MouseEvent) => e.preventDefault();

/** Compact groups show large buttons small and small buttons as icons. */
function sizeFor(size: ButtonSize | undefined, compact: boolean, fallback: ButtonSize): ButtonSize {
  const s = size ?? fallback;
  if (!compact) return s;
  return s === "large" ? "small" : "icon";
}

function useCommandState(c: { cmd?: string; about?: string; enabled?: (s: EditorSnapshot, e: EditorController) => boolean }) {
  const editor = useEditor();
  return useEditorState((s) => {
    const id = c.about ?? c.cmd;
    const st = id ? s.commands[id] : undefined;
    const enabled = c.enabled ? c.enabled(s, editor) : (st?.enabled ?? true);
    return `${enabled ? 1 : 0}|${st?.checked ? 1 : 0}|${st?.reason ?? ""}`;
  });
}

function tipFor(editor: EditorController, cmd: string | undefined, label: string, body?: string, params?: unknown): Tip {
  const info = cmd ? editor.info(cmd) : undefined;
  const st = cmd ? editor.command(cmd) : undefined;
  return {
    title: label.replace(/\n/g, " "),
    shortcut: params === undefined || (params && typeof params === "object" && Object.keys(params).length === 0) ? formatShortcut(info?.shortcut) : undefined,
    body,
    disabled: st && !st.enabled ? (st.reason ?? "Not available here") : undefined,
  };
}

interface FaceProps {
  size: ButtonSize;
  icon: IconName | null;
  label: string;
  caret?: boolean;
  bar?: string | null;
}
function Face({ size, icon, label, caret, bar }: FaceProps) {
  const lines = label.split("\n");
  if (size === "large") {
    return (
      <>
        <span className="kr-btn-icon">{icon ? <Icon name={icon} size={24} bar={bar} /> : null}</span>
        <span className="kr-btn-label">
          {lines.length > 1 ? (
            <>
              <span>{lines[0]}</span>
              <span>
                {lines.slice(1).join(" ")}
                {caret ? <Icon name="chevronDown" size={9} className="kr-caret" /> : null}
              </span>
            </>
          ) : (
            <span>
              {label}
              {caret ? <Icon name="chevronDown" size={9} className="kr-caret" /> : null}
            </span>
          )}
        </span>
      </>
    );
  }
  return (
    <>
      {icon ? <Icon name={icon} size={16} bar={bar} /> : null}
      {size === "small" || !icon ? <span className="kr-btn-label">{label.replace(/\n/g, " ")}</span> : null}
      {caret ? <Icon name="chevronDown" size={9} className="kr-caret" /> : null}
    </>
  );
}

export function CommandButton({ c, compact }: { c: ButtonControl; compact: boolean }) {
  const editor = useEditor();
  const state = useCommandState(c);
  const [enabledFlag, checkedFlag] = state.split("|");
  const extraChecked = useEditorState((s) => (c.checked ? c.checked(s, editor) : undefined));
  const checked = c.checked ? !!extraChecked : c.toggle ? checkedFlag === "1" : false;
  const enabled = enabledFlag === "1";
  const label = labelOf(editor, c.about ?? c.cmd, c.label);
  const size = sizeFor(c.size, compact, "small");
  const icon = c.icon ?? (c.about ? iconFor(c.about) : c.cmd ? iconFor(c.cmd) : null);
  const clicks = useRef<number | undefined>(undefined);
  return (
    <button
      type="button"
      className={`kr-btn is-${size}${checked ? " is-on" : ""}`}
      disabled={!enabled}
      aria-pressed={c.toggle || c.checked ? checked : undefined}
      aria-label={label.replace(/\n/g, " ")}
      data-kt={label.replace(/\n/g, " ")}
      data-keytip={c.keytip}
      data-cmd={c.cmd}
      data-params={c.params === undefined ? undefined : JSON.stringify(c.params)}
      onMouseDown={keep}
      {...tipProps(tipFor(editor, c.about ?? c.cmd, label, c.tip, c.about ? {} : c.params))}
      onClick={() => {
        hideTip();
        if (!c.cmd) return;
        if (c.doubleParams !== undefined) {
          // Wait for a possible second click (Format Painter: double-click keeps it on).
          if (clicks.current) {
            window.clearTimeout(clicks.current);
            clicks.current = undefined;
            void runCommand(editor, c.cmd, c.doubleParams);
            return;
          }
          clicks.current = window.setTimeout(() => {
            clicks.current = undefined;
            void runCommand(editor, c.cmd!, c.params);
          }, 260);
          return;
        }
        void runCommand(editor, c.cmd, c.params);
      }}
    >
      <Face size={size} icon={icon} label={label} />
    </button>
  );
}

export function SplitButton({ c, compact }: { c: SplitControl; compact: boolean }) {
  const editor = useEditor();
  const state = useCommandState(c);
  const [enabledFlag, checkedFlag] = state.split("|");
  const extraChecked = useEditorState((s) => (c.checked ? c.checked(s, editor) : undefined));
  const bar = useEditorState((s) => (c.bar ? c.bar(s, editor) : undefined));
  const checked = c.checked ? !!extraChecked : c.toggle ? checkedFlag === "1" : false;
  const enabled = enabledFlag === "1";
  const label = labelOf(editor, c.about ?? c.cmd, c.label);
  const size = sizeFor(c.size, compact, "icon");
  const icon = c.icon ?? (c.about ? iconFor(c.about) : c.cmd ? iconFor(c.cmd) : null);
  const arrow = useRef<HTMLButtonElement>(null);
  const wrap = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <span ref={wrap} className={`kr-split is-${size}${checked ? " is-on" : ""}${open ? " is-open" : ""}`}>
      <button
        type="button"
        className="kr-split-main"
        disabled={!enabled}
        aria-pressed={c.toggle || c.checked ? checked : undefined}
        aria-label={label.replace(/\n/g, " ")}
        data-kt={label.replace(/\n/g, " ")}
        data-keytip={c.keytip}
        data-cmd={c.cmd}
        data-params={c.params === undefined ? undefined : JSON.stringify(c.params)}
        onMouseDown={keep}
        {...tipProps(tipFor(editor, c.about ?? c.cmd, label, c.tip, c.about ? {} : c.params))}
        onClick={() => c.cmd && void runCommand(editor, c.cmd, c.params)}
      >
        {size === "large" ? <span className="kr-btn-icon"><Icon name={icon ?? "more"} size={24} bar={bar} /></span> : <Face size={size} icon={icon} label={label} bar={bar} />}
      </button>
      <button
        ref={arrow}
        type="button"
        className="kr-split-arrow"
        disabled={!enabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${label.replace(/\n/g, " ")} options`}
        onMouseDown={keep}
        onClick={() => {
          hideTip();
          setOpen((o) => !o);
        }}
      >
        {size === "large" ? <span className="kr-btn-label"><span>{label.replace(/\n/g, " ")}<Icon name="chevronDown" size={9} className="kr-caret" /></span></span> : <Icon name="chevronDown" size={9} />}
      </button>
      {open && <MenuPopover anchor={wrap.current} spec={c.menu} onClose={() => setOpen(false)} label={label} />}
    </span>
  );
}

export function MenuButton({ c, compact }: { c: MenuControl; compact: boolean }) {
  const editor = useEditor();
  const state = useCommandState(c);
  const enabled = state.startsWith("1");
  const label = c.label ?? labelOf(editor, c.cmd);
  const size = sizeFor(c.size, compact, "small");
  const icon = c.icon ?? (c.about ? iconFor(c.about) : c.cmd ? iconFor(c.cmd) : null);
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        ref={ref}
        type="button"
        className={`kr-btn is-${size}${open ? " is-open" : ""}`}
        disabled={!enabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label.replace(/\n/g, " ")}
        data-kt={label.replace(/\n/g, " ")}
        data-keytip={c.keytip}
        onMouseDown={keep}
        {...tipProps(tipFor(editor, c.cmd, label, c.tip, {}))}
        onClick={() => {
          hideTip();
          setOpen((o) => !o);
        }}
      >
        <Face size={size} icon={icon} label={label} caret />
      </button>
      {open && <MenuPopover anchor={ref.current} spec={c.menu} onClose={() => setOpen(false)} className={c.wide ? "is-wide" : undefined} label={label} />}
    </>
  );
}

export function ColorButton({ c, compact }: { c: ColorControl; compact: boolean }) {
  const editor = useEditor();
  const state = useCommandState(c);
  const enabled = state.startsWith("1");
  const [last, setLast] = useState<string | null>(() => remembered(`lastColor.${c.remember}`, c.initial));
  const label = labelOf(editor, c.about ?? c.cmd, c.label);
  const size = sizeFor(c.size, compact, "icon");
  const icon = c.icon ?? iconFor(c.cmd);
  const wrap = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const previewing = useRef(false);
  const shown = displayColor(last);
  const current = useEditorState((s) => (c.current ? c.current(s, editor) : undefined));
  const preview = (color: string | null | undefined) => {
    if (color === undefined) {
      if (previewing.current) void editor.preview(null).catch(() => {});
      previewing.current = false;
      return;
    }
    previewing.current = true;
    void editor.preview(c.cmd, c.apply(color)).catch(() => {});
  };
  return (
    <span ref={wrap} className={`kr-split is-${size}${open ? " is-open" : ""}`}>
      <button
        type="button"
        className="kr-split-main"
        disabled={!enabled}
        aria-label={label}
        data-kt={label}
        data-keytip={c.keytip}
        onMouseDown={keep}
        {...tipProps(tipFor(editor, c.cmd, label, c.tip, {}))}
        onClick={() => void runCommand(editor, c.cmd, c.apply(last))}
      >
        {size === "large" ? <span className="kr-btn-icon"><Icon name={icon ?? "fontColor"} size={24} bar={shown} /></span> : <Face size={size} icon={icon} label={label} bar={shown} />}
      </button>
      <button
        type="button"
        className="kr-split-arrow"
        disabled={!enabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${label} colors`}
        onMouseDown={keep}
        onClick={() => {
          hideTip();
          setOpen((o) => !o);
        }}
      >
        {size === "large" ? <span className="kr-btn-label"><span>{label}<Icon name="chevronDown" size={9} className="kr-caret" /></span></span> : <Icon name="chevronDown" size={9} />}
      </button>
      {open && (
        <MenuPopover
          anchor={wrap.current}
          onClose={() => {
            preview(undefined);
            setOpen(false);
          }}
          label={label}
          header={
            <ColorPalette
              remember={c.remember}
              palette={c.palette}
              autoLabel={c.autoLabel}
              noneLabel={c.noneLabel}
              current={c.current ? current : last}
              onPreview={preview}
              onPick={(color) => {
                previewing.current = false;
                setLast(color);
                remember(`lastColor.${c.remember}`, color);
                setOpen(false);
                void runCommand(editor, c.cmd, c.apply(color));
              }}
            />
          }
          spec={c.extra ?? []}
        />
      )}
    </span>
  );
}

// ── font and size boxes ──────────────────────────────────────────────
let fontCache: Promise<string[]> | null = null;
export function loadFonts(editor: EditorController): Promise<string[]> {
  fontCache ??= editor.client
    .run("query.fonts", {})
    .then((fs) => [...new Set(fs.map((f) => f.family))].sort((a, b) => a.localeCompare(b)))
    .catch(() => ["Aptos", "Arial", "Avenir Next", "Calibri", "Cambria", "Courier New", "Futura", "Georgia", "Gill Sans", "Helvetica Neue", "Menlo", "Palatino", "Times New Roman"]);
  return fontCache;
}

export const FONT_SIZES = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 22, 24, 26, 28, 36, 48, 72];

interface ComboOption {
  value: string;
  label: string;
  section?: string;
  font?: string;
  hint?: string;
}

/** An editable combo box: type a value or pick from a list; hovering a row previews it. */
export function Combo(props: {
  value: string;
  placeholder?: string;
  width: number;
  label: string;
  options: () => ComboOption[] | Promise<ComboOption[]>;
  onCommit: (value: string) => void;
  onPreview?: (value: string | null) => void;
  disabled?: boolean;
  keytip?: string;
  filter?: boolean;
}) {
  const [text, setText] = useState(props.value);
  const [open, setOpen] = useState(false);
  const [opts, setOpts] = useState<ComboOption[]>([]);
  const [active, setActive] = useState(-1);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const editing = useRef(false);
  const restore = useRef<Element | null>(null);
  useEffect(() => {
    if (!editing.current) setText(props.value);
  }, [props.value]);
  useEffect(() => {
    if (!open) return;
    let live = true;
    Promise.resolve(props.options()).then((o) => live && setOpts(o));
    return () => {
      live = false;
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => {
    if (!props.filter || !editing.current || !text) return opts;
    const q = text.toLowerCase();
    return opts.filter((o) => o.label.toLowerCase().includes(q));
  }, [opts, text, props.filter]);
  useEffect(() => {
    if (!open) return;
    const i = shown.findIndex((o) => o.value === props.value);
    setActive(i);
  }, [open, shown, props.value]);
  useEffect(() => {
    if (open && active >= 0) box.current?.ownerDocument.querySelector(`.kr-combo-list [data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, open]);
  const finish = (value: string | null) => {
    props.onPreview?.(null);
    setOpen(false);
    editing.current = false;
    if (value != null && value !== "") props.onCommit(value);
    else setText(props.value);
    const back = restore.current as HTMLElement | null;
    restore.current = null;
    if (back && document.contains(back)) back.focus({ preventScroll: true });
    else input.current?.blur();
  };
  let section: string | undefined;
  return (
    <div ref={box} className={`kr-combo${open ? " is-open" : ""}`} style={{ width: props.width }}>
      <input
        ref={input}
        className="kr-combo-input"
        value={text}
        placeholder={props.placeholder}
        disabled={props.disabled}
        aria-label={props.label}
        data-kt={props.label}
        data-keytip={props.keytip}
        role="combobox"
        aria-expanded={open}
        spellCheck={false}
        onFocus={(e) => {
          restore.current = e.relatedTarget;
          e.currentTarget.select();
        }}
        onChange={(e) => {
          editing.current = true;
          setText(e.currentTarget.value);
          if (!open) setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            // A row reached with the arrow keys wins; otherwise what was typed (or the one match).
            const typed = text.trim();
            const exact = shown.find((o) => o.label.toLowerCase() === typed.toLowerCase());
            finish(open && !editing.current && shown[active] ? shown[active].value : (exact?.value ?? (shown.length === 1 && props.filter ? shown[0].value : typed)));
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            finish(null);
          } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (!open) return setOpen(true);
            const n = Math.max(0, Math.min(shown.length - 1, active + (e.key === "ArrowDown" ? 1 : -1)));
            setActive(n);
            editing.current = false;
            if (shown[n]) {
              setText(shown[n].label);
              props.onPreview?.(shown[n].value);
            }
          } else if (e.key === "Tab") {
            finish(text.trim());
          }
        }}
        onBlur={() => {
          if (open) return;
          editing.current = false;
          setText(props.value);
        }}
      />
      <button type="button" className="kr-combo-arrow" tabIndex={-1} disabled={props.disabled} aria-label={`${props.label} list`} onMouseDown={keep} onClick={() => setOpen((o) => !o)}>
        <Icon name="chevronDown" size={9} />
      </button>
      {open && (
        <Popover anchor={box.current} onClose={() => finish(null)} keepFocus className="kr-menu-popover kr-combo-list" label={props.label}>
          <div className="kr-menu" role="listbox">
            {shown.map((o, i) => {
              const head = o.section && o.section !== section ? <div key={`h${i}`} className="kr-menu-heading">{o.section}</div> : null;
              section = o.section;
              return (
                <FragmentRow key={o.value + i} head={head}>
                  <button
                    type="button"
                    data-i={i}
                    role="option"
                    aria-selected={i === active}
                    className={`kr-menu-row${i === active ? " is-active" : ""}`}
                    onMouseEnter={() => {
                      setActive(i);
                      props.onPreview?.(o.value);
                    }}
                    onMouseLeave={() => props.onPreview?.(null)}
                    onClick={() => finish(o.value)}
                  >
                    <span className="kr-menu-check">{o.value === props.value ? <Icon name="check" size={12} /> : null}</span>
                    <span className="kr-menu-label" style={o.font ? { fontFamily: `"${o.font}", var(--kx-font)`, fontSize: 14 } : undefined}>{o.label}</span>
                    {o.hint ? <span className="kr-menu-shortcut">{o.hint}</span> : null}
                  </button>
                </FragmentRow>
              );
            })}
            {!shown.length && <div className="kr-menu-loading">No matches</div>}
          </div>
        </Popover>
      )}
    </div>
  );
}
function FragmentRow({ head, children }: { head: ReactNode; children: ReactNode }) {
  return (
    <>
      {head}
      {children}
    </>
  );
}

export function FontBox({ c, compact, width }: { c?: ComboControl; compact?: boolean; width?: number }) {
  const editor = useEditor();
  const font = useEditorState((s) => s.format.font);
  const theme = useEditorState((s) => s.commands["design.theme"]?.value as string | undefined);
  const enabled = useEditorState((s) => s.commands["format.font"]?.enabled ?? true);
  const t = THEMES.find((x) => x.name === theme) ?? THEMES[0];
  return (
    <Combo
      label="Font"
      keytip={c?.keytip ?? "FF"}
      width={width ?? (compact ? 110 : 150)}
      value={font ?? ""}
      disabled={!enabled}
      filter
      options={async () => {
        const all = await loadFonts(editor);
        const recent = remembered<string[]>("recentFonts", []);
        return [
          { value: t.heading, label: t.heading, hint: "Headings", font: t.heading, section: "Theme Fonts" },
          { value: t.body, label: t.body, hint: "Body", font: t.body, section: "Theme Fonts" },
          ...recent.map((f) => ({ value: f, label: f, font: f, section: "Recently Used Fonts" })),
          ...all.map((f) => ({ value: f, label: f, font: f, section: "All Fonts" })),
        ];
      }}
      onPreview={(v) => void editor.preview(v ? "format.font" : null, v ? (c?.apply?.(v) ?? { name: v }) : undefined).catch(() => {})}
      onCommit={(v) => {
        remember("recentFonts", [v, ...remembered<string[]>("recentFonts", []).filter((f) => f !== v)].slice(0, 5));
        void runCommand(editor, "format.font", c?.apply?.(v) ?? { name: v });
      }}
    />
  );
}

export function SizeBox({ c, width }: { c?: ComboControl; width?: number }) {
  const editor = useEditor();
  const size = useEditorState((s) => s.format.size);
  const enabled = useEditorState((s) => s.commands["format.size"]?.enabled ?? true);
  return (
    <Combo
      label="Font Size"
      keytip={c?.keytip ?? "FS"}
      width={width ?? 54}
      value={size == null ? "" : String(size)}
      disabled={!enabled}
      options={() => FONT_SIZES.map((n) => ({ value: String(n), label: String(n) }))}
      onPreview={(v) => void editor.preview(v ? "format.size" : null, v ? { size: parseFloat(v) } : undefined).catch(() => {})}
      onCommit={(v) => {
        const n = parseFloat(v.replace(",", "."));
        if (Number.isFinite(n) && n >= 1 && n <= 1638) void runCommand(editor, "format.size", { size: Math.round(n * 2) / 2 });
      }}
    />
  );
}

export function NumberField({ c }: { c: NumberControl }) {
  const editor = useEditor();
  const value = useEditorState((s) => c.value(s, editor));
  const enabled = useEditorState((s) => (c.enabled ? c.enabled(s, editor) : (s.commands[c.cmd]?.enabled ?? true)));
  const unit = c.unit === "pt" ? "pt" : undefined;
  const fmt = (v: number | null) => (v == null ? "" : formatLength(v, unit));
  const [text, setText] = useState(fmt(value));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(fmt(value));
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  const step = c.step ?? (unit === "pt" ? 6 : 7.2);
  const commit = (pt: number | null) => {
    if (pt == null) return setText(fmt(value));
    const v = Math.max(c.min ?? -1584, Math.min(c.max ?? 1584, pt));
    setText(fmt(v));
    void runCommand(editor, c.cmd, c.apply(v));
  };
  const label = c.label ?? labelOf(editor, c.cmd);
  return (
    <label className="kr-number" data-kt={label} {...tipProps({ title: label, body: c.tip })}>
      {c.icon ? <Icon name={c.icon} size={16} /> : null}
      <span className="kr-number-label">{label}</span>
      <span className="kr-number-box">
        <input
          className="kr-number-input"
          style={{ width: c.width ?? 58 }}
          value={text}
          disabled={!enabled}
          aria-label={label}
          onFocus={(e) => {
            focused.current = true;
            e.currentTarget.select();
          }}
          onBlur={() => {
            focused.current = false;
            setText(fmt(value));
          }}
          onChange={(e) => setText(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit(parseLength(text, unit));
              (e.currentTarget as HTMLInputElement).blur();
            } else if (e.key === "Escape") {
              e.preventDefault();
              setText(fmt(value));
              (e.currentTarget as HTMLInputElement).blur();
            } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              commit((value ?? 0) + (e.key === "ArrowUp" ? step : -step));
            }
          }}
        />
        <span className="kr-number-steps">
          <button type="button" tabIndex={-1} disabled={!enabled} aria-label={`Increase ${label}`} onMouseDown={keep} onClick={() => commit((value ?? 0) + step)}>
            <Icon name="chevronUp" size={8} />
          </button>
          <button type="button" tabIndex={-1} disabled={!enabled} aria-label={`Decrease ${label}`} onMouseDown={keep} onClick={() => commit((value ?? 0) - step)}>
            <Icon name="chevronDown" size={8} />
          </button>
        </span>
      </span>
    </label>
  );
}

export function CheckBox({ c }: { c: CheckControl }) {
  const editor = useEditor();
  const checked = useEditorState((s) => c.checked(s, editor));
  const enabled = useEditorState((s) => (c.enabled ? c.enabled(s, editor) : c.cmd ? (s.commands[c.cmd]?.enabled ?? true) : true));
  const label = labelOf(editor, c.about ?? c.cmd, c.label);
  return (
    <label className={`kr-check${enabled ? "" : " is-disabled"}`} data-kt={label} data-keytip={c.keytip} onMouseDown={keep}>
      <input
        type="checkbox"
        checked={checked}
        disabled={!enabled}
        onChange={(e) => c.cmd && void runCommand(editor, c.cmd, c.apply(e.currentTarget.checked))}
      />
      <span className="kr-check-box">{checked ? <Icon name="check" size={10} /> : null}</span>
      <span>{label}</span>
    </label>
  );
}

/** Draws any control. */
export function ControlView({ c, compact }: { c: Control; compact: boolean }) {
  const editor = useEditor();
  const shown = useEditorState((s) => ("when" in c && c.when ? c.when(s, editor) : true));
  if (!shown) return null;
  switch (c.type) {
    case "button":
      return <CommandButton c={c} compact={compact} />;
    case "split":
      return <SplitButton c={c} compact={compact} />;
    case "menu":
      return <MenuButton c={c} compact={compact} />;
    case "color":
      return <ColorButton c={c} compact={compact} />;
    case "gallery":
      return <RibbonGallery kind={c.gallery} rows={c.rows} tileWidth={c.tileWidth} footer={c.footer} label={c.label ?? "Gallery"} compact={compact} />;
    case "font":
      return <FontBox c={c} compact={compact} />;
    case "fontSize":
      return <SizeBox c={c} />;
    case "number":
      return <NumberField c={c} />;
    case "check":
      return <CheckBox c={c} />;
    case "custom": {
      const C = c.component;
      return <C editor={editor} compact={compact} />;
    }
    case "separator":
      return <span className="kr-vsep" />;
    case "row":
      return (
        <span className="kr-row">
          {c.items.map((x, i) => <ControlView key={i} c={x} compact={compact} />)}
        </span>
      );
    case "stack":
      return (
        <span className="kr-stack">
          {c.items.map((x, i) => <ControlView key={i} c={x} compact={compact} />)}
        </span>
      );
  }
}
