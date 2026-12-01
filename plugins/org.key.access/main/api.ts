// What org.key.access's main half offers others (types only: `import type` is no runtime
// dependency). Find PDF (main's web search: a library source's and a review record's) asks for
// `org.key.access.route` by name and does without it while the plugin is off: the open-access
// chain alone, and the publisher's page opens in Key's browser.
import type { BrowserRouteResult } from "./access-route";
export type { AccessRoutes, BrowserRouteResult } from "./access-route";

export const ACCESS_ROUTE = "org.key.access.route";

export interface AccessRouteSeam {
  /** Whether a PDF would be fetched through a browser right now. */
  available(): boolean;
  /** The PDF of the article whose page is at `landing`, through Key's own browser and then the
   *  person's own, along the institution's routes. */
  fetch(workspaceId: string, landing: string, options?: { interactive?: boolean; title?: string }): Promise<BrowserRouteResult>;
  /** Asks every publisher again. */
  forget(): void;
  /** One sentence for the person about a fetch that brought no PDF. */
  message(result: Exclude<BrowserRouteResult, { status: "fetched" }>): string;
}
