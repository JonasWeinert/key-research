// Form controls for editor dialogs, Key-styled. Values follow Word's dialogs: `null` is "mixed"
// (the selection differs; the field shows empty and OK leaves it alone).
import type { ReactNode } from "react";
import { useEffect, useId, useRef, useState } from "react";
import { clamp, formatLength, lengthUnit, parseLength, parseNumber, type Unit } from "./units";

export function TextInput({ value, onChange, placeholder, disabled, id, autoFocus, width, mono, onEnterOwn, label }: { value: string; onChange: (v: string) => void; placeholder?: string; disabled?: boolean; id?: string; autoFocus?: boolean; width?: number | string; mono?: boolean; onEnterOwn?: boolean; label?: string }) {
  return (
    <input
      id={id}
      className="kdx-textbox"
      type="text"
      value={value}
      placeholder={placeholder}
      disabled={disabled}
      aria-label={label}
      data-autofocus={autoFocus || undefined}
      data-enter-own={onEnterOwn || undefined}
      data-mono={mono || undefined}
      spellCheck={false}
      style={width !== undefined ? { width } : undefined}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

export function TextArea({ value, onChange, rows = 4, disabled, placeholder, label }: { value: string; onChange: (v: string) => void; rows?: number; disabled?: boolean; placeholder?: string; label?: string }) {
  return <textarea className="kdx-textbox kdx-textarea" rows={rows} value={value} disabled={disabled} placeholder={placeholder} aria-label={label} onChange={(e) => onChange(e.target.value)} />;
}

export function Password({ value, onChange, label, autoFocus }: { value: string; onChange: (v: string) => void; label?: string; autoFocus?: boolean }) {
  return <input className="kdx-textbox" type="password" autoComplete="off" value={value} aria-label={label} data-autofocus={autoFocus || undefined} onChange={(e) => onChange(e.target.value)} />;
}

/** A text field that commits a parsed value on blur, Enter or the stepper; shows `format(value)` otherwise. */
function Committing({ shown, parse, onCommit, step, disabled, width, label, suffix, placeholder }: { shown: string; parse: (t: string) => number | null; onCommit: (v: number | null, delta?: number) => void; step?: (dir: 1 | -1) => void; disabled?: boolean; width?: number; label?: string; suffix?: ReactNode; placeholder?: string }) {
  const [text, setText] = useState(shown);
  const editing = useRef(false);
  useEffect(() => {
    if (!editing.current) setText(shown);
  }, [shown]);
  const commit = () => {
    editing.current = false;
    if (text.trim() === "") return onCommit(null);
    const v = parse(text);
    if (v === null) setText(shown);
    else onCommit(v);
  };
  return (
    <span className="kdx-number" data-disabled={disabled || undefined} style={width ? { width } : undefined}>
      <input
        className="kdx-textbox"
        type="text"
        inputMode="decimal"
        value={text}
        disabled={disabled}
        aria-label={label}
        placeholder={placeholder}
        spellCheck={false}
        onChange={(e) => {
          editing.current = true;
          setText(e.target.value);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          else if (step && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
            e.preventDefault();
            editing.current = false;
            step(e.key === "ArrowUp" ? 1 : -1);
          }
        }}
      />
      {suffix && <span className="kdx-suffix">{suffix}</span>}
      {step && !disabled && (
        <span className="kdx-stepper" aria-hidden="true">
          <button type="button" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => step(1)}>
            <svg width="8" height="5" viewBox="0 0 8 5"><path d="M1 4l3-3 3 3" fill="none" stroke="currentColor" strokeWidth="1.3" /></svg>
          </button>
          <button type="button" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => step(-1)}>
            <svg width="8" height="5" viewBox="0 0 8 5"><path d="M1 1l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.3" /></svg>
          </button>
        </span>
      )}
    </span>
  );
}

/** A plain number (size in points, counts, percentages). */
export function NumberInput({ value, onChange, min, max, step = 1, disabled, width = 96, label, suffix, decimals = 2, placeholder }: { value: number | null; onChange: (v: number | null) => void; min?: number; max?: number; step?: number; disabled?: boolean; width?: number; label?: string; suffix?: ReactNode; decimals?: number; placeholder?: string }) {
  const round = (v: number) => Math.round(v * 10 ** decimals) / 10 ** decimals;
  const set = (v: number | null) => onChange(v === null ? null : round(clamp(v, min, max)));
  return (
    <Committing
      shown={value === null ? "" : String(round(value))}
      parse={parseNumber}
      onCommit={set}
      step={(dir) => set((value ?? min ?? 0) + dir * step)}
      disabled={disabled}
      width={width}
      label={label}
      suffix={suffix}
      placeholder={placeholder}
    />
  );
}

/** A length in points shown in the user's unit (or `unit`); typed units convert ("2 cm" in an inch field). */
export function MeasureInput({ value, onChange, unit, min, max, step, disabled, width = 104, label, auto, placeholder }: { value: number | null; onChange: (v: number | null) => void; unit?: Unit; min?: number; max?: number; step?: number; disabled?: boolean; width?: number; label?: string; /** Text shown for `value === -1` ("Auto"). */ auto?: string; placeholder?: string }) {
  const u = unit ?? lengthUnit();
  const stepPt = step ?? (u === "in" ? 7.2 : u === "cm" ? 72 / 25.4 : u === "mm" ? 72 / 25.4 : 1);
  const set = (v: number | null) => onChange(v === null ? null : clamp(v, min, max));
  const isAuto = auto !== undefined && value === -1;
  return (
    <Committing
      shown={isAuto ? auto! : value === null ? "" : formatLength(value, u)}
      parse={(t) => (auto && t.trim().toLowerCase() === auto.toLowerCase() ? -1 : parseLength(t, u))}
      onCommit={set}
      step={(dir) => {
        if (isAuto) return set(dir > 0 ? 0 : -1);
        const next = (value ?? min ?? 0) + dir * stepPt;
        if (auto !== undefined && next < 0) return onChange(-1);
        set(Math.round(next * 100) / 100);
      }}
      disabled={disabled}
      width={width}
      label={label}
      placeholder={placeholder}
    />
  );
}

export type Option<T extends string | number = string> = T | [T, ReactNode] | { value: T; label: ReactNode; disabled?: boolean };
const opt = <T extends string | number>(o: Option<T>) => (Array.isArray(o) ? { value: o[0], label: o[1] } : typeof o === "object" ? o : { value: o, label: String(o) });

/** A pop-up menu. `value: null` shows a blank (mixed) entry. */
export function Select<T extends string | number = string>({ value, options, onChange, disabled, width, label, id }: { value: T | null; options: Option<T>[]; onChange: (v: T) => void; disabled?: boolean; width?: number | string; label?: string; id?: string }) {
  const list = options.map(opt);
  const numeric = list.length > 0 && typeof list[0].value === "number";
  return (
    <select
      id={id}
      className="kdx-select"
      value={value === null ? "" : String(value)}
      disabled={disabled}
      aria-label={label}
      style={width !== undefined ? { width } : undefined}
      onChange={(e) => onChange((numeric ? Number(e.target.value) : e.target.value) as T)}
    >
      {value === null && <option value="" />}
      {list.map((o) => (
        <option key={String(o.value)} value={String(o.value)} disabled={"disabled" in o ? (o as { disabled?: boolean }).disabled : undefined}>
          {typeof o.label === "string" ? o.label : String(o.value)}
        </option>
      ))}
    </select>
  );
}

/** A combo box: free text with suggestions (font names, sizes, styles). */
export function Combo({ value, onChange, options, disabled, width, label, placeholder }: { value: string; onChange: (v: string) => void; options: string[]; disabled?: boolean; width?: number | string; label?: string; placeholder?: string }) {
  const id = useId();
  return (
    <>
      <input className="kdx-textbox" list={id} value={value} disabled={disabled} aria-label={label} placeholder={placeholder} spellCheck={false} style={width !== undefined ? { width } : undefined} onChange={(e) => onChange(e.target.value)} />
      <datalist id={id}>
        {options.map((o) => (
          <option key={o} value={o} />
        ))}
      </datalist>
    </>
  );
}

/** A check box; `checked: null` is mixed (shown as a dash; a click turns it on). */
export function Check({ checked, onChange, label, disabled, hint }: { checked: boolean | null; onChange: (v: boolean) => void; label: ReactNode; disabled?: boolean; hint?: ReactNode }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = checked === null;
  }, [checked]);
  return (
    <label className="kdx-check" data-disabled={disabled || undefined}>
      <input ref={ref} type="checkbox" checked={checked === true} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
    </label>
  );
}

/** Radio buttons, in a column or a row. */
export function Radios<T extends string | number>({ value, options, onChange, row, disabled, name }: { value: T | null; options: Option<T>[]; onChange: (v: T) => void; row?: boolean; disabled?: boolean; name?: string }) {
  const auto = useId();
  return (
    <div className="kdx-radios" data-row={row || undefined} role="radiogroup">
      {options.map(opt).map((o) => (
        <label key={String(o.value)} className="kdx-check" data-disabled={disabled || ("disabled" in o && (o as { disabled?: boolean }).disabled) || undefined}>
          <input type="radio" name={name ?? auto} checked={value === o.value} disabled={disabled || ("disabled" in o ? (o as { disabled?: boolean }).disabled : false)} onChange={() => onChange(o.value)} />
          <span>{o.label}</span>
        </label>
      ))}
    </div>
  );
}

/** A segmented choice (alignment, orientation, kinds). */
export function Segmented<T extends string | number>({ value, options, onChange, disabled, label }: { value: T | null; options: Option<T>[]; onChange: (v: T) => void; disabled?: boolean; label?: string }) {
  return (
    <div className="kdx-segmented" role="radiogroup" aria-label={label}>
      {options.map(opt).map((o) => (
        <button key={String(o.value)} type="button" role="radio" aria-checked={value === o.value} disabled={disabled} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A scrolling single-selection list (styles, bookmarks, fields, symbols' recents…). Double-click or ↩ activates. */
export function ListBox<T extends string | number>({ items, value, onChange, onActivate, height = 180, label, render, empty }: { items: { value: T; label: ReactNode; detail?: ReactNode; disabled?: boolean }[]; value: T | null; onChange: (v: T) => void; onActivate?: (v: T) => void; height?: number; label?: string; render?: (item: { value: T; label: ReactNode }) => ReactNode; empty?: ReactNode }) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [value]);
  return (
    <div
      ref={list}
      className="kdx-list"
      role="listbox"
      aria-label={label}
      tabIndex={0}
      data-enter-own={onActivate ? true : undefined}
      style={{ height }}
      onKeyDown={(e) => {
        const i = items.findIndex((x) => x.value === value);
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          const next = items[clamp(i + (e.key === "ArrowDown" ? 1 : -1), 0, items.length - 1)];
          if (next) onChange(next.value);
        } else if (e.key === "Enter" && onActivate && value !== null) {
          e.preventDefault();
          e.stopPropagation();
          onActivate(value);
        }
      }}
    >
      {items.length === 0 && empty && <div className="kdx-list-empty">{empty}</div>}
      {items.map((it) => (
        <div
          key={String(it.value)}
          role="option"
          aria-selected={it.value === value}
          aria-disabled={it.disabled || undefined}
          className="kdx-list-item"
          onMouseDown={() => !it.disabled && onChange(it.value)}
          onDoubleClick={() => !it.disabled && onActivate?.(it.value)}
        >
          {render ? render(it) : <span>{it.label}</span>}
          {it.detail && <small>{it.detail}</small>}
        </div>
      ))}
    </div>
  );
}
