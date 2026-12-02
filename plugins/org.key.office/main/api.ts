// What Office's main half and the app lend each other (types only: imported with `import type`,
// no runtime dependency). The app keeps documents' tabs, windows and the library; Office keeps the
// engine (key-office-host), its actions, documents' files and slide shows; printing a PDF is the
// kernel's (main/document-print.ts).
import type { DocumentFiles, DocumentFilesOptions } from "./document-files";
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
  /** A document was written to `path`: the tab showing it follows the file. */
  saved(doc: number, path: string): void;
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
  /** Documents' files: the app's tabs, folders and library for them. */
  documents: Omit<DocumentFilesOptions, "host">;
  /** Slide shows: the app's windows for them. */
  shows: Omit<SlideShowOptions, "keepTimings">;
}

/** `org.key.office.main`: Office's main half while it is on. */
export interface OfficeMain {
  host: OfficeHost;
  actions: OfficeActions;
  documents: DocumentFiles;
  shows: SlideShows;
}
