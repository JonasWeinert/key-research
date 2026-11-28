// The frame every editor dialog uses: a Key sheet hanging under the title bar (or centred), with a
// title, an optional tab strip, a scrolling body and a footer of buttons. Escape cancels, ⌘↩ and ↩
// in a single-line field run the default button. Sheets opened over a sheet stack on top.
import type { ReactNode } from "react";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./dialogs.css";

export interface SheetProps {
  title: ReactNode;
  /** A line under the title. */
  subtitle?: ReactNode;
  /** Preferred width in px (default 520; capped to the window). */
  width?: number;
  /** "sheet" hangs from the top (default); "dialog" is centred; "window" is large. */
  presentation?: "sheet" | "dialog" | "window";
  /** Tabs shown under the title. */
  tabs?: { id: string; label: ReactNode; disabled?: boolean }[];
  tab?: string;
  onTab?: (id: string) => void;
  /** Runs the default button; the sheet stays open while it runs and shows its error if it throws. */
  onOk?: () => void | Promise<void>;
  okLabel?: ReactNode;
  okDisabled?: boolean;
  /** Hides Cancel (message boxes with one button). */
  noCancel?: boolean;
  cancelLabel?: ReactNode;
  /** Closes without acting (Cancel, Escape, the close button). */
  close: () => void;
  /** Buttons at the footer's start (Set As Default, Text Effects…, Delete). */
  footerStart?: ReactNode;
  /** Buttons before Cancel (Apply, Find Next…). */
  footerEnd?: ReactNode;
  /** An error shown above the footer (cleared when the sheet changes it). */
  error?: string | null;
  /** Body without padding (lists that run edge to edge). */
  flush?: boolean;
  children: ReactNode;
  /** Data attribute for tests and styling hooks. */
  name?: string;
}

let depth = 0;

export function Sheet(props: SheetProps) {
  const { title, subtitle, width = 520, presentation = "sheet", tabs, tab, onTab, onOk, okLabel = "OK", okDisabled, noCancel, cancelLabel = "Cancel", close, footerStart, footerEnd, flush, children, name } = props;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [level] = useState(() => ++depth);
  useEffect(() => () => void depth--, []);

  const ok = async () => {
    if (!onOk || okDisabled || busy) return;
    setError(null);
    setBusy(true);
    try {
      await onOk();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const okRef = useRef(ok);
  okRef.current = ok;
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    const el = panel.current;
    if (!el) return;
    const previous = document.activeElement as HTMLElement | null;
    const first = el.querySelector<HTMLElement>("[data-autofocus], .kdx-body input:not([disabled]), .kdx-body select, .kdx-body textarea, .kdx-body button");
    (first ?? el).focus({ preventScroll: true });
    if (first instanceof HTMLInputElement && first.type === "text") first.select();
    return () => previous?.focus?.({ preventScroll: true });
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeRef.current();
    } else if (e.key === "Enter") {
      const t = e.target as HTMLElement;
      const multiline = t instanceof HTMLTextAreaElement || t.isContentEditable || t.closest("[data-enter-own]");
      const button = t instanceof HTMLButtonElement || t.getAttribute("role") === "option";
      if (e.metaKey || (!multiline && !button)) {
        e.preventDefault();
        e.stopPropagation();
        // After the field's own Enter commit has rendered, so OK sees the committed value.
        setTimeout(() => void okRef.current(), 0);
      }
    }
    // Keys stay in the sheet: the canvas's input sink never sees them.
    e.stopPropagation();
  };

  const shownError = props.error ?? error;
  return createPortal(
    <div className="kdx-dialog-backdrop" data-level={level} onMouseDown={(e) => e.target === e.currentTarget && e.preventDefault()}>
      <div
        ref={panel}
        className="kdx-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-presentation={presentation}
        data-dialog={name}
        style={{ ["--kdx-dialog-width" as string]: `${width}px` }}
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <header className="kdx-header">
          <h2 id={titleId}>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
          <button type="button" className="kdx-close" aria-label="Close" onClick={close}>
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
              <path d="M1.5 1.5l7 7M8.5 1.5l-7 7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
          {tabs && tabs.length > 1 && <Tabs tabs={tabs} value={tab ?? tabs[0].id} onChange={(id) => onTab?.(id)} />}
        </header>
        <div className="kdx-body" data-flush={flush || undefined}>
          {children}
        </div>
        {shownError && (
          <div className="kdx-error" role="alert">
            {shownError}
          </div>
        )}
        <footer className="kdx-footer">
          {footerStart}
          <span className="kdx-spacer" />
          {footerEnd}
          {!noCancel && (
            <button type="button" className="kdx-button" onClick={close}>
              {cancelLabel}
            </button>
          )}
          {onOk && (
            <button type="button" className="kdx-button" data-variant="primary" disabled={okDisabled || busy} aria-busy={busy || undefined} onClick={() => void ok()}>
              {okLabel}
            </button>
          )}
        </footer>
      </div>
    </div>,
    document.body,
  );
}

/** Segmented tab strip (Font: Font | Advanced; Paragraph: Indents and Spacing | Line and Page Breaks…). */
export function Tabs({ tabs, value, onChange }: { tabs: { id: string; label: ReactNode; disabled?: boolean }[]; value: string; onChange: (id: string) => void }) {
  return (
    <div className="kdx-tabs" role="tablist">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={t.id === value}
          disabled={t.disabled}
          onClick={() => onChange(t.id)}
          onKeyDown={(e) => {
            if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
            const i = tabs.findIndex((x) => x.id === value);
            const next = tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
            onChange(next.id);
          }}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

/** A titled group of rows (Key's form section: a caption over a card). */
export function Section({ title, children, aside, plain }: { title?: ReactNode; children: ReactNode; aside?: ReactNode; plain?: boolean }) {
  return (
    <section className="kdx-section">
      {(title || aside) && (
        <h3>
          <span>{title}</span>
          {aside}
        </h3>
      )}
      <div className={plain ? "kdx-plain" : "kdx-group"}>{children}</div>
    </section>
  );
}

/** A label and its control on one line. */
export function Row({ label, children, hint, disabled, htmlFor }: { label?: ReactNode; children: ReactNode; hint?: ReactNode; disabled?: boolean; htmlFor?: string }) {
  return (
    <div className="kdx-row" data-disabled={disabled || undefined}>
      {label !== undefined && (
        <label className="kdx-row-label" htmlFor={htmlFor}>
          {label}
          {hint && <small>{hint}</small>}
        </label>
      )}
      <div className="kdx-row-control">{children}</div>
    </div>
  );
}

/** A label stacked over its control, for dense grids (Indentation: Left / Right / Special / By). */
export function Field({ label, children, disabled, wide }: { label: ReactNode; children: ReactNode; disabled?: boolean; wide?: boolean }) {
  return (
    <label className="kdx-field" data-disabled={disabled || undefined} data-wide={wide || undefined}>
      <span>{label}</span>
      {children}
    </label>
  );
}

/** A grid of `Field`s or sections, `cols` across (collapses to one column on narrow sheets). */
export function Grid({ cols = 2, children, gap }: { cols?: number; children: ReactNode; gap?: number }) {
  return (
    <div className="kdx-grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gap }}>
      {children}
    </div>
  );
}

/** Side by side columns of arbitrary content. */
export function Columns({ children, template }: { children: ReactNode; template?: string }) {
  return (
    <div className="kdx-columns" style={template ? { gridTemplateColumns: template } : undefined}>
      {children}
    </div>
  );
}

/** A secondary note under a section. */
export function Note({ children, tone }: { children: ReactNode; tone?: "warning" | "error" }) {
  return (
    <p className="kdx-note" data-tone={tone}>
      {children}
    </p>
  );
}

/** A plain footer/body button in Key's style. */
export function Button({ children, onClick, disabled, variant, title, type = "button", pressed }: { children: ReactNode; onClick?: () => void; disabled?: boolean; variant?: "primary" | "danger" | "ghost"; title?: string; type?: "button" | "submit"; pressed?: boolean }) {
  return (
    <button type={type} className="kdx-button" data-variant={variant} disabled={disabled} title={title} aria-pressed={pressed} onClick={onClick}>
      {children}
    </button>
  );
}
