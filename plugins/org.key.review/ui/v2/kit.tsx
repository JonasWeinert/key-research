// The small pieces every review panel shares, on the design system's primitives and the shell's
// sheet and popover hosts: a loader that keeps its error, a sheet frame (title, body, footer), a
// command menu, a text segmented control, an empty state, a banner and a status capsule.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../../../../apps/key-office/packages/design-system/src";
import { Popover } from "../../../../apps/key-office/apps/key/src/renderer/shell-kit";
import { GlobalDrawer } from "../../../../apps/key-office/apps/key/src/renderer/GlobalDrawer";
import { Icon, type IconName } from "../../../../apps/key-office/apps/key/src/renderer/icons";
import { errorText, isPlanned } from "./model";

/** Loads `run` when its deps change; keeps the last value while reloading and the error. */
export function useLoad<T>(run: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ value?: T; error?: unknown; loading: boolean }>({ loading: true });
  const seq = useRef(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const load = useCallback(run, deps);
  const reload = useCallback(() => {
    const id = ++seq.current;
    setState((s) => ({ ...s, loading: true }));
    load().then(
      (value) => id === seq.current && setState({ value, loading: false }),
      (error) => id === seq.current && setState((s) => ({ value: s.value, error, loading: false })),
    );
  }, [load]);
  useEffect(reload, [reload]);
  return { ...state, reload, set: (value: T) => setState({ value, loading: false }) };
}

/** A sheet dropped from the window: a centred title (and subtitle), the body and a footer with
 *  secondary actions leading, then Cancel and the default button. Esc closes (the host). */
export function Sheet({ title, subtitle, onClose, children, footer, leading, wide, busy, view }: {
  title: string;
  subtitle?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  leading?: ReactNode;
  wide?: boolean;
  busy?: boolean;
  view?: string;
}) {
  return (
    <GlobalDrawer presentation="sheet" label={title} onClose={onClose} busy={busy}>
      <div className="kx-review-sheet" data-wide={wide || undefined} data-modal-view={view}>
        <header className="kx-review-sheet-head">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
        </header>
        <div className="kx-review-sheet-body">{children}</div>
        {(footer || leading) && (
          <footer className="kx-review-sheet-foot">
            {leading && <span className="kx-review-sheet-leading">{leading}</span>}
            <span className="kx-review-spacer" />
            {footer}
          </footer>
        )}
        {/* Last in the DOM so the first field, not the close button, takes the initial focus. */}
        <button type="button" className="kx-review-icon kx-review-sheet-close" aria-label="Close" title="Close" onClick={onClose}>
          <Icon name="close" size={14} />
        </button>
      </div>
    </GlobalDrawer>
  );
}

export interface MenuItem {
  label: string;
  icon?: IconName;
  run: () => void;
  danger?: boolean;
  disabled?: boolean;
  hint?: string;
  checked?: boolean;
}
/** A toolbar button that opens a menu of commands (`null` is a separator). */
export function MenuButton({ label, icon = "more", items, children, width = 260 }: { label: string; icon?: IconName; items: (MenuItem | null)[]; children?: ReactNode; width?: number }) {
  const [anchor, setAnchor] = useState<Element>();
  return (
    <>
      <button
        type="button"
        className={children ? "kx-review-button" : "kx-review-icon"}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={!!anchor}
        onClick={(e) => setAnchor(anchor ? undefined : e.currentTarget)}
      >
        {icon && <Icon name={icon} size={16} />}
        {children}
        {children && <Icon name="chevronDown" size={12} />}
      </button>
      {anchor && (
        <Popover anchor={anchor} onClose={() => setAnchor(undefined)} label={label} width={width} className="kx-review-menu">
          <div role="menu" aria-label={label}>
            {items.map((item, i) =>
              item ? (
                <button
                  key={`${item.label}-${i}`}
                  type="button"
                  role={item.checked === undefined ? "menuitem" : "menuitemcheckbox"}
                  aria-checked={item.checked}
                  disabled={item.disabled}
                  data-danger={item.danger || undefined}
                  onClick={() => {
                    setAnchor(undefined);
                    item.run();
                  }}
                >
                  <span className="kx-review-menu-icon">{item.checked ? <Icon name="check" size={14} /> : item.icon && item.checked === undefined ? <Icon name={item.icon} size={16} /> : null}</span>
                  <span className="kx-truncate">{item.label}</span>
                  {item.hint && <kbd>{item.hint}</kbd>}
                </button>
              ) : (
                <hr key={`sep-${i}`} />
              ),
            )}
          </div>
        </Popover>
      )}
    </>
  );
}

/** A text segmented control (one choice). */
export function Segmented<T extends string>({ label, value, options, onChange, size = "default" }: { label: string; value: T; options: { id: T; label: string; title?: string; disabled?: boolean }[]; onChange: (v: T) => void; size?: "default" | "small" }) {
  return (
    <div className="kx-review-segmented" role="radiogroup" aria-label={label} data-size={size}>
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={value === o.id} disabled={o.disabled} title={o.title} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A quiet button, or the view's one primary (`primary`). */
export function Btn({ children, icon, primary, danger, quiet, small, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { icon?: IconName; primary?: boolean; danger?: boolean; quiet?: boolean; small?: boolean }) {
  return (
    <Button type="button" variant={primary ? "primary" : danger ? "danger" : quiet ? "ghost" : "secondary"} size={small ? "compact" : "default"} {...rest} className={`kx-review-btn ${rest.className ?? ""}`}>
      {icon && <Icon name={icon} size={small ? 12 : 14} />}
      {children}
    </Button>
  );
}

/** One centred block: an icon tile, a title, a line or two and at most one button. */
export function Empty({ icon = "checklist", title, children, action }: { icon?: IconName; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="kx-review-empty">
      <span className="kx-review-empty-icon">
        <Icon name={icon} size={20} />
      </span>
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

/** An inline banner above the content it is about: an error, a planned step or a note. */
export function Banner({ tone = "error", children, action }: { tone?: "error" | "warning" | "info"; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="kx-review-banner" data-tone={tone} role={tone === "error" ? "alert" : "status"}>
      <Icon name={tone === "info" ? "info" : "warning"} size={16} />
      <span>{children}</span>
      {action}
    </div>
  );
}
/** The banner for a failed load: "Not available yet" (planned) or the error, with Retry. */
export function LoadError({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <Banner tone={isPlanned(error) ? "info" : "error"} action={retry && !isPlanned(error) ? <Btn small onClick={retry}>Retry</Btn> : undefined}>
      {errorText(error)}
    </Banner>
  );
}

/** A status capsule (stage, decision, judgement). */
export function Capsule({ tone = "grey", children, title }: { tone?: "grey" | "green" | "amber" | "red" | "accent" | "indigo"; children: ReactNode; title?: string }) {
  return (
    <span className="kx-review-capsule" data-tone={tone} title={title}>
      {children}
    </span>
  );
}

export const Kbd = ({ children }: { children: ReactNode }) => <kbd className="kx-review-kbd">{children}</kbd>;

/** A labelled number in a strip of counts. */
export function Stat({ label, value, tone, onClick }: { label: string; value: number | string; tone?: "accent" | "amber" | "red"; onClick?: () => void }) {
  const body = (
    <>
      <strong data-tone={tone}>{typeof value === "number" ? value.toLocaleString() : value}</strong>
      <span className="kx-truncate">{label}</span>
    </>
  );
  return onClick ? (
    <button type="button" className="kx-review-stat" onClick={onClick}>
      {body}
    </button>
  ) : (
    <div className="kx-review-stat">{body}</div>
  );
}
