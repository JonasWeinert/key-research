import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, open, readFile, rename, rm, realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute } from "node:path";
import { OS_SERVICES, type ApiClient, type ApiGrant } from "../../shared/local-api";

interface StoredClient extends ApiClient { digest: string }
const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const plain = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.length <= 128 && value.every(s => typeof s === "string" && !!s.trim() && s.length <= 1024) && new Set(value).size === value.length;
export function validateGrant(value: unknown): ApiGrant {
  if (!plain(value) || Object.keys(value).sort().join() !== "actionNames,fileRoots,openExternalUrl,os,preapprovedDestructive,readOnly,workspaceIds" ||
    typeof value.readOnly !== "boolean" || typeof value.preapprovedDestructive !== "boolean" || typeof value.openExternalUrl !== "boolean" ||
    !strings(value.os) || !value.os.every(service => (OS_SERVICES as readonly string[]).includes(service)) ||
    !(value.workspaceIds === null || strings(value.workspaceIds) && !value.workspaceIds.includes("all")) ||
    !(value.actionNames === null || strings(value.actionNames) && value.actionNames.every(pattern => /^[A-Za-z][\w]*(\.[A-Za-z][\w]*)*(\.\*)?$/.test(pattern))) ||
    !strings(value.fileRoots) || !value.fileRoots.every(isAbsolute) ||
    value.readOnly && value.preapprovedDestructive) throw Error("Invalid API grant");
  return structuredClone(value) as unknown as ApiGrant;
}
/** Commit a security-state replacement before exposing it in memory. No swallowed errors. */
export async function writePrivateJson(file: string, value: unknown): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    const handle = await open(temp, "wx", 0o600);
    try { await handle.writeFile(JSON.stringify(value)); await handle.sync(); } finally { await handle.close(); }
    await rename(temp, file);
  } finally { await rm(temp, { force: true }); }
}
export class ApiCredentials {
  private clients: StoredClient[] = [];
  private readonly ready: Promise<void>;
  private saving: Promise<unknown> = Promise.resolve();
  private revoked = new Set<(id: string) => void>();
  constructor(private readonly file: string) { this.ready = this.load(); }
  private async load() {
    let stored: unknown;
    try { stored = JSON.parse(await readFile(this.file, "utf8")); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }
    if (!plain(stored) || stored.version !== 1 || Object.keys(stored).sort().join() !== "clients,version" || !Array.isArray(stored.clients) || stored.clients.length > 128) throw Error("Invalid API credentials file");
    const ids = new Set<string>(), digests = new Set<string>();
    for (const entry of stored.clients) {
      if (!plain(entry) || Object.keys(entry).sort().join() !== "createdAt,digest,grant,id,name" || typeof entry.id !== "string" || !entry.id ||
        typeof entry.name !== "string" || !entry.name.trim() || entry.name.length > 128 || typeof entry.createdAt !== "string" || !Number.isFinite(Date.parse(entry.createdAt)) ||
        typeof entry.digest !== "string" || !/^[a-f0-9]{64}$/.test(entry.digest) || ids.has(entry.id) || digests.has(entry.digest)) throw Error("Invalid API client record");
      validateGrant(entry.grant); ids.add(entry.id); digests.add(entry.digest);
    }
    this.clients = stored.clients as StoredClient[];
  }
  private public(client: StoredClient): ApiClient { const { digest: _digest, ...metadata } = client; return structuredClone(metadata); }
  async list(): Promise<ApiClient[]> { await this.ready; return this.clients.map(client => this.public(client)); }
  async authenticate(token: string): Promise<ApiClient | undefined> {
    await this.ready;
    if (!/^key_[A-Za-z0-9_-]{43}$/.test(token)) return;
    const digest = Buffer.from(hash(token), "hex");
    const client = this.clients.find(client => timingSafeEqual(Buffer.from(client.digest, "hex"), digest));
    return client && this.public(client);
  }
  async current(id: string): Promise<ApiClient | undefined> { await this.ready; const client = this.clients.find(c => c.id === id); return client && this.public(client); }
  onRevoked(listener: (id: string) => void): () => void { this.revoked.add(listener); return () => { this.revoked.delete(listener); }; }
  private serial<T>(run: () => Promise<T>): Promise<T> { const pending = this.saving.then(async () => { await this.ready; return run(); }); this.saving = pending.catch(() => undefined); return pending; }
  issue(name: string, grant: ApiGrant): Promise<{ client: ApiClient; token: string }> {
    if (typeof name !== "string" || !name.trim() || name.trim().length > 128) return Promise.reject(Error("Name the API client (1–128 characters)"));
    const validated = validateGrant(grant);
    return this.serial(async () => {
      if (this.clients.length >= 128) throw Error("Revoke an API client before adding another");
      validated.fileRoots = [...new Set(await Promise.all(validated.fileRoots.map(async root => {
        const canonical = await realpath(root);
        if (!(await stat(canonical)).isDirectory()) throw Error("API file roots must be directories");
        return canonical;
      })))];
      const token = `key_${randomBytes(32).toString("base64url")}`;
      const client: StoredClient = { id: randomUUID(), name: name.trim(), createdAt: new Date().toISOString(), grant: validated, digest: hash(token) };
      const next = [...this.clients, client];
      await writePrivateJson(this.file, { version: 1, clients: next }); this.clients = next;
      return { client: this.public(client), token };
    });
  }
  revoke(id: string): Promise<void> {
    return this.serial(async () => {
      const next = this.clients.filter(client => client.id !== id);
      if (next.length === this.clients.length) return;
      await writePrivateJson(this.file, { version: 1, clients: next }); this.clients = next;
      for (const listener of this.revoked) { try { listener(id); } catch { /* One stale stream cannot prevent other revocations. */ } }
    });
  }
}
