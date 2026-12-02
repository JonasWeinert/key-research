// Dialogs B building blocks: Key sheets, form rows and controls, and the engine helpers every
// dialog here uses. Local to dialogs-b (dialogs-A's shared kit lives in ../shared); keep it small.
import "./form.css";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { EditorController } from "../state/editor";
import { kitRegistry, type DialogComponent, type EditorRegistry } from "../state/editor";
import { Sheet as SharedSheet } from "./Sheet";

// ── engine ──────────────────────────────────────────────────────────────

/** Runs an engine command directly (never a `ui.*` override), applies its patch, returns its value. */
export async function engine<T = unknown>(editor: EditorController, id: string, params?: unknown): Promise<T> {
  const { value, patch } = await editor.client.run("cmd.run", { doc: editor.state.doc, id, params });
  editor.apply(patch);
  return value as T;
}

/** Like `engine`, but reports a failure through Key's notice and answers `undefined`. */
export async function attempt<T = unknown>(editor: EditorController, id: string, params?: unknown): Promise<T | undefined> {
  try {
    return await engine<T>(editor, id, params);
  } catch (e) {
    editor.host.notify?.(errorText(e), "error");
    return undefined;
  }
}

/** A host `query` (generic engine query/inspector by name). */
export async function query<T = unknown>(editor: EditorController, name: string, params?: unknown): Promise<T> {
  return (await editor.client.run("query", { doc: editor.state.doc, name, params })) as T;
}

export function errorText(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === "string") return e;
  return JSON.stringify(e);
}

/** Loads a value from the engine (pure command) once and on `deps`; `reload` asks again. */
export function useEngine<T>(editor: EditorController, id: string, params?: unknown, deps: unknown[] = []) {
  return useAsync<T>(() => engine<T>(editor, id, params), [id, JSON.stringify(params ?? null), ...deps]);
}

export function useAsync<T>(load: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });
  const [tick, setTick] = useState(0);
  const loader = useRef(load);
  loader.current = load;
  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    loader.current().then(
      (data) => live && setState({ data, loading: false }),
      (e) => live && setState({ error: errorText(e), loading: false }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload, set: (data: T) => setState({ data, loading: false }) };
}

/** Registers a dialog (in `registry`, the editor kind's) and the engine commands that open it when
 *  run without the input they need. */
export function dialog(id: string, component: DialogComponent, launchers: Record<string, (params: unknown) => boolean> = {}, registry: EditorRegistry = kitRegistry): void {
  registry.registerDialog(id, component);
  for (const [command, needsDialog] of Object.entries(launchers)) {
    registry.registerUiCommand(command, async (editor, params) => {
      if (needsDialog(params)) editor.openDialog(id, (params as Record<string, unknown>) ?? {});
      else await engine(editor, command, params);
    });
  }
}

export const noSettings = (p: unknown) => p == null || (typeof p === "object" && Object.keys(p as object).length === 0);
export const lacks = (...keys: string[]) => (p: unknown) => !keys.some((k) => p != null && (p as Record<string, unknown>)[k] != null);

// ── units ───────────────────────────────────────────────────────────────

export type Unit = "in" | "cm" | "mm" | "pt";
const PT: Record<Unit, number> = { in: 72, cm: 72 / 2.54, mm: 72 / 25.4, pt: 1 };
let unitPref: Unit = typeof navigator !== "undefined" && /^en-(US|LR|MM)/.test(navigator.language) ? "in" : "cm";
export function setUnits(u: Unit) {
  unitPref = u;
}
export function units(): Unit {
  return unitPref;
}
export const toUnit = (pt: number, u: Unit = unitPref) => pt / PT[u];
export const fromUnit = (v: number, u: Unit = unitPref) => v * PT[u];
export const fmtLen = (pt: number, u: Unit = unitPref) => `${round(toUnit(pt, u), u === "pt" ? 1 : 2)} ${u === "in" ? "″" : u}`;
export const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

// ── sheet ───────────────────────────────────────────────────────────────

export interface SheetProps {
  title: ReactNode;
  subtitle?: ReactNode;
  size?: "sm" | "md" | "lg" | "xl" | "window";
  children: ReactNode;
  /** Default button; Enter runs it (outside text areas and lists). */
  onAccept?: () => void | Promise<unknown>;
  acceptLabel?: string;
  acceptDisabled?: boolean;
  onCancel: () => void;
  cancelLabel?: string | null;
  /** Buttons at the footer's start (Options…, Set As Default…). */
  start?: ReactNode;
  /** Buttons before Cancel/OK. */
  extra?: ReactNode;
  center?: boolean;
  error?: string | null;
}

const WIDTH = { sm: 400, md: 520, lg: 680, xl: 860, window: 960 } as const;

/** A Key sheet (dialogs-A's shared frame): hangs from under the title bar, Escape cancels, Enter accepts. */
export function Sheet(p: SheetProps) {
  const size = p.size ?? "md";
  return (
    <SharedSheet
      title={p.title}
      subtitle={p.subtitle}
      width={WIDTH[size]}
      presentation={size === "window" ? "window" : p.center ? "dialog" : "sheet"}
      onOk={p.onAccept ? async () => void (await p.onAccept!()) : undefined}
      okLabel={p.acceptLabel ?? "OK"}
      okDisabled={p.acceptDisabled}
      noCancel={p.cancelLabel === null}
      cancelLabel={p.cancelLabel ?? (p.onAccept ? "Cancel" : "Close")}
      close={p.onCancel}
      footerStart={p.start}
      footerEnd={p.extra}
      error={p.error}
    >
      {p.children}
    </SharedSheet>
  );
}

// ── layout ──────────────────────────────────────────────────────────────

export function Section({ title, children, note, pad }: { title?: ReactNode; children: ReactNode; note?: ReactNode; pad?: boolean }) {
  return (
    <section className="kdxb-section">
      {title && <h3>{title}</h3>}
      <div className="kdxb-group" data-pad={pad || undefined}>{children}</div>
      {note && <span className="kdxb-note">{note}</span>}
    </section>
  );
}

export function Row({ label, hint, children, disabled }: { label?: ReactNode; hint?: ReactNode; children?: ReactNode; disabled?: boolean }) {
  return (
    <div className="kdxb-row" data-disabled={disabled || undefined}>
      {label != null && (
        <span className="kdxb-row-label">
          {label}
          {hint && <small>{hint}</small>}
        </span>
      )}
      <span className="kdxb-row-control">{children}</span>
    </div>
  );
}

export function Note({ children }: { children: ReactNode }) {
  return <span className="kdxb-note">{children}</span>;
}

// ── controls ────────────────────────────────────────────────────────────

export function Btn({ variant, size, ...rest }: React.ComponentPropsWithoutRef<"button"> & { variant?: "primary" | "danger" | "ghost"; size?: "small" }) {
  return <button type="button" className="kdxb-btn" data-variant={variant} data-size={size} {...rest} />;
}

export function TextField({ value, onChange, wide = true, ...rest }: Omit<React.ComponentPropsWithoutRef<"input">, "onChange" | "value"> & { value: string; onChange: (v: string) => void; wide?: boolean }) {
  return <input className="kdxb-input" data-wide={wide || undefined} value={value} onChange={(e) => onChange(e.target.value)} spellCheck={false} {...rest} />;
}

export function TextArea({ value, onChange, rows = 4, ...rest }: Omit<React.ComponentPropsWithoutRef<"textarea">, "onChange" | "value"> & { value: string; onChange: (v: string) => void }) {
  return <textarea className="kdxb-textarea" rows={rows} value={value} onChange={(e) => onChange(e.target.value)} {...rest} />;
}

/** A number box; commits on blur/Enter, arrows step. */
export function NumField({ value, onChange, min, max, step = 1, unit, disabled, width, digits = 2 }: { value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; unit?: string; disabled?: boolean; width?: number; digits?: number }) {
  const [text, setText] = useState(String(round(value, digits)));
  useEffect(() => setText(String(round(value, digits))), [value, digits]);
  const clamp = (n: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n));
  const commit = (t = text) => {
    const n = parseFloat(t.replace(",", "."));
    if (Number.isFinite(n)) onChange(clamp(n));
    else setText(String(round(value, digits)));
  };
  return (
    <span className="kdxb-num">
      <input
        className="kdxb-input"
        inputMode="decimal"
        disabled={disabled}
        style={width ? { width } : undefined}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => commit()}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            const n = clamp(round(value + (e.key === "ArrowUp" ? step : -step), 4));
            onChange(n);
          }
        }}
      />
      {unit && <small>{unit}</small>}
    </span>
  );
}

/** A length in the user's units; `value` and `onChange` are points. */
export function LengthField({ value, onChange, min = 0, max, disabled }: { value: number; onChange: (pt: number) => void; min?: number; max?: number; disabled?: boolean }) {
  const u = units();
  const step = u === "in" ? 0.1 : u === "cm" ? 0.1 : u === "mm" ? 1 : 1;
  return (
    <NumField
      value={round(toUnit(value, u), u === "pt" ? 1 : 2)}
      onChange={(v) => onChange(fromUnit(v, u))}
      min={toUnit(min, u)}
      max={max == null ? undefined : toUnit(max, u)}
      step={step}
      unit={u === "in" ? "″" : u}
      disabled={disabled}
    />
  );
}

export interface Option<T extends string | number = string> {
  value: T;
  label: ReactNode;
  disabled?: boolean;
}
export function opts<T extends string>(...pairs: (T | [T, string])[]): Option<T>[] {
  return pairs.map((p) => (Array.isArray(p) ? { value: p[0], label: p[1] } : { value: p, label: p }));
}

export function Choice<T extends string | number>({ value, options, onChange, disabled, width }: { value: T; options: Option<T>[]; onChange: (v: T) => void; disabled?: boolean; width?: number }) {
  return (
    <select
      className="kdxb-select"
      disabled={disabled}
      style={width ? { width } : undefined}
      value={String(value)}
      onChange={(e) => {
        const o = options.find((x) => String(x.value) === e.target.value);
        if (o) onChange(o.value);
      }}
    >
      {options.map((o) => (
        <option key={String(o.value)} value={String(o.value)} disabled={o.disabled}>
          {typeof o.label === "string" ? o.label : String(o.value)}
        </option>
      ))}
    </select>
  );
}

export function Check({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; disabled?: boolean }) {
  return (
    <label className="kdxb-check" data-disabled={disabled || undefined}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

export function Radios<T extends string | number>({ value, options, onChange, inline, disabled }: { value: T; options: Option<T>[]; onChange: (v: T) => void; inline?: boolean; disabled?: boolean }) {
  const name = useId();
  return (
    <div className="kdxb-radios" role="radiogroup" data-inline={inline || undefined}>
      {options.map((o) => (
        <label key={String(o.value)} className="kdxb-check" data-disabled={disabled || o.disabled || undefined}>
          <input type="radio" name={name} checked={value === o.value} disabled={disabled || o.disabled} onChange={() => onChange(o.value)} />
          <span>{o.label}</span>
        </label>
      ))}
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: Option<T>[]; onChange: (v: T) => void }) {
  return (
    <span className="kdxb-seg" role="group">
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} disabled={o.disabled} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </span>
  );
}

export function Tabs<T extends string>({ value, tabs, onChange }: { value: T; tabs: Option<T>[]; onChange: (v: T) => void }) {
  return (
    <div className="kdxb-tabs">
      <Segmented value={value} options={tabs} onChange={onChange} />
    </div>
  );
}

export interface ListItem<K extends string | number = string> {
  key: K;
  label: ReactNode;
  detail?: ReactNode;
  indent?: number;
  disabled?: boolean;
}

/** A single-select list: arrows move, Enter/double-click activates. */
export function ListBox<K extends string | number>({ items, value, onChange, onActivate, height = 160, empty = "Nothing here", label }: { items: ListItem<K>[]; value: K | null; onChange: (k: K) => void; onActivate?: (k: K) => void; height?: number; empty?: ReactNode; label?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [value]);
  const move = (d: number) => {
    if (!items.length) return;
    const at = items.findIndex((i) => i.key === value);
    const next = items[Math.max(0, Math.min(items.length - 1, (at < 0 ? (d > 0 ? -1 : items.length) : at) + d))];
    if (next) onChange(next.key);
  };
  return (
    <div
      ref={ref}
      className="kdxb-list"
      role="listbox"
      aria-label={label}
      tabIndex={0}
      style={{ height }}
      onKeyDown={(e) => {
        if (e.key === "ArrowDown") (e.preventDefault(), move(1));
        else if (e.key === "ArrowUp") (e.preventDefault(), move(-1));
        else if (e.key === "Home") (e.preventDefault(), move(-1e9));
        else if (e.key === "End") (e.preventDefault(), move(1e9));
        else if (e.key === "Enter" && value != null && onActivate) (e.preventDefault(), onActivate(value));
      }}
    >
      {items.length === 0 && <div className="kdxb-list-empty">{empty}</div>}
      {items.map((i) => (
        <div
          key={String(i.key)}
          role="option"
          className="kdxb-list-row"
          aria-selected={i.key === value}
          aria-disabled={i.disabled || undefined}
          data-indent={i.indent || undefined}
          onMouseDown={() => !i.disabled && onChange(i.key)}
          onDoubleClick={() => !i.disabled && onActivate?.(i.key)}
        >
          <span>{i.label}</span>
          {i.detail != null && <small>{i.detail}</small>}
        </div>
      ))}
    </div>
  );
}

export function Preview({ children, height }: { children: ReactNode; height?: number }) {
  return (
    <div className="kdxb-preview" style={height ? { minHeight: height } : undefined}>
      <div className="kdxb-sample">{children}</div>
    </div>
  );
}

/** Standard "close then run" for dialogs whose OK runs one command. */
export function useRun(editor: EditorController, close: () => void) {
  const [error, setError] = useState<string | null>(null);
  const run = async (id: string, params?: unknown, keepOpen = false): Promise<unknown> => {
    try {
      setError(null);
      const v = await engine(editor, id, params);
      if (!keepOpen) close();
      return v;
    } catch (e) {
      setError(errorText(e));
      return undefined;
    }
  };
  return { run, error, setError };
}

export const str = (v: unknown, d = ""): string => (typeof v === "string" ? v : v == null ? d : String(v));
export const num = (v: unknown, d = 0): number => (typeof v === "number" && Number.isFinite(v) ? v : d);
export const bool = (v: unknown, d = false): boolean => (typeof v === "boolean" ? v : d);
export const arr = <T = unknown,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
export const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
