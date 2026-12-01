// API clients as main sees them: a thin client of the kernel's `kernel.permissions`
// (docs/architecture/kernel-api.md). The kernel issues tokens, keeps only their SHA-256
// digests, validates and holds every grant, authenticates bearers and revokes. Main keeps no
// credential state; it only migrates B2's old store (`clients.json`) into the kernel once.
import { readFile, rm } from "node:fs/promises";
import type { ApiClient, ApiGrant } from "../ui/api";
import { kernel as processKernel, type KernelClient, type LegacyApiClient } from "../../../apps/key-office/apps/key/src/main/kernel/client";

export class ApiCredentials {
  /** Grants come from the kernel: callers of these clients attach none. */
  readonly kernelOwned = true;
  private readonly kernel: () => KernelClient;
  private readonly ready: Promise<void>;
  private revoked = new Set<(id: string) => void>();
  private stopEvents?: () => void;
  /** `legacyFile`: B2's old store, imported into the kernel and removed on first use. */
  /** `revocations`: where `client.revoked` is heard (main's event bus); the kernel's own event otherwise. */
  constructor(private readonly legacyFile?: string, kernel?: () => KernelClient, private readonly revocations?: (listener: (id: string) => void) => () => void) {
    this.kernel = kernel ?? processKernel;
    this.ready = this.migrate();
  }

  private async migrate(): Promise<void> {
    if (!this.legacyFile) return;
    let stored: { version?: unknown; clients?: unknown };
    try { stored = JSON.parse(await readFile(this.legacyFile, "utf8")); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      // An unreadable old store grants nothing: its clients pair again.
      await rm(this.legacyFile, { force: true });
      return;
    }
    const clients = stored?.version === 1 && Array.isArray(stored.clients) ? stored.clients as LegacyApiClient[] : [];
    if (clients.length) await this.kernel().clients.import(clients);
    // Only digests were ever in it; once the kernel holds them the file is stale security state.
    await rm(this.legacyFile, { force: true });
  }

  private listen(): void {
    // Revocations from any path (Settings, `DELETE /v1/session`) close this runtime's streams.
    if (this.revocations) { this.stopEvents ??= this.revocations((id) => this.notify(id)); return; }
    this.stopEvents ??= this.kernel().onEvent((name, result) => {
      if (name !== "client.revoked") return;
      const id = (result as { id?: unknown } | undefined)?.id;
      if (typeof id === "string") this.notify(id);
    });
  }
  private notify(id: string): void {
    for (const listener of this.revoked) { try { listener(id); } catch { /* One stale stream cannot prevent other revocations. */ } }
  }

  async list(): Promise<ApiClient[]> { await this.ready; return this.kernel().clients.list(); }
  async authenticate(token: string): Promise<ApiClient | undefined> {
    await this.ready;
    if (typeof token !== "string" || !token) return undefined;
    return (await this.kernel().clients.authenticate(token)).client ?? undefined;
  }
  async current(id: string): Promise<ApiClient | undefined> { await this.ready; return this.kernel().clients.get(id); }
  onRevoked(listener: (id: string) => void): () => void {
    this.listen();
    this.revoked.add(listener);
    return () => { this.revoked.delete(listener); };
  }
  /** `kind: "cli"` for clients `key login` pairs: they call as `cli:<id>`. */
  async issue(name: string, grant: ApiGrant, kind: "api" | "cli" = "api"): Promise<{ client: ApiClient; token: string }> {
    await this.ready;
    return this.kernel().clients.issue(name, grant, kind);
  }
  async update(id: string, grant: ApiGrant): Promise<ApiClient> { await this.ready; return this.kernel().clients.update(id, grant); }
  async revoke(id: string): Promise<void> {
    await this.ready;
    // The kernel's `client.revoked` event reaches listeners too; a second notice is harmless.
    if (await this.kernel().clients.revoke(id)) this.notify(id);
  }
  /** Recent calls of a client over REST, MCP and the CLI, from the kernel's audit log. */
  async activity(id: string, limit?: number) { await this.ready; return this.kernel().clients.activity(id, limit); }
  close(): void { this.stopEvents?.(); this.stopEvents = undefined; this.revoked.clear(); }
}
