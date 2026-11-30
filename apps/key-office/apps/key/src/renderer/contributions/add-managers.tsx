// The Add sheet's reference managers (a shell contribution point): each tile and the panel it
// opens. Zotero, EndNote and the .bib link come from their plugins (org.key.zotero,
// org.key.endnote, org.key.bibtex) and leave with them; the library adds the ones that only
// export a file (add-manager-panels.tsx). The Add sheet (AddSheet.tsx) draws them in `order`.
// Also the small pieces every panel is built from.
import { Button } from "@key/design-system";
import type { ReactNode } from "react";
import type { Invoke } from "../library-api";
import type { IconName } from "../icons";
import { shellUi } from "../actions-shell";
import { ContributionPoint, useContributionPoint, type PluginId } from "./registry";

/** A tile: a short badge (initials, never a logo), a name, what Key offers and the panel's title. */
export interface AddManager {
  id: string;
  order: number;
  badge: string;
  name: string;
  detail: string;
  title: string;
  /** An icon in place of the badge. */
  icon?: IconName;
}
export interface PanelProps {
  invoke: Invoke;
  workspaceId: string;
  collectionId?: string;
  /** A dropped file the panel starts from (an EndNote library, a .bib file). */
  path?: string;
  /** Closes the Add sheet, for a panel that goes on in a sheet of its own (Zotero's). */
  onLeave: () => void;
  /** Opens the import preview for an exported file (the Add sheet closes). */
  onImportFile: (path?: string) => void;
  onBusy: (busy: boolean) => void;
}
export interface AddManagerPanel {
  Panel: (props: PanelProps) => ReactNode;
  /** Whether a dropped path is this manager's to open (`open`: its panel shows already). */
  takes?: (path: string, open: boolean) => boolean;
}
/** The Add sheet's reference managers, in `order`. */
export const addManagers = new ContributionPoint<AddManager, AddManagerPanel>("add.managers", (d) => d.id, (d) => d.order);
export const contributeAddManager = (owner: PluginId, manager: AddManager, panel: AddManagerPanel) => addManagers.contribute(owner, manager, panel);
/** The tiles of the plugins that are on, re-rendering when one comes or goes. */
export function useAddManagers() {
  useContributionPoint(addManagers);
  return addManagers.all();
}

const BIB_EXPORT_EXTENSIONS = ["bib", "bibtex", "ris", "xml", "enw", "nbib", "json", "csv", "tsv", "txt"];

/** Numbered steps for a file route. */
export function Steps({ children }: { children: ReactNode }) {
  return <ol className="kx-add-steps">{children}</ol>;
}
export function Note({ children, tone }: { children: ReactNode; tone?: "warn" }) {
  return (
    <p className="kx-add-note" data-tone={tone}>
      {children}
    </p>
  );
}
export function Toggle({ label, detail, checked, onChange, disabled }: { label: string; detail?: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  return (
    <label className="kx-form-row kx-add-toggle">
      <span>
        {label}
        {detail && <small>{detail}</small>}
      </span>
      <input type="checkbox" className="kx-switch" aria-label={label} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}
/** "Choose exported file…": any export goes to the import preview, whatever its extension. */
export function ChooseExported({ onImportFile, primary = true }: { onImportFile: PanelProps["onImportFile"]; primary?: boolean }) {
  return (
    <Button
      type="button"
      variant={primary ? "primary" : undefined}
      onClick={async () => {
        const path = await shellUi.choosePath({ mode: "open", title: "Choose the exported file", extensions: BIB_EXPORT_EXTENSIONS });
        if (path) onImportFile(path);
      }}
    >
      Choose exported file…
    </Button>
  );
}

// ── Mendeley and the others: export a file ────────────────────────────────────
