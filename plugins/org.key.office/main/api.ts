// What Office's main half and the app lend each other (types only: imported with `import type`,
// no runtime dependency). The app keeps tabs, windows and the library; Office keeps the engine
// (key-office-host), its actions, documents' files and tabs and slide shows; printing a PDF is the
// kernel's (main/document-print.ts).
import type { BrowserWindow } from "electron";
import type { ShellWindowRef } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import type { DocumentFiles, DocumentFilesOptions, DocumentView } from "./document-files";
import type { DocumentTabs } from "./document-tabs";
import type { OfficeActions } from "./office-actions";
import type { OfficeHost } from "./office-host";
import type { SlideShowOptions, SlideShows } from "./slide-show";

/** The seam the app provides for Office's main half. */
export const OFFICE_APP_SEAM = "org.key.shell.documents";
/** The seam Office's main half provides while it is on. */
export const OFFICE_MAIN_SEAM = "org.key.office.main";

/** `org.key.shell.documents`: what the app lends Office's main half for documents' tabs. */
export interface OfficeAppServices {
  /** key-office-host's binary (absent in a checkout that has not built it). */
  executable: string;
  /** Where the engine keeps copies of unsaved changes for after a crash. */
  recoveryDir: string;
  /** Key's one user dictionary (Add to Dictionary in every document and deck). */
  userDictionary: string;
  /** Key's spelling choice for the engine's environment, read each time it starts. */
  spellingEnv(): Record<string, string>;
  /** Proofing's events from the engine. */
  onProof(name: string, result: Record<string, unknown>): void;
  /** The engine process started. */
  onStart(): void;
  /** A page opened a document (Key's AutoCorrect list goes into its engine). */
  onOpened(doc: number): void;
  /** A workspace host command (citations' rendering for Office's own citation actions). */
  library<T>(command: string, args: Record<string, unknown>, workspaceId: string): Promise<T>;
  /** Documents' files: the app's folders and library for them. */
  documents: Omit<DocumentFilesOptions, "host" | "changed" | "moved" | "tell" | "viewOf">;
  /** Documents' tabs: the app's tabs and windows. */
  tabs: DocumentTabServices;
  /** Slide shows: the app's windows for them. */
  shows: Omit<SlideShowOptions, "keepTimings">;
  /** Key's citation finder in a window of its own, over another app (Key Cite in Word): the works
   *  picked in order, `[]` to remove the citation (edit), or null when it was cancelled. */
  citeFinder?(request: { workspaceId: string; options: Record<string, unknown> }): Promise<unknown[] | null>;
  /** Shows a `key://` link in the front (or the link's) workspace window. */
  openItemLink?(url: string): void;
}

/** A tab, as main/shell-main.ts keeps it: what documents' tabs read and set. */
export interface DocumentTab extends DocumentView {
  kind: string;
  contentKey?: string;
  lastUsed?: number;
  content?: DocumentView["content"] & { template?: string; recovered?: string; hostDoc?: number };
}

/** The app's tabs and windows, as documents' tabs use them. Windows are opaque here. */
export interface DocumentTabServices {
  view(id: string): DocumentTab | undefined;
  views(): DocumentTab[];
  /** Opens a new tab in the window (or where the renderer asked to place it). */
  add(tab: DocumentTab, window: ShellWindowRef): void;
  focus(viewId: string): void;
  /** The window a tab is in. */
  ownerOf(viewId: string): ShellWindowRef | undefined;
  /** The focused workspace window. */
  focused(): ShellWindowRef;
  /** The tab a window shows. */
  active(window: ShellWindowRef): DocumentTab | undefined;
  browserWindow(window: ShellWindowRef): BrowserWindow;
  /** The workspace a window shows. */
  workspaceOf(window: ShellWindowRef): string | undefined;
  emitTo(window: ShellWindowRef, channel: string, payload: unknown): void;
  /** A tab's title, file or unsaved mark changed. */
  tabsChanged(window: ShellWindowRef): void;
  /** An operation from a menu failed: every window says so. */
  operationError(message: string): void;
  /** Runs an open where the renderer asked to place it (here, split). */
  withPlacement(params: Record<string, unknown>, open: () => Promise<unknown>): Promise<void>;
}

/** `org.key.office.main`: Office's main half while it is on. */
export interface OfficeMain {
  host: OfficeHost;
  actions: OfficeActions;
  documents: DocumentFiles;
  shows: SlideShows;
  tabs: DocumentTabs;
}
