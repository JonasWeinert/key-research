// org.key.bibtex's host actions: linking a .bib file (JabRef, BibDesk; both ways).
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { plural, type SyncConflict } from "../../../apps/key-office/apps/key/src/renderer/reference-managers-api";
import type { AutoExportTarget } from "../../../apps/key-office/apps/key/src/renderer/BiblioSheets";

// ── Linked .bib files (JabRef, BibDesk) ───────────────────────────────────────

export interface BibLinkOptions {
  /** Changes made in Key are written to the file. */
  writeBack: boolean;
  /** References added in Key (in the linked collection) are added to the file. */
  addNew: boolean;
  /** Entries deleted from the file leave Key too. */
  removeDeleted: boolean;
}
export const DEFAULT_BIB_OPTIONS: BibLinkOptions = { writeBack: true, addNew: false, removeDeleted: false };
export interface BibLinkReport {
  added?: number;
  updated?: number;
  trashed?: number;
  restored?: number;
  /** Entries Key wrote to the file. */
  written?: number;
  conflictCount?: number;
  conflicts?: SyncConflict[];
}
export interface BibLink {
  id: string;
  path: string;
  name: string;
  collectionId?: string | null;
  options: BibLinkOptions;
  /** The file is where it was when linked. */
  exists: boolean;
  paused?: boolean | null;
  syncedAt?: number | null;
  checkedAt?: number | null;
  message?: string | null;
  report?: BibLinkReport | null;
}

export const bibLinks = (workspaceId: string) => ({
  list: () => (libraryAction("library.bibFile.list", { workspaceId }) as Promise<{ links: BibLink[] }>),
  link: (path: string, collectionId: string | null, options: BibLinkOptions) => (libraryAction("library.bibFile.link", { workspaceId, path, collectionId, options }) as Promise<BibLink>),
  update: (id: string, patch: { collectionId?: string | null; options?: BibLinkOptions; paused?: boolean }) => (libraryAction("library.bibFile.update", { workspaceId, id, ...patch }) as Promise<BibLink>),
  unlink: (id: string) => (libraryAction("library.bibFile.unlink", { workspaceId, id }) as Promise<Record<string, never>>),
  sync: (id?: string, force = false) => (libraryAction("library.bibFile.sync", { workspaceId, ...(id ? { id } : {}), force }) as Promise<{ ran: boolean; links: { id: string; report?: BibLinkReport | null; message?: string | null }[] }>),
});

const n = (value: number) => value.toLocaleString();
export function bibReportLine(report: BibLinkReport): string {
  const parts = [
    report.added && `${n(report.added)} added`,
    report.updated && `${n(report.updated)} updated`,
    report.trashed && `${n(report.trashed)} moved to Trash`,
    report.restored && `${n(report.restored)} restored`,
    report.written && `${n(report.written)} written to the file`,
    report.conflictCount && `${plural(report.conflictCount, "conflict")}`,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "Nothing changed";
}

// ── Automatic exports ────────────────────────────────────────────────────────

/** `org.key.bibtex.autoExport`: keeping a file exported, for the export sheet's "Keep
 *  exported…" (org.key.citations). Absent while BibTeX files is off. */
export interface AutoExportSeam {
  /** Keeps the file at `path` exported (the whole library, or a collection) and writes it now. */
  keep(
    workspaceId: string,
    target: { collectionId: string | null; format: string; path: string; options: unknown },
  ): Promise<AutoExportTarget>;
}
