// The sheet vocabulary every sheet shares (docs/design/ui-standards.md, "Sheets"), on the
// `.key-property-editor` frame shown by `GlobalDrawer presentation="sheet"`:
//
//   <form className="key-property-editor" role="dialog" aria-label="…">
//     <SheetHeader title="…" subtitle="…" onClose={close} />
//     <div className="key-property-body">…</div>
//     <SheetFooter leading={<Button variant="ghost">Clear</Button>}>
//       <Button onClick={close}>Cancel</Button>
//       <Button type="submit" variant="primary">Save</Button>
//     </SheetFooter>
//   </form>
//
// The header is a centred title with an optional subtitle and a trailing close button; the
// footer is a hairline bar with secondary actions on the leading edge, then Cancel, then the
// one default (primary) button.
import type { ReactNode } from "react";
import { Icon } from "./icons";

export function SheetHeader({ title, subtitle, onClose, closeLabel = "Close", closeDisabled, children }: {
  title: ReactNode;
  subtitle?: ReactNode;
  onClose?: () => void;
  closeLabel?: string;
  closeDisabled?: boolean;
  children?: ReactNode;
}) {
  return (
    <header>
      <h2>{title}</h2>
      {subtitle && <p>{subtitle}</p>}
      {children}
      {onClose && (
        <button type="button" className="kx-sheet-close" aria-label={closeLabel} disabled={closeDisabled} onClick={onClose}>
          <Icon name="close" size={10} />
        </button>
      )}
    </header>
  );
}

export function SheetFooter({ leading, children }: { leading?: ReactNode; children: ReactNode }) {
  return (
    <footer>
      {leading}
      <span className="kx-footer-spacer" />
      {children}
    </footer>
  );
}
