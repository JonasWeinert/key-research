// The colour field of Font, Borders and Shading, Page Color, Watermark…: a swatch button that drops
// a palette (Automatic or No Color, theme colours with tints and shades, standard colours, recent,
// More Colors…). Colours here are document data, so swatches show them as they are in any theme.
import type { ReactNode } from "react";
import { useContext, useEffect, useRef, useState } from "react";
import { EditorContext, type EditorController, type EditorRegistry } from "../state/editor";

/** `#RRGGBB`, `auto`, `none`, or `""` when mixed. */
export type ColorValue = string;

/** Office's default theme: dark 1, light 1, dark 2, light 2, accents 1–6. */
export const DEFAULT_THEME = ["#000000", "#FFFFFF", "#44546A", "#E7E6E6", "#4472C4", "#ED7D31", "#A5A5A5", "#FFC000", "#5B9BD5", "#70AD47"];
export const STANDARD_COLORS = ["#C00000", "#FF0000", "#FFC000", "#FFFF00", "#92D050", "#00B050", "#00B0F0", "#0070C0", "#002060", "#7030A0"];

let themeColors = DEFAULT_THEME;
/** The document's theme colours (dark 1 … accent 6), when the host reports them. */
export function setThemeColors(colors: string[] | null): void {
  themeColors = colors && colors.length >= 10 ? colors.slice(0, 10) : DEFAULT_THEME;
}

/** Reads a document's theme colours (dark 1 … accent 6, `#RRGGBB`), or null when it has none. */
export type ThemeColorReader = (editor: EditorController) => Promise<string[] | null>;
const themeReaders = new Map<EditorRegistry, ThemeColorReader>();
/** How an editor's documents report their theme colours; without one, the host's `doc.settings`
 *  (`themeColors: [[r,g,b] × 10+]`, Word's). Registered on an editor's registry (and its children). */
export function registerThemeColors(registry: EditorRegistry, read: ThemeColorReader): void {
  themeReaders.set(registry, read);
}
const docSettingsTheme: ThemeColorReader = async (editor) => {
  const v = await editor.client.run("query", { doc: editor.state.doc, name: "doc.settings" });
  return ((v as { themeColors?: unknown[] })?.themeColors ?? []).map((c) => fromEngineColor(c)).filter(Boolean);
};
/** The theme colour reader for an editor on `registry` (its own, a parent's, else `doc.settings`). */
export function themeReaderFor(registry: EditorRegistry | undefined): ThemeColorReader {
  for (let r = registry; r; r = r.parent) {
    const read = themeReaders.get(r);
    if (read) return read;
  }
  return docSettingsTheme;
}

const recent: string[] = [];
function remember(c: string) {
  const i = recent.indexOf(c);
  if (i >= 0) recent.splice(i, 1);
  recent.unshift(c);
  recent.length = Math.min(recent.length, 10);
}

export function normalizeHex(v: string): string | null {
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(v.trim());
  if (!m) return null;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  return "#" + h.toUpperCase();
}

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function hex([r, g, b]: number[]): string {
  return "#" + [r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("").toUpperCase();
}
/** Word's tint (`amount` > 0, towards white) or shade (< 0, towards black). */
export function tint(color: string, amount: number): string {
  const c = rgb(color);
  return hex(c.map((v) => (amount > 0 ? v + (255 - v) * amount : v * (1 + amount))));
}
/** Whether text on `color` reads better white. */
export function isDark(color: string): boolean {
  const [r, g, b] = rgb(normalizeHex(color) ?? "#FFFFFF");
  return r * 299 + g * 587 + b * 114 < 128000;
}

function themeColumn(base: string, i: number): string[] {
  // Word's rows: the colour, then lighter 80/60/40 % and darker 25/50 % (light colours darken in steps).
  const light = i === 1 || i === 3;
  const dark = i === 0;
  if (light) return [base, tint(base, -0.05), tint(base, -0.15), tint(base, -0.25), tint(base, -0.35), tint(base, -0.5)];
  if (dark) return [base, tint(base, 0.5), tint(base, 0.35), tint(base, 0.25), tint(base, 0.15), tint(base, 0.05)];
  return [base, tint(base, 0.8), tint(base, 0.6), tint(base, 0.4), tint(base, -0.25), tint(base, -0.5)];
}

export interface ColorInputProps {
  value: ColorValue;
  onChange: (v: ColorValue) => void;
  /** The empty choice: Automatic (text, borders) or No Color (shading, highlight, page colour). */
  empty?: "auto" | "none" | null;
  emptyLabel?: string;
  /** What "Automatic" looks like (black text, or white on a dark page). */
  autoColor?: string;
  disabled?: boolean;
  label?: string;
  /** Hover preview while the palette is open (`null` ends it). */
  onPreview?: (v: ColorValue | null) => void;
  /** A narrow look (swatch only). */
  compact?: boolean;
}

export function ColorInput({ value, onChange, empty = "auto", emptyLabel, autoColor = "#000000", disabled, label, onPreview, compact }: ColorInputProps) {
  const [open, setOpen] = useState(false);
  const editor = useContext(EditorContext);
  const [, setThemeTick] = useState(0);
  useEffect(() => {
    // The document's theme colours (the editor's reader, else `doc.settings`).
    if (!editor) return;
    let live = true;
    themeReaderFor(editor.registry)(editor)
      .then((list) => {
        if (live && list && list.length >= 10) (setThemeColors(list), setThemeTick((t) => t + 1));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [editor]);
  const [at, setAt] = useState<{ left: number; top?: number; bottom?: number }>({ left: 0, top: 0 });
  const toggle = () => {
    // Fixed position, so the palette is never clipped by the sheet's scrolling body.
    const r = root.current?.getBoundingClientRect();
    if (r) {
      const W = 232, H = 300;
      const left = Math.max(8, Math.min(window.innerWidth - W - 8, r.right - W));
      setAt(window.innerHeight - r.bottom < H + 8 && r.top > H ? { left, bottom: window.innerHeight - r.top + 4 } : { left, top: r.bottom + 4 });
    }
    setOpen((o) => !o);
  };
  const root = useRef<HTMLDivElement>(null);
  const native = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", away, true);
    return () => document.removeEventListener("mousedown", away, true);
  }, [open]);
  useEffect(() => {
    if (!open) onPreview?.(null);
  }, [open, onPreview]);
  const pick = (c: ColorValue) => {
    if (c.startsWith("#")) remember(c);
    onChange(c);
    setOpen(false);
  };
  const shown = value === "auto" ? autoColor : value === "none" || value === "" ? null : value;
  const name = value === "" ? "" : value === "auto" ? emptyLabel ?? "Automatic" : value === "none" ? emptyLabel ?? "No Color" : value;
  const cell = (c: string, title?: string): ReactNode => (
    <button
      key={c + (title ?? "")}
      type="button"
      className="kdx-swatch"
      title={title ?? c}
      aria-label={title ?? c}
      aria-pressed={normalizeHex(value) === c}
      style={{ background: c }}
      onMouseEnter={() => onPreview?.(c)}
      onClick={() => pick(c)}
    />
  );
  return (
    <div className="kdx-color" ref={root}>
      <button type="button" className="kdx-color-button" data-compact={compact || undefined} disabled={disabled} aria-label={label} aria-haspopup="dialog" aria-expanded={open} onClick={toggle}>
        <span className="kdx-color-chip" data-empty={shown === null || undefined} style={shown ? { background: shown } : undefined} />
        {!compact && <span className="kdx-color-name">{name}</span>}
        <svg width="8" height="5" viewBox="0 0 8 5" aria-hidden="true"><path d="M1 1l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.3" /></svg>
      </button>
      {open && (
        <div className="kdx-palette" style={{ position: "fixed", ...at }} role="dialog" aria-label={label ?? "Colors"} onMouseLeave={() => onPreview?.(null)} onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), setOpen(false))}>
          {empty && (
            <button type="button" className="kdx-palette-row" onClick={() => pick(empty)}>
              <span className="kdx-color-chip" data-empty={empty === "none" || undefined} style={empty === "auto" ? { background: autoColor } : undefined} />
              {emptyLabel ?? (empty === "auto" ? "Automatic" : "No Color")}
            </button>
          )}
          <small>Theme Colors</small>
          <div className="kdx-swatches kdx-theme">
            {themeColors.map((base, i) => (
              <div key={i} className="kdx-swatch-col">
                {themeColumn(base, i).map((c) => cell(c))}
              </div>
            ))}
          </div>
          <small>Standard Colors</small>
          <div className="kdx-swatches">{STANDARD_COLORS.map((c) => cell(c))}</div>
          {recent.length > 0 && (
            <>
              <small>Recent Colors</small>
              <div className="kdx-swatches">{recent.map((c) => cell(c))}</div>
            </>
          )}
          <button type="button" className="kdx-palette-row" onClick={() => native.current?.click()}>
            <span className="kdx-color-chip" data-rainbow />
            More Colors…
          </button>
          <input
            ref={native}
            type="color"
            className="kdx-hidden"
            value={normalizeHex(value) ?? "#000000"}
            onChange={(e) => pick(normalizeHex(e.target.value) ?? e.target.value)}
          />
        </div>
      )}
    </div>
  );
}

/** Engine colour JSON (`{"Rgb":[r,g,b]}`, `"Auto"`, `"RRGGBB"`, `"#RRGGBB"`) to a field value. */
export function fromEngineColor(v: unknown): ColorValue {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") {
    if (/^auto(matic)?$/i.test(v)) return "auto";
    if (/^(none|nil|clear|transparent)$/i.test(v)) return "none";
    return normalizeHex(v) ?? "";
  }
  if (Array.isArray(v)) return v.length === 3 ? hex(v as number[]) : "";
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (Array.isArray(o.Rgb)) return hex(o.Rgb as number[]);
    if ("rgb" in o) return fromEngineColor(o.rgb);
  }
  return "";
}

/** Bare `RRGGBB` for commands that take it ("auto"/"none" pass through). */
export const bareHex = (v: ColorValue) => (v.startsWith("#") ? v.slice(1) : v);
