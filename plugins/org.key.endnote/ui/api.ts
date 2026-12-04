// org.key.endnote's host actions: following an EndNote library (one way, read from its file).
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { plural, type SyncConflict, type SyncProgress } from "../../../apps/key-office/apps/key/src/renderer/reference-managers-api";

// ── EndNote ───────────────────────────────────────────────────────────────────

export interface EndNoteLibrary {
  path: string;
  name: string;
  modifiedAt?: number | null;
}
export interface EndNoteGroup {
  id: string;
  name: string;
  parent?: string | null;
  references: number;
}
export interface EndNotePreview {
  path: string;
  name: string;
  references: number;
  files: number;
  groups: EndNoteGroup[];
}
export interface EndNoteOptions {
  /** Group ids; absent for the whole library. */
  groups?: string[];
  attachments: boolean;
  notes: boolean;
  mirrorGroups: boolean;
}
export const DEFAULT_ENDNOTE_OPTIONS: EndNoteOptions = { attachments: true, notes: true, mirrorGroups: true };
export interface EndNoteReport {
  added: number;
  updated: number;
  unchanged: number;
  trashed: number;
  restored?: number;
  collections: number;
  collectionsDeleted?: number;
  notes: number;
  linkedFiles: number;
  missingFiles: number;
  conflictCount: number;
  conflicts: SyncConflict[];
}
export interface EndNoteStatus {
  configured: boolean;
  path?: string | null;
  name?: string | null;
  options?: EndNoteOptions | null;
  /** Following is switched off for now (set with `enabled`); absent means on. */
  enabled?: boolean | null;
  syncedAt?: number | null;
  checkedAt?: number | null;
  message?: string | null;
  report?: EndNoteReport | null;
}

// The factories keep their callers' `invoke` argument; calls go through the typed catalogue.
export const endnote = (workspaceId: string) => ({
  libraries: () => (libraryAction("library.endnote.libraries", { workspaceId }) as Promise<{ libraries: EndNoteLibrary[] }>),
  preview: (path: string) => (libraryAction("library.endnote.preview", { workspaceId, path }) as Promise<EndNotePreview>),
  import: (path: string, options: EndNoteOptions) => (libraryAction("library.endnote.import", { workspaceId, path, options }) as Promise<EndNoteReport>),
  configure: (args: { path?: string; options?: EndNoteOptions; enabled?: boolean; remove?: boolean }) => (libraryAction("library.endnote.configure", { workspaceId, ...(args) }) as Promise<EndNoteStatus>),
  status: () => (libraryAction("library.endnote.status", { workspaceId }) as Promise<EndNoteStatus>),
  sync: (force = false) => (libraryAction("library.endnote.sync", { workspaceId, force }) as Promise<{ ran: boolean; report?: EndNoteReport | null; message?: string | null }>),
  progress: () => (libraryAction("library.endnote.progress", { workspaceId }) as Promise<SyncProgress | null>),
});

const n = (value: number) => value.toLocaleString();
/** "12 added · 3 updated · 2 files not found" for a finished EndNote import or sync. */
export function endnoteReportLine(report: EndNoteReport): string {
  const parts = [
    report.added && `${n(report.added)} added`,
    report.updated && `${n(report.updated)} updated`,
    report.trashed && `${n(report.trashed)} moved to Trash`,
    report.restored && `${n(report.restored)} restored`,
    report.collectionsDeleted && `${plural(report.collectionsDeleted, "group")} removed`,
    report.linkedFiles && `${plural(report.linkedFiles, "file")} attached`,
    report.missingFiles && `${plural(report.missingFiles, "file")} not found`,
    report.conflictCount && `${plural(report.conflictCount, "conflict")}`,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : report.unchanged ? "Nothing changed" : "Nothing to import";
}
