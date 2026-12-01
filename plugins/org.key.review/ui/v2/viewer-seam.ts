// `org.key.review.viewer` (api.ts): the person the window acts as in the review a database
// belongs to, for the shared database page's single-row reads (blind person cells).
import { actorFor, reviewCalls, type ReviewSpec } from "./model";

const FRESH_MS = 5_000;
const cache = new Map<string, { at: number; specs: ReviewSpec[] }>();

export function databasesOf(spec: ReviewSpec): string[] {
  const d = spec.databases;
  return [d.records, ...(d.extraction ?? []), ...Object.values(d.rob ?? {}), ...Object.values(d.forms ?? {}), d.grade ?? ""].filter(Boolean);
}

export async function viewerFor(workspaceId: string, databaseId: string, list = () => reviewCalls(workspaceId).list()): Promise<string | undefined> {
  const find = (specs: ReviewSpec[]) => specs.find((s) => databasesOf(s).includes(databaseId));
  const hit = cache.get(workspaceId);
  let spec = hit && Date.now() - hit.at < FRESH_MS ? find(hit.specs) : undefined;
  if (!spec) {
    const specs = await list();
    cache.set(workspaceId, { at: Date.now(), specs });
    spec = find(specs);
  }
  return spec ? actorFor(spec)?.id : undefined;
}

export function forgetViewers() {
  cache.clear();
}
