// The file view's inline error banner (ui-standards: Error): what happened, above the content it
// concerns, with at most one action.
import type { ReactNode } from "react";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";

export function FileBanner({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div role="alert" className="kx-file-banner">
      <Icon name="warning" size={16} />
      <span>{children}</span>
      {action}
    </div>
  );
}
