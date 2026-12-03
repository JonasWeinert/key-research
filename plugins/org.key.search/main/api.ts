// What Search's main half provides (types only: imported with `import type`, no runtime
// dependency). The app keeps documents' tabs, the reader's IPC and Settings; Search keeps its own
// host commands, which only it names.

/** The seam Search's main half provides while it is on. */
export const SEARCH_MAIN_SEAM = "org.key.search.main";

/** `org.key.search.main`: Search's index and analyses, for the app's callers. */
export interface SearchMain {
  /** Reads these sources again for search and links (a document saved in its tab). */
  reindex(workspaceId: string, ids: string[]): Promise<void>;
  /** The analysis options a running library takes at once (Settings' layout model). */
  analysisOptions(workspaceId: string, options: { layoutModel: unknown }): Promise<void>;
  /** A source's analysis (the reader's progress), null when it has none. */
  analysis(workspaceId: string, id: string): Promise<unknown>;
  /** Analyses a source again (the reader's Re-run). */
  reanalyze(workspaceId: string, id: string): Promise<void>;
}
