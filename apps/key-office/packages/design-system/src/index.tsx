// Key adaptations of beUI's MIT primitives. See PROVENANCE.md and BEUI-LICENSE.txt.
import React, {
  cloneElement,
  isValidElement,
  forwardRef,
  useId,
  useState,
  type ComponentPropsWithoutRef,
  type ReactNode,
} from "react";
export const motionTokens = {
  easeOut: [0.16, 1, 0.3, 1] as const,
  panel: { type: "spring", stiffness: 420, damping: 40, mass: 0.5 } as const,
  layout: { type: "spring", stiffness: 360, damping: 32, mass: 0.6 } as const,
};
const cls = (base: string, extra?: string) =>
  `${base}${extra ? " " + extra : ""}`;
type Density = "compact" | "default";
export type ButtonProps = ComponentPropsWithoutRef<"button"> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "compact" | "default" | "large" | "icon";
  density?: Density;
  loading?: boolean;
};
function ButtonWaiting() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" strokeLinecap="round" className="kui-wait" aria-hidden="true" focusable="false">
      <circle cx="8" cy="8" r="5.75" stroke="currentColor" opacity="0.16" strokeWidth="1.6" />
      <path d="M8 2.25A5.75 5.75 0 0 1 13.75 8" stroke="var(--kx-glyph-caret, currentColor)" strokeWidth="1.6" className="kui-wait-arc" />
    </svg>
  );
}

function DisclosureChevron({ open }: { open: boolean }) {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.73" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={open ? "M3.5 6L8 10.5L12.5 6" : "M6 3.5L10.5 8L6 12.5"} />
    </svg>
  );
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  function Button(
    {
      className,
      variant,
      size,
      density,
      loading,
      disabled,
      children,
      ...props
    },
    ref,
  ) {
    return (
      <button
        {...props}
        ref={ref}
        className={cls("kui-button", className)}
        data-variant={variant}
        data-size={size || density || "default"}
        aria-busy={loading || undefined}
        disabled={disabled || loading}
      >
        {loading && <ButtonWaiting />}
        {children}
      </button>
    );
  },
);
export const Input = forwardRef<
  HTMLInputElement,
  ComponentPropsWithoutRef<"input"> & { density?: Density }
>(function Input({ className, density = "default", ...props }, ref) {
  return (
    <input
      {...props}
      ref={ref}
      className={cls("kui-input", className)}
      data-density={density}
    />
  );
});
export const Textarea = forwardRef<
  HTMLTextAreaElement,
  ComponentPropsWithoutRef<"textarea"> & { density?: Density }
>(function Textarea({ className, density = "default", ...props }, ref) {
  return (
    <textarea
      {...props}
      ref={ref}
      className={cls("kui-textarea", className)}
      data-density={density}
    />
  );
});
export const Select = forwardRef<
  HTMLSelectElement,
  ComponentPropsWithoutRef<"select"> & { density?: Density }
>(function Select({ className, density = "default", ...props }, ref) {
  return (
    <select
      {...props}
      ref={ref}
      className={cls("kui-select", className)}
      data-density={density}
    />
  );
});
export function Surface({
  className,
  tone = "default",
  ...props
}: ComponentPropsWithoutRef<"div"> & {
  tone?: "default" | "quiet" | "raised";
}) {
  return (
    <div
      {...props}
      className={cls("kui-surface", className)}
      data-tone={tone}
    />
  );
}
export function Badge({
  className,
  tone = "neutral",
  ...props
}: ComponentPropsWithoutRef<"span"> & {
  tone?: "neutral" | "info" | "success" | "warning" | "danger";
}) {
  return (
    <span {...props} className={cls("kui-badge", className)} data-tone={tone} />
  );
}
export function Field({
  label,
  help,
  error,
  children,
  htmlFor,
  className,
}: {
  label: ReactNode;
  help?: ReactNode;
  error?: ReactNode;
  children: ReactNode;
  htmlFor?: string;
  className?: string;
}) {
  const generated = useId(),
    hintId = generated + "-hint";
  const control = isValidElement<Record<string, unknown>>(children)
    ? cloneElement(children, {
        "aria-describedby":
          [
            children.props["aria-describedby"],
            help || error ? hintId : undefined,
          ]
            .filter(Boolean)
            .join(" ") || undefined,
        "aria-invalid": error ? true : children.props["aria-invalid"],
      })
    : children;
  return (
    <div className={cls("kui-field", className)}>
      <label htmlFor={htmlFor}>
        <span className="kui-field-label">{label}</span>
        {control}
      </label>
      {error ? (
        <span id={hintId} className="kui-field-error" role="alert">
          {error}
        </span>
      ) : help ? (
        <span id={hintId} className="kui-field-help">
          {help}
        </span>
      ) : null}
    </div>
  );
}
export function Progress({
  value,
  max = 100,
  label,
}: {
  value?: number;
  max?: number;
  label: string;
}) {
  return (
    <div className="kui-progress">
      <span>{label}</span>
      <progress aria-label={label} value={value} max={max} />
    </div>
  );
}
export function EmptyState({
  title,
  children,
  action,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <Surface tone="quiet" className="kui-empty">
      <strong>{title}</strong>
      {children && <p>{children}</p>}
      {action}
    </Surface>
  );
}
export function Skeleton({
  className,
  ...props
}: ComponentPropsWithoutRef<"div">) {
  return (
    <div
      {...props}
      className={cls("kui-skeleton", className)}
      aria-hidden="true"
    />
  );
}
export function Disclosure({
  title,
  children,
  defaultOpen = false,
}: {
  title: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen),
    id = useId();
  return (
    <section className="kui-disclosure">
      <Button
        type="button"
        variant="ghost"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
      >
        <DisclosureChevron open={open} />
        {title}
      </Button>
      <div id={id} hidden={!open}>
        {children}
      </div>
    </section>
  );
}
export { Checkbox, ListCheckbox } from "./Checkbox";

/* Layout primitives (docs/design/ui-standards.md). They carry the spacing, row and header rules so
   views stop re-deriving them: a list whose hovered or selected row is a full-bleed band, a
   section header, a toolbar of 28px controls and a label/value field row. */
type Tag = "div" | "ul" | "ol" | "section" | "header" | "nav";
export type ListProps = ComponentPropsWithoutRef<"div"> & {
  as?: Tag;
  /** Hairline separators between rows (two-line rows); plain bands otherwise. */
  separators?: boolean;
  density?: "compact" | "default";
};
export function List({ as: As = "div", separators, density = "default", className, ...props }: ListProps) {
  const Element = As as "div";
  return <Element {...props} className={cls("kui-list", className)} data-separators={separators || undefined} data-density={density} />;
}
export type ListRowProps = ComponentPropsWithoutRef<"div"> & {
  as?: "div" | "li" | "button" | "a";
  selected?: boolean;
  leading?: ReactNode;
  trailing?: ReactNode;
  /** Second line under the title (two-line rows are 44px). */
  detail?: ReactNode;
  /** "top" pins the leading icon to the first line, for rows whose detail wraps. */
  align?: "center" | "top";
};
export function ListRow({ as: As = "div", selected, leading, trailing, detail, align, className, children, ...props }: ListRowProps) {
  const Element = As as "div";
  return (
    <Element {...props} className={cls("kui-row", className)} data-selected={selected || undefined} data-double={detail ? true : undefined} data-align={align === "top" ? "top" : undefined}>
      {leading && <span className="kui-row-leading">{leading}</span>}
      <span className="kui-row-text">
        <span className="kui-row-title">{children}</span>
        {detail && <span className="kui-row-detail">{detail}</span>}
      </span>
      {trailing && <span className="kui-row-trailing">{trailing}</span>}
    </Element>
  );
}
export function SectionHeader({ title, count, actions, className, ...props }: Omit<ComponentPropsWithoutRef<"div">, "title"> & { title: ReactNode; count?: number; actions?: ReactNode }) {
  return (
    <div {...props} className={cls("kui-section-header", className)}>
      <h3>{title}{count !== undefined && <span className="kui-section-count">{count}</span>}</h3>
      {actions && <span className="kui-section-actions">{actions}</span>}
    </div>
  );
}
export function Toolbar({ className, leading, trailing, children, ...props }: ComponentPropsWithoutRef<"div"> & { leading?: ReactNode; trailing?: ReactNode }) {
  return (
    <div role="toolbar" {...props} className={cls("kui-toolbar", className)}>
      {leading && <span className="kui-toolbar-group">{leading}</span>}
      {children && <span className="kui-toolbar-group kui-toolbar-main">{children}</span>}
      {trailing && <span className="kui-toolbar-group kui-toolbar-trailing">{trailing}</span>}
    </div>
  );
}
export function FieldRow({ label, hint, htmlFor, className, children, ...props }: Omit<ComponentPropsWithoutRef<"div">, "title"> & { label: ReactNode; hint?: ReactNode; htmlFor?: string }) {
  return (
    <div {...props} className={cls("kui-field-row", className)}>
      <span className="kui-field-row-label">
        {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : label}
        {hint && <small>{hint}</small>}
      </span>
      <span className="kui-field-row-control">{children}</span>
    </div>
  );
}
export { anchorTo, anchorDetailsMenus, liveAnchor, useAnchoredOverlay, type Anchor, type AnchorOptions, type Placement } from "./anchored";
export { showFullTextOnHover } from "./truncation";
export { ChipRow, OverflowItem, OverflowMenu, OverflowTabs, OverflowToolbar, PANE_TIERS, paneTier, trackPaneTiers, usePaneTier, type Chip, type OverflowEntry, type OverflowTab, type PaneTier } from "./overflow";
export { announce, LiveRegions, useRovingTabIndex, useListboxNav, FocusScope, useVirtualA11y, usePrefersReducedMotion, rovingNext, typeahead, virtualA11y, type Orientation } from "./a11y";
