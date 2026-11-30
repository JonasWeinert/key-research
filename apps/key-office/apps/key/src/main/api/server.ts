import { createServer, type Server } from "node:http";
import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { dirname } from "node:path";
import type { ApiConfiguration } from "../../shared/local-api";
import type { ApiHttpHandler } from "./http";
/** Commit a settings replacement before exposing it in memory. No swallowed errors. */
export async function writePrivateJson(file: string, value: unknown): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    const handle = await open(temp, "wx", 0o600);
    try { await handle.writeFile(JSON.stringify(value)); await handle.sync(); } finally { await handle.close(); }
    await rename(temp, file);
  } finally { await rm(temp, { force: true }); }
}
export const DEFAULT_API_CONFIGURATION: ApiConfiguration = { enabled: false, port: 47616 };
export function validateConfiguration(value: unknown): ApiConfiguration {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join() !== "enabled,port" ||
    typeof (value as ApiConfiguration).enabled !== "boolean" || !Number.isSafeInteger((value as ApiConfiguration).port) || (value as ApiConfiguration).port < 1 || (value as ApiConfiguration).port > 65535) throw Error("Invalid local API configuration");
  return { ...value as ApiConfiguration };
}
interface ServerDependencies {
  file: string;
  handler: Pick<ApiHttpHandler, "handle">;
  create?: typeof createServer;
  disconnect?(): void;
  /** Written while listening so local clients (the `key` CLI) find the port; removed on close. */
  connectionFile?: string;
  version?: string;
}
/** One opt-in IPv4 loopback listener. Configuration changes and shutdown serialize. */
export class LocalApiServer {
  private configuration = { ...DEFAULT_API_CONFIGURATION };
  private server?: Server;
  private error?: string;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private readonly deps: ServerDependencies) {}
  status() { return { configuration: { ...this.configuration }, listening: !!this.server, ...(this.error ? { error: this.error } : {}) }; }
  private serial<T>(run: () => Promise<T>) { const pending = this.queue.then(run); this.queue = pending.catch(() => undefined); return pending; }
  start(): Promise<void> {
    return this.serial(async () => {
      try {
        let raw: string;
        try { raw = await readFile(this.deps.file, "utf8"); }
        catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }
        this.configuration = validateConfiguration(JSON.parse(raw));
        if (this.configuration.enabled) await this.listen();
        else await this.forgetConnection();
      } catch { this.error = "Local API settings could not be read; configure the API in Settings"; }
    });
  }
  configure(configuration: ApiConfiguration): Promise<void> {
    const next = validateConfiguration(configuration);
    return this.serial(async () => {
      await writePrivateJson(this.deps.file, next);
      await this.close(); this.configuration = next; this.error = undefined;
      if (next.enabled) await this.listen();
    });
  }
  private async listen() {
    if (this.server) return;
    const port = this.configuration.port;
    const server = (this.deps.create ?? createServer)((request, response) => { void this.deps.handler.handle(request, response, port).catch(() => response.destroy()); });
    server.requestTimeout = 30_000; server.headersTimeout = 10_000; server.keepAliveTimeout = 5_000; server.maxHeadersCount = 32; server.maxConnections = 64;
    await new Promise<void>(resolve => {
      const failed = (error: NodeJS.ErrnoException) => {
        this.error = `Could not listen on 127.0.0.1:${port} (${error.code ?? "failed"})`;
        if (this.server === server) this.server = undefined;
        resolve();
      };
      server.on("error", failed);
      try { server.listen(port, "127.0.0.1", () => { this.server = server; void this.announce(port).finally(resolve); }); }
      catch (error) { failed(error as NodeJS.ErrnoException); }
    });
  }
  private async announce(port: number) {
    if (!this.deps.connectionFile) return;
    // Discovery only: no secrets. Clients still need a token for everything but /v1/info.
    await writePrivateJson(this.deps.connectionFile, { version: 1, url: `http://127.0.0.1:${port}`, port, pid: process.pid, appVersion: this.deps.version ?? null })
      .catch(() => console.warn("Local API connection file could not be written"));
  }
  private async forgetConnection() {
    if (this.deps.connectionFile) await rm(this.deps.connectionFile, { force: true }).catch(() => undefined);
  }
  private async close() {
    const server = this.server; this.server = undefined; this.deps.disconnect?.();
    if (!server) return;
    await this.forgetConnection();
    await new Promise<void>(resolve => {
      const timer = setTimeout(() => { server.closeAllConnections(); resolve(); }, 1000); timer.unref();
      server.close(() => { clearTimeout(timer); resolve(); }); server.closeIdleConnections();
    });
  }
  stop(): Promise<void> { return this.serial(() => this.close()); }
}
