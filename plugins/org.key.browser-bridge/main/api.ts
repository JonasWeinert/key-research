// org.key.browser-bridge's seams in main, as other areas see them (import with `import type`).
// Consumers ask for a seam by name (`context.service` / `MainPlugins.service`) and get nothing
// while the bridge is off.
import type { BridgeStatus, FetchOptions, FetchResult, PairedBrowser } from "./bridge";
export type { BridgeStatus, FetchFailure, FetchOptions, FetchResult, PairedBrowser, PersonNeeded } from "./bridge";

/** `org.key.browser-bridge.connection`: the paired browsers and PDFs fetched through them
 *  (institutional access, Settings › Library access). */
export interface BridgeConnection {
  connected(preferred?: string): PairedBrowser | undefined;
  fetchPdf(url: string, options?: FetchOptions): Promise<FetchResult>;
  /** The listener, the paired browsers (each with whether it downloads PDFs itself) and the
   *  browsers installed on this Mac that could be paired. */
  status(): Promise<BridgeStatus & { installed: { id: string; name: string }[] }>;
  /** Whether that browser (by name) is set to download PDFs, so it also keeps what Key fetches. */
  savesPdfs(browserName: string): Promise<boolean>;
  /** Brings a waiting job's tab and its browser to the front; false when the job is over. */
  bringForward(jobId: string): Promise<boolean>;
}

/** `org.key.browser-bridge.outbox`: outputs handed to the extension (the review's outbox,
 *  `review.outbox.*`, lives in org.key.review; the bridge carries it). */
export interface BridgeOutbox {
  put(item: { block: Record<string, unknown>; target?: Record<string, unknown> }): { id: string; queued: boolean; connected: boolean };
  status(id: string): { id: string; state: "pending" | "inserted" | "failed" | "expired"; detail?: string } | undefined;
}

/** `org.key.browser-bridge.citations`: the extension's citations, lent to Key's own browser (Cite
 *  in Overleaf, apps/key/src/main/browser/overleaf-cite.ts): the citation as the extension gets it
 *  (text, keys, BibTeX, links) and the merge of BibTeX into a project's .bib text. */
export interface BridgeCitations {
  cite(ids: string[], workspaceId: string, items: { id: string }[]): Promise<Record<string, unknown>>;
  bibliography(existing: string, incoming: string, workspaceId: string): Promise<{ text: string }>;
  /** The library works with these citation keys, in order (null: none has the key). */
  keySources(keys: string[], workspaceId: string): Promise<(string | null)[]>;
}
