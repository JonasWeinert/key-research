// org.key.web's typed actions (manifest.json `contributes.actions`, person-only, run by its main
// part), as the renderer calls them: through the kernel, never as raw host commands. Each entry
// is the action's parameters without workspaceId.
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { FilterToken, WebFilters } from "./web-filters";

export interface WebActionContract {
  "web.providers": object;
  "web.search": { provider: string; query: string; limit?: number; cursor?: string; requestId?: string; filters?: WebFilters; engine?: string };
  "web.searchCancel": { requestId: string };
  "web.merge": { lists: unknown[] };
  "web.filters": { tokens: FilterToken[] };
  "web.page.html": { id: string };
  "web.page.fetch": { id: string; reader?: string };
  "web.reflow.document": { id: string; offset?: number };
  "web.reflow.resource": { id: string; resource: number };
  "web.reflow.locate": { id: string; item?: unknown; part?: unknown; start?: number; end?: number };
  "web.reflow.project": { id: string; ranges: unknown[] };
  "web.references.detect": { id: string; store?: boolean };
}

/** Runs one of the plugin's actions in the workspace; absent (undefined) parameters are left out. */
export function webAction<T = unknown, K extends keyof WebActionContract = keyof WebActionContract>(name: K, workspaceId: string | undefined, params: WebActionContract[K] = {} as WebActionContract[K]): Promise<T> {
  const defined = Object.fromEntries(Object.entries(params as Record<string, unknown>).filter(([, value]) => value !== undefined));
  return bridge().action(name, { workspaceId: workspaceId ?? "", ...defined });
}
