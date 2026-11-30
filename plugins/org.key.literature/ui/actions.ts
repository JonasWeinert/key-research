// org.key.literature's typed actions (manifest.json `contributes.actions`), as the renderer calls
// them: through the kernel like every action, never as raw host commands. Each entry is
// action's parameters without workspaceId (the manifest holds the schemas and results).
import type { ActionTransportOptions } from "../../../apps/key-office/apps/key/src/shared/actions";
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";

type Search = { query?: unknown; connectors?: string[]; overrides?: Record<string, string>; options?: Record<string, unknown> };
type RunId = { runId: string };

export interface LiteratureActionContract {
  "literature.connector.list": object;
  "literature.connector.status": object;
  "literature.connector.rollback": object;
  "literature.connector.check": { force?: boolean };
  "literature.translation.list": Search;
  "literature.estimate.get": Search & { perConcept?: boolean; requestId?: string };
  "literature.estimate.cancel": { requestId: string };
  "literature.search.start": Search & { label?: string; savedId?: string; allow?: string[] };
  "literature.search.cancel": RunId;
  "literature.search.resume": RunId & { connector?: string; limit?: number };
  "literature.result.list": RunId & { dedupe?: boolean; offset?: number; limit?: number; connector?: string };
  "literature.record.get": RunId & { key: string };
  "literature.result.add": RunId & { keys: string[]; collectionId?: string; tag?: string };
  "literature.saved.list": object;
  "literature.saved.save": { id?: string; name: string } & Search;
  "literature.saved.delete": { id: string };
  "literature.saved.run": { id: string };
  "literature.report.get": RunId & { format?: string };
  "literature.strategy.get": Partial<RunId> & Search & { label?: string; format?: string };
  "literature.run.get": RunId;
  "literature.run.list": { limit?: number };
  "literature.query.parse": { text: string; defaultField?: string };
  "literature.query.format": { tree: unknown; defaultField?: string };
  "literature.query.import": { text: string; dialect?: string };
  "literature.term.suggest": { text: string; connectors?: string[] };
  "literature.problem.report": { connector: string; error?: string };
  "literature.recall.check": RunId & { seeds: { doi?: string | null; title?: string | null }[] };
}

/** Runs one of the plugin's actions in the workspace; absent (undefined) parameters are left out. */
export function literatureAction<T = unknown, K extends keyof LiteratureActionContract = keyof LiteratureActionContract>(
  name: K,
  workspaceId: string,
  params: LiteratureActionContract[K] = {} as LiteratureActionContract[K],
  options?: ActionTransportOptions,
): Promise<T> {
  const defined = Object.fromEntries(Object.entries(params as Record<string, unknown>).filter(([, value]) => value !== undefined));
  return bridge().action(name, { workspaceId, ...defined }, options);
}
