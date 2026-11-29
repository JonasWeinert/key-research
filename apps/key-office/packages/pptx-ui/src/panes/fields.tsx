// Small controls PowerPoint's panes add to the kit's rows: a slider with a number that applies once
// a drag ends, and a section heading over a raised group of rows.
import { useState, type ReactNode } from "react";
import { NumField, Row } from "@key/office-kit/dialogs/form";
import { PaneSection } from "@key/office-kit/panes/kit";
import { ShapeGroup } from "@key/office-kit/panes/fill-line";

/** A titled raised group of rows (one Format Shape section). */
export function Group({ title, aside, children }: { title?: ReactNode; aside?: ReactNode; children: ReactNode }) {
  return (
    <PaneSection title={title} aside={aside}>
      <ShapeGroup>{children}</ShapeGroup>
    </PaneSection>
  );
}

/** A value as a slider and a number box; a drag applies once, when it ends. */
export function SliderRow({ label, value, min, max, step = 1, unit, digits = 0, disabled, onCommit }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; digits?: number; disabled?: boolean; onCommit: (v: number) => void }) {
  const [drag, setDrag] = useState<number | null>(null);
  const shown = drag ?? value;
  const commit = (v: number) => {
    setDrag(null);
    const c = Math.min(max, Math.max(min, v));
    if (c !== value) onCommit(c);
  };
  return (
    <Row label={label} disabled={disabled}>
      <input
        type="range"
        className="kdxp-shape-range"
        min={min}
        max={max}
        step={step}
        value={shown}
        disabled={disabled}
        aria-label={label}
        onChange={(e) => setDrag(Number(e.target.value))}
        onPointerUp={(e) => commit(Number((e.target as HTMLInputElement).value))}
        onKeyUp={(e) => commit(Number((e.target as HTMLInputElement).value))}
      />
      <NumField value={shown} onChange={commit} min={min} max={max} step={step} unit={unit} digits={digits} width={48} disabled={disabled} />
    </Row>
  );
}

/** A row of small toggle buttons, one pressed (PowerPoint's preset strips). */
export function Strip<T extends string | number>({ label, value, options, onPick }: { label: string; value: T | null; options: { value: T; label: string; face?: ReactNode }[]; onPick: (v: T) => void }) {
  return (
    <div className="kpxp-strip" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.value)} type="button" className="kpxp-strip-item" aria-pressed={o.value === value} title={o.label} aria-label={o.label} onClick={() => onPick(o.value)}>
          {o.face ?? o.label}
        </button>
      ))}
    </div>
  );
}
