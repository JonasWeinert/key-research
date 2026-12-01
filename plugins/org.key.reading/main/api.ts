// What org.key.reading's main half offers the app (main seams, main/app-plugins.ts). Callers
// import these types only and ask for the seam by name; while the plugin is off there is none.

/** `org.key.reading.events`: what a library PDF's reader shows, passed on as reading. */
export const READING_EVENTS = "org.key.reading.events";
export interface ReadingEventsSeam {
  /** A reader's view state; `changed` runs when the source's status moved. */
  report(view: { id: string; workspaceId?: string; temp?: unknown; source?: { hash?: string } }, state: unknown, changed: () => void): void;
  /** A reader closed: its next opening counts as opening again. */
  forget(viewId: string): void;
}

/** `org.key.reading.list`: putting sources on the reading list (the browser extension's
 *  "Reading list" choice when it saves a page). */
export const READING_LIST = "org.key.reading.list";
export interface ReadingListSeam {
  add(workspaceId: string, ids: string[]): Promise<void>;
}
