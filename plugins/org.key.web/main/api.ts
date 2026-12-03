// What web's main half and the app lend each other (types only: imported with `import type`, no
// runtime dependency). The app keeps the browser's tabs and its off-screen pages; web keeps saved
// web pages: a browser tab's page saved to the library, a source's page fetched, a saved page's
// HTML for the reader (web-sources.ts).
import type { WebContents } from "electron";
import type { Invoke, WebSources } from "./web-sources";

/** The seam the app provides for web's main half. */
export const WEB_APP_SEAM = "org.key.shell.web";
/** The seam web's main half provides while it is on. */
export const WEB_PAGES_SEAM = "org.key.web.pages";

/** `org.key.shell.web`: what the app lends saved web pages. */
export interface WebAppServices {
  /** A workspace host's command. */
  invoke: Invoke;
  /** A browser tab's page by its view id. */
  page(viewId: string): WebContents | undefined;
  /** The library changed (a page was saved). */
  changed(): void;
  /** Loads a page off screen with the browser's profile (and library proxies) for `work`. */
  load<T>(url: string, work: (contents: WebContents) => Promise<T>): Promise<T>;
}

/** `org.key.web.pages`: saved web pages while web is on (the shell's `saved_page_*` commands and
 *  File › Save Page to Library). */
export type WebPages = Pick<WebSources, "handles" | "handle" | "save">;
