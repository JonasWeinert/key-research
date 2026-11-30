// The host's commands for reference managers other than Zotero, in one place so their
// shapes are easy to adjust: following an EndNote library (one way, read from its file) and
// linking a .bib file (JabRef, BibDesk; both ways). Every call goes through `invoke`.
import type { Invoke } from "./library-api";
import { libraryAction } from "./actions-library";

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
export interface SyncConflict {
  title: string;
  what: string;
  detail: string;
}
export interface EndNoteReport {
  added: number;
  updated: number;
  unchanged: number;
  trashed: number;
  collections: number;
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
export interface SyncProgress {
  stage: string;
  done: number;
  total: number;
}

// The factories keep their callers' `invoke` argument; calls go through the typed catalogue.
export const endnote = (_invoke: Invoke, workspaceId: string) => ({
  libraries: () => (libraryAction("library.endnote.libraries", { workspaceId }) as Promise<{ libraries: EndNoteLibrary[] }>),
  preview: (path: string) => (libraryAction("library.endnote.preview", { workspaceId, path }) as Promise<EndNotePreview>),
  import: (path: string, options: EndNoteOptions) => (libraryAction("library.endnote.import", { workspaceId, path, options }) as Promise<EndNoteReport>),
  configure: (args: { path?: string; options?: EndNoteOptions; enabled?: boolean; remove?: boolean }) => (libraryAction("library.endnote.configure", { workspaceId, ...(args) }) as Promise<EndNoteStatus>),
  status: () => (libraryAction("library.endnote.status", { workspaceId }) as Promise<EndNoteStatus>),
  sync: (force = false) => (libraryAction("library.endnote.sync", { workspaceId, force }) as Promise<{ ran: boolean; report?: EndNoteReport | null; message?: string | null }>),
  progress: () => (libraryAction("library.endnote.progress", { workspaceId }) as Promise<SyncProgress | null>),
});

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

export const bibLinks = (_invoke: Invoke, workspaceId: string) => ({
  list: () => (libraryAction("library.bibFile.list", { workspaceId }) as Promise<{ links: BibLink[] }>),
  link: (path: string, collectionId: string | null, options: BibLinkOptions) => (libraryAction("library.bibFile.link", { workspaceId, path, collectionId, options }) as Promise<BibLink>),
  update: (id: string, patch: { collectionId?: string | null; options?: BibLinkOptions; paused?: boolean }) => (libraryAction("library.bibFile.update", { workspaceId, id, ...patch }) as Promise<BibLink>),
  unlink: (id: string) => (libraryAction("library.bibFile.unlink", { workspaceId, id }) as Promise<Record<string, never>>),
  sync: (id?: string, force = false) => (libraryAction("library.bibFile.sync", { workspaceId, ...(id ? { id } : {}), force }) as Promise<{ ran: boolean; links: { id: string; report?: BibLinkReport | null; message?: string | null }[] }>),
});

// ── Errors ────────────────────────────────────────────────────────────────────

export const errorText = (e: unknown) => String(e instanceof Error ? e.message : e).replace(/^Error: /, "");
/** The host has no such command (an older host, or one still being built). */
export const isMissingCommand = (e: unknown) => /unknown command|unsupported command|no such command|no such (desktop )?action|not (yet )?implemented|unknown variant|unknown method/i.test(errorText(e));
/** What to say when a command failed: plainly "not available" when the host lacks it. */
export const unavailable = (e: unknown, what: string) => (isMissingCommand(e) ? `${what} is not available in this version of Key yet.` : errorText(e));

// ── Words ─────────────────────────────────────────────────────────────────────

const n = (value: number) => value.toLocaleString();
export const plural = (count: number, one: string, many = `${one}s`) => `${n(count)} ${count === 1 ? one : many}`;
/** "12 added · 3 updated · 2 files not found" for a finished EndNote import or sync. */
export function endnoteReportLine(report: EndNoteReport): string {
  const parts = [
    report.added && `${n(report.added)} added`,
    report.updated && `${n(report.updated)} updated`,
    report.trashed && `${n(report.trashed)} moved to Trash`,
    report.linkedFiles && `${plural(report.linkedFiles, "file")} attached`,
    report.missingFiles && `${plural(report.missingFiles, "file")} not found`,
    report.conflictCount && `${plural(report.conflictCount, "conflict")}`,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : report.unchanged ? "Nothing changed" : "Nothing to import";
}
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
/** A path as people read it: the home folder as ~. */
export const tidyPath = (path: string) => path.replace(/^\/Users\/[^/]+/, "~");
export const fileName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;
