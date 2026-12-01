import type { DocumentFacts } from "../../../apps/key-office/apps/key/src/shared/kernel";
import type { OfficeAccess } from "./dispatch";
interface OfficeScopeDependencies {
  ownerOf(doc: number): string | undefined;
  info(doc: number): Promise<{ path?: string | null }>;
}
export class OfficeScope implements OfficeAccess {
  private opened = new Map<number, string>();
  constructor(private readonly deps: OfficeScopeDependencies) {}
  reset(): void { this.opened.clear(); }
  /** Which workspace shows the document and where its file is: the kernel confines both
   *  (docs/architecture/kernel-api.md). */
  async facts(_workspaceId: string, params: Record<string, unknown>): Promise<DocumentFacts | undefined> {
    if (typeof params.doc !== "number") return undefined;
    const owner = this.deps.ownerOf(params.doc) ?? this.opened.get(params.doc) ?? null;
    try {
      const info = await this.deps.info(params.doc);
      return { owner, path: typeof info.path === "string" && info.path ? info.path : null };
    } catch {
      this.opened.delete(params.doc);
      return { owner, unavailable: true };
    }
  }
  completed(workspaceId: string, name: string, params: Record<string, unknown>, result: unknown): void {
    if (name === "office.document.close" && typeof params.doc === "number") this.opened.delete(params.doc);
    if (["office.document.open", "office.document.new", "office.batch.run", "office.engine.command"].includes(name)) {
      const doc = (result as { doc?: unknown } | null)?.doc;
      if (typeof doc === "number" && Number.isSafeInteger(doc)) this.opened.set(doc, workspaceId);
    }
  }
}
