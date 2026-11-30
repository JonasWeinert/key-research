import { lstat, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { ActionSpec } from "../../shared/actions";
import type { ApiClient } from "../../shared/local-api";
import type { OfficeAccess } from "./dispatch";
import { rejectRequest } from "./request";
export async function confinePath(path: string, roots: string[], output = false): Promise<void> {
  if (!isAbsolute(path) || path.includes("\0")) return rejectRequest(403, "scope_denied", "Office files require an absolute allowed path");
  let canonical: string;
  try { canonical = await realpath(path); }
  catch (error) {
    if (!output || (error as NodeJS.ErrnoException).code !== "ENOENT") return rejectRequest(403, "scope_denied", "Office file is not accessible within the allowed roots");
    // A dangling symlink must not be mistaken for a new regular output file.
    try { await lstat(path); return rejectRequest(403, "scope_denied", "Office output is a dangling link"); }
    catch (cause) { if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw cause; }
    try { canonical = join(await realpath(dirname(path)), basename(path)); }
    catch { return rejectRequest(403, "scope_denied", "Office output parent must already exist"); }
  }
  for (const root of roots) {
    let allowed: string; try { allowed = await realpath(root); if (allowed !== resolve(root)) continue; } catch { continue; }
    const part = relative(allowed, canonical);
    if (!part || part !== ".." && !part.startsWith(`..${sep}`) && !isAbsolute(part)) return;
  }
  return rejectRequest(403, "scope_denied", "Office file is outside this client's allowed roots");
}
interface OfficeScopeDependencies {
  ownerOf(doc: number): string | undefined;
  info(doc: number): Promise<{ path?: string | null }>;
}
export class OfficeScope implements OfficeAccess {
  private opened = new Map<number, string>();
  constructor(private readonly deps: OfficeScopeDependencies) {}
  reset(): void { this.opened.clear(); }
  async authorize(client: ApiClient, workspaceId: string, spec: ActionSpec, params: Record<string, unknown>): Promise<void> {
    const roots = client.grant.fileRoots;
    // Generic commands/batches may contain arbitrary nested paths/actions. Only an explicit
    // full-workspace/full-filesystem grant can authorize that escape hatch.
    if (["office.engine.command", "office.engine.query", "office.batch.run"].includes(spec.name) &&
      (client.grant.workspaceIds !== null || client.grant.actionNames !== null || !roots.includes(sep))) return rejectRequest(403, "scope_denied", "Generic Office operations require all workspaces, all actions and the filesystem root");
    if (typeof params.doc === "number") {
      const owner = this.deps.ownerOf(params.doc) ?? this.opened.get(params.doc);
      if (owner !== undefined && owner !== workspaceId || owner === undefined && client.grant.workspaceIds !== null) return rejectRequest(403, "scope_denied", "Document is outside this client's workspace grant");
      let info: { path?: string | null };
      try { info = await this.deps.info(params.doc); }
      catch { this.opened.delete(params.doc); return rejectRequest(409, "target_unavailable", "The Office document is unavailable"); }
      if (typeof info.path === "string" && info.path) await confinePath(info.path, roots);
    }
    if (typeof params.path === "string") await confinePath(params.path, roots, spec.name !== "office.document.open");
    if (spec.name === "office.document.new" && typeof params.template === "string" && /[/\\]/.test(params.template)) await confinePath(params.template, roots);
  }
  completed(workspaceId: string, name: string, params: Record<string, unknown>, result: unknown): void {
    if (name === "office.document.close" && typeof params.doc === "number") this.opened.delete(params.doc);
    if (["office.document.open", "office.document.new", "office.batch.run", "office.engine.command"].includes(name)) {
      const doc = (result as { doc?: unknown } | null)?.doc;
      if (typeof doc === "number" && Number.isSafeInteger(doc)) this.opened.set(doc, workspaceId);
    }
  }
}
